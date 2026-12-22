import { validateCronExpression } from './cron';
import { findNodeDefinition } from './nodeRegistry';
import { evaluateCondition, evaluateExpression, interpolateTemplate } from './safeExpression';
import { validateWorkflowGraph } from './validation';
import type {
  NodeDefinition,
  SimulationIssuePrediction,
  SimulationMode,
  SimulationNodeResult,
  SimulationResult,
  SimulationTimelineEntry,
  Workflow,
  WorkflowNode,
} from './types';

export interface SimulateOptions {
  mode?: SimulationMode;
  targetNodeId?: string;
  sampleInput?: unknown;
  workspaceFiles?: string[];
  extraNodes?: NodeDefinition[];
  simulationId?: string;
}

const SIDE_EFFECT_MESSAGES: Record<string, string> = {
  'action.http_request': 'Simulated HTTP request — no external network call made.',
  'action.write_file': 'Simulated file write — no files were written or overwritten on disk.',
  'action.move_file': 'Simulated file move — no real files were moved.',
  'action.copy_file': 'Simulated file copy — no real files were copied.',
  'action.delete_file': 'Simulated file deletion — no real files were deleted.',
  'action.list_files': 'Simulated directory listing — read-only mock snapshot returned.',
  'action.notify': 'Simulated notification — no alert or email was sent.',
  'action.shell_command': 'Simulated shell command — command execution is strictly disabled in simulator.',
  'action.discord_webhook': 'Simulated Discord webhook — no message sent to Discord.',
  'action.telegram_message': 'Simulated Telegram message — no message sent to Telegram.',
  'action.desktop_open_app': 'Simulated Desktop app launch — no Windows process started.',
  'action.desktop_window_action': 'Simulated Desktop window control — no window modified.',
  'action.desktop_mouse_keyboard': 'Simulated mouse/keyboard input — zero desktop input sent.',
  'action.desktop_file_op': 'Simulated Desktop local file operation — no files accessed or modified.',
  'action.desktop_screenshot': 'Simulated screenshot capture — no screen image captured.',
  'action.gmail_send': 'Simulated Gmail send — no email sent.',
  'action.gmail_list': 'Simulated Gmail search — no Gmail API request made.',
  'action.sheets_append': 'Simulated Google Sheets row append — spreadsheet untouched.',
  'action.calendar_create_event': 'Simulated Google Calendar event — no event created.',
  'action.drive_list_files': 'Simulated Google Drive listing — no Drive API request made.',
  'action.slack_message': 'Simulated Slack message — no message posted.',
  'action.teams_message': 'Simulated Microsoft Teams alert — no webhook sent.',
  'action.sendgrid_email': 'Simulated SendGrid email — no email delivered.',
  'action.resend_email': 'Simulated Resend email — no email delivered.',
  'action.twilio_sms': 'Simulated Twilio SMS — no text message sent.',
  'action.notion_create_page': 'Simulated Notion page creation — workspace untouched.',
  'action.airtable_create_record': 'Simulated Airtable record insert — base untouched.',
  'action.trello_create_card': 'Simulated Trello card creation — board untouched.',
  'action.linear_create_issue': 'Simulated Linear issue creation — team untouched.',
  'action.jira_create_issue': 'Simulated Jira issue creation — project untouched.',
  'action.clickup_create_task': 'Simulated ClickUp task creation — list untouched.',
  'action.asana_create_task': 'Simulated Asana task creation — project untouched.',
  'action.stripe_list_charges': 'Simulated Stripe charges fetch — no Stripe API call made.',
  'action.hubspot_create_contact': 'Simulated HubSpot contact create — CRM untouched.',
  'action.shopify_list_orders': 'Simulated Shopify orders fetch — no Shopify API call made.',
  'action.supabase_query': 'Simulated Supabase query — database untouched.',
  'action.ai_agent': 'Simulated AI Agent call — no external LLM API call or token charge made.',
};

function safeInterpolate(str: string, ctx: Record<string, unknown>, warnings: string[]): string {
  try {
    return interpolateTemplate(str, ctx);
  } catch (err) {
    warnings.push(`Template warning: ${err instanceof Error ? err.message : 'Invalid expression'}`);
    return str;
  }
}

function normalizeSampleInput(raw: unknown, triggerNode?: WorkflowNode): unknown {
  if (raw !== undefined && raw !== null && raw !== '') {
    if (typeof raw === 'string') {
      try {
        return JSON.parse(raw);
      } catch {
        return { message: raw };
      }
    }
    return raw;
  }
  if (triggerNode?.data.nodeType === 'trigger.manual' && triggerNode.data.config?.payload) {
    try {
      return JSON.parse(String(triggerNode.data.config.payload));
    } catch {
      return { message: String(triggerNode.data.config.payload) };
    }
  }
  if (
    triggerNode?.data.nodeType === 'trigger.file_created' ||
    triggerNode?.data.nodeType === 'trigger.file_modified'
  ) {
    return {
      filename: 'invoice-2026.pdf',
      path: `${String(triggerNode.data.config?.directory || triggerNode.data.config?.path || 'downloads')}/invoice-2026.pdf`,
      sizeBytes: 42180,
      event: triggerNode.data.nodeType === 'trigger.file_modified' ? 'modified' : 'created',
    };
  }
  return {
    message: 'Sample simulation payload',
    count: 5,
    type: 'alert',
    filename: 'sample.pdf',
    items: ['alpha', 'beta', 'gamma'],
  };
}

function mergeContext(input: unknown): Record<string, unknown> {
  const inputObj =
    input && typeof input === 'object' && !Array.isArray(input)
      ? (input as Record<string, unknown>)
      : { value: input };
  return { input, ...inputObj, data: input };
}

function isPrivateOrLoopbackHost(urlStr: string): boolean {
  try {
    const parsed = new URL(urlStr);
    const host = parsed.hostname.toLowerCase();
    return (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === '0.0.0.0' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
      host === '169.254.169.254'
    );
  } catch {
    return false;
  }
}

/**
 * Pure Predictive Workflow Simulator.
 * Guarantees ZERO real side effects (no HTTP requests, no file writes/deletes,
 * no emails/Discord/Telegram messages, no shell execution, no Desktop Agent actions).
 */
export function simulateWorkflowPure(
  workflow: Pick<Workflow, 'id' | 'name' | 'nodes' | 'edges'>,
  options: SimulateOptions = {}
): SimulationResult {
  const startedMs = Date.now();
  const startedAt = new Date(startedMs).toISOString();
  const simulationId = options.simulationId || `sim-${startedMs}-${Math.random().toString(36).slice(2, 6)}`;
  const mode: SimulationMode = options.mode === 'node' ? 'node' : 'full';
  const extraNodes = options.extraNodes ?? [];
  const workspaceFiles = options.workspaceFiles ?? [];

  const validationIssues = validateWorkflowGraph(workflow.nodes, workflow.edges, extraNodes);
  const predictions: SimulationIssuePrediction[] = [];
  const blockedSideEffects: string[] = [];
  const nodeResults: SimulationNodeResult[] = [];
  const timeline: SimulationTimelineEntry[] = [];

  for (const vi of validationIssues) {
    const node = vi.nodeId ? workflow.nodes.find((n) => n.id === vi.nodeId) : undefined;
    predictions.push({
      nodeId: vi.nodeId,
      nodeLabel: node?.data.label,
      severity: vi.severity === 'error' ? 'error' : 'warning',
      category: vi.message.toLowerCase().includes('connect') || vi.message.toLowerCase().includes('unreachable')
        ? 'connection'
        : vi.message.toLowerCase().includes('required')
        ? 'missing_config'
        : 'error_prediction',
      message: vi.message,
    });
  }

  const nodeMap = new Map(workflow.nodes.map((n) => [n.id, n]));
  const startTrigger = workflow.nodes.find((n) => n.data.nodeType.startsWith('trigger.'));
  const normalizedSample = normalizeSampleInput(options.sampleInput, startTrigger);

  const simulateSingleNode = (node: WorkflowNode, input: unknown): SimulationNodeResult => {
    const nodeStart = Date.now();
    const def = findNodeDefinition(node.data.nodeType, extraNodes);
    const cfg = (node.data.config ?? {}) as Record<string, unknown>;
    const ctx = mergeContext(input);
    const warnings: string[] = [];
    let output: unknown = input;
    let status: SimulationNodeResult['status'] = 'success';
    let error: string | null = null;
    let activeHandles: string[] = def?.outputs.map((o) => o.id) ?? ['out'];
    let sideEffectBlocked: string | null = null;

    // Missing required config check
    if (def) {
      for (const field of def.configFields) {
        if (field.required) {
          const val = cfg[field.key];
          if (val === undefined || val === null || String(val).trim() === '') {
            const msg = `Missing required config "${field.label}"`;
            warnings.push(msg);
            predictions.push({
              nodeId: node.id,
              nodeLabel: node.data.label,
              severity: 'error',
              category: 'missing_config',
              message: `${node.data.label}: ${msg}.`,
            });
            status = 'failed';
            error = msg;
          }
        }
      }
    } else {
      status = 'failed';
      error = `Unknown node type "${node.data.nodeType}"`;
    }

    if (node.data.nodeType in SIDE_EFFECT_MESSAGES) {
      sideEffectBlocked = SIDE_EFFECT_MESSAGES[node.data.nodeType];
      if (!blockedSideEffects.includes(`${node.data.label}: ${sideEffectBlocked}`)) {
        blockedSideEffects.push(`${node.data.label}: ${sideEffectBlocked}`);
      }
      predictions.push({
        nodeId: node.id,
        nodeLabel: node.data.label,
        severity: 'info',
        category: 'side_effect_blocked',
        message: `${node.data.label}: ${sideEffectBlocked}`,
      });
    }

    if (status !== 'failed') {
      try {
        switch (node.data.nodeType) {
          case 'trigger.manual': {
            output = normalizedSample;
            break;
          }
          case 'trigger.schedule': {
            const expr = String(cfg.cron || cfg.cronExpression || '').trim();
            if (expr) {
              const check = validateCronExpression(expr);
              if (!check.valid) {
                throw new Error(`Invalid cron expression: ${check.error}`);
              }
            }
            output = {
              ...(typeof normalizedSample === 'object' && normalizedSample !== null ? normalizedSample : { value: normalizedSample }),
              scheduledAt: new Date().toISOString(),
              cron: expr || '0 9 * * *',
              simulated: true,
            };
            break;
          }
          case 'trigger.webhook':
          case 'trigger.file_created':
          case 'trigger.file_modified': {
            output = normalizedSample;
            break;
          }

          case 'logic.if_else': {
            const leftRaw = String(cfg.leftExpression || '').trim();
            const op = String(cfg.operator || 'equals');
            const rightRaw = cfg.rightValue;
            const leftVal = leftRaw ? evaluateExpression(leftRaw, ctx) : undefined;
            const rightVal =
              typeof rightRaw === 'string' && rightRaw.includes('{{')
                ? safeInterpolate(rightRaw, ctx, warnings)
                : rightRaw;
            const matched = evaluateCondition(leftVal, op, rightVal);
            activeHandles = [matched ? 'true' : 'false'];
            output = {
              ...(typeof input === 'object' && input !== null ? input : { value: input }),
              _conditionResult: matched,
              _branch: matched ? 'true' : 'false',
            };
            break;
          }

          case 'logic.switch': {
            const expr = String(cfg.expression || 'input.type');
            const val = String(evaluateExpression(expr, ctx) ?? '');
            const caseA = String(cfg.caseA ?? '');
            const caseB = String(cfg.caseB ?? '');
            let branch = 'default';
            if (val === caseA) branch = 'case_a';
            else if (val === caseB) branch = 'case_b';
            activeHandles = [branch];
            output = {
              ...(typeof input === 'object' && input !== null ? input : { value: input }),
              _switchValue: val,
              _branch: branch,
            };
            break;
          }

          case 'logic.filter': {
            const cond = String(cfg.condition || 'input != null');
            if (Array.isArray(input)) {
              const filtered = input.filter((item) => Boolean(evaluateExpression(cond, { item, input: item })));
              output = filtered;
            } else {
              const passed = Boolean(evaluateExpression(cond, ctx));
              if (!passed) activeHandles = [];
              output = passed ? input : { filteredOut: true };
            }
            break;
          }

          case 'logic.merge': {
            output = cfg.mode === 'array' ? [input] : { ...(typeof input === 'object' && input !== null ? input : { value: input }) };
            break;
          }

          case 'logic.loop': {
            const itemsExpr = String(cfg.itemsExpression || 'input.items');
            const itemTransform = String(cfg.itemTransform || 'item');
            const rawItems = evaluateExpression(itemsExpr, ctx);
            if (!Array.isArray(rawItems)) {
              warnings.push(`Loop expression "${itemsExpr}" did not return an array; simulated empty loop.`);
              output = { items: [], count: 0 };
            } else {
              const capped = rawItems.slice(0, 50);
              const results = capped.map((item, index) =>
                evaluateExpression(itemTransform, { item, index, input })
              );
              output = { items: results, count: results.length, truncated: rawItems.length > 50 };
            }
            break;
          }

          case 'logic.set_variable': {
            const key = String(cfg.key || 'result').trim();
            const valExpr = String(cfg.valueExpression ?? '');
            const val = valExpr.includes('{{') ? safeInterpolate(valExpr, ctx, warnings) : valExpr;
            output = {
              ...(typeof input === 'object' && input !== null ? input : { value: input }),
              [key]: val,
            };
            break;
          }

          case 'logic.transform_json': {
            const rawTemplate = String(cfg.template || '{}');
            const interpolated = safeInterpolate(rawTemplate, ctx, warnings);
            try {
              output = JSON.parse(interpolated);
            } catch {
              throw new Error('Output JSON Template does not produce valid JSON after interpolation.');
            }
            break;
          }

          case 'logic.expression': {
            const expr = String(cfg.expression || '').trim();
            const evaluated = evaluateExpression(expr, ctx);
            output = {
              ...(typeof input === 'object' && input !== null ? input : {}),
              result: evaluated,
            };
            break;
          }

          case 'utility.datetime': {
            const now = new Date();
            output = {
              ...(typeof input === 'object' && input !== null ? input : {}),
              iso: now.toISOString(),
              unix: Math.floor(now.getTime() / 1000),
              timezone: String(cfg.timezone || 'UTC'),
            };
            break;
          }

          case 'utility.text_formatter': {
            let formatted = safeInterpolate(String(cfg.template || ''), ctx, warnings);
            if (cfg.transform === 'upper') formatted = formatted.toUpperCase();
            else if (cfg.transform === 'lower') formatted = formatted.toLowerCase();
            else if (cfg.transform === 'trim') formatted = formatted.trim();
            output = {
              ...(typeof input === 'object' && input !== null ? input : {}),
              formatted,
            };
            break;
          }

          case 'utility.random': {
            const min = Number(cfg.min ?? 1);
            const max = Number(cfg.max ?? 100);
            output = {
              ...(typeof input === 'object' && input !== null ? input : {}),
              random: Math.floor((min + max) / 2),
              simulated: true,
            };
            break;
          }

          case 'utility.uuid': {
            output = {
              ...(typeof input === 'object' && input !== null ? input : {}),
              uuid: '00000000-0000-4000-8000-000000000000',
              simulated: true,
            };
            break;
          }

          case 'utility.logger': {
            const message = safeInterpolate(String(cfg.message || ''), ctx, warnings);
            output = {
              ...(typeof input === 'object' && input !== null ? input : {}),
              logged: message,
              level: String(cfg.level || 'info'),
            };
            break;
          }

          case 'action.http_request': {
            const url = safeInterpolate(String(cfg.url || ''), ctx, warnings);
            if (!/^https?:\/\//i.test(url)) {
              throw new Error(`Invalid URL "${url}". Must start with http:// or https://.`);
            }
            if (isPrivateOrLoopbackHost(url)) {
              warnings.push('Private/loopback HTTP target will be blocked unless enabled in Settings.');
              predictions.push({
                nodeId: node.id,
                nodeLabel: node.data.label,
                severity: 'warning',
                category: 'error_prediction',
                message: `${node.data.label}: Target "${url}" looks like a private/loopback address (blocked by SSRF guard by default).`,
              });
            }
            output = {
              simulated: true,
              status: 200,
              method: String(cfg.method || 'GET'),
              url,
              data: { ok: true, note: 'Mocked HTTP response (no network request sent)' },
            };
            break;
          }

          case 'action.read_file': {
            const filePath = safeInterpolate(String(cfg.path || ''), ctx, warnings);
            if (filePath.includes('..')) {
              throw new Error(`Path "${filePath}" attempts directory traversal and will be blocked.`);
            }
            if (workspaceFiles.length > 0 && filePath && !workspaceFiles.includes(filePath)) {
              warnings.push(`File "${filePath}" was not found in the current workspace snapshot.`);
              predictions.push({
                nodeId: node.id,
                nodeLabel: node.data.label,
                severity: 'warning',
                category: 'error_prediction',
                message: `${node.data.label}: File "${filePath}" may be missing at runtime.`,
              });
            }
            output = {
              simulated: true,
              path: filePath,
              content: '[Simulated read — sample content]',
              exists: workspaceFiles.includes(filePath),
            };
            break;
          }

          case 'action.write_file': {
            const filePath = safeInterpolate(String(cfg.path || ''), ctx, warnings);
            if (filePath.includes('..')) {
              throw new Error(`Path "${filePath}" attempts directory traversal and will be blocked.`);
            }
            const content = safeInterpolate(String(cfg.content || ''), ctx, warnings);
            output = {
              simulated: true,
              action: cfg.append ? 'would_append' : 'would_write',
              path: filePath,
              bytePreview: content.length,
            };
            break;
          }

          case 'action.move_file':
          case 'action.copy_file': {
            const source = safeInterpolate(String(cfg.source || ''), ctx, warnings);
            const destination = safeInterpolate(String(cfg.destination || ''), ctx, warnings);
            if (source.includes('..') || destination.includes('..')) {
              throw new Error('Path traversal ("..") is blocked by workspace confinement.');
            }
            output = {
              simulated: true,
              action: node.data.nodeType === 'action.move_file' ? 'would_move' : 'would_copy',
              source,
              destination,
            };
            break;
          }

          case 'action.delete_file': {
            const filePath = safeInterpolate(String(cfg.path || ''), ctx, warnings);
            if (!cfg.confirmed) {
              warnings.push('Delete File requires explicit confirmation checkbox before real execution.');
              predictions.push({
                nodeId: node.id,
                nodeLabel: node.data.label,
                severity: 'warning',
                category: 'error_prediction',
                message: `${node.data.label}: Execution will halt unless "confirmed" is enabled.`,
              });
            }
            output = { simulated: true, action: 'would_delete', path: filePath, confirmed: Boolean(cfg.confirmed) };
            break;
          }

          case 'action.list_files': {
            output = {
              simulated: true,
              directory: String(cfg.directory || 'downloads'),
              files: workspaceFiles.slice(0, 10),
              count: workspaceFiles.length,
            };
            break;
          }

          case 'action.notify': {
            output = {
              simulated: true,
              wouldNotify: {
                title: safeInterpolate(String(cfg.title || 'FlowLite'), ctx, warnings),
                message: safeInterpolate(String(cfg.message || ''), ctx, warnings),
                level: String(cfg.level || 'info'),
              },
            };
            break;
          }

          case 'action.shell_command': {
            warnings.push('Shell commands must be allowlisted in Settings for real execution.');
            output = {
              simulated: true,
              wouldExecute: `${String(cfg.command || '')} ${String(cfg.args || '')}`.trim(),
            };
            break;
          }

          case 'action.discord_webhook': {
            output = {
              simulated: true,
              channel: 'discord',
              contentPreview: safeInterpolate(String(cfg.content || ''), ctx, warnings),
            };
            break;
          }

          case 'action.telegram_message': {
            output = {
              simulated: true,
              channel: 'telegram',
              chatId: String(cfg.chatId || '(default)'),
              textPreview: safeInterpolate(String(cfg.text || ''), ctx, warnings),
            };
            break;
          }

          case 'action.desktop_open_app': {
            output = {
              simulated: true,
              desktopAction: 'open_app',
              appName: String(cfg.appName || ''),
              arguments: String(cfg.arguments || ''),
              requiresConnectedAgent: true,
            };
            break;
          }

          case 'action.desktop_window_action': {
            output = {
              simulated: true,
              desktopAction: 'window_action',
              windowTitle: String(cfg.windowTitle || ''),
              operation: String(cfg.operation || 'focus'),
              requiresConnectedAgent: true,
            };
            break;
          }

          case 'action.desktop_mouse_keyboard': {
            if (!cfg.confirmed) {
              warnings.push('Desktop input automation requires explicit confirmation before real execution.');
            }
            output = {
              simulated: true,
              desktopAction: 'mouse_keyboard',
              inputType: String(cfg.inputType || 'type'),
              requiresConfirmation: true,
              requiresConnectedAgent: true,
            };
            break;
          }

          case 'action.desktop_file_op': {
            output = {
              simulated: true,
              desktopAction: 'file_op',
              operation: String(cfg.operation || 'list'),
              sourcePath: String(cfg.sourcePath || ''),
              destinationPath: String(cfg.destinationPath || ''),
              requiresConnectedAgent: true,
            };
            break;
          }

          case 'action.desktop_screenshot': {
            if (!cfg.confirmed) {
              warnings.push('Desktop screenshot requires explicit authorization before real execution.');
            }
            output = {
              simulated: true,
              desktopAction: 'screenshot',
              label: String(cfg.label || 'capture'),
              requiresConfirmation: true,
              requiresConnectedAgent: true,
            };
            break;
          }

          case 'action.gmail_send':
          case 'action.sendgrid_email':
          case 'action.resend_email': {
            output = {
              simulated: true,
              connector: node.data.nodeType,
              wouldSendTo: safeInterpolate(String(cfg.to || ''), ctx, warnings),
              subject: safeInterpolate(String(cfg.subject || ''), ctx, warnings),
            };
            break;
          }

          case 'action.gmail_list': {
            output = {
              simulated: true,
              connector: 'gmail',
              query: safeInterpolate(String(cfg.query || 'is:unread'), ctx, warnings),
              messages: [{ id: 'sim-msg-1', subject: 'Simulated email match' }],
            };
            break;
          }

          case 'action.sheets_append': {
            output = {
              simulated: true,
              connector: 'google_sheets',
              spreadsheetId: safeInterpolate(String(cfg.spreadsheetId || ''), ctx, warnings),
              range: safeInterpolate(String(cfg.range || 'Sheet1!A:Z'), ctx, warnings),
              wouldAppend: safeInterpolate(String(cfg.values || '[]'), ctx, warnings),
            };
            break;
          }

          case 'action.calendar_create_event': {
            output = {
              simulated: true,
              connector: 'google_calendar',
              summary: safeInterpolate(String(cfg.summary || ''), ctx, warnings),
              startIso: safeInterpolate(String(cfg.startIso || ''), ctx, warnings),
              endIso: safeInterpolate(String(cfg.endIso || ''), ctx, warnings),
            };
            break;
          }

          case 'action.drive_list_files': {
            output = {
              simulated: true,
              connector: 'google_drive',
              query: safeInterpolate(String(cfg.query || 'trashed = false'), ctx, warnings),
              files: [{ id: 'sim-file-1', name: 'sample-doc.pdf' }],
            };
            break;
          }

          case 'action.slack_message':
          case 'action.teams_message':
          case 'action.twilio_sms': {
            output = {
              simulated: true,
              connector: node.data.nodeType,
              target: safeInterpolate(String(cfg.channel || cfg.to || cfg.title || ''), ctx, warnings),
              textPreview: safeInterpolate(String(cfg.text || cfg.body || ''), ctx, warnings),
            };
            break;
          }

          case 'action.notion_create_page':
          case 'action.airtable_create_record':
          case 'action.trello_create_card':
          case 'action.linear_create_issue':
          case 'action.jira_create_issue':
          case 'action.clickup_create_task':
          case 'action.asana_create_task':
          case 'action.hubspot_create_contact': {
            output = {
              simulated: true,
              connector: node.data.nodeType,
              action: 'would_create',
              titlePreview: safeInterpolate(
                String(cfg.title || cfg.name || cfg.summary || cfg.email || cfg.tableName || ''),
                ctx,
                warnings
              ),
            };
            break;
          }

          case 'action.stripe_list_charges':
          case 'action.shopify_list_orders':
          case 'action.supabase_query': {
            output = {
              simulated: true,
              connector: node.data.nodeType,
              items: [],
              note: 'Read-only simulated response (no external API call made).',
            };
            break;
          }

          case 'action.ai_agent': {
            const keyName = String(cfg.credentialKeyName || '').trim();
            if (!keyName) {
              warnings.push('No Vault API Key Name selected. Add one in Integrations → API Keys Vault.');
            }
            output = {
              simulated: true,
              keyUsed: keyName || '(not configured)',
              model: String(cfg.model || '(vault default)'),
              text: `[Simulated AI Agent response for prompt: "${safeInterpolate(String(cfg.prompt || ''), ctx, warnings).slice(0, 80)}"]`,
              result: { simulated: true, ok: true },
            };
            break;
          }

          default: {
            output = {
              ...(typeof input === 'object' && input !== null ? input : {}),
              simulatedNode: node.data.nodeType,
              simulated: true,
            };
            break;
          }
        }
      } catch (err) {
        status = 'failed';
        error = err instanceof Error ? err.message : 'Simulation error';
        predictions.push({
          nodeId: node.id,
          nodeLabel: node.data.label,
          severity: 'error',
          category: error.toLowerCase().includes('expression') || error.toLowerCase().includes('token')
            ? 'expression'
            : 'error_prediction',
          message: `${node.data.label}: ${error}`,
        });
      }
    }

    return {
      nodeId: node.id,
      nodeLabel: node.data.label,
      nodeType: node.data.nodeType,
      status,
      simulated: true,
      sideEffectBlocked,
      activeHandles,
      input,
      output,
      durationMs: Math.max(1, Date.now() - nodeStart),
      startedAt: new Date(nodeStart).toISOString(),
      error,
      warnings,
    };
  };

  if (mode === 'node' && options.targetNodeId) {
    const target = nodeMap.get(options.targetNodeId);
    if (!target) {
      predictions.push({
        severity: 'error',
        category: 'connection',
        message: `Target node "${options.targetNodeId}" was not found in this workflow.`,
      });
    } else {
      const res = simulateSingleNode(target, normalizedSample);
      nodeResults.push(res);
      timeline.push({
        order: 1,
        nodeId: res.nodeId,
        nodeLabel: res.nodeLabel,
        nodeType: res.nodeType,
        status: res.status,
        branchTaken: res.activeHandles?.join(', ') ?? null,
        durationMs: res.durationMs,
        sideEffectBlocked: res.sideEffectBlocked,
      });
    }
  } else {
    // Full graph traversal respecting conditional branches
    const entryNodes = workflow.nodes.filter((n) => n.data.nodeType.startsWith('trigger.'));
    const roots =
      entryNodes.length > 0
        ? entryNodes
        : workflow.nodes.filter((n) => !workflow.edges.some((e) => e.target === n.id));

    if (roots.length === 0 && workflow.nodes.length > 0) {
      roots.push(workflow.nodes[0]);
    }

    const queue: { nodeId: string; input: unknown }[] = roots.map((n) => ({
      nodeId: n.id,
      input: normalizedSample,
    }));
    const visited = new Set<string>();
    const MAX_STEPS = 100;

    while (queue.length > 0 && nodeResults.length < MAX_STEPS) {
      const current = queue.shift()!;
      if (visited.has(current.nodeId)) continue;
      const node = nodeMap.get(current.nodeId);
      if (!node) continue;
      visited.add(current.nodeId);

      const res = simulateSingleNode(node, current.input);
      nodeResults.push(res);

      const outgoing = workflow.edges.filter((e) => e.source === node.id);
      let branchTaken: string | null = null;

      if (res.status !== 'failed') {
        const activeSet = new Set(res.activeHandles ?? ['out']);
        const chosenEdges = outgoing.filter((e) => !e.sourceHandle || activeSet.has(e.sourceHandle));
        if (node.data.nodeType === 'logic.if_else' || node.data.nodeType === 'logic.switch') {
          branchTaken = res.activeHandles?.[0] ?? null;
        }
        for (const edge of chosenEdges) {
          queue.push({ nodeId: edge.target, input: res.output });
        }
      }

      timeline.push({
        order: timeline.length + 1,
        nodeId: res.nodeId,
        nodeLabel: res.nodeLabel,
        nodeType: res.nodeType,
        status: res.status,
        branchTaken,
        durationMs: res.durationMs,
        sideEffectBlocked: res.sideEffectBlocked,
      });
    }
  }

  const hasError =
    nodeResults.some((r) => r.status === 'failed') ||
    validationIssues.some((i) => i.severity === 'error');
  const hasWarning =
    nodeResults.some((r) => r.warnings.length > 0) ||
    predictions.some((p) => p.severity === 'warning') ||
    validationIssues.some((i) => i.severity === 'warning');

  const finishedAt = new Date().toISOString();
  return {
    simulationId,
    workflowId: workflow.id,
    workflowName: workflow.name,
    simulated: true,
    mode,
    targetNodeId: options.targetNodeId,
    sampleInput: normalizedSample,
    status: hasError ? 'failed' : hasWarning ? 'warning' : 'passed',
    startedAt,
    finishedAt,
    durationMs: Math.max(1, Date.now() - startedMs),
    nodeResults,
    timeline,
    predictions,
    validationIssues,
    blockedSideEffects,
  };
}
