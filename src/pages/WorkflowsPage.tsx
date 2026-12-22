import { useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Copy, Download, Play, Plus, Trash2, Upload } from 'lucide-react';
import type { Workflow } from '../../shared/types';
import { api } from '../services/api';
import { useAppStore } from '../stores/useAppStore';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { Switch } from '../components/Switch';

export function WorkflowsPage() {
  const navigate = useNavigate();
  const { workflows, searchQuery, refreshWorkflows, refreshDashboard, pushToast } = useAppStore();
  const [filter, setFilter] = useState<'all' | 'active' | 'paused'>('all');
  const [deleteTarget, setDeleteTarget] = useState<Workflow | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return workflows.filter((w) => {
      if (filter === 'active' && !w.isActive) return false;
      if (filter === 'paused' && w.isActive) return false;
      if (q && !w.name.toLowerCase().includes(q) && !w.description.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [workflows, filter, searchQuery]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    try {
      const wf = await api.createWorkflow({
        name: newName.trim(),
        description: newDesc.trim(),
        nodes: [
          {
            id: 'trig-1',
            type: 'flowNode',
            position: { x: 80, y: 160 },
            data: {
              nodeType: 'trigger.manual',
              label: 'Manual Trigger',
              description: 'Start workflow manually',
              config: { payload: '{"message":"Hello FlowLite"}' },
            },
          },
        ],
        edges: [],
      });
      await refreshWorkflows();
      await refreshDashboard();
      setCreateOpen(false);
      setNewName('');
      setNewDesc('');
      navigate(`/workflows/${wf.id}`);
    } catch (err) {
      pushToast({
        title: 'Create failed',
        message: err instanceof Error ? err.message : 'Unknown error',
        level: 'error',
      });
    }
  };

  const handleRun = async (wf: Workflow) => {
    try {
      const exec = await api.runWorkflow(wf.id);
      await refreshDashboard();
      pushToast({
        title: `${wf.name}: ${exec.status}`,
        message: `${exec.executedNodeCount}/${exec.totalNodeCount} nodes in ${exec.durationMs}ms`,
        level: exec.status === 'success' ? 'success' : 'error',
      });
    } catch (err) {
      pushToast({
        title: 'Run failed',
        message: err instanceof Error ? err.message : 'Unknown error',
        level: 'error',
      });
    }
  };

  const handleToggle = async (wf: Workflow) => {
    await api.updateWorkflow(wf.id, { isActive: !wf.isActive });
    await refreshWorkflows();
    await refreshDashboard();
  };

  const handleDuplicate = async (wf: Workflow) => {
    await api.createWorkflow({
      name: `${wf.name} (Copy)`,
      description: wf.description,
      tags: wf.tags,
      nodes: JSON.parse(JSON.stringify(wf.nodes)),
      edges: JSON.parse(JSON.stringify(wf.edges)),
    });
    await refreshWorkflows();
    await refreshDashboard();
    pushToast({ title: 'Workflow duplicated', level: 'success' });
  };

  const handleExport = (wf: Workflow) => {
    const blob = new Blob([JSON.stringify(wf, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${wf.name.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'workflow'}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      if (!parsed.name || !Array.isArray(parsed.nodes) || !Array.isArray(parsed.edges)) {
        throw new Error('Invalid workflow JSON format.');
      }
      const created = await api.createWorkflow({
        name: String(parsed.name),
        description: String(parsed.description || ''),
        tags: Array.isArray(parsed.tags) ? parsed.tags : [],
        nodes: parsed.nodes,
        edges: parsed.edges,
      });
      await refreshWorkflows();
      await refreshDashboard();
      pushToast({ title: 'Workflow imported', message: created.name, level: 'success' });
    } catch (err) {
      pushToast({
        title: 'Import failed',
        message: err instanceof Error ? err.message : 'Invalid JSON file',
        level: 'error',
      });
    } finally {
      e.target.value = '';
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    await api.deleteWorkflow(deleteTarget.id);
    setDeleteTarget(null);
    await refreshWorkflows();
    await refreshDashboard();
    pushToast({ title: 'Workflow deleted', level: 'info' });
  };

  return (
    <div className="max-w-7xl mx-auto space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-1 rounded-[8px] border border-[#E5E7EB] dark:border-[#292C34] bg-white dark:bg-[#141519] p-1">
          {(['all', 'active', 'paused'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setFilter(tab)}
              className={`px-3 py-1 text-xs font-medium rounded-[5px] capitalize transition-colors ${
                filter === tab
                  ? 'bg-[#F1F3F6] dark:bg-[#202229] text-[#111827] dark:text-[#F3F4F6]'
                  : 'text-[#6B7280] hover:text-[#111827] dark:hover:text-[#F3F4F6]'
              }`}
            >
              {tab}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <input ref={fileInputRef} type="file" accept=".json,application/json" onChange={handleImportFile} className="hidden" />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-[6px] border border-[#E5E7EB] dark:border-[#292C34] bg-white dark:bg-[#191B20] px-3 py-2 text-xs font-medium text-[#374151] dark:text-[#E5E7EB] hover:bg-[#F1F3F6] dark:hover:bg-[#202229] whitespace-nowrap"
          >
            <Upload className="w-3.5 h-3.5" aria-hidden="true" />
            Import JSON
          </button>
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-[6px] bg-[#8B7CFF] hover:bg-[#7B6BFF] px-3.5 py-2 text-xs font-medium text-white whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            Create workflow
          </button>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-[10px] border border-[#E5E7EB] dark:border-[#292C34] bg-white dark:bg-[#191B20] p-12 text-center">
          <h3 className="text-sm font-semibold text-[#111827] dark:text-[#F3F4F6]">No workflows match</h3>
          <p className="mt-1 text-xs text-[#6B7280]">
            Create a new automation from scratch or import one of the ready-to-run templates.
          </p>
          <div className="mt-5 flex items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => navigate('/templates')}
              className="rounded-[6px] border border-[#E5E7EB] dark:border-[#292C34] px-3.5 py-2 text-xs font-medium text-[#374151] dark:text-[#E5E7EB] hover:bg-[#F1F3F6] dark:hover:bg-[#202229]"
            >
              Browse templates
            </button>
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="rounded-[6px] bg-[#8B7CFF] hover:bg-[#7B6BFF] px-3.5 py-2 text-xs font-medium text-white"
            >
              Create workflow
            </button>
          </div>
        </div>
      ) : (
        <div className="rounded-[10px] border border-[#E5E7EB] dark:border-[#292C34] bg-white dark:bg-[#191B20] overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[#E5E7EB] dark:border-[#292C34] text-[#6B7280]">
                <th className="py-3 px-4 font-medium">Workflow</th>
                <th className="py-3 px-4 font-medium">Steps</th>
                <th className="py-3 px-4 font-medium">Active</th>
                <th className="py-3 px-4 font-medium">Last updated</th>
                <th className="py-3 px-4 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F3F4F6] dark:divide-[#292C34]">
              {filtered.map((wf) => (
                <tr key={wf.id} className="hover:bg-[#F7F8FA] dark:hover:bg-[#202229]/60 transition-colors">
                  <td className="py-3 px-4">
                    <button
                      type="button"
                      onClick={() => navigate(`/workflows/${wf.id}`)}
                      className="text-left group"
                    >
                      <div className="text-[13px] font-medium text-[#111827] dark:text-[#F3F4F6] group-hover:text-[#8B7CFF] transition-colors">
                        {wf.name}
                      </div>
                      {wf.description && (
                        <div className="text-[11px] text-[#6B7280] line-clamp-1 max-w-md">{wf.description}</div>
                      )}
                    </button>
                  </td>
                  <td className="py-3 px-4 font-mono tabular-nums text-[#6B7280]">{wf.nodes.length}</td>
                  <td className="py-3 px-4">
                    <Switch
                      checked={wf.isActive}
                      label={`Toggle ${wf.name}`}
                      onChange={() => handleToggle(wf)}
                    />
                  </td>
                  <td className="py-3 px-4 text-[#6B7280] tabular-nums whitespace-nowrap">
                    {new Date(wf.updatedAt).toLocaleString()}
                  </td>
                  <td className="py-3 px-4">
                    <div className="flex items-center justify-end gap-1">
                      <button
                        type="button"
                        onClick={() => handleRun(wf)}
                        aria-label={`Run ${wf.name}`}
                        title="Execute now"
                        className="p-1.5 rounded-[6px] text-[#8B7CFF] hover:bg-[#8B7CFF]/12"
                      >
                        <Play className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDuplicate(wf)}
                        aria-label={`Duplicate ${wf.name}`}
                        title="Duplicate"
                        className="p-1.5 rounded-[6px] text-[#6B7280] hover:bg-[#F1F3F6] dark:hover:bg-[#292C34]"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleExport(wf)}
                        aria-label={`Export ${wf.name}`}
                        title="Export JSON"
                        className="p-1.5 rounded-[6px] text-[#6B7280] hover:bg-[#F1F3F6] dark:hover:bg-[#292C34]"
                      >
                        <Download className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(wf)}
                        aria-label={`Delete ${wf.name}`}
                        title="Delete"
                        className="p-1.5 rounded-[6px] text-[#EF4444] hover:bg-[#EF4444]/10"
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
      )}

      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4" role="dialog" aria-modal="true" onClick={() => setCreateOpen(false)}>
          <form
            onSubmit={handleCreate}
            onClick={(e) => e.stopPropagation()}
            className="fl-enter w-full max-w-md rounded-[14px] border border-[#E5E7EB] dark:border-[#292C34] bg-white dark:bg-[#191B20] p-6 space-y-4"
          >
            <h2 className="text-[15px] font-semibold text-[#111827] dark:text-[#F3F4F6]">Create new workflow</h2>
            <label className="block space-y-1">
              <span className="text-xs font-medium text-[#374151] dark:text-[#D1D5DB]">Name</span>
              <input
                type="text"
                required
                autoFocus
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Daily Report Automation"
                className="w-full rounded-[6px] border border-[#E5E7EB] dark:border-[#292C34] bg-[#F7F8FA] dark:bg-[#101114] px-3 py-2 text-xs"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-medium text-[#374151] dark:text-[#D1D5DB]">Description</span>
              <textarea
                rows={3}
                value={newDesc}
                onChange={(e) => setNewDesc(e.target.value)}
                placeholder="Describe what this workflow automates..."
                className="w-full rounded-[6px] border border-[#E5E7EB] dark:border-[#292C34] bg-[#F7F8FA] dark:bg-[#101114] px-3 py-2 text-xs"
              />
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="px-3.5 py-2 text-xs font-medium rounded-[6px] border border-[#E5E7EB] dark:border-[#292C34]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-3.5 py-2 text-xs font-medium rounded-[6px] text-white bg-[#8B7CFF] hover:bg-[#7B6BFF]"
              >
                Create & open
              </button>
            </div>
          </form>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete workflow?"
        description={`"${deleteTarget?.name}" will be permanently deleted along with its schedules.`}
        confirmLabel="Delete"
        danger
        onConfirm={confirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
