import type {
  AppSettings,
  DashboardMetrics,
  DesktopActionResult,
  DesktopActionType,
  DesktopAgentConfig,
  DesktopAgentStatus,
  DesktopAuditEntry,
  ExecutionRecord,
  InstalledPlugin,
  IntegrationConfig,
  IntegrationDefinition,
  LiveBuildStatusResponse,
  NodeDefinition,
  NotificationItem,
  ParallelBuildResult,
  RepairRecord,
  ScheduleRecord,
  SimulationMode,
  SimulationResult,
  UserApiKey,
  UserApiKeyInput,
  ValidationIssue,
  Workflow,
  WorkflowEdge,
  WorkflowNode,
  WorkflowTemplate,
  WorkflowVersion,
} from '../../shared/types';

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
    ...init,
  });
  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    try {
      const err = (await res.json()) as { error?: string };
      if (err?.error) msg = err.error;
    } catch {
      // ignore non-JSON error
    }
    throw new Error(msg);
  }
  return (await res.json()) as T;
}

export const api = {
  getDashboard: () => request<DashboardMetrics>('/api/dashboard'),
  getNodes: () => request<NodeDefinition[]>('/api/nodes'),
  getTemplates: () => request<WorkflowTemplate[]>('/api/templates'),
  importTemplate: (id: string) => request<Workflow>(`/api/templates/${id}/import`, { method: 'POST' }),

  listWorkflows: () => request<Workflow[]>('/api/workflows'),
  getWorkflow: (id: string) => request<Workflow>(`/api/workflows/${id}`),
  createWorkflow: (payload: Partial<Workflow> & { name: string }) =>
    request<Workflow>('/api/workflows', { method: 'POST', body: JSON.stringify(payload) }),
  updateWorkflow: (id: string, payload: Partial<Workflow>) =>
    request<Workflow>(`/api/workflows/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
  deleteWorkflow: (id: string) => request<{ deleted: boolean }>(`/api/workflows/${id}`, { method: 'DELETE' }),
  validateWorkflow: (id: string, nodes: WorkflowNode[], edges: WorkflowEdge[]) =>
    request<{ valid: boolean; issues: ValidationIssue[] }>(`/api/workflows/${id}/validate`, {
      method: 'POST',
      body: JSON.stringify({ nodes, edges }),
    }),
  runWorkflow: (id: string, payload?: unknown) =>
    request<ExecutionRecord>(`/api/workflows/${id}/run`, {
      method: 'POST',
      body: JSON.stringify({ payload }),
    }),

  listExecutions: (params?: { status?: string; search?: string }) => {
    const sp = new URLSearchParams();
    if (params?.status && params.status !== 'all') sp.set('status', params.status);
    if (params?.search) sp.set('search', params.search);
    const qs = sp.toString();
    return request<ExecutionRecord[]>(`/api/executions${qs ? `?${qs}` : ''}`);
  },
  getExecution: (id: string) => request<ExecutionRecord>(`/api/executions/${id}`),
  cancelExecution: (id: string) =>
    request<{ cancelled: boolean }>(`/api/executions/${id}/cancel`, { method: 'POST' }),
  deleteExecution: (id: string) => request<{ deleted: boolean }>(`/api/executions/${id}`, { method: 'DELETE' }),
  clearExecutions: (olderThanDays?: number) => {
    const qs = olderThanDays !== undefined ? `?olderThanDays=${olderThanDays}` : '';
    return request<{ deletedCount: number }>(`/api/executions${qs}`, { method: 'DELETE' });
  },

  listSchedules: () => request<ScheduleRecord[]>('/api/schedules'),
  createSchedule: (payload: Partial<ScheduleRecord> & { workflowId: string; frequency: string }) =>
    request<ScheduleRecord>('/api/schedules', { method: 'POST', body: JSON.stringify(payload) }),
  updateSchedule: (id: string, payload: Partial<ScheduleRecord>) =>
    request<ScheduleRecord>(`/api/schedules/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
  deleteSchedule: (id: string) => request<{ deleted: boolean }>(`/api/schedules/${id}`, { method: 'DELETE' }),

  getIntegrations: () =>
    request<{
      definitions: IntegrationDefinition[];
      configs: IntegrationConfig[];
      persistentSecretKeyConfigured: boolean;
    }>('/api/integrations'),
  saveIntegration: (
    id: string,
    payload: { enabled: boolean; settings: Record<string, string>; secrets?: Record<string, string> }
  ) =>
    request<IntegrationConfig>(`/api/integrations/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  testIntegration: (id: string) =>
    request<{ status: 'ok' | 'error'; message: string; config: IntegrationConfig }>(
      `/api/integrations/${id}/test`,
      { method: 'POST' }
    ),

  listApiKeys: () => request<UserApiKey[]>('/api/api-keys'),
  saveApiKey: (payload: UserApiKeyInput) =>
    request<UserApiKey>('/api/api-keys', { method: 'POST', body: JSON.stringify(payload) }),
  deleteApiKey: (idOrName: string) =>
    request<{ deleted: boolean }>(`/api/api-keys/${encodeURIComponent(idOrName)}`, { method: 'DELETE' }),
  testApiKey: (name: string) =>
    request<{ ok: boolean; message: string }>(`/api/api-keys/${encodeURIComponent(name)}/test`, {
      method: 'POST',
    }),

  listPlugins: () => request<InstalledPlugin[]>('/api/plugins'),
  installPlugin: (id: string, consentGranted: boolean) =>
    request<InstalledPlugin>(`/api/plugins/${id}/install`, {
      method: 'POST',
      body: JSON.stringify({ consentGranted }),
    }),
  togglePlugin: (id: string, enabled: boolean) =>
    request<InstalledPlugin>(`/api/plugins/${id}/toggle`, {
      method: 'POST',
      body: JSON.stringify({ enabled }),
    }),
  uninstallPlugin: (id: string) =>
    request<InstalledPlugin>(`/api/plugins/${id}/uninstall`, { method: 'POST' }),

  getWorkspaceFiles: () =>
    request<{ workspaceDir: string; files: { path: string; sizeBytes: number; modifiedAt: string }[] }>(
      '/api/workspace/files'
    ),

  listNotifications: () => request<NotificationItem[]>('/api/notifications'),
  markNotificationsRead: () => request<{ ok: boolean }>('/api/notifications/read-all', { method: 'POST' }),

  getSettings: () =>
    request<{
      settings: AppSettings;
      database: {
        engine: string;
        dbPath: string;
        workspaceDir: string;
        sizeBytes: number;
        workflowCount: number;
        executionCount: number;
        scheduleCount: number;
      };
      security: {
        persistentSecretKeyConfigured: boolean;
        sandboxedWorkspaceDir: string;
      };
    }>('/api/settings'),
  saveSettings: (patch: Partial<AppSettings>) =>
    request<AppSettings>('/api/settings', { method: 'PUT', body: JSON.stringify(patch) }),
  exportBackup: () => request<Record<string, unknown>>('/api/backup'),
  restoreBackup: (payload: unknown) =>
    request<{ ok: boolean; workflowsRestored: number; schedulesRestored: number }>('/api/restore', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getLiveBuildStatus: () => request<LiveBuildStatusResponse>('/api/live-build/status'),
  transcribeAudio: (audioBase64: string, mimeType: string) =>
    request<{ transcript: string }>('/api/live-build/transcribe', {
      method: 'POST',
      body: JSON.stringify({ audioBase64, mimeType }),
    }),

  // System 1 — Parallel AI Builders
  runParallelBuild: (payload: {
    prompt: string;
    baseState?: { name: string; description: string; nodes: WorkflowNode[]; edges: WorkflowEdge[] };
    provider?: 'gemini' | 'deterministic';
    model?: string;
  }) =>
    request<ParallelBuildResult>('/api/copilot/build-parallel', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  listCopilotBuilds: () => request<ParallelBuildResult[]>('/api/copilot/builds'),

  // System 3 — Predictive Workflow Simulator
  simulateWorkflow: (
    id: string,
    payload: { nodes?: WorkflowNode[]; edges?: WorkflowEdge[]; name?: string; sampleInput?: unknown }
  ) =>
    request<SimulationResult>(`/api/workflows/${id}/simulate`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  simulateNode: (
    id: string,
    payload: {
      nodeId: string;
      nodes?: WorkflowNode[];
      edges?: WorkflowEdge[];
      name?: string;
      sampleInput?: unknown;
    }
  ) =>
    request<SimulationResult>(`/api/workflows/${id}/simulate-node`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  simulateDraft: (payload: {
    name?: string;
    nodes: WorkflowNode[];
    edges: WorkflowEdge[];
    mode?: SimulationMode;
    targetNodeId?: string;
    sampleInput?: unknown;
  }) =>
    request<SimulationResult>('/api/simulate-draft', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // System 2 — Self-Healing & Version History
  listRepairs: (workflowId?: string) => {
    const qs = workflowId ? `?workflowId=${encodeURIComponent(workflowId)}` : '';
    return request<RepairRecord[]>(`/api/healing/repairs${qs}`);
  },
  diagnoseExecution: (executionId: string) =>
    request<RepairRecord>('/api/healing/diagnose', {
      method: 'POST',
      body: JSON.stringify({ executionId }),
    }),
  applyRepair: (repairId: string) =>
    request<{ repair: RepairRecord; workflow: Workflow; versionId: string }>(
      `/api/healing/repairs/${repairId}/apply`,
      { method: 'POST' }
    ),
  rejectRepair: (repairId: string) =>
    request<RepairRecord>(`/api/healing/repairs/${repairId}/reject`, { method: 'POST' }),
  listWorkflowVersions: (workflowId: string) =>
    request<WorkflowVersion[]>(`/api/workflows/${workflowId}/versions`),
  rollbackWorkflow: (workflowId: string, versionId: string) =>
    request<Workflow>(`/api/workflows/${workflowId}/versions/${versionId}/rollback`, {
      method: 'POST',
    }),

  // System 4 — Windows Desktop Agent
  getDesktopStatus: () => request<DesktopAgentStatus>('/api/desktop-agent/status'),
  updateDesktopConfig: (patch: Partial<Omit<DesktopAgentConfig, 'hasPairingToken'>>) =>
    request<DesktopAgentStatus>('/api/desktop-agent/config', {
      method: 'PUT',
      body: JSON.stringify(patch),
    }),
  generateDesktopPairToken: () =>
    request<{ token: string; message: string }>('/api/desktop-agent/pair-token', { method: 'POST' }),
  controlDesktopAgent: (command: 'pause' | 'resume' | 'stop' | 'reset') =>
    request<DesktopAgentStatus>('/api/desktop-agent/control', {
      method: 'POST',
      body: JSON.stringify({ command }),
    }),
  runDesktopAction: (payload: {
    actionType: DesktopActionType;
    target: string;
    params?: Record<string, unknown>;
    confirmed?: boolean;
  }) =>
    request<DesktopActionResult>('/api/desktop-agent/action', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  listDesktopAuditLogs: () => request<DesktopAuditEntry[]>('/api/desktop-agent/audit'),
  clearDesktopAuditLogs: () =>
    request<{ deleted: number }>('/api/desktop-agent/audit/clear', { method: 'POST' }),
};
