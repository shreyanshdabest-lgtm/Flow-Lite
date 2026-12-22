import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  FolderOpen,
  KeyRound,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import type {
  ApiKeyAuthScheme,
  ApiKeyProvider,
  IntegrationConfig,
  IntegrationDefinition,
  UserApiKey,
} from '../../shared/types';
import { api } from '../services/api';
import { useAppStore } from '../stores/useAppStore';
import { DynamicIcon } from '../components/Icon';
import { Switch } from '../components/Switch';

type TabId = 'connectors' | 'vault' | 'workspace';

const CATEGORY_ORDER = [
  'Core',
  'Google Workspace',
  'Messaging',
  'Productivity',
  'CRM & Commerce',
  'Developer',
  'AI & Agents',
  'Local Automation',
];

const PROVIDER_PRESETS: Record<
  ApiKeyProvider,
  {
    label: string;
    suggestedName: string;
    baseUrl: string;
    defaultModel: string;
    authHeader: string;
    authScheme: ApiKeyAuthScheme;
  }
> = {
  openai: {
    label: 'OpenAI',
    suggestedName: 'OPENAI_API_KEY',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    authHeader: 'Authorization',
    authScheme: 'bearer',
  },
  anthropic: {
    label: 'Anthropic (Claude)',
    suggestedName: 'ANTHROPIC_API_KEY',
    baseUrl: 'https://api.anthropic.com/v1',
    defaultModel: 'claude-3-5-haiku-latest',
    authHeader: 'x-api-key',
    authScheme: 'x_api_key',
  },
  groq: {
    label: 'Groq',
    suggestedName: 'GROQ_API_KEY',
    baseUrl: 'https://api.groq.com/openai/v1',
    defaultModel: 'llama-3.1-8b-instant',
    authHeader: 'Authorization',
    authScheme: 'bearer',
  },
  openrouter: {
    label: 'OpenRouter',
    suggestedName: 'OPENROUTER_API_KEY',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'openai/gpt-4o-mini',
    authHeader: 'Authorization',
    authScheme: 'bearer',
  },
  mistral: {
    label: 'Mistral AI',
    suggestedName: 'MISTRAL_API_KEY',
    baseUrl: 'https://api.mistral.ai/v1',
    defaultModel: 'mistral-small-latest',
    authHeader: 'Authorization',
    authScheme: 'bearer',
  },
  google: {
    label: 'Google (OpenAI Compat)',
    suggestedName: 'GOOGLE_EXTERNAL_KEY',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    defaultModel: 'gemini-2.0-flash',
    authHeader: 'Authorization',
    authScheme: 'bearer',
  },
  custom: {
    label: 'Custom REST API',
    suggestedName: 'CUSTOM_API_KEY',
    baseUrl: '',
    defaultModel: '',
    authHeader: 'Authorization',
    authScheme: 'bearer',
  },
};

export function IntegrationsPage() {
  const { pushToast, refreshIntegrations, refreshApiKeys } = useAppStore();
  const [activeTab, setActiveTab] = useState<TabId>('connectors');

  // App Connectors state
  const [definitions, setDefinitions] = useState<IntegrationDefinition[]>([]);
  const [configs, setConfigs] = useState<Record<string, IntegrationConfig>>({});
  const [persistentKey, setPersistentKey] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  const [activeId, setActiveId] = useState<string | null>(null);
  const [draftSettings, setDraftSettings] = useState<Record<string, string>>({});
  const [draftSecrets, setDraftSecrets] = useState<Record<string, string>>({});
  const [draftEnabled, setDraftEnabled] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState<string | null>(null);

  // API Keys Vault state
  const [apiKeys, setApiKeys] = useState<UserApiKey[]>([]);
  const [keyModalOpen, setKeyModalOpen] = useState(false);
  const [editingKeyName, setEditingKeyName] = useState<string | null>(null);
  const [keyForm, setKeyForm] = useState<{
    name: string;
    label: string;
    provider: ApiKeyProvider;
    apiKey: string;
    baseUrl: string;
    defaultModel: string;
    authHeader: string;
    authScheme: ApiKeyAuthScheme;
    description: string;
  }>({
    name: 'OPENAI_API_KEY',
    label: 'OpenAI',
    provider: 'openai',
    apiKey: '',
    baseUrl: PROVIDER_PRESETS.openai.baseUrl,
    defaultModel: PROVIDER_PRESETS.openai.defaultModel,
    authHeader: PROVIDER_PRESETS.openai.authHeader,
    authScheme: PROVIDER_PRESETS.openai.authScheme,
    description: '',
  });
  const [savingKey, setSavingKey] = useState(false);
  const [testingKeyName, setTestingKeyName] = useState<string | null>(null);
  const [keyTestResults, setKeyTestResults] = useState<Record<string, { ok: boolean; message: string }>>({});
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [copiedKeyName, setCopiedKeyName] = useState<string | null>(null);

  // Workspace Files state
  const [workspaceFiles, setWorkspaceFiles] = useState<{
    workspaceDir: string;
    files: { path: string; sizeBytes: number; modifiedAt: string }[];
  } | null>(null);

  const load = async () => {
    const [res, keys, wf] = await Promise.all([
      api.getIntegrations(),
      api.listApiKeys().catch(() => [] as UserApiKey[]),
      api.getWorkspaceFiles(),
    ]);
    setDefinitions(res.definitions);
    const map: Record<string, IntegrationConfig> = {};
    for (const c of res.configs) map[c.integrationId] = c;
    setConfigs(map);
    setPersistentKey(res.persistentSecretKeyConfigured);
    setApiKeys(keys);
    setWorkspaceFiles(wf);
  };

  useEffect(() => {
    load().catch(() => {});
  }, []);

  useEffect(() => {
    if (!activeId && !keyModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setActiveId(null);
        setKeyModalOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeId, keyModalOpen]);

  const categories = useMemo(() => {
    const present = new Set(definitions.map((d) => d.category));
    const ordered = CATEGORY_ORDER.filter((c) => present.has(c));
    for (const c of present) {
      if (!ordered.includes(c)) ordered.push(c);
    }
    return ['All', ...ordered];
  }, [definitions]);

  const filteredDefinitions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return definitions.filter((def) => {
      if (selectedCategory !== 'All' && def.category !== selectedCategory) return false;
      if (!q) return true;
      return (
        def.name.toLowerCase().includes(q) ||
        def.description.toLowerCase().includes(q) ||
        def.category.toLowerCase().includes(q) ||
        def.availableNodes.some((n) => n.toLowerCase().includes(q))
      );
    });
  }, [definitions, searchQuery, selectedCategory]);

  const connectedCount = useMemo(() => {
    return definitions.filter((def) => {
      const cfg = configs[def.id];
      return (
        cfg?.lastTestStatus === 'ok' ||
        (cfg?.enabled && Object.values(cfg.hasSecrets || {}).some(Boolean))
      );
    }).length;
  }, [definitions, configs]);

  const openConfig = (def: IntegrationDefinition) => {
    if (def.id === 'byo_ai_agent') {
      setActiveTab('vault');
      return;
    }
    const cfg = configs[def.id];
    setActiveId(def.id);
    setDraftEnabled(cfg?.enabled ?? !def.requiresCredentials);
    const s: Record<string, string> = {};
    const sec: Record<string, string> = {};
    for (const f of def.fields) {
      if (f.secret) {
        sec[f.key] = '';
      } else {
        s[f.key] = cfg?.settings?.[f.key] ?? f.defaultValue ?? '';
      }
    }
    setDraftSettings(s);
    setDraftSecrets(sec);
  };

  const activeDef = definitions.find((d) => d.id === activeId) ?? null;

  const handleSave = async () => {
    if (!activeDef) return;
    setSaving(true);
    try {
      const secretsToSend: Record<string, string> = {};
      for (const [k, v] of Object.entries(draftSecrets)) {
        if (v.trim() !== '') secretsToSend[k] = v.trim();
      }
      const saved = await api.saveIntegration(activeDef.id, {
        enabled: draftEnabled,
        settings: draftSettings,
        secrets: secretsToSend,
      });
      setConfigs((prev) => ({ ...prev, [activeDef.id]: saved }));
      void refreshIntegrations();
      pushToast({ title: `${activeDef.name} saved`, level: 'success' });
    } catch (err) {
      pushToast({
        title: 'Save failed',
        message: err instanceof Error ? err.message : 'Unknown error',
        level: 'error',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async (id: string) => {
    setTesting(id);
    try {
      const res = await api.testIntegration(id);
      setConfigs((prev) => ({ ...prev, [id]: res.config }));
      pushToast({
        title: res.status === 'ok' ? 'Connection verified' : 'Connection test failed',
        message: res.message,
        level: res.status === 'ok' ? 'success' : 'error',
      });
    } catch (err) {
      pushToast({
        title: 'Connection test failed',
        message: err instanceof Error ? err.message : 'Unknown error',
        level: 'error',
      });
    } finally {
      setTesting(null);
    }
  };

  const openNewKeyModal = (provider: ApiKeyProvider = 'openai') => {
    const preset = PROVIDER_PRESETS[provider];
    setEditingKeyName(null);
    setKeyForm({
      name: preset.suggestedName,
      label: preset.label,
      provider,
      apiKey: '',
      baseUrl: preset.baseUrl,
      defaultModel: preset.defaultModel,
      authHeader: preset.authHeader,
      authScheme: preset.authScheme,
      description: '',
    });
    setKeyModalOpen(true);
  };

  const openEditKeyModal = (k: UserApiKey) => {
    setEditingKeyName(k.name);
    setKeyForm({
      name: k.name,
      label: k.label,
      provider: k.provider,
      apiKey: '',
      baseUrl: k.baseUrl,
      defaultModel: k.defaultModel,
      authHeader: k.authHeader,
      authScheme: k.authScheme,
      description: k.description,
    });
    setKeyModalOpen(true);
  };

  const handleProviderChange = (provider: ApiKeyProvider) => {
    const preset = PROVIDER_PRESETS[provider];
    setKeyForm((prev) => ({
      ...prev,
      provider,
      name: editingKeyName ? prev.name : preset.suggestedName,
      label: editingKeyName ? prev.label : preset.label,
      baseUrl: preset.baseUrl,
      defaultModel: preset.defaultModel,
      authHeader: preset.authHeader,
      authScheme: preset.authScheme,
    }));
  };

  const handleSaveKey = async () => {
    if (!keyForm.name.trim()) {
      pushToast({ title: 'Key name required', message: 'Enter a name like OPENAI_API_KEY.', level: 'error' });
      return;
    }
    if (!editingKeyName && !keyForm.apiKey.trim()) {
      pushToast({ title: 'API key required', message: 'Paste your secret API key value.', level: 'error' });
      return;
    }
    setSavingKey(true);
    try {
      const saved = await api.saveApiKey({
        name: keyForm.name,
        label: keyForm.label || keyForm.name,
        provider: keyForm.provider,
        apiKey: keyForm.apiKey.trim() || undefined,
        baseUrl: keyForm.baseUrl,
        defaultModel: keyForm.defaultModel,
        authHeader: keyForm.authHeader,
        authScheme: keyForm.authScheme,
        description: keyForm.description,
      });
      setApiKeys((prev) => {
        const next = prev.filter((item) => item.name !== saved.name);
        return [...next, saved].sort((a, b) => a.name.localeCompare(b.name));
      });
      void refreshApiKeys();
      setKeyModalOpen(false);
      pushToast({
        title: editingKeyName ? 'API key updated' : 'API key saved',
        message: `${saved.name} is encrypted in the vault (${saved.keyPreview}).`,
        level: 'success',
      });
    } catch (err) {
      pushToast({
        title: 'Could not save API key',
        message: err instanceof Error ? err.message : 'Unknown error',
        level: 'error',
      });
    } finally {
      setSavingKey(false);
    }
  };

  const handleTestKey = async (name: string) => {
    setTestingKeyName(name);
    try {
      const res = await api.testApiKey(name);
      setKeyTestResults((prev) => ({ ...prev, [name]: res }));
      pushToast({
        title: res.ok ? 'Key verified' : 'Key test failed',
        message: res.message,
        level: res.ok ? 'success' : 'error',
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Test request failed';
      setKeyTestResults((prev) => ({ ...prev, [name]: { ok: false, message } }));
      pushToast({ title: 'Key test failed', message, level: 'error' });
    } finally {
      setTestingKeyName(null);
    }
  };

  const handleDeleteKey = async (k: UserApiKey) => {
    try {
      await api.deleteApiKey(k.id);
      setApiKeys((prev) => prev.filter((item) => item.id !== k.id));
      void refreshApiKeys();
      setConfirmDeleteId(null);
      pushToast({ title: 'API key removed', message: `${k.name} deleted from vault.`, level: 'info' });
    } catch (err) {
      pushToast({
        title: 'Delete failed',
        message: err instanceof Error ? err.message : 'Unknown error',
        level: 'error',
      });
    }
  };

  const handleCopyKeyName = async (name: string) => {
    try {
      await navigator.clipboard.writeText(name);
      setCopiedKeyName(name);
      setTimeout(() => setCopiedKeyName((curr) => (curr === name ? null : curr)), 1600);
    } catch {
      pushToast({ title: 'Copy unavailable', message: name, level: 'info' });
    }
  };

  const getConnectionStatus = (def: IntegrationDefinition, cfg?: IntegrationConfig) => {
    if (def.id === 'byo_ai_agent') {
      return apiKeys.length > 0
        ? { label: `${apiKeys.length} key${apiKeys.length === 1 ? '' : 's'} saved`, color: 'text-[#22C55E]', dot: 'bg-[#22C55E]' }
        : { label: 'Add key', color: 'text-[#9CA3AF]', dot: 'bg-[#6B7280]' };
    }
    if (cfg?.lastTestStatus === 'ok') {
      return { label: 'Connected', color: 'text-[#22C55E]', dot: 'bg-[#22C55E]' };
    }
    if (cfg?.lastTestStatus === 'error') {
      return { label: 'Test failed', color: 'text-[#EF4444]', dot: 'bg-[#EF4444]' };
    }
    if (cfg?.enabled) {
      return { label: 'Enabled', color: 'text-[#6C8CFF]', dot: 'bg-[#6C8CFF]' };
    }
    if (!def.requiresCredentials) {
      return { label: 'Built-in', color: 'text-gray-500 dark:text-[#9CA3AF]', dot: 'bg-gray-400 dark:bg-[#6B7280]' };
    }
    return { label: 'Not configured', color: 'text-gray-500 dark:text-[#6B7280]', dot: 'bg-gray-400 dark:bg-[#6B7280]' };
  };

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="max-w-xl">
          <h2 className="text-xl font-semibold tracking-tight text-gray-900 dark:text-[#F3F4F6]">
            Integrations &amp; API Keys
          </h2>
          <p className="mt-1 text-sm text-gray-500 dark:text-[#9CA3AF]">
            Connect apps or bring your own API keys for custom AI agents and REST steps. Secrets are encrypted separately and never stored in workflow JSON.
          </p>
        </div>

        <div className="inline-flex shrink-0 rounded-[8px] border border-gray-200 dark:border-[#292C34] bg-gray-100/80 dark:bg-[#141519] p-0.5 self-start lg:self-auto">
          <button
            type="button"
            onClick={() => setActiveTab('connectors')}
            className={`inline-flex items-center gap-1.5 whitespace-nowrap px-3 py-1.5 text-xs font-medium rounded-[6px] transition-colors ${
              activeTab === 'connectors'
                ? 'bg-white dark:bg-[#202229] text-gray-900 dark:text-[#F3F4F6] shadow-xs'
                : 'text-gray-500 dark:text-[#9CA3AF] hover:text-gray-900 dark:hover:text-[#F3F4F6]'
            }`}
          >
            App Connectors <span className="font-mono text-[11px] opacity-70">{definitions.length}</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('vault')}
            className={`inline-flex items-center gap-1.5 whitespace-nowrap px-3 py-1.5 text-xs font-medium rounded-[6px] transition-colors ${
              activeTab === 'vault'
                ? 'bg-white dark:bg-[#202229] text-gray-900 dark:text-[#F3F4F6] shadow-xs'
                : 'text-gray-500 dark:text-[#9CA3AF] hover:text-gray-900 dark:hover:text-[#F3F4F6]'
            }`}
          >
            <KeyRound className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            API Keys Vault <span className="font-mono text-[11px] opacity-70">{apiKeys.length}</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('workspace')}
            className={`inline-flex items-center gap-1.5 whitespace-nowrap px-3 py-1.5 text-xs font-medium rounded-[6px] transition-colors ${
              activeTab === 'workspace'
                ? 'bg-white dark:bg-[#202229] text-gray-900 dark:text-[#F3F4F6] shadow-xs'
                : 'text-gray-500 dark:text-[#9CA3AF] hover:text-gray-900 dark:hover:text-[#F3F4F6]'
            }`}
          >
            Workspace Files{' '}
            <span className="font-mono text-[11px] opacity-70">
              {workspaceFiles?.files.length ?? 0}
            </span>
          </button>
        </div>
      </div>

      {!persistentKey && (
        <div className="rounded-[8px] border border-[#F59E0B]/30 bg-[#F59E0B]/10 px-3.5 py-2 text-xs text-[#F59E0B]">
          Set <span className="font-mono">FLOWLITE_SECRET_KEY</span> in your environment to keep encrypted credentials readable across server restarts.
        </div>
      )}

      {/* TAB 1: APP CONNECTORS */}
      {activeTab === 'connectors' && (
        <div className="space-y-4">
          <div className="flex flex-col gap-3 rounded-[10px] border border-gray-200 dark:border-[#292C34] bg-white dark:bg-[#191B20] p-3.5">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="relative flex-1 max-w-md">
                <Search className="w-3.5 h-3.5 text-gray-400 dark:text-[#6B7280] absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search Gmail, Slack, Notion, Stripe, AI..."
                  aria-label="Search app connectors"
                  className="w-full rounded-[6px] border border-gray-200 dark:border-[#292C34] bg-gray-50 dark:bg-[#101114] pl-8 pr-8 py-1.5 text-xs text-gray-900 dark:text-[#F3F4F6] placeholder:text-gray-400 dark:placeholder:text-[#6B7280] focus:outline-none focus:border-[#8B7CFF]"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    aria-label="Clear search"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-700 dark:hover:text-[#F3F4F6]"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              <div className="text-xs font-mono tabular-nums text-gray-500 dark:text-[#9CA3AF]">
                {connectedCount} connected / {definitions.length} connectors
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {categories.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setSelectedCategory(cat)}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded-[6px] border transition-colors ${
                    selectedCategory === cat
                      ? 'border-[#6D5DF6]/40 dark:border-[#8B7CFF]/40 bg-[#6D5DF6]/10 dark:bg-[#8B7CFF]/15 text-[#6D5DF6] dark:text-[#C4BCFF]'
                      : 'border-gray-200 dark:border-[#292C34] bg-transparent text-gray-600 dark:text-[#9CA3AF] hover:bg-gray-50 dark:hover:bg-[#202229] hover:text-gray-900 dark:hover:text-[#F3F4F6]'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          {filteredDefinitions.length === 0 ? (
            <div className="rounded-[10px] border border-gray-200 dark:border-[#292C34] bg-white dark:bg-[#191B20] p-10 text-center space-y-3">
              <p className="text-sm text-gray-600 dark:text-[#9CA3AF]">
                No connectors match &ldquo;{searchQuery}&rdquo; in {selectedCategory}.
              </p>
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setSelectedCategory('All');
                }}
                className="rounded-[6px] border border-gray-200 dark:border-[#292C34] bg-gray-50 dark:bg-[#202229] px-3 py-1.5 text-xs font-medium text-gray-700 dark:text-[#F3F4F6] hover:bg-gray-100 dark:hover:bg-[#292C34]"
              >
                Clear filters
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {filteredDefinitions.map((def) => {
                const cfg = configs[def.id];
                const status = getConnectionStatus(def, cfg);
                const isVaultCard = def.id === 'byo_ai_agent';
                return (
                  <article
                    key={def.id}
                    className="flex flex-col rounded-[10px] border border-gray-200 dark:border-[#292C34] bg-white dark:bg-[#191B20] p-5 hover:border-gray-300 dark:hover:border-[#3A3E4A] transition-colors"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] bg-[#8B7CFF]/12 text-[#6D5DF6] dark:text-[#8B7CFF]">
                        <DynamicIcon name={def.icon} className="w-4 h-4" />
                      </div>
                      <div className={`inline-flex items-center gap-1.5 text-[11px] font-medium ${status.color}`}>
                        <span className={`h-1.5 w-1.5 rounded-full ${status.dot}`} aria-hidden="true" />
                        {status.label}
                      </div>
                    </div>

                    <div className="mt-3.5 flex items-baseline justify-between gap-2">
                      <h3 className="text-sm font-semibold text-gray-900 dark:text-[#F3F4F6]">{def.name}</h3>
                      <span className="text-[11px] text-gray-400 dark:text-[#6B7280] shrink-0">{def.category}</span>
                    </div>

                    <p className="mt-1.5 text-xs leading-relaxed text-gray-500 dark:text-[#9CA3AF] flex-1">
                      {def.description}
                    </p>

                    <div className="mt-3 text-[11px] text-gray-400 dark:text-[#6B7280]">
                      Nodes: <span className="text-gray-600 dark:text-[#9CA3AF]">{def.availableNodes.join(', ')}</span>
                    </div>

                    {cfg?.lastTestStatus && !isVaultCard && (
                      <div
                        className={`mt-2 inline-flex items-center gap-1.5 text-[11px] ${
                          cfg.lastTestStatus === 'ok' ? 'text-[#22C55E]' : 'text-[#EF4444]'
                        }`}
                      >
                        {cfg.lastTestStatus === 'ok' ? (
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                        ) : (
                          <XCircle className="w-3.5 h-3.5 shrink-0" />
                        )}
                        <span className="truncate">{cfg.lastTestMessage}</span>
                      </div>
                    )}

                    <div className="mt-4 pt-3 border-t border-gray-100 dark:border-[#292C34] flex items-center justify-between gap-2">
                      <button
                        type="button"
                        disabled={testing === def.id}
                        onClick={() => handleTest(def.id)}
                        className="text-xs font-medium text-gray-600 dark:text-[#9CA3AF] hover:text-gray-900 dark:hover:text-[#F3F4F6] disabled:opacity-50"
                      >
                        {testing === def.id ? 'Testing...' : 'Test connection'}
                      </button>
                      <button
                        type="button"
                        onClick={() => openConfig(def)}
                        className="rounded-[6px] bg-[#6D5DF6] dark:bg-[#8B7CFF] hover:bg-[#5B4CE6] dark:hover:bg-[#7B6BFF] px-3 py-1.5 text-xs font-medium text-white transition-colors"
                      >
                        {isVaultCard ? 'Manage keys' : 'Configure'}
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: API KEYS VAULT */}
      {activeTab === 'vault' && (
        <div className="space-y-4">
          <section className="rounded-[10px] border border-gray-200 dark:border-[#292C34] bg-white dark:bg-[#191B20] p-5 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1 max-w-2xl">
              <h3 className="text-sm font-semibold text-gray-900 dark:text-[#F3F4F6] flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-[#6D5DF6] dark:text-[#8B7CFF]" aria-hidden="true" />
                Bring-Your-Own API Keys Vault
              </h3>
              <p className="text-xs leading-relaxed text-gray-500 dark:text-[#9CA3AF]">
                Save your own OpenAI, Anthropic, Groq, OpenRouter, Mistral, or custom REST API keys. Keys are AES-256-GCM encrypted in SQLite, only masked previews are returned, and Copilot can reference their names when building <span className="font-mono text-gray-700 dark:text-[#F3F4F6]">AI Agent (Your API Key)</span> or <span className="font-mono text-gray-700 dark:text-[#F3F4F6]">HTTP Request</span> nodes.
              </p>
            </div>
            <button
              type="button"
              onClick={() => openNewKeyModal('openai')}
              className="inline-flex items-center justify-center gap-1.5 rounded-[6px] bg-[#6D5DF6] dark:bg-[#8B7CFF] hover:bg-[#5B4CE6] dark:hover:bg-[#7B6BFF] px-3.5 py-2 text-xs font-medium text-white transition-colors shrink-0"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              Add API key
            </button>
          </section>

          {apiKeys.length === 0 ? (
            <section className="rounded-[10px] border border-dashed border-gray-300 dark:border-[#292C34] bg-white dark:bg-[#191B20] p-10 text-center space-y-4">
              <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-[10px] bg-[#8B7CFF]/12 text-[#6D5DF6] dark:text-[#8B7CFF]">
                <KeyRound className="w-5 h-5" aria-hidden="true" />
              </div>
              <div className="space-y-1">
                <h4 className="text-sm font-semibold text-gray-900 dark:text-[#F3F4F6]">No custom API keys saved yet</h4>
                <p className="text-xs text-gray-500 dark:text-[#9CA3AF] max-w-md mx-auto">
                  Add your own provider key to power AI Agent steps inside your workflows or authenticate custom HTTP requests without putting secrets inside workflow JSON.
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                {(['openai', 'anthropic', 'groq', 'openrouter', 'custom'] as ApiKeyProvider[]).map((prov) => (
                  <button
                    key={prov}
                    type="button"
                    onClick={() => openNewKeyModal(prov)}
                    className="rounded-[6px] border border-gray-200 dark:border-[#292C34] bg-gray-50 dark:bg-[#202229] hover:bg-gray-100 dark:hover:bg-[#292C34] px-3 py-1.5 text-xs font-medium text-gray-700 dark:text-[#F3F4F6] transition-colors"
                  >
                    + {PROVIDER_PRESETS[prov].label}
                  </button>
                ))}
              </div>
            </section>
          ) : (
            <section className="rounded-[10px] border border-gray-200 dark:border-[#292C34] bg-white dark:bg-[#191B20] overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-gray-200 dark:border-[#292C34] bg-gray-50 dark:bg-[#141519] text-[11px] uppercase tracking-wider text-gray-500 dark:text-[#6B7280]">
                      <th className="px-4 py-2.5 font-medium">Key Name</th>
                      <th className="px-4 py-2.5 font-medium">Provider / Model</th>
                      <th className="px-4 py-2.5 font-medium">Preview</th>
                      <th className="px-4 py-2.5 font-medium">Auth Header</th>
                      <th className="px-4 py-2.5 font-medium text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 dark:divide-[#292C34]">
                    {apiKeys.map((k) => {
                      const testRes = keyTestResults[k.name];
                      return (
                        <tr key={k.id} className="hover:bg-gray-50/70 dark:hover:bg-[#202229]/50">
                          <td className="px-4 py-3 align-top">
                            <div className="flex items-center gap-1.5">
                              <span className="font-mono font-semibold text-gray-900 dark:text-[#F3F4F6]">
                                {k.name}
                              </span>
                              <button
                                type="button"
                                onClick={() => handleCopyKeyName(k.name)}
                                title="Copy key name"
                                aria-label={`Copy ${k.name}`}
                                className="text-gray-400 hover:text-gray-900 dark:hover:text-[#F3F4F6]"
                              >
                                {copiedKeyName === k.name ? (
                                  <Check className="w-3.5 h-3.5 text-[#22C55E]" />
                                ) : (
                                  <Copy className="w-3.5 h-3.5" />
                                )}
                              </button>
                            </div>
                            <div className="text-[11px] text-gray-500 dark:text-[#9CA3AF] mt-0.5">
                              {k.label}
                              {k.description ? ` — ${k.description}` : ''}
                            </div>
                            {testRes && (
                              <div
                                className={`mt-1 inline-flex items-center gap-1 text-[11px] ${
                                  testRes.ok ? 'text-[#22C55E]' : 'text-[#EF4444]'
                                }`}
                              >
                                {testRes.ok ? (
                                  <CheckCircle2 className="w-3 h-3 shrink-0" />
                                ) : (
                                  <XCircle className="w-3 h-3 shrink-0" />
                                )}
                                <span>{testRes.message}</span>
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-3 align-top">
                            <div className="text-gray-800 dark:text-[#F3F4F6] font-medium capitalize">
                              {PROVIDER_PRESETS[k.provider]?.label || k.provider}
                            </div>
                            <div className="font-mono text-[11px] text-gray-500 dark:text-[#6B7280] mt-0.5">
                              {k.defaultModel || 'No default model'}
                            </div>
                          </td>
                          <td className="px-4 py-3 align-top font-mono text-gray-600 dark:text-[#9CA3AF]">
                            {k.keyPreview}
                          </td>
                          <td className="px-4 py-3 align-top font-mono text-[11px] text-gray-500 dark:text-[#9CA3AF]">
                            {k.authHeader} ({k.authScheme})
                          </td>
                          <td className="px-4 py-3 align-top text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                disabled={testingKeyName === k.name}
                                onClick={() => handleTestKey(k.name)}
                                className="px-2 py-1 text-[11px] font-medium rounded-[6px] border border-gray-200 dark:border-[#292C34] text-gray-700 dark:text-[#F3F4F6] hover:bg-gray-100 dark:hover:bg-[#292C34] disabled:opacity-50"
                              >
                                {testingKeyName === k.name ? 'Testing...' : 'Test'}
                              </button>
                              <button
                                type="button"
                                onClick={() => openEditKeyModal(k)}
                                aria-label={`Edit ${k.name}`}
                                className="p-1.5 rounded-[6px] text-gray-500 dark:text-[#9CA3AF] hover:bg-gray-100 dark:hover:bg-[#292C34] hover:text-gray-900 dark:hover:text-[#F3F4F6]"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              {confirmDeleteId === k.id ? (
                                <span className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteKey(k)}
                                    className="px-2 py-1 text-[11px] font-medium rounded-[6px] bg-[#EF4444] text-white hover:bg-[#DC2626]"
                                  >
                                    Delete
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteId(null)}
                                    className="px-2 py-1 text-[11px] font-medium rounded-[6px] border border-gray-200 dark:border-[#292C34] text-gray-600 dark:text-[#9CA3AF]"
                                  >
                                    Cancel
                                  </button>
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(k.id)}
                                  aria-label={`Delete ${k.name}`}
                                  className="p-1.5 rounded-[6px] text-gray-500 dark:text-[#9CA3AF] hover:bg-[#EF4444]/10 hover:text-[#EF4444]"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </div>
      )}

      {/* TAB 3: WORKSPACE FILES */}
      {activeTab === 'workspace' && workspaceFiles && (
        <section className="rounded-[10px] border border-gray-200 dark:border-[#292C34] bg-white dark:bg-[#191B20] p-5">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <div>
              <h3 className="text-sm font-semibold text-gray-900 dark:text-[#F3F4F6] flex items-center gap-2">
                <FolderOpen className="w-4 h-4 text-[#6D5DF6] dark:text-[#8B7CFF]" aria-hidden="true" />
                Sandboxed workspace files
              </h3>
              <p className="mt-0.5 text-[11px] font-mono text-gray-500 dark:text-[#6B7280]">
                {workspaceFiles.workspaceDir}
              </p>
            </div>
            <button
              type="button"
              onClick={() => api.getWorkspaceFiles().then(setWorkspaceFiles)}
              className="inline-flex items-center gap-1.5 rounded-[6px] border border-gray-200 dark:border-[#292C34] bg-gray-50 dark:bg-[#202229] px-3 py-1.5 text-xs font-medium text-gray-700 dark:text-[#F3F4F6] hover:bg-gray-100 dark:hover:bg-[#292C34]"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              Refresh
            </button>
          </div>
          {workspaceFiles.files.length === 0 ? (
            <p className="text-xs text-gray-500 dark:text-[#9CA3AF] py-4">No files inside the workspace yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-gray-200 dark:border-[#292C34] text-[11px] uppercase tracking-wider text-gray-500 dark:text-[#6B7280]">
                    <th className="py-2 font-medium">Relative path</th>
                    <th className="py-2 font-medium text-right">Size</th>
                    <th className="py-2 font-medium text-right">Modified</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 dark:divide-[#292C34]">
                  {workspaceFiles.files.map((f) => (
                    <tr key={f.path} className="hover:bg-gray-50 dark:hover:bg-[#202229]/50">
                      <td className="py-2 font-mono text-gray-800 dark:text-[#F3F4F6]">{f.path}</td>
                      <td className="py-2 text-right font-mono tabular-nums text-gray-500 dark:text-[#9CA3AF]">
                        {f.sizeBytes} B
                      </td>
                      <td className="py-2 text-right tabular-nums text-gray-500 dark:text-[#9CA3AF]">
                        {new Date(f.modifiedAt).toLocaleString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* Integration Config Modal */}
      {activeDef && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => setActiveId(null)}
        >
          <div
            className="fl-enter w-full max-w-md rounded-[14px] border border-gray-200 dark:border-[#292C34] bg-white dark:bg-[#191B20] p-6 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] bg-[#8B7CFF]/12 text-[#6D5DF6] dark:text-[#8B7CFF]">
                  <DynamicIcon name={activeDef.icon} className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-gray-900 dark:text-[#F3F4F6]">{activeDef.name}</h2>
                  <div className="text-[11px] text-gray-500 dark:text-[#6B7280]">{activeDef.category}</div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActiveId(null)}
                aria-label="Close configuration"
                className="rounded-[6px] p-1 text-gray-400 hover:text-gray-900 dark:hover:text-[#F3F4F6]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="rounded-[8px] bg-gray-50 dark:bg-[#101114] border border-gray-100 dark:border-[#292C34] p-3 text-xs leading-relaxed text-gray-600 dark:text-[#9CA3AF]">
              {activeDef.docsSummary}
            </p>

            <div className="flex items-center justify-between py-1">
              <span className="text-xs font-medium text-gray-700 dark:text-[#F3F4F6]">Enable integration</span>
              <Switch
                checked={draftEnabled}
                onChange={setDraftEnabled}
                label={`Enable ${activeDef.name}`}
              />
            </div>

            <div className="space-y-3 max-h-72 overflow-y-auto pr-1">
              {activeDef.fields.map((field) => {
                const savedHasSecret = configs[activeDef.id]?.hasSecrets?.[field.key];
                return (
                  <label key={field.key} className="block space-y-1">
                    <span className="text-xs font-medium text-gray-700 dark:text-[#F3F4F6]">
                      {field.label}
                      {savedHasSecret && field.secret && (
                        <span className="ml-2 text-[11px] text-[#22C55E]">Saved</span>
                      )}
                    </span>
                    <input
                      type={field.type === 'password' ? 'password' : field.type === 'number' ? 'number' : 'text'}
                      value={field.secret ? draftSecrets[field.key] ?? '' : draftSettings[field.key] ?? ''}
                      placeholder={
                        savedHasSecret && field.secret ? 'Leave blank to keep existing secret' : field.placeholder
                      }
                      onChange={(e) => {
                        if (field.secret) {
                          setDraftSecrets((p) => ({ ...p, [field.key]: e.target.value }));
                        } else {
                          setDraftSettings((p) => ({ ...p, [field.key]: e.target.value }));
                        }
                      }}
                      className="w-full rounded-[6px] border border-gray-200 dark:border-[#292C34] bg-gray-50 dark:bg-[#101114] px-3 py-2 text-xs font-mono text-gray-900 dark:text-[#F3F4F6]"
                    />
                  </label>
                );
              })}
            </div>

            <div className="flex items-center justify-between pt-3 border-t border-gray-100 dark:border-[#292C34]">
              <button
                type="button"
                disabled={testing === activeDef.id}
                onClick={() => handleTest(activeDef.id)}
                className="text-xs font-medium text-[#6D5DF6] dark:text-[#8B7CFF] hover:underline disabled:opacity-50"
              >
                {testing === activeDef.id ? 'Testing...' : 'Test connection'}
              </button>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setActiveId(null)}
                  className="px-3.5 py-1.5 text-xs font-medium rounded-[6px] border border-gray-200 dark:border-[#292C34] text-gray-700 dark:text-[#F3F4F6] hover:bg-gray-50 dark:hover:bg-[#202229]"
                >
                  Close
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleSave}
                  className="px-3.5 py-1.5 text-xs font-medium rounded-[6px] text-white bg-[#6D5DF6] dark:bg-[#8B7CFF] hover:bg-[#5B4CE6] dark:hover:bg-[#7B6BFF] disabled:opacity-60"
                >
                  {saving ? 'Saving...' : 'Save settings'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Add / Edit API Key Vault Modal */}
      {keyModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => setKeyModalOpen(false)}
        >
          <div
            className="fl-enter w-full max-w-lg rounded-[14px] border border-gray-200 dark:border-[#292C34] bg-white dark:bg-[#191B20] p-6 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] bg-[#8B7CFF]/12 text-[#6D5DF6] dark:text-[#8B7CFF]">
                  <KeyRound className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-gray-900 dark:text-[#F3F4F6]">
                    {editingKeyName ? `Edit ${editingKeyName}` : 'Add API Key to Vault'}
                  </h2>
                  <p className="text-[11px] text-gray-500 dark:text-[#6B7280]">
                    Encrypted with AES-256-GCM. Reference by key name inside workflows.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setKeyModalOpen(false)}
                aria-label="Close API key modal"
                className="rounded-[6px] p-1 text-gray-400 hover:text-gray-900 dark:hover:text-[#F3F4F6]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 max-h-[65vh] overflow-y-auto pr-1">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-gray-700 dark:text-[#F3F4F6]">Provider</span>
                  <select
                    value={keyForm.provider}
                    onChange={(e) => handleProviderChange(e.target.value as ApiKeyProvider)}
                    className="w-full rounded-[6px] border border-gray-200 dark:border-[#292C34] bg-gray-50 dark:bg-[#101114] px-3 py-2 text-xs text-gray-900 dark:text-[#F3F4F6]"
                  >
                    {(Object.keys(PROVIDER_PRESETS) as ApiKeyProvider[]).map((prov) => (
                      <option key={prov} value={prov}>
                        {PROVIDER_PRESETS[prov].label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-medium text-gray-700 dark:text-[#F3F4F6]">Key Name</span>
                  <input
                    type="text"
                    disabled={Boolean(editingKeyName)}
                    value={keyForm.name}
                    onChange={(e) => setKeyForm((p) => ({ ...p, name: e.target.value.toUpperCase() }))}
                    placeholder="OPENAI_API_KEY"
                    className="w-full rounded-[6px] border border-gray-200 dark:border-[#292C34] bg-gray-50 dark:bg-[#101114] px-3 py-2 text-xs font-mono text-gray-900 dark:text-[#F3F4F6] disabled:opacity-60"
                  />
                </label>
              </div>

              <label className="block space-y-1">
                <span className="text-xs font-medium text-gray-700 dark:text-[#F3F4F6]">
                  API Key Secret
                  {editingKeyName && (
                    <span className="ml-2 text-[11px] font-normal text-gray-500 dark:text-[#6B7280]">
                      (leave blank to keep existing key)
                    </span>
                  )}
                </span>
                <input
                  type="password"
                  value={keyForm.apiKey}
                  onChange={(e) => setKeyForm((p) => ({ ...p, apiKey: e.target.value }))}
                  placeholder={editingKeyName ? '••••••••••••••••' : 'sk-...'}
                  autoComplete="off"
                  className="w-full rounded-[6px] border border-gray-200 dark:border-[#292C34] bg-gray-50 dark:bg-[#101114] px-3 py-2 text-xs font-mono text-gray-900 dark:text-[#F3F4F6]"
                />
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-gray-700 dark:text-[#F3F4F6]">Friendly Label</span>
                  <input
                    type="text"
                    value={keyForm.label}
                    onChange={(e) => setKeyForm((p) => ({ ...p, label: e.target.value }))}
                    placeholder="My Production Key"
                    className="w-full rounded-[6px] border border-gray-200 dark:border-[#292C34] bg-gray-50 dark:bg-[#101114] px-3 py-2 text-xs text-gray-900 dark:text-[#F3F4F6]"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-gray-700 dark:text-[#F3F4F6]">Default Model</span>
                  <input
                    type="text"
                    value={keyForm.defaultModel}
                    onChange={(e) => setKeyForm((p) => ({ ...p, defaultModel: e.target.value }))}
                    placeholder="gpt-4o-mini"
                    className="w-full rounded-[6px] border border-gray-200 dark:border-[#292C34] bg-gray-50 dark:bg-[#101114] px-3 py-2 text-xs font-mono text-gray-900 dark:text-[#F3F4F6]"
                  />
                </label>
              </div>

              <label className="block space-y-1">
                <span className="text-xs font-medium text-gray-700 dark:text-[#F3F4F6]">API Base URL</span>
                <input
                  type="text"
                  value={keyForm.baseUrl}
                  onChange={(e) => setKeyForm((p) => ({ ...p, baseUrl: e.target.value }))}
                  placeholder="https://api.openai.com/v1"
                  className="w-full rounded-[6px] border border-gray-200 dark:border-[#292C34] bg-gray-50 dark:bg-[#101114] px-3 py-2 text-xs font-mono text-gray-900 dark:text-[#F3F4F6]"
                />
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-gray-700 dark:text-[#F3F4F6]">Auth Header Name</span>
                  <input
                    type="text"
                    value={keyForm.authHeader}
                    onChange={(e) => setKeyForm((p) => ({ ...p, authHeader: e.target.value }))}
                    placeholder="Authorization"
                    className="w-full rounded-[6px] border border-gray-200 dark:border-[#292C34] bg-gray-50 dark:bg-[#101114] px-3 py-2 text-xs font-mono text-gray-900 dark:text-[#F3F4F6]"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-gray-700 dark:text-[#F3F4F6]">Auth Scheme</span>
                  <select
                    value={keyForm.authScheme}
                    onChange={(e) => setKeyForm((p) => ({ ...p, authScheme: e.target.value as ApiKeyAuthScheme }))}
                    className="w-full rounded-[6px] border border-gray-200 dark:border-[#292C34] bg-gray-50 dark:bg-[#101114] px-3 py-2 text-xs text-gray-900 dark:text-[#F3F4F6]"
                  >
                    <option value="bearer">Bearer token</option>
                    <option value="x_api_key">x-api-key (raw)</option>
                    <option value="basic">Basic auth</option>
                    <option value="raw_header">Raw header value</option>
                  </select>
                </label>
              </div>

              <label className="block space-y-1">
                <span className="text-xs font-medium text-gray-700 dark:text-[#F3F4F6]">Notes (optional)</span>
                <input
                  type="text"
                  value={keyForm.description}
                  onChange={(e) => setKeyForm((p) => ({ ...p, description: e.target.value }))}
                  placeholder="Used for invoice summarization agent"
                  className="w-full rounded-[6px] border border-gray-200 dark:border-[#292C34] bg-gray-50 dark:bg-[#101114] px-3 py-2 text-xs text-gray-900 dark:text-[#F3F4F6]"
                />
              </label>
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-gray-100 dark:border-[#292C34]">
              <button
                type="button"
                onClick={() => setKeyModalOpen(false)}
                className="px-3.5 py-1.5 text-xs font-medium rounded-[6px] border border-gray-200 dark:border-[#292C34] text-gray-700 dark:text-[#F3F4F6] hover:bg-gray-50 dark:hover:bg-[#202229]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={savingKey}
                onClick={handleSaveKey}
                className="px-3.5 py-1.5 text-xs font-medium rounded-[6px] text-white bg-[#6D5DF6] dark:bg-[#8B7CFF] hover:bg-[#5B4CE6] dark:hover:bg-[#7B6BFF] disabled:opacity-60"
              >
                {savingKey ? 'Saving...' : 'Save encrypted key'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
