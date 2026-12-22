import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { LiveBuildGraphState } from './liveBuild';
import {
  buildDeterministicActionPatches,
  buildDeterministicLogicPatches,
  buildDeterministicTaskPlan,
  buildDeterministicTriggerPatches,
  mergeAgentPatches,
} from './patchMerger';
import type { AgentPatchProposal } from './types';

function emptyGraph(): LiveBuildGraphState {
  return {
    name: 'Test Flow',
    description: '',
    nodes: [],
    edges: [],
  };
}

describe('mergeAgentPatches', () => {
  it('merges concurrent agent proposals and auto-wires trigger -> logic -> action', () => {
    const proposals: AgentPatchProposal[] = [
      {
        agent: 'trigger',
        patches: [
          {
            type: 'SET_TRIGGER',
            id: 'trig-1',
            nodeType: 'trigger.file_created',
            label: 'Watch Downloads',
            config: { directory: 'downloads', pattern: '*.pdf' },
          },
        ],
        summary: 'trigger',
        startedAt: new Date().toISOString(),
        finishedAt: new Date().toISOString(),
        durationMs: 10,
      },
      {
        agent: 'logic',
        patches: [
          {
            type: 'SET_CONDITION',
            id: 'cond-1',
            nodeType: 'logic.if_else',
            label: 'Is PDF?',
            leftExpression: 'input.filename',
            operator: 'ends_with',
            rightValue: '.pdf',
          },
        ],
        summary: 'logic',
        startedAt: new Date().toISOString(),
        finishedAt: new Date().toISOString(),
        durationMs: 12,
      },
      {
        agent: 'action',
        patches: [
          {
            type: 'ADD_NODE',
            id: 'act-1',
            nodeType: 'action.notify',
            label: 'Notify User',
            config: { title: 'PDF', message: 'Found {{input.filename}}', level: 'info' },
          },
        ],
        summary: 'action',
        startedAt: new Date().toISOString(),
        finishedAt: new Date().toISOString(),
        durationMs: 15,
      },
    ];

    const res = mergeAgentPatches(emptyGraph(), proposals, [], {
      workflowName: 'PDF Watch Flow',
      workflowDescription: 'Watches downloads for PDFs',
    });

    assert.equal(res.state.name, 'PDF Watch Flow');
    assert.equal(res.state.nodes.length, 3);
    assert.equal(res.state.edges.length, 2);
    assert.ok(res.state.edges.some((e) => e.source === 'trig-1' && e.target === 'cond-1'));
    assert.ok(
      res.state.edges.some(
        (e) => e.source === 'cond-1' && e.target === 'act-1' && e.sourceHandle === 'true'
      )
    );
    assert.equal(res.validationIssues.filter((i) => i.severity === 'error').length, 0);
  });

  it('remaps colliding node IDs when multiple agents emit the same ID', () => {
    const proposals: AgentPatchProposal[] = [
      {
        agent: 'logic',
        patches: [
          {
            type: 'ADD_NODE',
            id: 'shared-1',
            nodeType: 'logic.filter',
            label: 'Filter Items',
            config: { condition: 'input != null' },
          },
        ],
        summary: 'logic',
        startedAt: new Date().toISOString(),
        finishedAt: new Date().toISOString(),
        durationMs: 5,
      },
      {
        agent: 'action',
        patches: [
          {
            type: 'ADD_NODE',
            id: 'shared-1',
            nodeType: 'utility.logger',
            label: 'Log Output',
            config: { message: 'hello', level: 'info' },
          },
        ],
        summary: 'action',
        startedAt: new Date().toISOString(),
        finishedAt: new Date().toISOString(),
        durationMs: 5,
      },
    ];

    const res = mergeAgentPatches(emptyGraph(), proposals);
    assert.equal(res.state.nodes.length, 2);
    assert.ok(res.conflicts.length >= 1);
    assert.equal(res.conflicts[0].severity, 'resolved');
    const ids = new Set(res.state.nodes.map((n) => n.id));
    assert.equal(ids.size, 2);
    assert.ok(ids.has('shared-1'));
  });

  it('preserves existing nodes and blocks accidental deletions from parallel agents', () => {
    const base: LiveBuildGraphState = {
      name: 'Existing',
      description: 'Keep me',
      nodes: [
        {
          id: 'existing-trig',
          type: 'flowNode',
          position: { x: 0, y: 0 },
          data: {
            nodeType: 'trigger.manual',
            label: 'Keep Trigger',
            config: { payload: '{}' },
          },
        },
        {
          id: 'existing-act',
          type: 'flowNode',
          position: { x: 250, y: 0 },
          data: {
            nodeType: 'action.notify',
            label: 'Keep Action',
            config: { title: 'Hi', message: 'World', level: 'info' },
          },
        },
      ],
      edges: [{ id: 'e-1', source: 'existing-trig', target: 'existing-act' }],
    };

    const proposals: AgentPatchProposal[] = [
      {
        agent: 'action',
        patches: [{ type: 'DELETE_NODE', id: 'existing-act' }],
        summary: 'tried deleting',
        startedAt: new Date().toISOString(),
        finishedAt: new Date().toISOString(),
        durationMs: 5,
      },
    ];

    const res = mergeAgentPatches(base, proposals);
    assert.ok(res.state.nodes.some((n) => n.id === 'existing-act'));
    assert.ok(res.rejectedPatches.length >= 1);
    assert.ok(res.conflicts.some((c) => c.targetId === 'existing-act'));
  });

  it('deduplicates duplicate edges and rejects unknown node types', () => {
    const base: LiveBuildGraphState = {
      name: 'Dedup',
      description: '',
      nodes: [
        {
          id: 'n1',
          type: 'flowNode',
          position: { x: 0, y: 0 },
          data: { nodeType: 'trigger.manual', label: 'Start', config: {} },
        },
        {
          id: 'n2',
          type: 'flowNode',
          position: { x: 250, y: 0 },
          data: { nodeType: 'utility.logger', label: 'Log', config: {} },
        },
      ],
      edges: [{ id: 'e1', source: 'n1', target: 'n2', sourceHandle: 'out' }],
    };

    const proposals: AgentPatchProposal[] = [
      {
        agent: 'action',
        patches: [
          { type: 'CONNECT_NODES', source: 'n1', target: 'n2', sourceHandle: 'out' },
          { type: 'ADD_NODE', id: 'bad-1', nodeType: 'fake.does_not_exist', label: 'Fake' },
        ],
        summary: 'mixed',
        startedAt: new Date().toISOString(),
        finishedAt: new Date().toISOString(),
        durationMs: 5,
      },
    ];

    const res = mergeAgentPatches(base, proposals);
    assert.equal(res.state.edges.length, 1);
    assert.ok(res.conflicts.some((c) => c.reason.toLowerCase().includes('duplicate edge')));
    assert.ok(!res.state.nodes.some((n) => n.id === 'bad-1'));
    assert.ok(res.rejectedPatches.length >= 1);
  });

  it('records warning conflict on overlapping config key updates', () => {
    const base: LiveBuildGraphState = {
      name: 'Overlap',
      description: '',
      nodes: [
        {
          id: 'act-1',
          type: 'flowNode',
          position: { x: 0, y: 0 },
          data: {
            nodeType: 'action.notify',
            label: 'Notify',
            config: { title: 'Initial', message: 'm', level: 'info' },
          },
        },
      ],
      edges: [],
    };

    const proposals: AgentPatchProposal[] = [
      {
        agent: 'logic',
        patches: [{ type: 'UPDATE_CONFIGURATION', id: 'act-1', config: { title: 'From Logic' } }],
        summary: 'logic',
        startedAt: new Date().toISOString(),
        finishedAt: new Date().toISOString(),
        durationMs: 1,
      },
      {
        agent: 'action',
        patches: [{ type: 'UPDATE_CONFIGURATION', id: 'act-1', config: { title: 'From Action' } }],
        summary: 'action',
        startedAt: new Date().toISOString(),
        finishedAt: new Date().toISOString(),
        durationMs: 1,
      },
    ];

    const res = mergeAgentPatches(base, proposals);
    const target = res.state.nodes.find((n) => n.id === 'act-1')!;
    assert.equal(target.data.config.title, 'From Action');
    assert.ok(res.conflicts.some((c) => c.severity === 'warning' && c.reason.includes('act-1.title')));
  });
});

describe('deterministic multi-agent helpers', () => {
  it('plans and generates valid FlowLite node patches for invoice PDF automation', () => {
    const prompt = 'Watch downloads folder for new file, if it ends with .pdf move it to archive and notify me';
    const plan = buildDeterministicTaskPlan(prompt, emptyGraph());
    assert.ok(plan.triggerTask);
    assert.ok(plan.logicTask);
    assert.ok(plan.actionTask);

    const trig = buildDeterministicTriggerPatches(prompt);
    assert.equal(trig[0].type, 'SET_TRIGGER');
    if (trig[0].type === 'SET_TRIGGER') {
      assert.equal(trig[0].nodeType, 'trigger.file_created');
    }

    const logic = buildDeterministicLogicPatches(prompt);
    assert.equal(logic[0].type, 'SET_CONDITION');

    const actions = buildDeterministicActionPatches(prompt, true);
    assert.ok(actions.some((p) => p.type === 'ADD_NODE' && p.nodeType === 'action.move_file'));
    assert.ok(actions.some((p) => p.type === 'ADD_NODE' && p.nodeType === 'action.notify'));
  });

  it('uses cron config key for daily schedule triggers', () => {
    const trig = buildDeterministicTriggerPatches('Run every day at 9 am and send notification');
    assert.equal(trig[0].type, 'SET_TRIGGER');
    if (trig[0].type === 'SET_TRIGGER') {
      assert.equal(trig[0].nodeType, 'trigger.schedule');
      assert.equal(trig[0].config?.cron, '0 9 * * *');
    }
  });
});
