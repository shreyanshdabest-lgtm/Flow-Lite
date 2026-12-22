import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assertSafeHttpUrl,
  decryptSecret,
  encryptSecret,
  redactSensitiveData,
  resolveWorkspacePath,
  validateCommandAllowed,
} from './security';

test('blocks directory traversal and absolute paths', () => {
  assert.throws(() => resolveWorkspacePath('../../etc/passwd'), /Path traversal blocked/);
  assert.throws(() => resolveWorkspacePath('/etc/passwd'), /Absolute file paths/);
  const ok = resolveWorkspacePath('inbox/example.txt');
  assert.ok(ok.endsWith('inbox/example.txt'));
});

test('encrypts and decrypts secrets round-trip', () => {
  const secret = 'tok_test_example_value_9988';
  const cipher = encryptSecret(secret);
  assert.notEqual(cipher, secret);
  assert.equal(decryptSecret(cipher), secret);
});

test('redacts sensitive fields in execution logs', () => {
  const redacted = redactSensitiveData({
    headers: { Authorization: 'Bearer secret123', 'Content-Type': 'application/json' },
    password: 'hidden',
    note: 'Using Bearer anotherSecret token',
  }) as Record<string, any>;
  assert.equal(redacted.headers.Authorization, '[REDACTED]');
  assert.equal(redacted.headers['Content-Type'], 'application/json');
  assert.equal(redacted.password, '[REDACTED]');
  assert.equal(redacted.note, 'Using Bearer [REDACTED] token');
});

test('blocks SSRF targets by default', () => {
  assert.throws(() => assertSafeHttpUrl('http://127.0.0.1:8080/admin'), /Blocked request/);
  assert.throws(() => assertSafeHttpUrl('http://169.254.169.254/latest/meta-data/'), /Blocked request/);
  assert.throws(() => assertSafeHttpUrl('file:///etc/passwd'), /Blocked URL protocol/);
  assert.equal(assertSafeHttpUrl('https://api.github.com/zen').hostname, 'api.github.com');
});

test('enforces strict command allowlist', () => {
  assert.equal(validateCommandAllowed('echo', ['echo', 'date']), 'echo');
  assert.throws(() => validateCommandAllowed('rm', ['echo', 'date']), /not in the approved/);
  assert.throws(() => validateCommandAllowed('echo;whoami', ['echo']), /metacharacters/);
});
