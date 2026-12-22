import crypto from 'node:crypto';
import { GoogleGenAI } from '@google/genai';
import { applyPatch, validateLiveBuildGraph, type LiveBuildGraphState } from '../shared/liveBuild';
import { findNodeDefinition } from '../shared/nodeRegistry';
import { generateDiagnosticRepair } from '../shared/selfHealing';
import type {
  ExecutionRecord,
  LiveBuildPatch,
  RepairRecord,
  Workflow,
  WsEvent,
} from '../shared/types';
import {
  createNotification,
  createWorkflowVersion,
  getRepairRecordById,
  getSettings,
  getWorkflowById,
  getWorkflowVersionById,
  listConfiguredIntegrationIds,
  listUserApiKeys,
  saveRepairRecord,
  updateRepairRecord,
  updateWorkflow,
} from './db';
import { getEnabledPluginNodes } from './plugins';
import { runWorkflowSimulation } from './simulator';

export type Broadcaster = (event: WsEvent) => void;

let sharedAi: GoogleGenAI | null = null;
function getAiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;
  if (!sharedAi) {
    sharedAi = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return sharedAi;
}

async function enhanceRepairWithGemini(
  workflow: Workflow,
  failingNodeId: string,
  rawError: string,
  model: string
): Promise<{ explanation: string; probableCauses: string[]; patches: LiveBuildPatch[] } | null> {
  const ai = getAiClient();
  if (!ai) return null;
  const node = workflow.nodes.find((n) => n.id === failingNodeId);
  if (!node) return null;
  const def = findNodeDefinition(node.data.nodeType, getEnabledPluginNodes());

  const connectedApps = listConfiguredIntegrationIds();
  const vaultKeys = listUserApiKeys().map((k) => ({
    name: k.name,
    provider: k.provider,
    defaultModel: k.defaultModel,
  }));

  const interaction = await ai.interactions.create({
    model,
    input: [
      `FAILING NODE: ${JSON.stringify({
        id: node.id,
        nodeType: node.data.nodeType,
        label: node.data.label,
        config: node.data.config,
        schema: def?.configFields ?? [],
      })}`,
      `RUNTIME ERROR: "${rawError}"`,
      `CONNECTED APPS: ${connectedApps.length > 0 ? connectedApps.join(', ') : '(none)'}`,
      `SAVED VAULT API KEY NAMES (NO SECRETS): ${vaultKeys.length > 0 ? JSON.stringify(vaultKeys) : '(none)'}`,
      'Return JSON with explanation, probableCauses[], and safe minimal patches[] (only UPDATE_CONFIGURATION or UPDATE_NODE on this node id). If credentialKeyName is missing/wrong, use a real saved key name above. Never bypass safety confirmations.',
    ].join('\n'),
    system_instruction:
      'You are FlowLite Self-Healing Diagnostic Engine. Suggest safe, minimal configuration fixes for failing workflow nodes. Never modify unrelated nodes or bypass security/confirmation flags.',
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          explanation: { type: 'string' },
          probableCauses: { type: 'array', items: { type: 'string' } },
          patches: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                type: { type: 'string' },
                id: { type: 'string' },
                config: { type: 'object' },
              },
              required: ['type', 'id'],
            },
          },
        },
        required: ['explanation', 'probableCauses', 'patches'],
      },
    },
    store: false,
  });

  if (!interaction.output_text) return null;
  try {
    const parsed = JSON.parse(interaction.output_text) as {
      explanation?: string;
      probableCauses?: string[];
      patches?: LiveBuildPatch[];
    };
    if (!parsed.explanation || !Array.isArray(parsed.patches)) return null;
    // Enforce safety: never auto-set confirmed=true or emit empty no-op patches via AI repair
    const safePatches = parsed.patches.filter((p) => {
      if (p.type !== 'UPDATE_CONFIGURATION' && p.type !== 'UPDATE_NODE') return false;
      if (p.id !== failingNodeId) return false;
      if (p.config && 'confirmed' in p.config) return false;
      const hasConfigKeys = Boolean(p.config && typeof p.config === 'object' && Object.keys(p.config).length > 0);
      const hasNodeFields =
        p.type === 'UPDATE_NODE' && Boolean(p.label || p.description || p.nodeType);
      if (!hasConfigKeys && !hasNodeFields) return false;
      return true;
    });
    return {
      explanation: parsed.explanation,
      probableCauses: Array.isArray(parsed.probableCauses) ? parsed.probableCauses : [],
      patches: safePatches,
    };
  } catch {
    return null;
  }
}

/**
 * Diagnoses a failed execution, generates candidate repair patches, validates them
 * on a CLONED workflow, runs a safe zero-side-effect simulation, and records a
 * pending_approval proposal. NEVER modifies the active workflow silently.
 */
export async function diagnoseAndProposeRepair(
  workflow: Workflow,
  execution: ExecutionRecord,
  options: { useAi?: boolean; broadcast?: Broadcaster } = {}
): Promise<RepairRecord | null> {
  const failingLog = [...execution.nodeLogs].reverse().find((l) => l.status === 'failed');
  if (!failingLog) return null;

  const extraNodes = getEnabledPluginNodes();
  const settings = getSettings();
  const availableVaultKeys = listUserApiKeys().map((k) => k.name);
  const connectedIntegrations = listConfiguredIntegrationIds();
  const draft = generateDiagnosticRepair(workflow, execution, failingLog, extraNodes, {
    availableVaultKeys,
    connectedIntegrations,
  });

  let source: RepairRecord['source'] = 'diagnostic_engine';
  let proposedPatches = draft.proposedPatches;
  let probableCauses = draft.probableCauses;
  let explanation = draft.explanation;

  const shouldUseAi =
    options.useAi !== false &&
    settings.aiProvider !== 'deterministic' &&
    Boolean(process.env.GEMINI_API_KEY?.trim()) &&
    proposedPatches.length === 0;

  if (shouldUseAi) {
    try {
      const aiModel = settings.aiModel === 'gemini-helium' ? 'gemini-helium' : 'gemini-3.5-flash-lite';
      const enhanced = await enhanceRepairWithGemini(workflow, failingLog.nodeId, failingLog.error || '', aiModel);
      if (enhanced && (enhanced.patches.length > 0 || enhanced.explanation)) {
        source = 'gemini_plus_validator';
        explanation = enhanced.explanation;
        if (enhanced.probableCauses.length > 0) probableCauses = enhanced.probableCauses;
        if (enhanced.patches.length > 0) proposedPatches = enhanced.patches;
      }
    } catch {
      // Keep deterministic diagnostic proposal if upstream AI call is unavailable
    }
  }

  // Apply proposed patches to a CLONED graph strictly for validation & safe-test simulation
  let candidateState: LiveBuildGraphState = {
    name: workflow.name,
    description: workflow.description,
    nodes: workflow.nodes.map((n) => ({
      ...n,
      position: { ...n.position },
      data: { ...n.data, config: { ...(n.data.config ?? {}) } },
    })),
    edges: workflow.edges.map((e) => ({ ...e })),
  };

  for (const patch of proposedPatches) {
    const applied = applyPatch(candidateState, patch, extraNodes);
    if (applied.applied) {
      candidateState = applied.state;
    }
  }

  const validationIssues = validateLiveBuildGraph(candidateState, extraNodes);
  const sim = runWorkflowSimulation(
    {
      id: workflow.id,
      name: workflow.name,
      nodes: candidateState.nodes,
      edges: candidateState.edges,
    },
    { mode: 'full' }
  );

  const validationErrors = validationIssues.filter((i) => i.severity === 'error').length;
  const predictedErrors = sim.nodeResults.filter((r) => r.status === 'failed').length;
  const safeTestPassed = proposedPatches.length > 0 && validationErrors === 0 && predictedErrors === 0;

  const record: RepairRecord = {
    id: `rep-${crypto.randomUUID().slice(0, 8)}`,
    executionId: execution.id,
    workflowId: workflow.id,
    workflowName: workflow.name,
    failingNodeId: failingLog.nodeId,
    failingNodeLabel: failingLog.nodeLabel,
    failingNodeType: failingLog.nodeType,
    errorCategory: draft.classification.category,
    retryable: draft.classification.retryable,
    rawError: failingLog.error || execution.error || 'Unknown execution error',
    probableCauses,
    explanation,
    proposedPatches,
    validationIssues,
    safeTest: {
      passed: safeTestPassed,
      simulated: true,
      predictedErrors,
      validationErrors,
      summary:
        proposedPatches.length === 0
          ? 'No automatic patch proposed — manual review recommended.'
          : safeTestPassed
          ? `Safe simulation passed with 0 errors across ${sim.nodeResults.length} node(s).`
          : `Safe simulation found ${validationErrors} validation error(s) and ${predictedErrors} runtime error prediction(s).`,
    },
    status: 'pending_approval',
    source,
    appliedVersionId: null,
    createdAt: new Date().toISOString(),
    resolvedAt: null,
  };

  saveRepairRecord(record);

  const note = createNotification({
    title: `Repair proposal ready: ${workflow.name}`,
    message: `Node "${failingLog.nodeLabel}" failed (${draft.classification.label}). Review and approve before any change is applied.`,
    level: 'warning',
  });

  if (options.broadcast) {
    options.broadcast({
      type: 'notification',
      id: note.id,
      title: note.title,
      message: note.message,
      level: note.level,
      timestamp: note.timestamp,
    });
    options.broadcast({
      type: 'healing:proposal',
      repair: record,
      timestamp: record.createdAt,
    });
  }

  return record;
}

/**
 * Applies a pending repair ONLY after explicit user approval.
 * Snapshots the pre-repair workflow into workflow_versions for one-click rollback.
 */
export function applyApprovedRepair(
  repairId: string,
  broadcast?: Broadcaster
): { repair: RepairRecord; workflow: Workflow; versionId: string } {
  const repair = getRepairRecordById(repairId);
  if (!repair) throw new Error('Repair record not found.');
  if (repair.status !== 'pending_approval') {
    throw new Error(`Repair is already "${repair.status}".`);
  }
  const workflow = getWorkflowById(repair.workflowId);
  if (!workflow) throw new Error('Associated workflow no longer exists.');
  if (repair.proposedPatches.length === 0) {
    throw new Error('This repair has no executable patch to apply.');
  }

  // Snapshot BEFORE modifying so rollback is always lossless
  const snapshot = createWorkflowVersion(
    workflow,
    `Pre-repair backup before applying ${repair.id} (${repair.failingNodeLabel})`
  );

  const extraNodes = getEnabledPluginNodes();
  let nextState: LiveBuildGraphState = {
    name: workflow.name,
    description: workflow.description,
    nodes: workflow.nodes,
    edges: workflow.edges,
  };

  for (const patch of repair.proposedPatches) {
    const applied = applyPatch(nextState, patch, extraNodes);
    if (!applied.applied) {
      throw new Error(`Patch failed validation: ${applied.error}`);
    }
    nextState = applied.state;
  }

  const updatedWorkflow = updateWorkflow(workflow.id, {
    name: nextState.name,
    description: nextState.description,
    nodes: nextState.nodes,
    edges: nextState.edges,
  });
  if (!updatedWorkflow) throw new Error('Failed to save repaired workflow.');

  const updatedRepair = updateRepairRecord(repair.id, {
    status: 'approved',
    appliedVersionId: snapshot.id,
    resolvedAt: new Date().toISOString(),
  })!;

  // Also snapshot the post-repair version for history completeness
  createWorkflowVersion(
    updatedWorkflow,
    `Applied repair ${repair.id}: ${repair.explanation.slice(0, 80)}`
  );

  if (broadcast) {
    broadcast({ type: 'healing:updated', repair: updatedRepair, timestamp: new Date().toISOString() });
  }

  return { repair: updatedRepair, workflow: updatedWorkflow, versionId: snapshot.id };
}

export function rejectRepairProposal(repairId: string, broadcast?: Broadcaster): RepairRecord {
  const repair = getRepairRecordById(repairId);
  if (!repair) throw new Error('Repair record not found.');
  const updated = updateRepairRecord(repairId, {
    status: 'rejected',
    resolvedAt: new Date().toISOString(),
  })!;
  if (broadcast) {
    broadcast({ type: 'healing:updated', repair: updated, timestamp: new Date().toISOString() });
  }
  return updated;
}

export function rollbackWorkflowToVersion(workflowId: string, versionId: string): Workflow {
  const workflow = getWorkflowById(workflowId);
  if (!workflow) throw new Error('Workflow not found.');
  const version = getWorkflowVersionById(versionId);
  if (!version || version.workflowId !== workflowId) {
    throw new Error('Version snapshot not found for this workflow.');
  }

  createWorkflowVersion(workflow, `Backup before rollback to v${version.versionNum}`);

  const restored = updateWorkflow(workflowId, {
    name: version.name,
    description: version.description,
    nodes: version.nodes,
    edges: version.edges,
  });
  if (!restored) throw new Error('Failed to roll back workflow.');
  return restored;
}
