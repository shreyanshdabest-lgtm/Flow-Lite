import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { INTEGRATIONS } from '../shared/nodeRegistry';
import { validateWorkflowGraph } from '../shared/validation';
import { WORKFLOW_TEMPLATES } from '../shared/templates';
import { generateDiagnosticRepair } from '../shared/selfHealing';
import { buildDeterministicActionPatches } from '../shared/patchMerger';
import { simulateWorkflowPure } from '../shared/simulator';
import {
  deleteUserApiKey,
  getUserApiKeySecretByName,
  listUserApiKeys,
  resetDbConnection,
  saveUserApiKey,
} from './db';
import {
  CONNECTOR_NODE_TYPES,
  assertLinearGraphqlOk,
  assertSlackApiOk,
  injectVaultKeyHeader,
  parseConnectorJsonField,
} from './connectors';

let tmpDir = '';

describe('App Connectors & Encrypted API Keys Vault', () => {
  before(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowlite-connectors-test-'));
    process.env.FLOWLITE_DB_PATH = path.join(tmpDir, 'test.sqlite');
    resetDbConnection();
  });

  after(() => {
    resetDbConnection();
    delete process.env.FLOWLITE_DB_PATH;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('registers 29 real app connectors and 22 new connector/agent node types', () => {
    assert.equal(INTEGRATIONS.length, 29);
    assert.equal(CONNECTOR_NODE_TYPES.size, 22);
    const ids = new Set(INTEGRATIONS.map((i) => i.id));
    for (const expected of [
      'gmail',
      'google_sheets',
      'google_calendar',
      'google_drive',
      'slack',
      'microsoft_teams',
      'sendgrid',
      'resend',
      'twilio',
      'notion',
      'airtable',
      'trello',
      'linear',
      'jira',
      'clickup',
      'asana',
      'stripe',
      'hubspot',
      'shopify',
      'supabase',
      'byo_ai_agent',
    ]) {
      assert.ok(ids.has(expected), `Expected integration "${expected}" to be registered`);
    }
  });

  it('encrypts API keys in SQLite and never leaks plaintext via listUserApiKeys()', () => {
    const rawSecret = 'sk-test-super-secret-value-987654321';
    const saved = saveUserApiKey({
      name: 'my openai key',
      label: 'Test OpenAI',
      provider: 'openai',
      apiKey: rawSecret,
      description: 'Unit test key',
    });

    assert.equal(saved.name, 'MY_OPENAI_KEY');
    assert.equal(saved.keyPreview, 'sk-t…4321');
    assert.equal(saved.baseUrl, 'https://api.openai.com/v1');
    assert.equal(saved.defaultModel, 'gpt-4o-mini');
    assert.ok(!JSON.stringify(saved).includes(rawSecret), 'Plaintext key must never appear in saved metadata');

    const listed = listUserApiKeys();
    assert.equal(listed.length, 1);
    assert.ok(!JSON.stringify(listed).includes(rawSecret), 'Plaintext key must never appear in listUserApiKeys');

    const decrypted = getUserApiKeySecretByName('MY_OPENAI_KEY');
    assert.ok(decrypted);
    assert.equal(decrypted.secret, rawSecret);
  });

  it('updates metadata without wiping existing secret when apiKey is omitted', () => {
    const updated = saveUserApiKey({
      name: 'MY_OPENAI_KEY',
      label: 'Updated OpenAI Label',
      provider: 'openai',
      defaultModel: 'gpt-4.1-mini',
    });
    assert.equal(updated.label, 'Updated OpenAI Label');
    assert.equal(updated.defaultModel, 'gpt-4.1-mini');
    assert.equal(getUserApiKeySecretByName('MY_OPENAI_KEY')?.secret, 'sk-test-super-secret-value-987654321');
  });

  it('injects bearer, x_api_key, and basic auth headers and errors on missing key', () => {
    const h1: Record<string, string> = {};
    injectVaultKeyHeader(h1, 'MY_OPENAI_KEY');
    assert.equal(h1.Authorization, 'Bearer sk-test-super-secret-value-987654321');

    saveUserApiKey({
      name: 'CLAUDE_TEST_KEY',
      provider: 'anthropic',
      apiKey: 'sk-ant-abc123456789',
    });
    const h2: Record<string, string> = {};
    injectVaultKeyHeader(h2, 'CLAUDE_TEST_KEY');
    assert.equal(h2['x-api-key'], 'sk-ant-abc123456789');

    saveUserApiKey({
      name: 'BASIC_CUSTOM_KEY',
      provider: 'custom',
      apiKey: 'dXNlcjpwYXNz',
      authHeader: 'Authorization',
      authScheme: 'basic',
      baseUrl: 'https://example.com/api',
    });
    const h3: Record<string, string> = {};
    injectVaultKeyHeader(h3, 'BASIC_CUSTOM_KEY');
    assert.equal(h3.Authorization, 'Basic dXNlcjpwYXNz');

    assert.throws(() => injectVaultKeyHeader({}, 'DOES_NOT_EXIST'), /not found/i);
  });

  it('deletes saved API keys cleanly', () => {
    assert.equal(deleteUserApiKey('BASIC_CUSTOM_KEY'), true);
    assert.equal(getUserApiKeySecretByName('BASIC_CUSTOM_KEY'), null);
    assert.equal(deleteUserApiKey('NO_SUCH_KEY'), false);
  });

  it('recognizes Gmail, Slack, Notion, Google Sheets, Stripe, and AI Agent prompts in deterministic builder', () => {
    const gmailPatches = buildDeterministicActionPatches('Read unread Gmail emails and summarize with AI agent', false);
    assert.ok(gmailPatches.some((p) => p.type === 'ADD_NODE' && p.nodeType === 'action.gmail_list'));
    assert.ok(gmailPatches.some((p) => p.type === 'ADD_NODE' && p.nodeType === 'action.ai_agent'));

    const multiPatches = buildDeterministicActionPatches(
      'Log to Google Sheets, create a Notion page, check Stripe charges, and post to Slack',
      false
    );
    assert.ok(multiPatches.some((p) => p.type === 'ADD_NODE' && p.nodeType === 'action.sheets_append'));
    assert.ok(multiPatches.some((p) => p.type === 'ADD_NODE' && p.nodeType === 'action.notion_create_page'));
    assert.ok(multiPatches.some((p) => p.type === 'ADD_NODE' && p.nodeType === 'action.stripe_list_charges'));
    assert.ok(multiPatches.some((p) => p.type === 'ADD_NODE' && p.nodeType === 'action.slack_message'));
  });

  it('simulates connector and AI agent nodes with zero network calls and blocked side effects', () => {
    const sim = simulateWorkflowPure({
      id: 'wf-sim-connectors',
      name: 'Connector Sim Test',
      nodes: [
        {
          id: 't1',
          type: 'flowliteNode',
          position: { x: 0, y: 0 },
          data: {
            nodeType: 'trigger.manual',
            label: 'Manual Start',
            config: { payload: '{"message":"Quarterly report ready"}' },
          },
        },
        {
          id: 'a1',
          type: 'flowliteNode',
          position: { x: 250, y: 0 },
          data: {
            nodeType: 'action.gmail_send',
            label: 'Send Gmail',
            config: { to: 'team@example.com', subject: 'Report', body: '{{input.message}}' },
          },
        },
        {
          id: 'a2',
          type: 'flowliteNode',
          position: { x: 500, y: 0 },
          data: {
            nodeType: 'action.slack_message',
            label: 'Notify Slack',
            config: { channel: '#ops', text: '{{input.message}}' },
          },
        },
        {
          id: 'a3',
          type: 'flowliteNode',
          position: { x: 750, y: 0 },
          data: {
            nodeType: 'action.notion_create_page',
            label: 'Save to Notion',
            config: { databaseId: 'db-1', title: 'Log Entry', content: '{{input.message}}' },
          },
        },
        {
          id: 'a4',
          type: 'flowliteNode',
          position: { x: 1000, y: 0 },
          data: {
            nodeType: 'action.ai_agent',
            label: 'BYO AI Agent',
            config: { credentialKeyName: 'MY_OPENAI_KEY', prompt: 'Summarize: {{input.message}}' },
          },
        },
      ],
      edges: [
        { id: 'e1', source: 't1', target: 'a1' },
        { id: 'e2', source: 'a1', target: 'a2' },
        { id: 'e3', source: 'a2', target: 'a3' },
        { id: 'e4', source: 'a3', target: 'a4' },
      ],
    });

    assert.equal(sim.simulated, true);
    assert.equal(sim.blockedSideEffects.length, 4);
    assert.ok(sim.nodeResults.every((r) => r.simulated === true));
    assert.equal(sim.status, 'passed');
  });

  it('catches Slack HTTP-200 { ok: false }, Linear GraphQL errors, and names malformed connector JSON fields', () => {
    assert.throws(
      () => assertSlackApiOk({ status: 200, ok: true, data: { ok: false, error: 'channel_not_found' } }),
      /channel_not_found/
    );
    assert.doesNotThrow(() => assertSlackApiOk({ status: 200, ok: true, data: { ok: true } }));

    assert.throws(
      () =>
        assertLinearGraphqlOk({
          status: 200,
          ok: true,
          data: { errors: [{ message: 'Invalid teamId' }] },
        }),
      /Invalid teamId/
    );

    assert.throws(
      () => parseConnectorJsonField('{bad json', 'fieldsJson', '{"Name":"ok"}'),
      /fieldsJson/
    );
    assert.deepEqual(parseConnectorJsonField('["a","b"]', 'values', '[]'), ['a', 'b']);
  });

  it('proposes Self-Healing fixes for malformed connector JSON and missing Vault API keys', () => {
    const baseExec = {
      id: 'exec-1',
      workflowId: 'wf-1',
      workflowName: 'Test',
      status: 'failed' as const,
      triggerType: 'manual' as const,
      startedAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
      durationMs: 12,
      executedNodeCount: 1,
      totalNodeCount: 1,
      error: '',
      nodeLogs: [],
    };

    const airtableWf = {
      id: 'wf-1',
      name: 'Airtable Fix',
      description: '',
      isActive: true,
      tags: [],
      createdAt: '',
      updatedAt: '',
      nodes: [
        {
          id: 'at-1',
          type: 'flowNode',
          position: { x: 0, y: 0 },
          data: { nodeType: 'action.airtable_create_record', label: 'Airtable Save', config: { fieldsJson: '{bad' } },
        },
      ],
      edges: [],
    };
    const airtableRepair = generateDiagnosticRepair(airtableWf, baseExec, {
      nodeId: 'at-1',
      nodeLabel: 'Airtable Save',
      nodeType: 'action.airtable_create_record',
      status: 'failed',
      startedAt: '',
      finishedAt: '',
      durationMs: 5,
      input: {},
      output: {},
      error: 'Invalid JSON in "fieldsJson": Unexpected token',
    });
    assert.equal(airtableRepair.classification.category, 'expression_error');
    assert.equal(airtableRepair.proposedPatches.length, 1);
    assert.equal(airtableRepair.proposedPatches[0].type, 'UPDATE_CONFIGURATION');

    const aiWf = {
      id: 'wf-2',
      name: 'AI Fix',
      description: '',
      isActive: true,
      tags: [],
      createdAt: '',
      updatedAt: '',
      nodes: [
        {
          id: 'ai-1',
          type: 'flowNode',
          position: { x: 0, y: 0 },
          data: { nodeType: 'action.ai_agent', label: 'AI Summary', config: { credentialKeyName: 'OLD_MISSING_KEY' } },
        },
      ],
      edges: [],
    };
    const aiRepair = generateDiagnosticRepair(
      aiWf,
      baseExec,
      {
        nodeId: 'ai-1',
        nodeLabel: 'AI Summary',
        nodeType: 'action.ai_agent',
        status: 'failed',
        startedAt: '',
        finishedAt: '',
        durationMs: 5,
        input: {},
        output: {},
        error: 'Vault API key "OLD_MISSING_KEY" not found.',
      },
      [],
      { availableVaultKeys: ['PROD_OPENAI_KEY'] }
    );
    assert.equal(aiRepair.classification.category, 'auth_error');
    assert.equal(aiRepair.proposedPatches.length, 1);
    assert.deepEqual(aiRepair.proposedPatches[0], {
      type: 'UPDATE_CONFIGURATION',
      id: 'ai-1',
      config: { credentialKeyName: 'PROD_OPENAI_KEY' },
    });
  });

  it('auto-binds saved Vault API keys in deterministic Parallel AI Builder', () => {
    const patches = buildDeterministicActionPatches(
      'Summarize unread Gmail messages with Claude and post to Slack',
      false,
      {
        availableVaultKeys: [
          { name: 'MY_OPENAI_KEY', provider: 'openai' },
          { name: 'MY_CLAUDE_KEY', provider: 'anthropic' },
        ],
      }
    );
    const aiPatch = patches.find((p) => p.type === 'ADD_NODE' && p.nodeType === 'action.ai_agent');
    assert.ok(aiPatch && aiPatch.type === 'ADD_NODE');
    assert.equal(aiPatch.config?.credentialKeyName, 'MY_CLAUDE_KEY');
  });

  it('validates and simulates all 14 workflow templates with zero errors', () => {
    assert.ok(WORKFLOW_TEMPLATES.length >= 14);
    for (const tpl of WORKFLOW_TEMPLATES) {
      const issues = validateWorkflowGraph(tpl.nodes, tpl.edges);
      const errors = issues.filter((i) => i.severity === 'error');
      assert.equal(errors.length, 0, `Template "${tpl.id}" had validation errors: ${JSON.stringify(errors)}`);
      const sim = simulateWorkflowPure({
        id: tpl.id,
        name: tpl.name,
        nodes: tpl.nodes,
        edges: tpl.edges,
      });
      assert.equal(sim.simulated, true);
      assert.notEqual(
        sim.status,
        'failed',
        `Template "${tpl.id}" failed simulation: ${JSON.stringify(sim.validationIssues)}`
      );
    }
  });
});
