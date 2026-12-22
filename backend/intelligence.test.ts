import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import {
  saveExecution,
  createWorkflow,
  getWorkflowById,
  listDesktopAuditLogs,
  listWorkflowVersions,
  resetDbConnection,
} from './db';
import {
  executeDesktopAction,
  generatePairingToken,
  getDesktopAgentStatus,
  handleDesktopControl,
  updateDesktopConfig,
  verifyPairingToken,
} from './desktopAgent';
import { runParallelBuild } from './parallelBuilders';
import {
  applyApprovedRepair,
  diagnoseAndProposeRepair,
  rejectRepairProposal,
  rollbackWorkflowToVersion,
} from './selfHealing';
import { runWorkflowSimulation } from './simulator';

const tempDbPath = path.join(os.tmpdir(), `flowlite-intel-test-${Date.now()}.db`);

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

describe('Parallel AI Builders (deterministic provider)', () => {
  it('runs planner -> concurrent trigger/logic/action -> validator and emits live events', async () => {
    const events: string[] = [];
    const result = await runParallelBuild({
      prompt: 'Watch downloads folder for new file, if filename ends with .pdf move it to archive and notify me',
      provider: 'deterministic',
      broadcast: (evt) => events.push(evt.type),
    });

    assert.equal(result.provider, 'deterministic');
    assert.equal(result.agents.length, 5);
    assert.ok(result.agents.every((a) => a.status === 'completed' || a.status === 'skipped'));
    assert.ok(result.state.nodes.length >= 3);
    assert.ok(result.state.edges.length >= 2);
    assert.ok(events.includes('builder:agent'));
    assert.ok(events.includes('builder:completed'));
  });
});

describe('Predictive Workflow Simulator (backend wrapper)', () => {
  it('runs zero-side-effect dry-run simulation and marks simulated=true', () => {
    const wf = createWorkflow({
      name: 'Sim Wrapper Test',
      description: '',
      isActive: true,
      tags: [],
      nodes: [
        {
          id: 't1',
          type: 'flowNode',
          position: { x: 0, y: 0 },
          data: { nodeType: 'trigger.manual', label: 'Start', config: {} },
        },
        {
          id: 'a1',
          type: 'flowNode',
          position: { x: 240, y: 0 },
          data: {
            nodeType: 'action.http_request',
            label: 'Call API',
            config: { method: 'GET', url: 'https://api.github.com/repos/facebook/react' },
          },
        },
      ],
      edges: [{ id: 'e1', source: 't1', target: 'a1', sourceHandle: 'out' }],
    });

    const sim = runWorkflowSimulation(wf, { mode: 'full', sampleInput: { message: 'hi' } });
    assert.equal(sim.simulated, true);
    assert.equal(sim.status, 'passed');
    assert.ok(sim.blockedSideEffects.length >= 1);
  });
});

describe('Self-Healing repair lifecycle', () => {
  it('does NOT mutate workflow before approval, applies after approval, supports rollback and reject', async () => {
    const wf = createWorkflow({
      name: 'Timeout HTTP Flow',
      description: '',
      isActive: true,
      tags: [],
      nodes: [
        {
          id: 't1',
          type: 'flowNode',
          position: { x: 0, y: 0 },
          data: { nodeType: 'trigger.manual', label: 'Start', config: {} },
        },
        {
          id: 'h1',
          type: 'flowNode',
          position: { x: 240, y: 0 },
          data: {
            nodeType: 'action.http_request',
            label: 'Slow Endpoint',
            config: { method: 'GET', url: 'https://httpbin.org/delay/10', timeoutMs: 4000 },
          },
        },
      ],
      edges: [{ id: 'e1', source: 't1', target: 'h1', sourceHandle: 'out' }],
    });

    const exec = {
      id: 'exec-intel-test-1',
      workflowId: wf.id,
      workflowName: wf.name,
      triggerType: 'manual' as const,
      status: 'failed' as const,
      startedAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
      durationMs: 4010,
      executedNodeCount: 2,
      totalNodeCount: 2,
      error: 'Request timed out after 4000ms',
      nodeLogs: [
        {
          nodeId: 'h1',
          nodeLabel: 'Slow Endpoint',
          nodeType: 'action.http_request',
          status: 'failed' as const,
          startedAt: new Date().toISOString(),
          finishedAt: new Date().toISOString(),
          durationMs: 4000,
          input: {},
          output: null,
          error: 'Request timed out after 4000ms',
          attempt: 1,
        },
      ],
    };
    saveExecution(exec);

    const proposal = await diagnoseAndProposeRepair(wf, exec, { useAi: false });
    assert.ok(proposal);
    assert.equal(proposal.status, 'pending_approval');
    assert.equal(proposal.safeTest.passed, true);

    // Verify active workflow is UNCHANGED prior to explicit approval
    const beforeApproval = getWorkflowById(wf.id)!;
    assert.equal(beforeApproval.nodes.find((n) => n.id === 'h1')?.data.config.timeoutMs, 4000);

    // Approve & apply
    const applied = applyApprovedRepair(proposal.id);
    assert.equal(applied.repair.status, 'approved');
    assert.equal(applied.workflow.nodes.find((n) => n.id === 'h1')?.data.config.timeoutMs, 15000);

    const versions = listWorkflowVersions(wf.id);
    assert.ok(versions.length >= 2);

    // Rollback to pre-repair backup snapshot
    const rolledBack = rollbackWorkflowToVersion(wf.id, applied.versionId);
    assert.equal(rolledBack.nodes.find((n) => n.id === 'h1')?.data.config.timeoutMs, 4000);

    // Reject path
    const secondProposal = await diagnoseAndProposeRepair(rolledBack, exec, { useAi: false });
    assert.ok(secondProposal);
    const rejected = rejectRepairProposal(secondProposal.id);
    assert.equal(rejected.status, 'rejected');
  });
});

describe('Windows Desktop Agent safety, pairing, and honest disconnected behavior', () => {
  it('generates and verifies SHA-256 hashed pairing tokens', () => {
    const token = generatePairingToken();
    assert.ok(token.startsWith('fld_'));
    assert.equal(verifyPairingToken(token), true);
    assert.equal(verifyPairingToken('fld_wrong_token'), false);
    assert.equal(verifyPairingToken(''), false);
    assert.equal(getDesktopAgentStatus().config.hasPairingToken, true);
    assert.equal(getDesktopAgentStatus().connected, false);
    assert.equal(getDesktopAgentStatus().state, 'disconnected');
  });

  it('enforces disabled state, kill switch, permissions, confirmation gates, allowlists, and honest disconnected status', async () => {
    // 1. Disabled by default
    const disabledRes = await executeDesktopAction({ actionType: 'open_app', target: 'notepad.exe' });
    assert.equal(disabledRes.ok, false);
    assert.equal(disabledRes.status, 'blocked');

    // Enable with strict allowlist and permissions
    updateDesktopConfig({
      enabled: true,
      paused: false,
      stopped: false,
      appAllowlist: ['notepad.exe'],
      folderAllowlist: ['downloads'],
      requireConfirmForDestructive: true,
      permissions: {
        open_app: true,
        window_control: true,
        input_automation: true,
        file_read: true,
        file_organize: true,
        screenshot: true,
      },
    });

    // 2. Unapproved app blocked
    const badApp = await executeDesktopAction({ actionType: 'open_app', target: 'powershell.exe' });
    assert.equal(badApp.ok, false);
    assert.equal(badApp.status, 'blocked');

    // 3. Traversal folder blocked
    const badPath = await executeDesktopAction({ actionType: 'file_read', target: '../Windows/System32' });
    assert.equal(badPath.ok, false);
    assert.equal(badPath.status, 'blocked');

    // 4. Screenshot requires confirmation
    const shotUnconfirmed = await executeDesktopAction({
      actionType: 'screenshot',
      target: 'screen',
      confirmed: false,
    });
    assert.equal(shotUnconfirmed.ok, false);
    assert.equal(shotUnconfirmed.status, 'requires_confirmation');

    // 5. Mouse/keyboard requires confirmation
    const inputUnconfirmed = await executeDesktopAction({
      actionType: 'mouse_keyboard',
      target: 'active',
      confirmed: false,
    });
    assert.equal(inputUnconfirmed.ok, false);
    assert.equal(inputUnconfirmed.status, 'requires_confirmation');

    // 6. Approved action honestly reports disconnected (never fakes execution on Linux)
    const disconnectedRes = await executeDesktopAction({ actionType: 'open_app', target: 'notepad.exe' });
    assert.equal(disconnectedRes.ok, false);
    assert.equal(disconnectedRes.status, 'failed');
    assert.ok(disconnectedRes.message.toLowerCase().includes('disconnected'));

    // 7. Pause & Stop kill switch
    handleDesktopControl('pause');
    const pausedRes = await executeDesktopAction({ actionType: 'open_app', target: 'notepad.exe' });
    assert.equal(pausedRes.status, 'cancelled');

    handleDesktopControl('stop');
    const stoppedRes = await executeDesktopAction({ actionType: 'open_app', target: 'notepad.exe' });
    assert.equal(stoppedRes.status, 'cancelled');

    handleDesktopControl('resume');

    // 8. Audit logs persisted to SQLite
    const logs = listDesktopAuditLogs(20);
    assert.ok(logs.length >= 6);
  });
});
