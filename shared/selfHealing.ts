import { findNodeDefinition } from './nodeRegistry';
import type {
  ErrorCategory,
  ErrorClassification,
  ExecutionRecord,
  LiveBuildPatch,
  NodeDefinition,
  NodeExecutionLog,
  Workflow,
  WorkflowNode,
} from './types';

export const PERMANENT_ERROR_CATEGORIES = new Set<ErrorCategory>([
  'config_error',
  'auth_error',
  'missing_resource',
  'validation_error',
  'safety_block',
  'expression_error',
]);

/**
 * Classifies an execution error message into retryable vs permanent categories.
 * Permanent errors must NEVER be repeatedly retried.
 */
export function classifyError(rawError: string, nodeType?: string): ErrorClassification {
  const msg = (rawError || '').toLowerCase();

  // Safety & security blocks (permanent)
  if (
    msg.includes('not in the approved') ||
    msg.includes('allowlist') ||
    msg.includes('traversal') ||
    msg.includes('disallowed') ||
    msg.includes('blocked') ||
    msg.includes('ssrf') ||
    msg.includes('private/loopback') ||
    msg.includes('confirmation required') ||
    msg.includes('explicit confirmation') ||
    msg.includes('explicit authorization') ||
    msg.includes('not permitted') ||
    msg.includes('safety block') ||
    msg.includes('permanent deletion') ||
    msg.includes('stopped by user') ||
    msg.includes('paused by user')
  ) {
    return {
      category: 'safety_block',
      retryable: false,
      label: 'Safety / Permission Block',
      probableCauses: [
        'A required safety confirmation checkbox or permission toggle is disabled.',
        'Target app, folder, or command is outside the approved allowlist.',
      ],
      recommendedBackoffMs: 0,
    };
  }

  // Auth / credential errors (permanent)
  if (
    /\b(401|403)\b/.test(msg) ||
    msg.includes('unauthorized') ||
    msg.includes('forbidden') ||
    msg.includes('invalid token') ||
    msg.includes('invalid_auth') ||
    msg.includes('missing_scope') ||
    msg.includes('missing bot token') ||
    msg.includes('webhook url is not configured') ||
    msg.includes('token is not configured') ||
    msg.includes('key is not configured') ||
    msg.includes('not configured in integrations') ||
    msg.includes('vault api key') ||
    msg.includes('api key') ||
    msg.includes('pairing token')
  ) {
    return {
      category: 'auth_error',
      retryable: false,
      label: 'Authentication / Access Error',
      probableCauses: [
        'Integration credentials, OAuth token, or Vault API key is missing, expired, or invalid.',
        'Open Integrations to connect the app or add the required encrypted API key.',
      ],
      recommendedBackoffMs: 0,
    };
  }

  // Missing resource (permanent)
  if (
    /\b404\b/.test(msg) ||
    msg.includes('enoent') ||
    msg.includes('no such file') ||
    msg.includes('not found') ||
    msg.includes('does not exist') ||
    msg.includes('agent is disconnected')
  ) {
    return {
      category: 'missing_resource',
      retryable: false,
      label: 'Missing Resource',
      probableCauses: [
        nodeType?.startsWith('action.desktop_')
          ? 'The local Windows Desktop Agent process is not connected.'
          : 'The referenced file path, URL endpoint, or resource does not exist.',
        'Check spelling, workspace folder root, or upstream output mapping.',
      ],
      recommendedBackoffMs: 0,
    };
  }

  // Rate limits (retryable with longer backoff)
  if (/\b429\b/.test(msg) || msg.includes('rate limit') || msg.includes('too many requests')) {
    return {
      category: 'rate_limit',
      retryable: true,
      label: 'Rate Limited',
      probableCauses: [
        'Upstream API rate limit reached due to burst requests.',
      ],
      recommendedBackoffMs: 1500,
    };
  }

  // Timeouts (retryable)
  if (msg.includes('timeout') || msg.includes('timed out') || msg.includes('aborted') || msg.includes('etimedout')) {
    return {
      category: 'timeout',
      retryable: true,
      label: 'Execution Timeout',
      probableCauses: [
        'Target endpoint or local operation exceeded the configured timeout window.',
        'Network latency or heavy downstream load.',
      ],
      recommendedBackoffMs: 800,
    };
  }

  // Transient network / 5xx (retryable)
  if (
    /\b(500|502|503|504)\b/.test(msg) ||
    msg.includes('econnreset') ||
    msg.includes('econnrefused') ||
    msg.includes('enotfound') ||
    msg.includes('fetch failed') ||
    msg.includes('network error') ||
    msg.includes('socket hang up')
  ) {
    return {
      category: 'transient_network',
      retryable: true,
      label: 'Transient Network / Server Error',
      probableCauses: [
        'Temporary upstream outage or dropped TCP connection.',
        'DNS hiccup or remote server restart.',
      ],
      recommendedBackoffMs: 600,
    };
  }

  // Expression / JSON syntax errors (permanent)
  if (
    msg.includes('unexpected token') ||
    msg.includes('unterminated string') ||
    msg.includes('unknown or disallowed function') ||
    msg.includes('division by zero') ||
    msg.includes('fieldsjson') ||
    msg.includes('payloadjson') ||
    msg.includes('invalid json in "values"') ||
    msg.includes('json') ||
    msg.includes('parse')
  ) {
    return {
      category: 'expression_error',
      retryable: false,
      label: 'Expression / JSON Syntax Error',
      probableCauses: [
        'Malformed JSON payload/template or unsupported expression helper.',
        'Missing quotes or unclosed braces in template interpolation.',
      ],
      recommendedBackoffMs: 0,
    };
  }

  // Config / validation errors (permanent)
  if (
    msg.includes('required') ||
    msg.includes('invalid url') ||
    msg.includes('invalid cron') ||
    msg.includes('must start with') ||
    msg.includes('missing') ||
    msg.includes('unsupported')
  ) {
    return {
      category: 'config_error',
      retryable: false,
      label: 'Configuration Error',
      probableCauses: [
        'A required node configuration parameter is empty or formatted incorrectly.',
      ],
      recommendedBackoffMs: 0,
    };
  }

  return {
    category: 'unknown',
    retryable: false,
    label: 'Runtime Error',
    probableCauses: ['Unexpected error during node execution. Review node logs and inputs.'],
    recommendedBackoffMs: 0,
  };
}

/**
 * Decides whether a failed node attempt should be retried.
 */
export function shouldRetryError(
  category: ErrorCategory,
  attempt: number,
  maxRetries: number
): boolean {
  if (PERMANENT_ERROR_CATEGORIES.has(category)) return false;
  if (category === 'unknown') return false;
  return attempt < Math.max(0, maxRetries);
}

/**
 * Computes exponential backoff delay (capped safely so low-end systems never stall).
 */
export function computeBackoffMs(attempt: number, baseMs = 500, maxMs = 15000): number {
  const safeAttempt = Math.max(0, attempt);
  const exp = baseMs * Math.pow(2, safeAttempt);
  return Math.min(exp, maxMs);
}

export interface DiagnosticRepairDraft {
  classification: ErrorClassification;
  probableCauses: string[];
  explanation: string;
  proposedPatches: LiveBuildPatch[];
}

export interface DiagnosticRepairOptions {
  availableVaultKeys?: string[];
  connectedIntegrations?: string[];
}

/**
 * Deterministic diagnostic analyzer that inspects the failing node's config,
 * runtime error, and execution context to generate safe, patch-based candidate fixes.
 */
export function generateDiagnosticRepair(
  workflow: Workflow,
  _execution: ExecutionRecord,
  failingLog: NodeExecutionLog,
  extraNodes: NodeDefinition[] = [],
  options: DiagnosticRepairOptions = {}
): DiagnosticRepairDraft {
  const node: WorkflowNode | undefined = workflow.nodes.find((n) => n.id === failingLog.nodeId);
  const rawError = failingLog.error || 'Unknown node error';
  const classification = classifyError(rawError, failingLog.nodeType);
  const lower = rawError.toLowerCase();
  const cfg = (node?.data.config ?? {}) as Record<string, unknown>;
  const def = node ? findNodeDefinition(node.data.nodeType, extraNodes) : undefined;
  const patches: LiveBuildPatch[] = [];
  const causes = [...classification.probableCauses];
  let explanation = `Node "${failingLog.nodeLabel}" failed with ${classification.label}: ${rawError}.`;

  if (node) {
    // 0. Exact Vault API key error on AI Agent / HTTP node takes priority over unrelated default field fills
    const vaultKeys = options.availableVaultKeys ?? [];
    if (
      (node.data.nodeType === 'action.ai_agent' || node.data.nodeType === 'action.http_request') &&
      (lower.includes('vault api key') || lower.includes('credentialkeyname'))
    ) {
      const currentKey = String(cfg.credentialKeyName ?? '').trim();
      const suggestedKey = vaultKeys.find((k) => k !== currentKey);
      if (suggestedKey) {
        patches.push({
          type: 'UPDATE_CONFIGURATION',
          id: node.id,
          config: { credentialKeyName: suggestedKey },
        });
        causes.push(`Saved Vault key "${suggestedKey}" is available and encrypted in Integrations → API Keys Vault.`);
        explanation = currentKey
          ? `Vault key "${currentKey}" was not found. Switch "${node.data.label}" to saved key "${suggestedKey}".`
          : `Bound "${node.data.label}" to saved Vault key "${suggestedKey}".`;
      } else {
        causes.push('No saved API keys were found in Integrations → API Keys Vault.');
        explanation = `Add an encrypted API key in Integrations → API Keys Vault, then select it on "${node.data.label}".`;
      }
    }

    // 1. Missing required config fields (only when an exact targeted fix was not already matched)
    if (patches.length === 0 && def) {
      const updates: Record<string, unknown> = {};
      for (const field of def.configFields) {
        if (field.required) {
          const val = cfg[field.key];
          if (val === undefined || val === null || String(val).trim() === '') {
            if (field.defaultValue !== undefined && String(field.defaultValue).trim() !== '') {
              updates[field.key] = field.defaultValue;
            } else if (field.key === 'url') {
              updates[field.key] = 'https://httpbin.org/get';
            } else if (field.key === 'path') {
              updates[field.key] = 'inbox/welcome.txt';
            }
          }
        }
      }
      if (Object.keys(updates).length > 0) {
        patches.push({
          type: 'UPDATE_CONFIGURATION',
          id: node.id,
          config: updates,
        });
        explanation = `Populated missing required field(s) (${Object.keys(updates).join(', ')}) on "${node.data.label}".`;
      }
    }

    // 2. Timeout -> suggest raising timeoutMs up to 2x (capped at 30000ms)
    if (patches.length === 0 && classification.category === 'timeout' && node.data.nodeType === 'action.http_request') {
      const currentTimeout = Number(cfg.timeoutMs ?? 10000);
      const nextTimeout = Math.min(Math.max(currentTimeout * 2, 15000), 30000);
      patches.push({
        type: 'UPDATE_CONFIGURATION',
        id: node.id,
        config: { timeoutMs: nextTimeout },
      });
      explanation = `Increased HTTP timeout from ${currentTimeout}ms to ${nextTimeout}ms to accommodate slow responses.`;
    }

    // 3. Invalid URL scheme
    if (patches.length === 0 && node.data.nodeType === 'action.http_request' && lower.includes('url')) {
      const currentUrl = String(cfg.url ?? '').trim();
      if (currentUrl && !/^https?:\/\//i.test(currentUrl)) {
        patches.push({
          type: 'UPDATE_CONFIGURATION',
          id: node.id,
          config: { url: `https://${currentUrl.replace(/^\/+/, '')}` },
        });
        explanation = `Prepended missing "https://" protocol scheme to URL "${currentUrl}".`;
      }
    }

    // 4. Invalid JSON template or payload
    if (patches.length === 0 && classification.category === 'expression_error') {
      if (node.data.nodeType === 'logic.transform_json') {
        patches.push({
          type: 'UPDATE_CONFIGURATION',
          id: node.id,
          config: { template: '{"summary":"{{input.message}}","processedAt":"{{now()}}"}' },
        });
        explanation = 'Replaced malformed JSON template with a valid safe template using {{input.message}}.';
      } else if (node.data.nodeType === 'trigger.manual') {
        patches.push({
          type: 'UPDATE_CONFIGURATION',
          id: node.id,
          config: { payload: '{"message":"Hello from FlowLite","count":1}' },
        });
        explanation = 'Reset malformed trigger JSON payload to valid JSON.';
      } else if (node.data.nodeType === 'logic.expression') {
        patches.push({
          type: 'UPDATE_CONFIGURATION',
          id: node.id,
          config: { expression: 'coalesce(input.message, "ok")' },
        });
        explanation = 'Simplified failing expression to a safe fallback using coalesce().';
      } else if (node.data.nodeType === 'action.airtable_create_record' || lower.includes('fieldsjson')) {
        patches.push({
          type: 'UPDATE_CONFIGURATION',
          id: node.id,
          config: { fieldsJson: '{"Name":"{{input.message}}"}' },
        });
        explanation = 'Replaced malformed Airtable fieldsJson with valid JSON object syntax.';
      } else if (node.data.nodeType === 'action.sheets_append' || lower.includes('invalid json in "values"')) {
        patches.push({
          type: 'UPDATE_CONFIGURATION',
          id: node.id,
          config: { values: '["{{input.message}}","{{now()}}"]' },
        });
        explanation = 'Replaced malformed Google Sheets row values with a valid JSON array.';
      } else if (node.data.nodeType === 'action.supabase_query' || lower.includes('payloadjson')) {
        patches.push({
          type: 'UPDATE_CONFIGURATION',
          id: node.id,
          config: { payloadJson: '{"message":"{{input.message}}"}' },
        });
        explanation = 'Replaced malformed Supabase payloadJson with valid JSON object syntax.';
      }
    }

    // 4c. App connector integration not configured yet -> guide user to Integrations
    if (
      patches.length === 0 &&
      def?.integration &&
      classification.category === 'auth_error' &&
      !(options.connectedIntegrations ?? []).includes(def.integration)
    ) {
      causes.push(`The "${def.integration}" app connector is not configured yet.`);
      explanation = `Configure "${def.integration}" in Integrations so "${node.data.label}" can authenticate, then re-run this workflow.`;
    }

    // 5. Missing workspace file path -> propose sample starter file
    if (patches.length === 0 && node.data.nodeType === 'action.read_file' && classification.category === 'missing_resource') {
      patches.push({
        type: 'UPDATE_CONFIGURATION',
        id: node.id,
        config: { path: 'inbox/welcome.txt' },
      });
      causes.push('Sample workspace contains "inbox/welcome.txt" as a verified read target.');
      explanation = `Updated Read File path to existing workspace file "inbox/welcome.txt". Review before approving if you intended a different path.`;
    }

    // 6. Invalid cron expression
    if (patches.length === 0 && node.data.nodeType === 'trigger.schedule' && lower.includes('cron')) {
      patches.push({
        type: 'UPDATE_CONFIGURATION',
        id: node.id,
        config: { cron: '0 9 * * *' },
      });
      explanation = 'Replaced invalid cron expression with valid daily schedule "0 9 * * *".';
    }

    // 7. Safety block from missing confirmation on delete/desktop -> explicitly ask user via proposal, never silently auto-confirm
    if (
      patches.length === 0 &&
      (lower.includes('confirmation required') || lower.includes('explicit authorization'))
    ) {
      causes.push('FlowLite requires explicit user approval before enabling destructive or desktop input actions.');
      explanation = `Cannot auto-bypass safety confirmation on "${node.data.label}". Inspect the node settings and enable confirmation only if you intend this action.`;
    }

    // 8. Missing directory traversal fix
    if (patches.length === 0 && lower.includes('traversal')) {
      const currentPath = String(cfg.path || cfg.source || 'inbox/welcome.txt');
      const cleaned = currentPath.replace(/\.\.[/\\]?/g, '').replace(/^[/\\]+/, '') || 'inbox/welcome.txt';
      patches.push({
        type: 'UPDATE_CONFIGURATION',
        id: node.id,
        config: cfg.path !== undefined ? { path: cleaned } : { source: cleaned },
      });
      explanation = `Removed directory traversal segments so the path stays confined inside the workspace ("${cleaned}").`;
    }
  }

  return {
    classification,
    probableCauses: causes,
    explanation,
    proposedPatches: patches,
  };
}
