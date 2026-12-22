import { findNodeDefinition } from './nodeRegistry';
import { validateWorkflowGraph } from './validation';
import type {
  LiveBuildPatch,
  LiveBuildSafetyWarning,
  NodeDefinition,
  ValidationIssue,
  WorkflowEdge,
  WorkflowNode,
} from './types';

export interface LiveBuildGraphState {
  name: string;
  description: string;
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
}

export interface PatchValidationResult {
  valid: boolean;
  error?: string;
  sanitized?: LiveBuildPatch;
}

export interface PatchApplyResult {
  applied: boolean;
  error?: string;
  state: LiveBuildGraphState;
  highlightNodeId?: string;
  highlightMode?: 'new' | 'updating';
  summary: string;
}

const VALID_PATCH_TYPES = new Set<LiveBuildPatch['type']>([
  'ADD_NODE',
  'UPDATE_NODE',
  'DELETE_NODE',
  'CONNECT_NODES',
  'DISCONNECT_NODES',
  'UPDATE_CONFIGURATION',
  'SET_TRIGGER',
  'SET_CONDITION',
  'SET_METADATA',
]);

function safeString(val: unknown, fallback = ''): string {
  if (typeof val === 'string') return val.trim();
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  return fallback;
}

function sanitizeConfig(
  def: NodeDefinition | undefined,
  rawConfig: unknown,
  existingConfig: Record<string, unknown> = {}
): Record<string, unknown> {
  const base: Record<string, unknown> = {
    ...(def?.defaultConfig ?? {}),
    ...existingConfig,
  };
  if (!rawConfig || typeof rawConfig !== 'object' || Array.isArray(rawConfig)) {
    return base;
  }
  const input = rawConfig as Record<string, unknown>;
  for (const [k, v] of Object.entries(input)) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    if (v === undefined) continue;
    const field = def?.configFields.find((f) => f.key === k);
    if (field?.type === 'boolean') {
      base[k] = typeof v === 'boolean' ? v : v === 'true' || v === 1;
    } else if (field?.type === 'number') {
      const n = Number(v);
      if (Number.isFinite(n)) base[k] = n;
    } else if (field?.type === 'json') {
      base[k] = typeof v === 'string' ? v : JSON.stringify(v);
    } else if (typeof v === 'object' && v !== null) {
      base[k] = JSON.stringify(v);
    } else {
      base[k] = v;
    }
  }
  return base;
}

/**
 * Pure topological left-to-right auto-layout with vertical branch spreading.
 * O(V + E) so it stays instantaneous even on low-end machines.
 */
export function autoLayoutNodes(nodes: WorkflowNode[], edges: WorkflowEdge[]): WorkflowNode[] {
  if (nodes.length === 0) return nodes;

  const nodeIds = new Set(nodes.map((n) => n.id));
  const inDegree = new Map<string, number>();
  const children = new Map<string, string[]>();
  const col = new Map<string, number>();

  for (const n of nodes) {
    inDegree.set(n.id, 0);
    children.set(n.id, []);
    col.set(n.id, 0);
  }

  for (const e of edges) {
    if (!nodeIds.has(e.source) || !nodeIds.has(e.target) || e.source === e.target) continue;
    children.get(e.source)!.push(e.target);
    inDegree.set(e.target, (inDegree.get(e.target) ?? 0) + 1);
  }

  const queue: string[] = [];
  for (const n of nodes) {
    if ((inDegree.get(n.id) ?? 0) === 0 || n.data.nodeType.startsWith('trigger.')) {
      if (!queue.includes(n.id)) queue.push(n.id);
    }
  }

  const visited = new Set<string>();
  let guard = 0;
  while (queue.length > 0 && guard < nodes.length * 4) {
    guard++;
    const curr = queue.shift()!;
    visited.add(curr);
    const currCol = col.get(curr) ?? 0;
    for (const next of children.get(curr) ?? []) {
      const nextCol = Math.max(col.get(next) ?? 0, currCol + 1);
      col.set(next, nextCol);
      inDegree.set(next, (inDegree.get(next) ?? 1) - 1);
      if ((inDegree.get(next) ?? 0) <= 0 && !visited.has(next)) {
        queue.push(next);
      }
    }
  }

  // Group nodes by column while preserving insertion order
  const columns = new Map<number, WorkflowNode[]>();
  for (const n of nodes) {
    const c = col.get(n.id) ?? 0;
    if (!columns.has(c)) columns.set(c, []);
    columns.get(c)!.push(n);
  }

  const X_START = 80;
  const X_STEP = 310;
  const Y_CENTER = 220;
  const Y_STEP = 160;

  const posMap = new Map<string, { x: number; y: number }>();
  for (const [c, list] of columns.entries()) {
    const totalHeight = (list.length - 1) * Y_STEP;
    const startY = Y_CENTER - totalHeight / 2;
    list.forEach((node, idx) => {
      posMap.set(node.id, {
        x: Math.round(X_START + c * X_STEP),
        y: Math.round(startY + idx * Y_STEP),
      });
    });
  }

  return nodes.map((n) => ({
    ...n,
    position: posMap.get(n.id) ?? n.position,
  }));
}

function getEdgeHandle(
  sourceNode: WorkflowNode,
  requested: string | undefined,
  extraNodes: NodeDefinition[]
): string | null {
  const def = findNodeDefinition(sourceNode.data.nodeType, extraNodes);
  if (!def || def.outputs.length === 0) return null;
  if (requested && def.outputs.some((o) => o.id === requested)) {
    return requested;
  }
  return def.outputs[0].id;
}

function getTargetHandle(
  targetNode: WorkflowNode,
  requested: string | undefined,
  extraNodes: NodeDefinition[]
): string | null {
  const def = findNodeDefinition(targetNode.data.nodeType, extraNodes);
  if (!def || def.inputs.length === 0) return null;
  if (requested && def.inputs.some((i) => i.id === requested)) {
    return requested;
  }
  return def.inputs[0].id;
}

function edgeLabelForHandle(handle: string | null, explicit?: string): string | undefined {
  if (explicit && explicit.trim()) return explicit.trim();
  if (handle === 'true') return 'True';
  if (handle === 'false') return 'False';
  if (handle === 'case_a') return 'Case A';
  if (handle === 'case_b') return 'Case B';
  if (handle === 'default') return 'Default';
  return undefined;
}

export function validatePatch(
  raw: unknown,
  state: LiveBuildGraphState,
  extraNodes: NodeDefinition[] = []
): PatchValidationResult {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { valid: false, error: 'Patch must be a JSON object.' };
  }
  const op = raw as Record<string, unknown>;
  const type = safeString(op.type) as LiveBuildPatch['type'];
  if (!VALID_PATCH_TYPES.has(type)) {
    return { valid: false, error: `Unsupported patch type "${type}".` };
  }

  switch (type) {
    case 'ADD_NODE': {
      const id = safeString(op.id);
      const nodeType = safeString(op.nodeType);
      if (!id) return { valid: false, error: 'ADD_NODE requires a non-empty id.' };
      if (!nodeType) return { valid: false, error: 'ADD_NODE requires a nodeType.' };
      const def = findNodeDefinition(nodeType, extraNodes);
      if (!def) {
        return { valid: false, error: `Unknown FlowLite nodeType "${nodeType}".` };
      }
      return {
        valid: true,
        sanitized: {
          type: 'ADD_NODE',
          id,
          nodeType: def.type,
          label: safeString(op.label, def.name) || def.name,
          description: safeString(op.description) || def.description,
          config: sanitizeConfig(def, op.config),
          connectFrom: safeString(op.connectFrom) || undefined,
          sourceHandle: safeString(op.sourceHandle) || undefined,
          edgeLabel: safeString(op.edgeLabel) || undefined,
        },
      };
    }

    case 'UPDATE_NODE': {
      const id = safeString(op.id);
      const existing = state.nodes.find((n) => n.id === id);
      if (!existing) return { valid: false, error: `Node "${id}" not found for UPDATE_NODE.` };
      const nextNodeType = safeString(op.nodeType) || existing.data.nodeType;
      const def = findNodeDefinition(nextNodeType, extraNodes);
      if (!def) return { valid: false, error: `Unknown nodeType "${nextNodeType}".` };
      return {
        valid: true,
        sanitized: {
          type: 'UPDATE_NODE',
          id,
          nodeType: def.type,
          label: safeString(op.label) || existing.data.label,
          description: op.description !== undefined ? safeString(op.description) : existing.data.description,
          config:
            op.config !== undefined
              ? sanitizeConfig(def, op.config, nextNodeType === existing.data.nodeType ? existing.data.config : {})
              : undefined,
        },
      };
    }

    case 'DELETE_NODE': {
      const id = safeString(op.id);
      if (!state.nodes.some((n) => n.id === id)) {
        return { valid: false, error: `Node "${id}" not found for DELETE_NODE.` };
      }
      return { valid: true, sanitized: { type: 'DELETE_NODE', id } };
    }

    case 'CONNECT_NODES': {
      const source = safeString(op.source);
      const target = safeString(op.target);
      if (!source || !target) {
        return { valid: false, error: 'CONNECT_NODES requires source and target ids.' };
      }
      if (source === target) {
        return { valid: false, error: 'Self-loop edges are not allowed.' };
      }
      const srcNode = state.nodes.find((n) => n.id === source);
      const tgtNode = state.nodes.find((n) => n.id === target);
      if (!srcNode) return { valid: false, error: `Source node "${source}" does not exist.` };
      if (!tgtNode) return { valid: false, error: `Target node "${target}" does not exist.` };
      const srcDef = findNodeDefinition(srcNode.data.nodeType, extraNodes);
      const tgtDef = findNodeDefinition(tgtNode.data.nodeType, extraNodes);
      if (srcDef && srcDef.outputs.length === 0) {
        return { valid: false, error: `Node "${source}" has no output handles.` };
      }
      if (tgtDef && tgtDef.inputs.length === 0) {
        return { valid: false, error: `Node "${target}" has no input handles (triggers cannot be targets).` };
      }
      const sourceHandle = getEdgeHandle(srcNode, safeString(op.sourceHandle) || undefined, extraNodes);
      const targetHandle = getTargetHandle(tgtNode, safeString(op.targetHandle) || undefined, extraNodes);
      const duplicate = state.edges.some(
        (e) =>
          e.source === source &&
          e.target === target &&
          (e.sourceHandle ?? null) === sourceHandle
      );
      if (duplicate) {
        return { valid: false, error: `Edge from "${source}" to "${target}" already exists.` };
      }
      return {
        valid: true,
        sanitized: {
          type: 'CONNECT_NODES',
          id: safeString(op.id) || `e-${source}-${target}-${sourceHandle ?? 'out'}`,
          source,
          target,
          sourceHandle: sourceHandle ?? undefined,
          targetHandle: targetHandle ?? undefined,
          label: edgeLabelForHandle(sourceHandle, safeString(op.label) || undefined),
        },
      };
    }

    case 'DISCONNECT_NODES': {
      const id = safeString(op.id) || undefined;
      const source = safeString(op.source) || undefined;
      const target = safeString(op.target) || undefined;
      if (!id && !(source && target)) {
        return { valid: false, error: 'DISCONNECT_NODES requires id or both source and target.' };
      }
      return { valid: true, sanitized: { type: 'DISCONNECT_NODES', id, source, target } };
    }

    case 'UPDATE_CONFIGURATION': {
      const id = safeString(op.id);
      const existing = state.nodes.find((n) => n.id === id);
      if (!existing) {
        return { valid: false, error: `Node "${id}" not found for UPDATE_CONFIGURATION.` };
      }
      if (!op.config || typeof op.config !== 'object' || Array.isArray(op.config)) {
        return { valid: false, error: 'UPDATE_CONFIGURATION requires a config object.' };
      }
      const def = findNodeDefinition(existing.data.nodeType, extraNodes);
      return {
        valid: true,
        sanitized: {
          type: 'UPDATE_CONFIGURATION',
          id,
          config: sanitizeConfig(def, op.config, existing.data.config),
        },
      };
    }

    case 'SET_TRIGGER': {
      const nodeType = safeString(op.nodeType);
      const def = findNodeDefinition(nodeType, extraNodes);
      if (!def || def.category !== 'triggers') {
        return { valid: false, error: `Invalid trigger nodeType "${nodeType}".` };
      }
      return {
        valid: true,
        sanitized: {
          type: 'SET_TRIGGER',
          id: safeString(op.id) || undefined,
          nodeType: def.type,
          label: safeString(op.label) || def.name,
          description: safeString(op.description) || def.description,
          config: sanitizeConfig(def, op.config),
        },
      };
    }

    case 'SET_CONDITION': {
      const id = safeString(op.id);
      if (!id) return { valid: false, error: 'SET_CONDITION requires an id.' };
      const nodeType =
        safeString(op.nodeType) === 'logic.filter' ? 'logic.filter' : 'logic.if_else';
      return {
        valid: true,
        sanitized: {
          type: 'SET_CONDITION',
          id,
          nodeType,
          label: safeString(op.label) || (nodeType === 'logic.filter' ? 'Filter' : 'If / Else'),
          description: safeString(op.description) || undefined,
          leftExpression: safeString(op.leftExpression) || undefined,
          operator: safeString(op.operator) || undefined,
          rightValue: op.rightValue !== undefined ? safeString(op.rightValue) : undefined,
          condition: safeString(op.condition) || undefined,
          connectFrom: safeString(op.connectFrom) || undefined,
        },
      };
    }

    case 'SET_METADATA': {
      return {
        valid: true,
        sanitized: {
          type: 'SET_METADATA',
          name: op.name !== undefined ? safeString(op.name) : undefined,
          description: op.description !== undefined ? safeString(op.description) : undefined,
        },
      };
    }
  }
}

export function applyPatch(
  state: LiveBuildGraphState,
  rawPatch: unknown,
  extraNodes: NodeDefinition[] = []
): PatchApplyResult {
  const check = validatePatch(rawPatch, state, extraNodes);
  if (!check.valid || !check.sanitized) {
    return {
      applied: false,
      error: check.error || 'Invalid patch',
      state,
      summary: `Skipped invalid patch: ${check.error}`,
    };
  }

  const patch = check.sanitized;
  let nodes = state.nodes;
  let edges = state.edges;
  let name = state.name;
  let description = state.description;
  let highlightNodeId: string | undefined;
  let highlightMode: 'new' | 'updating' | undefined;
  let summary = '';

  switch (patch.type) {
    case 'ADD_NODE': {
      const existing = nodes.find((n) => n.id === patch.id);
      const def = findNodeDefinition(patch.nodeType, extraNodes)!;
      if (existing) {
        nodes = nodes.map((n) =>
          n.id === patch.id
            ? {
                ...n,
                data: {
                  ...n.data,
                  nodeType: def.type,
                  label: patch.label,
                  description: patch.description ?? n.data.description,
                  config: sanitizeConfig(def, patch.config, n.data.config),
                },
              }
            : n
        );
        highlightNodeId = patch.id;
        highlightMode = 'updating';
        summary = `Updated node "${patch.label}"`;
      } else {
        const newNode: WorkflowNode = {
          id: patch.id,
          type: 'flowNode',
          position: { x: 80 + nodes.length * 300, y: 220 },
          data: {
            nodeType: def.type,
            label: patch.label,
            description: patch.description ?? def.description,
            config: sanitizeConfig(def, patch.config),
          },
        };
        nodes = [...nodes, newNode];
        highlightNodeId = patch.id;
        highlightMode = 'new';
        summary = `Added "${patch.label}" (${def.name})`;

        if (patch.connectFrom && !def.inputs.every(() => false) && def.inputs.length > 0) {
          const src = nodes.find((n) => n.id === patch.connectFrom);
          if (src && src.id !== newNode.id) {
            const sourceHandle = getEdgeHandle(src, patch.sourceHandle, extraNodes);
            const targetHandle = getTargetHandle(newNode, undefined, extraNodes);
            const already = edges.some(
              (e) =>
                e.source === src.id &&
                e.target === newNode.id &&
                (e.sourceHandle ?? null) === sourceHandle
            );
            if (!already) {
              edges = [
                ...edges,
                {
                  id: `e-${src.id}-${newNode.id}-${sourceHandle ?? 'out'}`,
                  source: src.id,
                  target: newNode.id,
                  sourceHandle,
                  targetHandle,
                  label: edgeLabelForHandle(sourceHandle, patch.edgeLabel),
                },
              ];
            }
          }
        }
      }
      nodes = autoLayoutNodes(nodes, edges);
      break;
    }

    case 'UPDATE_NODE': {
      nodes = nodes.map((n) => {
        if (n.id !== patch.id) return n;
        const nextType = patch.nodeType ?? n.data.nodeType;
        return {
          ...n,
          data: {
            ...n.data,
            nodeType: nextType,
            label: patch.label ?? n.data.label,
            description: patch.description !== undefined ? patch.description : n.data.description,
            config: patch.config ?? n.data.config,
          },
        };
      });
      highlightNodeId = patch.id;
      highlightMode = 'updating';
      summary = `Updated node "${patch.label ?? patch.id}"`;
      break;
    }

    case 'DELETE_NODE': {
      const removed = nodes.find((n) => n.id === patch.id);
      nodes = nodes.filter((n) => n.id !== patch.id);
      edges = edges.filter((e) => e.source !== patch.id && e.target !== patch.id);
      nodes = autoLayoutNodes(nodes, edges);
      summary = `Removed "${removed?.data.label ?? patch.id}"`;
      break;
    }

    case 'CONNECT_NODES': {
      const srcNode = nodes.find((n) => n.id === patch.source)!;
      const tgtNode = nodes.find((n) => n.id === patch.target)!;
      const sourceHandle = getEdgeHandle(srcNode, patch.sourceHandle, extraNodes);
      const targetHandle = getTargetHandle(tgtNode, patch.targetHandle, extraNodes);
      edges = [
        ...edges,
        {
          id: patch.id || `e-${patch.source}-${patch.target}-${sourceHandle ?? 'out'}`,
          source: patch.source,
          target: patch.target,
          sourceHandle,
          targetHandle,
          label: edgeLabelForHandle(sourceHandle, patch.label),
        },
      ];
      nodes = autoLayoutNodes(nodes, edges);
      highlightNodeId = patch.target;
      highlightMode = 'updating';
      summary = `Connected "${srcNode.data.label}" → "${tgtNode.data.label}"`;
      break;
    }

    case 'DISCONNECT_NODES': {
      edges = edges.filter((e) => {
        if (patch.id && e.id === patch.id) return false;
        if (patch.source && patch.target && e.source === patch.source && e.target === patch.target) {
          return false;
        }
        return true;
      });
      nodes = autoLayoutNodes(nodes, edges);
      summary = 'Disconnected nodes';
      break;
    }

    case 'UPDATE_CONFIGURATION': {
      const target = nodes.find((n) => n.id === patch.id)!;
      nodes = nodes.map((n) =>
        n.id === patch.id
          ? {
              ...n,
              data: {
                ...n.data,
                config: patch.config,
              },
            }
          : n
      );
      highlightNodeId = patch.id;
      highlightMode = 'updating';
      summary = `Configured "${target.data.label}"`;
      break;
    }

    case 'SET_TRIGGER': {
      const def = findNodeDefinition(patch.nodeType, extraNodes)!;
      const existingTrigger = nodes.find((n) => n.data.nodeType.startsWith('trigger.'));
      if (existingTrigger) {
        nodes = nodes.map((n) =>
          n.id === existingTrigger.id
            ? {
                ...n,
                data: {
                  ...n.data,
                  nodeType: def.type,
                  label: patch.label || def.name,
                  description: patch.description || def.description,
                  config: sanitizeConfig(def, patch.config),
                },
              }
            : n
        );
        highlightNodeId = existingTrigger.id;
        highlightMode = 'updating';
        summary = `Changed trigger to "${patch.label || def.name}"`;
      } else {
        const trigId = patch.id || 'trig-1';
        const trigNode: WorkflowNode = {
          id: trigId,
          type: 'flowNode',
          position: { x: 80, y: 220 },
          data: {
            nodeType: def.type,
            label: patch.label || def.name,
            description: patch.description || def.description,
            config: sanitizeConfig(def, patch.config),
          },
        };
        nodes = autoLayoutNodes([trigNode, ...nodes], edges);
        highlightNodeId = trigId;
        highlightMode = 'new';
        summary = `Added trigger "${patch.label || def.name}"`;
      }
      break;
    }

    case 'SET_CONDITION': {
      const condType = patch.nodeType || 'logic.if_else';
      const def = findNodeDefinition(condType, extraNodes)!;
      const condConfig: Record<string, unknown> =
        condType === 'logic.filter'
          ? { condition: patch.condition || 'input != null' }
          : {
              leftExpression: patch.leftExpression || 'input.filename',
              operator: patch.operator || 'ends_with',
              rightValue: patch.rightValue ?? '',
            };
      const existing = nodes.find((n) => n.id === patch.id);
      if (existing) {
        nodes = nodes.map((n) =>
          n.id === patch.id
            ? {
                ...n,
                data: {
                  ...n.data,
                  nodeType: def.type,
                  label: patch.label || n.data.label,
                  description: patch.description ?? n.data.description,
                  config: sanitizeConfig(def, condConfig, n.data.config),
                },
              }
            : n
        );
        highlightNodeId = patch.id;
        highlightMode = 'updating';
        summary = `Updated condition "${patch.label || existing.data.label}"`;
      } else {
        const condNode: WorkflowNode = {
          id: patch.id,
          type: 'flowNode',
          position: { x: 80 + nodes.length * 300, y: 220 },
          data: {
            nodeType: def.type,
            label: patch.label || def.name,
            description: patch.description ?? def.description,
            config: sanitizeConfig(def, condConfig),
          },
        };
        nodes = [...nodes, condNode];
        if (patch.connectFrom) {
          const src = nodes.find((n) => n.id === patch.connectFrom);
          if (src && src.id !== condNode.id) {
            const sourceHandle = getEdgeHandle(src, undefined, extraNodes);
            edges = [
              ...edges,
              {
                id: `e-${src.id}-${condNode.id}-${sourceHandle ?? 'out'}`,
                source: src.id,
                target: condNode.id,
                sourceHandle,
                targetHandle: 'in',
              },
            ];
          }
        }
        nodes = autoLayoutNodes(nodes, edges);
        highlightNodeId = patch.id;
        highlightMode = 'new';
        summary = `Added condition "${condNode.data.label}"`;
      }
      break;
    }

    case 'SET_METADATA': {
      if (patch.name) name = patch.name;
      if (patch.description !== undefined) description = patch.description;
      summary = `Updated workflow metadata`;
      break;
    }
  }

  return {
    applied: true,
    state: { name, description, nodes, edges },
    highlightNodeId,
    highlightMode,
    summary,
  };
}

export function inspectWorkflowSafety(
  nodes: WorkflowNode[],
  extraNodes: NodeDefinition[] = []
): LiveBuildSafetyWarning[] {
  const warnings: LiveBuildSafetyWarning[] = [];
  for (const node of nodes) {
    const def = findNodeDefinition(node.data.nodeType, extraNodes);
    if (def?.destructive || node.data.nodeType === 'action.delete_file') {
      warnings.push({
        nodeId: node.id,
        nodeLabel: node.data.label,
        nodeType: node.data.nodeType,
        severity: 'high',
        reason: 'Permanently deletes files inside the sandboxed workspace. Explicit confirmation is required.',
      });
    } else if (node.data.nodeType === 'action.shell_command') {
      warnings.push({
        nodeId: node.id,
        nodeLabel: node.data.label,
        nodeType: node.data.nodeType,
        severity: 'high',
        reason: 'Runs a system command (must be allowlisted in Settings). Review arguments before activation.',
      });
    } else if (
      node.data.nodeType === 'action.telegram_message' ||
      node.data.nodeType === 'action.discord_webhook'
    ) {
      warnings.push({
        nodeId: node.id,
        nodeLabel: node.data.label,
        nodeType: node.data.nodeType,
        severity: 'medium',
        reason: 'Sends external messages to a third-party chat service when triggered.',
      });
    } else if (node.data.nodeType === 'action.write_file' && node.data.config?.append === false) {
      warnings.push({
        nodeId: node.id,
        nodeLabel: node.data.label,
        nodeType: node.data.nodeType,
        severity: 'medium',
        reason: 'May overwrite an existing file at the target path when executed.',
      });
    }
  }
  return warnings;
}

export function validateLiveBuildGraph(
  state: LiveBuildGraphState,
  extraNodes: NodeDefinition[] = []
): ValidationIssue[] {
  return validateWorkflowGraph(state.nodes, state.edges, extraNodes);
}
