import { create } from 'zustand';
import type {
  AppSettings,
  DashboardMetrics,
  DesktopAgentStatus,
  ExecutionRecord,
  ExecutionStatus,
  InstalledPlugin,
  IntegrationConfig,
  NodeDefinition,
  NodeExecutionLog,
  NotificationItem,
  RepairRecord,
  ScheduleRecord,
  UserApiKey,
  Workflow,
  WsEvent,
} from '../../shared/types';
import { BUILTIN_NODES } from '../../shared/nodeRegistry';
import { api } from '../services/api';

interface LiveExecutionState {
  executionId: string;
  workflowId: string;
  running: boolean;
  nodeStatuses: Record<string, { status: ExecutionStatus; error?: string | null; durationMs?: number }>;
  nodeLogs: Record<string, NodeExecutionLog>;
}

interface ToastItem {
  id: string;
  title: string;
  message?: string;
  level: 'info' | 'success' | 'warning' | 'error';
}

interface AppStore {
  theme: 'dark' | 'light';
  searchQuery: string;
  wsConnected: boolean;
  loading: boolean;
  error: string | null;

  dashboard: DashboardMetrics | null;
  workflows: Workflow[];
  nodeDefinitions: NodeDefinition[];
  executions: ExecutionRecord[];
  schedules: ScheduleRecord[];
  plugins: InstalledPlugin[];
  notifications: NotificationItem[];
  settings: AppSettings | null;
  repairs: RepairRecord[];
  integrations: IntegrationConfig[];
  apiKeys: UserApiKey[];
  desktopStatus: DesktopAgentStatus | null;
  liveExecution: LiveExecutionState | null;
  toasts: ToastItem[];

  setTheme: (theme: 'dark' | 'light', persist?: boolean) => Promise<void>;
  setSearchQuery: (q: string) => void;
  pushToast: (toast: Omit<ToastItem, 'id'>) => void;
  dismissToast: (id: string) => void;

  bootstrap: () => Promise<void>;
  refreshDashboard: () => Promise<void>;
  refreshWorkflows: () => Promise<void>;
  refreshNodes: () => Promise<void>;
  refreshExecutions: (params?: { status?: string; search?: string }) => Promise<void>;
  refreshSchedules: () => Promise<void>;
  refreshPlugins: () => Promise<void>;
  refreshNotifications: () => Promise<void>;
  refreshRepairs: () => Promise<void>;
  refreshIntegrations: () => Promise<void>;
  refreshApiKeys: () => Promise<void>;
  refreshDesktopStatus: () => Promise<void>;
  markAllRead: () => Promise<void>;
  clearLiveExecution: () => void;

  handleWsEvent: (event: WsEvent) => void;
  connectWebSocket: () => () => void;
}

function applyThemeClass(theme: 'dark' | 'light') {
  const root = document.documentElement;
  if (theme === 'dark') {
    root.classList.add('dark');
  } else {
    root.classList.remove('dark');
  }
}

export const useAppStore = create<AppStore>((set, get) => ({
  theme: 'dark',
  searchQuery: '',
  wsConnected: false,
  loading: false,
  error: null,

  dashboard: null,
  workflows: [],
  nodeDefinitions: BUILTIN_NODES,
  executions: [],
  schedules: [],
  plugins: [],
  notifications: [],
  settings: null,
  repairs: [],
  integrations: [],
  apiKeys: [],
  desktopStatus: null,
  liveExecution: null,
  toasts: [],

  setTheme: async (theme, persist = true) => {
    applyThemeClass(theme);
    set({ theme });
    if (persist) {
      try {
        const updated = await api.saveSettings({ theme });
        set({ settings: updated });
      } catch {
        // non-blocking
      }
    }
  },

  setSearchQuery: (q) => set({ searchQuery: q }),

  pushToast: (toast) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    set((s) => ({ toasts: [...s.toasts.slice(-3), { ...toast, id }] }));
    setTimeout(() => {
      get().dismissToast(id);
    }, 4500);
  },

  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),

  bootstrap: async () => {
    set({ loading: true, error: null });
    try {
      const [
        dashboard,
        workflows,
        nodeDefinitions,
        executions,
        schedules,
        plugins,
        notifications,
        settingsResp,
        repairs,
        integrationsResp,
        apiKeys,
        desktopStatus,
      ] = await Promise.all([
        api.getDashboard(),
        api.listWorkflows(),
        api.getNodes(),
        api.listExecutions(),
        api.listSchedules(),
        api.listPlugins(),
        api.listNotifications(),
        api.getSettings(),
        api.listRepairs().catch(() => [] as RepairRecord[]),
        api.getIntegrations().catch(() => ({ definitions: [], configs: [] as IntegrationConfig[], persistentSecretKeyConfigured: false })),
        api.listApiKeys().catch(() => [] as UserApiKey[]),
        api.getDesktopStatus().catch(() => null),
      ]);
      const theme = settingsResp.settings.theme || 'dark';
      applyThemeClass(theme);
      set({
        dashboard,
        workflows,
        nodeDefinitions,
        executions,
        schedules,
        plugins,
        notifications,
        settings: settingsResp.settings,
        repairs,
        integrations: integrationsResp.configs,
        apiKeys,
        desktopStatus,
        theme,
        loading: false,
      });
    } catch (err) {
      set({
        loading: false,
        error: err instanceof Error ? err.message : 'Failed to connect to FlowLite server',
      });
    }
  },

  refreshDashboard: async () => {
    try {
      const dashboard = await api.getDashboard();
      set({ dashboard });
    } catch {
      // silent
    }
  },

  refreshWorkflows: async () => {
    const workflows = await api.listWorkflows();
    set({ workflows });
  },

  refreshNodes: async () => {
    const nodeDefinitions = await api.getNodes();
    set({ nodeDefinitions });
  },

  refreshExecutions: async (params) => {
    const executions = await api.listExecutions(params);
    set({ executions });
  },

  refreshSchedules: async () => {
    const schedules = await api.listSchedules();
    set({ schedules });
  },

  refreshPlugins: async () => {
    const plugins = await api.listPlugins();
    set({ plugins });
  },

  refreshNotifications: async () => {
    const notifications = await api.listNotifications();
    set({ notifications });
  },

  refreshRepairs: async () => {
    try {
      const repairs = await api.listRepairs();
      set({ repairs });
    } catch {
      // silent
    }
  },

  refreshIntegrations: async () => {
    try {
      const resp = await api.getIntegrations();
      set({ integrations: resp.configs });
    } catch {
      // silent
    }
  },

  refreshApiKeys: async () => {
    try {
      const apiKeys = await api.listApiKeys();
      set({ apiKeys });
    } catch {
      // silent
    }
  },

  refreshDesktopStatus: async () => {
    try {
      const desktopStatus = await api.getDesktopStatus();
      set({ desktopStatus });
    } catch {
      // silent
    }
  },

  markAllRead: async () => {
    await api.markNotificationsRead();
    set((s) => ({ notifications: s.notifications.map((n) => ({ ...n, read: true })) }));
  },

  clearLiveExecution: () => set({ liveExecution: null }),

  handleWsEvent: (event) => {
    if (event.type === 'connected') {
      set({ wsConnected: true });
      return;
    }
    if (event.type === 'execution:started') {
      set({
        liveExecution: {
          executionId: event.executionId,
          workflowId: event.workflowId,
          running: true,
          nodeStatuses: {},
          nodeLogs: {},
        },
      });
      return;
    }
    if (event.type === 'execution:node') {
      set((s) => {
        const current = s.liveExecution;
        if (!current || current.executionId !== event.executionId) {
          return {
            liveExecution: {
              executionId: event.executionId,
              workflowId: event.workflowId,
              running: true,
              nodeStatuses: {
                [event.nodeLog.nodeId]: {
                  status: event.nodeLog.status,
                  error: event.nodeLog.error,
                  durationMs: event.nodeLog.durationMs,
                },
              },
              nodeLogs: { [event.nodeLog.nodeId]: event.nodeLog },
            },
          };
        }
        return {
          liveExecution: {
            ...current,
            nodeStatuses: {
              ...current.nodeStatuses,
              [event.nodeLog.nodeId]: {
                status: event.nodeLog.status,
                error: event.nodeLog.error,
                durationMs: event.nodeLog.durationMs,
              },
            },
            nodeLogs: {
              ...current.nodeLogs,
              [event.nodeLog.nodeId]: event.nodeLog,
            },
          },
        };
      });
      return;
    }
    if (event.type === 'execution:completed') {
      set((s) => {
        const exists = s.executions.some((e) => e.id === event.execution.id);
        const nextExecutions = exists
          ? s.executions.map((e) => (e.id === event.execution.id ? event.execution : e))
          : [event.execution, ...s.executions];
        return {
          executions: nextExecutions,
          liveExecution:
            s.liveExecution && s.liveExecution.executionId === event.execution.id
              ? { ...s.liveExecution, running: false }
              : s.liveExecution,
        };
      });
      get().refreshDashboard();
      get().refreshSchedules();
      return;
    }
    if (event.type === 'healing:proposal') {
      set((s) => ({
        repairs: [event.repair, ...s.repairs.filter((r) => r.id !== event.repair.id)],
      }));
      return;
    }
    if (event.type === 'healing:updated') {
      set((s) => ({
        repairs: s.repairs.map((r) => (r.id === event.repair.id ? event.repair : r)),
      }));
      return;
    }
    if (event.type === 'desktop:status') {
      set({ desktopStatus: event.status });
      return;
    }
    if (event.type === 'notification') {
      set((s) => {
        if (s.notifications.some((n) => n.id === event.id)) return s;
        const item: NotificationItem = {
          id: event.id,
          title: event.title,
          message: event.message,
          level: event.level,
          timestamp: event.timestamp,
          read: false,
        };
        return { notifications: [item, ...s.notifications] };
      });
      get().pushToast({
        title: event.title,
        message: event.message,
        level: event.level,
      });
    }
  },

  connectWebSocket: () => {
    let closed = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = () => {
      if (closed) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      ws = new WebSocket(`${proto}//${window.location.host}/ws`);
      ws.onopen = () => set({ wsConnected: true });
      ws.onmessage = (msg) => {
        try {
          const event = JSON.parse(msg.data) as WsEvent;
          get().handleWsEvent(event);
        } catch {
          // ignore malformed messages
        }
      };
      ws.onclose = () => {
        set({ wsConnected: false });
        if (!closed) {
          reconnectTimer = setTimeout(connect, 2500);
        }
      };
      ws.onerror = () => {
        ws?.close();
      };
    };

    connect();

    return () => {
      closed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      ws?.close();
    };
  },
}));
