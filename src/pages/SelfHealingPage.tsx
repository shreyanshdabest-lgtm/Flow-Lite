import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  History,
  KeyRound,
  RotateCcw,
  ShieldCheck,
  Wrench,
  XCircle,
} from 'lucide-react';
import type { RepairRecord, WorkflowVersion } from '../../shared/types';
import { api } from '../services/api';
import { useAppStore } from '../stores/useAppStore';

export function SelfHealingPage() {
  const { workflows, repairs, refreshRepairs, refreshWorkflows, pushToast } = useAppStore();
  const [selectedWorkflowId, setSelectedWorkflowId] = useState<string>('');
  const [versions, setVersions] = useState<WorkflowVersion[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    void refreshRepairs();
  }, [refreshRepairs]);

  useEffect(() => {
    if (!selectedWorkflowId && workflows.length > 0) {
      const repairWf = repairs.find((r) => workflows.some((w) => w.id === r.workflowId));
      setSelectedWorkflowId(repairWf?.workflowId || workflows[0].id);
    }
  }, [workflows, repairs, selectedWorkflowId]);

  useEffect(() => {
    if (!selectedWorkflowId) {
      setVersions([]);
      return;
    }
    void api
      .listWorkflowVersions(selectedWorkflowId)
      .then(setVersions)
      .catch(() => setVersions([]));
  }, [selectedWorkflowId, repairs]);

  const handleApply = async (repair: RepairRecord) => {
    setBusyId(repair.id);
    try {
      const res = await api.applyRepair(repair.id);
      await refreshRepairs();
      await refreshWorkflows();
      const vers = await api.listWorkflowVersions(repair.workflowId);
      setVersions(vers);
      setSelectedWorkflowId(repair.workflowId);
      pushToast({
        title: 'Repair applied',
        message: `Backed up previous state (${res.versionId.slice(0, 8)}) and updated "${res.workflow.name}".`,
        level: 'success',
      });
    } catch (err) {
      pushToast({
        title: 'Could not apply repair',
        message: err instanceof Error ? err.message : 'Unknown error',
        level: 'error',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleReject = async (repair: RepairRecord) => {
    setBusyId(repair.id);
    try {
      await api.rejectRepair(repair.id);
      await refreshRepairs();
      pushToast({ title: 'Repair dismissed', message: 'Active workflow was left untouched.', level: 'info' });
    } catch (err) {
      pushToast({
        title: 'Action failed',
        message: err instanceof Error ? err.message : 'Unknown error',
        level: 'error',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleRollback = async (version: WorkflowVersion) => {
    setBusyId(version.id);
    try {
      const restored = await api.rollbackWorkflow(version.workflowId, version.id);
      await refreshWorkflows();
      const vers = await api.listWorkflowVersions(version.workflowId);
      setVersions(vers);
      pushToast({
        title: `Rolled back to v${version.versionNum}`,
        message: `"${restored.name}" restored cleanly.`,
        level: 'success',
      });
    } catch (err) {
      pushToast({
        title: 'Rollback failed',
        message: err instanceof Error ? err.message : 'Unknown error',
        level: 'error',
      });
    } finally {
      setBusyId(null);
    }
  };

  const pendingCount = repairs.filter((r) => r.status === 'pending_approval').length;

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
            <Wrench className="w-4 h-4 text-[#8B7CFF]" />
            Self-Healing Repairs
          </h1>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
            Every failure is classified, dry-run tested, and queued for your explicit approval. Active workflows are never silently modified.
          </p>
        </div>
        <div className="text-xs font-medium tabular-nums text-zinc-600 dark:text-zinc-300">
          {pendingCount > 0 ? (
            <span className="text-[#D97706] dark:text-[#F59E0B]">{pendingCount} pending approval</span>
          ) : (
            <span className="text-[#16A34A] dark:text-[#22C55E]">All clear</span>
          )}
        </div>
      </div>

      {/* Repair Queue */}
      <div className="space-y-3">
        {repairs.length === 0 ? (
          <div className="rounded-[10px] border border-[#E5E7EB] dark:border-[#292C34] bg-white dark:bg-[#191B20] p-8 text-center">
            <ShieldCheck className="w-8 h-8 text-[#22C55E] mx-auto mb-2 opacity-80" />
            <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
              No repair proposals right now
            </p>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
              When a workflow execution fails, FlowLite automatically diagnoses the node and queues a safe repair candidate here.
            </p>
          </div>
        ) : (
          repairs.map((repair) => (
            <div
              key={repair.id}
              className="rounded-[10px] border border-[#E5E7EB] dark:border-[#292C34] bg-white dark:bg-[#191B20] p-4 space-y-3"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                      {repair.workflowName}
                    </span>
                    <span className="text-xs text-zinc-400" aria-hidden="true">→</span>
                    <span className="text-xs font-mono text-zinc-600 dark:text-zinc-300">
                      {repair.failingNodeLabel}
                    </span>
                    <span className="text-zinc-300 dark:text-zinc-600" aria-hidden="true">·</span>
                    <span
                      className={`text-[11px] font-medium capitalize ${
                        repair.status === 'pending_approval'
                          ? 'text-[#D97706] dark:text-[#F59E0B]'
                          : repair.status === 'approved'
                          ? 'text-[#16A34A] dark:text-[#22C55E]'
                          : 'text-zinc-500 dark:text-zinc-400'
                      }`}
                    >
                      {repair.status.replace(/_/g, ' ')}
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-zinc-500 font-mono">
                    <span>{repair.errorCategory}</span>
                    <span aria-hidden="true">·</span>
                    <span>{repair.retryable ? 'retryable (backoff)' : 'permanent'}</span>
                    <span aria-hidden="true">·</span>
                    <span>{repair.source}</span>
                  </div>
                </div>
                <span className="text-[11px] text-zinc-400 font-mono tabular-nums whitespace-nowrap">
                  {new Date(repair.createdAt).toLocaleString()}
                </span>
              </div>

              <div className="rounded-[6px] bg-[#EF4444]/10 border border-[#EF4444]/25 px-3 py-2 text-xs font-mono text-[#EF4444]">
                {repair.rawError}
              </div>

              <p className="text-xs text-zinc-700 dark:text-zinc-300">{repair.explanation}</p>

              {repair.probableCauses.length > 0 && (
                <ul className="text-xs text-zinc-500 dark:text-zinc-400 list-disc pl-5 space-y-0.5">
                  {repair.probableCauses.map((c, i) => (
                    <li key={i}>{c}</li>
                  ))}
                </ul>
              )}

              {/* Proposed Patch Diff */}
              {repair.proposedPatches.length > 0 && (
                <div>
                  <div className="text-[11px] font-medium text-zinc-500 mb-1">
                    Proposed Patch ({repair.proposedPatches.length})
                  </div>
                  <pre className="rounded-[6px] bg-[#F7F8FA] dark:bg-[#101114] border border-[#E5E7EB] dark:border-[#292C34] p-2.5 text-[11px] font-mono overflow-auto max-h-36 text-zinc-800 dark:text-zinc-200">
                    {JSON.stringify(repair.proposedPatches, null, 2)}
                  </pre>
                </div>
              )}

              {/* Safe Test Simulation Result */}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#E5E7EB] dark:border-[#292C34]">
                <div className="flex items-center gap-2 text-xs">
                  {repair.safeTest.passed ? (
                    <CheckCircle2 className="w-4 h-4 text-[#22C55E]" />
                  ) : repair.proposedPatches.length === 0 ? (
                    <AlertTriangle className="w-4 h-4 text-[#F59E0B]" />
                  ) : (
                    <XCircle className="w-4 h-4 text-[#EF4444]" />
                  )}
                  <span className="text-zinc-600 dark:text-zinc-300">{repair.safeTest.summary}</span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Link
                    to={`/workflows/${repair.workflowId}`}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-[6px] border border-[#E5E7EB] dark:border-[#292C34] text-xs font-medium text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-[#202229] whitespace-nowrap"
                  >
                    Open workflow
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </Link>
                  {repair.errorCategory === 'auth_error' && (
                    <Link
                      to="/integrations"
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-[6px] border border-[#8B7CFF]/40 text-xs font-medium text-[#6D5DF6] dark:text-[#8B7CFF] hover:bg-[#8B7CFF]/10 whitespace-nowrap"
                    >
                      <KeyRound className="w-3.5 h-3.5" />
                      Configure in Integrations
                    </Link>
                  )}
                  {repair.status === 'pending_approval' && (
                    <>
                      <button
                        type="button"
                        disabled={busyId === repair.id}
                        onClick={() => handleReject(repair)}
                        className="px-3 py-1.5 rounded-[6px] border border-[#E5E7EB] dark:border-[#292C34] text-xs text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-[#202229] whitespace-nowrap"
                      >
                        Reject
                      </button>
                      {repair.proposedPatches.length > 0 && (
                        <button
                          type="button"
                          disabled={busyId === repair.id}
                          onClick={() => handleApply(repair)}
                          className="px-3 py-1.5 rounded-[6px] bg-[#8B7CFF] hover:bg-[#7b6bff] text-xs font-medium text-white whitespace-nowrap"
                        >
                          Approve & Apply
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Workflow Version History & Rollback */}
      <div className="rounded-[10px] border border-[#E5E7EB] dark:border-[#292C34] bg-white dark:bg-[#191B20] overflow-hidden">
        <div className="px-4 py-3 border-b border-[#E5E7EB] dark:border-[#292C34] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            <History className="w-4 h-4 text-[#6C8CFF]" />
            Workflow Version History & Rollback
          </div>
          <select
            aria-label="Select workflow for version history"
            value={selectedWorkflowId}
            onChange={(e) => setSelectedWorkflowId(e.target.value)}
            className="rounded-[6px] border border-[#E5E7EB] dark:border-[#292C34] bg-[#F7F8FA] dark:bg-[#101114] px-2.5 py-1.5 text-xs text-zinc-900 dark:text-zinc-100"
          >
            {workflows.map((wf) => (
              <option key={wf.id} value={wf.id}>
                {wf.name}
              </option>
            ))}
          </select>
        </div>
        {versions.length === 0 ? (
          <div className="p-6 text-xs text-zinc-500 dark:text-zinc-400 text-center">
            No version snapshots recorded yet for this workflow. Snapshots are created automatically whenever a repair is approved or rolled back.
          </div>
        ) : (
          <div className="divide-y divide-[#E5E7EB] dark:divide-[#292C34]">
            {versions.map((ver) => (
              <div
                key={ver.id}
                className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-medium text-zinc-900 dark:text-zinc-100">
                    v{ver.versionNum} — {ver.reason}
                  </div>
                  <div className="text-[11px] font-mono text-zinc-500 mt-0.5">
                    {ver.nodes.length} nodes · {ver.edges.length} edges · {new Date(ver.createdAt).toLocaleString()}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={busyId === ver.id}
                  onClick={() => handleRollback(ver)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-[6px] border border-[#E5E7EB] dark:border-[#292C34] hover:bg-zinc-100 dark:hover:bg-[#202229] text-zinc-700 dark:text-zinc-200"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Rollback
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
