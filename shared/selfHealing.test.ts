import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  classifyError,
  computeBackoffMs,
  generateDiagnosticRepair,
  PERMANENT_ERROR_CATEGORIES,
  shouldRetryError,
} from './selfHealing';
import type { ExecutionRecord, NodeExecutionLog, Workflow } from './types';

function makeWorkflow(nodeType: string, config: Record<string, unknown>, label = 'Test Node'): Workflow {
  return {
    id: 'wf-heal',
    name: 'Heal Test',
    description: '',
    isActive: true,
    tags: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    nodes: [
      {
        id: 't1',
        type: 'flowNode',
        position: { x: 0, y: 0 },
        data: { nodeType: 'trigger.manual', label: 'Start', config: { payload: '{}' } },
      },
      {
        id: 'n1',
        type: 'flowNode',
        position: { x: 240, y: 0 },
        data: { nodeType, label, config },
      },
    ],
    edges: [{ id: 'e1', source: 't1', target: 'n1', sourceHandle: 'out' }],
  };
}

function makeExec(error: string, nodeType: string, label = 'Test Node'): {
  exec: ExecutionRecord;
  log: NodeExecutionLog;
} {
  const log: NodeExecutionLog = {
    nodeId: 'n1',
    nodeLabel: label,
    nodeType,
    status: 'failed',
    startedAt: new Date().toISOString(),
    finishedAt: new Date().toISOString(),
    durationMs: 10,
    input: {},
    output: null,
    error,
    attempt: 1,
  };
  const exec: ExecutionRecord = {
    id: 'exec-1',
    workflowId: 'wf-heal',
    workflowName: 'Heal Test',
    triggerType: 'manual',
    status: 'failed',
    startedAt: new Date().toISOString(),
    finishedAt: new Date().toISOString(),
    durationMs: 15,
    executedNodeCount: 2,
    totalNodeCount: 2,
    nodeLogs: [log],
    error,
  };
  return { exec, log };
}

describe('selfHealing classification and retry policy', () => {
  it('classifies permanent and retryable errors accurately', () => {
    assert.equal(classifyError('Application "calc.exe" is not in the approved app allowlist.').category, 'safety_block');
    assert.equal(classifyError('HTTP 401 Unauthorized').category, 'auth_error');
    assert.equal(classifyError('ENOENT: no such file or directory').category, 'missing_resource');
    assert.equal(classifyError('Windows Desktop Agent is disconnected').category, 'missing_resource');
    assert.equal(classifyError('HTTP 429 Too Many Requests').category, 'rate_limit');
    assert.equal(classifyError('Request timed out after 10000ms').category, 'timeout');
    assert.equal(classifyError('HTTP 503 Service Unavailable').category, 'transient_network');
    assert.equal(classifyError('Unexpected token in JSON').category, 'expression_error');
    assert.equal(classifyError('Invalid cron expression').category, 'config_error');
  });

  it('never retries permanent or unknown errors, retries transient errors up to maxRetries', () => {
    for (const cat of PERMANENT_ERROR_CATEGORIES) {
      assert.equal(shouldRetryError(cat, 0, 5), false);
    }
    assert.equal(shouldRetryError('unknown', 0, 5), false);
    assert.equal(shouldRetryError('transient_network', 0, 2), true);
    assert.equal(shouldRetryError('transient_network', 1, 2), true);
    assert.equal(shouldRetryError('transient_network', 2, 2), false);
    assert.equal(shouldRetryError('rate_limit', 0, 1), true);
    assert.equal(shouldRetryError('timeout', 0, 1), true);
  });

  it('computes capped exponential backoff', () => {
    assert.equal(computeBackoffMs(0, 500, 15000), 500);
    assert.equal(computeBackoffMs(1, 500, 15000), 1000);
    assert.equal(computeBackoffMs(2, 500, 15000), 2000);
    assert.equal(computeBackoffMs(10, 500, 15000), 15000);
  });
});

describe('generateDiagnosticRepair', () => {
  it('proposes increasing HTTP timeout on timeout failures', () => {
    const wf = makeWorkflow('action.http_request', { method: 'GET', url: 'https://httpbin.org/delay/5', timeoutMs: 5000 });
    const { exec, log } = makeExec('Request timed out after 5000ms', 'action.http_request');
    const draft = generateDiagnosticRepair(wf, exec, log);
    assert.equal(draft.classification.category, 'timeout');
    assert.equal(draft.proposedPatches.length, 1);
    const patch = draft.proposedPatches[0];
    assert.equal(patch.type, 'UPDATE_CONFIGURATION');
    if (patch.type === 'UPDATE_CONFIGURATION') {
      assert.equal(patch.config.timeoutMs, 15000);
    }
  });

  it('proposes populating missing required URL config', () => {
    const wf = makeWorkflow('action.http_request', { method: 'GET', url: '' });
    const { exec, log } = makeExec('URL is required', 'action.http_request');
    const draft = generateDiagnosticRepair(wf, exec, log);
    assert.equal(draft.proposedPatches.length, 1);
    const patch = draft.proposedPatches[0];
    assert.equal(patch.type, 'UPDATE_CONFIGURATION');
    if (patch.type === 'UPDATE_CONFIGURATION') {
      assert.ok(String(patch.config.url).startsWith('https://'));
    }
  });

  it('proposes valid JSON template fix for transform_json syntax error', () => {
    const wf = makeWorkflow('logic.transform_json', { template: '{broken:' });
    const { exec, log } = makeExec('Output JSON Template failed to parse', 'logic.transform_json');
    const draft = generateDiagnosticRepair(wf, exec, log);
    assert.equal(draft.classification.category, 'expression_error');
    assert.equal(draft.proposedPatches.length, 1);
  });

  it('proposes starter file path for missing read_file resource', () => {
    const wf = makeWorkflow('action.read_file', { path: 'inbox/missing.txt' });
    const { exec, log } = makeExec('ENOENT: no such file or directory', 'action.read_file');
    const draft = generateDiagnosticRepair(wf, exec, log);
    assert.equal(draft.proposedPatches.length, 1);
    const patch = draft.proposedPatches[0];
    if (patch.type === 'UPDATE_CONFIGURATION') {
      assert.equal(patch.config.path, 'inbox/welcome.txt');
    }
  });

  it('fixes invalid cron expression on trigger.schedule using cron key', () => {
    const wf: Workflow = {
      ...makeWorkflow('trigger.schedule', { frequency: 'cron', cron: 'bad cron' }),
    };
    const { exec, log } = makeExec('Invalid cron expression', 'trigger.schedule');
    const draft = generateDiagnosticRepair(wf, exec, log);
    assert.equal(draft.proposedPatches.length, 1);
    const patch = draft.proposedPatches[0];
    if (patch.type === 'UPDATE_CONFIGURATION') {
      assert.equal(patch.config.cron, '0 9 * * *');
    }
  });

  it('removes directory traversal segments safely', () => {
    const wf = makeWorkflow('action.read_file', { path: '../../etc/passwd' });
    const { exec, log } = makeExec('Path traversal blocked', 'action.read_file');
    const draft = generateDiagnosticRepair(wf, exec, log);
    assert.equal(draft.proposedPatches.length, 1);
    const patch = draft.proposedPatches[0];
    if (patch.type === 'UPDATE_CONFIGURATION') {
      assert.ok(!String(patch.config.path).includes('..'));
    }
  });

  it('never auto-bypasses safety confirmation requirements', () => {
    const wf = makeWorkflow('action.delete_file', { path: 'output/old.txt', confirmed: false });
    const { exec, log } = makeExec('Explicit confirmation required before deleting files.', 'action.delete_file');
    const draft = generateDiagnosticRepair(wf, exec, log);
    assert.equal(draft.classification.category, 'safety_block');
    assert.equal(draft.proposedPatches.length, 0);
  });
});
