import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resetDbConnection } from './db';
import { executeWorkflow } from './engine';
import type { Workflow } from '../shared/types';

const tempDbPath = path.join(os.tmpdir(), `flowlite-engine-test-${Date.now()}.db`);

before(() => {
  process.env.FLOWLITE_DB_PATH = tempDbPath;
  resetDbConnection();
});

after(() => {
  resetDbConnection();
  for (const suffix of ['', '-wal', '-shm']) {
    const file = `${tempDbPath}${suffix}`;
    if (fs.existsSync(file)) {
      fs.unlinkSync(file);
    }
  }
  delete process.env.FLOWLITE_DB_PATH;
});

test('executes sequential workflow with conditional branching and skips untaken branch', async () => {
  const wf: Workflow = {
    id: 'wf-test-branch',
    name: 'Branch Test',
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
        data: { nodeType: 'trigger.manual', label: 'Start', config: { payload: '{"count":10,"message":"ok"}' } },
      },
      {
        id: 'cond',
        type: 'flowNode',
        position: { x: 100, y: 0 },
        data: {
          nodeType: 'logic.if_else',
          label: 'Check',
          config: { leftExpression: 'input.count', operator: 'greater_than', rightValue: '5' },
        },
      },
      {
        id: 'yes',
        type: 'flowNode',
        position: { x: 200, y: 0 },
        data: {
          nodeType: 'utility.text_formatter',
          label: 'Yes Branch',
          config: { template: 'HIGH: {{input.count}}', transform: 'upper' },
        },
      },
      {
        id: 'no',
        type: 'flowNode',
        position: { x: 200, y: 100 },
        data: {
          nodeType: 'utility.logger',
          label: 'No Branch',
          config: { message: 'LOW', level: 'info' },
        },
      },
    ],
    edges: [
      { id: 'e1', source: 't1', target: 'cond', sourceHandle: 'out', targetHandle: 'in' },
      { id: 'e2', source: 'cond', target: 'yes', sourceHandle: 'true', targetHandle: 'in' },
      { id: 'e3', source: 'cond', target: 'no', sourceHandle: 'false', targetHandle: 'in' },
    ],
  };

  const exec = await executeWorkflow(wf, { triggerType: 'manual' });
  assert.equal(exec.status, 'success');
  assert.equal(exec.executedNodeCount, 3);
  const yesLog = exec.nodeLogs.find((l) => l.nodeId === 'yes');
  const noLog = exec.nodeLogs.find((l) => l.nodeId === 'no');
  assert.equal(yesLog?.status, 'success');
  assert.equal((yesLog?.output as any).formatted, 'HIGH: 10');
  assert.equal(noLog?.status, 'skipped');
});

test('blocks destructive delete file node without confirmation', async () => {
  const wf: Workflow = {
    id: 'wf-test-delete-block',
    name: 'Delete Guard',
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
        id: 'del',
        type: 'flowNode',
        position: { x: 100, y: 0 },
        data: { nodeType: 'action.delete_file', label: 'Delete', config: { path: 'inbox/welcome.txt', confirmed: false } },
      },
    ],
    edges: [{ id: 'e1', source: 't1', target: 'del', sourceHandle: 'out', targetHandle: 'in' }],
  };

  const exec = await executeWorkflow(wf, { triggerType: 'manual', skipAutoDiagnose: true });
  assert.equal(exec.status, 'failed');
  assert.match(exec.error || '', /Safety block/);
});
