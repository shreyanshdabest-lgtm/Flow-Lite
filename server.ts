import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import express, { type Request, type Response, type NextFunction } from 'express';
import { WebSocketServer, WebSocket } from 'ws';
import dotenv from 'dotenv';
import { BUILTIN_NODES, INTEGRATIONS } from './shared/nodeRegistry';
import { WORKFLOW_TEMPLATES } from './shared/templates';
import { isValidTimezone, validateCronExpression } from './shared/cron';
import { validateWorkflowGraph } from './shared/validation';
import type { WsEvent } from './shared/types';
import {
  clearDesktopAuditLogs,
  clearExecutions,
  createSchedule,
  createWorkflow,
  deleteExecution,
  deleteSchedule,
  deleteUserApiKey,
  deleteWorkflow,
  exportBackupSnapshot,
  getDashboardMetrics,
  getDatabaseInfo,
  getDb,
  getExecutionById,
  getIntegrationConfig,
  getIntegrationSecret,
  getScheduleById,
  getSettings,
  getWorkflowById,
  listCopilotBuilds,
  listDesktopAuditLogs,
  listExecutions,
  listIntegrationConfigs,
  listNotifications,
  listRepairRecords,
  listSchedules,
  listUserApiKeys,
  listWorkflows,
  listWorkflowVersions,
  markAllNotificationsRead,
  restoreBackupSnapshot,
  saveIntegrationConfig,
  saveSettings,
  saveUserApiKey,
  updateSchedule,
  updateWorkflow,
} from './backend/db';
import { testConnectorIntegration, testUserApiKeyConnection } from './backend/connectors';
import { cancelExecution, executeWorkflow } from './backend/engine';
import {
  discoverPlugins,
  getEnabledPluginNodes,
  installPlugin,
  togglePlugin,
  uninstallPlugin,
} from './backend/plugins';
import {
  assertSafeHttpUrl,
  checkRateLimit,
  ensureWorkspaceDir,
  isPersistentSecretKeyConfigured,
  resolveWorkspacePath,
  sanitizeWebhookSecretMatch,
  WORKSPACE_DIR,
} from './backend/security';
import { startScheduler } from './backend/scheduler';
import {
  getLiveBuildStatus,
  LiveBuildSession,
  transcribeAudioClip,
} from './backend/liveBuild';
import { runParallelBuild } from './backend/parallelBuilders';
import { runWorkflowSimulation } from './backend/simulator';
import {
  applyApprovedRepair,
  diagnoseAndProposeRepair,
  rejectRepairProposal,
  rollbackWorkflowToVersion,
} from './backend/selfHealing';
import {
  attachDesktopAgentSocket,
  executeDesktopAction,
  generatePairingToken,
  getDesktopAgentStatus,
  handleDesktopControl,
  setDesktopBroadcaster,
  updateDesktopConfig,
} from './backend/desktopAgent';

dotenv.config();

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

// Initialize SQLite database & sandboxed workspace
getDb();
ensureWorkspaceDir();

const app = express();
const server = http.createServer(app);

// WebSocket servers routed cleanly via noServer upgrade handler on port 3000
const wss = new WebSocketServer({ noServer: true });
const desktopWss = new WebSocketServer({ noServer: true });
const clients = new Set<WebSocket>();

function broadcast(event: WsEvent): void {
  const payload = JSON.stringify(event);
  for (const client of clients) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(payload);
    }
  }
}

setDesktopBroadcaster(broadcast);

server.on('upgrade', (request, socket, head) => {
  try {
    const reqUrl = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
    if (reqUrl.pathname === '/ws') {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    } else if (reqUrl.pathname === '/ws/desktop') {
      const token =
        reqUrl.searchParams.get('token') ||
        (typeof request.headers.authorization === 'string'
          ? request.headers.authorization.replace(/^Bearer\s+/i, '')
          : undefined);
      desktopWss.handleUpgrade(request, socket, head, (ws) => {
        attachDesktopAgentSocket(ws, token);
      });
    } else {
      socket.destroy();
    }
  } catch {
    socket.destroy();
  }
});

wss.on('connection', (ws) => {
  clients.add(ws);
  const liveSession = new LiveBuildSession();
  ws.send(JSON.stringify({ type: 'connected', timestamp: new Date().toISOString() } satisfies WsEvent));

  const sendJson = (payload: Record<string, unknown>) => {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  };

  ws.on('message', (raw) => {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(String(raw)) as Record<string, unknown>;
    } catch {
      return;
    }
    const type = typeof msg.type === 'string' ? msg.type : '';
    if (type === 'livebuild:start') {
      const status = getLiveBuildStatus();
      sendJson({
        type: 'livebuild:ready',
        ...status,
        timestamp: new Date().toISOString(),
      });
    } else if (type === 'livebuild:reset') {
      liveSession.reset();
      sendJson({
        type: 'livebuild:status',
        stage: 'listening',
        message: 'Workspace cleared. Ready for your next idea.',
        timestamp: new Date().toISOString(),
      });
    } else if (type === 'livebuild:sync') {
      if (msg.state && typeof msg.state === 'object') {
        liveSession.syncState(msg.state as Partial<typeof liveSession.state>);
      }
    } else if (type === 'livebuild:stop') {
      liveSession.cancelActive();
      sendJson({
        type: 'livebuild:status',
        stage: 'ready',
        message: 'Paused listening',
        timestamp: new Date().toISOString(),
      });
    } else if (type === 'livebuild:chunk') {
      const text = typeof msg.text === 'string' ? msg.text : '';
      const requestId =
        typeof msg.requestId === 'string' ? msg.requestId : `lb-${Date.now()}`;
      const isFinal = Boolean(msg.isFinal);
      void liveSession.processSegment(
        text,
        { requestId, isFinal },
        {
          onStatus: (stage, message) => {
            sendJson({
              type: 'livebuild:status',
              stage,
              message,
              timestamp: new Date().toISOString(),
            });
          },
          onPatch: (payload) => {
            sendJson({
              type: 'livebuild:patch',
              patch: payload.patch,
              state: payload.state,
              validationIssues: payload.validationIssues,
              safetyWarnings: payload.safetyWarnings,
              highlightNodeId: payload.highlightNodeId,
              highlightMode: payload.highlightMode,
              summary: payload.summary,
              timestamp: new Date().toISOString(),
            });
          },
          onSummary: (message, workflowName) => {
            sendJson({
              type: 'livebuild:summary',
              message,
              workflowName,
              timestamp: new Date().toISOString(),
            });
          },
          onError: (code, message) => {
            sendJson({
              type: 'livebuild:error',
              code,
              message,
              timestamp: new Date().toISOString(),
            });
          },
          onDone: (info) => {
            sendJson({
              type: 'livebuild:done',
              ...info,
              timestamp: new Date().toISOString(),
            });
          },
        }
      );
    } else if (type === 'livebuild:parallel') {
      const prompt = typeof msg.prompt === 'string' ? msg.prompt : '';
      const baseState =
        msg.baseState && typeof msg.baseState === 'object'
          ? (msg.baseState as typeof liveSession.state)
          : liveSession.state;
      void runParallelBuild({
        prompt,
        baseState,
        provider:
          msg.provider === 'gemini' || msg.provider === 'deterministic' ? msg.provider : undefined,
        model: typeof msg.model === 'string' ? msg.model : undefined,
        broadcast: (ev) => {
          sendJson(ev as unknown as Record<string, unknown>);
        },
      })
        .then((res) => {
          liveSession.syncState(res.state);
        })
        .catch((err) => {
          sendJson({
            type: 'livebuild:error',
            code: 'PARALLEL_BUILD_ERROR',
            message: err instanceof Error ? err.message : 'Parallel build failed',
            timestamp: new Date().toISOString(),
          });
        });
    }
  });

  ws.on('close', () => {
    liveSession.cancelActive();
    clients.delete(ws);
  });
  ws.on('error', () => {
    liveSession.cancelActive();
    clients.delete(ws);
  });
});

// Strict CORS configuration (same-origin by default or explicit allowlist)
const allowedOrigins = (process.env.FLOWLITE_ALLOWED_ORIGINS || '')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);

app.use((req: Request, res: Response, next: NextFunction) => {
  const origin = req.headers.origin;
  if (origin) {
    const reqHost = req.headers['x-forwarded-host'] || req.headers.host;
    let isSameOrigin = false;
    try {
      const originHost = new URL(origin).host;
      isSameOrigin = Boolean(reqHost && originHost === reqHost);
    } catch {
      isSameOrigin = false;
    }
    if (isSameOrigin || allowedOrigins.includes(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Flowlite-Secret');
    }
  }
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  next();
});

app.post('/api/live-build/transcribe', express.json({ limit: '10mb' }), async (req, res) => {
  if (!process.env.GEMINI_API_KEY) {
    res.status(503).json({
      error: 'GEMINI_API_KEY is not configured. Set it in Settings > Secrets to transcribe audio.',
    });
    return;
  }
  const { audioBase64, mimeType } = req.body ?? {};
  if (typeof audioBase64 !== 'string' || !audioBase64.trim()) {
    res.status(400).json({ error: 'audioBase64 is required.' });
    return;
  }
  try {
    const transcript = await transcribeAudioClip(audioBase64, String(mimeType || 'audio/webm'));
    res.json({ transcript });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Audio transcription failed.',
    });
  }
});

app.use(express.json({ limit: '2mb' }));

// Health check
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, engine: 'node-sqlite', timestamp: new Date().toISOString() });
});

// Live Build status
app.get('/api/live-build/status', (_req, res) => {
  res.json(getLiveBuildStatus());
});

// Dashboard metrics (100% derived from SQLite)
app.get('/api/dashboard', (_req, res) => {
  res.json(getDashboardMetrics());
});

// Node registry (built-in + enabled plugins)
app.get('/api/nodes', (_req, res) => {
  res.json([...BUILTIN_NODES, ...getEnabledPluginNodes()]);
});

// Templates
app.get('/api/templates', (_req, res) => {
  res.json(WORKFLOW_TEMPLATES);
});

app.post('/api/templates/:id/import', (req, res) => {
  const tpl = WORKFLOW_TEMPLATES.find((t) => t.id === req.params.id);
  if (!tpl) {
    res.status(404).json({ error: 'Template not found' });
    return;
  }
  const workflow = createWorkflow({
    name: tpl.name,
    description: tpl.description,
    tags: [tpl.category.toLowerCase(), 'template'],
    nodes: JSON.parse(JSON.stringify(tpl.nodes)),
    edges: JSON.parse(JSON.stringify(tpl.edges)),
  });
  res.status(201).json(workflow);
});

// Workflows CRUD
app.get('/api/workflows', (_req, res) => {
  res.json(listWorkflows());
});

app.get('/api/workflows/:id', (req, res) => {
  const wf = getWorkflowById(req.params.id);
  if (!wf) {
    res.status(404).json({ error: 'Workflow not found' });
    return;
  }
  res.json(wf);
});

app.post('/api/workflows', (req, res) => {
  const { name, description, isActive, tags, nodes, edges } = req.body ?? {};
  if (typeof name !== 'string' || !name.trim()) {
    res.status(400).json({ error: 'Workflow name is required' });
    return;
  }
  const wf = createWorkflow({
    name,
    description,
    isActive: isActive !== undefined ? Boolean(isActive) : true,
    tags: Array.isArray(tags) ? tags.map(String) : [],
    nodes: Array.isArray(nodes) ? nodes : [],
    edges: Array.isArray(edges) ? edges : [],
  });
  res.status(201).json(wf);
});

app.put('/api/workflows/:id', (req, res) => {
  const { name, description, isActive, tags, nodes, edges } = req.body ?? {};
  const updated = updateWorkflow(req.params.id, {
    ...(name !== undefined ? { name: String(name) } : {}),
    ...(description !== undefined ? { description: String(description) } : {}),
    ...(isActive !== undefined ? { isActive: Boolean(isActive) } : {}),
    ...(Array.isArray(tags) ? { tags: tags.map(String) } : {}),
    ...(Array.isArray(nodes) ? { nodes } : {}),
    ...(Array.isArray(edges) ? { edges } : {}),
  });
  if (!updated) {
    res.status(404).json({ error: 'Workflow not found' });
    return;
  }
  res.json(updated);
});

app.delete('/api/workflows/:id', (req, res) => {
  const ok = deleteWorkflow(req.params.id);
  if (!ok) {
    res.status(404).json({ error: 'Workflow not found' });
    return;
  }
  res.json({ deleted: true });
});

app.post('/api/workflows/:id/validate', (req, res) => {
  const wf = getWorkflowById(req.params.id);
  if (!wf) {
    res.status(404).json({ error: 'Workflow not found' });
    return;
  }
  const nodes = Array.isArray(req.body?.nodes) ? req.body.nodes : wf.nodes;
  const edges = Array.isArray(req.body?.edges) ? req.body.edges : wf.edges;
  const issues = validateWorkflowGraph(nodes, edges, getEnabledPluginNodes());
  res.json({ valid: issues.every((i) => i.severity !== 'error'), issues });
});

app.post('/api/workflows/:id/run', async (req, res) => {
  const wf = getWorkflowById(req.params.id);
  if (!wf) {
    res.status(404).json({ error: 'Workflow not found' });
    return;
  }
  try {
    const execution = await executeWorkflow(wf, {
      triggerType: 'manual',
      initialPayload: req.body?.payload,
      broadcast,
    });
    res.json(execution);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Execution failed' });
  }
});

// Incoming webhook trigger
app.post('/api/webhooks/:workflowId', async (req, res) => {
  const settings = getSettings();
  const clientIp = req.ip || 'unknown';
  if (!checkRateLimit(`wh:${req.params.workflowId}:${clientIp}`, settings.webhookRateLimitPerMin)) {
    res.status(429).json({ error: 'Webhook rate limit exceeded' });
    return;
  }
  const wf = getWorkflowById(req.params.workflowId);
  if (!wf || !wf.isActive) {
    res.status(404).json({ error: 'Active workflow not found for webhook' });
    return;
  }
  const expectedSecret =
    getIntegrationSecret('webhooks', 'webhookSecret') || process.env.FLOWLITE_WEBHOOK_SECRET || '';
  const triggerNode = wf.nodes.find((n) => n.data.nodeType === 'trigger.webhook');
  const requireSecret = Boolean(triggerNode?.data?.config?.requireSecret) || Boolean(expectedSecret);
  if (requireSecret) {
    const provided = req.header('x-flowlite-secret');
    if (!expectedSecret || !sanitizeWebhookSecretMatch(provided, expectedSecret)) {
      res.status(401).json({ error: 'Invalid or missing x-flowlite-secret header' });
      return;
    }
  }
  const execution = await executeWorkflow(wf, {
    triggerType: 'webhook',
    initialPayload: req.body ?? {},
    broadcast,
  });
  res.json({
    executionId: execution.id,
    status: execution.status,
    durationMs: execution.durationMs,
  });
});

// Executions
app.get('/api/executions', (req, res) => {
  const status = typeof req.query.status === 'string' ? req.query.status : undefined;
  const search = typeof req.query.search === 'string' ? req.query.search : undefined;
  const limit = typeof req.query.limit === 'string' ? Number(req.query.limit) : 100;
  res.json(listExecutions({ status, search, limit }));
});

app.get('/api/executions/:id', (req, res) => {
  const exec = getExecutionById(req.params.id);
  if (!exec) {
    res.status(404).json({ error: 'Execution not found' });
    return;
  }
  res.json(exec);
});

app.post('/api/executions/:id/cancel', (req, res) => {
  const ok = cancelExecution(req.params.id);
  res.json({ cancelled: ok });
});

app.delete('/api/executions/:id', (req, res) => {
  const ok = deleteExecution(req.params.id);
  res.json({ deleted: ok });
});

app.delete('/api/executions', (req, res) => {
  const olderThanDays =
    typeof req.query.olderThanDays === 'string' ? Number(req.query.olderThanDays) : undefined;
  const deletedCount = clearExecutions(
    olderThanDays !== undefined && !Number.isNaN(olderThanDays) ? olderThanDays : undefined
  );
  res.json({ deletedCount });
});

// Schedules
app.get('/api/schedules', (_req, res) => {
  res.json(listSchedules());
});

app.post('/api/schedules', (req, res) => {
  const { workflowId, name, frequency, cronExpression, runAt, timezone, enabled } = req.body ?? {};
  if (!workflowId || !frequency) {
    res.status(400).json({ error: 'workflowId and frequency are required' });
    return;
  }
  if (frequency === 'cron') {
    const check = validateCronExpression(String(cronExpression || ''));
    if (!check.valid) {
      res.status(400).json({ error: check.error });
      return;
    }
  }
  if (timezone && !isValidTimezone(String(timezone))) {
    res.status(400).json({ error: 'Invalid timezone identifier' });
    return;
  }
  try {
    const schedule = createSchedule({
      workflowId: String(workflowId),
      name: String(name || ''),
      frequency,
      cronExpression: cronExpression ? String(cronExpression) : null,
      runAt: runAt ? String(runAt) : null,
      timezone: timezone ? String(timezone) : undefined,
      enabled: enabled !== undefined ? Boolean(enabled) : true,
    });
    res.status(201).json(schedule);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create schedule' });
  }
});

app.put('/api/schedules/:id', (req, res) => {
  const existing = getScheduleById(req.params.id);
  if (!existing) {
    res.status(404).json({ error: 'Schedule not found' });
    return;
  }
  const { name, frequency, cronExpression, runAt, timezone, enabled } = req.body ?? {};
  const nextFreq = frequency || existing.frequency;
  const nextCron = cronExpression !== undefined ? cronExpression : existing.cronExpression;
  if (nextFreq === 'cron') {
    const check = validateCronExpression(String(nextCron || ''));
    if (!check.valid) {
      res.status(400).json({ error: check.error });
      return;
    }
  }
  if (timezone && !isValidTimezone(String(timezone))) {
    res.status(400).json({ error: 'Invalid timezone identifier' });
    return;
  }
  const updated = updateSchedule(req.params.id, {
    ...(name !== undefined ? { name: String(name) } : {}),
    ...(frequency !== undefined ? { frequency } : {}),
    ...(cronExpression !== undefined ? { cronExpression: cronExpression ? String(cronExpression) : null } : {}),
    ...(runAt !== undefined ? { runAt: runAt ? String(runAt) : null } : {}),
    ...(timezone !== undefined ? { timezone: String(timezone) } : {}),
    ...(enabled !== undefined ? { enabled: Boolean(enabled) } : {}),
  });
  res.json(updated);
});

app.delete('/api/schedules/:id', (req, res) => {
  const ok = deleteSchedule(req.params.id);
  res.json({ deleted: ok });
});

// Integrations
app.get('/api/integrations', (_req, res) => {
  const configs = listIntegrationConfigs();
  const configMap = new Map(configs.map((c) => [c.integrationId, c]));
  res.json({
    definitions: INTEGRATIONS,
    configs: INTEGRATIONS.map((def) => {
      return (
        configMap.get(def.id) ?? {
          integrationId: def.id,
          enabled: def.id === 'filesystem' || def.id === 'http' || def.id === 'webhooks',
          settings: {},
          hasSecrets: {},
          lastTestedAt: null,
          lastTestStatus: null,
          lastTestMessage: null,
          updatedAt: new Date().toISOString(),
        }
      );
    }),
    persistentSecretKeyConfigured: isPersistentSecretKeyConfigured(),
  });
});

app.put('/api/integrations/:id', (req, res) => {
  const def = INTEGRATIONS.find((i) => i.id === req.params.id);
  if (!def) {
    res.status(404).json({ error: 'Integration not found' });
    return;
  }
  const { enabled, settings, secrets } = req.body ?? {};
  const saved = saveIntegrationConfig({
    integrationId: def.id,
    enabled: Boolean(enabled),
    settings: settings && typeof settings === 'object' ? settings : {},
    secrets: secrets && typeof secrets === 'object' ? secrets : {},
  });
  res.json(saved);
});

app.post('/api/integrations/:id/test', async (req, res) => {
  const def = INTEGRATIONS.find((i) => i.id === req.params.id);
  if (!def) {
    res.status(404).json({ error: 'Integration not found' });
    return;
  }
  const existing = getIntegrationConfig(def.id);
  let status: 'ok' | 'error' = 'ok';
  let message = 'Connection verified.';

  try {
    if (def.id === 'filesystem') {
      ensureWorkspaceDir();
      const testPath = resolveWorkspacePath(existing?.settings?.defaultSubfolder || 'inbox');
      fs.mkdirSync(testPath, { recursive: true });
      message = `Workspace directory accessible (${path.relative(process.cwd(), testPath)}).`;
    } else if (def.id === 'webhooks') {
      const hasSecret = Boolean(getIntegrationSecret('webhooks', 'webhookSecret') || process.env.FLOWLITE_WEBHOOK_SECRET);
      message = hasSecret
        ? 'Webhook receiver active with secret verification enabled.'
        : 'Webhook receiver active at /api/webhooks/{workflowId} (add a secret to require header auth).';
    } else if (def.id === 'http') {
      const response = await fetch('https://api.github.com/zen', {
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      message = `Outbound HTTPS verified (status ${response.status}).`;
    } else if (def.id === 'github') {
      const token = getIntegrationSecret('github', 'token');
      const headers: Record<string, string> = { Accept: 'application/vnd.github+json' };
      if (token) headers.Authorization = `Bearer ${token}`;
      const response = await fetch('https://api.github.com/rate_limit', {
        headers,
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) throw new Error(`GitHub API returned HTTP ${response.status}`);
      const data = (await response.json()) as { rate?: { remaining?: number } };
      message = `GitHub API reachable. Remaining quota: ${data.rate?.remaining ?? 'unknown'}.`;
    } else if (def.id === 'telegram') {
      const token = getIntegrationSecret('telegram', 'botToken');
      if (!token) throw new Error('Bot token is not configured.');
      const response = await fetch(`https://api.telegram.org/bot${encodeURIComponent(token)}/getMe`, {
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) throw new Error(`Telegram API returned HTTP ${response.status}`);
      const data = (await response.json()) as { result?: { username?: string } };
      message = `Connected to Telegram bot @${data.result?.username || 'unknown'}.`;
    } else if (def.id === 'discord') {
      const url = getIntegrationSecret('discord', 'webhookUrl');
      if (!url) throw new Error('Discord webhook URL is not configured.');
      const parsed = assertSafeHttpUrl(url, false);
      if (!parsed.hostname.includes('discord.com') && !parsed.hostname.includes('discordapp.com')) {
        throw new Error('URL does not appear to be a Discord webhook endpoint.');
      }
      message = 'Discord webhook URL format validated and encrypted.';
    } else if (def.id === 'email_smtp') {
      const host = existing?.settings?.host;
      if (!host) throw new Error('SMTP host is not configured.');
      message = `SMTP configuration saved for ${host}:${existing?.settings?.port || '587'}.`;
    } else {
      message = await testConnectorIntegration(def.id);
    }
  } catch (err) {
    status = 'error';
    message = err instanceof Error ? err.message : 'Test failed';
  }

  const updated = saveIntegrationConfig({
    integrationId: def.id,
    enabled: existing?.enabled ?? status === 'ok',
    settings: existing?.settings ?? {},
    lastTestedAt: new Date().toISOString(),
    lastTestStatus: status,
    lastTestMessage: message,
  });

  res.json({ status, message, config: updated });
});

// Bring-Your-Own API Keys Vault (AES-256-GCM encrypted; plaintext secrets never returned)
app.get('/api/api-keys', (_req, res) => {
  res.json(listUserApiKeys());
});

app.post('/api/api-keys', (req, res) => {
  const body = req.body ?? {};
  if (typeof body.name !== 'string' || !body.name.trim()) {
    res.status(400).json({ error: 'Key name is required (e.g. OPENAI_API_KEY).' });
    return;
  }
  if (typeof body.baseUrl === 'string' && body.baseUrl.trim()) {
    try {
      const parsed = new URL(body.baseUrl.trim());
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        res.status(400).json({ error: 'Base URL must use http:// or https://.' });
        return;
      }
    } catch {
      res.status(400).json({ error: 'Base URL must be a valid URL.' });
      return;
    }
  }
  const allowedProviders = new Set(['openai', 'anthropic', 'groq', 'openrouter', 'mistral', 'google', 'custom']);
  const allowedSchemes = new Set(['bearer', 'x_api_key', 'basic', 'raw_header']);
  const provider = (
    typeof body.provider === 'string' && allowedProviders.has(body.provider) ? body.provider : 'custom'
  ) as import('./shared/types').ApiKeyProvider;
  const authScheme =
    typeof body.authScheme === 'string' && allowedSchemes.has(body.authScheme)
      ? (body.authScheme as import('./shared/types').ApiKeyAuthScheme)
      : undefined;

  try {
    const saved = saveUserApiKey({
      name: String(body.name),
      label: typeof body.label === 'string' ? body.label : undefined,
      provider,
      apiKey: typeof body.apiKey === 'string' ? body.apiKey : undefined,
      baseUrl: typeof body.baseUrl === 'string' ? body.baseUrl : undefined,
      defaultModel: typeof body.defaultModel === 'string' ? body.defaultModel : undefined,
      authHeader: typeof body.authHeader === 'string' ? body.authHeader : undefined,
      authScheme,
      description: typeof body.description === 'string' ? body.description : undefined,
    });
    res.status(201).json(saved);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to save API key' });
  }
});

app.delete('/api/api-keys/:id', (req, res) => {
  const deleted = deleteUserApiKey(req.params.id);
  if (!deleted) {
    res.status(404).json({ error: 'API key not found' });
    return;
  }
  res.json({ deleted: true });
});

app.post('/api/api-keys/:name/test', async (req, res) => {
  try {
    const result = await testUserApiKeyConnection(req.params.name);
    res.json(result);
  } catch (err) {
    res.json({ ok: false, message: err instanceof Error ? err.message : 'Test failed' });
  }
});

// Plugins
app.get('/api/plugins', (_req, res) => {
  res.json(discoverPlugins());
});

app.post('/api/plugins/:id/install', (req, res) => {
  try {
    const plugin = installPlugin(req.params.id, Boolean(req.body?.consentGranted));
    res.json(plugin);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Install failed' });
  }
});

app.post('/api/plugins/:id/toggle', (req, res) => {
  try {
    const plugin = togglePlugin(req.params.id, Boolean(req.body?.enabled));
    res.json(plugin);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Toggle failed' });
  }
});

app.post('/api/plugins/:id/uninstall', (req, res) => {
  try {
    const plugin = uninstallPlugin(req.params.id);
    res.json(plugin);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Uninstall failed' });
  }
});

// Workspace sandbox file viewer (strictly read-only list inside WORKSPACE_DIR)
function listFilesRecursive(dir: string, base: string, depth = 0): { path: string; sizeBytes: number; modifiedAt: string }[] {
  if (depth > 3 || !fs.existsSync(dir)) return [];
  const results: { path: string; sizeBytes: number; modifiedAt: string }[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...listFilesRecursive(full, base, depth + 1));
    } else if (entry.isFile()) {
      const stat = fs.statSync(full);
      results.push({
        path: path.relative(base, full).replace(/\\/g, '/'),
        sizeBytes: stat.size,
        modifiedAt: stat.mtime.toISOString(),
      });
    }
  }
  return results;
}

app.get('/api/workspace/files', (_req, res) => {
  ensureWorkspaceDir();
  res.json({
    workspaceDir: path.relative(process.cwd(), WORKSPACE_DIR),
    files: listFilesRecursive(WORKSPACE_DIR, WORKSPACE_DIR),
  });
});

// Notifications
app.get('/api/notifications', (_req, res) => {
  res.json(listNotifications());
});

app.post('/api/notifications/read-all', (_req, res) => {
  markAllNotificationsRead();
  res.json({ ok: true });
});

// Settings & DB info & Backup/Restore
app.get('/api/settings', (_req, res) => {
  res.json({
    settings: getSettings(),
    database: getDatabaseInfo(),
    security: {
      persistentSecretKeyConfigured: isPersistentSecretKeyConfigured(),
      sandboxedWorkspaceDir: path.relative(process.cwd(), WORKSPACE_DIR),
    },
  });
});

app.put('/api/settings', (req, res) => {
  const patch = req.body ?? {};
  if (patch.timezone && !isValidTimezone(String(patch.timezone))) {
    res.status(400).json({ error: 'Invalid timezone identifier' });
    return;
  }
  const saved = saveSettings(patch);
  res.json(saved);
});

app.get('/api/backup', (_req, res) => {
  res.json(exportBackupSnapshot());
});

app.post('/api/restore', (req, res) => {
  try {
    const result = restoreBackupSnapshot(req.body);
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Restore failed' });
  }
});

// ==================================================
// SYSTEM 1 — PARALLEL AI BUILDERS
// ==================================================
app.post('/api/copilot/build-parallel', async (req, res) => {
  const { prompt, baseState, provider, model } = req.body ?? {};
  if (typeof prompt !== 'string' || !prompt.trim()) {
    res.status(400).json({ error: 'prompt is required.' });
    return;
  }
  try {
    const result = await runParallelBuild({
      prompt,
      baseState: baseState && typeof baseState === 'object' ? baseState : undefined,
      provider: provider === 'gemini' || provider === 'deterministic' ? provider : undefined,
      model: typeof model === 'string' ? model : undefined,
      broadcast,
    });
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Parallel build failed.' });
  }
});

app.get('/api/copilot/builds', (_req, res) => {
  res.json(listCopilotBuilds(20));
});

// ==================================================
// SYSTEM 3 — PREDICTIVE WORKFLOW SIMULATOR (ZERO SIDE EFFECTS)
// ==================================================
app.post('/api/workflows/:id/simulate', (req, res) => {
  const wf = getWorkflowById(req.params.id);
  if (!wf) {
    res.status(404).json({ error: 'Workflow not found' });
    return;
  }
  const nodes = Array.isArray(req.body?.nodes) ? req.body.nodes : wf.nodes;
  const edges = Array.isArray(req.body?.edges) ? req.body.edges : wf.edges;
  const result = runWorkflowSimulation(
    { id: wf.id, name: req.body?.name || wf.name, nodes, edges },
    { mode: 'full', sampleInput: req.body?.sampleInput },
    broadcast
  );
  res.json(result);
});

app.post('/api/workflows/:id/simulate-node', (req, res) => {
  const wf = getWorkflowById(req.params.id);
  if (!wf) {
    res.status(404).json({ error: 'Workflow not found' });
    return;
  }
  const targetNodeId = typeof req.body?.nodeId === 'string' ? req.body.nodeId : '';
  if (!targetNodeId) {
    res.status(400).json({ error: 'nodeId is required.' });
    return;
  }
  const nodes = Array.isArray(req.body?.nodes) ? req.body.nodes : wf.nodes;
  const edges = Array.isArray(req.body?.edges) ? req.body.edges : wf.edges;
  const result = runWorkflowSimulation(
    { id: wf.id, name: req.body?.name || wf.name, nodes, edges },
    { mode: 'node', targetNodeId, sampleInput: req.body?.sampleInput },
    broadcast
  );
  res.json(result);
});

app.post('/api/simulate-draft', (req, res) => {
  const { name, nodes, edges, mode, targetNodeId, sampleInput } = req.body ?? {};
  if (!Array.isArray(nodes) || !Array.isArray(edges)) {
    res.status(400).json({ error: 'nodes and edges arrays are required.' });
    return;
  }
  const result = runWorkflowSimulation(
    { id: 'draft', name: typeof name === 'string' ? name : 'Copilot Draft', nodes, edges },
    {
      mode: mode === 'node' ? 'node' : 'full',
      targetNodeId: typeof targetNodeId === 'string' ? targetNodeId : undefined,
      sampleInput,
    },
    broadcast
  );
  res.json(result);
});

// ==================================================
// SYSTEM 2 — SELF-HEALING REPAIRS & VERSION HISTORY
// ==================================================
app.get('/api/healing/repairs', (req, res) => {
  const workflowId = typeof req.query.workflowId === 'string' ? req.query.workflowId : undefined;
  res.json(listRepairRecords(workflowId));
});

app.post('/api/healing/diagnose', async (req, res) => {
  const { executionId } = req.body ?? {};
  if (typeof executionId !== 'string' || !executionId) {
    res.status(400).json({ error: 'executionId is required.' });
    return;
  }
  const exec = getExecutionById(executionId);
  if (!exec) {
    res.status(404).json({ error: 'Execution not found.' });
    return;
  }
  const wf = getWorkflowById(exec.workflowId);
  if (!wf) {
    res.status(404).json({ error: 'Workflow not found.' });
    return;
  }
  const repair = await diagnoseAndProposeRepair(wf, exec, { broadcast });
  if (!repair) {
    res.status(400).json({ error: 'No failing node found in this execution.' });
    return;
  }
  res.json(repair);
});

app.post('/api/healing/repairs/:id/apply', (req, res) => {
  try {
    const out = applyApprovedRepair(req.params.id, broadcast);
    res.json(out);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to apply repair.' });
  }
});

app.post('/api/healing/repairs/:id/reject', (req, res) => {
  try {
    const out = rejectRepairProposal(req.params.id, broadcast);
    res.json(out);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to reject repair.' });
  }
});

app.get('/api/workflows/:id/versions', (req, res) => {
  res.json(listWorkflowVersions(req.params.id));
});

app.post('/api/workflows/:id/versions/:versionId/rollback', (req, res) => {
  try {
    const restored = rollbackWorkflowToVersion(req.params.id, req.params.versionId);
    res.json(restored);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Rollback failed.' });
  }
});

// ==================================================
// SYSTEM 4 — WINDOWS DESKTOP AUTOMATION AGENT
// ==================================================
app.get('/api/desktop-agent/status', (_req, res) => {
  res.json(getDesktopAgentStatus());
});

app.put('/api/desktop-agent/config', (req, res) => {
  const patch = req.body ?? {};
  const next = updateDesktopConfig({
    ...(patch.enabled !== undefined ? { enabled: Boolean(patch.enabled) } : {}),
    ...(Array.isArray(patch.appAllowlist) ? { appAllowlist: patch.appAllowlist.map(String) } : {}),
    ...(Array.isArray(patch.folderAllowlist) ? { folderAllowlist: patch.folderAllowlist.map(String) } : {}),
    ...(patch.permissions && typeof patch.permissions === 'object' ? { permissions: patch.permissions } : {}),
    ...(patch.timeoutMs !== undefined ? { timeoutMs: Math.max(1000, Math.min(Number(patch.timeoutMs) || 10000, 60000)) } : {}),
    ...(patch.requireConfirmForDestructive !== undefined
      ? { requireConfirmForDestructive: Boolean(patch.requireConfirmForDestructive) }
      : {}),
  });
  res.json(next);
});

app.post('/api/desktop-agent/pair-token', (_req, res) => {
  const token = generatePairingToken();
  res.json({ token, message: 'Copy this token now. Only its SHA-256 hash is stored in SQLite.' });
});

app.post('/api/desktop-agent/control', (req, res) => {
  const cmd = req.body?.command;
  if (cmd !== 'pause' && cmd !== 'resume' && cmd !== 'stop' && cmd !== 'reset') {
    res.status(400).json({ error: 'command must be pause, resume, stop, or reset.' });
    return;
  }
  res.json(handleDesktopControl(cmd));
});

app.post('/api/desktop-agent/action', async (req, res) => {
  const { actionType, target, params, confirmed } = req.body ?? {};
  if (!actionType || typeof target !== 'string') {
    res.status(400).json({ error: 'actionType and target are required.' });
    return;
  }
  const result = await executeDesktopAction({
    actionType,
    target,
    params: params && typeof params === 'object' ? params : {},
    confirmed: Boolean(confirmed),
  });
  res.json(result);
});

app.get('/api/desktop-agent/audit', (_req, res) => {
  res.json(listDesktopAuditLogs(100));
});

app.post('/api/desktop-agent/audit/clear', (_req, res) => {
  const deleted = clearDesktopAuditLogs();
  res.json({ deleted });
});

// Error handler for API routes
app.use('/api', (err: Error, _req: Request, res: Response, _next: NextFunction) => {
  res.status(500).json({ error: err.message || 'Internal server error' });
});

// Start persistent SQLite scheduler
startScheduler(broadcast);

// Mount Vite middleware in dev, or static dist in production
async function start() {
  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`FlowLite server listening on http://localhost:${PORT}`);
  });
}

start().catch((err) => {
  console.error('Failed to start FlowLite server:', err);
  process.exit(1);
});
