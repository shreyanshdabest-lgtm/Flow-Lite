import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyPatch,
  autoLayoutNodes,
  inspectWorkflowSafety,
  validatePatch,
  type LiveBuildGraphState,
} from './liveBuild';

const emptyState = (): LiveBuildGraphState => ({
  name: 'Untitled Live Workflow',
  description: '',
  nodes: [],
  edges: [],
});

test('SET_TRIGGER and incremental ADD_NODE with connectFrom build valid connected graph', () => {
  let state = emptyState();

  const r1 = applyPatch(state, {
    type: 'SET_TRIGGER',
    id: 'trig-1',
    nodeType: 'trigger.file_created',
    label: 'Watch Downloads',
    config: { directory: 'downloads', pattern: '.pdf' },
  });
  assert.equal(r1.applied, true);
  assert.equal(r1.highlightMode, 'new');
  state = r1.state;
  assert.equal(state.nodes.length, 1);
  assert.equal(state.nodes[0].data.config.directory, 'downloads');

  const r2 = applyPatch(state, {
    type: 'ADD_NODE',
    id: 'move-1',
    nodeType: 'action.move_file',
    label: 'Move to Documents',
    config: { source: 'downloads/{{input.filename}}', destination: 'documents/{{input.filename}}' },
    connectFrom: 'trig-1',
  });
  assert.equal(r2.applied, true);
  state = r2.state;
  assert.equal(state.nodes.length, 2);
  assert.equal(state.edges.length, 1);
  assert.equal(state.edges[0].source, 'trig-1');
  assert.equal(state.edges[0].target, 'move-1');
  assert.ok(state.nodes[1].position.x > state.nodes[0].position.x);
});

test('rejects invented fake nodeType and self-loops', () => {
  const state = applyPatch(emptyState(), {
    type: 'SET_TRIGGER',
    id: 'trig-1',
    nodeType: 'trigger.manual',
    label: 'Start',
  }).state;

  const badNode = validatePatch(
    { type: 'ADD_NODE', id: 'fake-1', nodeType: 'action.teleport_to_mars', label: 'Fake' },
    state
  );
  assert.equal(badNode.valid, false);

  const selfLoop = validatePatch(
    { type: 'CONNECT_NODES', source: 'trig-1', target: 'trig-1' },
    state
  );
  assert.equal(selfLoop.valid, false);
});

test('SET_TRIGGER replaces existing trigger while preserving downstream edges', () => {
  let state = applyPatch(emptyState(), {
    type: 'SET_TRIGGER',
    id: 'trig-1',
    nodeType: 'trigger.manual',
    label: 'Start',
  }).state;
  state = applyPatch(state, {
    type: 'ADD_NODE',
    id: 'log-1',
    nodeType: 'utility.logger',
    label: 'Log',
    connectFrom: 'trig-1',
  }).state;

  const updated = applyPatch(state, {
    type: 'SET_TRIGGER',
    nodeType: 'trigger.schedule',
    label: 'Every morning at 9',
    config: { frequency: 'daily', cron: '0 9 * * *' },
  });
  assert.equal(updated.applied, true);
  assert.equal(updated.state.nodes.length, 2);
  assert.equal(updated.state.nodes[0].data.nodeType, 'trigger.schedule');
  assert.equal(updated.state.edges.length, 1);
  assert.equal(updated.state.edges[0].source, 'trig-1');
  assert.equal(updated.state.edges[0].target, 'log-1');
});

test('UPDATE_CONFIGURATION and DELETE_NODE apply targeted corrections without breaking graph', () => {
  let state = applyPatch(emptyState(), {
    type: 'SET_TRIGGER',
    id: 'trig-1',
    nodeType: 'trigger.file_created',
    label: 'Watch Downloads',
    config: { directory: 'downloads', pattern: '*' },
  }).state;
  state = applyPatch(state, {
    type: 'ADD_NODE',
    id: 'rename-1',
    nodeType: 'utility.text_formatter',
    label: 'Format Date Name',
    connectFrom: 'trig-1',
  }).state;
  state = applyPatch(state, {
    type: 'ADD_NODE',
    id: 'move-1',
    nodeType: 'action.move_file',
    label: 'Move to Documents',
    config: { source: 'downloads/file.pdf', destination: 'documents/file.pdf' },
    connectFrom: 'rename-1',
  }).state;

  // Correction: change destination to Desktop & filter only PDF
  state = applyPatch(state, {
    type: 'UPDATE_CONFIGURATION',
    id: 'trig-1',
    config: { pattern: '.pdf' },
  }).state;
  assert.equal(state.nodes[0].data.config.directory, 'downloads');
  assert.equal(state.nodes[0].data.config.pattern, '.pdf');

  state = applyPatch(state, {
    type: 'UPDATE_CONFIGURATION',
    id: 'move-1',
    config: { destination: 'desktop/file.pdf' },
  }).state;
  assert.equal(state.nodes[2].data.config.destination, 'desktop/file.pdf');

  // Remove rename step and reconnect directly
  state = applyPatch(state, { type: 'DELETE_NODE', id: 'rename-1' }).state;
  assert.equal(state.nodes.length, 2);
  assert.equal(state.edges.length, 0);

  state = applyPatch(state, {
    type: 'CONNECT_NODES',
    source: 'trig-1',
    target: 'move-1',
  }).state;
  assert.equal(state.edges.length, 1);
});

test('inspectWorkflowSafety flags destructive, shell, external message, and overwrite nodes', () => {
  let state = emptyState();
  state = applyPatch(state, {
    type: 'SET_TRIGGER',
    id: 't1',
    nodeType: 'trigger.manual',
    label: 'Start',
  }).state;
  state = applyPatch(state, {
    type: 'ADD_NODE',
    id: 'd1',
    nodeType: 'action.delete_file',
    label: 'Delete old file',
    connectFrom: 't1',
  }).state;
  state = applyPatch(state, {
    type: 'ADD_NODE',
    id: 'tg1',
    nodeType: 'action.telegram_message',
    label: 'Send Telegram',
    connectFrom: 't1',
  }).state;
  state = applyPatch(state, {
    type: 'ADD_NODE',
    id: 'w1',
    nodeType: 'action.write_file',
    label: 'Write Report',
    config: { path: 'output/r.txt', content: 'hi', append: false },
    connectFrom: 't1',
  }).state;

  const warnings = inspectWorkflowSafety(state.nodes);
  assert.equal(warnings.length, 3);
  assert.equal(warnings[0].severity, 'high');
  assert.equal(warnings[1].severity, 'medium');
  assert.equal(warnings[2].severity, 'medium');

  const laidOut = autoLayoutNodes(state.nodes, state.edges);
  assert.equal(laidOut.length, 4);
  // Branches should be spread vertically
  const ys = laidOut.filter((n) => n.id !== 't1').map((n) => n.position.y);
  assert.ok(new Set(ys).size === 3);
});

test('SET_CONDITION creates If/Else branch with true/false handles', () => {
  let state = applyPatch(emptyState(), {
    type: 'SET_TRIGGER',
    id: 't1',
    nodeType: 'trigger.file_created',
    label: 'Watch Inbox',
  }).state;
  state = applyPatch(state, {
    type: 'SET_CONDITION',
    id: 'cond-1',
    label: 'Is PDF?',
    leftExpression: 'input.filename',
    operator: 'ends_with',
    rightValue: '.pdf',
    connectFrom: 't1',
  }).state;
  state = applyPatch(state, {
    type: 'ADD_NODE',
    id: 'ok-1',
    nodeType: 'action.notify',
    label: 'Notify PDF',
    connectFrom: 'cond-1',
    sourceHandle: 'true',
  }).state;

  assert.equal(state.edges.length, 2);
  assert.equal(state.edges[1].sourceHandle, 'true');
  assert.equal(state.edges[1].label, 'True');
});
