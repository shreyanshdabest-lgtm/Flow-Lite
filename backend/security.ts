import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const WORKSPACE_DIR = path.resolve(
  process.env.FLOWLITE_WORKSPACE_DIR || path.join(process.cwd(), 'data', 'workspace')
);

export function ensureWorkspaceDir(): void {
  fs.mkdirSync(WORKSPACE_DIR, { recursive: true });
}

/**
 * Resolves a user-supplied relative path strictly inside WORKSPACE_DIR.
 * Throws if path escapes WORKSPACE_DIR via traversal or absolute paths.
 */
export function resolveWorkspacePath(userPath: string): string {
  ensureWorkspaceDir();
  if (!userPath || typeof userPath !== 'string') {
    throw new Error('File path is required');
  }
  const normalized = userPath.replace(/\\/g, '/').trim();
  if (normalized.includes('\0')) {
    throw new Error('Null bytes are not allowed in file paths');
  }
  if (path.isAbsolute(normalized) || /^[a-zA-Z]:/.test(normalized)) {
    throw new Error('Absolute file paths are blocked. Use paths relative to the workspace.');
  }
  const resolved = path.resolve(WORKSPACE_DIR, normalized);
  const rootWithSep = WORKSPACE_DIR.endsWith(path.sep) ? WORKSPACE_DIR : WORKSPACE_DIR + path.sep;
  if (resolved !== WORKSPACE_DIR && !resolved.startsWith(rootWithSep)) {
    throw new Error('Path traversal blocked: path must remain inside the FlowLite workspace.');
  }
  // If path exists and is a symlink, verify its real target stays confined
  if (fs.existsSync(resolved)) {
    const real = fs.realpathSync(resolved);
    const realRoot = fs.realpathSync(WORKSPACE_DIR);
    const realRootWithSep = realRoot.endsWith(path.sep) ? realRoot : realRoot + path.sep;
    if (real !== realRoot && !real.startsWith(realRootWithSep)) {
      throw new Error('Symbolic link target escapes the FlowLite workspace.');
    }
  }
  return resolved;
}

// Ephemeral fallback key keeps runtime functional without hardcoded secrets.
// Set FLOWLITE_SECRET_KEY in environment to persist encrypted secrets across restarts.
const EPHEMERAL_SECRET = crypto.randomBytes(32);

function getDerivedKey(): Buffer {
  const configured = process.env.FLOWLITE_SECRET_KEY;
  if (configured && configured.trim().length > 0) {
    return crypto.scryptSync(configured.trim(), 'flowlite-vault-v1', 32);
  }
  return EPHEMERAL_SECRET;
}

export function isPersistentSecretKeyConfigured(): boolean {
  return Boolean(process.env.FLOWLITE_SECRET_KEY && process.env.FLOWLITE_SECRET_KEY.trim().length > 0);
}

export function encryptSecret(plaintext: string): string {
  const key = getDerivedKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptSecret(ciphertext: string): string | null {
  try {
    const [ivHex, tagHex, dataHex] = ciphertext.split(':');
    if (!ivHex || !tagHex || !dataHex) return null;
    const key = getDerivedKey();
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(dataHex, 'hex')),
      decipher.final(),
    ]);
    return decrypted.toString('utf8');
  } catch {
    return null;
  }
}

const SENSITIVE_KEY_PATTERN = /(authorization|password|secret|token|apikey|api_key|webhookurl|webhook_url|cookie|privatekey)/i;

export function redactSensitiveData(value: unknown, depth = 0): unknown {
  if (depth > 8) return '[truncated]';
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') {
    // Redact Bearer tokens in raw strings
    return value.replace(/Bearer\s+[A-Za-z0-9._\-+/=]+/gi, 'Bearer [REDACTED]');
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactSensitiveData(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = redactSensitiveData(v, depth + 1);
      }
    }
    return out;
  }
  return value;
}

function isPrivateIpv4(hostname: string): boolean {
  const parts = hostname.split('.').map(Number);
  if (parts.length !== 4 || parts.some((p) => Number.isNaN(p) || p < 0 || p > 255)) {
    return false;
  }
  const [a, b] = parts;
  if (a === 127) return true;
  if (a === 10) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 0) return true;
  return false;
}

export function assertSafeHttpUrl(rawUrl: string, allowPrivateNetwork = false): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid URL: "${rawUrl}"`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Blocked URL protocol "${parsed.protocol}". Only http: and https: are permitted.`);
  }
  if (!allowPrivateNetwork) {
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '::1' ||
      host === '[::1]' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      isPrivateIpv4(host)
    ) {
      throw new Error(
        `Blocked request to private/local host "${parsed.hostname}". Enable private network HTTP in Settings only if trusted.`
      );
    }
  }
  return parsed;
}

export function validateCommandAllowed(command: string, allowlist: string[]): string {
  const clean = command.trim();
  if (!clean || /[;&|`$()<>\\\s]/.test(clean)) {
    throw new Error('Invalid command name. Shell metacharacters and whitespace are forbidden.');
  }
  const normalizedAllow = new Set(allowlist.map((c) => c.trim()).filter(Boolean));
  if (!normalizedAllow.has(clean)) {
    throw new Error(
      `Command "${clean}" is not in the approved command list. Configure allowlisted commands in Settings.`
    );
  }
  return clean;
}

const rateBuckets = new Map<string, { count: number; resetAt: number }>();

export function checkRateLimit(key: string, maxPerMinute: number): boolean {
  const now = Date.now();
  const limit = Math.max(1, Math.min(maxPerMinute || 60, 600));
  const bucket = rateBuckets.get(key);
  if (!bucket || now >= bucket.resetAt) {
    rateBuckets.set(key, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  if (bucket.count >= limit) {
    return false;
  }
  bucket.count++;
  return true;
}

export function sanitizeWebhookSecretMatch(provided: string | undefined, expected: string | undefined): boolean {
  if (!expected) return true;
  if (!provided) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}
