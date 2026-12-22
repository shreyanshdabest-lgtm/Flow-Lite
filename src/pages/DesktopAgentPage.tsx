import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  KeyRound,
  Monitor,
  Pause,
  Play,
  Shield,
  Square,
  Trash2,
} from 'lucide-react';
import type {
  DesktopActionType,
  DesktopAuditEntry,
  DesktopPermissionKey,
} from '../../shared/types';
import { api } from '../services/api';
import { useAppStore } from '../stores/useAppStore';
import { Switch } from '../components/Switch';

const PERMISSION_LABELS: { key: DesktopPermissionKey; label: string; desc: string }[] = [
  { key: 'open_app', label: 'Launch Approved Apps', desc: 'Start executables listed in the app allowlist only.' },
  { key: 'window_control', label: 'Window Control', desc: 'Focus, minimize, maximize, or restore matching windows.' },
  { key: 'input_automation', label: 'Mouse & Keyboard Input', desc: 'Requires explicit confirmation on every action.' },
  { key: 'file_read', label: 'Read Approved Folders', desc: 'Read/list files strictly within folder allowlist.' },
  { key: 'file_organize', label: 'Move & Organize Files', desc: 'Move or sort files inside allowed folders only.' },
  { key: 'screenshot', label: 'Authorized Screenshots', desc: 'Capture screen only when explicitly authorized.' },
];

export function DesktopAgentPage() {
  const { desktopStatus, refreshDesktopStatus, pushToast } = useAppStore();
  const [auditLogs, setAuditLogs] = useState<DesktopAuditEntry[]>([]);
  const [appsText, setAppsText] = useState('');
  const [foldersText, setFoldersText] = useState('');
  const [timeoutMs, setTimeoutMs] = useState(10000);
  const [generatedToken, setGeneratedToken] = useState<string | null>(null);
  const [testAction, setTestAction] = useState<DesktopActionType>('open_app');
  const [testTarget, setTestTarget] = useState('notepad.exe');
  const [testConfirmed, setTestConfirmed] = useState(false);
  const [saving, setSaving] = useState(false);

  const loadData = async () => {
    try {
      await refreshDesktopStatus();
      const logs = await api.listDesktopAuditLogs();
      setAuditLogs(logs);
    } catch {
      // silent
    }
  };

  useEffect(() => {
    void loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (desktopStatus) {
      setAppsText(desktopStatus.config.appAllowlist.join(', '));
      setFoldersText(desktopStatus.config.folderAllowlist.join(', '));
      setTimeoutMs(desktopStatus.config.timeoutMs);
    }
  }, [desktopStatus?.config.appAllowlist.join(','), desktopStatus?.config.folderAllowlist.join(','), desktopStatus?.config.timeoutMs]);

  const updateConfig = async (patch: Record<string, unknown>) => {
    setSaving(true);
    try {
      await api.updateDesktopConfig(patch);
      await refreshDesktopStatus();
    } catch (err) {
      pushToast({
        title: 'Update failed',
        message: err instanceof Error ? err.message : 'Error',
        level: 'error',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleSaveLists = async () => {
    await updateConfig({
      appAllowlist: appsText.split(',').map((s) => s.trim()).filter(Boolean),
      folderAllowlist: foldersText.split(',').map((s) => s.trim()).filter(Boolean),
      timeoutMs,
    });
    pushToast({ title: 'Allowlists saved', level: 'success' });
  };

  const handleGenerateToken = async () => {
    try {
      const res = await api.generateDesktopPairToken();
      setGeneratedToken(res.token);
      await refreshDesktopStatus();
      pushToast({ title: 'Pairing token rotated', message: res.message, level: 'info' });
    } catch (err) {
      pushToast({ title: 'Token error', message: err instanceof Error ? err.message : 'Error', level: 'error' });
    }
  };

  const handleControl = async (cmd: 'pause' | 'resume' | 'stop' | 'reset') => {
    try {
      await api.controlDesktopAgent(cmd);
      await refreshDesktopStatus();
      pushToast({ title: `Desktop Agent: ${cmd}`, level: cmd === 'stop' ? 'warning' : 'info' });
    } catch (err) {
      pushToast({ title: 'Control error', message: err instanceof Error ? err.message : 'Error', level: 'error' });
    }
  };

  const handleTestAction = async () => {
    try {
      const res = await api.runDesktopAction({
        actionType: testAction,
        target: testTarget,
        confirmed: testConfirmed,
      });
      setAuditLogs(await api.listDesktopAuditLogs());
      pushToast({
        title: res.ok ? 'Desktop action succeeded' : `Blocked / ${res.status}`,
        message: res.message,
        level: res.ok ? 'success' : 'warning',
      });
    } catch (err) {
      pushToast({ title: 'Action failed', message: err instanceof Error ? err.message : 'Error', level: 'error' });
    }
  };

  const handleClearLogs = async () => {
    await api.clearDesktopAuditLogs();
    setAuditLogs([]);
  };

  const status = desktopStatus;
  const connected = Boolean(status?.connected);
  const stateLabel = status?.state ?? 'disconnected';

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
            <Monitor className="w-4 h-4 text-[#8B7CFF]" />
            Windows Desktop Agent
          </h1>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
            Optional separate local Windows process connected over authenticated WebSocket (<code className="font-mono">/ws/desktop</code>).
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => handleControl(status?.config.paused ? 'resume' : 'pause')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] border border-[#E5E7EB] dark:border-[#292C34] bg-white dark:bg-[#191B20] text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-[#202229]"
          >
            {status?.config.paused ? <Play className="w-3.5 h-3.5 text-[#22C55E]" /> : <Pause className="w-3.5 h-3.5 text-[#F59E0B]" />}
            {status?.config.paused ? 'Resume' : 'Pause'}
          </button>
          <button
            type="button"
            onClick={() => handleControl(status?.config.stopped ? 'reset' : 'stop')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] text-xs font-medium ${
              status?.config.stopped
                ? 'border border-[#E5E7EB] dark:border-[#292C34] bg-white dark:bg-[#191B20] text-zinc-700 dark:text-zinc-200'
                : 'bg-[#EF4444] hover:bg-red-600 text-white'
            }`}
          >
            <Square className="w-3.5 h-3.5" />
            {status?.config.stopped ? 'Clear Stop' : 'Stop Kill Switch'}
          </button>
        </div>
      </div>

      {/* Honest Connection Banner */}
      <div className="rounded-[10px] border border-[#E5E7EB] dark:border-[#292C34] bg-white dark:bg-[#191B20] p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <span
            className={`mt-1 w-2.5 h-2.5 rounded-full shrink-0 ${
              connected
                ? status?.state === 'running'
                  ? 'bg-[#8B7CFF]'
                  : status?.state === 'paused' || status?.state === 'stopped'
                  ? 'bg-[#F59E0B]'
                  : 'bg-[#22C55E]'
                : 'bg-zinc-400'
            }`}
          />
          <div>
            <div className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 capitalize">
              Agent Status: {stateLabel}
            </div>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
              {connected
                ? `Connected to ${status?.agentHostname} (${status?.agentPlatform}) · v${status?.agentVersion}`
                : `No local Windows agent attached. Server host platform is "${status?.hostPlatform ?? 'linux'}". Run agents/windows-desktop-agent/agent.mjs on a Windows PC with your pairing token for real desktop automation.`}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2.5">
          <span className="text-xs text-zinc-500">Agent Enabled</span>
          <Switch
            checked={Boolean(status?.config.enabled)}
            onChange={(next) => updateConfig({ enabled: next })}
            disabled={saving}
            label="Enable Desktop Agent"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Pairing Token & Setup */}
        <div className="rounded-[10px] border border-[#E5E7EB] dark:border-[#292C34] bg-white dark:bg-[#191B20] p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-[#8B7CFF]" />
              Pairing Token Authentication
            </h2>
            <span className="text-[11px] font-mono text-zinc-500">
              {status?.config.hasPairingToken ? 'SHA-256 hash stored' : 'Not paired'}
            </span>
          </div>
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            Tokens are never stored in workflow JSON. FlowLite persists only the SHA-256 digest in SQLite.
          </p>
          <button
            type="button"
            onClick={handleGenerateToken}
            className="px-3 py-1.5 rounded-[6px] bg-[#8B7CFF] hover:bg-[#7b6bff] text-xs font-medium text-white"
          >
            {status?.config.hasPairingToken ? 'Rotate Pairing Token' : 'Generate Pairing Token'}
          </button>
          {generatedToken && (
            <div className="rounded-[6px] bg-[#F7F8FA] dark:bg-[#101114] border border-[#F59E0B]/40 p-3 space-y-1">
              <div className="flex items-center gap-1.5 text-[11px] text-[#F59E0B] font-medium">
                <AlertTriangle className="w-3.5 h-3.5" />
                Copy now — shown once only
              </div>
              <code className="block text-xs font-mono break-all text-zinc-900 dark:text-zinc-100">
                {generatedToken}
              </code>
            </div>
          )}
          <pre className="rounded-[6px] bg-[#F7F8FA] dark:bg-[#101114] border border-[#E5E7EB] dark:border-[#292C34] p-2.5 text-[11px] font-mono text-zinc-600 dark:text-zinc-400 overflow-x-auto">
{`cd agents/windows-desktop-agent
copy agent.config.example.json agent.config.json
node agent.mjs`}
          </pre>
        </div>

        {/* Allowlists & Timeout */}
        <div className="rounded-[10px] border border-[#E5E7EB] dark:border-[#292C34] bg-white dark:bg-[#191B20] p-4 space-y-3">
          <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
            <Shield className="w-4 h-4 text-[#6C8CFF]" />
            Allowlists & Safety Timeouts
          </h2>
          <div>
            <label className="block text-[11px] font-medium text-zinc-500 mb-1">
              Approved Applications (comma-separated)
            </label>
            <input
              type="text"
              value={appsText}
              onChange={(e) => setAppsText(e.target.value)}
              className="w-full rounded-[6px] border border-[#E5E7EB] dark:border-[#292C34] bg-[#F7F8FA] dark:bg-[#101114] px-3 py-1.5 text-xs font-mono text-zinc-900 dark:text-zinc-100"
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-zinc-500 mb-1">
              Approved Folders (comma-separated)
            </label>
            <input
              type="text"
              value={foldersText}
              onChange={(e) => setFoldersText(e.target.value)}
              className="w-full rounded-[6px] border border-[#E5E7EB] dark:border-[#292C34] bg-[#F7F8FA] dark:bg-[#101114] px-3 py-1.5 text-xs font-mono text-zinc-900 dark:text-zinc-100"
            />
          </div>
          <div className="flex items-center justify-between gap-3">
            <div className="w-40">
              <label className="block text-[11px] font-medium text-zinc-500 mb-1">
                Action Timeout (ms)
              </label>
              <input
                type="number"
                min={1000}
                max={60000}
                step={1000}
                value={timeoutMs}
                onChange={(e) => setTimeoutMs(Number(e.target.value))}
                className="w-full rounded-[6px] border border-[#E5E7EB] dark:border-[#292C34] bg-[#F7F8FA] dark:bg-[#101114] px-3 py-1.5 text-xs font-mono text-zinc-900 dark:text-zinc-100"
              />
            </div>
            <button
              type="button"
              onClick={handleSaveLists}
              disabled={saving}
              className="mt-4 px-3.5 py-1.5 rounded-[6px] bg-[#8B7CFF] hover:bg-[#7b6bff] text-xs font-medium text-white"
            >
              Save Allowlists
            </button>
          </div>
        </div>
      </div>

      {/* Granular Permissions */}
      <div className="rounded-[10px] border border-[#E5E7EB] dark:border-[#292C34] bg-white dark:bg-[#191B20] p-4 space-y-3">
        <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
          Granular Permissions
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {PERMISSION_LABELS.map((perm) => (
            <div
              key={perm.key}
              className="flex items-center justify-between gap-3 rounded-[6px] border border-[#E5E7EB] dark:border-[#292C34] px-3 py-2.5"
            >
              <div>
                <div className="text-xs font-medium text-zinc-900 dark:text-zinc-100">{perm.label}</div>
                <div className="text-[11px] text-zinc-500">{perm.desc}</div>
              </div>
              <Switch
                checked={Boolean(status?.config.permissions[perm.key])}
                onChange={(next) =>
                  updateConfig({
                    permissions: { ...(status?.config.permissions ?? {}), [perm.key]: next },
                  })
                }
                disabled={saving}
                label={perm.label}
              />
            </div>
          ))}
        </div>
      </div>

      {/* Permission & Dispatch Verification Panel */}
      <div className="rounded-[10px] border border-[#E5E7EB] dark:border-[#292C34] bg-white dark:bg-[#191B20] p-4 space-y-3">
        <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
          Dispatch Approved Action (Recorded in Audit Log)
        </h2>
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label className="block text-[11px] text-zinc-500 mb-1">Action</label>
            <select
              value={testAction}
              onChange={(e) => setTestAction(e.target.value as DesktopActionType)}
              className="rounded-[6px] border border-[#E5E7EB] dark:border-[#292C34] bg-[#F7F8FA] dark:bg-[#101114] px-2.5 py-1.5 text-xs text-zinc-900 dark:text-zinc-100"
            >
              <option value="open_app">open_app</option>
              <option value="window_action">window_action</option>
              <option value="file_read">file_read</option>
              <option value="file_organize">file_organize</option>
              <option value="mouse_keyboard">mouse_keyboard</option>
              <option value="screenshot">screenshot</option>
            </select>
          </div>
          <div className="flex-1 min-w-[200px]">
            <label className="block text-[11px] text-zinc-500 mb-1">Target</label>
            <input
              type="text"
              value={testTarget}
              onChange={(e) => setTestTarget(e.target.value)}
              className="w-full rounded-[6px] border border-[#E5E7EB] dark:border-[#292C34] bg-[#F7F8FA] dark:bg-[#101114] px-3 py-1.5 text-xs font-mono text-zinc-900 dark:text-zinc-100"
            />
          </div>
          <label className="inline-flex items-center gap-1.5 text-xs text-zinc-600 dark:text-zinc-300 pb-1.5">
            <input
              type="checkbox"
              checked={testConfirmed}
              onChange={(e) => setTestConfirmed(e.target.checked)}
              className="accent-[#8B7CFF]"
            />
            Confirm sensitive action
          </label>
          <button
            type="button"
            onClick={handleTestAction}
            className="px-3.5 py-1.5 rounded-[6px] border border-[#8B7CFF] text-[#6D5DF6] dark:text-[#b4a9ff] hover:bg-[#8B7CFF]/10 text-xs font-medium"
          >
            Run Check / Dispatch
          </button>
        </div>
      </div>

      {/* Audit Log */}
      <div className="rounded-[10px] border border-[#E5E7EB] dark:border-[#292C34] bg-white dark:bg-[#191B20] overflow-hidden">
        <div className="px-4 py-3 border-b border-[#E5E7EB] dark:border-[#292C34] flex items-center justify-between">
          <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            Desktop Action Audit Log ({auditLogs.length})
          </h2>
          {auditLogs.length > 0 && (
            <button
              type="button"
              onClick={handleClearLogs}
              className="inline-flex items-center gap-1 text-xs text-zinc-500 hover:text-[#EF4444]"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Clear
            </button>
          )}
        </div>
        {auditLogs.length === 0 ? (
          <div className="p-6 text-xs text-zinc-500 text-center">No desktop agent actions logged yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-[#F7F8FA] dark:bg-[#141519] text-zinc-500 text-[11px] uppercase">
                <tr>
                  <th className="px-4 py-2 text-left">Time</th>
                  <th className="px-4 py-2 text-left">Action</th>
                  <th className="px-4 py-2 text-left">Target</th>
                  <th className="px-4 py-2 text-left">Status</th>
                  <th className="px-4 py-2 text-left">Message</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E7EB] dark:divide-[#292C34]">
                {auditLogs.map((log) => (
                  <tr key={log.id}>
                    <td className="px-4 py-2 font-mono text-[11px] text-zinc-400 whitespace-nowrap">
                      {new Date(log.timestamp).toLocaleTimeString()}
                    </td>
                    <td className="px-4 py-2 font-mono text-zinc-700 dark:text-zinc-300">{log.actionType}</td>
                    <td className="px-4 py-2 font-mono text-zinc-700 dark:text-zinc-300">{log.target}</td>
                    <td className="px-4 py-2">
                      <span
                        className={`font-mono text-[11px] px-1.5 py-0.5 rounded ${
                          log.status === 'completed'
                            ? 'bg-[#22C55E]/15 text-[#22C55E]'
                            : log.status === 'blocked' || log.status === 'requires_confirmation'
                            ? 'bg-[#F59E0B]/15 text-[#F59E0B]'
                            : 'bg-[#EF4444]/15 text-[#EF4444]'
                        }`}
                      >
                        {log.status}
                      </span>
                    </td>
                    <td className="px-4 py-2 text-zinc-600 dark:text-zinc-400">{log.message}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
