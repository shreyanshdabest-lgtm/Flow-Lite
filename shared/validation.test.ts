import test from 'node:test';
import assert from 'node:assert/strict';
import { topologicalSort, validateWorkflowGraph } from './validation';
import type { WorkflowEdge, WorkflowNode } from './types';

test('validates missing required config and cycles', () => {
  const nodes: WorkflowNode[] = [
    {
      id: 'a',
      type: 'flowNode',
      position: { x: 0, y: 0 },
      data: { nodeType: 'trigger.manual', label: 'Start', config: { payload: '{}' } },
    },
    {
      id: 'b',
      type: 'flowNode',
      position: { x: 200, y: 0 },
      data: { nodeType: 'action.http_request', label: 'Fetch', config: { method: 'GET', url: '' } },
    },
  ];
  const edges: WorkflowEdge[] = [{ id: 'e1', source: 'a', target: 'b' }];

  const issues = validateWorkflowGraph(nodes, edges);
  assert.ok(issues.some((i) => i.severity === 'error' && i.nodeId === 'b'));

  const cyclicEdges: WorkflowEdge[] = [
    { id: 'e1', source: 'a', target: 'b' },
    { id: 'e2', source: 'b', target: 'a' },
  ];
  assert.throws(() => topologicalSort(nodes, cyclicEdges), /cycle/);
});

test('sorts DAG in dependency order', () => {
  const nodes: WorkflowNode[] = [
    { id: 'n3', type: 'flowNode', position: { x: 0, y: 0 }, data: { nodeType: 'utility.logger', label: 'Log', config: {} } },
    { id: 'n1', type: 'flowNode', position: { x: 0, y: 0 }, data: { nodeType: 'trigger.manual', label: 'Start', config: {} } },
    { id: 'n2', type: 'flowNode', position: { x: 0, y: 0 }, data: { nodeType: 'utility.datetime', label: 'Time', config: {} } },
  ];
  const edges: WorkflowEdge[] = [
    { id: 'e1', source: 'n1', target: 'n2' },
    { id: 'e2', source: 'n2', target: 'n3' },
  ];
  assert.deepEqual(topologicalSort(nodes, edges), ['n1', 'n2', 'n3']);
});
