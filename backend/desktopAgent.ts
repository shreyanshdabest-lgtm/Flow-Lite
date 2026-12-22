import crypto from 'node:crypto';
import type { WebSocket } from 'ws';
import type {
  DesktopActionResult,
  DesktopActionType,
  DesktopAgentConfig,
  DesktopAgentStatus,
  DesktopPermissionKey,
  WsEvent,
} from '../shared/types';
import {
  addDesktopAuditEntry,
  getDesktopConfigPublic,
  getDesktopConfigRaw,
  saveDesktopConfig,
} from './db';

export type Broadcaster = (event: WsEvent) => void;

interface PendingDesktopRequest {
  resolve: (res: { ok: boolean; message: string; data?: unknown }) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
  actionType: DesktopActionType;
}

let agentSocket: WebSocket | null = null;
let agentMeta: {
  platform: string | null;
  version: string | null;
  hostname: string | null;
  lastHeartbeatAt: string | null;
  activeAction: string | null;
} = {
  platform: null,
  version: null,
  hostname: null,
  lastHeartbeatAt: null,
  activeAction: null,
};

const pendingRequests = new Map<string, PendingDesktopRequest>();
let globalBroadcaster: Broadcaster = () => {};

export function setDesktopBroadcaster(fn: Broadcaster): void {
  globalBroadcaster = fn;
}

export function hashPairingToken(token: string): string {
  return crypto.createHash('sha256').update(token, 'utf8').digest('hex');
}

export function generatePairingToken(): string {
  const token = `fld_${crypto.randomBytes(24).toString('base64url')}`;
  saveDesktopConfig({}, hashPairingToken(token));
  broadcastStatus();
  return token;
}

export function verifyPairingToken(provided: string | undefined | null): boolean {
  if (!provided || typeof provided !== 'string') return false;
  const { pairingTokenHash } = getDesktopConfigRaw();
  if (!pairingTokenHash) return false;
  const candidateHash = hashPairingToken(provided.trim());
  const a = Buffer.from(candidateHash, 'hex');
  const b = Buffer.from(pairingTokenHash, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function getDesktopAgentStatus(): DesktopAgentStatus {
  const config = getDesktopConfigPublic();
  const connected = Boolean(agentSocket && agentSocket.readyState === 1);
  let state: DesktopAgentStatus['state'] = 'disconnected';
  if (connected) {
    if (config.stopped) state = 'stopped';
    else if (config.paused) state = 'paused';
    else if (agentMeta.activeAction) state = 'running';
    else state = 'idle';
  }
  return {
    connected,
    hostPlatform: process.platform,
    agentPlatform: connected ? agentMeta.platform : null,
    agentVersion: connected ? agentMeta.version : null,
    agentHostname: connected ? agentMeta.hostname : null,
    state,
    activeAction: connected ? agentMeta.activeAction : null,
    lastHeartbeatAt: agentMeta.lastHeartbeatAt,
    config,
  };
}

function broadcastStatus(): void {
  globalBroadcaster({
    type: 'desktop:status',
    status: getDesktopAgentStatus(),
    timestamp: new Date().toISOString(),
  });
}

function cancelAllPending(reason: string): void {
  for (const [id, req] of pendingRequests.entries()) {
    clearTimeout(req.timer);
    req.reject(new Error(reason));
    pendingRequests.delete(id);
  }
  agentMeta.activeAction = null;
}

export function handleDesktopControl(command: 'pause' | 'resume' | 'stop' | 'reset'): DesktopAgentStatus {
  if (command === 'pause') {
    saveDesktopConfig({ paused: true });
    if (agentSocket && agentSocket.readyState === 1) {
      agentSocket.send(JSON.stringify({ type: 'control', command: 'pause' }));
    }
  } else if (command === 'resume') {
    saveDesktopConfig({ paused: false, stopped: false });
    if (agentSocket && agentSocket.readyState === 1) {
      agentSocket.send(JSON.stringify({ type: 'control', command: 'resume' }));
    }
  } else if (command === 'stop') {
    saveDesktopConfig({ stopped: true, paused: false });
    cancelAllPending('Desktop action stopped by user kill switch.');
    if (agentSocket && agentSocket.readyState === 1) {
      agentSocket.send(JSON.stringify({ type: 'control', command: 'stop' }));
    }
  } else if (command === 'reset') {
    saveDesktopConfig({ stopped: false, paused: false });
  }
  broadcastStatus();
  return getDesktopAgentStatus();
}

export function updateDesktopConfig(
  patch: Partial<Omit<DesktopAgentConfig, 'hasPairingToken'>>
): DesktopAgentStatus {
  saveDesktopConfig(patch);
  broadcastStatus();
  return getDesktopAgentStatus();
}

/**
 * Attaches an authenticated local Windows Desktop Agent WebSocket (/ws/desktop).
 */
export function attachDesktopAgentSocket(ws: WebSocket, authToken: string | undefined): void {
  if (!verifyPairingToken(authToken)) {
    ws.close(4001, 'Unauthorized: invalid or missing pairing token');
    return;
  }

  if (agentSocket && agentSocket !== ws) {
    try {
      agentSocket.close(4000, 'Replaced by new agent connection');
    } catch {
      // ignore close errors
    }
  }

  agentSocket = ws;
  agentMeta.lastHeartbeatAt = new Date().toISOString();
  broadcastStatus();

  ws.on('message', (raw) => {
    try {
      const msg = JSON.parse(raw.toString('utf8')) as Record<string, unknown>;
      if (msg.type === 'hello') {
        agentMeta.platform = typeof msg.platform === 'string' ? msg.platform : 'unknown';
        agentMeta.version = typeof msg.version === 'string' ? msg.version : '1.0.0';
        agentMeta.hostname = typeof msg.hostname === 'string' ? msg.hostname : 'local-pc';
        agentMeta.lastHeartbeatAt = new Date().toISOString();
        broadcastStatus();
      } else if (msg.type === 'heartbeat') {
        agentMeta.lastHeartbeatAt = new Date().toISOString();
      } else if (msg.type === 'action:result' && typeof msg.requestId === 'string') {
        const pending = pendingRequests.get(msg.requestId);
        if (pending) {
          clearTimeout(pending.timer);
          pendingRequests.delete(msg.requestId);
          agentMeta.activeAction = null;
          pending.resolve({
            ok: Boolean(msg.ok),
            message: typeof msg.message === 'string' ? msg.message : msg.ok ? 'Completed' : 'Agent error',
            data: msg.data,
          });
          broadcastStatus();
        }
      }
    } catch {
      // Ignore malformed agent frames
    }
  });

  ws.on('close', () => {
    if (agentSocket === ws) {
      agentSocket = null;
      agentMeta.activeAction = null;
      cancelAllPending('Windows Desktop Agent disconnected.');
      broadcastStatus();
    }
  });
}

const ACTION_PERMISSION_MAP: Record<DesktopActionType, DesktopPermissionKey> = {
  open_app: 'open_app',
  window_action: 'window_control',
  mouse_keyboard: 'input_automation',
  file_read: 'file_read',
  file_organize: 'file_organize',
  file_delete: 'file_organize',
  screenshot: 'screenshot',
};

const CONFIRMATION_REQUIRED_ACTIONS = new Set<DesktopActionType>([
  'mouse_keyboard',
  'file_delete',
  'screenshot',
]);

function normalizeAppName(name: string): string {
  return name.trim().toLowerCase().replace(/^.*[/\\]/, '');
}

function isFolderAllowlisted(targetPath: string, allowlist: string[]): boolean {
  const cleaned = targetPath.trim().replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase();
  if (!cleaned || cleaned.includes('..')) return false;
  return allowlist.some((allowed) => {
    const normAllowed = allowed.trim().replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
    if (!normAllowed) return false;
    return cleaned === normAllowed || cleaned.startsWith(`${normAllowed}/`);
  });
}

/**
 * Validates permissions, allowlists, pause/stop state, and confirmation gates,
 * then dispatches an approved action over /ws/desktop to the real local Windows agent.
 * Honestly reports `disconnected` when no Windows agent is attached — NEVER fakes execution.
 */
export async function executeDesktopAction(input: {
  actionType: DesktopActionType;
  target: string;
  params?: Record<string, unknown>;
  confirmed?: boolean;
}): Promise<DesktopActionResult> {
  const started = Date.now();
  const { config } = getDesktopConfigRaw();
  const paramsSummary = JSON.stringify(input.params ?? {}).slice(0, 200);
  const requiresConfirmation =
    CONFIRMATION_REQUIRED_ACTIONS.has(input.actionType) && config.requireConfirmForDestructive;

  const logAndReturn = (
    ok: boolean,
    status: DesktopActionResult['status'],
    message: string,
    data?: unknown
  ): DesktopActionResult => {
    const entry = addDesktopAuditEntry({
      actionType: input.actionType,
      target: input.target || '(none)',
      paramsSummary,
      status,
      requiresConfirmation,
      confirmed: Boolean(input.confirmed),
      message,
      durationMs: Date.now() - started,
    });
    globalBroadcaster({ type: 'desktop:audit', entry, timestamp: entry.timestamp });
    return { ok, status, message, data, auditEntry: entry };
  };

  if (!config.enabled) {
    return logAndReturn(false, 'blocked', 'Desktop Agent is disabled in Desktop Agent settings.');
  }
  if (config.stopped) {
    return logAndReturn(false, 'cancelled', 'Action rejected: Desktop Agent is stopped by kill switch.');
  }
  if (config.paused) {
    return logAndReturn(false, 'cancelled', 'Action rejected: Desktop Agent is paused by user.');
  }

  const requiredPerm = ACTION_PERMISSION_MAP[input.actionType];
  if (!config.permissions[requiredPerm]) {
    return logAndReturn(
      false,
      'blocked',
      `Permission "${requiredPerm}" is disabled in Desktop Agent settings.`
    );
  }

  if (requiresConfirmation && !input.confirmed) {
    return logAndReturn(
      false,
      'requires_confirmation',
      `Explicit user confirmation is required before running "${input.actionType}".`
    );
  }

  if (input.actionType === 'open_app') {
    const app = normalizeAppName(input.target);
    const allowed = config.appAllowlist.map(normalizeAppName);
    if (!app || !allowed.includes(app)) {
      return logAndReturn(
        false,
        'blocked',
        `Application "${input.target}" is not in the approved app allowlist.`
      );
    }
  }

  if (
    input.actionType === 'file_read' ||
    input.actionType === 'file_organize' ||
    input.actionType === 'file_delete'
  ) {
    if (!isFolderAllowlisted(input.target, config.folderAllowlist)) {
      return logAndReturn(
        false,
        'blocked',
        `Path "${input.target}" is outside the approved folder allowlist or contains traversal segments.`
      );
    }
    const dest = typeof input.params?.destinationPath === 'string' ? input.params.destinationPath : '';
    if (dest && !isFolderAllowlisted(dest, config.folderAllowlist)) {
      return logAndReturn(
        false,
        'blocked',
        `Destination "${dest}" is outside the approved folder allowlist.`
      );
    }
  }

  // Honest connection check: never simulate or pretend Windows actions ran on Linux
  if (!agentSocket || agentSocket.readyState !== 1) {
    return logAndReturn(
      false,
      'failed',
      'Windows Desktop Agent is disconnected. Run agents/windows-desktop-agent/agent.mjs on a Windows PC with your pairing token to execute desktop actions.'
    );
  }

  const requestId = `dreq-${crypto.randomUUID().slice(0, 8)}`;
  const timeoutMs = Math.max(1000, Math.min(config.timeoutMs || 10000, 60000));

  try {
    agentMeta.activeAction = `${input.actionType}: ${input.target}`;
    broadcastStatus();

    const response = await new Promise<{ ok: boolean; message: string; data?: unknown }>((resolve, reject) => {
      const timer = setTimeout(() => {
        pendingRequests.delete(requestId);
        agentMeta.activeAction = null;
        broadcastStatus();
        reject(new Error(`TIMEOUT: Desktop Agent did not respond within ${timeoutMs}ms.`));
      }, timeoutMs);

      pendingRequests.set(requestId, { resolve, reject, timer, actionType: input.actionType });
      agentSocket!.send(
        JSON.stringify({
          type: 'action:execute',
          requestId,
          actionType: input.actionType,
          target: input.target,
          params: input.params ?? {},
          confirmed: Boolean(input.confirmed),
          appAllowlist: config.appAllowlist,
          folderAllowlist: config.folderAllowlist,
        })
      );
    });

    return logAndReturn(
      response.ok,
      response.ok ? 'completed' : 'failed',
      response.message,
      response.data
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Desktop Agent execution failed';
    if (msg.startsWith('TIMEOUT:')) {
      return logAndReturn(false, 'timeout', msg);
    }
    return logAndReturn(false, 'failed', msg);
  }
}
