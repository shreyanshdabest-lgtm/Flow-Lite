import { useEffect, useMemo, useState } from 'react';
import { Puzzle, Search, ShieldAlert, X } from 'lucide-react';
import type { InstalledPlugin } from '../../shared/types';
import { api } from '../services/api';
import { useAppStore } from '../stores/useAppStore';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { Switch } from '../components/Switch';

type PluginTab = 'all' | 'installed' | 'available';

export function PluginsPage() {
  const { plugins, searchQuery, refreshPlugins, refreshNodes, pushToast } = useAppStore();
  const [tab, setTab] = useState<PluginTab>('all');
  const [localQuery, setLocalQuery] = useState('');
  const [consentPlugin, setConsentPlugin] = useState<InstalledPlugin | null>(null);
  const [consentChecked, setConsentChecked] = useState(false);
  const [uninstallTarget, setUninstallTarget] = useState<InstalledPlugin | null>(null);

  useEffect(() => {
    if (!consentPlugin) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setConsentPlugin(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [consentPlugin]);

  const counts = useMemo(
    () => ({
      all: plugins.length,
      installed: plugins.filter((p) => p.installed).length,
      available: plugins.filter((p) => !p.installed).length,
    }),
    [plugins]
  );

  const filtered = useMemo(() => {
    const q = (localQuery || searchQuery).trim().toLowerCase();
    return plugins.filter((p) => {
      if (tab === 'installed' && !p.installed) return false;
      if (tab === 'available' && p.installed) return false;
      if (q) {
        const hay = `${p.manifest.name} ${p.manifest.description} ${p.manifest.author}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [plugins, tab, localQuery, searchQuery]);

  const handleInstall = async () => {
    if (!consentPlugin || !consentChecked) return;
    try {
      await api.installPlugin(consentPlugin.id, true);
      await Promise.all([refreshPlugins(), refreshNodes()]);
      pushToast({
        title: `${consentPlugin.manifest.name} installed`,
        message: 'Plugin node types are now available in the Workflow Builder.',
        level: 'success',
      });
      setConsentPlugin(null);
      setConsentChecked(false);
    } catch (err) {
      pushToast({
        title: 'Install failed',
        message: err instanceof Error ? err.message : 'Unknown error',
        level: 'error',
      });
    }
  };

  const handleToggle = async (plugin: InstalledPlugin) => {
    try {
      await api.togglePlugin(plugin.id, !plugin.enabled);
      await Promise.all([refreshPlugins(), refreshNodes()]);
      pushToast({
        title: `${plugin.manifest.name} ${plugin.enabled ? 'disabled' : 'enabled'}`,
        level: 'info',
      });
    } catch (err) {
      pushToast({
        title: 'Update failed',
        message: err instanceof Error ? err.message : 'Unknown error',
        level: 'error',
      });
    }
  };

  const handleUninstall = async () => {
    if (!uninstallTarget) return;
    await api.uninstallPlugin(uninstallTarget.id);
    await Promise.all([refreshPlugins(), refreshNodes()]);
    pushToast({ title: `${uninstallTarget.manifest.name} uninstalled`, level: 'info' });
    setUninstallTarget(null);
  };

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-gray-900 dark:text-[#F3F4F6]">
            Plugin Marketplace
          </h2>
          <p className="mt-1 text-sm text-gray-500 dark:text-[#9CA3AF]">
            Extend FlowLite with manifest-validated plugins. No plugin runs without explicit permission consent.
          </p>
        </div>

        <div className="relative">
          <Search
            className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400 dark:text-[#6B7280] pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            value={localQuery}
            onChange={(e) => setLocalQuery(e.target.value)}
            placeholder="Search plugins..."
            aria-label="Search plugins"
            className="w-56 rounded-[6px] border border-gray-200 dark:border-[#292C34] bg-white dark:bg-[#191B20] pl-8 pr-3 py-1.5 text-xs text-gray-900 dark:text-[#F3F4F6] placeholder:text-gray-400 dark:placeholder:text-[#6B7280] focus:outline-none focus:ring-2 focus:ring-[#8B7CFF]/40"
          />
        </div>
      </div>

      {/* Category tabs */}
      <div
        role="tablist"
        aria-label="Filter plugins"
        className="flex items-center gap-1 border-b border-gray-200 dark:border-[#292C34] pb-px"
      >
        {(
          [
            { id: 'all', label: 'All plugins' },
            { id: 'installed', label: 'Installed' },
            { id: 'available', label: 'Available' },
          ] as { id: PluginTab; label: string }[]
        ).map((item) => {
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setTab(item.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 whitespace-nowrap transition-colors ${
                active
                  ? 'border-[#8B7CFF] text-gray-900 dark:text-[#F3F4F6]'
                  : 'border-transparent text-gray-500 dark:text-[#9CA3AF] hover:text-gray-900 dark:hover:text-[#F3F4F6]'
              }`}
            >
              {item.label}
              <span className="font-mono text-[10px] text-gray-400 dark:text-[#6B7280]">
                {counts[item.id]}
              </span>
            </button>
          );
        })}
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-[10px] border border-gray-200 dark:border-[#292C34] bg-white dark:bg-[#191B20] p-12 text-center">
          <Puzzle className="w-8 h-8 mx-auto text-gray-400 dark:text-[#6B7280]" aria-hidden="true" />
          <h3 className="mt-3 text-sm font-semibold text-gray-900 dark:text-[#F3F4F6]">No plugins found</h3>
          <p className="mt-1 text-xs text-gray-500 dark:text-[#9CA3AF]">
            Add a manifest-validated plugin folder inside <span className="font-mono">plugins/</span> or switch tabs.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filtered.map((plugin) => (
            <article
              key={plugin.id}
              className="rounded-[10px] border border-gray-200 dark:border-[#292C34] bg-white dark:bg-[#191B20] p-5 flex flex-col"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] bg-[#6C8CFF]/12 text-[#6C8CFF]">
                    <Puzzle className="w-4 h-4" aria-hidden="true" />
                  </div>
                  <div>
                    <h3 className="text-sm font-semibold text-gray-900 dark:text-[#F3F4F6]">
                      {plugin.manifest.name}
                    </h3>
                    <div className="text-[11px] text-gray-500 dark:text-[#6B7280]">
                      v{plugin.manifest.version} · {plugin.manifest.author}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {plugin.installed ? (
                    <Switch
                      checked={plugin.enabled}
                      onChange={() => handleToggle(plugin)}
                      label={`Toggle ${plugin.manifest.name}`}
                    />
                  ) : (
                    <span className="text-[11px] text-gray-500 dark:text-[#6B7280]">Not installed</span>
                  )}
                </div>
              </div>

              <p className="mt-3 text-xs leading-relaxed text-gray-500 dark:text-[#9CA3AF] flex-1">
                {plugin.manifest.description}
              </p>

              <div className="mt-3 space-y-1 text-[11px] text-gray-500 dark:text-[#6B7280]">
                <div>
                  Permissions:{' '}
                  <span className="font-mono text-gray-700 dark:text-[#9CA3AF]">
                    {plugin.manifest.permissions.join(', ')}
                  </span>
                </div>
                <div>
                  Nodes added:{' '}
                  <span className="text-gray-700 dark:text-[#9CA3AF]">
                    {plugin.manifest.nodeTypes.map((n) => n.name).join(', ')}
                  </span>
                </div>
              </div>

              <div className="mt-4 pt-3 border-t border-gray-100 dark:border-[#292C34] flex items-center justify-between gap-2">
                <span className="text-[11px] text-gray-400 dark:text-[#6B7280]">
                  {plugin.installed ? (plugin.enabled ? 'Active in builder' : 'Disabled') : 'Consent required'}
                </span>
                {!plugin.installed ? (
                  <button
                    type="button"
                    onClick={() => {
                      setConsentPlugin(plugin);
                      setConsentChecked(false);
                    }}
                    className="rounded-[6px] bg-[#6D5DF6] dark:bg-[#8B7CFF] hover:bg-[#5B4CE6] dark:hover:bg-[#7B6BFF] px-3 py-1.5 text-xs font-medium text-white transition-colors"
                  >
                    Review & install
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setUninstallTarget(plugin)}
                    className="rounded-[6px] border border-[#EF4444]/30 px-3 py-1.5 text-xs font-medium text-[#EF4444] hover:bg-[#EF4444]/10 transition-colors"
                  >
                    Uninstall
                  </button>
                )}
              </div>
            </article>
          ))}
        </div>
      )}

      {/* Developer authoring guide */}
      <section className="rounded-[10px] border border-gray-200 dark:border-[#292C34] bg-white dark:bg-[#191B20] p-5 space-y-3">
        <h3 className="text-sm font-semibold text-gray-900 dark:text-[#F3F4F6]">Developing a FlowLite plugin</h3>
        <p className="text-xs text-gray-500 dark:text-[#9CA3AF]">
          Place a folder containing <code className="font-mono text-gray-800 dark:text-[#F3F4F6]">manifest.json</code>{' '}
          inside <code className="font-mono text-gray-800 dark:text-[#F3F4F6]">plugins/</code>. FlowLite validates
          metadata, permissions, and node schemas before listing the plugin here.
        </p>
        <pre className="rounded-[8px] border border-gray-100 dark:border-[#292C34] bg-gray-50 dark:bg-[#101114] p-3.5 text-[11px] font-mono overflow-x-auto text-gray-800 dark:text-[#F3F4F6]">
{`{
  "id": "my-custom-plugin",
  "name": "My Custom Plugin",
  "version": "1.0.0",
  "author": "Your Name",
  "description": "Adds custom nodes to FlowLite.",
  "entryPoint": "manifest-declarative",
  "permissions": ["read:node_input", "write:node_output"],
  "nodeTypes": [ ... ]
}`}
        </pre>
      </section>

      {/* Permission Consent Dialog */}
      {consentPlugin && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => setConsentPlugin(null)}
        >
          <div
            className="fl-enter w-full max-w-md rounded-[14px] border border-gray-200 dark:border-[#292C34] bg-white dark:bg-[#191B20] p-6 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2 text-[#F59E0B]">
                <ShieldAlert className="w-5 h-5 shrink-0" aria-hidden="true" />
                <h2 className="text-sm font-semibold text-gray-900 dark:text-[#F3F4F6]">
                  Install {consentPlugin.manifest.name}?
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setConsentPlugin(null)}
                aria-label="Close dialog"
                className="rounded-[6px] p-1 text-gray-400 hover:text-gray-900 dark:hover:text-[#F3F4F6]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-gray-500 dark:text-[#9CA3AF]">
              This plugin requests the following sandboxed permissions:
            </p>
            <ul className="space-y-1 text-xs font-mono bg-gray-50 dark:bg-[#101114] border border-gray-100 dark:border-[#292C34] rounded-[8px] p-3 text-gray-800 dark:text-[#F3F4F6]">
              {consentPlugin.manifest.permissions.map((perm) => (
                <li key={perm}>{perm}</li>
              ))}
            </ul>
            <label className="flex items-start gap-2.5 text-xs text-gray-700 dark:text-[#9CA3AF] cursor-pointer">
              <input
                type="checkbox"
                checked={consentChecked}
                onChange={(e) => setConsentChecked(e.target.checked)}
                className="mt-0.5 rounded accent-[#8B7CFF]"
              />
              <span>I have reviewed the manifest and grant these permissions to this plugin.</span>
            </label>
            <div className="flex justify-end gap-2 pt-2 border-t border-gray-100 dark:border-[#292C34]">
              <button
                type="button"
                onClick={() => setConsentPlugin(null)}
                className="px-3.5 py-1.5 text-xs font-medium rounded-[6px] border border-gray-200 dark:border-[#292C34] text-gray-700 dark:text-[#F3F4F6]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!consentChecked}
                onClick={handleInstall}
                className="px-3.5 py-1.5 text-xs font-medium rounded-[6px] text-white bg-[#6D5DF6] dark:bg-[#8B7CFF] hover:bg-[#5B4CE6] dark:hover:bg-[#7B6BFF] disabled:opacity-50"
              >
                Install & enable
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(uninstallTarget)}
        title={`Uninstall ${uninstallTarget?.manifest.name}?`}
        description="Its custom nodes will be removed from the builder palette until you reinstall the plugin."
        confirmLabel="Uninstall"
        danger
        onConfirm={handleUninstall}
        onCancel={() => setUninstallTarget(null)}
      />
    </div>
  );
}
