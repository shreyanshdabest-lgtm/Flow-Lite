import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { simulateWorkflowPure } from './simulator';
import type { Workflow } from './types';

function makeBranchWorkflow(): Pick<Workflow, 'id' | 'name' | 'nodes' | 'edges'> {
  return {
    id: 'wf-sim-test',
    name: 'Branch Test',
    nodes: [
      {
        id: 't1',
        type: 'flowNode',
        position: { x: 0, y: 0 },
        data: {
          nodeType: 'trigger.manual',
          label: 'Start',
          config: { payload: '{"filename":"report.pdf","count":5}' },
        },
      },
      {
        id: 'c1',
        type: 'flowNode',
        position: { x: 240, y: 0 },
        data: {
          nodeType: 'logic.if_else',
          label: 'Is PDF?',
          config: {
            leftExpression: 'input.filename',
            operator: 'ends_with',
            rightValue: '.pdf',
          },
        },
      },
      {
        id: 'a-true',
        type: 'flowNode',
        position: { x: 480, y: -80 },
        data: {
          nodeType: 'action.notify',
          label: 'Notify PDF',
          config: { title: 'PDF', message: 'Got {{input.filename}}', level: 'info' },
        },
      },
      {
        id: 'a-false',
        type: 'flowNode',
        position: { x: 480, y: 80 },
        data: {
          nodeType: 'action.write_file',
          label: 'Write Skipped',
          config: { path: 'output/skipped.txt', content: 'Skipped {{input.filename}}', append: true },
        },
      },
    ],
    edges: [
      { id: 'e1', source: 't1', target: 'c1', sourceHandle: 'out' },
      { id: 'e2', source: 'c1', target: 'a-true', sourceHandle: 'true' },
      { id: 'e3', source: 'c1', target: 'a-false', sourceHandle: 'false' },
    ],
  };
}

describe('simulateWorkflowPure', () => {
  it('follows the true branch and blocks side effects without executing real notifications', () => {
    const res = simulateWorkflowPure(makeBranchWorkflow(), {
      mode: 'full',
      sampleInput: { filename: 'invoice.pdf', count: 3 },
    });

    assert.equal(res.simulated, true);
    assert.equal(res.status, 'passed');
    assert.ok(res.nodeResults.every((r) => r.simulated === true));
    assert.ok(res.nodeResults.some((r) => r.nodeId === 'a-true'));
    assert.ok(!res.nodeResults.some((r) => r.nodeId === 'a-false'));
    assert.ok(res.blockedSideEffects.length >= 1);
    const condEntry = res.timeline.find((t) => t.nodeId === 'c1');
    assert.equal(condEntry?.branchTaken, 'true');
  });

  it('follows the false branch when condition evaluates false and blocks file write', () => {
    const res = simulateWorkflowPure(makeBranchWorkflow(), {
      mode: 'full',
      sampleInput: { filename: 'notes.txt', count: 1 },
    });

    assert.equal(res.simulated, true);
    assert.ok(res.nodeResults.some((r) => r.nodeId === 'a-false'));
    assert.ok(!res.nodeResults.some((r) => r.nodeId === 'a-true'));
    assert.ok(res.blockedSideEffects.some((m) => m.toLowerCase().includes('file write')));
    const writeRes = res.nodeResults.find((r) => r.nodeId === 'a-false');
    assert.equal((writeRes?.output as { action?: string })?.action, 'would_append');
  });

  it('supports single-node simulation mode', () => {
    const res = simulateWorkflowPure(makeBranchWorkflow(), {
      mode: 'node',
      targetNodeId: 'c1',
      sampleInput: { filename: 'doc.pdf' },
    });

    assert.equal(res.mode, 'node');
    assert.equal(res.nodeResults.length, 1);
    assert.equal(res.nodeResults[0].nodeId, 'c1');
    assert.equal((res.nodeResults[0].output as { _branch?: string })?._branch, 'true');
  });

  it('detects missing required config and invalid cron expressions', () => {
    const wf: Pick<Workflow, 'id' | 'name' | 'nodes' | 'edges'> = {
      id: 'wf-err',
      name: 'Invalid',
      nodes: [
        {
          id: 't1',
          type: 'flowNode',
          position: { x: 0, y: 0 },
          data: {
            nodeType: 'trigger.schedule',
            label: 'Bad Schedule',
            config: { frequency: 'cron', cron: 'not a cron' },
          },
        },
        {
          id: 'h1',
          type: 'flowNode',
          position: { x: 240, y: 0 },
          data: {
            nodeType: 'action.http_request',
            label: 'Missing URL',
            config: { method: 'GET', url: '' },
          },
        },
      ],
      edges: [{ id: 'e1', source: 't1', target: 'h1', sourceHandle: 'out' }],
    };

    const res = simulateWorkflowPure(wf, { mode: 'full' });
    assert.equal(res.status, 'failed');
    assert.ok(res.nodeResults[0].error?.toLowerCase().includes('cron'));

    const nodeRes = simulateWorkflowPure(wf, { mode: 'node', targetNodeId: 'h1' });
    assert.equal(nodeRes.nodeResults[0].status, 'failed');
    assert.ok(nodeRes.predictions.some((p) => p.category === 'missing_config'));
  });

  it('blocks path traversal and warns on SSRF private/loopback URLs', () => {
    const wf: Pick<Workflow, 'id' | 'name' | 'nodes' | 'edges'> = {
      id: 'wf-sec',
      name: 'Security Predictions',
      nodes: [
        {
          id: 'r1',
          type: 'flowNode',
          position: { x: 0, y: 0 },
          data: {
            nodeType: 'action.read_file',
            label: 'Traverse Read',
            config: { path: '../secret.txt' },
          },
        },
        {
          id: 'h1',
          type: 'flowNode',
          position: { x: 240, y: 0 },
          data: {
            nodeType: 'action.http_request',
            label: 'Loopback Request',
            config: { method: 'GET', url: 'http://127.0.0.1:8080/internal' },
          },
        },
      ],
      edges: [],
    };

    const readSim = simulateWorkflowPure(wf, { mode: 'node', targetNodeId: 'r1' });
    assert.equal(readSim.nodeResults[0].status, 'failed');
    assert.ok(readSim.nodeResults[0].error?.toLowerCase().includes('traversal'));

    const httpSim = simulateWorkflowPure(wf, { mode: 'node', targetNodeId: 'h1' });
    assert.equal(httpSim.nodeResults[0].status, 'success');
    assert.ok(httpSim.predictions.some((p) => p.message.toLowerCase().includes('ssrf')));
    assert.ok(httpSim.blockedSideEffects.some((m) => m.toLowerCase().includes('http')));
  });
});
