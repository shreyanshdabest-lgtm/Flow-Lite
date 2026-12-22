import {
  applyPatch,
  autoLayoutNodes,
  inspectWorkflowSafety,
  validateLiveBuildGraph,
  type LiveBuildGraphState,
} from './liveBuild';
import { findNodeDefinition } from './nodeRegistry';
import type {
  AgentPatchProposal,
  BuilderAgentRole,
  BuilderTaskPlan,
  LiveBuildPatch,
  LiveBuildSafetyWarning,
  NodeDefinition,
  PatchConflict,
  ValidationIssue,
  WorkflowEdge,
  WorkflowNode,
} from './types';

export interface MergeResult {
  state: LiveBuildGraphState;
  conflicts: PatchConflict[];
  appliedPatches: { agent: BuilderAgentRole; patch: LiveBuildPatch; summary: string }[];
  rejectedPatches: { agent: BuilderAgentRole; reason: string }[];
  validationIssues: ValidationIssue[];
  safetyWarnings: LiveBuildSafetyWarning[];
}

const AGENT_MERGE_ORDER: BuilderAgentRole[] = ['planner', 'trigger', 'logic', 'action', 'validator'];

function remapCollidingId(
  originalId: string,
  agent: BuilderAgentRole,
  takenIds: Set<string>
): string {
  if (!takenIds.has(originalId)) return originalId;
  let counter = 2;
  let candidate = `${agent}-${originalId}-${counter}`;
  while (takenIds.has(candidate)) {
    counter++;
    candidate = `${agent}-${originalId}-${counter}`;
  }
  return candidate;
}

function getPreferredHandle(
  node: WorkflowNode,
  extraNodes: NodeDefinition[]
): string | null {
  const def = findNodeDefinition(node.data.nodeType, extraNodes);
  if (!def || def.outputs.length === 0) return null;
  if (node.data.nodeType === 'logic.if_else') return 'true';
  return def.outputs[0].id;
}

/**
 * Safely merges concurrent workflow patch proposals produced by specialized agents.
 * - Preserves existing nodes unless explicitly targeted by UPDATE/DELETE.
 * - Resolves ID collisions by remapping newly added conflicting IDs from later agents.
 * - Detects and resolves overlapping configuration updates deterministically.
 * - Deduplicates edges and rejects unknown FlowLite node types.
 * - Auto-wires disconnected trigger -> logic -> action chains when edges are omitted.
 */
export function mergeAgentPatches(
  baseState: LiveBuildGraphState,
  proposals: AgentPatchProposal[],
  extraNodes: NodeDefinition[] = [],
  options?: { workflowName?: string; workflowDescription?: string }
): MergeResult {
  const conflicts: PatchConflict[] = [];
  const appliedPatches: { agent: BuilderAgentRole; patch: LiveBuildPatch; summary: string }[] = [];
  const rejectedPatches: { agent: BuilderAgentRole; reason: string }[] = [];

  let state: LiveBuildGraphState = {
    name: options?.workflowName?.trim() || baseState.name,
    description:
      options?.workflowDescription !== undefined
        ? options.workflowDescription.trim()
        : baseState.description,
    nodes: baseState.nodes.map((n) => ({
      ...n,
      position: { ...n.position },
      data: { ...n.data, config: { ...(n.data.config ?? {}) } },
    })),
    edges: baseState.edges.map((e) => ({ ...e })),
  };

  const existingNodeIds = new Set(baseState.nodes.map((n) => n.id));
  const addedNodeOwner = new Map<string, BuilderAgentRole>();
  const configOwners = new Map<string, Map<string, BuilderAgentRole>>();

  // Sort proposals in deterministic dependency order while keeping metadata first
  const ordered = [...proposals].sort(
    (a, b) => AGENT_MERGE_ORDER.indexOf(a.agent) - AGENT_MERGE_ORDER.indexOf(b.agent)
  );

  // Per-agent ID remap table for ADD_NODE / SET_CONDITION collisions
  const agentIdRemaps = new Map<BuilderAgentRole, Map<string, string>>();
  const triggerIdsSeen: string[] = [];
  const logicIdsSeen: string[] = [];
  const actionIdsSeen: string[] = [];

  const getTakenIds = () => new Set(state.nodes.map((n) => n.id));

  // Pass 1: apply metadata & node-creating/updating patches (defer CONNECT_NODES / DISCONNECT_NODES)
  const deferredEdges: { agent: BuilderAgentRole; patch: LiveBuildPatch }[] = [];

  for (const proposal of ordered) {
    const remap = new Map<string, string>();
    agentIdRemaps.set(proposal.agent, remap);

    for (const rawPatch of proposal.patches) {
      if (rawPatch.type === 'CONNECT_NODES' || rawPatch.type === 'DISCONNECT_NODES') {
        deferredEdges.push({ agent: proposal.agent, patch: rawPatch });
        continue;
      }

      let patch: LiveBuildPatch = { ...rawPatch };

      // Check ID collisions on ADD_NODE / SET_CONDITION when another agent already added the same ID
      if (patch.type === 'ADD_NODE' || patch.type === 'SET_CONDITION') {
        const patchId = patch.id;
        const addNodeType = patch.type === 'ADD_NODE' ? patch.nodeType : null;
        const previousOwner = addedNodeOwner.get(patchId);
        const collidesWithExisting =
          existingNodeIds.has(patchId) &&
          proposal.agent !== 'planner' &&
          !state.nodes.some(
            (n) =>
              n.id === patchId &&
              addNodeType !== null &&
              n.data.nodeType === addNodeType
          );

        if ((previousOwner && previousOwner !== proposal.agent) || collidesWithExisting) {
          const newId = remapCollidingId(patch.id, proposal.agent, getTakenIds());
          remap.set(patch.id, newId);
          conflicts.push({
            id: `cnf-${conflicts.length + 1}`,
            severity: 'resolved',
            targetId: patch.id,
            agentsInvolved: previousOwner ? [previousOwner, proposal.agent] : [proposal.agent],
            reason: previousOwner
              ? `Both ${previousOwner} and ${proposal.agent} emitted node id "${patch.id}".`
              : `Agent ${proposal.agent} reused existing node id "${patch.id}".`,
            resolution: `Preserved original node "${patch.id}" and remapped ${proposal.agent}'s node to "${newId}".`,
          });
          patch = { ...patch, id: newId };
        }

        if (patch.connectFrom && remap.has(patch.connectFrom)) {
          patch = { ...patch, connectFrom: remap.get(patch.connectFrom) };
        }
      }

      // Detect overlapping config writes on existing nodes
      if (patch.type === 'UPDATE_CONFIGURATION' || patch.type === 'UPDATE_NODE') {
        const cfg = patch.config;
        if (cfg && typeof cfg === 'object') {
          let ownerMap = configOwners.get(patch.id);
          if (!ownerMap) {
            ownerMap = new Map();
            configOwners.set(patch.id, ownerMap);
          }
          for (const key of Object.keys(cfg)) {
            const prevAgent = ownerMap.get(key);
            if (prevAgent && prevAgent !== proposal.agent) {
              conflicts.push({
                id: `cnf-${conflicts.length + 1}`,
                severity: 'warning',
                targetId: patch.id,
                agentsInvolved: [prevAgent, proposal.agent],
                reason: `Conflicting config update on "${patch.id}.${key}" from ${prevAgent} and ${proposal.agent}.`,
                resolution: `Applied ${proposal.agent}'s value because it runs later in dependency order.`,
              });
            }
            ownerMap.set(key, proposal.agent);
          }
        }
      }

      // Prevent parallel agents from accidentally deleting a pre-existing node
      if (patch.type === 'DELETE_NODE' && existingNodeIds.has(patch.id) && proposal.agent !== 'validator') {
        conflicts.push({
          id: `cnf-${conflicts.length + 1}`,
          severity: 'resolved',
          targetId: patch.id,
          agentsInvolved: [proposal.agent],
          reason: `Agent ${proposal.agent} attempted to remove pre-existing node "${patch.id}".`,
          resolution: `Blocked deletion to preserve existing workflow nodes.`,
        });
        rejectedPatches.push({
          agent: proposal.agent,
          reason: `Preserved existing node "${patch.id}" (deletion blocked during parallel merge).`,
        });
        continue;
      }

      const applied = applyPatch(state, patch, extraNodes);
      if (applied.applied) {
        state = applied.state;
        appliedPatches.push({ agent: proposal.agent, patch, summary: applied.summary });

        if (patch.type === 'SET_TRIGGER' && applied.highlightNodeId) {
          triggerIdsSeen.push(applied.highlightNodeId);
          addedNodeOwner.set(applied.highlightNodeId, proposal.agent);
        } else if (patch.type === 'SET_CONDITION' && applied.highlightNodeId) {
          logicIdsSeen.push(applied.highlightNodeId);
          addedNodeOwner.set(applied.highlightNodeId, proposal.agent);
        } else if (patch.type === 'ADD_NODE' && applied.highlightNodeId) {
          addedNodeOwner.set(applied.highlightNodeId, proposal.agent);
          const def = findNodeDefinition(patch.nodeType, extraNodes);
          if (def?.category === 'triggers') triggerIdsSeen.push(applied.highlightNodeId);
          else if (def?.category === 'logic') logicIdsSeen.push(applied.highlightNodeId);
          else actionIdsSeen.push(applied.highlightNodeId);
        }
      } else {
        rejectedPatches.push({
          agent: proposal.agent,
          reason: applied.error || applied.summary,
        });
      }
    }
  }

  // Pass 2: apply deferred edge patches with remapped IDs and duplicate-edge conflict handling
  const globalRemap = new Map<string, string>();
  for (const map of agentIdRemaps.values()) {
    for (const [oldId, newId] of map.entries()) {
      globalRemap.set(oldId, newId);
    }
  }

  for (const item of deferredEdges) {
    const remap = agentIdRemaps.get(item.agent);
    let patch = item.patch;
    if (patch.type === 'CONNECT_NODES') {
      const source = remap?.get(patch.source) ?? globalRemap.get(patch.source) ?? patch.source;
      const target = remap?.get(patch.target) ?? globalRemap.get(patch.target) ?? patch.target;
      const sourceHandle = patch.sourceHandle;
      patch = { ...patch, source, target };

      const alreadyConnected = state.edges.some(
        (e) =>
          e.source === source &&
          e.target === target &&
          (sourceHandle ? e.sourceHandle === sourceHandle : true)
      );
      if (alreadyConnected) {
        conflicts.push({
          id: `cnf-${conflicts.length + 1}`,
          severity: 'resolved',
          targetId: `${source}->${target}`,
          agentsInvolved: [item.agent],
          reason: `Duplicate edge "${source}" → "${target}" proposed by ${item.agent}.`,
          resolution: `Kept single canonical edge and skipped duplicate.`,
        });
        continue;
      }
    }

    const applied = applyPatch(state, patch, extraNodes);
    if (applied.applied) {
      state = applied.state;
      appliedPatches.push({ agent: item.agent, patch, summary: applied.summary });
    } else {
      rejectedPatches.push({
        agent: item.agent,
        reason: applied.error || applied.summary,
      });
    }
  }

  // Pass 3: auto-wire disconnected newly added stages (trigger -> logic -> action) so graphs run cleanly
  const primaryTriggerId =
    triggerIdsSeen[0] ?? state.nodes.find((n) => n.data.nodeType.startsWith('trigger.'))?.id;

  const hasIncoming = (id: string) => state.edges.some((e) => e.target === id);

  if (primaryTriggerId) {
    let lastStageId = primaryTriggerId;

    for (const lid of logicIdsSeen) {
      if (lid === primaryTriggerId || hasIncoming(lid)) {
        lastStageId = lid;
        continue;
      }
      const srcNode = state.nodes.find((n) => n.id === lastStageId);
      const sourceHandle = srcNode ? getPreferredHandle(srcNode, extraNodes) : 'out';
      const connectPatch: LiveBuildPatch = {
        type: 'CONNECT_NODES',
        source: lastStageId,
        target: lid,
        sourceHandle: sourceHandle ?? undefined,
      };
      const wired = applyPatch(state, connectPatch, extraNodes);
      if (wired.applied) {
        state = wired.state;
        appliedPatches.push({
          agent: 'validator',
          patch: connectPatch,
          summary: `Auto-connected ${lastStageId} → ${lid}`,
        });
        lastStageId = lid;
      }
    }

    let actionWireSource = lastStageId;
    const actionNodesToWire = actionIdsSeen.filter((aid) => aid !== primaryTriggerId && !hasIncoming(aid));
    for (let i = 0; i < actionNodesToWire.length; i++) {
      const aid = actionNodesToWire[i];
      const srcNode = state.nodes.find((n) => n.id === actionWireSource);
      if (!srcNode) continue;
      let sourceHandle = getPreferredHandle(srcNode, extraNodes);
      if (srcNode.data.nodeType === 'logic.if_else' && i === 1) {
        sourceHandle = 'false';
      }
      const connectPatch: LiveBuildPatch = {
        type: 'CONNECT_NODES',
        source: actionWireSource,
        target: aid,
        sourceHandle: sourceHandle ?? undefined,
      };
      const wired = applyPatch(state, connectPatch, extraNodes);
      if (wired.applied) {
        state = wired.state;
        appliedPatches.push({
          agent: 'validator',
          patch: connectPatch,
          summary: `Auto-connected ${actionWireSource} → ${aid}`,
        });
        if (srcNode.data.nodeType !== 'logic.if_else') {
          actionWireSource = aid;
        }
      }
    }
  }

  // Final tidy topological layout
  const layoutedNodes = autoLayoutNodes(state.nodes, state.edges);
  state = { ...state, nodes: layoutedNodes };

  const validationIssues = validateLiveBuildGraph(state, extraNodes);
  const safetyWarnings = inspectWorkflowSafety(state.nodes, extraNodes);

  return {
    state,
    conflicts,
    appliedPatches,
    rejectedPatches,
    validationIssues,
    safetyWarnings,
  };
}

/**
 * Deterministic multi-agent planner & patch builder used when the user explicitly
 * selects AI Provider = "deterministic" in Settings (zero network/API usage, instant on 8 GB RAM PCs).
 */
export function buildDeterministicTaskPlan(prompt: string, existingState: LiveBuildGraphState): BuilderTaskPlan {
  const lower = prompt.toLowerCase();
  const hasExistingTrigger = existingState.nodes.some((n) => n.data.nodeType.startsWith('trigger.'));

  let workflowName = existingState.name || 'Automated Workflow';
  if (/invoice|pdf|receipt/.test(lower)) workflowName = 'Invoice File Automation';
  else if (/gmail/.test(lower) && /slack/.test(lower)) workflowName = 'Gmail to Slack Automation';
  else if (/gmail/.test(lower)) workflowName = 'Gmail Automation Flow';
  else if (/stripe/.test(lower)) workflowName = 'Stripe Revenue Workflow';
  else if (/shopify/.test(lower)) workflowName = 'Shopify Order Workflow';
  else if (/hubspot/.test(lower)) workflowName = 'HubSpot Lead Workflow';
  else if (/notion/.test(lower)) workflowName = 'Notion Sync Flow';
  else if (/google sheets|\bsheet\b|spreadsheet/.test(lower)) workflowName = 'Google Sheets Flow';
  else if (/slack/.test(lower)) workflowName = 'Slack Alert Flow';
  else if (/\bai agent\b|\bsummarize\b|\bgpt\b|\bclaude\b|\bllm\b/.test(lower)) workflowName = 'AI Agent Automation';
  else if (/github|repo|star|issue/.test(lower)) workflowName = 'GitHub Monitor Flow';
  else if (/daily|morning|schedule|every day|cron/.test(lower)) workflowName = 'Scheduled Automation Flow';
  else if (/webhook|incoming|api/.test(lower)) workflowName = 'Webhook Processing Flow';
  else if (/desktop|notepad|window|screenshot/.test(lower)) workflowName = 'Desktop Agent Workflow';
  else if (prompt.trim().length > 4) {
    const snippet = prompt.trim().replace(/[^\w\s-]/g, '').slice(0, 38).trim();
    workflowName = snippet.charAt(0).toUpperCase() + snippet.slice(1);
  }

  const needsTrigger =
    !hasExistingTrigger || /schedule|every|daily|hourly|webhook|file|folder|manual/.test(lower);
  const needsLogic =
    /if |when |only |filter|greater|less|contains|ends with|\.pdf|\.csv|branch|check|threshold|status/.test(
      lower
    );

  return {
    workflowName,
    workflowDescription: prompt.trim(),
    summary: `Decomposed "${workflowName}" into parallel Trigger, Logic, and Action tasks.`,
    triggerTask: needsTrigger ? `Configure the best trigger matching: "${prompt}"` : null,
    logicTask: needsLogic ? `Create conditional branching/filtering matching: "${prompt}"` : null,
    actionTask: `Select and configure execution actions matching: "${prompt}"`,
    notes: [
      'Running in explicit local Deterministic mode (no external AI API calls).',
      'Trigger, Logic, and Action builders execute concurrently and merge safely.',
    ],
  };
}

export function buildDeterministicTriggerPatches(prompt: string): LiveBuildPatch[] {
  const lower = prompt.toLowerCase();
  if (/every day|daily|morning|9\s*am/.test(lower)) {
    return [
      {
        type: 'SET_TRIGGER',
        id: 'trig-1',
        nodeType: 'trigger.schedule',
        label: 'Daily Schedule',
        config: { frequency: 'daily', cron: '0 9 * * *' },
      },
    ];
  }
  if (/every hour|hourly/.test(lower)) {
    return [
      {
        type: 'SET_TRIGGER',
        id: 'trig-1',
        nodeType: 'trigger.schedule',
        label: 'Hourly Schedule',
        config: { frequency: 'hourly', cron: '0 * * * *' },
      },
    ];
  }
  if (/webhook|post request|incoming event/.test(lower)) {
    return [
      {
        type: 'SET_TRIGGER',
        id: 'trig-1',
        nodeType: 'trigger.webhook',
        label: 'Webhook Trigger',
        config: { requireSecret: false },
      },
    ];
  }
  if (/folder|file appears|new file|watch|downloads|inbox/.test(lower)) {
    const folder = lower.includes('inbox') ? 'inbox' : 'downloads';
    return [
      {
        type: 'SET_TRIGGER',
        id: 'trig-1',
        nodeType: 'trigger.file_created',
        label: `Watch ${folder}`,
        config: { directory: folder, pattern: '*' },
      },
    ];
  }
  return [
    {
      type: 'SET_TRIGGER',
      id: 'trig-1',
      nodeType: 'trigger.manual',
      label: 'Manual Trigger',
      config: { payload: JSON.stringify({ message: 'Hello from FlowLite', count: 5, filename: 'report.pdf' }) },
    },
  ];
}

export function buildDeterministicLogicPatches(prompt: string): LiveBuildPatch[] {
  const lower = prompt.toLowerCase();
  if (/\.pdf|pdf/.test(lower)) {
    return [
      {
        type: 'SET_CONDITION',
        id: 'cond-1',
        nodeType: 'logic.if_else',
        label: 'Is PDF File?',
        leftExpression: 'input.filename',
        operator: 'ends_with',
        rightValue: '.pdf',
      },
    ];
  }
  if (/\.csv|csv/.test(lower)) {
    return [
      {
        type: 'SET_CONDITION',
        id: 'cond-1',
        nodeType: 'logic.if_else',
        label: 'Is CSV File?',
        leftExpression: 'input.filename',
        operator: 'ends_with',
        rightValue: '.csv',
      },
    ];
  }
  if (/error|fail|status|alert|high|threshold|>/.test(lower)) {
    return [
      {
        type: 'SET_CONDITION',
        id: 'cond-1',
        nodeType: 'logic.if_else',
        label: 'Check Condition',
        leftExpression: 'input.count',
        operator: 'greater_than',
        rightValue: '2',
      },
    ];
  }
  if (/filter/.test(lower)) {
    return [
      {
        type: 'SET_CONDITION',
        id: 'filter-1',
        nodeType: 'logic.filter',
        label: 'Filter Items',
        condition: 'input != null',
      },
    ];
  }
  return [];
}

export interface DeterministicActionOptions {
  availableVaultKeys?: { name: string; provider: string }[];
}

export function buildDeterministicActionPatches(
  prompt: string,
  hasCondition: boolean,
  options: DeterministicActionOptions = {}
): LiveBuildPatch[] {
  const lower = prompt.toLowerCase();
  const patches: LiveBuildPatch[] = [];

  if (/desktop|notepad|open app/.test(lower)) {
    patches.push({
      type: 'ADD_NODE',
      id: 'act-desktop-1',
      nodeType: 'action.desktop_open_app',
      label: 'Open Notepad',
      config: { appName: 'notepad.exe', arguments: '' },
    });
  }
  if (/screenshot/.test(lower)) {
    patches.push({
      type: 'ADD_NODE',
      id: 'act-shot-1',
      nodeType: 'action.desktop_screenshot',
      label: 'Authorized Screenshot',
      config: { label: 'copilot-capture', confirmed: false },
    });
  }
  if (/move|organize|sort|archive/.test(lower)) {
    patches.push({
      type: 'ADD_NODE',
      id: 'act-move-1',
      nodeType: 'action.move_file',
      label: 'Move File to Archive',
      config: {
        source: '{{input.path}}',
        destination: 'archive/{{input.filename}}',
      },
    });
  }
  if (/http|api|fetch|github/.test(lower)) {
    patches.push({
      type: 'ADD_NODE',
      id: 'act-http-1',
      nodeType: 'action.http_request',
      label: 'HTTP Request',
      config: {
        method: 'GET',
        url: lower.includes('github')
          ? 'https://api.github.com/repos/facebook/react'
          : 'https://httpbin.org/get',
        headers: '{}',
        timeoutMs: 10000,
      },
    });
  }
  if (/discord/.test(lower)) {
    patches.push({
      type: 'ADD_NODE',
      id: 'act-discord-1',
      nodeType: 'action.discord_webhook',
      label: 'Send Discord Alert',
      config: { content: 'FlowLite update: {{input.message}}' },
    });
  }
  if (/telegram/.test(lower)) {
    patches.push({
      type: 'ADD_NODE',
      id: 'act-tg-1',
      nodeType: 'action.telegram_message',
      label: 'Send Telegram Message',
      config: { chatId: '', text: 'FlowLite update: {{input.message}}' },
    });
  }
  if (/\bai agent\b|\bsummarize\b|\banalyze with ai\b|\bgpt\b|\bclaude\b|\bllm\b|\bopenai\b|\banthropic\b|\bgroq\b/.test(lower)) {
    const savedKeys = options.availableVaultKeys ?? [];
    const prefersAnthropic = lower.includes('claude') || lower.includes('anthropic');
    const prefersGroq = lower.includes('groq');
    const matchedKey =
      savedKeys.find((k) => (prefersAnthropic ? k.provider === 'anthropic' : prefersGroq ? k.provider === 'groq' : k.provider === 'openai')) ??
      savedKeys[0];
    const credentialKeyName =
      matchedKey?.name || (prefersAnthropic ? 'ANTHROPIC_API_KEY' : prefersGroq ? 'GROQ_API_KEY' : 'OPENAI_API_KEY');
    patches.push({
      type: 'ADD_NODE',
      id: 'act-ai-1',
      nodeType: 'action.ai_agent',
      label: matchedKey ? `AI Agent (${matchedKey.name})` : 'AI Agent (Your API Key)',
      config: {
        credentialKeyName,
        model: '',
        systemPrompt: 'You are a helpful automation agent. Respond clearly and concisely.',
        prompt: 'Process this input: {{input.message}}',
        jsonOutput: false,
        temperature: 0.4,
      },
    });
  }
  if (/gmail/.test(lower)) {
    const isList = /search|list|read|inbox|unread|fetch/.test(lower);
    patches.push({
      type: 'ADD_NODE',
      id: 'act-gmail-1',
      nodeType: isList ? 'action.gmail_list' : 'action.gmail_send',
      label: isList ? 'Gmail: List Emails' : 'Gmail: Send Email',
      config: isList
        ? { query: 'is:unread', maxResults: 10 }
        : { to: '', subject: 'FlowLite Update', body: '{{input.message}}' },
    });
  }
  if (/google sheets|\bsheet\b|spreadsheet/.test(lower)) {
    patches.push({
      type: 'ADD_NODE',
      id: 'act-sheets-1',
      nodeType: 'action.sheets_append',
      label: 'Google Sheets: Append Row',
      config: { spreadsheetId: '', range: 'Sheet1!A:Z', values: '["{{input.message}}","{{now()}}"]' },
    });
  }
  if (/google calendar|\bcalendar event\b|\bschedule meeting\b/.test(lower)) {
    patches.push({
      type: 'ADD_NODE',
      id: 'act-cal-1',
      nodeType: 'action.calendar_create_event',
      label: 'Google Calendar: Create Event',
      config: { calendarId: 'primary', summary: 'FlowLite Event', startIso: '', endIso: '', description: '{{input.message}}' },
    });
  }
  if (/google drive|\bdrive files\b/.test(lower)) {
    patches.push({
      type: 'ADD_NODE',
      id: 'act-drive-1',
      nodeType: 'action.drive_list_files',
      label: 'Google Drive: List Files',
      config: { query: 'trashed = false', pageSize: 10 },
    });
  }
  if (/slack/.test(lower)) {
    patches.push({
      type: 'ADD_NODE',
      id: 'act-slack-1',
      nodeType: 'action.slack_message',
      label: 'Slack: Send Message',
      config: { channel: '#general', text: 'FlowLite update: {{input.message}}' },
    });
  }
  if (/\bteams\b/.test(lower)) {
    patches.push({
      type: 'ADD_NODE',
      id: 'act-teams-1',
      nodeType: 'action.teams_message',
      label: 'Microsoft Teams: Send Alert',
      config: { title: 'FlowLite Alert', text: '{{input.message}}' },
    });
  }
  if (/sendgrid/.test(lower)) {
    patches.push({
      type: 'ADD_NODE',
      id: 'act-sg-1',
      nodeType: 'action.sendgrid_email',
      label: 'SendGrid: Send Email',
      config: { to: '', subject: 'FlowLite Notification', text: '{{input.message}}' },
    });
  }
  if (/resend/.test(lower)) {
    patches.push({
      type: 'ADD_NODE',
      id: 'act-resend-1',
      nodeType: 'action.resend_email',
      label: 'Resend: Send Email',
      config: { to: '', subject: 'FlowLite Alert', html: '<p>{{input.message}}</p>' },
    });
  }
  if (/twilio|\bsms\b|text message/.test(lower)) {
    patches.push({
      type: 'ADD_NODE',
      id: 'act-twilio-1',
      nodeType: 'action.twilio_sms',
      label: 'Twilio: Send SMS',
      config: { to: '', body: 'FlowLite: {{input.message}}' },
    });
  }
  if (/notion/.test(lower)) {
    patches.push({
      type: 'ADD_NODE',
      id: 'act-notion-1',
      nodeType: 'action.notion_create_page',
      label: 'Notion: Create Page',
      config: { databaseId: '', title: 'FlowLite Entry', content: '{{input.message}}' },
    });
  }
  if (/airtable/.test(lower)) {
    patches.push({
      type: 'ADD_NODE',
      id: 'act-airtable-1',
      nodeType: 'action.airtable_create_record',
      label: 'Airtable: Create Record',
      config: { baseId: '', tableName: 'Tasks', fieldsJson: '{"Name":"{{input.message}}"}' },
    });
  }
  if (/trello/.test(lower)) {
    patches.push({
      type: 'ADD_NODE',
      id: 'act-trello-1',
      nodeType: 'action.trello_create_card',
      label: 'Trello: Create Card',
      config: { listId: '', name: 'New Task: {{input.message}}', desc: '' },
    });
  }
  if (/linear/.test(lower)) {
    patches.push({
      type: 'ADD_NODE',
      id: 'act-linear-1',
      nodeType: 'action.linear_create_issue',
      label: 'Linear: Create Issue',
      config: { teamId: '', title: 'Follow up: {{input.message}}', description: '' },
    });
  }
  if (/jira/.test(lower)) {
    patches.push({
      type: 'ADD_NODE',
      id: 'act-jira-1',
      nodeType: 'action.jira_create_issue',
      label: 'Jira: Create Issue',
      config: { projectKey: 'ENG', summary: '{{input.message}}', issueType: 'Task' },
    });
  }
  if (/clickup/.test(lower)) {
    patches.push({
      type: 'ADD_NODE',
      id: 'act-clickup-1',
      nodeType: 'action.clickup_create_task',
      label: 'ClickUp: Create Task',
      config: { listId: '', name: '{{input.message}}', description: '' },
    });
  }
  if (/asana/.test(lower)) {
    patches.push({
      type: 'ADD_NODE',
      id: 'act-asana-1',
      nodeType: 'action.asana_create_task',
      label: 'Asana: Create Task',
      config: { projectId: '', name: '{{input.message}}', notes: '' },
    });
  }
  if (/stripe/.test(lower)) {
    patches.push({
      type: 'ADD_NODE',
      id: 'act-stripe-1',
      nodeType: 'action.stripe_list_charges',
      label: 'Stripe: List Charges',
      config: { limit: 10 },
    });
  }
  if (/hubspot/.test(lower)) {
    patches.push({
      type: 'ADD_NODE',
      id: 'act-hubspot-1',
      nodeType: 'action.hubspot_create_contact',
      label: 'HubSpot: Create Contact',
      config: { email: '', firstName: '', lastName: '' },
    });
  }
  if (/shopify/.test(lower)) {
    patches.push({
      type: 'ADD_NODE',
      id: 'act-shopify-1',
      nodeType: 'action.shopify_list_orders',
      label: 'Shopify: List Orders',
      config: { status: 'any', limit: 10 },
    });
  }
  if (/supabase/.test(lower)) {
    patches.push({
      type: 'ADD_NODE',
      id: 'act-supa-1',
      nodeType: 'action.supabase_query',
      label: 'Supabase: Query Table',
      config: { table: 'events', operation: 'select', payloadJson: '{}', limit: 20 },
    });
  }
  if (/write|save|log file|report|output/.test(lower)) {
    patches.push({
      type: 'ADD_NODE',
      id: 'act-write-1',
      nodeType: 'action.write_file',
      label: 'Write Output File',
      config: {
        path: 'output/result.txt',
        content: 'Processed: {{input.message}}\n',
        append: true,
      },
    });
  }
  if ((/notify|notification|alert/.test(lower) || (/email/.test(lower) && !/gmail|sendgrid|resend/.test(lower))) || patches.length === 0) {
    patches.push({
      type: 'ADD_NODE',
      id: 'act-notify-1',
      nodeType: 'action.notify',
      label: 'Send Notification',
      config: {
        title: 'FlowLite Automation',
        message: 'Completed: {{input.message}}',
        level: 'info',
      },
    });
  }
  if (hasCondition && patches.length === 1) {
    patches.push({
      type: 'ADD_NODE',
      id: 'act-log-false',
      nodeType: 'utility.logger',
      label: 'Log Skipped Branch',
      config: { message: 'Condition did not match: {{input.filename}}', level: 'info' },
    });
  }

  return patches;
}
