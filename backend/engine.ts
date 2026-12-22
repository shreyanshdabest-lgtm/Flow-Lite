import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { evaluateCondition, evaluateExpression, interpolateTemplate } from '../shared/safeExpression';
import type {
  ExecutionRecord,
  NodeExecutionLog,
  Workflow,
  WorkflowEdge,
  WorkflowNode,
  WsEvent,
} from '../shared/types';
import { topologicalSort, validateWorkflowGraph } from '../shared/validation';
import {
  createNotification,
  getIntegrationSecret,
  getSettings,
  saveExecution,
} from './db';
import { executePluginNode, getEnabledPluginNodes } from './plugins';
import { classifyError, computeBackoffMs, shouldRetryError } from '../shared/selfHealing';
import {
  assertSafeHttpUrl,
  redactSensitiveData,
  resolveWorkspacePath,
  validateCommandAllowed,
} from './security';
import { executeDesktopAction } from './desktopAgent';
import { diagnoseAndProposeRepair } from './selfHealing';
import {
  CONNECTOR_NODE_TYPES,
  executeConnectorNode,
  injectVaultKeyHeader,
} from './connectors';

const execFileAsync = promisify(execFile);

export type EventBroadcaster = (event: WsEvent) => void;

const activeAbortControllers = new Map<string, AbortController>();

export function cancelExecution(executionId: string): boolean {
  const controller = activeAbortControllers.get(executionId);
  if (!controller) return false;
  controller.abort();
  return true;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        reject(new Error('Execution cancelled'));
      },
      { once: true }
    );
  });
}

function buildContext(input: unknown): Record<string, unknown> {
  const obj = input && typeof input === 'object' ? (input as Record<string, unknown>) : {};
  return { input, ...obj };
}

async function runSingleNode(
  node: WorkflowNode,
  input: unknown,
  signal: AbortSignal,
  broadcast: EventBroadcaster
): Promise<{ output: unknown; activeHandles?: string[] }> {
  const type = node.data.nodeType;
  const cfg = node.data.config || {};
  const ctx = buildContext(input);
  const settings = getSettings();

  if (signal.aborted) {
    throw new Error('Execution cancelled');
  }

  // TRIGGERS
  if (type === 'trigger.manual') {
    const raw = String(cfg.payload ?? '{}').trim();
    if (!raw) return { output: input ?? {} };
    try {
      return { output: input && Object.keys(input as object).length > 0 ? input : JSON.parse(raw) };
    } catch {
      return { output: { raw } };
    }
  }
  if (type === 'trigger.schedule') {
    return {
      output: {
        triggeredAt: new Date().toISOString(),
        frequency: cfg.frequency || 'schedule',
        ...(typeof input === 'object' && input ? input : {}),
      },
    };
  }
  if (type === 'trigger.webhook') {
    if (input && typeof input === 'object' && Object.keys(input as object).length > 0) {
      return { output: input };
    }
    const raw = String(cfg.samplePayload ?? '{}');
    return { output: JSON.parse(raw || '{}') };
  }
  if (type === 'trigger.file_created' || type === 'trigger.file_modified') {
    const target = resolveWorkspacePath(String(cfg.directory || cfg.path || 'inbox'));
    const exists = fs.existsSync(target);
    const stat = exists ? fs.statSync(target) : null;
    const files =
      exists && stat?.isDirectory()
        ? fs.readdirSync(target).filter((f) => !f.startsWith('.'))
        : exists
        ? [path.basename(target)]
        : [];
    return {
      output: {
        path: String(cfg.directory || cfg.path || 'inbox'),
        exists,
        fileCount: files.length,
        files,
        checkedAt: new Date().toISOString(),
      },
    };
  }

  // ACTIONS
  if (type === 'action.http_request') {
    const method = String(cfg.method || 'GET').toUpperCase();
    const rawUrl = interpolateTemplate(String(cfg.url || ''), ctx);
    const safeUrl = assertSafeHttpUrl(rawUrl, settings.allowPrivateNetworkHttp);

    let parsedHeaders: Record<string, string> = {};
    if (typeof cfg.headers === 'string' && cfg.headers.trim()) {
      parsedHeaders = JSON.parse(cfg.headers);
    }
    if (typeof cfg.credentialKeyName === 'string' && cfg.credentialKeyName.trim()) {
      injectVaultKeyHeader(parsedHeaders, cfg.credentialKeyName);
    }
    const authToken = getIntegrationSecret('http', 'defaultAuthToken');
    if (authToken && !parsedHeaders.Authorization) {
      parsedHeaders.Authorization = authToken;
    }

    const reqInit: RequestInit = {
      method,
      headers: parsedHeaders,
      signal,
    };
    if (!['GET', 'HEAD'].includes(method) && cfg.body) {
      reqInit.body = interpolateTemplate(String(cfg.body), ctx);
      if (!parsedHeaders['Content-Type'] && !parsedHeaders['content-type']) {
        parsedHeaders['Content-Type'] = 'application/json';
      }
    }

    const started = Date.now();
    const res = await fetch(safeUrl.toString(), reqInit);
    const text = await res.text();
    let parsedBody: unknown = text;
    try {
      parsedBody = JSON.parse(text);
    } catch {
      // Keep raw text response
    }
    return {
      output: {
        status: res.status,
        ok: res.ok,
        url: safeUrl.toString(),
        durationMs: Date.now() - started,
        body: parsedBody,
      },
    };
  }

  if (type === 'action.read_file') {
    const relPath = interpolateTemplate(String(cfg.path || ''), ctx);
    const fullPath = resolveWorkspacePath(relPath);
    if (!fs.existsSync(fullPath)) {
      throw new Error(`File not found in workspace: "${relPath}"`);
    }
    const raw = fs.readFileSync(fullPath, 'utf8');
    const data = cfg.parseJson ? JSON.parse(raw) : raw;
    return { output: { path: relPath, sizeBytes: Buffer.byteLength(raw), content: data } };
  }

  if (type === 'action.write_file') {
    const relPath = interpolateTemplate(String(cfg.path || ''), ctx);
    const fullPath = resolveWorkspacePath(relPath);
    const content = interpolateTemplate(String(cfg.content ?? ''), ctx);
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    if (cfg.append) {
      fs.appendFileSync(fullPath, content, 'utf8');
    } else {
      fs.writeFileSync(fullPath, content, 'utf8');
    }
    return {
      output: {
        path: relPath,
        bytesWritten: Buffer.byteLength(content),
        appended: Boolean(cfg.append),
        writtenAt: new Date().toISOString(),
      },
    };
  }

  if (type === 'action.move_file') {
    const srcRel = interpolateTemplate(String(cfg.source || ''), ctx);
    const dstRel = interpolateTemplate(String(cfg.destination || ''), ctx);
    const src = resolveWorkspacePath(srcRel);
    const dst = resolveWorkspacePath(dstRel);
    if (!fs.existsSync(src)) throw new Error(`Source file not found: "${srcRel}"`);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.renameSync(src, dst);
    return { output: { moved: true, source: srcRel, destination: dstRel } };
  }

  if (type === 'action.copy_file') {
    const srcRel = interpolateTemplate(String(cfg.source || ''), ctx);
    const dstRel = interpolateTemplate(String(cfg.destination || ''), ctx);
    const src = resolveWorkspacePath(srcRel);
    const dst = resolveWorkspacePath(dstRel);
    if (!fs.existsSync(src)) throw new Error(`Source file not found: "${srcRel}"`);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.cpSync(src, dst, { recursive: true });
    return { output: { copied: true, source: srcRel, destination: dstRel } };
  }

  if (type === 'action.delete_file') {
    if (settings.requireDestructiveConfirm && !cfg.confirmed) {
      throw new Error(
        'Safety block: Enable "I confirm permanent deletion" on this Delete File node before executing.'
      );
    }
    const relPath = interpolateTemplate(String(cfg.path || ''), ctx);
    const fullPath = resolveWorkspacePath(relPath);
    if (!fs.existsSync(fullPath)) {
      return { output: { deleted: false, path: relPath, reason: 'File did not exist' } };
    }
    fs.unlinkSync(fullPath);
    return { output: { deleted: true, path: relPath } };
  }

  if (type === 'action.list_files') {
    const dirRel = interpolateTemplate(String(cfg.directory || 'downloads'), ctx);
    const dirPath = resolveWorkspacePath(dirRel);
    fs.mkdirSync(dirPath, { recursive: true });
    const entries = fs.readdirSync(dirPath, { withFileTypes: true }).filter((e) => e.isFile());
    const files: string[] = [];
    let movedCount = 0;

    for (const entry of entries) {
      let currentName = entry.name;
      let currentFull = path.join(dirPath, currentName);

      const prefix = String(cfg.renamePrefix || '').trim();
      if (prefix && !currentName.startsWith(prefix)) {
        const safePrefix = prefix.replace(/[/\\:*?"<>|]/g, '_');
        const nextName = `${safePrefix}${currentName}`;
        const nextFull = resolveWorkspacePath(path.posix.join(dirRel.replace(/\\/g, '/'), nextName));
        fs.renameSync(currentFull, nextFull);
        currentName = nextName;
        currentFull = nextFull;
      }

      if (cfg.organizeByExtension) {
        const ext = path.extname(currentName).replace('.', '').toLowerCase() || 'other';
        const subDir = resolveWorkspacePath(path.posix.join(dirRel.replace(/\\/g, '/'), ext));
        fs.mkdirSync(subDir, { recursive: true });
        const target = path.join(subDir, currentName);
        fs.renameSync(currentFull, target);
        files.push(`${ext}/${currentName}`);
        movedCount++;
      } else {
        files.push(currentName);
      }
    }

    return {
      output: {
        directory: dirRel,
        count: files.length,
        movedCount,
        files,
      },
    };
  }

  if (type === 'action.notify') {
    const title = interpolateTemplate(String(cfg.title || 'Workflow Notification'), ctx);
    const message = interpolateTemplate(String(cfg.message || ''), ctx);
    const level = (['info', 'success', 'warning', 'error'].includes(String(cfg.level))
      ? String(cfg.level)
      : 'info') as 'info' | 'success' | 'warning' | 'error';
    const note = createNotification({ title, message, level });
    broadcast({
      type: 'notification',
      id: note.id,
      title: note.title,
      message: note.message,
      level: note.level,
      timestamp: note.timestamp,
    });
    return { output: { notified: true, title, message, level } };
  }

  if (type === 'action.shell_command') {
    const cmd = validateCommandAllowed(String(cfg.command || ''), settings.approvedShellCommands);
    const argsRaw = cfg.args ? JSON.parse(String(cfg.args)) : [];
    if (!Array.isArray(argsRaw)) {
      throw new Error('Command arguments must be a JSON array of strings');
    }
    const args = argsRaw.map((a) => interpolateTemplate(String(a), ctx));
    const { stdout, stderr } = await execFileAsync(cmd, args, {
      timeout: Math.min(node.data.timeoutMs || 5000, 10000),
      shell: false,
      windowsHide: true,
    });
    return { output: { command: cmd, args, stdout: stdout.trim(), stderr: stderr.trim() } };
  }

  if (type === 'action.discord_webhook') {
    const webhookUrl = getIntegrationSecret('discord', 'webhookUrl');
    if (!webhookUrl) {
      throw new Error('Discord webhook URL is not configured in Integrations.');
    }
    const safeUrl = assertSafeHttpUrl(webhookUrl, false);
    const content = interpolateTemplate(String(cfg.content || ''), ctx);
    const res = await fetch(safeUrl.toString(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content }),
      signal,
    });
    if (!res.ok) throw new Error(`Discord webhook returned HTTP ${res.status}`);
    return { output: { sent: true, status: res.status, content } };
  }

  if (type === 'action.telegram_message') {
    const botToken = getIntegrationSecret('telegram', 'botToken');
    if (!botToken) {
      throw new Error('Telegram Bot Token is not configured in Integrations.');
    }
    const chatId = interpolateTemplate(String(cfg.chatId || ''), ctx);
    const text = interpolateTemplate(String(cfg.text || ''), ctx);
    const res = await fetch(`https://api.telegram.org/bot${encodeURIComponent(botToken)}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text }),
      signal,
    });
    if (!res.ok) throw new Error(`Telegram API returned HTTP ${res.status}`);
    return { output: { sent: true, chatId, status: res.status } };
  }

  if (CONNECTOR_NODE_TYPES.has(type)) {
    return await executeConnectorNode(type, cfg, ctx, signal, settings.allowPrivateNetworkHttp);
  }

  if (type === 'action.wait') {
    const delayMs = Math.max(0, Math.min(Number(cfg.delayMs ?? 500), 10000));
    await sleep(delayMs, signal);
    return { output: { waitedMs: delayMs, ...(typeof input === 'object' && input ? input : {}) } };
  }

  // LOGIC
  if (type === 'logic.if_else') {
    const left = evaluateExpression(String(cfg.leftExpression || 'input'), ctx);
    const op = String(cfg.operator || 'equals');
    const right = cfg.rightValue;
    const matched = evaluateCondition(left, op, right);
    return {
      output: {
        ...(typeof input === 'object' && input ? input : { value: input }),
        conditionMatched: matched,
        evaluatedLeft: left,
      },
      activeHandles: [matched ? 'true' : 'false'],
    };
  }

  if (type === 'logic.switch') {
    const val = String(evaluateExpression(String(cfg.expression || 'input'), ctx) ?? '');
    let handle = 'default';
    if (val === String(cfg.caseA ?? '')) handle = 'case_a';
    else if (val === String(cfg.caseB ?? '')) handle = 'case_b';
    return {
      output: {
        ...(typeof input === 'object' && input ? input : {}),
        switchValue: val,
        matchedBranch: handle,
      },
      activeHandles: [handle],
    };
  }

  if (type === 'logic.filter') {
    const cond = String(cfg.condition || 'true');
    if (Array.isArray(input)) {
      const filtered = input.filter((item) => Boolean(evaluateExpression(cond, { input, item })));
      return { output: { items: filtered, count: filtered.length } };
    }
    const pass = Boolean(evaluateExpression(cond, ctx));
    return { output: { passed: pass, data: pass ? input : null } };
  }

  if (type === 'logic.merge') {
    return { output: input };
  }

  if (type === 'logic.loop') {
    const rawItems = evaluateExpression(String(cfg.itemsExpression || 'input.items'), ctx);
    const items = Array.isArray(rawItems) ? rawItems.slice(0, 500) : [];
    const transform = String(cfg.itemTransform || 'item');
    const results = items.map((item, index) => evaluateExpression(transform, { item, index, input }));
    return { output: { count: results.length, items: results } };
  }

  if (type === 'logic.set_variable') {
    const key = String(cfg.key || 'result').trim();
    const rawVal = String(cfg.valueExpression ?? '');
    const value = rawVal.includes('{{')
      ? interpolateTemplate(rawVal, ctx)
      : evaluateExpression(rawVal, ctx) ?? rawVal;
    return {
      output: {
        ...(typeof input === 'object' && input ? input : {}),
        [key]: value,
      },
    };
  }

  if (type === 'logic.transform_json') {
    const interpolated = interpolateTemplate(String(cfg.template || '{}'), ctx);
    return { output: JSON.parse(interpolated) };
  }

  if (type === 'logic.expression') {
    const value = evaluateExpression(String(cfg.expression || ''), ctx);
    return { output: { result: value, expression: cfg.expression } };
  }

  // UTILITIES
  if (type === 'utility.datetime') {
    const now = new Date();
    const tz = String(cfg.timezone || settings.timezone || 'UTC');
    let formatted = now.toISOString();
    try {
      formatted = new Intl.DateTimeFormat('en-US', {
        timeZone: tz,
        dateStyle: 'medium',
        timeStyle: 'medium',
      }).format(now);
    } catch {
      // fallback to ISO
    }
    return {
      output: {
        ...(typeof input === 'object' && input ? input : {}),
        iso: now.toISOString(),
        unixMs: now.getTime(),
        timezone: tz,
        formatted,
      },
    };
  }

  if (type === 'utility.text_formatter') {
    let formatted = interpolateTemplate(String(cfg.template ?? ''), ctx);
    if (cfg.transform === 'upper') formatted = formatted.toUpperCase();
    else if (cfg.transform === 'lower') formatted = formatted.toLowerCase();
    else if (cfg.transform === 'trim') formatted = formatted.trim();
    return {
      output: {
        ...(typeof input === 'object' && input ? input : {}),
        formatted,
        text: formatted,
      },
    };
  }

  if (type === 'utility.random') {
    const min = Number(cfg.min ?? 1);
    const max = Number(cfg.max ?? 100);
    const value = Math.floor(Math.random() * (max - min + 1)) + min;
    return { output: { value, min, max } };
  }

  if (type === 'utility.uuid') {
    return { output: { uuid: crypto.randomUUID() } };
  }

  if (type === 'utility.logger') {
    const msg = interpolateTemplate(String(cfg.message ?? ''), ctx);
    return {
      output: {
        logged: true,
        level: String(cfg.level || 'info'),
        message: redactSensitiveData(msg),
        timestamp: new Date().toISOString(),
      },
    };
  }

  // WINDOWS DESKTOP AGENT ACTIONS (Optional local Windows agent required)
  if (type === 'action.desktop_open_app') {
    const appName = interpolateTemplate(String(cfg.appName || ''), ctx);
    const argsStr = interpolateTemplate(String(cfg.arguments || ''), ctx);
    const res = await executeDesktopAction({
      actionType: 'open_app',
      target: appName,
      params: { arguments: argsStr },
    });
    if (!res.ok) throw new Error(res.message);
    return { output: { ok: true, action: 'open_app', appName, message: res.message, data: res.data } };
  }

  if (type === 'action.desktop_window_action') {
    const windowTitle = interpolateTemplate(String(cfg.windowTitle || ''), ctx);
    const operation = String(cfg.operation || 'focus');
    const res = await executeDesktopAction({
      actionType: 'window_action',
      target: windowTitle,
      params: { operation },
    });
    if (!res.ok) throw new Error(res.message);
    return { output: { ok: true, action: 'window_action', windowTitle, operation, message: res.message, data: res.data } };
  }

  if (type === 'action.desktop_mouse_keyboard') {
    const inputType = String(cfg.inputType || 'type');
    const value = interpolateTemplate(String(cfg.value || ''), ctx);
    const res = await executeDesktopAction({
      actionType: 'mouse_keyboard',
      target: inputType,
      params: { value },
      confirmed: Boolean(cfg.confirmed),
    });
    if (!res.ok) throw new Error(res.message);
    return { output: { ok: true, action: 'mouse_keyboard', inputType, message: res.message, data: res.data } };
  }

  if (type === 'action.desktop_file_op') {
    const operation = String(cfg.operation || 'list');
    const sourcePath = interpolateTemplate(String(cfg.sourcePath || ''), ctx);
    const destinationPath = interpolateTemplate(String(cfg.destinationPath || ''), ctx);
    const res = await executeDesktopAction({
      actionType: operation === 'read' || operation === 'list' ? 'file_read' : 'file_organize',
      target: sourcePath,
      params: { operation, destinationPath },
    });
    if (!res.ok) throw new Error(res.message);
    return { output: { ok: true, action: 'file_op', operation, sourcePath, message: res.message, data: res.data } };
  }

  if (type === 'action.desktop_screenshot') {
    const label = interpolateTemplate(String(cfg.label || 'capture'), ctx);
    const res = await executeDesktopAction({
      actionType: 'screenshot',
      target: label,
      params: { label },
      confirmed: Boolean(cfg.confirmed),
    });
    if (!res.ok) throw new Error(res.message);
    return { output: { ok: true, action: 'screenshot', label, message: res.message, data: res.data } };
  }

  // PLUGINS
  if (type.startsWith('plugin.')) {
    return { output: executePluginNode(type, cfg, input) };
  }

  throw new Error(`Unsupported node type: "${type}"`);
}

export async function executeWorkflow(
  workflow: Workflow,
  options: {
    triggerType?: ExecutionRecord['triggerType'];
    initialPayload?: unknown;
    broadcast?: EventBroadcaster;
    skipAutoDiagnose?: boolean;
  } = {}
): Promise<ExecutionRecord> {
  const broadcast: EventBroadcaster = options.broadcast ?? (() => {});
  const settings = getSettings();
  const pluginNodes = getEnabledPluginNodes();
  const issues = validateWorkflowGraph(workflow.nodes, workflow.edges, pluginNodes);
  const fatalIssues = issues.filter((i) => i.severity === 'error');
  const executionId = `exec-${crypto.randomUUID().slice(0, 8)}`;
  const startedAt = new Date().toISOString();
  const startMs = Date.now();

  if (fatalIssues.length > 0) {
    const failedExec: ExecutionRecord = {
      id: executionId,
      workflowId: workflow.id,
      workflowName: workflow.name,
      triggerType: options.triggerType || 'manual',
      status: 'failed',
      startedAt,
      finishedAt: new Date().toISOString(),
      durationMs: Date.now() - startMs,
      executedNodeCount: 0,
      totalNodeCount: workflow.nodes.length,
      nodeLogs: [],
      error: fatalIssues.map((i) => i.message).join(' | '),
    };
    saveExecution(failedExec);
    broadcast({ type: 'execution:completed', execution: failedExec });
    return failedExec;
  }

  const order = topologicalSort(workflow.nodes, workflow.edges);
  const nodeMap = new Map(workflow.nodes.map((n) => [n.id, n]));
  const incomingEdges = new Map<string, WorkflowEdge[]>();
  const outgoingEdges = new Map<string, WorkflowEdge[]>();
  for (const n of workflow.nodes) {
    incomingEdges.set(n.id, []);
    outgoingEdges.set(n.id, []);
  }
  for (const e of workflow.edges) {
    incomingEdges.get(e.target)?.push(e);
    outgoingEdges.get(e.source)?.push(e);
  }

  const controller = new AbortController();
  activeAbortControllers.set(executionId, controller);

  const execution: ExecutionRecord = {
    id: executionId,
    workflowId: workflow.id,
    workflowName: workflow.name,
    triggerType: options.triggerType || 'manual',
    status: 'running',
    startedAt,
    finishedAt: null,
    durationMs: 0,
    executedNodeCount: 0,
    totalNodeCount: order.length,
    nodeLogs: [],
    error: null,
  };
  saveExecution(execution);
  broadcast({
    type: 'execution:started',
    executionId,
    workflowId: workflow.id,
    workflowName: workflow.name,
    totalNodes: order.length,
    timestamp: startedAt,
  });

  const nodeOutputs = new Map<string, unknown>();
  const skippedEdges = new Set<string>();
  const skippedNodes = new Set<string>();
  let workflowFailed = false;
  let workflowError: string | null = null;
  let cancelled = false;

  // Global workflow timeout
  const globalTimer = setTimeout(() => {
    controller.abort();
  }, Math.max(5000, settings.maxExecutionTimeoutMs || 30000));

  try {
    for (const nodeId of order) {
      if (controller.signal.aborted) {
        cancelled = true;
        break;
      }

      const node = nodeMap.get(nodeId)!;
      const inc = incomingEdges.get(nodeId) ?? [];

      // Determine if all incoming paths were skipped
      const shouldSkip =
        (inc.length > 0 && inc.every((e) => skippedEdges.has(e.id) || skippedNodes.has(e.source))) ||
        workflowFailed;

      if (shouldSkip) {
        skippedNodes.add(nodeId);
        for (const outEdge of outgoingEdges.get(nodeId) ?? []) {
          skippedEdges.add(outEdge.id);
        }
        const skipLog: NodeExecutionLog = {
          nodeId: node.id,
          nodeLabel: node.data.label,
          nodeType: node.data.nodeType,
          status: 'skipped',
          startedAt: new Date().toISOString(),
          finishedAt: new Date().toISOString(),
          durationMs: 0,
          input: null,
          output: null,
        };
        execution.nodeLogs.push(skipLog);
        broadcast({ type: 'execution:node', executionId, workflowId: workflow.id, nodeLog: skipLog });
        continue;
      }

      // Compute input from active upstream nodes
      const activeIncoming = inc.filter((e) => !skippedEdges.has(e.id) && !skippedNodes.has(e.source));
      let nodeInput: unknown = options.initialPayload ?? {};
      if (activeIncoming.length === 1) {
        nodeInput = nodeOutputs.get(activeIncoming[0].source);
      } else if (activeIncoming.length > 1) {
        if (node.data.nodeType === 'logic.merge' && node.data.config?.mode === 'array') {
          nodeInput = activeIncoming.map((e) => nodeOutputs.get(e.source));
        } else {
          const merged: Record<string, unknown> = {};
          for (const e of activeIncoming) {
            const val = nodeOutputs.get(e.source);
            if (val && typeof val === 'object' && !Array.isArray(val)) {
              Object.assign(merged, val);
            } else {
              merged[e.source] = val;
            }
          }
          nodeInput = merged;
        }
      }

      const nodeStartMs = Date.now();
      const nodeStartedAt = new Date().toISOString();
      const runningLog: NodeExecutionLog = {
        nodeId: node.id,
        nodeLabel: node.data.label,
        nodeType: node.data.nodeType,
        status: 'running',
        startedAt: nodeStartedAt,
        durationMs: 0,
        input: redactSensitiveData(nodeInput),
        output: null,
      };
      broadcast({ type: 'execution:node', executionId, workflowId: workflow.id, nodeLog: runningLog });

      const maxAttempts = 1 + Math.min(node.data.retryCount ?? 0, settings.maxRetries ?? 2);
      let succeeded = false;
      let lastErr: string | null = null;
      let output: unknown = null;
      let activeHandles: string[] | undefined;
      let attempt = 0;

      while (attempt < maxAttempts && !succeeded) {
        attempt++;
        try {
          const nodeController = new AbortController();
          const onGlobalAbort = () => nodeController.abort();
          controller.signal.addEventListener('abort', onGlobalAbort, { once: true });
          const nodeTimeout = setTimeout(
            () => nodeController.abort(),
            Math.max(1000, Math.min(node.data.timeoutMs || settings.maxExecutionTimeoutMs || 30000, 60000))
          );

          try {
            const res = await runSingleNode(node, nodeInput, nodeController.signal, broadcast);
            output = res.output;
            activeHandles = res.activeHandles;
            succeeded = true;
          } finally {
            clearTimeout(nodeTimeout);
            controller.signal.removeEventListener('abort', onGlobalAbort);
          }
        } catch (err) {
          lastErr = err instanceof Error ? err.message : String(err);
          if (controller.signal.aborted) {
            cancelled = true;
            break;
          }
          const classification = classifyError(lastErr, node.data.nodeType);
          const maxRetriesAllowed = Math.max(0, maxAttempts - 1);
          const canRetry = shouldRetryError(classification.category, attempt - 1, maxRetriesAllowed);
          if (!canRetry) {
            // Never repeatedly retry permanent failures (auth, config, safety, missing resource, etc.)
            break;
          }
          const delayMs =
            settings.enableExponentialBackoff !== false
              ? computeBackoffMs(attempt - 1, classification.recommendedBackoffMs || 500, 10000)
              : 250 * attempt;
          await sleep(delayMs, controller.signal).catch(() => {});
        }
      }

      const nodeDurationMs = Date.now() - nodeStartMs;
      const finishedAt = new Date().toISOString();

      if (cancelled) {
        const cancelLog: NodeExecutionLog = {
          nodeId: node.id,
          nodeLabel: node.data.label,
          nodeType: node.data.nodeType,
          status: 'cancelled',
          startedAt: nodeStartedAt,
          finishedAt,
          durationMs: nodeDurationMs,
          input: redactSensitiveData(nodeInput),
          output: null,
          error: 'Execution cancelled or timed out',
          attempt,
        };
        execution.nodeLogs.push(cancelLog);
        broadcast({ type: 'execution:node', executionId, workflowId: workflow.id, nodeLog: cancelLog });
        break;
      }

      if (succeeded) {
        nodeOutputs.set(node.id, output);
        execution.executedNodeCount++;

        // Mark unselected outgoing branch edges as skipped
        if (activeHandles) {
          for (const outEdge of outgoingEdges.get(node.id) ?? []) {
            const h = outEdge.sourceHandle || 'out';
            if (!activeHandles.includes(h)) {
              skippedEdges.add(outEdge.id);
            }
          }
        }

        const successLog: NodeExecutionLog = {
          nodeId: node.id,
          nodeLabel: node.data.label,
          nodeType: node.data.nodeType,
          status: 'success',
          startedAt: nodeStartedAt,
          finishedAt,
          durationMs: nodeDurationMs,
          input: redactSensitiveData(nodeInput),
          output: redactSensitiveData(output),
          attempt,
        };
        execution.nodeLogs.push(successLog);
        broadcast({ type: 'execution:node', executionId, workflowId: workflow.id, nodeLog: successLog });
      } else {
        const failLog: NodeExecutionLog = {
          nodeId: node.id,
          nodeLabel: node.data.label,
          nodeType: node.data.nodeType,
          status: 'failed',
          startedAt: nodeStartedAt,
          finishedAt,
          durationMs: nodeDurationMs,
          input: redactSensitiveData(nodeInput),
          output: null,
          error: redactSensitiveData(lastErr) as string,
          attempt,
        };
        execution.nodeLogs.push(failLog);
        broadcast({ type: 'execution:node', executionId, workflowId: workflow.id, nodeLog: failLog });

        if (node.data.onError === 'continue') {
          nodeOutputs.set(node.id, { error: lastErr });
          execution.executedNodeCount++;
        } else {
          workflowFailed = true;
          workflowError = `Node "${node.data.label}" failed: ${lastErr}`;
        }
      }
    }
  } finally {
    clearTimeout(globalTimer);
    activeAbortControllers.delete(executionId);
  }

  execution.finishedAt = new Date().toISOString();
  execution.durationMs = Date.now() - startMs;
  execution.status = cancelled ? 'cancelled' : workflowFailed ? 'failed' : 'success';
  execution.error = cancelled ? 'Execution cancelled or timed out' : workflowError;

  saveExecution(execution);
  broadcast({ type: 'execution:completed', execution });

  // System 2: Automatically diagnose failures and queue an approval-gated repair proposal
  // (NEVER silently modifies the active workflow!)
  if (execution.status === 'failed' && !options.skipAutoDiagnose) {
    void diagnoseAndProposeRepair(workflow, execution, { broadcast }).catch(() => {
      // Diagnosis errors must never crash execution recording
    });
  }

  return execution;
}
