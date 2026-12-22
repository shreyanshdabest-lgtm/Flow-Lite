import { useEffect, useRef, useState } from 'react';
import {
  Archive,
  Database,
  Download,
  FolderOpen,
  Palette,
  Puzzle,
  Save,
  Settings,
  Shield,
  Upload,
  Zap,
} from 'lucide-react';
import type { AppSettings } from '../../shared/types';
import { api } from '../services/api';
import { useAppStore } from '../stores/useAppStore';
import { Switch } from '../components/Switch';
import { ConfirmDialog } from '../components/ConfirmDialog';

type SettingsSection =
  | 'general'
  | 'appearance'
  | 'workspace'
  | 'execution'
  | 'security'
  | 'plugins'
  | 'database'
  | 'backup';

const SECTIONS: { id: SettingsSection; label: string; icon: typeof Settings }[] = [
  { id: 'general', label: 'General', icon: Settings },
  { id: 'appearance', label: 'Appearance', icon: Palette },
  { id: 'workspace', label: 'Workspace', icon: FolderOpen },
  { id: 'execution', label: 'Execution', icon: Zap },
  { id: 'security', label: 'Security', icon: Shield },
  { id: 'plugins', label: 'Plugins', icon: Puzzle },
  { id: 'database', label: 'Database', icon: Database },
  { id: 'backup', label: 'Backup & restore', icon: Archive },
];

export function SettingsPage() {
  const {
    plugins,
    setTheme,
    refreshWorkflows,
    refreshDashboard,
    refreshSchedules,
    refreshPlugins,
    refreshNodes,
    pushToast,
  } = useAppStore();
  const [section, setSection] = useState<SettingsSection>('general');
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [dbInfo, setDbInfo] = useState<{
    engine: string;
    dbPath: string;
    workspaceDir: string;
    sizeBytes: number;
    workflowCount: number;
    executionCount: number;
    scheduleCount: number;
  } | null>(null);
  const [securityInfo, setSecurityInfo] = useState<{
    persistentSecretKeyConfigured: boolean;
    sandboxedWorkspaceDir: string;
  } | null>(null);
  const [commandsInput, setCommandsInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [pendingRestore, setPendingRestore] = useState<{ fileName: string; payload: unknown } | null>(null);
  const restoreInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    api.getSettings().then((res) => {
      setSettings(res.settings);
      setDbInfo(res.database);
      setSecurityInfo(res.security);
      setCommandsInput(res.settings.approvedShellCommands.join(', '));
    });
  }, []);

  const handleSave = async () => {
    if (!settings) return;
    setSaving(true);
    try {
      const approvedShellCommands = commandsInput
        .split(',')
        .map((c) => c.trim())
        .filter(Boolean);
      const saved = await api.saveSettings({ ...settings, approvedShellCommands });
      setSettings(saved);
      await setTheme(saved.theme, false);
      pushToast({ title: 'Settings saved', level: 'success' });
    } catch (err) {
      pushToast({
        title: 'Save failed',
        message: err instanceof Error ? err.message : 'Invalid setting',
        level: 'error',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleBackup = async () => {
    const snap = await api.exportBackup();
    const blob = new Blob([JSON.stringify(snap, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `flowlite-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    pushToast({ title: 'Backup downloaded', level: 'success' });
  };

  const handleRestoreFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const payload = JSON.parse(await file.text());
      setPendingRestore({ fileName: file.name, payload });
    } catch (err) {
      pushToast({
        title: 'Invalid backup file',
        message: err instanceof Error ? err.message : 'Could not parse JSON',
        level: 'error',
      });
    } finally {
      e.target.value = '';
    }
  };

  const confirmRestore = async () => {
    if (!pendingRestore) return;
    try {
      const res = await api.restoreBackup(pendingRestore.payload);
      await Promise.all([refreshWorkflows(), refreshDashboard(), refreshSchedules()]);
      pushToast({
        title: 'Backup restored',
        message: `Restored ${res.workflowsRestored} workflow(s) and ${res.schedulesRestored} schedule(s).`,
        level: 'success',
      });
    } catch (err) {
      pushToast({
        title: 'Restore failed',
        message: err instanceof Error ? err.message : 'Invalid backup payload',
        level: 'error',
      });
    } finally {
      setPendingRestore(null);
    }
  };

  const handleTogglePlugin = async (pluginId: string, enabled: boolean) => {
    try {
      await api.togglePlugin(pluginId, enabled);
      await Promise.all([refreshPlugins(), refreshNodes()]);
      pushToast({ title: `Plugin ${enabled ? 'enabled' : 'disabled'}`, level: 'info' });
    } catch (err) {
      pushToast({
        title: 'Update failed',
        message: err instanceof Error ? err.message : 'Unknown error',
        level: 'error',
      });
    }
  };

  if (!settings) {
    return <div className="text-xs text-gray-500 dark:text-[#9CA3AF] py-8">Loading settings...</div>;
  }

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-gray-900 dark:text-[#F3F4F6]">
            Settings
          </h2>
          <p className="mt-1 text-sm text-gray-500 dark:text-[#9CA3AF]">
            Configure your local workspace, execution limits, security boundaries, and backups.
          </p>
        </div>
        <button
          type="button"
          disabled={saving}
          onClick={handleSave}
          className="inline-flex items-center gap-1.5 rounded-[6px] bg-[#6D5DF6] dark:bg-[#8B7CFF] hover:bg-[#5B4CE6] dark:hover:bg-[#7B6BFF] px-3.5 py-2 text-xs font-medium text-white disabled:opacity-60 whitespace-nowrap transition-colors"
        >
          <Save className="w-3.5 h-3.5" aria-hidden="true" />
          {saving ? 'Saving...' : 'Save changes'}
        </button>
      </div>

      <div className="flex flex-col md:flex-row gap-6">
        {/* Secondary Left Navigation */}
        <nav
          aria-label="Settings sections"
          className="md:w-52 shrink-0 flex md:flex-col gap-0.5 overflow-x-auto pb-2 md:pb-0"
        >
          {SECTIONS.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSection(item.id)}
                className={`flex items-center gap-2.5 px-3 py-2 rounded-[6px] text-xs font-medium whitespace-nowrap text-left transition-colors ${
                  active
                    ? 'bg-[#8B7CFF]/12 text-[#6D5DF6] dark:text-[#F3F4F6]'
                    : 'text-gray-600 dark:text-[#9CA3AF] hover:bg-gray-100 dark:hover:bg-[#202229] hover:text-gray-900 dark:hover:text-[#F3F4F6]'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                {item.label}
              </button>
            );
          })}
        </nav>

        {/* Active Settings Panel */}
        <div className="flex-1 min-w-0">
          {section === 'general' && (
            <section className="rounded-[10px] border border-gray-200 dark:border-[#292C34] bg-white dark:bg-[#191B20] p-6 space-y-5">
              <div>
                <h3 className="text-sm font-semibold text-gray-900 dark:text-[#F3F4F6]">General</h3>
                <p className="mt-0.5 text-xs text-gray-500 dark:text-[#9CA3AF]">
                  Core workspace preferences used across scheduling and logging.
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="space-y-1.5">
                  <span className="text-xs font-medium text-gray-700 dark:text-[#F3F4F6]">Timezone</span>
                  <input
                    type="text"
                    value={settings.timezone}
                    onChange={(e) => setSettings({ ...settings, timezone: e.target.value })}
                    className="w-full rounded-[6px] border border-gray-200 dark:border-[#292C34] bg-gray-50 dark:bg-[#101114] px-3 py-2 text-xs font-mono text-gray-900 dark:text-[#F3F4F6]"
                  />
                  <p className="text-[11px] text-gray-400 dark:text-[#6B7280]">
                    IANA timezone identifier (e.g. UTC, America/New_York).
                  </p>
                </label>
                <label className="space-y-1.5">
                  <span className="text-xs font-medium text-gray-700 dark:text-[#F3F4F6]">Log level</span>
                  <select
                    value={settings.logLevel}
                    onChange={(e) =>
                      setSettings({ ...settings, logLevel: e.target.value as AppSettings['logLevel'] })
                    }
                    className="w-full rounded-[6px] border border-gray-200 dark:border-[#292C34] bg-gray-50 dark:bg-[#101114] px-3 py-2 text-xs text-gray-900 dark:text-[#F3F4F6]"
                  >
                    <option value="debug">Debug</option>
                    <option value="info">Info</option>
                    <option value="warn">Warning</option>
                    <option value="error">Error</option>
                  </select>
                  <p className="text-[11px] text-gray-400 dark:text-[#6B7280]">
                    Controls server execution log verbosity.
                  </p>
                </label>
              </div>
            </section>
          )}

          {section === 'appearance' && (
            <section className="rounded-[10px] border border-gray-200 dark:border-[#292C34] bg-white dark:bg-[#191B20] p-6 space-y-5">
              <div>
                <h3 className="text-sm font-semibold text-gray-900 dark:text-[#F3F4F6]">Appearance</h3>
                <p className="mt-0.5 text-xs text-gray-500 dark:text-[#9CA3AF]">
                  Choose the color theme applied across FlowLite.
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-w-md">
                {(
                  [
                    { id: 'dark', label: 'Dark', desc: 'Charcoal workspace (#101114)', swatch: 'bg-[#101114] border-[#292C34]' },
                    { id: 'light', label: 'Light', desc: 'Crisp studio surface (#F7F8FA)', swatch: 'bg-[#F7F8FA] border-gray-300' },
                  ] as const
                ).map((opt) => {
                  const selected = settings.theme === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setSettings({ ...settings, theme: opt.id });
                        setTheme(opt.id, false);
                      }}
                      className={`text-left rounded-[10px] border p-3.5 transition-colors ${
                        selected
                          ? 'border-[#8B7CFF] bg-[#8B7CFF]/10'
                          : 'border-gray-200 dark:border-[#292C34] hover:border-gray-300 dark:hover:border-[#3A3E4A]'
                      }`}
                    >
                      <div className={`h-8 w-full rounded-[6px] border mb-2.5 ${opt.swatch}`} />
                      <div className="text-xs font-semibold text-gray-900 dark:text-[#F3F4F6]">{opt.label}</div>
                      <div className="text-[11px] text-gray-500 dark:text-[#9CA3AF]">{opt.desc}</div>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {section === 'workspace' && (
            <section className="rounded-[10px] border border-gray-200 dark:border-[#292C34] bg-white dark:bg-[#191B20] p-6 space-y-5">
              <div>
                <h3 className="text-sm font-semibold text-gray-900 dark:text-[#F3F4F6]">Workspace</h3>
                <p className="mt-0.5 text-xs text-gray-500 dark:text-[#9CA3AF]">
                  Manage your local workspace identity and sandboxed filesystem root.
                </p>
              </div>
              <label className="block max-w-md space-y-1.5">
                <span className="text-xs font-medium text-gray-700 dark:text-[#F3F4F6]">Workspace name</span>
                <input
                  type="text"
                  value={settings.workspaceName}
                  onChange={(e) => setSettings({ ...settings, workspaceName: e.target.value })}
                  className="w-full rounded-[6px] border border-gray-200 dark:border-[#292C34] bg-gray-50 dark:bg-[#101114] px-3 py-2 text-xs text-gray-900 dark:text-[#F3F4F6]"
                />
              </label>
              {securityInfo && (
                <div className="rounded-[8px] bg-gray-50 dark:bg-[#101114] border border-gray-100 dark:border-[#292C34] p-3.5 text-xs space-y-1">
                  <div className="text-gray-500 dark:text-[#9CA3AF]">Sandboxed filesystem directory</div>
                  <div className="font-mono text-gray-800 dark:text-[#F3F4F6]">
                    {securityInfo.sandboxedWorkspaceDir}
                  </div>
                </div>
              )}
            </section>
          )}

          {section === 'execution' && (
            <section className="rounded-[10px] border border-gray-200 dark:border-[#292C34] bg-white dark:bg-[#191B20] p-6 space-y-5">
              <div>
                <h3 className="text-sm font-semibold text-gray-900 dark:text-[#F3F4F6]">Execution</h3>
                <p className="mt-0.5 text-xs text-gray-500 dark:text-[#9CA3AF]">
                  Configure runtime guardrails for workflow nodes and execution log retention.
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <label className="space-y-1.5">
                  <span className="text-xs font-medium text-gray-700 dark:text-[#F3F4F6]">Max timeout (ms)</span>
                  <input
                    type="number"
                    min={5000}
                    max={120000}
                    step={1000}
                    value={settings.maxExecutionTimeoutMs}
                    onChange={(e) =>
                      setSettings({ ...settings, maxExecutionTimeoutMs: Number(e.target.value) })
                    }
                    className="w-full rounded-[6px] border border-gray-200 dark:border-[#292C34] bg-gray-50 dark:bg-[#101114] px-3 py-2 text-xs font-mono tabular-nums text-gray-900 dark:text-[#F3F4F6]"
                  />
                </label>
                <label className="space-y-1.5">
                  <span className="text-xs font-medium text-gray-700 dark:text-[#F3F4F6]">Max retries</span>
                  <input
                    type="number"
                    min={0}
                    max={5}
                    value={settings.maxRetries}
                    onChange={(e) => setSettings({ ...settings, maxRetries: Number(e.target.value) })}
                    className="w-full rounded-[6px] border border-gray-200 dark:border-[#292C34] bg-gray-50 dark:bg-[#101114] px-3 py-2 text-xs font-mono tabular-nums text-gray-900 dark:text-[#F3F4F6]"
                  />
                </label>
                <label className="space-y-1.5">
                  <span className="text-xs font-medium text-gray-700 dark:text-[#F3F4F6]">Max log rows</span>
                  <input
                    type="number"
                    min={50}
                    max={5000}
                    step={50}
                    value={settings.maxLogEntries}
                    onChange={(e) => setSettings({ ...settings, maxLogEntries: Number(e.target.value) })}
                    className="w-full rounded-[6px] border border-gray-200 dark:border-[#292C34] bg-gray-50 dark:bg-[#101114] px-3 py-2 text-xs font-mono tabular-nums text-gray-900 dark:text-[#F3F4F6]"
                  />
                </label>
              </div>

              <div className="pt-4 border-t border-gray-200 dark:border-[#292C34] space-y-4">
                <div>
                  <h4 className="text-xs font-semibold text-gray-900 dark:text-[#F3F4F6]">
                    Intelligence & Self-Healing
                  </h4>
                  <p className="mt-0.5 text-[11px] text-gray-500 dark:text-[#9CA3AF]">
                    Choose the AI builder provider and retry behavior. Server API credentials are managed solely in environment secrets.
                  </p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <label className="space-y-1.5">
                    <span className="text-xs font-medium text-gray-700 dark:text-[#F3F4F6]">AI Provider</span>
                    <select
                      value={settings.aiProvider || 'gemini'}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          aiProvider: e.target.value as 'gemini' | 'deterministic',
                        })
                      }
                      className="w-full rounded-[6px] border border-gray-200 dark:border-[#292C34] bg-gray-50 dark:bg-[#101114] px-3 py-2 text-xs text-gray-900 dark:text-[#F3F4F6]"
                    >
                      <option value="gemini">Gemini (Server-side API)</option>
                      <option value="deterministic">Local Deterministic (No API calls)</option>
                    </select>
                  </label>
                  <label className="space-y-1.5">
                    <span className="text-xs font-medium text-gray-700 dark:text-[#F3F4F6]">AI Model</span>
                    <select
                      value={settings.aiModel || 'gemini-3.5-flash-lite'}
                      disabled={settings.aiProvider === 'deterministic'}
                      onChange={(e) => setSettings({ ...settings, aiModel: e.target.value })}
                      className="w-full rounded-[6px] border border-gray-200 dark:border-[#292C34] bg-gray-50 dark:bg-[#101114] px-3 py-2 text-xs font-mono text-gray-900 dark:text-[#F3F4F6] disabled:opacity-50"
                    >
                      <option value="gemini-3.5-flash-lite">gemini-3.5-flash-lite (fast / lightweight)</option>
                      <option value="gemini-helium">gemini-helium (complex reasoning)</option>
                    </select>
                  </label>
                </div>
                <div className="flex items-center justify-between gap-3 rounded-[6px] border border-gray-200 dark:border-[#292C34] px-3 py-2.5">
                  <div>
                    <div className="text-xs font-medium text-gray-900 dark:text-[#F3F4F6]">
                      Exponential backoff on retryable failures
                    </div>
                    <div className="text-[11px] text-gray-500 dark:text-[#9CA3AF]">
                      Applies exponential delay for transient network/rate-limit/timeout errors. Permanent failures are never retried.
                    </div>
                  </div>
                  <Switch
                    checked={settings.enableExponentialBackoff !== false}
                    onChange={(next) => setSettings({ ...settings, enableExponentialBackoff: next })}
                    label="Enable exponential backoff"
                  />
                </div>
              </div>
            </section>
          )}

          {section === 'security' && (
            <section className="rounded-[10px] border border-gray-200 dark:border-[#292C34] bg-white dark:bg-[#191B20] p-6 space-y-5">
              <div>
                <h3 className="text-sm font-semibold text-gray-900 dark:text-[#F3F4F6]">Security</h3>
                <p className="mt-0.5 text-xs text-gray-500 dark:text-[#9CA3AF]">
                  Sandbox boundaries, command allowlists, and webhook protections.
                </p>
              </div>

              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-gray-700 dark:text-[#F3F4F6]">
                  Approved command allowlist (comma-separated)
                </span>
                <input
                  type="text"
                  value={commandsInput}
                  onChange={(e) => setCommandsInput(e.target.value)}
                  className="w-full rounded-[6px] border border-gray-200 dark:border-[#292C34] bg-gray-50 dark:bg-[#101114] px-3 py-2 text-xs font-mono text-gray-900 dark:text-[#F3F4F6]"
                />
              </label>

              <label className="block max-w-xs space-y-1.5">
                <span className="text-xs font-medium text-gray-700 dark:text-[#F3F4F6]">
                  Webhook rate limit (requests / min)
                </span>
                <input
                  type="number"
                  min={5}
                  max={600}
                  value={settings.webhookRateLimitPerMin}
                  onChange={(e) =>
                    setSettings({ ...settings, webhookRateLimitPerMin: Number(e.target.value) })
                  }
                  className="w-full rounded-[6px] border border-gray-200 dark:border-[#292C34] bg-gray-50 dark:bg-[#101114] px-3 py-2 text-xs font-mono tabular-nums text-gray-900 dark:text-[#F3F4F6]"
                />
              </label>

              <div className="space-y-4 pt-2 border-t border-gray-100 dark:border-[#292C34]">
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <div className="text-xs font-medium text-gray-700 dark:text-[#F3F4F6]">
                      Require confirmation for Delete File nodes
                    </div>
                    <div className="text-[11px] text-gray-500 dark:text-[#6B7280]">
                      Prevents destructive file removals without explicit approval.
                    </div>
                  </div>
                  <Switch
                    checked={settings.requireDestructiveConfirm}
                    onChange={(v) => setSettings({ ...settings, requireDestructiveConfirm: v })}
                    label="Require confirmation for Delete File nodes"
                  />
                </div>
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <div className="text-xs font-medium text-gray-700 dark:text-[#F3F4F6]">
                      Allow private network HTTP requests
                    </div>
                    <div className="text-[11px] text-gray-500 dark:text-[#6B7280]">
                      Permits HTTP Request nodes to call loopback or LAN addresses.
                    </div>
                  </div>
                  <Switch
                    checked={settings.allowPrivateNetworkHttp}
                    onChange={(v) => setSettings({ ...settings, allowPrivateNetworkHttp: v })}
                    label="Allow private network HTTP requests"
                  />
                </div>
              </div>

              {securityInfo && (
                <div className="rounded-[8px] bg-gray-50 dark:bg-[#101114] border border-gray-100 dark:border-[#292C34] p-3.5 text-xs space-y-1">
                  <div className="text-gray-500 dark:text-[#9CA3AF]">Credential encryption key</div>
                  <div className="font-medium text-gray-800 dark:text-[#F3F4F6]">
                    {securityInfo.persistentSecretKeyConfigured
                      ? 'Configured via FLOWLITE_SECRET_KEY'
                      : 'Ephemeral session key (set FLOWLITE_SECRET_KEY for restart persistence)'}
                  </div>
                </div>
              )}
            </section>
          )}

          {section === 'plugins' && (
            <section className="rounded-[10px] border border-gray-200 dark:border-[#292C34] bg-white dark:bg-[#191B20] p-6 space-y-4">
              <div>
                <h3 className="text-sm font-semibold text-gray-900 dark:text-[#F3F4F6]">Installed plugins</h3>
                <p className="mt-0.5 text-xs text-gray-500 dark:text-[#9CA3AF]">
                  Enable or disable manifest-validated plugins loaded in this workspace.
                </p>
              </div>
              {plugins.filter((p) => p.installed).length === 0 ? (
                <p className="text-xs text-gray-500 dark:text-[#9CA3AF] py-4">
                  No plugins are currently installed. Visit the Plugin Marketplace to install one.
                </p>
              ) : (
                <div className="divide-y divide-gray-100 dark:divide-[#292C34]">
                  {plugins
                    .filter((p) => p.installed)
                    .map((p) => (
                      <div key={p.id} className="flex items-center justify-between gap-4 py-3">
                        <div>
                          <div className="text-xs font-medium text-gray-900 dark:text-[#F3F4F6]">
                            {p.manifest.name}{' '}
                            <span className="font-mono text-[10px] text-gray-400">v{p.manifest.version}</span>
                          </div>
                          <div className="text-[11px] text-gray-500 dark:text-[#6B7280]">
                            {p.manifest.description}
                          </div>
                        </div>
                        <Switch
                          checked={p.enabled}
                          onChange={(val) => handleTogglePlugin(p.id, val)}
                          label={`Toggle ${p.manifest.name}`}
                        />
                      </div>
                    ))}
                </div>
              )}
            </section>
          )}

          {section === 'database' && (
            <section className="rounded-[10px] border border-gray-200 dark:border-[#292C34] bg-white dark:bg-[#191B20] p-6 space-y-5">
              <div>
                <h3 className="text-sm font-semibold text-gray-900 dark:text-[#F3F4F6]">Database</h3>
                <p className="mt-0.5 text-xs text-gray-500 dark:text-[#9CA3AF]">
                  Local SQLite storage details for workflows, schedules, and execution history.
                </p>
              </div>
              {dbInfo && (
                <>
                  <div className="rounded-[8px] bg-gray-50 dark:bg-[#101114] border border-gray-100 dark:border-[#292C34] p-4 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <div>
                      <div className="text-gray-500 dark:text-[#6B7280]">Engine</div>
                      <div className="mt-0.5 font-mono text-gray-800 dark:text-[#F3F4F6]">{dbInfo.engine}</div>
                    </div>
                    <div>
                      <div className="text-gray-500 dark:text-[#6B7280]">Size on disk</div>
                      <div className="mt-0.5 font-mono tabular-nums text-gray-800 dark:text-[#F3F4F6]">
                        {(dbInfo.sizeBytes / 1024).toFixed(1)} KB
                      </div>
                    </div>
                    <div className="sm:col-span-2">
                      <div className="text-gray-500 dark:text-[#6B7280]">File path</div>
                      <div className="mt-0.5 font-mono text-gray-800 dark:text-[#F3F4F6]">{dbInfo.dbPath}</div>
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-4 pt-2 border-t border-gray-100 dark:border-[#292C34]">
                    <div>
                      <div className="text-[11px] text-gray-500 dark:text-[#6B7280]">Workflows</div>
                      <div className="mt-0.5 text-lg font-semibold font-mono tabular-nums text-gray-900 dark:text-[#F3F4F6]">
                        {dbInfo.workflowCount}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-gray-500 dark:text-[#6B7280]">Executions</div>
                      <div className="mt-0.5 text-lg font-semibold font-mono tabular-nums text-gray-900 dark:text-[#F3F4F6]">
                        {dbInfo.executionCount}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-gray-500 dark:text-[#6B7280]">Schedules</div>
                      <div className="mt-0.5 text-lg font-semibold font-mono tabular-nums text-gray-900 dark:text-[#F3F4F6]">
                        {dbInfo.scheduleCount}
                      </div>
                    </div>
                  </div>
                </>
              )}
            </section>
          )}

          {section === 'backup' && (
            <section className="rounded-[10px] border border-gray-200 dark:border-[#292C34] bg-white dark:bg-[#191B20] p-6 space-y-5">
              <div>
                <h3 className="text-sm font-semibold text-gray-900 dark:text-[#F3F4F6]">Backup & restore</h3>
                <p className="mt-0.5 text-xs text-gray-500 dark:text-[#9CA3AF]">
                  Export workflows, schedules, and settings to a JSON snapshot or restore a previous export.
                </p>
              </div>
              <input
                ref={restoreInputRef}
                type="file"
                accept=".json,application/json"
                onChange={handleRestoreFile}
                className="hidden"
              />
              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={handleBackup}
                  className="inline-flex items-center gap-2 rounded-[6px] bg-[#6D5DF6] dark:bg-[#8B7CFF] hover:bg-[#5B4CE6] dark:hover:bg-[#7B6BFF] px-4 py-2 text-xs font-medium text-white transition-colors"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  Export JSON backup
                </button>
                <button
                  type="button"
                  onClick={() => restoreInputRef.current?.click()}
                  className="inline-flex items-center gap-2 rounded-[6px] border border-gray-200 dark:border-[#292C34] bg-gray-50 dark:bg-[#202229] px-4 py-2 text-xs font-medium text-gray-700 dark:text-[#F3F4F6] hover:bg-gray-100 dark:hover:bg-[#292C34] transition-colors"
                >
                  <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                  Restore from backup
                </button>
              </div>
            </section>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={Boolean(pendingRestore)}
        title="Restore workspace backup?"
        description={`Import workflows and schedules from "${pendingRestore?.fileName}"? Existing matching IDs may be updated.`}
        confirmLabel="Restore backup"
        onConfirm={confirmRestore}
        onCancel={() => setPendingRestore(null)}
      />
    </div>
  );
}
