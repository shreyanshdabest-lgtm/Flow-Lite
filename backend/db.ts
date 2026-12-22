import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  ApiKeyAuthScheme,
  ApiKeyProvider,
  AppSettings,
  DashboardMetrics,
  DesktopAgentConfig,
  DesktopAuditEntry,
  ExecutionRecord,
  InstalledPlugin,
  IntegrationConfig,
  NotificationItem,
  ParallelBuildResult,
  RepairRecord,
  ScheduleRecord,
  UserApiKey,
  UserApiKeyInput,
  Workflow,
  WorkflowEdge,
  WorkflowNode,
  WorkflowVersion,
} from '../shared/types';
import { computeNextRunAt } from '../shared/cron';
import { decryptSecret, encryptSecret, ensureWorkspaceDir, WORKSPACE_DIR } from './security';

export const DB_PATH = path.resolve(
  process.env.FLOWLITE_DB_PATH || path.join(process.cwd(), 'data', 'flowlite.db')
);

function resolveDbPath(): string {
  return path.resolve(process.env.FLOWLITE_DB_PATH || DB_PATH);
}

export const DEFAULT_SETTINGS: AppSettings = {
  workspaceName: 'Local Workspace',
  theme: 'dark',
  timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
  maxExecutionTimeoutMs: 30000,
  maxRetries: 2,
  maxLogEntries: 500,
  logLevel: 'info',
  allowPrivateNetworkHttp: false,
  requireDestructiveConfirm: true,
  approvedShellCommands: ['echo', 'date', 'uname'],
  webhookRateLimitPerMin: 60,
  autoSaveIntervalSec: 30,
  aiProvider: 'gemini',
  aiModel: 'gemini-3.5-flash-lite',
  enableExponentialBackoff: true,
};

let dbInstance: DatabaseSync | null = null;

export function getDb(): DatabaseSync {
  if (dbInstance) return dbInstance;
  const activePath = resolveDbPath();
  fs.mkdirSync(path.dirname(activePath), { recursive: true });
  dbInstance = new DatabaseSync(activePath);
  dbInstance.exec('PRAGMA journal_mode = WAL;');
  dbInstance.exec('PRAGMA foreign_keys = ON;');
  initializeSchema(dbInstance);
  seedInitialData(dbInstance);
  seedSampleWorkspaceFiles();
  return dbInstance;
}

export function resetDbConnection(): void {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }
}

function initializeSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS workflows (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      tags_json TEXT NOT NULL DEFAULT '[]',
      nodes_json TEXT NOT NULL DEFAULT '[]',
      edges_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS executions (
      id TEXT PRIMARY KEY,
      workflow_id TEXT NOT NULL,
      workflow_name TEXT NOT NULL,
      trigger_type TEXT NOT NULL DEFAULT 'manual',
      status TEXT NOT NULL,
      started_at TEXT NOT NULL,
      finished_at TEXT,
      duration_ms INTEGER NOT NULL DEFAULT 0,
      executed_node_count INTEGER NOT NULL DEFAULT 0,
      total_node_count INTEGER NOT NULL DEFAULT 0,
      node_logs_json TEXT NOT NULL DEFAULT '[]',
      error TEXT
    );

    CREATE TABLE IF NOT EXISTS schedules (
      id TEXT PRIMARY KEY,
      workflow_id TEXT NOT NULL,
      name TEXT NOT NULL,
      frequency TEXT NOT NULL,
      cron_expression TEXT,
      run_at TEXT,
      timezone TEXT NOT NULL DEFAULT 'UTC',
      enabled INTEGER NOT NULL DEFAULT 1,
      last_run_at TEXT,
      next_run_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (workflow_id) REFERENCES workflows(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS integrations (
      integration_id TEXT PRIMARY KEY,
      enabled INTEGER NOT NULL DEFAULT 0,
      settings_json TEXT NOT NULL DEFAULT '{}',
      secrets_enc_json TEXT NOT NULL DEFAULT '{}',
      last_tested_at TEXT,
      last_test_status TEXT,
      last_test_message TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS plugins (
      id TEXT PRIMARY KEY,
      installed INTEGER NOT NULL DEFAULT 0,
      enabled INTEGER NOT NULL DEFAULT 0,
      consent_granted INTEGER NOT NULL DEFAULT 0,
      installed_at TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      level TEXT NOT NULL DEFAULT 'info',
      read INTEGER NOT NULL DEFAULT 0,
      timestamp TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS workflow_versions (
      id TEXT PRIMARY KEY,
      workflow_id TEXT NOT NULL,
      version_num INTEGER NOT NULL,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      nodes_json TEXT NOT NULL DEFAULT '[]',
      edges_json TEXT NOT NULL DEFAULT '[]',
      reason TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      FOREIGN KEY (workflow_id) REFERENCES workflows(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS repair_records (
      id TEXT PRIMARY KEY,
      execution_id TEXT NOT NULL,
      workflow_id TEXT NOT NULL,
      workflow_name TEXT NOT NULL,
      failing_node_id TEXT NOT NULL,
      failing_node_label TEXT NOT NULL,
      failing_node_type TEXT NOT NULL,
      error_category TEXT NOT NULL,
      retryable INTEGER NOT NULL DEFAULT 0,
      raw_error TEXT NOT NULL,
      probable_causes_json TEXT NOT NULL DEFAULT '[]',
      explanation TEXT NOT NULL DEFAULT '',
      proposed_patches_json TEXT NOT NULL DEFAULT '[]',
      validation_issues_json TEXT NOT NULL DEFAULT '[]',
      safe_test_json TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'pending_approval',
      source TEXT NOT NULL DEFAULT 'diagnostic_engine',
      applied_version_id TEXT,
      created_at TEXT NOT NULL,
      resolved_at TEXT
    );

    CREATE TABLE IF NOT EXISTS desktop_config (
      id TEXT PRIMARY KEY,
      config_json TEXT NOT NULL,
      pairing_token_hash TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS desktop_audit_logs (
      id TEXT PRIMARY KEY,
      action_type TEXT NOT NULL,
      target TEXT NOT NULL,
      params_summary TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL,
      requires_confirmation INTEGER NOT NULL DEFAULT 0,
      confirmed INTEGER NOT NULL DEFAULT 0,
      message TEXT NOT NULL DEFAULT '',
      duration_ms INTEGER NOT NULL DEFAULT 0,
      timestamp TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS copilot_builds (
      build_id TEXT PRIMARY KEY,
      prompt TEXT NOT NULL,
      provider TEXT NOT NULL,
      model TEXT NOT NULL,
      result_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS user_api_keys (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      label TEXT NOT NULL,
      provider TEXT NOT NULL,
      base_url TEXT NOT NULL DEFAULT '',
      default_model TEXT NOT NULL DEFAULT '',
      auth_header TEXT NOT NULL DEFAULT 'Authorization',
      auth_scheme TEXT NOT NULL DEFAULT 'bearer',
      secret_enc TEXT NOT NULL,
      key_preview TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_executions_started ON executions(started_at DESC);
    CREATE INDEX IF NOT EXISTS idx_executions_workflow ON executions(workflow_id);
    CREATE INDEX IF NOT EXISTS idx_schedules_next_run ON schedules(next_run_at);
    CREATE INDEX IF NOT EXISTS idx_wf_versions_wf ON workflow_versions(workflow_id, version_num DESC);
    CREATE INDEX IF NOT EXISTS idx_repairs_created ON repair_records(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_desktop_audit_ts ON desktop_audit_logs(timestamp DESC);
    CREATE INDEX IF NOT EXISTS idx_copilot_builds_ts ON copilot_builds(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_user_api_keys_name ON user_api_keys(name);
  `);
}

function seedSampleWorkspaceFiles(): void {
  ensureWorkspaceDir();
  const samples: Record<string, string> = {
    'inbox/welcome.txt': 'Welcome to FlowLite!\nThis file lives inside the sandboxed workspace directory.\n',
    'downloads/project-notes.txt': 'Quarterly automation checklist and milestones.\n',
    'downloads/metrics.csv': 'date,tasks_automated,errors\n2026-12-20,14,0\n',
    'rename-demo/summary.txt': 'Ready for batch rename workflow.\n',
  };
  for (const [rel, content] of Object.entries(samples)) {
    const full = path.join(WORKSPACE_DIR, rel);
    if (!fs.existsSync(full)) {
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, content, 'utf8');
    }
  }
}

function seedInitialData(db: DatabaseSync): void {
  const settingsRow = db.prepare('SELECT key FROM settings WHERE key = ?').get('app');
  if (!settingsRow) {
    db.prepare('INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?)').run(
      'app',
      JSON.stringify(DEFAULT_SETTINGS),
      new Date().toISOString()
    );
  }

  // Seed one genuine executable starter workflow only if database is brand new
  const countRow = db.prepare('SELECT COUNT(*) as cnt FROM workflows').get() as { cnt: number };
  if (countRow.cnt === 0) {
    const now = new Date().toISOString();
    const starterNodes: WorkflowNode[] = [
      {
        id: 'trigger-1',
        type: 'flowNode',
        position: { x: 60, y: 170 },
        data: {
          nodeType: 'trigger.manual',
          label: 'Manual Trigger',
          description: 'Start workflow with sample JSON payload',
          config: { payload: '{"message":"Hello from FlowLite","count":5}' },
        },
      },
      {
        id: 'time-1',
        type: 'flowNode',
        position: { x: 340, y: 170 },
        data: {
          nodeType: 'utility.datetime',
          label: 'Get Timestamp',
          description: 'Attach current ISO timestamp',
          config: { timezone: 'UTC' },
        },
      },
      {
        id: 'if-1',
        type: 'flowNode',
        position: { x: 610, y: 170 },
        data: {
          nodeType: 'logic.if_else',
          label: 'Count > 2?',
          description: 'Conditional route example',
          config: { leftExpression: 'input.count', operator: 'greater_than', rightValue: '2' },
        },
      },
      {
        id: 'fmt-1',
        type: 'flowNode',
        position: { x: 900, y: 70 },
        data: {
          nodeType: 'utility.text_formatter',
          label: 'Format High Count',
          description: 'Build message for true branch',
          config: { template: 'Batch ready at {{input.iso}} with count={{input.count}}', transform: 'none' },
        },
      },
      {
        id: 'write-1',
        type: 'flowNode',
        position: { x: 1180, y: 70 },
        data: {
          nodeType: 'action.write_file',
          label: 'Write Output File',
          description: 'Save result into sandboxed workspace',
          config: { path: 'output/starter-run.txt', content: '{{input.formatted}}\n', append: false },
        },
      },
      {
        id: 'log-skip',
        type: 'flowNode',
        position: { x: 900, y: 270 },
        data: {
          nodeType: 'utility.logger',
          label: 'Log Low Count',
          description: 'Fallback branch when count <= 2',
          config: { message: 'Low batch count received: {{input.count}}', level: 'info' },
        },
      },
    ];
    const starterEdges: WorkflowEdge[] = [
      { id: 'e-1', source: 'trigger-1', target: 'time-1', sourceHandle: 'out', targetHandle: 'in' },
      { id: 'e-2', source: 'time-1', target: 'if-1', sourceHandle: 'out', targetHandle: 'in' },
      { id: 'e-3', source: 'if-1', target: 'fmt-1', sourceHandle: 'true', targetHandle: 'in', label: 'True' },
      { id: 'e-4', source: 'fmt-1', target: 'write-1', sourceHandle: 'out', targetHandle: 'in' },
      { id: 'e-5', source: 'if-1', target: 'log-skip', sourceHandle: 'false', targetHandle: 'in', label: 'False' },
    ];
    db.prepare(`
      INSERT INTO workflows (id, name, description, is_active, tags_json, nodes_json, edges_json, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      'wf-starter',
      'Starter Workspace Flow',
      'A ready-to-run workflow demonstrating manual triggers, conditional branching, formatting, and safe file output.',
      1,
      JSON.stringify(['starter', 'files']),
      JSON.stringify(starterNodes),
      JSON.stringify(starterEdges),
      now,
      now
    );
  }
}

// --- Workflows ---
function rowToWorkflow(row: Record<string, unknown>): Workflow {
  return {
    id: String(row.id),
    name: String(row.name),
    description: String(row.description ?? ''),
    isActive: Boolean(row.is_active),
    tags: JSON.parse(String(row.tags_json || '[]')),
    nodes: JSON.parse(String(row.nodes_json || '[]')),
    edges: JSON.parse(String(row.edges_json || '[]')),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function listWorkflows(): Workflow[] {
  const db = getDb();
  const rows = db.prepare('SELECT * FROM workflows ORDER BY updated_at DESC').all() as Record<string, unknown>[];
  return rows.map(rowToWorkflow);
}

export function getWorkflowById(id: string): Workflow | null {
  const db = getDb();
  const row = db.prepare('SELECT * FROM workflows WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  return row ? rowToWorkflow(row) : null;
}

export function createWorkflow(input: {
  name: string;
  description?: string;
  isActive?: boolean;
  tags?: string[];
  nodes?: WorkflowNode[];
  edges?: WorkflowEdge[];
}): Workflow {
  const db = getDb();
  const id = `wf-${crypto.randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();
  const workflow: Workflow = {
    id,
    name: input.name.trim() || 'Untitled Workflow',
    description: input.description?.trim() ?? '',
    isActive: input.isActive ?? true,
    tags: input.tags ?? [],
    nodes: input.nodes ?? [],
    edges: input.edges ?? [],
    createdAt: now,
    updatedAt: now,
  };
  db.prepare(`
    INSERT INTO workflows (id, name, description, is_active, tags_json, nodes_json, edges_json, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    workflow.id,
    workflow.name,
    workflow.description,
    workflow.isActive ? 1 : 0,
    JSON.stringify(workflow.tags),
    JSON.stringify(workflow.nodes),
    JSON.stringify(workflow.edges),
    workflow.createdAt,
    workflow.updatedAt
  );
  return workflow;
}

export function updateWorkflow(
  id: string,
  patch: Partial<Pick<Workflow, 'name' | 'description' | 'isActive' | 'tags' | 'nodes' | 'edges'>>
): Workflow | null {
  const existing = getWorkflowById(id);
  if (!existing) return null;
  const updated: Workflow = {
    ...existing,
    ...patch,
    name: patch.name !== undefined ? patch.name.trim() || existing.name : existing.name,
    updatedAt: new Date().toISOString(),
  };
  const db = getDb();
  db.prepare(`
    UPDATE workflows
    SET name = ?, description = ?, is_active = ?, tags_json = ?, nodes_json = ?, edges_json = ?, updated_at = ?
    WHERE id = ?
  `).run(
    updated.name,
    updated.description,
    updated.isActive ? 1 : 0,
    JSON.stringify(updated.tags),
    JSON.stringify(updated.nodes),
    JSON.stringify(updated.edges),
    updated.updatedAt,
    id
  );
  return updated;
}

export function deleteWorkflow(id: string): boolean {
  const db = getDb();
  const res = db.prepare('DELETE FROM workflows WHERE id = ?').run(id);
  return res.changes > 0;
}

// --- Executions ---
function rowToExecution(row: Record<string, unknown>): ExecutionRecord {
  return {
    id: String(row.id),
    workflowId: String(row.workflow_id),
    workflowName: String(row.workflow_name),
    triggerType: (row.trigger_type as ExecutionRecord['triggerType']) || 'manual',
    status: row.status as ExecutionRecord['status'],
    startedAt: String(row.started_at),
    finishedAt: row.finished_at ? String(row.finished_at) : null,
    durationMs: Number(row.duration_ms ?? 0),
    executedNodeCount: Number(row.executed_node_count ?? 0),
    totalNodeCount: Number(row.total_node_count ?? 0),
    nodeLogs: JSON.parse(String(row.node_logs_json || '[]')),
    error: row.error ? String(row.error) : null,
  };
}

export function saveExecution(exec: ExecutionRecord): void {
  const db = getDb();
  db.prepare(`
    INSERT INTO executions (
      id, workflow_id, workflow_name, trigger_type, status,
      started_at, finished_at, duration_ms, executed_node_count,
      total_node_count, node_logs_json, error
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      status = excluded.status,
      finished_at = excluded.finished_at,
      duration_ms = excluded.duration_ms,
      executed_node_count = excluded.executed_node_count,
      total_node_count = excluded.total_node_count,
      node_logs_json = excluded.node_logs_json,
      error = excluded.error
  `).run(
    exec.id,
    exec.workflowId,
    exec.workflowName,
    exec.triggerType,
    exec.status,
    exec.startedAt,
    exec.finishedAt ?? null,
    exec.durationMs,
    exec.executedNodeCount,
    exec.totalNodeCount,
    JSON.stringify(exec.nodeLogs),
    exec.error ?? null
  );

  // Enforce max log entries setting
  const maxEntries = getSettings().maxLogEntries;
  if (maxEntries > 0) {
    db.prepare(`
      DELETE FROM executions WHERE id NOT IN (
        SELECT id FROM executions ORDER BY started_at DESC LIMIT ?
      )
    `).run(maxEntries);
  }
}

export function listExecutions(options?: { status?: string; search?: string; limit?: number }): ExecutionRecord[] {
  const db = getDb();
  const limit = Math.min(Math.max(options?.limit ?? 100, 1), 500);
  let rows = db.prepare('SELECT * FROM executions ORDER BY started_at DESC LIMIT ?').all(limit) as Record<string, unknown>[];
  let records = rows.map(rowToExecution);
  if (options?.status && options.status !== 'all') {
    records = records.filter((r) => r.status === options.status);
  }
  if (options?.search && options.search.trim()) {
    const q = options.search.toLowerCase().trim();
    records = records.filter(
      (r) =>
        r.workflowName.toLowerCase().includes(q) ||
        r.id.toLowerCase().includes(q) ||
        (r.error ?? '').toLowerCase().includes(q)
    );
  }
  return records;
}

export function getExecutionById(id: string): ExecutionRecord | null {
  const db = getDb();
  const row = db.prepare('SELECT * FROM executions WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  return row ? rowToExecution(row) : null;
}

export function deleteExecution(id: string): boolean {
  const db = getDb();
  return db.prepare('DELETE FROM executions WHERE id = ?').run(id).changes > 0;
}

export function clearExecutions(olderThanDays?: number): number {
  const db = getDb();
  if (olderThanDays !== undefined && olderThanDays >= 0) {
    const cutoff = new Date(Date.now() - olderThanDays * 86400_000).toISOString();
    return Number(db.prepare('DELETE FROM executions WHERE started_at < ?').run(cutoff).changes);
  }
  return Number(db.prepare('DELETE FROM executions').run().changes);
}

// --- Schedules ---
function rowToSchedule(row: Record<string, unknown>): ScheduleRecord {
  return {
    id: String(row.id),
    workflowId: String(row.workflow_id),
    workflowName: String(row.workflow_name ?? 'Deleted Workflow'),
    name: String(row.name),
    frequency: row.frequency as ScheduleRecord['frequency'],
    cronExpression: row.cron_expression ? String(row.cron_expression) : null,
    runAt: row.run_at ? String(row.run_at) : null,
    timezone: String(row.timezone || 'UTC'),
    enabled: Boolean(row.enabled),
    lastRunAt: row.last_run_at ? String(row.last_run_at) : null,
    nextRunAt: row.next_run_at ? String(row.next_run_at) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function listSchedules(): ScheduleRecord[] {
  const db = getDb();
  const rows = db.prepare(`
    SELECT s.*, w.name as workflow_name
    FROM schedules s
    LEFT JOIN workflows w ON w.id = s.workflow_id
    ORDER BY s.created_at DESC
  `).all() as Record<string, unknown>[];
  return rows.map(rowToSchedule);
}

export function getScheduleById(id: string): ScheduleRecord | null {
  const db = getDb();
  const row = db.prepare(`
    SELECT s.*, w.name as workflow_name
    FROM schedules s
    LEFT JOIN workflows w ON w.id = s.workflow_id
    WHERE s.id = ?
  `).get(id) as Record<string, unknown> | undefined;
  return row ? rowToSchedule(row) : null;
}

export function createSchedule(input: {
  workflowId: string;
  name: string;
  frequency: ScheduleRecord['frequency'];
  cronExpression?: string | null;
  runAt?: string | null;
  timezone?: string;
  enabled?: boolean;
}): ScheduleRecord {
  const db = getDb();
  const wf = getWorkflowById(input.workflowId);
  if (!wf) throw new Error('Workflow not found');
  const id = `sch-${crypto.randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();
  const tz = input.timezone || getSettings().timezone || 'UTC';
  const enabled = input.enabled ?? true;
  const nextRunAt = enabled
    ? computeNextRunAt(input.frequency, {
        cronExpression: input.cronExpression,
        runAt: input.runAt,
        timezone: tz,
      })
    : null;

  db.prepare(`
    INSERT INTO schedules (
      id, workflow_id, name, frequency, cron_expression, run_at,
      timezone, enabled, last_run_at, next_run_at, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    input.workflowId,
    input.name.trim() || `${wf.name} Schedule`,
    input.frequency,
    input.cronExpression ?? null,
    input.runAt ?? null,
    tz,
    enabled ? 1 : 0,
    null,
    nextRunAt,
    now,
    now
  );
  return getScheduleById(id)!;
}

export function updateSchedule(
  id: string,
  patch: Partial<{
    name: string;
    frequency: ScheduleRecord['frequency'];
    cronExpression: string | null;
    runAt: string | null;
    timezone: string;
    enabled: boolean;
    lastRunAt: string | null;
    nextRunAt: string | null;
  }>
): ScheduleRecord | null {
  const existing = getScheduleById(id);
  if (!existing) return null;
  const merged = { ...existing, ...patch };
  const recomputedNext =
    patch.nextRunAt !== undefined
      ? patch.nextRunAt
      : merged.enabled
      ? computeNextRunAt(merged.frequency, {
          cronExpression: merged.cronExpression,
          runAt: merged.runAt,
          timezone: merged.timezone,
        })
      : null;

  const db = getDb();
  db.prepare(`
    UPDATE schedules
    SET name = ?, frequency = ?, cron_expression = ?, run_at = ?, timezone = ?,
        enabled = ?, last_run_at = ?, next_run_at = ?, updated_at = ?
    WHERE id = ?
  `).run(
    merged.name,
    merged.frequency,
    merged.cronExpression ?? null,
    merged.runAt ?? null,
    merged.timezone,
    merged.enabled ? 1 : 0,
    merged.lastRunAt ?? null,
    recomputedNext,
    new Date().toISOString(),
    id
  );
  return getScheduleById(id);
}

export function deleteSchedule(id: string): boolean {
  const db = getDb();
  return db.prepare('DELETE FROM schedules WHERE id = ?').run(id).changes > 0;
}

// --- Integrations (encrypted secrets) ---
export function getIntegrationConfig(integrationId: string): IntegrationConfig | null {
  const db = getDb();
  const row = db
    .prepare('SELECT * FROM integrations WHERE integration_id = ?')
    .get(integrationId) as Record<string, unknown> | undefined;
  if (!row) return null;
  const encSecrets = JSON.parse(String(row.secrets_enc_json || '{}')) as Record<string, string>;
  const hasSecrets: Record<string, boolean> = {};
  for (const [k, v] of Object.entries(encSecrets)) {
    hasSecrets[k] = Boolean(v);
  }
  return {
    integrationId: String(row.integration_id),
    enabled: Boolean(row.enabled),
    settings: JSON.parse(String(row.settings_json || '{}')),
    hasSecrets,
    lastTestedAt: row.last_tested_at ? String(row.last_tested_at) : null,
    lastTestStatus: (row.last_test_status as 'ok' | 'error' | null) ?? null,
    lastTestMessage: row.last_test_message ? String(row.last_test_message) : null,
    updatedAt: String(row.updated_at),
  };
}

export function listIntegrationConfigs(): IntegrationConfig[] {
  const db = getDb();
  const rows = db.prepare('SELECT integration_id FROM integrations').all() as { integration_id: string }[];
  return rows.map((r) => getIntegrationConfig(r.integration_id)!).filter(Boolean);
}

export function getIntegrationSecret(integrationId: string, secretKey: string): string | null {
  const db = getDb();
  const row = db
    .prepare('SELECT secrets_enc_json FROM integrations WHERE integration_id = ?')
    .get(integrationId) as { secrets_enc_json: string } | undefined;
  if (!row) return null;
  const encSecrets = JSON.parse(row.secrets_enc_json || '{}') as Record<string, string>;
  const cipher = encSecrets[secretKey];
  if (!cipher) return null;
  return decryptSecret(cipher);
}

export function saveIntegrationConfig(input: {
  integrationId: string;
  enabled: boolean;
  settings: Record<string, string>;
  secrets?: Record<string, string>;
  lastTestedAt?: string | null;
  lastTestStatus?: 'ok' | 'error' | null;
  lastTestMessage?: string | null;
}): IntegrationConfig {
  const db = getDb();
  const existingRow = db
    .prepare('SELECT secrets_enc_json, last_tested_at, last_test_status, last_test_message FROM integrations WHERE integration_id = ?')
    .get(input.integrationId) as Record<string, unknown> | undefined;

  const encSecrets: Record<string, string> = existingRow
    ? JSON.parse(String(existingRow.secrets_enc_json || '{}'))
    : {};

  if (input.secrets) {
    for (const [k, v] of Object.entries(input.secrets)) {
      if (v === '') {
        delete encSecrets[k];
      } else if (v && v !== '__UNCHANGED__') {
        encSecrets[k] = encryptSecret(v);
      }
    }
  }

  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO integrations (
      integration_id, enabled, settings_json, secrets_enc_json,
      last_tested_at, last_test_status, last_test_message, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(integration_id) DO UPDATE SET
      enabled = excluded.enabled,
      settings_json = excluded.settings_json,
      secrets_enc_json = excluded.secrets_enc_json,
      last_tested_at = excluded.last_tested_at,
      last_test_status = excluded.last_test_status,
      last_test_message = excluded.last_test_message,
      updated_at = excluded.updated_at
  `).run(
    input.integrationId,
    input.enabled ? 1 : 0,
    JSON.stringify(input.settings),
    JSON.stringify(encSecrets),
    input.lastTestedAt !== undefined ? input.lastTestedAt : (existingRow?.last_tested_at as string | null) ?? null,
    input.lastTestStatus !== undefined ? input.lastTestStatus : (existingRow?.last_test_status as string | null) ?? null,
    input.lastTestMessage !== undefined ? input.lastTestMessage : (existingRow?.last_test_message as string | null) ?? null,
    now
  );

  return getIntegrationConfig(input.integrationId)!;
}

// --- Plugin State ---
export function getPluginState(id: string): Omit<InstalledPlugin, 'manifest'> | null {
  const db = getDb();
  const row = db.prepare('SELECT * FROM plugins WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!row) return null;
  return {
    id: String(row.id),
    installed: Boolean(row.installed),
    enabled: Boolean(row.enabled),
    consentGranted: Boolean(row.consent_granted),
    installedAt: row.installed_at ? String(row.installed_at) : null,
    updatedAt: String(row.updated_at),
  };
}

export function savePluginState(state: {
  id: string;
  installed: boolean;
  enabled: boolean;
  consentGranted: boolean;
}): void {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO plugins (id, installed, enabled, consent_granted, installed_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      installed = excluded.installed,
      enabled = excluded.enabled,
      consent_granted = excluded.consent_granted,
      installed_at = CASE WHEN excluded.installed = 1 AND plugins.installed_at IS NULL THEN excluded.installed_at ELSE plugins.installed_at END,
      updated_at = excluded.updated_at
  `).run(
    state.id,
    state.installed ? 1 : 0,
    state.enabled ? 1 : 0,
    state.consentGranted ? 1 : 0,
    state.installed ? now : null,
    now
  );
}

// --- Settings ---
export function getSettings(): AppSettings {
  const db = getDb();
  const row = db.prepare('SELECT value_json FROM settings WHERE key = ?').get('app') as
    | { value_json: string }
    | undefined;
  if (!row) return { ...DEFAULT_SETTINGS };
  try {
    return { ...DEFAULT_SETTINGS, ...JSON.parse(row.value_json) };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(patch: Partial<AppSettings>): AppSettings {
  const current = getSettings();
  const next: AppSettings = { ...current, ...patch };
  const db = getDb();
  db.prepare(`
    INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
  `).run('app', JSON.stringify(next), new Date().toISOString());
  return next;
}

// --- Notifications ---
export function createNotification(input: {
  title: string;
  message: string;
  level: NotificationItem['level'];
}): NotificationItem {
  const db = getDb();
  const item: NotificationItem = {
    id: `ntf-${crypto.randomUUID().slice(0, 8)}`,
    title: input.title,
    message: input.message,
    level: input.level,
    timestamp: new Date().toISOString(),
    read: false,
  };
  db.prepare(`
    INSERT INTO notifications (id, title, message, level, read, timestamp)
    VALUES (?, ?, ?, ?, 0, ?)
  `).run(item.id, item.title, item.message, item.level, item.timestamp);

  // Keep last 50 notifications
  db.prepare(`
    DELETE FROM notifications WHERE id NOT IN (
      SELECT id FROM notifications ORDER BY timestamp DESC LIMIT 50
    )
  `).run();
  return item;
}

export function listNotifications(): NotificationItem[] {
  const db = getDb();
  const rows = db.prepare('SELECT * FROM notifications ORDER BY timestamp DESC LIMIT 50').all() as Record<string, unknown>[];
  return rows.map((r) => ({
    id: String(r.id),
    title: String(r.title),
    message: String(r.message),
    level: (r.level as NotificationItem['level']) || 'info',
    timestamp: String(r.timestamp),
    read: Boolean(r.read),
  }));
}

export function markAllNotificationsRead(): void {
  const db = getDb();
  db.prepare('UPDATE notifications SET read = 1').run();
}

// --- Dashboard metrics (100% derived from real SQLite data) ---
export function getDashboardMetrics(): DashboardMetrics {
  const workflows = listWorkflows();
  const allExecutions = listExecutions({ limit: 500 });
  const schedules = listSchedules();

  const successfulExecutions = allExecutions.filter((e) => e.status === 'success').length;
  const failedExecutions = allExecutions.filter((e) => e.status === 'failed').length;

  // Build last 7 days activity series from actual execution timestamps
  const seriesMap = new Map<string, { date: string; success: number; failed: number; total: number }>();
  for (let i = 6; i >= 0; i--) {
    const d = new Date(Date.now() - i * 86400_000);
    const key = d.toISOString().slice(0, 10);
    const label = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    seriesMap.set(key, { date: label, success: 0, failed: 0, total: 0 });
  }
  for (const exec of allExecutions) {
    const key = exec.startedAt.slice(0, 10);
    const bucket = seriesMap.get(key);
    if (bucket) {
      bucket.total++;
      if (exec.status === 'success') bucket.success++;
      if (exec.status === 'failed') bucket.failed++;
    }
  }

  return {
    totalWorkflows: workflows.length,
    activeWorkflows: workflows.filter((w) => w.isActive).length,
    successfulExecutions,
    failedExecutions,
    totalExecutions: allExecutions.length,
    activeSchedules: schedules.filter((s) => s.enabled).length,
    activitySeries: Array.from(seriesMap.values()),
    recentExecutions: allExecutions.slice(0, 8),
    recentWorkflows: workflows.slice(0, 5),
    upcomingSchedules: schedules.filter((s) => s.enabled).slice(0, 5),
  };
}

// --- Database Backup & Restore (JSON snapshot with strict validation) ---
export function exportBackupSnapshot() {
  const db = getDb();
  return {
    format: 'flowlite-backup-v1',
    exportedAt: new Date().toISOString(),
    workflows: listWorkflows(),
    executions: listExecutions({ limit: 500 }),
    schedules: listSchedules(),
    settings: getSettings(),
    pluginStates: db.prepare('SELECT * FROM plugins').all(),
  };
}

export function restoreBackupSnapshot(payload: unknown): {
  workflowsRestored: number;
  schedulesRestored: number;
} {
  if (!payload || typeof payload !== 'object') {
    throw new Error('Backup payload must be a JSON object');
  }
  const snap = payload as Record<string, unknown>;
  if (snap.format !== 'flowlite-backup-v1') {
    throw new Error('Unsupported backup format. Expected "flowlite-backup-v1".');
  }
  if (!Array.isArray(snap.workflows)) {
    throw new Error('Backup is missing a valid "workflows" array.');
  }
  const db = getDb();
  let workflowsRestored = 0;
  let schedulesRestored = 0;

  db.exec('BEGIN TRANSACTION;');
  try {
    for (const rawWf of snap.workflows as Workflow[]) {
      if (!rawWf?.id || !rawWf?.name || !Array.isArray(rawWf.nodes) || !Array.isArray(rawWf.edges)) {
        throw new Error('Backup contains a malformed workflow record.');
      }
      db.prepare(`
        INSERT INTO workflows (id, name, description, is_active, tags_json, nodes_json, edges_json, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          description = excluded.description,
          is_active = excluded.is_active,
          tags_json = excluded.tags_json,
          nodes_json = excluded.nodes_json,
          edges_json = excluded.edges_json,
          updated_at = excluded.updated_at
      `).run(
        rawWf.id,
        rawWf.name,
        rawWf.description || '',
        rawWf.isActive ? 1 : 0,
        JSON.stringify(rawWf.tags || []),
        JSON.stringify(rawWf.nodes),
        JSON.stringify(rawWf.edges),
        rawWf.createdAt || new Date().toISOString(),
        rawWf.updatedAt || new Date().toISOString()
      );
      workflowsRestored++;
    }

    if (Array.isArray(snap.schedules)) {
      for (const rawSch of snap.schedules as ScheduleRecord[]) {
        if (!rawSch?.id || !rawSch?.workflowId || !rawSch?.frequency) continue;
        db.prepare(`
          INSERT INTO schedules (id, workflow_id, name, frequency, cron_expression, run_at, timezone, enabled, last_run_at, next_run_at, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            name = excluded.name,
            frequency = excluded.frequency,
            cron_expression = excluded.cron_expression,
            run_at = excluded.run_at,
            timezone = excluded.timezone,
            enabled = excluded.enabled,
            next_run_at = excluded.next_run_at,
            updated_at = excluded.updated_at
        `).run(
          rawSch.id,
          rawSch.workflowId,
          rawSch.name || 'Restored Schedule',
          rawSch.frequency,
          rawSch.cronExpression ?? null,
          rawSch.runAt ?? null,
          rawSch.timezone || 'UTC',
          rawSch.enabled ? 1 : 0,
          rawSch.lastRunAt ?? null,
          rawSch.nextRunAt ?? null,
          rawSch.createdAt || new Date().toISOString(),
          new Date().toISOString()
        );
        schedulesRestored++;
      }
    }

    if (snap.settings && typeof snap.settings === 'object') {
      saveSettings(snap.settings as Partial<AppSettings>);
    }

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  return { workflowsRestored, schedulesRestored };
}

export function getDatabaseInfo() {
  const activePath = resolveDbPath();
  const exists = fs.existsSync(activePath);
  const sizeBytes = exists ? fs.statSync(activePath).size : 0;
  return {
    engine: 'SQLite (Node.js native node:sqlite)',
    dbPath: path.relative(process.cwd(), activePath),
    workspaceDir: path.relative(process.cwd(), WORKSPACE_DIR),
    sizeBytes,
    workflowCount: listWorkflows().length,
    executionCount: listExecutions({ limit: 500 }).length,
    scheduleCount: listSchedules().length,
  };
}

// ==================================================
// SYSTEM 1 — COPILOT / PARALLEL BUILD HISTORY
// ==================================================
export function saveCopilotBuild(result: ParallelBuildResult): void {
  const db = getDb();
  db.prepare(`
    INSERT INTO copilot_builds (build_id, prompt, provider, model, result_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(build_id) DO UPDATE SET result_json = excluded.result_json
  `).run(
    result.buildId,
    result.prompt,
    result.provider,
    result.model,
    JSON.stringify(result),
    result.createdAt
  );
  db.prepare(`
    DELETE FROM copilot_builds WHERE build_id NOT IN (
      SELECT build_id FROM copilot_builds ORDER BY created_at DESC LIMIT 40
    )
  `).run();
}

export function listCopilotBuilds(limit = 20): ParallelBuildResult[] {
  const db = getDb();
  const rows = db
    .prepare('SELECT result_json FROM copilot_builds ORDER BY created_at DESC LIMIT ?')
    .all(Math.min(Math.max(limit, 1), 50)) as { result_json: string }[];
  return rows
    .map((r) => {
      try {
        return JSON.parse(r.result_json) as ParallelBuildResult;
      } catch {
        return null;
      }
    })
    .filter((v): v is ParallelBuildResult => v !== null);
}

// ==================================================
// SYSTEM 2 — WORKFLOW VERSIONS & SELF-HEALING REPAIRS
// ==================================================
function rowToWorkflowVersion(row: Record<string, unknown>): WorkflowVersion {
  return {
    id: String(row.id),
    workflowId: String(row.workflow_id),
    versionNum: Number(row.version_num),
    name: String(row.name),
    description: String(row.description ?? ''),
    nodes: JSON.parse(String(row.nodes_json || '[]')),
    edges: JSON.parse(String(row.edges_json || '[]')),
    reason: String(row.reason ?? ''),
    createdAt: String(row.created_at),
  };
}

export function createWorkflowVersion(workflow: Workflow, reason: string): WorkflowVersion {
  const db = getDb();
  const row = db
    .prepare('SELECT COALESCE(MAX(version_num), 0) as max_ver FROM workflow_versions WHERE workflow_id = ?')
    .get(workflow.id) as { max_ver: number };
  const versionNum = Number(row?.max_ver ?? 0) + 1;
  const id = `ver-${crypto.randomUUID().slice(0, 8)}`;
  const createdAt = new Date().toISOString();
  db.prepare(`
    INSERT INTO workflow_versions (id, workflow_id, version_num, name, description, nodes_json, edges_json, reason, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    workflow.id,
    versionNum,
    workflow.name,
    workflow.description,
    JSON.stringify(workflow.nodes),
    JSON.stringify(workflow.edges),
    reason,
    createdAt
  );
  return {
    id,
    workflowId: workflow.id,
    versionNum,
    name: workflow.name,
    description: workflow.description,
    nodes: workflow.nodes,
    edges: workflow.edges,
    reason,
    createdAt,
  };
}

export function listWorkflowVersions(workflowId: string): WorkflowVersion[] {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM workflow_versions WHERE workflow_id = ? ORDER BY version_num DESC LIMIT 50')
    .all(workflowId) as Record<string, unknown>[];
  return rows.map(rowToWorkflowVersion);
}

export function getWorkflowVersionById(versionId: string): WorkflowVersion | null {
  const db = getDb();
  const row = db
    .prepare('SELECT * FROM workflow_versions WHERE id = ?')
    .get(versionId) as Record<string, unknown> | undefined;
  return row ? rowToWorkflowVersion(row) : null;
}

function rowToRepairRecord(row: Record<string, unknown>): RepairRecord {
  return {
    id: String(row.id),
    executionId: String(row.execution_id),
    workflowId: String(row.workflow_id),
    workflowName: String(row.workflow_name),
    failingNodeId: String(row.failing_node_id),
    failingNodeLabel: String(row.failing_node_label),
    failingNodeType: String(row.failing_node_type),
    errorCategory: String(row.error_category) as RepairRecord['errorCategory'],
    retryable: Boolean(row.retryable),
    rawError: String(row.raw_error),
    probableCauses: JSON.parse(String(row.probable_causes_json || '[]')),
    explanation: String(row.explanation ?? ''),
    proposedPatches: JSON.parse(String(row.proposed_patches_json || '[]')),
    validationIssues: JSON.parse(String(row.validation_issues_json || '[]')),
    safeTest: JSON.parse(String(row.safe_test_json || '{}')),
    status: String(row.status) as RepairRecord['status'],
    source: String(row.source) as RepairRecord['source'],
    appliedVersionId: row.applied_version_id ? String(row.applied_version_id) : null,
    createdAt: String(row.created_at),
    resolvedAt: row.resolved_at ? String(row.resolved_at) : null,
  };
}

export function saveRepairRecord(record: RepairRecord): RepairRecord {
  const db = getDb();
  db.prepare(`
    INSERT INTO repair_records (
      id, execution_id, workflow_id, workflow_name, failing_node_id, failing_node_label, failing_node_type,
      error_category, retryable, raw_error, probable_causes_json, explanation, proposed_patches_json,
      validation_issues_json, safe_test_json, status, source, applied_version_id, created_at, resolved_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      status = excluded.status,
      applied_version_id = excluded.applied_version_id,
      resolved_at = excluded.resolved_at
  `).run(
    record.id,
    record.executionId,
    record.workflowId,
    record.workflowName,
    record.failingNodeId,
    record.failingNodeLabel,
    record.failingNodeType,
    record.errorCategory,
    record.retryable ? 1 : 0,
    record.rawError,
    JSON.stringify(record.probableCauses),
    record.explanation,
    JSON.stringify(record.proposedPatches),
    JSON.stringify(record.validationIssues),
    JSON.stringify(record.safeTest),
    record.status,
    record.source,
    record.appliedVersionId ?? null,
    record.createdAt,
    record.resolvedAt ?? null
  );
  return record;
}

export function listRepairRecords(workflowId?: string): RepairRecord[] {
  const db = getDb();
  if (workflowId) {
    const rows = db
      .prepare('SELECT * FROM repair_records WHERE workflow_id = ? ORDER BY created_at DESC LIMIT 100')
      .all(workflowId) as Record<string, unknown>[];
    return rows.map(rowToRepairRecord);
  }
  const rows = db
    .prepare('SELECT * FROM repair_records ORDER BY created_at DESC LIMIT 100')
    .all() as Record<string, unknown>[];
  return rows.map(rowToRepairRecord);
}

export function getRepairRecordById(id: string): RepairRecord | null {
  const db = getDb();
  const row = db
    .prepare('SELECT * FROM repair_records WHERE id = ?')
    .get(id) as Record<string, unknown> | undefined;
  return row ? rowToRepairRecord(row) : null;
}

export function updateRepairRecord(
  id: string,
  patch: Partial<Pick<RepairRecord, 'status' | 'appliedVersionId' | 'resolvedAt'>>
): RepairRecord | null {
  const existing = getRepairRecordById(id);
  if (!existing) return null;
  const next: RepairRecord = { ...existing, ...patch };
  return saveRepairRecord(next);
}

// ==================================================
// SYSTEM 4 — WINDOWS DESKTOP AGENT CONFIG & AUDIT LOGS
// ==================================================
export const DEFAULT_DESKTOP_CONFIG: Omit<DesktopAgentConfig, 'hasPairingToken'> = {
  enabled: false,
  appAllowlist: ['notepad.exe', 'calc.exe', 'explorer.exe'],
  folderAllowlist: ['Documents', 'Downloads'],
  permissions: {
    open_app: true,
    window_control: true,
    input_automation: false,
    file_read: true,
    file_organize: false,
    screenshot: false,
  },
  timeoutMs: 10000,
  requireConfirmForDestructive: true,
  paused: false,
  stopped: false,
};

export function getDesktopConfigRaw(): {
  config: Omit<DesktopAgentConfig, 'hasPairingToken'>;
  pairingTokenHash: string | null;
} {
  const db = getDb();
  const row = db
    .prepare('SELECT config_json, pairing_token_hash FROM desktop_config WHERE id = ?')
    .get('default') as { config_json: string; pairing_token_hash: string | null } | undefined;
  if (!row) {
    return {
      config: {
        ...DEFAULT_DESKTOP_CONFIG,
        appAllowlist: [...DEFAULT_DESKTOP_CONFIG.appAllowlist],
        folderAllowlist: [...DEFAULT_DESKTOP_CONFIG.folderAllowlist],
        permissions: { ...DEFAULT_DESKTOP_CONFIG.permissions },
      },
      pairingTokenHash: null,
    };
  }
  try {
    const parsed = JSON.parse(row.config_json) as Partial<Omit<DesktopAgentConfig, 'hasPairingToken'>>;
    return {
      config: {
        ...DEFAULT_DESKTOP_CONFIG,
        ...parsed,
        permissions: { ...DEFAULT_DESKTOP_CONFIG.permissions, ...(parsed.permissions ?? {}) },
      },
      pairingTokenHash: row.pairing_token_hash ?? null,
    };
  } catch {
    return {
      config: { ...DEFAULT_DESKTOP_CONFIG, permissions: { ...DEFAULT_DESKTOP_CONFIG.permissions } },
      pairingTokenHash: row.pairing_token_hash ?? null,
    };
  }
}

export function getDesktopConfigPublic(): DesktopAgentConfig {
  const { config, pairingTokenHash } = getDesktopConfigRaw();
  return { ...config, hasPairingToken: Boolean(pairingTokenHash) };
}

export function saveDesktopConfig(
  patch: Partial<Omit<DesktopAgentConfig, 'hasPairingToken'>>,
  pairingTokenHash?: string | null
): DesktopAgentConfig {
  const current = getDesktopConfigRaw();
  const nextConfig: Omit<DesktopAgentConfig, 'hasPairingToken'> = {
    ...current.config,
    ...patch,
    permissions: {
      ...current.config.permissions,
      ...(patch.permissions ?? {}),
    },
  };
  const nextHash = pairingTokenHash !== undefined ? pairingTokenHash : current.pairingTokenHash;
  const db = getDb();
  db.prepare(`
    INSERT INTO desktop_config (id, config_json, pairing_token_hash, updated_at)
    VALUES ('default', ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      config_json = excluded.config_json,
      pairing_token_hash = excluded.pairing_token_hash,
      updated_at = excluded.updated_at
  `).run(JSON.stringify(nextConfig), nextHash, new Date().toISOString());
  return { ...nextConfig, hasPairingToken: Boolean(nextHash) };
}

export function addDesktopAuditEntry(
  entry: Omit<DesktopAuditEntry, 'id' | 'timestamp'>
): DesktopAuditEntry {
  const db = getDb();
  const full: DesktopAuditEntry = {
    ...entry,
    id: `da-${crypto.randomUUID().slice(0, 8)}`,
    timestamp: new Date().toISOString(),
  };
  db.prepare(`
    INSERT INTO desktop_audit_logs (
      id, action_type, target, params_summary, status,
      requires_confirmation, confirmed, message, duration_ms, timestamp
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    full.id,
    full.actionType,
    full.target,
    full.paramsSummary,
    full.status,
    full.requiresConfirmation ? 1 : 0,
    full.confirmed ? 1 : 0,
    full.message,
    full.durationMs,
    full.timestamp
  );
  db.prepare(`
    DELETE FROM desktop_audit_logs WHERE id NOT IN (
      SELECT id FROM desktop_audit_logs ORDER BY timestamp DESC LIMIT 200
    )
  `).run();
  return full;
}

export function listDesktopAuditLogs(limit = 100): DesktopAuditEntry[] {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM desktop_audit_logs ORDER BY timestamp DESC LIMIT ?')
    .all(Math.min(Math.max(limit, 1), 250)) as Record<string, unknown>[];
  return rows.map((r) => ({
    id: String(r.id),
    actionType: String(r.action_type) as DesktopAuditEntry['actionType'],
    target: String(r.target),
    paramsSummary: String(r.params_summary ?? ''),
    status: String(r.status) as DesktopAuditEntry['status'],
    requiresConfirmation: Boolean(r.requires_confirmation),
    confirmed: Boolean(r.confirmed),
    message: String(r.message ?? ''),
    durationMs: Number(r.duration_ms ?? 0),
    timestamp: String(r.timestamp),
  }));
}

export function clearDesktopAuditLogs(): number {
  const db = getDb();
  return Number(db.prepare('DELETE FROM desktop_audit_logs').run().changes);
}

// --- Bring-Your-Own API Keys Vault (AES-256-GCM encrypted) ---
const PROVIDER_DEFAULTS: Record<
  ApiKeyProvider,
  { baseUrl: string; defaultModel: string; authHeader: string; authScheme: ApiKeyAuthScheme }
> = {
  openai: {
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    authHeader: 'Authorization',
    authScheme: 'bearer',
  },
  anthropic: {
    baseUrl: 'https://api.anthropic.com/v1',
    defaultModel: 'claude-3-5-haiku-latest',
    authHeader: 'x-api-key',
    authScheme: 'x_api_key',
  },
  groq: {
    baseUrl: 'https://api.groq.com/openai/v1',
    defaultModel: 'llama-3.1-8b-instant',
    authHeader: 'Authorization',
    authScheme: 'bearer',
  },
  openrouter: {
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'openai/gpt-4o-mini',
    authHeader: 'Authorization',
    authScheme: 'bearer',
  },
  mistral: {
    baseUrl: 'https://api.mistral.ai/v1',
    defaultModel: 'mistral-small-latest',
    authHeader: 'Authorization',
    authScheme: 'bearer',
  },
  google: {
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    defaultModel: 'gemini-2.0-flash',
    authHeader: 'Authorization',
    authScheme: 'bearer',
  },
  custom: {
    baseUrl: '',
    defaultModel: '',
    authHeader: 'Authorization',
    authScheme: 'bearer',
  },
};

function normalizeApiKeyName(raw: string): string {
  const cleaned = raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!cleaned) {
    throw new Error('Key name must contain letters or numbers (e.g. OPENAI_API_KEY).');
  }
  return cleaned;
}

function buildKeyPreview(secret: string): string {
  const trimmed = secret.trim();
  if (trimmed.length <= 8) return '••••••';
  return `${trimmed.slice(0, 4)}…${trimmed.slice(-4)}`;
}

function mapUserApiKeyRow(row: Record<string, unknown>): UserApiKey {
  return {
    id: String(row.id),
    name: String(row.name),
    label: String(row.label),
    provider: String(row.provider) as ApiKeyProvider,
    baseUrl: String(row.base_url ?? ''),
    defaultModel: String(row.default_model ?? ''),
    authHeader: String(row.auth_header ?? 'Authorization'),
    authScheme: String(row.auth_scheme ?? 'bearer') as ApiKeyAuthScheme,
    keyPreview: String(row.key_preview ?? '••••'),
    description: String(row.description ?? ''),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function listUserApiKeys(): UserApiKey[] {
  const db = getDb();
  const rows = db
    .prepare('SELECT id, name, label, provider, base_url, default_model, auth_header, auth_scheme, key_preview, description, created_at, updated_at FROM user_api_keys ORDER BY name ASC')
    .all() as Record<string, unknown>[];
  return rows.map(mapUserApiKeyRow);
}

export function getUserApiKeyByName(name: string): UserApiKey | null {
  const db = getDb();
  const norm = name.trim().toUpperCase();
  const row = db
    .prepare('SELECT id, name, label, provider, base_url, default_model, auth_header, auth_scheme, key_preview, description, created_at, updated_at FROM user_api_keys WHERE name = ?')
    .get(norm) as Record<string, unknown> | undefined;
  return row ? mapUserApiKeyRow(row) : null;
}

export function getUserApiKeySecretByName(name: string): { meta: UserApiKey; secret: string } | null {
  const db = getDb();
  const norm = name.trim().toUpperCase();
  const row = db
    .prepare('SELECT * FROM user_api_keys WHERE name = ?')
    .get(norm) as Record<string, unknown> | undefined;
  if (!row) return null;
  const decrypted = decryptSecret(String(row.secret_enc || ''));
  if (!decrypted) return null;
  return { meta: mapUserApiKeyRow(row), secret: decrypted };
}

export function saveUserApiKey(input: UserApiKeyInput): UserApiKey {
  const db = getDb();
  const name = normalizeApiKeyName(input.name);
  const provider: ApiKeyProvider =
    input.provider in PROVIDER_DEFAULTS ? input.provider : 'custom';
  const defaults = PROVIDER_DEFAULTS[provider];
  const existing = db
    .prepare('SELECT id, secret_enc, key_preview, created_at FROM user_api_keys WHERE name = ?')
    .get(name) as Record<string, unknown> | undefined;

  const rawSecret = (input.apiKey || '').trim();
  if (!rawSecret && !existing) {
    throw new Error('API key value is required.');
  }

  const secretEnc = rawSecret ? encryptSecret(rawSecret) : String(existing!.secret_enc);
  const keyPreview = rawSecret ? buildKeyPreview(rawSecret) : String(existing!.key_preview);
  const now = new Date().toISOString();
  const id = existing ? String(existing.id) : `key-${crypto.randomUUID().slice(0, 8)}`;
  const createdAt = existing ? String(existing.created_at) : now;

  db.prepare(`
    INSERT INTO user_api_keys (
      id, name, label, provider, base_url, default_model, auth_header, auth_scheme,
      secret_enc, key_preview, description, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(name) DO UPDATE SET
      label = excluded.label,
      provider = excluded.provider,
      base_url = excluded.base_url,
      default_model = excluded.default_model,
      auth_header = excluded.auth_header,
      auth_scheme = excluded.auth_scheme,
      secret_enc = excluded.secret_enc,
      key_preview = excluded.key_preview,
      description = excluded.description,
      updated_at = excluded.updated_at
  `).run(
    id,
    name,
    (input.label || name).trim(),
    provider,
    (input.baseUrl ?? defaults.baseUrl).trim(),
    (input.defaultModel ?? defaults.defaultModel).trim(),
    (input.authHeader ?? defaults.authHeader).trim() || 'Authorization',
    input.authScheme ?? defaults.authScheme,
    secretEnc,
    keyPreview,
    (input.description || '').trim(),
    createdAt,
    now
  );

  return getUserApiKeyByName(name)!;
}

export function deleteUserApiKey(idOrName: string): boolean {
  const db = getDb();
  const res = db
    .prepare('DELETE FROM user_api_keys WHERE id = ? OR name = ?')
    .run(idOrName, idOrName.trim().toUpperCase());
  return Number(res.changes) > 0;
}

export function listConfiguredIntegrationIds(): string[] {
  const configs = listIntegrationConfigs();
  return configs
    .filter((c) => c.enabled && (c.lastTestStatus === 'ok' || Object.values(c.hasSecrets).some(Boolean)))
    .map((c) => c.integrationId);
}
