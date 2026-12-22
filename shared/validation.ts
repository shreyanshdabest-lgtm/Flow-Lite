import type { NodeDefinition, ValidationIssue, WorkflowEdge, WorkflowNode } from './types';
import { findNodeDefinition } from './nodeRegistry';

export function validateWorkflowGraph(
  nodes: WorkflowNode[],
  edges: WorkflowEdge[],
  extraNodes: NodeDefinition[] = []
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];

  if (nodes.length === 0) {
    issues.push({ severity: 'error', message: 'Workflow has no nodes.' });
    return issues;
  }

  const nodeIds = new Set<string>();
  for (const node of nodes) {
    if (nodeIds.has(node.id)) {
      issues.push({
        severity: 'error',
        nodeId: node.id,
        message: `Duplicate node ID detected: ${node.id}`,
      });
    }
    nodeIds.add(node.id);

    const def = findNodeDefinition(node.data?.nodeType || node.type, extraNodes);
    if (!def) {
      issues.push({
        severity: 'error',
        nodeId: node.id,
        message: `Unknown node type "${node.data?.nodeType || node.type}" on "${node.data?.label || node.id}".`,
      });
      continue;
    }

    // Validate required config fields
    for (const field of def.configFields) {
      if (field.required) {
        const val = node.data?.config?.[field.key];
        if (val === undefined || val === null || String(val).trim() === '') {
          issues.push({
            severity: 'error',
            nodeId: node.id,
            message: `Node "${node.data.label}" is missing required field "${field.label}".`,
          });
        }
      }
      if (field.type === 'json') {
        const raw = node.data?.config?.[field.key];
        if (typeof raw === 'string' && raw.trim() !== '') {
          try {
            JSON.parse(raw);
          } catch {
            issues.push({
              severity: 'error',
              nodeId: node.id,
              message: `Node "${node.data.label}" has invalid JSON in "${field.label}".`,
            });
          }
        }
      }
    }

    if (def.destructive && !node.data?.config?.confirmed) {
      issues.push({
        severity: 'warning',
        nodeId: node.id,
        message: `Destructive node "${node.data.label}" requires confirmation before it can execute.`,
      });
    }
  }

  // Validate edges
  for (const edge of edges) {
    if (!nodeIds.has(edge.source)) {
      issues.push({
        severity: 'error',
        message: `Edge "${edge.id}" references missing source node "${edge.source}".`,
      });
    }
    if (!nodeIds.has(edge.target)) {
      issues.push({
        severity: 'error',
        message: `Edge "${edge.id}" references missing target node "${edge.target}".`,
      });
    }
    if (edge.source === edge.target) {
      issues.push({
        severity: 'error',
        nodeId: edge.source,
        message: `Self-referencing edge on node "${edge.source}" is not allowed.`,
      });
    }
  }

  // Detect trigger nodes
  const triggerNodes = nodes.filter((n) => {
    const def = findNodeDefinition(n.data?.nodeType || n.type, extraNodes);
    return def?.category === 'triggers';
  });
  if (triggerNodes.length === 0) {
    issues.push({
      severity: 'warning',
      message: 'No trigger node found. Execution will start from root nodes with no incoming edges.',
    });
  }

  // Cycle detection via Kahn's algorithm
  const inDegree = new Map<string, number>();
  const adjacency = new Map<string, string[]>();
  for (const n of nodes) {
    inDegree.set(n.id, 0);
    adjacency.set(n.id, []);
  }
  for (const e of edges) {
    if (nodeIds.has(e.source) && nodeIds.has(e.target) && e.source !== e.target) {
      adjacency.get(e.source)!.push(e.target);
      inDegree.set(e.target, (inDegree.get(e.target) ?? 0) + 1);
    }
  }
  const queue: string[] = [];
  for (const [id, deg] of inDegree.entries()) {
    if (deg === 0) queue.push(id);
  }
  let visited = 0;
  while (queue.length > 0) {
    const curr = queue.shift()!;
    visited++;
    for (const next of adjacency.get(curr) ?? []) {
      const nextDeg = (inDegree.get(next) ?? 0) - 1;
      inDegree.set(next, nextDeg);
      if (nextDeg === 0) queue.push(next);
    }
  }
  if (visited < nodes.length) {
    issues.push({
      severity: 'error',
      message: 'Workflow contains a cycle. Remove circular connections before executing.',
    });
  }

  return issues;
}

/**
 * Returns topologically sorted node IDs. Throws if graph has a cycle.
 */
export function topologicalSort(nodes: WorkflowNode[], edges: WorkflowEdge[]): string[] {
  const nodeIds = new Set(nodes.map((n) => n.id));
  const inDegree = new Map<string, number>();
  const adjacency = new Map<string, string[]>();

  for (const n of nodes) {
    inDegree.set(n.id, 0);
    adjacency.set(n.id, []);
  }
  for (const e of edges) {
    if (nodeIds.has(e.source) && nodeIds.has(e.target) && e.source !== e.target) {
      adjacency.get(e.source)!.push(e.target);
      inDegree.set(e.target, (inDegree.get(e.target) ?? 0) + 1);
    }
  }

  const queue: string[] = [];
  for (const n of nodes) {
    if ((inDegree.get(n.id) ?? 0) === 0) {
      queue.push(n.id);
    }
  }

  const order: string[] = [];
  while (queue.length > 0) {
    const curr = queue.shift()!;
    order.push(curr);
    for (const next of adjacency.get(curr) ?? []) {
      const d = (inDegree.get(next) ?? 0) - 1;
      inDegree.set(next, d);
      if (d === 0) queue.push(next);
    }
  }

  if (order.length < nodes.length) {
    throw new Error('Cannot determine execution order: workflow contains a cycle.');
  }

  return order;
}
