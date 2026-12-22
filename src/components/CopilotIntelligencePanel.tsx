import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  FlaskConical,
  KeyRound,
  Loader2,
  Monitor,
  Play,
  Wrench,
  XCircle,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import type {
  BuilderAgentState,
  CopilotStage,
  ParallelBuildResult,
  RepairRecord,
  SimulationResult,
} from '../../shared/types';
import { useAppStore } from '../stores/useAppStore';

const PIPELINE_STEPS: { key: CopilotStage; label: string }[] = [
  { key: 'speak', label: 'Speak' },
  { key: 'plan', label: 'Plan' },
  { key: 'build', label: 'Build Parallel' },
  { key: 'simulate', label: 'Simulate' },
  { key: 'approve', label: 'Approve' },
  { key: 'execute', label: 'Execute' },
  { key: 'monitor', label: 'Monitor' },
  { key: 'repair', label: 'Repair' },
];

interface CopilotIntelligencePanelProps {
  activeStage: CopilotStage;
  agents: BuilderAgentState[];
  lastBuild: ParallelBuildResult | null;
  lastSimulation: SimulationResult | null;
  latestRepair: RepairRecord | null;
  building: boolean;
  canBuild: boolean;
  canSimulate: boolean;
  onRunParallelBuild: () => void;
  onOpenSimulator: () => void;
  onApproveAndRun: () => void;
  onApplyRepair?: (repairId: string) => void;
}

export function CopilotIntelligencePanel({
  activeStage,
  agents,
  lastBuild,
  lastSimulation,
  latestRepair,
  building,
  canBuild,
  canSimulate,
  onRunParallelBuild,
  onOpenSimulator,
  onApproveAndRun,
  onApplyRepair,
}: CopilotIntelligencePanelProps) {
  const { desktopStatus, settings, integrations, apiKeys } = useAppStore();
  const stageIdx = PIPELINE_STEPS.findIndex((s) => s.key === activeStage);
  const connectedAppCount = integrations.filter(
    (c) => c.enabled && (Object.values(c.hasSecrets ?? {}).some(Boolean) || c.lastTestStatus === 'ok')
  ).length;

  const statusBadge = (status: BuilderAgentState['status']) => {
    switch (status) {
      case 'running':
        return <Loader2 className="w-3.5 h-3.5 animate-spin text-[#8B7CFF] shrink-0" />;
      case 'completed':
        return <CheckCircle2 className="w-3.5 h-3.5 text-[#22C55E] shrink-0" />;
      case 'failed':
        return <XCircle className="w-3.5 h-3.5 text-[#EF4444] shrink-0" />;
      case 'skipped':
        return <span className="text-[10px] text-zinc-400 font-mono">skip</span>;
      default:
        return <span className="w-2 h-2 rounded-full bg-zinc-400/50 shrink-0" />;
    }
  };

  return (
    <div className="border-t border-[#E5E7EB] dark:border-[#292C34] bg-[#F7F8FA] dark:bg-[#141519] px-4 py-3 space-y-3">
      {/* Unified Pipeline Stepper */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
          {PIPELINE_STEPS.map((step, i) => {
            const done = i < stageIdx;
            const current = i === stageIdx;
            return (
              <div key={step.key} className="flex items-center gap-1.5">
                <span
                  className={`text-[11px] whitespace-nowrap transition-colors ${
                    current
                      ? 'bg-[#6D5DF6] dark:bg-[#8B7CFF] text-white font-semibold px-2 py-0.5 rounded-[5px]'
                      : done
                      ? 'text-[#16A34A] dark:text-[#22C55E] font-medium'
                      : 'text-[#6B7280]'
                  }`}
                >
                  {step.label}
                </span>
                {i < PIPELINE_STEPS.length - 1 && (
                  <span className="text-[#9CA3AF]/60 text-[10px]" aria-hidden="true">→</span>
                )}
              </div>
            );
          })}
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <Link
            to="/integrations"
            className="inline-flex items-center gap-1.5 text-[11px] tabular-nums whitespace-nowrap text-[#4B5563] dark:text-[#9CA3AF] hover:text-[#111827] dark:hover:text-[#F3F4F6] transition-colors"
            title="Manage connected apps and Vault API keys"
          >
            <KeyRound className="w-3 h-3 shrink-0 text-[#8B7CFF]" />
            <span>
              {connectedAppCount} app{connectedAppCount === 1 ? '' : 's'} · {apiKeys.length} key{apiKeys.length === 1 ? '' : 's'}
            </span>
          </Link>
          <span className="text-[#D1D5DB] dark:text-[#292C34]" aria-hidden="true">·</span>
          <Link
            to="/desktop-agent"
            className="inline-flex items-center gap-1.5 text-[11px] whitespace-nowrap text-[#4B5563] dark:text-[#9CA3AF] hover:text-[#111827] dark:hover:text-[#F3F4F6] transition-colors"
            title="Windows Desktop Agent status"
          >
            <Monitor className="w-3 h-3 shrink-0" />
            <span
              className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                desktopStatus?.connected ? 'bg-[#22C55E]' : 'bg-zinc-400'
              }`}
            />
            {desktopStatus?.state ?? 'disconnected'}
          </Link>
          <span className="text-[#D1D5DB] dark:text-[#292C34] hidden sm:inline" aria-hidden="true">·</span>
          <span className="text-[11px] font-mono whitespace-nowrap text-[#6B7280] hidden sm:inline">
            {settings?.aiProvider === 'deterministic' ? 'local-deterministic' : settings?.aiModel || 'gemini-3.5-flash-lite'}
          </span>
        </div>
      </div>

      {/* Action Bar */}
      <div className="relative z-10 isolate flex flex-wrap items-center gap-2.5">
        <button
          type="button"
          disabled={building || !canBuild}
          onClick={onRunParallelBuild}
          className="inline-flex h-8 items-center gap-1.5 shrink-0 whitespace-nowrap rounded-[6px] bg-[#6D5DF6] dark:bg-[#8B7CFF] hover:bg-[#5B4CE6] dark:hover:bg-[#7b6bff] disabled:opacity-50 px-3 text-xs font-medium text-white transition-colors"
        >
          {building ? <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" /> : <Cpu className="w-3.5 h-3.5 shrink-0" />}
          <span>{building ? 'Agents Running in Parallel…' : 'Build in Parallel (5 Agents)'}</span>
        </button>

        <button
          type="button"
          disabled={!canSimulate}
          onClick={onOpenSimulator}
          className="inline-flex h-8 items-center gap-1.5 shrink-0 whitespace-nowrap rounded-[6px] border border-[#E5E7EB] dark:border-[#292C34] bg-white dark:bg-[#191B20] hover:bg-zinc-50 dark:hover:bg-[#202229] disabled:opacity-50 px-3 text-xs font-medium text-zinc-800 dark:text-zinc-200 transition-colors"
        >
          <FlaskConical className="w-3.5 h-3.5 text-[#6C8CFF] shrink-0" />
          <span>Simulate (Safe Dry-Run)</span>
        </button>

        <button
          type="button"
          disabled={!canSimulate}
          onClick={onApproveAndRun}
          className="inline-flex h-8 items-center gap-1.5 shrink-0 whitespace-nowrap rounded-[6px] border border-[#22C55E]/40 bg-[#ECFDF3] dark:bg-[#13261B] hover:bg-[#DCFCE7] dark:hover:bg-[#173323] disabled:opacity-50 px-3 text-xs font-medium text-[#15803D] dark:text-[#4ADE80] transition-colors"
        >
          <Play className="w-3.5 h-3.5 shrink-0" />
          <span>Approve & Execute</span>
        </button>

        {lastSimulation && (
          <span className="text-[11px] font-mono whitespace-nowrap text-zinc-500">
            Last sim: <strong className={lastSimulation.status === 'failed' ? 'text-[#EF4444]' : lastSimulation.status === 'warning' ? 'text-[#F59E0B]' : 'text-[#22C55E]'}>{lastSimulation.status}</strong> ({lastSimulation.blockedSideEffects.length} blocked)
          </span>
        )}
      </div>

      {/* Live 5-Agent Parallel Builder Strip */}
      {agents.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
          {agents.map((agent) => (
            <div
              key={agent.role}
              className="rounded-[6px] border border-[#E5E7EB] dark:border-[#292C34] bg-white dark:bg-[#191B20] p-2.5 space-y-1 min-w-0"
            >
              <div className="flex items-center justify-between gap-1.5">
                <span className="text-[11px] font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                  {agent.label}
                </span>
                {statusBadge(agent.status)}
              </div>
              <p className="text-[10px] text-zinc-500 dark:text-zinc-400 line-clamp-2">
                {agent.message}
              </p>
              <div className="flex items-center justify-between text-[10px] font-mono text-zinc-400 pt-0.5">
                <span>{agent.patchCount} patch</span>
                <span>{agent.durationMs !== undefined ? `${agent.durationMs}ms` : '—'}</span>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Conflict Resolution Notice */}
      {lastBuild && lastBuild.conflicts.length > 0 && (
        <div className="rounded-[6px] border border-[#F59E0B]/30 bg-[#F59E0B]/10 px-3 py-2 text-[11px] text-[#F59E0B] flex items-start gap-2">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <strong>{lastBuild.conflicts.length} merge conflict(s) resolved safely:</strong>
            {lastBuild.conflicts.slice(0, 3).map((c) => (
              <div key={c.id} className="text-zinc-700 dark:text-zinc-300">
                {c.resolution}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Inline Self-Healing Proposal */}
      {latestRepair && latestRepair.status === 'pending_approval' && (
        <div className="rounded-[6px] border border-[#EF4444]/35 bg-[#EF4444]/10 px-3 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-start gap-2 min-w-0">
            <Wrench className="w-4 h-4 text-[#EF4444] shrink-0 mt-0.5" />
            <div className="min-w-0">
              <div className="font-semibold text-[#EF4444]">
                Repair proposal ready for "{latestRepair.failingNodeLabel}"
              </div>
              <div className="text-[11px] text-zinc-600 dark:text-zinc-300 truncate">
                {latestRepair.explanation}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Link
              to="/repairs"
              className="px-2.5 py-1 rounded-[6px] border border-[#E5E7EB] dark:border-[#292C34] bg-white dark:bg-[#191B20] text-[11px] text-zinc-700 dark:text-zinc-200"
            >
              Inspect
            </Link>
            {latestRepair.proposedPatches.length > 0 && onApplyRepair && (
              <button
                type="button"
                onClick={() => onApplyRepair(latestRepair.id)}
                className="px-2.5 py-1 rounded-[6px] bg-[#8B7CFF] text-white text-[11px] font-medium"
              >
                Approve & Apply
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
