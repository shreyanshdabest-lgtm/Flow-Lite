import crypto from 'node:crypto';
import { GoogleGenAI } from '@google/genai';
import { BUILTIN_NODES } from '../shared/nodeRegistry';
import { type LiveBuildGraphState } from '../shared/liveBuild';
import {
  buildDeterministicActionPatches,
  buildDeterministicLogicPatches,
  buildDeterministicTaskPlan,
  buildDeterministicTriggerPatches,
  mergeAgentPatches,
} from '../shared/patchMerger';
import type {
  AgentPatchProposal,
  BuilderAgentRole,
  BuilderAgentState,
  BuilderTaskPlan,
  LiveBuildPatch,
  NodeDefinition,
  ParallelBuildResult,
  WsEvent,
} from '../shared/types';
import { getSettings, listConfiguredIntegrationIds, listUserApiKeys, saveCopilotBuild } from './db';
import { getEnabledPluginNodes } from './plugins';

export type Broadcaster = (event: WsEvent) => void;

const ALLOWED_GEMINI_MODELS = new Set(['gemini-3.5-flash-lite', 'gemini-helium']);

let sharedAi: GoogleGenAI | null = null;
function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in the server environment.');
  }
  if (!sharedAi) {
    sharedAi = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return sharedAi;
}

function buildCompactCatalog(extraNodes: NodeDefinition[], categoryFilter?: string): string {
  const all = [...BUILTIN_NODES, ...extraNodes].filter((n) =>
    categoryFilter ? n.category === categoryFilter : true
  );
  return all
    .map((n) => {
      const outs = n.outputs.map((o) => o.id).join('|') || 'none';
      const fields = n.configFields
        .map((f) => `${f.key}:${f.type}${f.options ? `(${f.options.map((o) => o.value).join('/')})` : ''}`)
        .join(', ');
      return `- ${n.type} (${n.category}) "${n.name}": ${n.description} | outputs:[${outs}] | config:{${fields}}`;
    })
    .join('\n');
}

function parseJsonSafe<T>(text: string | undefined): T | null {
  if (!text) return null;
  const cleaned = text
    .trim()
    .replace(/^```(?:json)?/i, '')
    .replace(/```$/, '')
    .trim();
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    return null;
  }
}

async function runGeminiPlan(
  prompt: string,
  baseState: LiveBuildGraphState,
  model: string
): Promise<BuilderTaskPlan> {
  const ai = getAiClient();
  const interaction = await ai.interactions.create({
    model,
    input: [
      `USER INSTRUCTION: "${prompt}"`,
      `EXISTING NODES COUNT: ${baseState.nodes.length}`,
      baseState.nodes.length > 0
        ? `EXISTING NODES: ${baseState.nodes.map((n) => `${n.id}(${n.data.nodeType}:${n.data.label})`).join(', ')}`
        : 'EXISTING NODES: none (brand new workflow)',
    ].join('\n'),
    system_instruction: `You are FlowLite's Planner Agent. Break the user's automation instruction into 3 independent parallel tasks: triggerTask (nullable), logicTask (nullable), and actionTask (nullable). Use null for any section not needed. Return strict JSON matching the schema.`,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          workflowName: { type: 'string' },
          workflowDescription: { type: 'string' },
          summary: { type: 'string' },
          triggerTask: { type: 'string', nullable: true },
          logicTask: { type: 'string', nullable: true },
          actionTask: { type: 'string', nullable: true },
          notes: { type: 'array', items: { type: 'string' } },
        },
        required: ['workflowName', 'workflowDescription', 'summary', 'notes'],
      },
    },
    store: false,
  });

  const parsed = parseJsonSafe<Partial<BuilderTaskPlan>>(interaction.output_text);
  if (!parsed || !parsed.workflowName) {
    throw new Error('Planner Agent returned invalid JSON plan.');
  }
  return {
    workflowName: parsed.workflowName,
    workflowDescription: parsed.workflowDescription || prompt,
    summary: parsed.summary || `Planned workflow "${parsed.workflowName}"`,
    triggerTask: parsed.triggerTask ?? null,
    logicTask: parsed.logicTask ?? null,
    actionTask: parsed.actionTask ?? prompt,
    notes: Array.isArray(parsed.notes) ? parsed.notes : [],
  };
}

async function runGeminiSpecialistAgent(
  role: 'trigger' | 'logic' | 'action',
  task: string,
  userPrompt: string,
  plan: BuilderTaskPlan,
  baseState: LiveBuildGraphState,
  extraNodes: NodeDefinition[],
  model: string
): Promise<{ patches: LiveBuildPatch[]; summary: string }> {
  const ai = getAiClient();
  const category =
    role === 'trigger' ? 'triggers' : role === 'logic' ? 'logic' : undefined;
  const catalog = buildCompactCatalog(
    extraNodes,
    category
  );

  const roleGuidance =
    role === 'trigger'
      ? `You are the Trigger Agent. Emit at most 1 SET_TRIGGER patch using a real trigger.* nodeType. Use id "trig-1" (or keep existing trigger ID if updating).`
      : role === 'logic'
      ? `You are the Logic Agent. Emit only condition/filter/switch/transform patches using real logic.* nodeTypes (use ids "cond-1", "logic-1", etc.). Do NOT emit trigger.* or action.* nodes.`
      : `You are the Action Agent. Emit ADD_NODE patches using real action.* or utility.* nodeTypes (use ids "act-1", "act-2", etc.). Do NOT emit trigger.* nodes. Do NOT invent fake nodeTypes.`;

  const connectedApps = listConfiguredIntegrationIds();
  const vaultKeys = listUserApiKeys().map((k) => ({
    name: k.name,
    provider: k.provider,
    defaultModel: k.defaultModel,
    label: k.label,
  }));

  const interaction = await ai.interactions.create({
    model,
    input: [
      `FULL USER GOAL: "${userPrompt}"`,
      `WORKFLOW NAME: "${plan.workflowName}"`,
      `YOUR ASSIGNED TASK: "${task}"`,
      `EXISTING NODES: ${JSON.stringify(
        baseState.nodes.map((n) => ({ id: n.id, nodeType: n.data.nodeType, label: n.data.label }))
      )}`,
      `USER CONNECTED APPS: ${connectedApps.length > 0 ? connectedApps.join(', ') : '(none configured yet — still use the best matching app node)'}`,
      `USER VAULT API KEYS (NAMES ONLY — ZERO SECRETS): ${vaultKeys.length > 0 ? JSON.stringify(vaultKeys) : '(none yet — reference OPENAI_API_KEY or ANTHROPIC_API_KEY on action.ai_agent if user asks for an AI agent)'}`,
      'When using action.ai_agent or action.http_request with a user API key, set config.credentialKeyName to the exact vault key name above. Never invent secrets.',
      'Return JSON with { "summary": string, "patches": LiveBuildPatch[] }. Omit edges to nodes created by other agents — the merger auto-wires trigger -> logic -> action.',
    ].join('\n'),
    system_instruction: `${roleGuidance}\n\nREGISTERED FLOWLITE NODES:\n${catalog}\n\nAllowed patch types: SET_TRIGGER, SET_CONDITION, ADD_NODE, UPDATE_CONFIGURATION, UPDATE_NODE. Strict JSON only.`,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          summary: { type: 'string' },
          patches: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                type: { type: 'string' },
                id: { type: 'string' },
                nodeType: { type: 'string' },
                label: { type: 'string' },
                description: { type: 'string' },
                leftExpression: { type: 'string' },
                operator: { type: 'string' },
                rightValue: { type: 'string' },
                condition: { type: 'string' },
                config: { type: 'object' },
              },
              required: ['type'],
            },
          },
        },
        required: ['summary', 'patches'],
      },
    },
    store: false,
  });

  const parsed = parseJsonSafe<{ summary?: string; patches?: LiveBuildPatch[] }>(interaction.output_text);
  if (!parsed || !Array.isArray(parsed.patches)) {
    throw new Error(`${role} agent returned malformed patch output.`);
  }
  return {
    summary: parsed.summary || `Generated ${parsed.patches.length} patch(es).`,
    patches: parsed.patches,
  };
}

export interface RunParallelBuildOptions {
  prompt: string;
  baseState?: LiveBuildGraphState;
  provider?: 'gemini' | 'deterministic';
  model?: string;
  broadcast?: Broadcaster;
}

/**
 * System 1 — Parallel AI Builders.
 * Planner runs first to decompose tasks, then Trigger, Logic, and Action agents
 * execute GENUINELY CONCURRENTLY via Promise.allSettled(). Patches are merged safely
 * and validated by the Validator Agent.
 */
export async function runParallelBuild(
  options: RunParallelBuildOptions
): Promise<ParallelBuildResult> {
  const prompt = options.prompt.trim();
  if (!prompt) {
    throw new Error('Build instruction cannot be empty.');
  }

  const settings = getSettings();
  const hasGeminiKey = Boolean(process.env.GEMINI_API_KEY?.trim());
  const requestedProvider = options.provider ?? settings.aiProvider ?? (hasGeminiKey ? 'gemini' : 'deterministic');

  if (requestedProvider === 'gemini' && !hasGeminiKey) {
    throw new Error(
      'GEMINI_API_KEY is not configured. Switch AI Provider to "Deterministic (Local)" in Settings or configure GEMINI_API_KEY.'
    );
  }

  const provider: 'gemini' | 'deterministic' = requestedProvider;
  const candidateModel = options.model ?? settings.aiModel ?? 'gemini-3.5-flash-lite';
  const model =
    provider === 'deterministic'
      ? 'local-deterministic-v1'
      : ALLOWED_GEMINI_MODELS.has(candidateModel)
      ? candidateModel
      : 'gemini-3.5-flash-lite';

  const broadcast: Broadcaster = options.broadcast ?? (() => {});
  const extraNodes = getEnabledPluginNodes();
  const buildId = `bld-${crypto.randomUUID().slice(0, 8)}`;
  const overallStart = Date.now();

  const baseState: LiveBuildGraphState = options.baseState ?? {
    name: 'Untitled Workflow',
    description: '',
    nodes: [],
    edges: [],
  };

  const agentStates = new Map<BuilderAgentRole, BuilderAgentState>([
    [
      'planner',
      {
        role: 'planner',
        label: 'Planner Agent',
        status: 'queued',
        task: 'Break instruction into independent Trigger, Logic, and Action tasks',
        message: 'Waiting to start…',
        patchCount: 0,
      },
    ],
    [
      'trigger',
      {
        role: 'trigger',
        label: 'Trigger Agent',
        status: 'queued',
        task: 'Identify and configure entry trigger',
        message: 'Waiting for plan…',
        patchCount: 0,
      },
    ],
    [
      'logic',
      {
        role: 'logic',
        label: 'Logic Agent',
        status: 'queued',
        task: 'Build conditions, filters, and branching',
        message: 'Waiting for plan…',
        patchCount: 0,
      },
    ],
    [
      'action',
      {
        role: 'action',
        label: 'Action Agent',
        status: 'queued',
        task: 'Select and configure actions and utilities',
        message: 'Waiting for plan…',
        patchCount: 0,
      },
    ],
    [
      'validator',
      {
        role: 'validator',
        label: 'Validator Agent',
        status: 'queued',
        task: 'Merge patches, resolve conflicts, and validate graph',
        message: 'Waiting for specialist agents…',
        patchCount: 0,
      },
    ],
  ]);

  const emitAgent = (role: BuilderAgentRole, patch: Partial<BuilderAgentState>) => {
    const next = { ...agentStates.get(role)!, ...patch };
    agentStates.set(role, next);
    broadcast({
      type: 'builder:agent',
      buildId,
      agent: next,
      timestamp: new Date().toISOString(),
    });
  };

  // Emit initial queued state for all 5 agents
  for (const role of ['planner', 'trigger', 'logic', 'action', 'validator'] as BuilderAgentRole[]) {
    emitAgent(role, {});
  }

  // Stage 1: Planner Agent
  const planStart = Date.now();
  emitAgent('planner', {
    status: 'running',
    startedAt: new Date(planStart).toISOString(),
    message: provider === 'gemini' ? `Analyzing with ${model}…` : 'Decomposing tasks locally…',
  });

  let plan: BuilderTaskPlan;
  try {
    if (provider === 'gemini') {
      plan = await runGeminiPlan(prompt, baseState, model);
    } else {
      await new Promise((r) => setTimeout(r, 80));
      plan = buildDeterministicTaskPlan(prompt, baseState);
    }
    const planDur = Date.now() - planStart;
    emitAgent('planner', {
      status: 'completed',
      finishedAt: new Date().toISOString(),
      durationMs: planDur,
      message: plan.summary,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Planner failed';
    emitAgent('planner', {
      status: 'failed',
      finishedAt: new Date().toISOString(),
      durationMs: Date.now() - planStart,
      error: msg,
      message: msg,
    });
    throw err;
  }

  // Stage 2: Trigger, Logic, and Action agents execute GENUINELY IN PARALLEL
  const parallelStart = Date.now();
  const runSpecialist = async (
    role: 'trigger' | 'logic' | 'action',
    task: string | null
  ): Promise<AgentPatchProposal> => {
    if (!task) {
      emitAgent(role, {
        status: 'skipped',
        task: 'Not required for this instruction',
        message: 'Skipped (no work needed)',
        patchCount: 0,
        durationMs: 0,
      });
      return {
        agent: role,
        patches: [],
        summary: 'Skipped',
        startedAt: new Date().toISOString(),
        finishedAt: new Date().toISOString(),
        durationMs: 0,
      };
    }

    const started = Date.now();
    const startedAt = new Date(started).toISOString();
    emitAgent(role, {
      status: 'running',
      task,
      startedAt,
      message: `Building ${role} patches in parallel…`,
    });

    try {
      let patches: LiveBuildPatch[] = [];
      let summary = '';

      if (provider === 'gemini') {
        const res = await runGeminiSpecialistAgent(role, task, prompt, plan, baseState, extraNodes, model);
        patches = res.patches;
        summary = res.summary;
      } else {
        // Yield briefly so concurrent execution window is observable and non-blocking
        await new Promise((r) => setTimeout(r, role === 'trigger' ? 95 : role === 'logic' ? 120 : 140));
        if (role === 'trigger') {
          patches = buildDeterministicTriggerPatches(prompt);
          summary = patches.length > 0 ? `Configured ${patches[0].type}` : 'Kept existing trigger';
        } else if (role === 'logic') {
          patches = buildDeterministicLogicPatches(prompt);
          summary =
            patches.length > 0
              ? `Generated ${patches.length} condition/filter patch(es)`
              : 'No extra branching needed';
        } else {
          const availableVaultKeys = listUserApiKeys().map((k) => ({
            name: k.name,
            provider: k.provider,
          }));
          patches = buildDeterministicActionPatches(prompt, Boolean(plan.logicTask), {
            availableVaultKeys,
          });
          summary = `Generated ${patches.length} action patch(es)`;
        }
      }

      const finishedAt = new Date().toISOString();
      const durationMs = Date.now() - started;
      emitAgent(role, {
        status: 'completed',
        finishedAt,
        durationMs,
        patchCount: patches.length,
        message: summary,
      });

      return { agent: role, patches, summary, startedAt, finishedAt, durationMs };
    } catch (err) {
      const msg = err instanceof Error ? err.message : `${role} agent error`;
      emitAgent(role, {
        status: 'failed',
        finishedAt: new Date().toISOString(),
        durationMs: Date.now() - started,
        error: msg,
        message: msg,
      });
      throw err;
    }
  };

  const settled = await Promise.allSettled([
    runSpecialist('trigger', plan.triggerTask),
    runSpecialist('logic', plan.logicTask),
    runSpecialist('action', plan.actionTask),
  ]);
  const parallelWindowMs = Date.now() - parallelStart;

  const proposals: AgentPatchProposal[] = [];
  for (const item of settled) {
    if (item.status === 'fulfilled') {
      proposals.push(item.value);
    }
  }

  // Stage 3: Validator Agent merges patches safely, resolves conflicts, validates graph
  const valStart = Date.now();
  emitAgent('validator', {
    status: 'running',
    startedAt: new Date(valStart).toISOString(),
    message: 'Merging concurrent patches and validating graph…',
  });

  const merged = mergeAgentPatches(baseState, proposals, extraNodes, {
    workflowName: plan.workflowName,
    workflowDescription: plan.workflowDescription,
  });

  const errorCount = merged.validationIssues.filter((i) => i.severity === 'error').length;
  emitAgent('validator', {
    status: 'completed',
    finishedAt: new Date().toISOString(),
    durationMs: Date.now() - valStart,
    patchCount: merged.appliedPatches.length,
    message:
      errorCount === 0
        ? `Merged ${merged.appliedPatches.length} patch(es), ${merged.conflicts.length} conflict(s) resolved. Valid.`
        : `Merged ${merged.appliedPatches.length} patch(es) with ${errorCount} validation error(s).`,
  });

  const sequentialEstimateMs =
    (agentStates.get('planner')?.durationMs ?? 0) +
    proposals.reduce((sum, p) => sum + p.durationMs, 0) +
    (agentStates.get('validator')?.durationMs ?? 0);

  const result: ParallelBuildResult = {
    buildId,
    prompt,
    provider,
    model,
    plan,
    agents: ['planner', 'trigger', 'logic', 'action', 'validator'].map((r) => agentStates.get(r as BuilderAgentRole)!),
    conflicts: merged.conflicts,
    appliedPatches: merged.appliedPatches,
    rejectedPatches: merged.rejectedPatches,
    state: merged.state,
    validationIssues: merged.validationIssues,
    safetyWarnings: merged.safetyWarnings,
    totalDurationMs: Date.now() - overallStart,
    parallelWindowMs,
    sequentialEstimateMs: Math.max(sequentialEstimateMs, Date.now() - overallStart),
    createdAt: new Date().toISOString(),
  };

  saveCopilotBuild(result);
  broadcast({
    type: 'builder:completed',
    buildId,
    result,
    timestamp: result.createdAt,
  });

  return result;
}
