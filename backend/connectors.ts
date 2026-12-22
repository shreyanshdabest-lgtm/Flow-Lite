import { interpolateTemplate } from '../shared/safeExpression';
import {
  getIntegrationConfig,
  getIntegrationSecret,
  getUserApiKeySecretByName,
  listUserApiKeys,
} from './db';
import { assertSafeHttpUrl } from './security';

function formatAuthHeaderValue(scheme: string, secret: string): string {
  if (scheme === 'bearer') return secret.startsWith('Bearer ') ? secret : `Bearer ${secret}`;
  if (scheme === 'basic') return secret.startsWith('Basic ') ? secret : `Basic ${secret}`;
  return secret;
}

function buildMimeEmail(from: string, to: string, subject: string, body: string): string {
  const safeFrom = from.trim() || 'me';
  const lines = [
    `From: ${safeFrom}`,
    `To: ${to.trim()}`,
    `Subject: ${subject.trim()}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset="UTF-8"',
    '',
    body,
  ];
  return Buffer.from(lines.join('\r\n'), 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

async function fetchJsonSafe(
  url: string,
  init: RequestInit,
  allowPrivate = false
): Promise<{ status: number; ok: boolean; data: unknown }> {
  const safe = assertSafeHttpUrl(url, allowPrivate);
  const res = await fetch(safe.toString(), init);
  const text = await res.text();
  let data: unknown = text;
  try {
    data = JSON.parse(text);
  } catch {
    // Keep text response
  }
  return { status: res.status, ok: res.ok, data };
}

export function parseConnectorJsonField(raw: string, fieldName: string, example: string): unknown {
  try {
    return JSON.parse(raw);
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'invalid JSON syntax';
    throw new Error(`Invalid JSON in "${fieldName}": ${detail}. Expected format e.g. ${example}`);
  }
}

export function assertSlackApiOk(res: { status: number; ok: boolean; data: unknown }): void {
  if (!res.ok) throw new Error(`Slack API returned HTTP ${res.status}`);
  const payload = res.data as { ok?: boolean; error?: string } | null;
  if (payload && typeof payload === 'object' && payload.ok === false) {
    throw new Error(`Slack API error: ${payload.error || 'unknown_error'}`);
  }
}

export function assertLinearGraphqlOk(res: { status: number; ok: boolean; data: unknown }): void {
  if (!res.ok) throw new Error(`Linear API returned HTTP ${res.status}`);
  const payload = res.data as { errors?: { message?: string }[] } | null;
  if (payload && typeof payload === 'object' && Array.isArray(payload.errors) && payload.errors.length > 0) {
    const firstMsg = payload.errors[0]?.message || 'GraphQL error';
    throw new Error(`Linear GraphQL error: ${firstMsg}`);
  }
}

export function injectVaultKeyHeader(
  headers: Record<string, string>,
  keyName: string | undefined | null
): void {
  const trimmed = String(keyName || '').trim();
  if (!trimmed) return;
  const entry = getUserApiKeySecretByName(trimmed);
  if (!entry) {
    throw new Error(`Vault API key "${trimmed}" was not found. Add it in Integrations → API Keys Vault.`);
  }
  const headerName = entry.meta.authHeader || 'Authorization';
  headers[headerName] = formatAuthHeaderValue(entry.meta.authScheme, entry.secret);
}

export const CONNECTOR_NODE_TYPES = new Set<string>([
  'action.gmail_send',
  'action.gmail_list',
  'action.sheets_append',
  'action.calendar_create_event',
  'action.drive_list_files',
  'action.slack_message',
  'action.teams_message',
  'action.sendgrid_email',
  'action.resend_email',
  'action.twilio_sms',
  'action.notion_create_page',
  'action.airtable_create_record',
  'action.trello_create_card',
  'action.linear_create_issue',
  'action.jira_create_issue',
  'action.clickup_create_task',
  'action.asana_create_task',
  'action.stripe_list_charges',
  'action.hubspot_create_contact',
  'action.shopify_list_orders',
  'action.supabase_query',
  'action.ai_agent',
]);

export async function executeConnectorNode(
  type: string,
  cfg: Record<string, unknown>,
  ctx: Record<string, unknown>,
  signal: AbortSignal,
  allowPrivateHttp = false
): Promise<{ output: unknown }> {
  const str = (key: string, fallback = '') => interpolateTemplate(String(cfg[key] ?? fallback), ctx);

  // --- GOOGLE WORKSPACE ---
  if (type === 'action.gmail_send') {
    const token = getIntegrationSecret('gmail', 'accessToken');
    if (!token) throw new Error('Gmail OAuth access token is not configured in Integrations.');
    const fromEmail = getIntegrationConfig('gmail')?.settings?.fromEmail || 'me';
    const to = str('to');
    const subject = str('subject', 'FlowLite Update');
    const body = str('body');
    if (!to) throw new Error('Recipient email ("to") is required for Gmail: Send Email.');
    const raw = buildMimeEmail(fromEmail, to, subject, body);
    const res = await fetchJsonSafe('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ raw }),
      signal,
    });
    if (!res.ok) throw new Error(`Gmail API returned HTTP ${res.status}`);
    return { output: { sent: true, to, subject, status: res.status, response: res.data } };
  }

  if (type === 'action.gmail_list') {
    const token = getIntegrationSecret('gmail', 'accessToken');
    if (!token) throw new Error('Gmail OAuth access token is not configured in Integrations.');
    const q = encodeURIComponent(str('query', 'is:unread'));
    const maxResults = Math.min(Math.max(Number(cfg.maxResults ?? 10), 1), 50);
    const res = await fetchJsonSafe(
      `https://gmail.googleapis.com/gmail/v1/users/me/messages?q=${q}&maxResults=${maxResults}`,
      { headers: { Authorization: `Bearer ${token}` }, signal }
    );
    if (!res.ok) throw new Error(`Gmail API returned HTTP ${res.status}`);
    return { output: { status: res.status, query: str('query', 'is:unread'), data: res.data } };
  }

  if (type === 'action.sheets_append') {
    const token = getIntegrationSecret('google_sheets', 'accessToken');
    if (!token) throw new Error('Google Sheets OAuth token is not configured in Integrations.');
    const defaultId = getIntegrationConfig('google_sheets')?.settings?.defaultSpreadsheetId || '';
    const spreadsheetId = str('spreadsheetId', defaultId).trim();
    if (!spreadsheetId) throw new Error('Spreadsheet ID is required.');
    const range = encodeURIComponent(str('range', 'Sheet1!A:Z'));
    const parsedValues = parseConnectorJsonField(
      str('values', '[]'),
      'values',
      '["{{input.message}}","{{now()}}"]'
    );
    const row = Array.isArray(parsedValues) ? parsedValues : [parsedValues];
    const res = await fetchJsonSafe(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${range}:append?valueInputOption=USER_ENTERED`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ values: [row] }),
        signal,
      }
    );
    if (!res.ok) throw new Error(`Google Sheets API returned HTTP ${res.status}`);
    return { output: { appended: true, spreadsheetId, row, response: res.data } };
  }

  if (type === 'action.calendar_create_event') {
    const token = getIntegrationSecret('google_calendar', 'accessToken');
    if (!token) throw new Error('Google Calendar OAuth token is not configured in Integrations.');
    const defaultCal = getIntegrationConfig('google_calendar')?.settings?.defaultCalendarId || 'primary';
    const calendarId = encodeURIComponent(str('calendarId', defaultCal));
    const summary = str('summary');
    const startIso = str('startIso');
    const endIso = str('endIso');
    if (!summary || !startIso || !endIso) throw new Error('Summary, startIso, and endIso are required.');
    const res = await fetchJsonSafe(
      `https://www.googleapis.com/calendar/v3/calendars/${calendarId}/events`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          summary,
          description: str('description'),
          start: { dateTime: startIso },
          end: { dateTime: endIso },
        }),
        signal,
      }
    );
    if (!res.ok) throw new Error(`Google Calendar API returned HTTP ${res.status}`);
    return { output: { created: true, summary, response: res.data } };
  }

  if (type === 'action.drive_list_files') {
    const token = getIntegrationSecret('google_drive', 'accessToken');
    if (!token) throw new Error('Google Drive OAuth token is not configured in Integrations.');
    const q = encodeURIComponent(str('query', 'trashed = false'));
    const pageSize = Math.min(Math.max(Number(cfg.pageSize ?? 10), 1), 50);
    const res = await fetchJsonSafe(
      `https://www.googleapis.com/drive/v3/files?q=${q}&pageSize=${pageSize}&fields=files(id,name,mimeType,modifiedTime)`,
      { headers: { Authorization: `Bearer ${token}` }, signal }
    );
    if (!res.ok) throw new Error(`Google Drive API returned HTTP ${res.status}`);
    return { output: { status: res.status, data: res.data } };
  }

  // --- MESSAGING & EMAIL ---
  if (type === 'action.slack_message') {
    const botToken = getIntegrationSecret('slack', 'botToken');
    const webhookUrl = getIntegrationSecret('slack', 'webhookUrl');
    const defaultChannel = getIntegrationConfig('slack')?.settings?.defaultChannel || '';
    const channel = str('channel', defaultChannel).trim();
    const text = str('text');
    if (botToken) {
      if (!channel) throw new Error('Slack channel is required when using a Bot Token.');
      const res = await fetchJsonSafe('https://slack.com/api/chat.postMessage', {
        method: 'POST',
        headers: { Authorization: `Bearer ${botToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ channel, text }),
        signal,
      });
      assertSlackApiOk(res);
      return { output: { sent: true, channel, response: res.data } };
    }
    if (webhookUrl) {
      const res = await fetchJsonSafe(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
        signal,
      });
      if (!res.ok) throw new Error(`Slack webhook returned HTTP ${res.status}`);
      return { output: { sent: true, via: 'webhook', status: res.status } };
    }
    throw new Error('Configure a Slack Bot Token or Incoming Webhook URL in Integrations.');
  }

  if (type === 'action.teams_message') {
    const webhookUrl = getIntegrationSecret('microsoft_teams', 'webhookUrl');
    if (!webhookUrl) throw new Error('Microsoft Teams webhook URL is not configured in Integrations.');
    const res = await fetchJsonSafe(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: str('title', 'FlowLite Notification'), text: str('text') }),
      signal,
    });
    if (!res.ok) throw new Error(`Teams webhook returned HTTP ${res.status}`);
    return { output: { sent: true, status: res.status } };
  }

  if (type === 'action.sendgrid_email') {
    const apiKey = getIntegrationSecret('sendgrid', 'apiKey');
    const fromEmail = getIntegrationConfig('sendgrid')?.settings?.fromEmail || '';
    if (!apiKey || !fromEmail) throw new Error('SendGrid API key and verified From email are required in Integrations.');
    const to = str('to');
    const subject = str('subject', 'FlowLite Notification');
    const text = str('text');
    const res = await fetchJsonSafe('https://api.sendgrid.com/v3/mail/send', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        personalizations: [{ to: [{ email: to }] }],
        from: { email: fromEmail },
        subject,
        content: [{ type: 'text/plain', value: text }],
      }),
      signal,
    });
    if (!res.ok) throw new Error(`SendGrid API returned HTTP ${res.status}`);
    return { output: { sent: true, to, subject, status: res.status } };
  }

  if (type === 'action.resend_email') {
    const apiKey = getIntegrationSecret('resend', 'apiKey');
    const fromEmail = getIntegrationConfig('resend')?.settings?.fromEmail || '';
    if (!apiKey || !fromEmail) throw new Error('Resend API key and From email are required in Integrations.');
    const res = await fetchJsonSafe('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: fromEmail,
        to: [str('to')],
        subject: str('subject', 'FlowLite Alert'),
        html: str('html'),
      }),
      signal,
    });
    if (!res.ok) throw new Error(`Resend API returned HTTP ${res.status}`);
    return { output: { sent: true, response: res.data } };
  }

  if (type === 'action.twilio_sms') {
    const cfgInt = getIntegrationConfig('twilio')?.settings ?? {};
    const authToken = getIntegrationSecret('twilio', 'authToken');
    if (!cfgInt.accountSid || !authToken || !cfgInt.fromNumber) {
      throw new Error('Twilio Account SID, Auth Token, and From Number are required in Integrations.');
    }
    const basic = Buffer.from(`${cfgInt.accountSid}:${authToken}`).toString('base64');
    const form = new URLSearchParams({
      To: str('to'),
      From: cfgInt.fromNumber,
      Body: str('body'),
    });
    const res = await fetchJsonSafe(
      `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(cfgInt.accountSid)}/Messages.json`,
      {
        method: 'POST',
        headers: {
          Authorization: `Basic ${basic}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: form.toString(),
        signal,
      }
    );
    if (!res.ok) throw new Error(`Twilio API returned HTTP ${res.status}`);
    return { output: { sent: true, response: res.data } };
  }

  // --- PRODUCTIVITY ---
  if (type === 'action.notion_create_page') {
    const token = getIntegrationSecret('notion', 'token');
    const defaultDb = getIntegrationConfig('notion')?.settings?.defaultDatabaseId || '';
    const databaseId = str('databaseId', defaultDb).trim();
    if (!token) throw new Error('Notion integration token is not configured in Integrations.');
    if (!databaseId) throw new Error('Notion Database ID is required.');
    const res = await fetchJsonSafe('https://api.notion.com/v1/pages', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Notion-Version': '2022-06-28',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        parent: { database_id: databaseId },
        properties: {
          title: { title: [{ text: { content: str('title', 'FlowLite Entry') } }] },
        },
        children: [
          {
            object: 'block',
            type: 'paragraph',
            paragraph: { rich_text: [{ type: 'text', text: { content: str('content').slice(0, 1900) } }] },
          },
        ],
      }),
      signal,
    });
    if (!res.ok) throw new Error(`Notion API returned HTTP ${res.status}`);
    return { output: { created: true, response: res.data } };
  }

  if (type === 'action.airtable_create_record') {
    const token = getIntegrationSecret('airtable', 'token');
    const defaultBase = getIntegrationConfig('airtable')?.settings?.defaultBaseId || '';
    const baseId = str('baseId', defaultBase).trim();
    const tableName = str('tableName', 'Tasks').trim();
    if (!token || !baseId) throw new Error('Airtable token and Base ID are required.');
    const fields = parseConnectorJsonField(
      str('fieldsJson', '{}'),
      'fieldsJson',
      '{"Name":"{{input.message}}"}'
    );
    const res = await fetchJsonSafe(
      `https://api.airtable.com/v0/${encodeURIComponent(baseId)}/${encodeURIComponent(tableName)}`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ fields }),
        signal,
      }
    );
    if (!res.ok) throw new Error(`Airtable API returned HTTP ${res.status}`);
    return { output: { created: true, response: res.data } };
  }

  if (type === 'action.trello_create_card') {
    const key = getIntegrationSecret('trello', 'apiKey');
    const token = getIntegrationSecret('trello', 'token');
    const defaultList = getIntegrationConfig('trello')?.settings?.defaultListId || '';
    const listId = str('listId', defaultList).trim();
    if (!key || !token || !listId) throw new Error('Trello API key, token, and List ID are required.');
    const qs = new URLSearchParams({ key, token, idList: listId, name: str('name'), desc: str('desc') });
    const res = await fetchJsonSafe(`https://api.trello.com/1/cards?${qs.toString()}`, {
      method: 'POST',
      signal,
    });
    if (!res.ok) throw new Error(`Trello API returned HTTP ${res.status}`);
    return { output: { created: true, response: res.data } };
  }

  if (type === 'action.linear_create_issue') {
    const apiKey = getIntegrationSecret('linear', 'apiKey');
    const defaultTeam = getIntegrationConfig('linear')?.settings?.defaultTeamId || '';
    const teamId = str('teamId', defaultTeam).trim();
    if (!apiKey || !teamId) throw new Error('Linear API key and Team ID are required.');
    const query = `mutation IssueCreate($input: IssueCreateInput!) { issueCreate(input: $input) { success issue { id identifier url title } } }`;
    const res = await fetchJsonSafe('https://api.linear.app/graphql', {
      method: 'POST',
      headers: { Authorization: apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query,
        variables: { input: { teamId, title: str('title'), description: str('description') } },
      }),
      signal,
    });
    assertLinearGraphqlOk(res);
    return { output: { created: true, response: res.data } };
  }

  if (type === 'action.jira_create_issue') {
    const settings = getIntegrationConfig('jira')?.settings ?? {};
    const apiToken = getIntegrationSecret('jira', 'apiToken');
    if (!settings.domain || !settings.email || !apiToken) {
      throw new Error('Jira domain, email, and API token are required in Integrations.');
    }
    const auth = Buffer.from(`${settings.email}:${apiToken}`).toString('base64');
    const domain = settings.domain.replace(/^https?:\/\//, '').replace(/\/+$/, '');
    const res = await fetchJsonSafe(`https://${domain}/rest/api/3/issue`, {
      method: 'POST',
      headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fields: {
          project: { key: str('projectKey', 'ENG') },
          summary: str('summary'),
          issuetype: { name: str('issueType', 'Task') },
        },
      }),
      signal,
    });
    if (!res.ok) throw new Error(`Jira API returned HTTP ${res.status}`);
    return { output: { created: true, response: res.data } };
  }

  if (type === 'action.clickup_create_task') {
    const apiToken = getIntegrationSecret('clickup', 'apiToken');
    const defaultList = getIntegrationConfig('clickup')?.settings?.defaultListId || '';
    const listId = str('listId', defaultList).trim();
    if (!apiToken || !listId) throw new Error('ClickUp API token and List ID are required.');
    const res = await fetchJsonSafe(`https://api.clickup.com/api/v2/list/${encodeURIComponent(listId)}/task`, {
      method: 'POST',
      headers: { Authorization: apiToken, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: str('name'), description: str('description') }),
      signal,
    });
    if (!res.ok) throw new Error(`ClickUp API returned HTTP ${res.status}`);
    return { output: { created: true, response: res.data } };
  }

  if (type === 'action.asana_create_task') {
    const token = getIntegrationSecret('asana', 'token');
    const defaultProject = getIntegrationConfig('asana')?.settings?.defaultProjectId || '';
    const projectId = str('projectId', defaultProject).trim();
    if (!token || !projectId) throw new Error('Asana token and Project GID are required.');
    const res = await fetchJsonSafe('https://app.asana.com/api/1.0/tasks', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        data: { name: str('name'), notes: str('notes'), projects: [projectId] },
      }),
      signal,
    });
    if (!res.ok) throw new Error(`Asana API returned HTTP ${res.status}`);
    return { output: { created: true, response: res.data } };
  }

  // --- CRM, COMMERCE & DATA ---
  if (type === 'action.stripe_list_charges') {
    const secretKey = getIntegrationSecret('stripe', 'secretKey');
    if (!secretKey) throw new Error('Stripe secret key is not configured in Integrations.');
    const limit = Math.min(Math.max(Number(cfg.limit ?? 10), 1), 50);
    const res = await fetchJsonSafe(`https://api.stripe.com/v1/charges?limit=${limit}`, {
      headers: { Authorization: `Bearer ${secretKey}` },
      signal,
    });
    if (!res.ok) throw new Error(`Stripe API returned HTTP ${res.status}`);
    return { output: { status: res.status, data: res.data } };
  }

  if (type === 'action.hubspot_create_contact') {
    const token = getIntegrationSecret('hubspot', 'accessToken');
    if (!token) throw new Error('HubSpot access token is not configured in Integrations.');
    const res = await fetchJsonSafe('https://api.hubapi.com/crm/v3/objects/contacts', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        properties: {
          email: str('email'),
          firstname: str('firstName'),
          lastname: str('lastName'),
        },
      }),
      signal,
    });
    if (!res.ok) throw new Error(`HubSpot API returned HTTP ${res.status}`);
    return { output: { created: true, response: res.data } };
  }

  if (type === 'action.shopify_list_orders') {
    const domain = (getIntegrationConfig('shopify')?.settings?.shopDomain || '').replace(/^https?:\/\//, '').replace(/\/+$/, '');
    const token = getIntegrationSecret('shopify', 'accessToken');
    if (!domain || !token) throw new Error('Shopify domain and Admin access token are required.');
    const status = str('status', 'any');
    const limit = Math.min(Math.max(Number(cfg.limit ?? 10), 1), 50);
    const res = await fetchJsonSafe(
      `https://${domain}/admin/api/2024-10/orders.json?status=${encodeURIComponent(status)}&limit=${limit}`,
      { headers: { 'X-Shopify-Access-Token': token }, signal }
    );
    if (!res.ok) throw new Error(`Shopify API returned HTTP ${res.status}`);
    return { output: { status: res.status, data: res.data } };
  }

  if (type === 'action.supabase_query') {
    const projectUrl = (getIntegrationConfig('supabase')?.settings?.projectUrl || '').replace(/\/+$/, '');
    const apiKey = getIntegrationSecret('supabase', 'apiKey');
    if (!projectUrl || !apiKey) throw new Error('Supabase project URL and API key are required.');
    const table = str('table').trim();
    if (!/^[a-zA-Z0-9_]+$/.test(table)) throw new Error('Invalid Supabase table name.');
    const headers: Record<string, string> = {
      apikey: apiKey,
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    };
    if (cfg.operation === 'insert') {
      const payload = parseConnectorJsonField(
        str('payloadJson', '{}'),
        'payloadJson',
        '{"message":"{{input.message}}"}'
      );
      const res = await fetchJsonSafe(`${projectUrl}/rest/v1/${table}`, {
        method: 'POST',
        headers: { ...headers, Prefer: 'return=representation' },
        body: JSON.stringify(payload),
        signal,
      }, allowPrivateHttp);
      if (!res.ok) throw new Error(`Supabase API returned HTTP ${res.status}`);
      return { output: { inserted: true, data: res.data } };
    }
    const limit = Math.min(Math.max(Number(cfg.limit ?? 20), 1), 100);
    const res = await fetchJsonSafe(`${projectUrl}/rest/v1/${table}?select=*&limit=${limit}`, {
      headers,
      signal,
    }, allowPrivateHttp);
    if (!res.ok) throw new Error(`Supabase API returned HTTP ${res.status}`);
    return { output: { status: res.status, rows: res.data } };
  }

  // --- UNIVERSAL BYO-KEY AI AGENT NODE ---
  if (type === 'action.ai_agent') {
    const keyName = str('credentialKeyName').trim();
    if (!keyName) {
      throw new Error('Select or enter a Vault API Key Name (add one under Integrations → API Keys Vault).');
    }
    const keyRecord = getUserApiKeySecretByName(keyName);
    if (!keyRecord) {
      throw new Error(`Vault API key "${keyName}" not found. Add it in Integrations → API Keys Vault.`);
    }
    const { meta, secret } = keyRecord;
    const baseUrl = meta.baseUrl.replace(/\/+$/, '');
    if (!baseUrl) {
      throw new Error(`Vault key "${meta.name}" has no API Base URL configured.`);
    }
    const model = str('model').trim() || meta.defaultModel || 'gpt-4o-mini';
    const systemPrompt = str('systemPrompt', 'You are a helpful automation agent.');
    const userPrompt = str('prompt');
    const temperature = Math.max(0, Math.min(Number(cfg.temperature ?? 0.4), 2));
    const jsonOutput = Boolean(cfg.jsonOutput);

    if (meta.provider === 'anthropic') {
      const res = await fetchJsonSafe(
        `${baseUrl}/messages`,
        {
          method: 'POST',
          headers: {
            'x-api-key': secret,
            'anthropic-version': '2023-06-01',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model,
            max_tokens: 1024,
            system: systemPrompt,
            messages: [{ role: 'user', content: userPrompt }],
            temperature,
          }),
          signal,
        },
        allowPrivateHttp
      );
      if (!res.ok) throw new Error(`Anthropic API returned HTTP ${res.status}`);
      const contentArr = (res.data as { content?: { text?: string }[] })?.content;
      const text = contentArr?.map((c) => c.text || '').join('') || '';
      let parsed: unknown = text;
      if (jsonOutput) {
        try {
          parsed = JSON.parse(text);
        } catch {
          parsed = text;
        }
      }
      return {
        output: { provider: meta.provider, model, keyUsed: meta.name, text, result: parsed },
      };
    }

    // OpenAI-compatible Chat Completions (OpenAI, Groq, OpenRouter, Mistral, Google compat, Custom)
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    headers[meta.authHeader || 'Authorization'] = formatAuthHeaderValue(meta.authScheme, secret);
    const bodyObj: Record<string, unknown> = {
      model,
      temperature,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
    };
    if (jsonOutput) {
      bodyObj.response_format = { type: 'json_object' };
    }
    const res = await fetchJsonSafe(
      `${baseUrl}/chat/completions`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify(bodyObj),
        signal,
      },
      allowPrivateHttp
    );
    if (!res.ok) throw new Error(`${meta.provider} API returned HTTP ${res.status}`);
    const dataObj = res.data as { choices?: { message?: { content?: string } }[]; usage?: unknown };
    const text = dataObj?.choices?.[0]?.message?.content ?? '';
    let parsed: unknown = text;
    if (jsonOutput) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = text;
      }
    }
    return {
      output: {
        provider: meta.provider,
        model,
        keyUsed: meta.name,
        text,
        result: parsed,
        usage: dataObj?.usage ?? null,
      },
    };
  }

  throw new Error(`Unsupported connector node type: ${type}`);
}

export async function testConnectorIntegration(integrationId: string): Promise<string> {
  const signal = AbortSignal.timeout(6000);
  const existing = getIntegrationConfig(integrationId);

  if (integrationId === 'gmail') {
    const token = getIntegrationSecret('gmail', 'accessToken');
    if (!token) throw new Error('Gmail OAuth access token is not configured.');
    const res = await fetchJsonSafe('https://gmail.googleapis.com/gmail/v1/users/me/profile', {
      headers: { Authorization: `Bearer ${token}` },
      signal,
    });
    if (!res.ok) throw new Error(`Gmail API returned HTTP ${res.status}`);
    const email = (res.data as { emailAddress?: string })?.emailAddress;
    return `Connected to Gmail${email ? ` (${email})` : ''}.`;
  }
  if (integrationId === 'google_sheets') {
    const token = getIntegrationSecret('google_sheets', 'accessToken');
    if (!token) throw new Error('Google Sheets OAuth access token is not configured.');
    return 'Google Sheets access token saved & encrypted. Ready to append rows.';
  }
  if (integrationId === 'google_calendar') {
    const token = getIntegrationSecret('google_calendar', 'accessToken');
    if (!token) throw new Error('Google Calendar OAuth access token is not configured.');
    const res = await fetchJsonSafe('https://www.googleapis.com/calendar/v3/users/me/calendarList?maxResults=1', {
      headers: { Authorization: `Bearer ${token}` },
      signal,
    });
    if (!res.ok) throw new Error(`Google Calendar API returned HTTP ${res.status}`);
    return 'Google Calendar API verified.';
  }
  if (integrationId === 'google_drive') {
    const token = getIntegrationSecret('google_drive', 'accessToken');
    if (!token) throw new Error('Google Drive OAuth access token is not configured.');
    const res = await fetchJsonSafe('https://www.googleapis.com/drive/v3/about?fields=user', {
      headers: { Authorization: `Bearer ${token}` },
      signal,
    });
    if (!res.ok) throw new Error(`Google Drive API returned HTTP ${res.status}`);
    return 'Google Drive API verified.';
  }
  if (integrationId === 'slack') {
    const botToken = getIntegrationSecret('slack', 'botToken');
    const webhookUrl = getIntegrationSecret('slack', 'webhookUrl');
    if (botToken) {
      const res = await fetchJsonSafe('https://slack.com/api/auth.test', {
        headers: { Authorization: `Bearer ${botToken}` },
        signal,
      });
      const data = res.data as { ok?: boolean; team?: string; error?: string };
      if (!res.ok || !data?.ok) throw new Error(`Slack auth failed: ${data?.error || res.status}`);
      return `Connected to Slack workspace "${data.team || 'team'}".`;
    }
    if (webhookUrl) {
      assertSafeHttpUrl(webhookUrl, false);
      return 'Slack webhook URL validated and encrypted.';
    }
    throw new Error('Add a Slack Bot Token or Incoming Webhook URL.');
  }
  if (integrationId === 'microsoft_teams') {
    const url = getIntegrationSecret('microsoft_teams', 'webhookUrl');
    if (!url) throw new Error('Teams webhook URL is not configured.');
    assertSafeHttpUrl(url, false);
    return 'Microsoft Teams webhook URL validated and encrypted.';
  }
  if (integrationId === 'sendgrid') {
    const key = getIntegrationSecret('sendgrid', 'apiKey');
    if (!key) throw new Error('SendGrid API key is not configured.');
    const res = await fetchJsonSafe('https://api.sendgrid.com/v3/scopes', {
      headers: { Authorization: `Bearer ${key}` },
      signal,
    });
    if (!res.ok) throw new Error(`SendGrid API returned HTTP ${res.status}`);
    return 'SendGrid API key verified.';
  }
  if (integrationId === 'resend') {
    const key = getIntegrationSecret('resend', 'apiKey');
    if (!key) throw new Error('Resend API key is not configured.');
    const res = await fetchJsonSafe('https://api.resend.com/domains', {
      headers: { Authorization: `Bearer ${key}` },
      signal,
    });
    if (!res.ok) throw new Error(`Resend API returned HTTP ${res.status}`);
    return 'Resend API key verified.';
  }
  if (integrationId === 'twilio') {
    const sid = existing?.settings?.accountSid;
    const token = getIntegrationSecret('twilio', 'authToken');
    if (!sid || !token) throw new Error('Twilio Account SID and Auth Token are required.');
    const basic = Buffer.from(`${sid}:${token}`).toString('base64');
    const res = await fetchJsonSafe(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}.json`, {
      headers: { Authorization: `Basic ${basic}` },
      signal,
    });
    if (!res.ok) throw new Error(`Twilio API returned HTTP ${res.status}`);
    return 'Twilio account credentials verified.';
  }
  if (integrationId === 'notion') {
    const token = getIntegrationSecret('notion', 'token');
    if (!token) throw new Error('Notion integration token is not configured.');
    const res = await fetchJsonSafe('https://api.notion.com/v1/users/me', {
      headers: { Authorization: `Bearer ${token}`, 'Notion-Version': '2022-06-28' },
      signal,
    });
    if (!res.ok) throw new Error(`Notion API returned HTTP ${res.status}`);
    return 'Notion integration token verified.';
  }
  if (integrationId === 'airtable') {
    const token = getIntegrationSecret('airtable', 'token');
    if (!token) throw new Error('Airtable token is not configured.');
    const res = await fetchJsonSafe('https://api.airtable.com/v0/meta/whoami', {
      headers: { Authorization: `Bearer ${token}` },
      signal,
    });
    if (!res.ok) throw new Error(`Airtable API returned HTTP ${res.status}`);
    return 'Airtable Personal Access Token verified.';
  }
  if (integrationId === 'trello') {
    const key = getIntegrationSecret('trello', 'apiKey');
    const token = getIntegrationSecret('trello', 'token');
    if (!key || !token) throw new Error('Trello API key and token are required.');
    const res = await fetchJsonSafe(`https://api.trello.com/1/members/me?key=${encodeURIComponent(key)}&token=${encodeURIComponent(token)}`, {
      signal,
    });
    if (!res.ok) throw new Error(`Trello API returned HTTP ${res.status}`);
    return 'Trello API credentials verified.';
  }
  if (integrationId === 'linear') {
    const key = getIntegrationSecret('linear', 'apiKey');
    if (!key) throw new Error('Linear API key is not configured.');
    const res = await fetchJsonSafe('https://api.linear.app/graphql', {
      method: 'POST',
      headers: { Authorization: key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: '{ viewer { name } }' }),
      signal,
    });
    assertLinearGraphqlOk(res);
    return 'Linear API key verified.';
  }
  if (integrationId === 'jira') {
    const domain = existing?.settings?.domain?.replace(/^https?:\/\//, '').replace(/\/+$/, '');
    const email = existing?.settings?.email;
    const apiToken = getIntegrationSecret('jira', 'apiToken');
    if (!domain || !email || !apiToken) throw new Error('Jira domain, email, and API token are required.');
    const auth = Buffer.from(`${email}:${apiToken}`).toString('base64');
    const res = await fetchJsonSafe(`https://${domain}/rest/api/3/myself`, {
      headers: { Authorization: `Basic ${auth}` },
      signal,
    });
    if (!res.ok) throw new Error(`Jira API returned HTTP ${res.status}`);
    return 'Jira Cloud credentials verified.';
  }
  if (integrationId === 'clickup') {
    const apiToken = getIntegrationSecret('clickup', 'apiToken');
    if (!apiToken) throw new Error('ClickUp API token is not configured.');
    const res = await fetchJsonSafe('https://api.clickup.com/api/v2/user', {
      headers: { Authorization: apiToken },
      signal,
    });
    if (!res.ok) throw new Error(`ClickUp API returned HTTP ${res.status}`);
    return 'ClickUp API token verified.';
  }
  if (integrationId === 'asana') {
    const token = getIntegrationSecret('asana', 'token');
    if (!token) throw new Error('Asana token is not configured.');
    const res = await fetchJsonSafe('https://app.asana.com/api/1.0/users/me', {
      headers: { Authorization: `Bearer ${token}` },
      signal,
    });
    if (!res.ok) throw new Error(`Asana API returned HTTP ${res.status}`);
    return 'Asana Personal Access Token verified.';
  }
  if (integrationId === 'stripe') {
    const key = getIntegrationSecret('stripe', 'secretKey');
    if (!key) throw new Error('Stripe secret key is not configured.');
    const res = await fetchJsonSafe('https://api.stripe.com/v1/balance', {
      headers: { Authorization: `Bearer ${key}` },
      signal,
    });
    if (!res.ok) throw new Error(`Stripe API returned HTTP ${res.status}`);
    return 'Stripe API key verified.';
  }
  if (integrationId === 'hubspot') {
    const token = getIntegrationSecret('hubspot', 'accessToken');
    if (!token) throw new Error('HubSpot access token is not configured.');
    const res = await fetchJsonSafe('https://api.hubapi.com/crm/v3/objects/contacts?limit=1', {
      headers: { Authorization: `Bearer ${token}` },
      signal,
    });
    if (!res.ok) throw new Error(`HubSpot API returned HTTP ${res.status}`);
    return 'HubSpot Private App token verified.';
  }
  if (integrationId === 'shopify') {
    const domain = existing?.settings?.shopDomain?.replace(/^https?:\/\//, '').replace(/\/+$/, '');
    const token = getIntegrationSecret('shopify', 'accessToken');
    if (!domain || !token) throw new Error('Shopify domain and token are required.');
    const res = await fetchJsonSafe(`https://${domain}/admin/api/2024-10/shop.json`, {
      headers: { 'X-Shopify-Access-Token': token },
      signal,
    });
    if (!res.ok) throw new Error(`Shopify API returned HTTP ${res.status}`);
    return 'Shopify Admin API token verified.';
  }
  if (integrationId === 'supabase') {
    const url = existing?.settings?.projectUrl?.replace(/\/+$/, '');
    const key = getIntegrationSecret('supabase', 'apiKey');
    if (!url || !key) throw new Error('Supabase project URL and key are required.');
    const res = await fetchJsonSafe(`${url}/rest/v1/`, {
      headers: { apikey: key, Authorization: `Bearer ${key}` },
      signal,
    });
    if (!res.ok) throw new Error(`Supabase API returned HTTP ${res.status}`);
    return 'Supabase project endpoint verified.';
  }
  if (integrationId === 'byo_ai_agent') {
    const count = listUserApiKeys().length;
    return `${count} encrypted API key(s) stored in API Keys Vault.`;
  }
  return 'Connection verified.';
}

export async function testUserApiKeyConnection(keyName: string): Promise<{ ok: boolean; message: string }> {
  const record = getUserApiKeySecretByName(keyName);
  if (!record) return { ok: false, message: 'Key not found or could not be decrypted.' };
  const { meta, secret } = record;
  const baseUrl = meta.baseUrl.replace(/\/+$/, '');
  if (!baseUrl) return { ok: true, message: `Key "${meta.name}" is encrypted and saved (no base URL set for ping test).` };
  const signal = AbortSignal.timeout(6000);
  try {
    if (meta.provider === 'anthropic') {
      const res = await fetchJsonSafe(`${baseUrl}/models`, {
        headers: { 'x-api-key': secret, 'anthropic-version': '2023-06-01' },
        signal,
      });
      if (!res.ok) return { ok: false, message: `Anthropic returned HTTP ${res.status}.` };
      return { ok: true, message: 'Anthropic API key verified.' };
    }
    const headers: Record<string, string> = {};
    headers[meta.authHeader || 'Authorization'] = formatAuthHeaderValue(meta.authScheme, secret);
    const res = await fetchJsonSafe(`${baseUrl}/models`, { headers, signal });
    if (!res.ok) return { ok: false, message: `${meta.provider} endpoint returned HTTP ${res.status}.` };
    return { ok: true, message: `Verified ${meta.provider} key (${meta.name}).` };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : 'Test request failed' };
  }
}
