import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FlaskConical,
  Play,
  ShieldCheck,
  X,
  XCircle,
} from 'lucide-react';
import type { SimulationResult, WorkflowEdge, WorkflowNode } from '../../shared/types';
import { api } from '../services/api';

interface SimulatorDrawerProps {
  open: boolean;
  onClose: () => void;
  workflowId?: string;
  workflowName: string;
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  selectedNodeId?: string | null;
  onResult?: (result: SimulationResult) => void;
}

const SAMPLE_PRESETS: Record<string, Record<string, unknown>> = {
  'High count (true branch)': { message: 'Invoice batch ready', count: 5, type: 'alert', filename: 'invoice-2026.pdf', items: ['a', 'b', 'c'] },
  'Low count (false branch)': { message: 'Quiet cycle', count: 1, type: 'info', filename: 'notes.txt', items: ['a'] },
  'Webhook event': { event: 'order.created', count: 12, type: 'alert', source: 'webhook', message: 'Order #1042 received' },
};

export function SimulatorDrawer({
  open,
  onClose,
  workflowId,
  workflowName,
  nodes,
  edges,
  selectedNodeId,
  onResult,
}: SimulatorDrawerProps) {
  const [sampleJson, setSampleJson] = useState(
    JSON.stringify(SAMPLE_PRESETS['High count (true branch)'], null, 2)
  );
  const [mode, setMode] = useState<'full' | 'node'>('full');
  const [targetNodeId, setTargetNodeId] = useState<string>(selectedNodeId || nodes[0]?.id || '');
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<SimulationResult | null>(null);
  const [activeNodeId, setActiveNodeId] = useState<string | null>(null);

  useEffect(() => {
    if (selectedNodeId) setTargetNodeId(selectedNodeId);
    else if (!targetNodeId && nodes[0]) setTargetNodeId(nodes[0].id);
  }, [selectedNodeId, nodes, targetNodeId]);

  if (!open) return null;

  const runSimulation = async (runMode: 'full' | 'node' = mode) => {
    setError(null);
    let parsedInput: unknown;
    try {
      parsedInput = sampleJson.trim() ? JSON.parse(sampleJson) : {};
    } catch {
      setError('Sample Input must be valid JSON.');
      return;
    }

    setRunning(true);
    try {
      let sim: SimulationResult;
      if (workflowId && workflowId !== 'draft') {
        if (runMode === 'node' && targetNodeId) {
          sim = await api.simulateNode(workflowId, {
            nodeId: targetNodeId,
            nodes,
            edges,
            name: workflowName,
            sampleInput: parsedInput,
          });
        } else {
          sim = await api.simulateWorkflow(workflowId, {
            nodes,
            edges,
            name: workflowName,
            sampleInput: parsedInput,
          });
        }
      } else {
        sim = await api.simulateDraft({
          name: workflowName,
          nodes,
          edges,
          mode: runMode,
          targetNodeId: runMode === 'node' ? targetNodeId : undefined,
          sampleInput: parsedInput,
        });
      }
      setResult(sim);
      setActiveNodeId(sim.nodeResults[0]?.nodeId ?? null);
      onResult?.(sim);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Simulation failed');
    } finally {
      setRunning(false);
    }
  };

  const activeNodeResult = result?.nodeResults.find((n) => n.nodeId === activeNodeId) ?? result?.nodeResults[0];

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/50" onClick={onClose}>
      <div
        className="w-full max-w-2xl h-full flex flex-col bg-white dark:bg-[#141519] border-l border-[#E5E7EB] dark:border-[#292C34] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#E5E7EB] dark:border-[#292C34]">
          <div className="flex items-center gap-2.5 min-w-0">
            <FlaskConical className="w-4 h-4 text-[#8B7CFF] shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                Predictive Workflow Simulator
              </h2>
              <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                {workflowName} — Zero real side effects
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-md text-zinc-500 hover:bg-zinc-100 dark:hover:bg-[#202229]"
            aria-label="Close simulator"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Unmistakable Safety Banner */}
        <div className="px-5 py-2.5 bg-[#8B7CFF]/10 border-b border-[#8B7CFF]/25 flex items-center gap-2 text-xs text-[#6D5DF6] dark:text-[#b4a9ff]">
          <ShieldCheck className="w-4 h-4 shrink-0" />
          <span>
            <strong>SIMULATION MODE —</strong> No emails, webhooks, Discord/Telegram messages, file writes/deletes, shell commands, or Desktop Agent actions will execute.
          </span>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Controls */}
          <div className="space-y-3 rounded-[10px] border border-[#E5E7EB] dark:border-[#292C34] bg-[#F7F8FA] dark:bg-[#191B20] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setMode('full')}
                  className={`px-2.5 py-1 text-xs rounded-[6px] border transition ${
                    mode === 'full'
                      ? 'border-[#8B7CFF] bg-[#8B7CFF]/15 text-[#6D5DF6] dark:text-[#c7bfff] font-medium'
                      : 'border-[#E5E7EB] dark:border-[#292C34] text-zinc-600 dark:text-zinc-400'
                  }`}
                >
                  Full Workflow
                </button>
                <button
                  type="button"
                  onClick={() => setMode('node')}
                  className={`px-2.5 py-1 text-xs rounded-[6px] border transition ${
                    mode === 'node'
                      ? 'border-[#8B7CFF] bg-[#8B7CFF]/15 text-[#6D5DF6] dark:text-[#c7bfff] font-medium'
                      : 'border-[#E5E7EB] dark:border-[#292C34] text-zinc-600 dark:text-zinc-400'
                  }`}
                >
                  Single Node
                </button>
              </div>
              <select
                aria-label="Sample input preset"
                className="text-xs rounded-[6px] border border-[#E5E7EB] dark:border-[#292C34] bg-white dark:bg-[#101114] px-2.5 py-1 text-zinc-700 dark:text-zinc-300"
                defaultValue=""
                onChange={(e) => {
                  const preset = SAMPLE_PRESETS[e.target.value];
                  if (preset) setSampleJson(JSON.stringify(preset, null, 2));
                }}
              >
                <option value="" disabled>
                  Load preset…
                </option>
                {Object.keys(SAMPLE_PRESETS).map((k) => (
                  <option key={k} value={k}>
                    {k}
                  </option>
                ))}
              </select>
            </div>

            {mode === 'node' && (
              <div>
                <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                  Target Node
                </label>
                <select
                  value={targetNodeId}
                  onChange={(e) => setTargetNodeId(e.target.value)}
                  className="w-full rounded-[6px] border border-[#E5E7EB] dark:border-[#292C34] bg-white dark:bg-[#101114] px-2.5 py-1.5 text-xs text-zinc-900 dark:text-zinc-100"
                >
                  {nodes.map((n) => (
                    <option key={n.id} value={n.id}>
                      {n.data.label} ({n.data.nodeType})
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1">
                Sample Test Input (JSON)
              </label>
              <textarea
                value={sampleJson}
                onChange={(e) => setSampleJson(e.target.value)}
                rows={5}
                spellCheck={false}
                className="w-full rounded-[6px] border border-[#E5E7EB] dark:border-[#292C34] bg-white dark:bg-[#101114] p-2.5 font-mono text-xs text-zinc-800 dark:text-zinc-200 focus:outline-none focus:border-[#8B7CFF]"
              />
            </div>

            {error && (
              <p className="text-xs text-[#EF4444]">{error}</p>
            )}

            <button
              type="button"
              onClick={() => runSimulation(mode)}
              disabled={running || nodes.length === 0}
              className="inline-flex items-center gap-1.5 rounded-[6px] bg-[#8B7CFF] hover:bg-[#7b6bff] disabled:opacity-50 px-3.5 py-2 text-xs font-medium text-white"
            >
              <Play className="w-3.5 h-3.5" />
              {running ? 'Simulating…' : mode === 'node' ? 'Simulate Node' : 'Run Dry-Run Simulation'}
            </button>
          </div>

          {/* Results */}
          {result && (
            <div className="space-y-4">
              {/* Summary Strip */}
              <div className="grid grid-cols-3 gap-3">
                <div className="rounded-[10px] border border-[#E5E7EB] dark:border-[#292C34] bg-white dark:bg-[#191B20] p-3">
                  <div className="text-[11px] text-zinc-500">Status (Simulated)</div>
                  <div className="mt-1 flex items-center gap-1.5 text-sm font-semibold capitalize">
                    {result.status === 'passed' && <CheckCircle2 className="w-4 h-4 text-[#22C55E]" />}
                    {result.status === 'warning' && <AlertTriangle className="w-4 h-4 text-[#F59E0B]" />}
                    {result.status === 'failed' && <XCircle className="w-4 h-4 text-[#EF4444]" />}
                    <span className="text-zinc-900 dark:text-zinc-100">{result.status}</span>
                  </div>
                </div>
                <div className="rounded-[10px] border border-[#E5E7EB] dark:border-[#292C34] bg-white dark:bg-[#191B20] p-3">
                  <div className="text-[11px] text-zinc-500">Nodes Traversed</div>
                  <div className="mt-1 text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                    {result.nodeResults.length} ({result.durationMs} ms)
                  </div>
                </div>
                <div className="rounded-[10px] border border-[#E5E7EB] dark:border-[#292C34] bg-white dark:bg-[#191B20] p-3">
                  <div className="text-[11px] text-zinc-500">Side Effects Blocked</div>
                  <div className="mt-1 text-sm font-semibold text-[#8B7CFF]">
                    {result.blockedSideEffects.length}
                  </div>
                </div>
              </div>

              {/* Predictions */}
              {result.predictions.length > 0 && (
                <div className="rounded-[10px] border border-[#E5E7EB] dark:border-[#292C34] bg-white dark:bg-[#191B20] p-3.5 space-y-2">
                  <h3 className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                    Predictions & Safety Checks ({result.predictions.length})
                  </h3>
                  <div className="space-y-1.5 max-h-44 overflow-y-auto">
                    {result.predictions.map((p, idx) => (
                      <div
                        key={idx}
                        className={`text-xs px-2.5 py-1.5 rounded-[6px] border ${
                          p.severity === 'error'
                            ? 'border-[#EF4444]/30 bg-[#EF4444]/10 text-[#EF4444]'
                            : p.severity === 'warning'
                            ? 'border-[#F59E0B]/30 bg-[#F59E0B]/10 text-[#F59E0B]'
                            : 'border-[#E5E7EB] dark:border-[#292C34] text-zinc-600 dark:text-zinc-400'
                        }`}
                      >
                        <span className="font-mono text-[10px] uppercase mr-1.5">
                          {p.category.replace(/_/g, ' ')}
                        </span>
                        {p.message}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Execution Timeline */}
              <div className="rounded-[10px] border border-[#E5E7EB] dark:border-[#292C34] bg-white dark:bg-[#191B20] overflow-hidden">
                <div className="px-3.5 py-2.5 border-b border-[#E5E7EB] dark:border-[#292C34] text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                  Execution Timeline
                </div>
                <div className="divide-y divide-[#E5E7EB] dark:divide-[#292C34]">
                  {result.timeline.map((step) => (
                    <button
                      key={step.order}
                      type="button"
                      onClick={() => setActiveNodeId(step.nodeId)}
                      className={`w-full flex items-center justify-between px-3.5 py-2.5 text-left text-xs transition ${
                        activeNodeId === step.nodeId
                          ? 'bg-[#8B7CFF]/10'
                          : 'hover:bg-zinc-50 dark:hover:bg-[#202229]'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="font-mono text-[11px] text-zinc-400 w-4">{step.order}.</span>
                        {step.status === 'success' ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-[#22C55E] shrink-0" />
                        ) : (
                          <XCircle className="w-3.5 h-3.5 text-[#EF4444] shrink-0" />
                        )}
                        <span className="font-medium text-zinc-900 dark:text-zinc-100 truncate">
                          {step.nodeLabel}
                        </span>
                        {step.branchTaken && (
                          <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-[#6C8CFF]/15 text-[#6C8CFF]">
                            branch: {step.branchTaken}
                          </span>
                        )}
                      </div>
                      <span className="font-mono text-[11px] text-zinc-400 shrink-0">
                        {step.durationMs}ms
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Node I/O Inspector */}
              {activeNodeResult && (
                <div className="rounded-[10px] border border-[#E5E7EB] dark:border-[#292C34] bg-white dark:bg-[#191B20] p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                      I/O Inspector — {activeNodeResult.nodeLabel}
                    </h3>
                    <span className="font-mono text-[10px] text-zinc-400">
                      {activeNodeResult.nodeType} · simulated: true
                    </span>
                  </div>
                  {activeNodeResult.sideEffectBlocked && (
                    <div className="text-[11px] text-[#6D5DF6] dark:text-[#b4a9ff] bg-[#8B7CFF]/10 rounded-[6px] px-2.5 py-1.5">
                      {activeNodeResult.sideEffectBlocked}
                    </div>
                  )}
                  {activeNodeResult.error && (
                    <div className="text-xs text-[#EF4444] bg-[#EF4444]/10 rounded-[6px] px-2.5 py-1.5">
                      {activeNodeResult.error}
                    </div>
                  )}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <div className="text-[11px] font-medium text-zinc-500 mb-1">Input</div>
                      <pre className="rounded-[6px] bg-[#F7F8FA] dark:bg-[#101114] border border-[#E5E7EB] dark:border-[#292C34] p-2.5 text-[11px] font-mono overflow-auto max-h-40 text-zinc-700 dark:text-zinc-300">
                        {JSON.stringify(activeNodeResult.input, null, 2)}
                      </pre>
                    </div>
                    <div>
                      <div className="text-[11px] font-medium text-zinc-500 mb-1">Simulated Output</div>
                      <pre className="rounded-[6px] bg-[#F7F8FA] dark:bg-[#101114] border border-[#E5E7EB] dark:border-[#292C34] p-2.5 text-[11px] font-mono overflow-auto max-h-40 text-zinc-700 dark:text-zinc-300">
                        {JSON.stringify(activeNodeResult.output, null, 2)}
                      </pre>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
