import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Eye,
  Search,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import type { ExecutionRecord } from '../../shared/types';
import { api } from '../services/api';
import { useAppStore } from '../stores/useAppStore';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { StatusText } from '../components/StatusText';

type DateFilter = 'all' | 'today' | '7d' | '30d';
type DrawerTab = 'timeline' | 'logs';

const PAGE_SIZE = 10;

function matchesDateFilter(iso: string, filter: DateFilter): boolean {
  if (filter === 'all') return true;
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return true;
  const now = Date.now();
  if (filter === 'today') {
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    return ts >= startOfToday.getTime();
  }
  if (filter === '7d') return ts >= now - 7 * 24 * 60 * 60 * 1000;
  if (filter === '30d') return ts >= now - 30 * 24 * 60 * 60 * 1000;
  return true;
}

export function ExecutionsPage() {
  const navigate = useNavigate();
  const { executions, searchQuery, refreshExecutions, refreshDashboard, pushToast } = useAppStore();
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [dateFilter, setDateFilter] = useState<DateFilter>('all');
  const [localQuery, setLocalQuery] = useState('');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<ExecutionRecord | null>(null);
  const [drawerTab, setDrawerTab] = useState<DrawerTab>('timeline');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);

  useEffect(() => {
    setPage(1);
  }, [statusFilter, dateFilter, localQuery, searchQuery]);

  useEffect(() => {
    if (!selected) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelected(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selected]);

  const filtered = useMemo(() => {
    const q = (localQuery || searchQuery).trim().toLowerCase();
    return executions.filter((e) => {
      if (statusFilter !== 'all' && e.status !== statusFilter) return false;
      if (!matchesDateFilter(e.startedAt, dateFilter)) return false;
      if (
        q &&
        !e.workflowName.toLowerCase().includes(q) &&
        !e.id.toLowerCase().includes(q) &&
        !(e.error || '').toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [executions, statusFilter, dateFilter, localQuery, searchQuery]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageRows = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const handleDeleteOne = async (id: string) => {
    await api.deleteExecution(id);
    if (selected?.id === id) setSelected(null);
    await refreshExecutions();
    await refreshDashboard();
    pushToast({ title: 'Execution record deleted', level: 'info' });
  };

  const handleClearAll = async () => {
    const res = await api.clearExecutions();
    setClearConfirmOpen(false);
    setSelected(null);
    await refreshExecutions();
    await refreshDashboard();
    pushToast({ title: `Cleared ${res.deletedCount} execution record(s)`, level: 'info' });
  };

  const handleCopyJson = (key: string, value: unknown) => {
    navigator.clipboard?.writeText(JSON.stringify(value, null, 2)).catch(() => {});
    setCopiedKey(key);
    setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1500);
  };

  return (
    <div className="max-w-7xl mx-auto space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-gray-900 dark:text-[#F3F4F6]">
            Executions
          </h2>
          <p className="mt-1 text-sm text-gray-500 dark:text-[#9CA3AF]">
            Inspect workflow runs, node inputs and outputs, execution timings, and error traces.
          </p>
        </div>
        {executions.length > 0 && (
          <button
            type="button"
            onClick={() => setClearConfirmOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-[6px] border border-gray-200 dark:border-[#292C34] bg-white dark:bg-[#191B20] px-3 py-1.5 text-xs font-medium text-[#EF4444] hover:bg-[#EF4444]/10 transition-colors"
          >
            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
            Clear history
          </button>
        )}
      </div>

      {/* Filters toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Filter executions by status"
          className="inline-flex flex-wrap items-center gap-1 rounded-[8px] border border-gray-200 dark:border-[#292C34] bg-gray-100 dark:bg-[#141519] p-1"
        >
          {(['all', 'success', 'failed', 'running', 'cancelled'] as const).map((st) => (
            <button
              key={st}
              type="button"
              role="tab"
              aria-selected={statusFilter === st}
              onClick={() => setStatusFilter(st)}
              className={`px-2.5 py-1 text-xs font-medium rounded-[6px] capitalize transition-colors ${
                statusFilter === st
                  ? 'bg-white dark:bg-[#202229] text-gray-900 dark:text-[#F3F4F6]'
                  : 'text-gray-500 dark:text-[#9CA3AF] hover:text-gray-900 dark:hover:text-[#F3F4F6]'
              }`}
            >
              {st}
            </button>
          ))}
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
              placeholder="Search workflow or ID..."
              aria-label="Search executions"
              className="w-48 rounded-[6px] border border-gray-200 dark:border-[#292C34] bg-white dark:bg-[#191B20] pl-8 pr-3 py-1.5 text-xs text-gray-900 dark:text-[#F3F4F6] placeholder:text-gray-400 dark:placeholder:text-[#6B7280] focus:outline-none focus:ring-2 focus:ring-[#8B7CFF]/40"
            />
          </div>

          <select
            value={dateFilter}
            onChange={(e) => setDateFilter(e.target.value as DateFilter)}
            aria-label="Filter by date range"
            className="rounded-[6px] border border-gray-200 dark:border-[#292C34] bg-white dark:bg-[#191B20] px-2.5 py-1.5 text-xs font-medium text-gray-700 dark:text-[#F3F4F6] focus:outline-none focus:ring-2 focus:ring-[#8B7CFF]/40"
          >
            <option value="all">All time</option>
            <option value="today">Today</option>
            <option value="7d">Last 7 days</option>
            <option value="30d">Last 30 days</option>
          </select>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-[10px] border border-gray-200 dark:border-[#292C34] bg-white dark:bg-[#191B20] p-12 text-center">
          <h3 className="text-sm font-semibold text-gray-900 dark:text-[#F3F4F6]">No execution records</h3>
          <p className="mt-1 text-xs text-gray-500 dark:text-[#9CA3AF]">
            {executions.length === 0
              ? 'Run a workflow from the builder or scheduler to inspect its logs here.'
              : 'No executions match the current search and filter criteria.'}
          </p>
        </div>
      ) : (
        <div className="rounded-[10px] border border-gray-200 dark:border-[#292C34] bg-white dark:bg-[#191B20] overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-gray-200 dark:border-[#292C34] text-[11px] uppercase tracking-wider text-gray-500 dark:text-[#6B7280] bg-gray-50/70 dark:bg-[#141519]">
                  <th className="py-2.5 px-4 font-medium">Status</th>
                  <th className="py-2.5 px-4 font-medium">Workflow</th>
                  <th className="py-2.5 px-4 font-medium">Start time</th>
                  <th className="py-2.5 px-4 font-medium text-right">Duration</th>
                  <th className="py-2.5 px-4 font-medium text-right">Nodes</th>
                  <th className="py-2.5 px-4 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-[#292C34]">
                {pageRows.map((exec) => (
                  <tr
                    key={exec.id}
                    onClick={() => {
                      setSelected(exec);
                      setDrawerTab('timeline');
                    }}
                    className="cursor-pointer hover:bg-gray-50 dark:hover:bg-[#202229]/60 transition-colors"
                  >
                    <td className="py-3 px-4 whitespace-nowrap">
                      <StatusText status={exec.status} />
                    </td>
                    <td className="py-3 px-4 min-w-[200px]">
                      <div className="font-medium text-gray-900 dark:text-[#F3F4F6]">{exec.workflowName}</div>
                      <div className="text-[11px] font-mono text-gray-400 dark:text-[#6B7280]">
                        {exec.id} · <span className="capitalize font-sans">{exec.triggerType}</span>
                      </div>
                    </td>
                    <td className="py-3 px-4 tabular-nums text-gray-500 dark:text-[#9CA3AF] whitespace-nowrap">
                      {new Date(exec.startedAt).toLocaleString()}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-gray-700 dark:text-[#F3F4F6] whitespace-nowrap">
                      {exec.durationMs}ms
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-gray-500 dark:text-[#9CA3AF] whitespace-nowrap">
                      {exec.executedNodeCount}/{exec.totalNodeCount}
                    </td>
                    <td className="py-3 px-4" onClick={(e) => e.stopPropagation()}>
                      <div className="flex items-center justify-end gap-1">
                        {exec.status === 'failed' && (
                          <button
                            type="button"
                            onClick={() => {
                              void api
                                .diagnoseExecution(exec.id)
                                .then(() => {
                                  pushToast({
                                    title: 'Repair proposal created',
                                    message: 'Review and approve the fix on the Self-Healing page.',
                                    level: 'info',
                                  });
                                  navigate('/repairs');
                                })
                                .catch((err) => {
                                  pushToast({
                                    title: 'Diagnosis failed',
                                    message: err instanceof Error ? err.message : 'Error',
                                    level: 'error',
                                  });
                                });
                            }}
                            title="Diagnose & Propose Repair"
                            aria-label={`Diagnose ${exec.id}`}
                            className="p-1.5 rounded-[6px] text-[#F59E0B] hover:bg-[#F59E0B]/10"
                          >
                            <Wrench className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setSelected(exec);
                            setDrawerTab('timeline');
                          }}
                          aria-label={`Inspect ${exec.id}`}
                          className="p-1.5 rounded-[6px] text-gray-500 dark:text-[#9CA3AF] hover:text-gray-900 dark:hover:text-[#F3F4F6] hover:bg-gray-100 dark:hover:bg-[#292C34]"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteOne(exec.id)}
                          aria-label={`Delete ${exec.id}`}
                          className="p-1.5 rounded-[6px] text-gray-500 dark:text-[#9CA3AF] hover:text-[#EF4444] hover:bg-[#EF4444]/10"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Pagination */}
          {filtered.length > PAGE_SIZE && (
            <div className="flex items-center justify-between px-4 py-2.5 border-t border-gray-200 dark:border-[#292C34] text-xs text-gray-500 dark:text-[#9CA3AF]">
              <span className="tabular-nums">
                Showing {(safePage - 1) * PAGE_SIZE + 1}–{Math.min(safePage * PAGE_SIZE, filtered.length)} of{' '}
                {filtered.length}
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  aria-label="Previous page"
                  className="p-1 rounded-[6px] border border-gray-200 dark:border-[#292C34] hover:bg-gray-50 dark:hover:bg-[#202229] disabled:opacity-40"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <span className="px-2 font-mono tabular-nums text-gray-700 dark:text-[#F3F4F6]">
                  {safePage} / {totalPages}
                </span>
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  aria-label="Next page"
                  className="p-1 rounded-[6px] border border-gray-200 dark:border-[#292C34] hover:bg-gray-50 dark:hover:bg-[#202229] disabled:opacity-40"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Detail Drawer */}
      {selected && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-black/60"
          role="dialog"
          aria-modal="true"
          aria-label="Execution details"
          onClick={() => setSelected(null)}
        >
          <div
            className="fl-enter w-full max-w-2xl bg-white dark:bg-[#141519] border-l border-gray-200 dark:border-[#292C34] flex flex-col h-full"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4 px-5 py-4 border-b border-gray-200 dark:border-[#292C34]">
              <div className="min-w-0">
                <h2 className="text-sm font-semibold text-gray-900 dark:text-[#F3F4F6] truncate">
                  {selected.workflowName}
                </h2>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-gray-500 dark:text-[#9CA3AF]">
                  <span className="font-mono text-[11px]">{selected.id}</span>
                  <span>·</span>
                  <StatusText status={selected.status} />
                  <span>·</span>
                  <span className="font-mono tabular-nums">{selected.durationMs}ms</span>
                  <span>·</span>
                  <span className="capitalize">{selected.triggerType}</span>
                </div>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => handleDeleteOne(selected.id)}
                  aria-label="Delete execution record"
                  className="p-1.5 rounded-[6px] text-gray-400 hover:text-[#EF4444] hover:bg-[#EF4444]/10"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setSelected(null)}
                  aria-label="Close execution details"
                  className="p-1.5 rounded-[6px] text-gray-400 hover:text-gray-900 dark:hover:text-[#F3F4F6] hover:bg-gray-100 dark:hover:bg-[#202229]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Drawer Tabs */}
            <div className="flex items-center gap-1 px-5 border-b border-gray-200 dark:border-[#292C34]">
              <button
                type="button"
                onClick={() => setDrawerTab('timeline')}
                className={`px-3 py-2.5 text-xs font-medium border-b-2 transition-colors ${
                  drawerTab === 'timeline'
                    ? 'border-[#8B7CFF] text-gray-900 dark:text-[#F3F4F6]'
                    : 'border-transparent text-gray-500 dark:text-[#9CA3AF] hover:text-gray-900 dark:hover:text-[#F3F4F6]'
                }`}
              >
                Timeline ({selected.nodeLogs.length})
              </button>
              <button
                type="button"
                onClick={() => setDrawerTab('logs')}
                className={`px-3 py-2.5 text-xs font-medium border-b-2 transition-colors ${
                  drawerTab === 'logs'
                    ? 'border-[#8B7CFF] text-gray-900 dark:text-[#F3F4F6]'
                    : 'border-transparent text-gray-500 dark:text-[#9CA3AF] hover:text-gray-900 dark:hover:text-[#F3F4F6]'
                }`}
              >
                Raw logs
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              {selected.error && (
                <div className="rounded-[10px] border border-[#EF4444]/30 bg-[#EF4444]/10 p-3.5 text-xs font-mono text-[#EF4444] break-words">
                  {selected.error}
                </div>
              )}

              {drawerTab === 'timeline' ? (
                selected.nodeLogs.length === 0 ? (
                  <p className="text-xs text-gray-500 dark:text-[#9CA3AF]">No node logs recorded.</p>
                ) : (
                  <div className="relative space-y-3 pl-5 before:absolute before:left-[7px] before:top-2 before:bottom-2 before:w-px before:bg-gray-200 dark:before:bg-[#292C34]">
                    {selected.nodeLogs.map((log, i) => {
                      const dotColor =
                        log.status === 'success'
                          ? 'bg-[#22C55E]'
                          : log.status === 'failed'
                            ? 'bg-[#EF4444]'
                            : log.status === 'running'
                              ? 'bg-[#6C8CFF]'
                              : 'bg-gray-400 dark:bg-[#6B7280]';
                      return (
                        <div
                          key={`${log.nodeId}-${i}`}
                          className="relative rounded-[10px] border border-gray-200 dark:border-[#292C34] bg-white dark:bg-[#191B20] p-4 space-y-3"
                        >
                          <span
                            className={`absolute -left-[22px] top-5 h-2.5 w-2.5 rounded-full ring-4 ring-white dark:ring-[#141519] ${dotColor}`}
                            aria-hidden="true"
                          />
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <div className="text-xs font-semibold text-gray-900 dark:text-[#F3F4F6]">
                                {log.nodeLabel}
                              </div>
                              <div className="text-[11px] font-mono text-gray-400 dark:text-[#6B7280]">
                                {log.nodeId} · {log.nodeType}
                              </div>
                            </div>
                            <div className="flex items-center gap-3 shrink-0">
                              <StatusText status={log.status} />
                              <span className="text-[11px] font-mono tabular-nums text-gray-500 dark:text-[#9CA3AF]">
                                {log.durationMs}ms
                              </span>
                            </div>
                          </div>

                          {log.error && (
                            <div className="rounded-[6px] bg-[#EF4444]/10 border border-[#EF4444]/25 px-2.5 py-2 text-[11px] font-mono text-[#EF4444] break-words">
                              {log.error}
                            </div>
                          )}

                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                            <div>
                              <div className="flex items-center justify-between mb-1">
                                <span className="text-[11px] font-medium text-gray-500 dark:text-[#9CA3AF]">
                                  Input
                                </span>
                                <button
                                  type="button"
                                  onClick={() => handleCopyJson(`${i}-in`, log.input)}
                                  className="inline-flex items-center gap-1 text-[10px] text-gray-400 hover:text-gray-700 dark:hover:text-[#F3F4F6]"
                                >
                                  {copiedKey === `${i}-in` ? (
                                    <Check className="w-3 h-3 text-[#22C55E]" />
                                  ) : (
                                    <Copy className="w-3 h-3" />
                                  )}
                                  {copiedKey === `${i}-in` ? 'Copied' : 'Copy'}
                                </button>
                              </div>
                              <pre className="rounded-[6px] bg-gray-50 dark:bg-[#101114] border border-gray-100 dark:border-[#292C34] p-2.5 text-[11px] font-mono text-gray-800 dark:text-[#F3F4F6] overflow-x-auto max-h-40">
                                {JSON.stringify(log.input, null, 2)}
                              </pre>
                            </div>
                            <div>
                              <div className="flex items-center justify-between mb-1">
                                <span className="text-[11px] font-medium text-gray-500 dark:text-[#9CA3AF]">
                                  Output
                                </span>
                                <button
                                  type="button"
                                  onClick={() => handleCopyJson(`${i}-out`, log.output)}
                                  className="inline-flex items-center gap-1 text-[10px] text-gray-400 hover:text-gray-700 dark:hover:text-[#F3F4F6]"
                                >
                                  {copiedKey === `${i}-out` ? (
                                    <Check className="w-3 h-3 text-[#22C55E]" />
                                  ) : (
                                    <Copy className="w-3 h-3" />
                                  )}
                                  {copiedKey === `${i}-out` ? 'Copied' : 'Copy'}
                                </button>
                              </div>
                              <pre className="rounded-[6px] bg-gray-50 dark:bg-[#101114] border border-gray-100 dark:border-[#292C34] p-2.5 text-[11px] font-mono text-gray-800 dark:text-[#F3F4F6] overflow-x-auto max-h-40">
                                {JSON.stringify(log.output, null, 2)}
                              </pre>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )
              ) : (
                <pre className="rounded-[10px] border border-gray-200 dark:border-[#292C34] bg-gray-50 dark:bg-[#101114] p-4 text-[11px] font-mono text-gray-800 dark:text-[#F3F4F6] overflow-x-auto leading-relaxed">
                  {selected.nodeLogs
                    .map(
                      (log) =>
                        `[${new Date(log.startedAt).toISOString()}] ${log.status.toUpperCase()} ${log.nodeLabel} (${log.nodeType}) — ${log.durationMs}ms${log.error ? `\n  ERROR: ${log.error}` : ''}`
                    )
                    .join('\n') || 'No log lines recorded.'}
                </pre>
              )}
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={clearConfirmOpen}
        title="Clear all execution history?"
        description="This permanently removes all saved execution logs from SQLite. Workflows and schedules are not affected."
        confirmLabel="Clear all"
        danger
        onConfirm={handleClearAll}
        onCancel={() => setClearConfirmOpen(false)}
      />
    </div>
  );
}
