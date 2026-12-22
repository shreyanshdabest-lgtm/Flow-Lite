import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Eye, Search, X } from 'lucide-react';
import type { WorkflowTemplate } from '../../shared/types';
import { api } from '../services/api';
import { useAppStore } from '../stores/useAppStore';
import { DynamicIcon } from '../components/Icon';
import { TemplateMiniGraph } from '../components/TemplateMiniGraph';

const FILTER_CATEGORIES = [
  'All',
  'AI Agents',
  'Google Workspace',
  'CRM & Commerce',
  'Productivity',
  'File management',
  'Developer tools',
  'Notifications',
  'Web automation',
  'Scheduling',
] as const;

type FilterCategory = (typeof FILTER_CATEGORIES)[number];
type SortOption = 'recommended' | 'steps' | 'name';

function getDisplayCategory(tpl: WorkflowTemplate): string {
  switch (tpl.category) {
    case 'Files':
      return 'File management';
    case 'Monitoring':
      return 'Web automation';
    case 'Messaging':
      return 'Notifications';
    case 'Developer':
      return 'Developer tools';
    case 'Productivity':
      return 'Productivity';
    default:
      return tpl.category;
  }
}

function matchesCategory(tpl: WorkflowTemplate, filter: FilterCategory): boolean {
  if (filter === 'All') return true;
  const primary = getDisplayCategory(tpl);
  if (primary === filter) return true;
  if (filter === 'Scheduling') {
    return tpl.nodes.some((n) => n.data.nodeType === 'trigger.schedule');
  }
  if (filter === 'Notifications') {
    return tpl.nodes.some(
      (n) =>
        n.data.nodeType === 'action.notify' ||
        n.data.nodeType === 'action.discord_webhook' ||
        n.data.nodeType === 'action.telegram_message' ||
        n.data.nodeType === 'action.slack_message' ||
        n.data.nodeType === 'action.teams_message' ||
        n.data.nodeType === 'action.gmail_send' ||
        n.data.nodeType === 'action.sendgrid_email' ||
        n.data.nodeType === 'action.resend_email' ||
        n.data.nodeType === 'action.twilio_sms'
    );
  }
  if (filter === 'Google Workspace') {
    return tpl.requiredIntegrations.some((id) =>
      ['gmail', 'google_sheets', 'google_calendar', 'google_drive'].includes(id)
    );
  }
  if (filter === 'AI Agents') {
    return tpl.nodes.some((n) => n.data.nodeType === 'action.ai_agent');
  }
  return false;
}

function getTemplateIcon(tpl: WorkflowTemplate): string {
  if (tpl.requiredIntegrations.includes('byo_ai_agent')) return 'Bot';
  if (tpl.requiredIntegrations.includes('stripe')) return 'CreditCard';
  if (tpl.requiredIntegrations.includes('shopify')) return 'ShoppingBag';
  if (tpl.requiredIntegrations.includes('hubspot')) return 'Users';
  if (tpl.requiredIntegrations.includes('supabase')) return 'Database';
  if (tpl.requiredIntegrations.includes('gmail')) return 'Mail';
  if (tpl.requiredIntegrations.includes('github')) return 'Github';
  if (tpl.requiredIntegrations.includes('discord') || tpl.requiredIntegrations.includes('slack')) return 'MessageSquare';
  if (tpl.nodes.some((n) => n.data.nodeType === 'logic.if_else' || n.data.nodeType === 'logic.switch')) {
    return 'GitBranch';
  }
  if (tpl.nodes.some((n) => n.data.nodeType === 'trigger.schedule')) return 'Clock';
  if (tpl.requiredIntegrations.includes('http')) return 'Globe';
  if (tpl.requiredIntegrations.includes('filesystem')) return 'FolderOpen';
  return 'Workflow';
}

function getDifficulty(tpl: WorkflowTemplate): 'Beginner' | 'Intermediate' {
  const hasBranching = tpl.nodes.some(
    (n) => n.data.nodeType === 'logic.if_else' || n.data.nodeType === 'logic.switch' || n.data.nodeType === 'logic.transform_json'
  );
  if (hasBranching || tpl.nodes.length >= 5 || tpl.requiredIntegrations.length >= 2) {
    return 'Intermediate';
  }
  return 'Beginner';
}

export function TemplatesPage() {
  const navigate = useNavigate();
  const { searchQuery, refreshWorkflows, refreshDashboard, pushToast } = useAppStore();
  const [templates, setTemplates] = useState<WorkflowTemplate[]>([]);
  const [category, setCategory] = useState<FilterCategory>('All');
  const [localQuery, setLocalQuery] = useState('');
  const [sortBy, setSortBy] = useState<SortOption>('recommended');
  const [preview, setPreview] = useState<WorkflowTemplate | null>(null);
  const [importingId, setImportingId] = useState<string | null>(null);

  useEffect(() => {
    api.getTemplates().then(setTemplates).catch(() => {});
  }, []);

  useEffect(() => {
    if (!preview) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPreview(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [preview]);

  const filtered = useMemo(() => {
    const q = (localQuery || searchQuery).trim().toLowerCase();
    const list = templates.filter((t) => {
      if (!matchesCategory(t, category)) return false;
      if (q) {
        const hay = `${t.name} ${t.description} ${getDisplayCategory(t)} ${t.requiredIntegrations.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    if (sortBy === 'steps') {
      return [...list].sort((a, b) => a.nodes.length - b.nodes.length);
    }
    if (sortBy === 'name') {
      return [...list].sort((a, b) => a.name.localeCompare(b.name));
    }
    return list;
  }, [templates, category, localQuery, searchQuery, sortBy]);

  const handleImport = async (tpl: WorkflowTemplate) => {
    setImportingId(tpl.id);
    try {
      const wf = await api.importTemplate(tpl.id);
      await refreshWorkflows();
      await refreshDashboard();
      pushToast({ title: 'Template imported', message: wf.name, level: 'success' });
      navigate(`/workflows/${wf.id}`);
    } catch (err) {
      pushToast({
        title: 'Import failed',
        message: err instanceof Error ? err.message : 'Unknown error',
        level: 'error',
      });
    } finally {
      setImportingId(null);
    }
  };

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-gray-900 dark:text-[#F3F4F6]">
            Templates
          </h2>
          <p className="mt-1 text-sm text-gray-500 dark:text-[#9CA3AF]">
            Preview ready-to-run automation graphs and import them straight into your workspace.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search
              className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400 dark:text-[#6B7280] pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={localQuery}
              onChange={(e) => setLocalQuery(e.target.value)}
              placeholder="Search templates..."
              aria-label="Search templates"
              className="w-52 rounded-[6px] border border-gray-200 dark:border-[#292C34] bg-white dark:bg-[#191B20] pl-8 pr-3 py-1.5 text-xs text-gray-900 dark:text-[#F3F4F6] placeholder:text-gray-400 dark:placeholder:text-[#6B7280] focus:outline-none focus:ring-2 focus:ring-[#8B7CFF]/40"
            />
          </div>

          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as SortOption)}
            aria-label="Sort templates"
            className="rounded-[6px] border border-gray-200 dark:border-[#292C34] bg-white dark:bg-[#191B20] px-3 py-1.5 text-xs font-medium text-gray-700 dark:text-[#F3F4F6] focus:outline-none focus:ring-2 focus:ring-[#8B7CFF]/40"
          >
            <option value="recommended">Recommended</option>
            <option value="steps">Fewest steps</option>
            <option value="name">Name (A–Z)</option>
          </select>
        </div>
      </div>

      {/* Category tabs */}
      <div
        role="tablist"
        aria-label="Template categories"
        className="flex items-center gap-1 overflow-x-auto border-b border-gray-200 dark:border-[#292C34] pb-px"
      >
        {FILTER_CATEGORIES.map((cat) => {
          const active = category === cat;
          return (
            <button
              key={cat}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setCategory(cat)}
              className={`px-3 py-2 text-xs font-medium whitespace-nowrap border-b-2 transition-colors ${
                active
                  ? 'border-[#8B7CFF] text-gray-900 dark:text-[#F3F4F6]'
                  : 'border-transparent text-gray-500 dark:text-[#9CA3AF] hover:text-gray-900 dark:hover:text-[#F3F4F6]'
              }`}
            >
              {cat}
            </button>
          );
        })}
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-[10px] border border-gray-200 dark:border-[#292C34] bg-white dark:bg-[#191B20] p-12 text-center">
          <h3 className="text-sm font-semibold text-gray-900 dark:text-[#F3F4F6]">No matching templates</h3>
          <p className="mt-1 text-xs text-gray-500 dark:text-[#9CA3AF]">
            Try clearing your search or switching to another category.
          </p>
          <button
            type="button"
            onClick={() => {
              setCategory('All');
              setLocalQuery('');
            }}
            className="mt-4 rounded-[6px] border border-gray-200 dark:border-[#292C34] px-3 py-1.5 text-xs font-medium text-gray-700 dark:text-[#F3F4F6] hover:bg-gray-50 dark:hover:bg-[#202229]"
          >
            Reset filters
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filtered.map((tpl) => {
            const difficulty = getDifficulty(tpl);
            const displayCategory = getDisplayCategory(tpl);
            return (
              <article
                key={tpl.id}
                className="flex flex-col rounded-[10px] border border-gray-200 dark:border-[#292C34] bg-white dark:bg-[#191B20] p-5 hover:border-gray-300 dark:hover:border-[#3A3E4A] transition-colors"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] bg-[#8B7CFF]/12 text-[#6D5DF6] dark:text-[#8B7CFF]">
                    <DynamicIcon name={getTemplateIcon(tpl)} className="w-4 h-4" />
                  </div>
                  <div className="text-[11px] text-gray-500 dark:text-[#6B7280] text-right tabular-nums">
                    <div>{displayCategory}</div>
                    <div>
                      {difficulty} · {tpl.nodes.length} steps
                    </div>
                  </div>
                </div>

                <h3 className="mt-3.5 text-sm font-semibold text-gray-900 dark:text-[#F3F4F6]">{tpl.name}</h3>
                <p className="mt-1.5 text-xs leading-relaxed text-gray-500 dark:text-[#9CA3AF] flex-1">
                  {tpl.description}
                </p>

                <div className="mt-3 flex items-center justify-between text-[11px] text-gray-400 dark:text-[#6B7280]">
                  <span>
                    {tpl.requiredIntegrations.length > 0
                      ? `Uses: ${tpl.requiredIntegrations.join(', ')}`
                      : 'Built-in nodes only'}
                  </span>
                  <span className="tabular-nums">{tpl.estimatedSetup} setup</span>
                </div>

                <div className="mt-4 pt-3 border-t border-gray-100 dark:border-[#292C34] flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setPreview(tpl)}
                    className="inline-flex items-center gap-1.5 rounded-[6px] px-2.5 py-1.5 text-xs font-medium text-gray-600 dark:text-[#9CA3AF] hover:text-gray-900 dark:hover:text-[#F3F4F6] hover:bg-gray-100 dark:hover:bg-[#202229] transition-colors"
                  >
                    <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                    Preview
                  </button>
                  <button
                    type="button"
                    disabled={importingId === tpl.id}
                    onClick={() => handleImport(tpl)}
                    className="inline-flex items-center gap-1.5 rounded-[6px] bg-[#6D5DF6] dark:bg-[#8B7CFF] hover:bg-[#5B4CE6] dark:hover:bg-[#7B6BFF] px-3 py-1.5 text-xs font-medium text-white disabled:opacity-60 transition-colors"
                  >
                    {importingId === tpl.id ? 'Importing...' : 'Use template'}
                    <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Template Preview Modal */}
      {preview && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="template-preview-title"
          onClick={() => setPreview(null)}
        >
          <div
            className="fl-enter w-full max-w-2xl rounded-[14px] border border-gray-200 dark:border-[#292C34] bg-white dark:bg-[#191B20] p-6 space-y-4 max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <div className="text-[11px] text-gray-500 dark:text-[#9CA3AF]">
                  {getDisplayCategory(preview)} · {getDifficulty(preview)} · {preview.nodes.length} steps ·{' '}
                  {preview.edges.length} connections
                </div>
                <h2
                  id="template-preview-title"
                  className="mt-1 text-base font-semibold text-gray-900 dark:text-[#F3F4F6]"
                >
                  {preview.name}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setPreview(null)}
                aria-label="Close preview"
                className="rounded-[6px] p-1 text-gray-400 hover:text-gray-900 dark:hover:text-[#F3F4F6] hover:bg-gray-100 dark:hover:bg-[#202229]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs leading-relaxed text-gray-500 dark:text-[#9CA3AF]">{preview.description}</p>

            {/* Live Graph Preview */}
            <TemplateMiniGraph template={preview} />

            <div className="space-y-1.5 border-t border-gray-100 dark:border-[#292C34] pt-3">
              <div className="text-xs font-medium text-gray-700 dark:text-[#F3F4F6] mb-2">Included steps</div>
              {preview.nodes.map((node, i) => (
                <div
                  key={node.id}
                  className="flex items-center justify-between gap-3 py-1.5 px-2.5 rounded-[6px] bg-gray-50 dark:bg-[#101114] text-xs"
                >
                  <span className="font-medium text-gray-800 dark:text-[#F3F4F6]">
                    <span className="text-gray-400 dark:text-[#6B7280] font-mono mr-2">{i + 1}.</span>
                    {node.data.label}
                  </span>
                  <span className="font-mono text-[11px] text-gray-400 dark:text-[#6B7280]">
                    {node.data.nodeType}
                  </span>
                </div>
              ))}
            </div>

            <div className="flex items-center justify-between gap-3 pt-2 border-t border-gray-100 dark:border-[#292C34]">
              <span className="text-[11px] text-gray-400 dark:text-[#6B7280]">
                {preview.requiredIntegrations.length > 0
                  ? `Integrations: ${preview.requiredIntegrations.join(', ')}`
                  : 'No external integrations required'}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPreview(null)}
                  className="px-3.5 py-1.5 text-xs font-medium rounded-[6px] border border-gray-200 dark:border-[#292C34] text-gray-700 dark:text-[#F3F4F6] hover:bg-gray-50 dark:hover:bg-[#202229]"
                >
                  Close
                </button>
                <button
                  type="button"
                  disabled={importingId === preview.id}
                  onClick={() => handleImport(preview)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-[6px] text-white bg-[#6D5DF6] dark:bg-[#8B7CFF] hover:bg-[#5B4CE6] dark:hover:bg-[#7B6BFF] disabled:opacity-60"
                >
                  {importingId === preview.id ? 'Importing...' : 'Import & edit'}
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
