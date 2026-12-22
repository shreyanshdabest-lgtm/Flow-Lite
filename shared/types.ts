export type NodeCategory = 'triggers' | 'actions' | 'logic' | 'utilities' | 'plugins';

export type ExecutionStatus =
  | 'pending'
  | 'running'
  | 'success'
  | 'failed'
  | 'skipped'
  | 'cancelled';

export interface NodePort {
  id: string;
  label: string;
}

export interface NodeConfigField {
  key: string;
  label: string;
  type: 'text' | 'textarea' | 'number' | 'select' | 'boolean' | 'json' | 'password';
  placeholder?: string;
  description?: string;
  required?: boolean;
  defaultValue?: unknown;
  options?: { label: string; value: string }[];
  min?: number;
  max?: number;
}

export interface NodeDefinition {
  type: string;
  name: string;
  description: string;
  category: NodeCategory;
  icon: string;
  integration?: string;
  destructive?: boolean;
  inputs: NodePort[];
  outputs: NodePort[];
  configFields: NodeConfigField[];
  defaultConfig: Record<string, unknown>;
}

export interface WorkflowNodeData {
  nodeType: string;
  label: string;
  description?: string;
  config: Record<string, unknown>;
  retryCount?: number;
  timeoutMs?: number;
  onError?: 'stop' | 'continue';
  executionStatus?: ExecutionStatus;
  lastError?: string | null;
  lastDurationMs?: number | null;
}

export interface WorkflowNode {
  id: string;
  type: string;
  position: { x: number; y: number };
  data: WorkflowNodeData;
}

export interface WorkflowEdge {
  id: string;
  source: string;
  target: string;
  sourceHandle?: string | null;
  targetHandle?: string | null;
  label?: string;
  animated?: boolean;
}

export interface Workflow {
  id: string;
  name: string;
  description: string;
  isActive: boolean;
  tags: string[];
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  createdAt: string;
  updatedAt: string;
}

export interface NodeExecutionLog {
  nodeId: string;
  nodeLabel: string;
  nodeType: string;
  status: ExecutionStatus;
  startedAt: string;
  finishedAt?: string;
  durationMs: number;
  input: unknown;
  output: unknown;
  error?: string | null;
  attempt?: number;
}

export interface ExecutionRecord {
  id: string;
  workflowId: string;
  workflowName: string;
  triggerType: 'manual' | 'schedule' | 'webhook' | 'file';
  status: ExecutionStatus;
  startedAt: string;
  finishedAt?: string | null;
  durationMs: number;
  executedNodeCount: number;
  totalNodeCount: number;
  nodeLogs: NodeExecutionLog[];
  error?: string | null;
}

export type ScheduleFrequency =
  | 'once'
  | 'every_minute'
  | 'hourly'
  | 'daily'
  | 'weekly'
  | 'cron';

export interface ScheduleRecord {
  id: string;
  workflowId: string;
  workflowName: string;
  name: string;
  frequency: ScheduleFrequency;
  cronExpression?: string | null;
  runAt?: string | null;
  timezone: string;
  enabled: boolean;
  lastRunAt?: string | null;
  nextRunAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface IntegrationDefinition {
  id: string;
  name: string;
  description: string;
  icon: string;
  category: string;
  requiresCredentials: boolean;
  availableNodes: string[];
  docsUrl?: string;
  docsSummary: string;
  fields: {
    key: string;
    label: string;
    type: 'text' | 'password' | 'number' | 'select';
    placeholder?: string;
    required?: boolean;
    secret?: boolean;
    options?: { label: string; value: string }[];
    defaultValue?: string;
  }[];
}

export interface IntegrationConfig {
  integrationId: string;
  enabled: boolean;
  settings: Record<string, string>;
  hasSecrets: Record<string, boolean>;
  lastTestedAt?: string | null;
  lastTestStatus?: 'ok' | 'error' | null;
  lastTestMessage?: string | null;
  updatedAt: string;
}

export interface PluginManifest {
  id: string;
  name: string;
  version: string;
  author: string;
  description: string;
  entryPoint: string;
  permissions: string[];
  nodeTypes: NodeDefinition[];
}

export interface InstalledPlugin {
  id: string;
  manifest: PluginManifest;
  installed: boolean;
  enabled: boolean;
  consentGranted: boolean;
  installedAt?: string | null;
  updatedAt: string;
}

export interface AppSettings {
  workspaceName: string;
  theme: 'dark' | 'light';
  timezone: string;
  maxExecutionTimeoutMs: number;
  maxRetries: number;
  maxLogEntries: number;
  logLevel: 'debug' | 'info' | 'warn' | 'error';
  allowPrivateNetworkHttp: boolean;
  requireDestructiveConfirm: boolean;
  approvedShellCommands: string[];
  webhookRateLimitPerMin: number;
  autoSaveIntervalSec: number;
  aiProvider?: 'gemini' | 'deterministic';
  aiModel?: string;
  enableExponentialBackoff?: boolean;
}

export interface DashboardMetrics {
  totalWorkflows: number;
  activeWorkflows: number;
  successfulExecutions: number;
  failedExecutions: number;
  totalExecutions: number;
  activeSchedules: number;
  activitySeries: { date: string; success: number; failed: number; total: number }[];
  recentExecutions: ExecutionRecord[];
  recentWorkflows: Workflow[];
  upcomingSchedules: ScheduleRecord[];
}

export interface WorkflowTemplate {
  id: string;
  name: string;
  category: string;
  description: string;
  estimatedSetup: string;
  requiredIntegrations: string[];
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
}

export interface ValidationIssue {
  severity: 'error' | 'warning';
  nodeId?: string;
  message: string;
}

export type WsEvent =
  | { type: 'connected'; timestamp: string }
  | {
      type: 'execution:started';
      executionId: string;
      workflowId: string;
      workflowName: string;
      totalNodes: number;
      timestamp: string;
    }
  | {
      type: 'execution:node';
      executionId: string;
      workflowId: string;
      nodeLog: NodeExecutionLog;
    }
  | {
      type: 'execution:completed';
      execution: ExecutionRecord;
    }
  | {
      type: 'notification';
      id: string;
      title: string;
      message: string;
      level: 'info' | 'success' | 'warning' | 'error';
      timestamp: string;
    }
  | {
      type: 'builder:agent';
      buildId: string;
      agent: BuilderAgentState;
      timestamp: string;
    }
  | {
      type: 'builder:completed';
      buildId: string;
      result: ParallelBuildResult;
      timestamp: string;
    }
  | {
      type: 'simulation:started';
      simulationId: string;
      workflowId: string;
      mode: SimulationMode;
      timestamp: string;
    }
  | {
      type: 'simulation:node';
      simulationId: string;
      workflowId: string;
      nodeResult: SimulationNodeResult;
      timestamp: string;
    }
  | {
      type: 'simulation:completed';
      simulation: SimulationResult;
      timestamp: string;
    }
  | {
      type: 'healing:proposal';
      repair: RepairRecord;
      timestamp: string;
    }
  | {
      type: 'healing:updated';
      repair: RepairRecord;
      timestamp: string;
    }
  | {
      type: 'desktop:status';
      status: DesktopAgentStatus;
      timestamp: string;
    }
  | {
      type: 'desktop:audit';
      entry: DesktopAuditEntry;
      timestamp: string;
    };

export interface NotificationItem {
  id: string;
  title: string;
  message: string;
  level: 'info' | 'success' | 'warning' | 'error';
  timestamp: string;
  read: boolean;
}

export type LiveBuildStage = 'drafting' | 'validating' | 'ready' | 'running';

export type LiveBuildStatusStage =
  | 'listening'
  | 'understanding'
  | 'identifying_trigger'
  | 'creating_node'
  | 'connecting'
  | 'configuring'
  | 'updating'
  | 'validating'
  | 'ready';

export type LiveBuildPatch =
  | {
      type: 'ADD_NODE';
      id: string;
      nodeType: string;
      label: string;
      description?: string;
      config?: Record<string, unknown>;
      connectFrom?: string;
      sourceHandle?: string;
      edgeLabel?: string;
    }
  | {
      type: 'UPDATE_NODE';
      id: string;
      nodeType?: string;
      label?: string;
      description?: string;
      config?: Record<string, unknown>;
    }
  | {
      type: 'DELETE_NODE';
      id: string;
    }
  | {
      type: 'CONNECT_NODES';
      id?: string;
      source: string;
      target: string;
      sourceHandle?: string;
      targetHandle?: string;
      label?: string;
    }
  | {
      type: 'DISCONNECT_NODES';
      id?: string;
      source?: string;
      target?: string;
    }
  | {
      type: 'UPDATE_CONFIGURATION';
      id: string;
      config: Record<string, unknown>;
    }
  | {
      type: 'SET_TRIGGER';
      id?: string;
      nodeType: string;
      label?: string;
      description?: string;
      config?: Record<string, unknown>;
    }
  | {
      type: 'SET_CONDITION';
      id: string;
      label?: string;
      description?: string;
      nodeType?: 'logic.if_else' | 'logic.filter';
      leftExpression?: string;
      operator?: string;
      rightValue?: string;
      condition?: string;
      connectFrom?: string;
    }
  | {
      type: 'SET_METADATA';
      name?: string;
      description?: string;
    };

export interface LiveBuildSafetyWarning {
  nodeId: string;
  nodeLabel: string;
  nodeType: string;
  severity: 'high' | 'medium';
  reason: string;
}

export interface LiveBuildActivityItem {
  id: string;
  stage: LiveBuildStatusStage;
  message: string;
  patchType?: LiveBuildPatch['type'];
  nodeId?: string;
  timestamp: string;
}

export interface LiveBuildStatusResponse {
  aiConfigured: boolean;
  model: string;
  transcribeModel: string;
  availableNodeCount: number;
}

// ==================================================
// SYSTEM 1 — PARALLEL AI BUILDERS
// ==================================================
export type BuilderAgentRole = 'planner' | 'trigger' | 'logic' | 'action' | 'validator';

export type BuilderAgentRunStatus = 'idle' | 'queued' | 'running' | 'completed' | 'failed' | 'skipped';

export interface BuilderTaskPlan {
  workflowName: string;
  workflowDescription: string;
  summary: string;
  triggerTask: string | null;
  logicTask: string | null;
  actionTask: string | null;
  notes: string[];
}

export interface AgentPatchProposal {
  agent: BuilderAgentRole;
  patches: LiveBuildPatch[];
  summary: string;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
}

export interface PatchConflict {
  id: string;
  severity: 'resolved' | 'warning';
  targetId: string;
  agentsInvolved: BuilderAgentRole[];
  reason: string;
  resolution: string;
}

export interface BuilderAgentState {
  role: BuilderAgentRole;
  label: string;
  status: BuilderAgentRunStatus;
  task: string;
  message: string;
  patchCount: number;
  startedAt?: string;
  finishedAt?: string;
  durationMs?: number;
  error?: string;
}

export interface ParallelBuildResult {
  buildId: string;
  prompt: string;
  provider: 'gemini' | 'deterministic';
  model: string;
  plan: BuilderTaskPlan;
  agents: BuilderAgentState[];
  conflicts: PatchConflict[];
  appliedPatches: { agent: BuilderAgentRole; patch: LiveBuildPatch; summary: string }[];
  rejectedPatches: { agent: BuilderAgentRole; reason: string }[];
  state: {
    name: string;
    description: string;
    nodes: WorkflowNode[];
    edges: WorkflowEdge[];
  };
  validationIssues: ValidationIssue[];
  safetyWarnings: LiveBuildSafetyWarning[];
  totalDurationMs: number;
  parallelWindowMs: number;
  sequentialEstimateMs: number;
  createdAt: string;
}

// ==================================================
// SYSTEM 2 — SELF-HEALING ALGORITHMS
// ==================================================
export type ErrorCategory =
  | 'transient_network'
  | 'rate_limit'
  | 'timeout'
  | 'config_error'
  | 'auth_error'
  | 'missing_resource'
  | 'validation_error'
  | 'safety_block'
  | 'expression_error'
  | 'unknown';

export type RepairStatus = 'pending_approval' | 'approved' | 'rejected' | 'rolled_back';

export interface ErrorClassification {
  category: ErrorCategory;
  retryable: boolean;
  label: string;
  probableCauses: string[];
  recommendedBackoffMs: number;
}

export interface RepairSafeTestResult {
  passed: boolean;
  simulated: true;
  predictedErrors: number;
  validationErrors: number;
  summary: string;
}

export interface RepairRecord {
  id: string;
  executionId: string;
  workflowId: string;
  workflowName: string;
  failingNodeId: string;
  failingNodeLabel: string;
  failingNodeType: string;
  errorCategory: ErrorCategory;
  retryable: boolean;
  rawError: string;
  probableCauses: string[];
  explanation: string;
  proposedPatches: LiveBuildPatch[];
  validationIssues: ValidationIssue[];
  safeTest: RepairSafeTestResult;
  status: RepairStatus;
  source: 'diagnostic_engine' | 'gemini_plus_validator';
  appliedVersionId?: string | null;
  createdAt: string;
  resolvedAt?: string | null;
}

export interface WorkflowVersion {
  id: string;
  workflowId: string;
  versionNum: number;
  name: string;
  description: string;
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  reason: string;
  createdAt: string;
}

// ==================================================
// SYSTEM 3 — PREDICTIVE WORKFLOW SIMULATOR
// ==================================================
export type SimulationMode = 'full' | 'node';

export interface SimulationIssuePrediction {
  nodeId?: string;
  nodeLabel?: string;
  severity: 'error' | 'warning' | 'info';
  category: 'missing_config' | 'connection' | 'error_prediction' | 'side_effect_blocked' | 'expression';
  message: string;
}

export interface SimulationNodeResult {
  nodeId: string;
  nodeLabel: string;
  nodeType: string;
  status: ExecutionStatus;
  simulated: true;
  sideEffectBlocked?: string | null;
  activeHandles?: string[];
  input: unknown;
  output: unknown;
  durationMs: number;
  startedAt: string;
  error?: string | null;
  warnings: string[];
}

export interface SimulationTimelineEntry {
  order: number;
  nodeId: string;
  nodeLabel: string;
  nodeType: string;
  status: ExecutionStatus;
  branchTaken?: string | null;
  durationMs: number;
  sideEffectBlocked?: string | null;
}

export interface SimulationResult {
  simulationId: string;
  workflowId: string;
  workflowName: string;
  simulated: true;
  mode: SimulationMode;
  targetNodeId?: string;
  sampleInput: unknown;
  status: 'passed' | 'warning' | 'failed';
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  nodeResults: SimulationNodeResult[];
  timeline: SimulationTimelineEntry[];
  predictions: SimulationIssuePrediction[];
  validationIssues: ValidationIssue[];
  blockedSideEffects: string[];
}

// ==================================================
// SYSTEM 4 — WINDOWS DESKTOP AUTOMATION AGENT
// ==================================================
export type DesktopActionType =
  | 'open_app'
  | 'window_action'
  | 'mouse_keyboard'
  | 'file_read'
  | 'file_organize'
  | 'file_delete'
  | 'screenshot';

export type DesktopPermissionKey =
  | 'open_app'
  | 'window_control'
  | 'input_automation'
  | 'file_read'
  | 'file_organize'
  | 'screenshot';

export interface DesktopAgentConfig {
  enabled: boolean;
  appAllowlist: string[];
  folderAllowlist: string[];
  permissions: Record<DesktopPermissionKey, boolean>;
  timeoutMs: number;
  requireConfirmForDestructive: boolean;
  paused: boolean;
  stopped: boolean;
  hasPairingToken: boolean;
}

export interface DesktopAgentStatus {
  connected: boolean;
  hostPlatform: string;
  agentPlatform?: string | null;
  agentVersion?: string | null;
  agentHostname?: string | null;
  state: 'disconnected' | 'idle' | 'running' | 'paused' | 'stopped';
  activeAction?: string | null;
  lastHeartbeatAt?: string | null;
  config: DesktopAgentConfig;
}

export interface DesktopAuditEntry {
  id: string;
  actionType: DesktopActionType;
  target: string;
  paramsSummary: string;
  status: 'allowed' | 'completed' | 'blocked' | 'requires_confirmation' | 'failed' | 'timeout' | 'cancelled';
  requiresConfirmation: boolean;
  confirmed: boolean;
  message: string;
  durationMs: number;
  timestamp: string;
}

export interface DesktopActionResult {
  ok: boolean;
  status: DesktopAuditEntry['status'];
  message: string;
  data?: unknown;
  auditEntry: DesktopAuditEntry;
}

// ==================================================
// UNIFIED COPILOT PIPELINE
// ==================================================
export type CopilotStage =
  | 'speak'
  | 'plan'
  | 'build'
  | 'simulate'
  | 'approve'
  | 'execute'
  | 'monitor'
  | 'repair';

// ==================================================
// BRING-YOUR-OWN API KEY VAULT (FOR CUSTOM AGENTS & APIS)
// ==================================================
export type ApiKeyProvider =
  | 'openai'
  | 'anthropic'
  | 'groq'
  | 'openrouter'
  | 'mistral'
  | 'google'
  | 'custom';

export type ApiKeyAuthScheme = 'bearer' | 'x_api_key' | 'basic' | 'raw_header';

export interface UserApiKey {
  id: string;
  name: string;
  label: string;
  provider: ApiKeyProvider;
  baseUrl: string;
  defaultModel: string;
  authHeader: string;
  authScheme: ApiKeyAuthScheme;
  keyPreview: string;
  description: string;
  createdAt: string;
  updatedAt: string;
}

export interface UserApiKeyInput {
  name: string;
  label?: string;
  provider: ApiKeyProvider;
  apiKey?: string;
  baseUrl?: string;
  defaultModel?: string;
  authHeader?: string;
  authScheme?: ApiKeyAuthScheme;
  description?: string;
}
