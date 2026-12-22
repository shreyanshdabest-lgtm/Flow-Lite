import test from 'node:test';
import assert from 'node:assert/strict';
import { computeNextRunAt, validateCronExpression } from './cron';

test('validates cron expressions accurately', () => {
  assert.equal(validateCronExpression('0 9 * * *').valid, true);
  assert.equal(validateCronExpression('*/15 * * * 1-5').valid, true);
  assert.equal(validateCronExpression('invalid cron').valid, false);
  assert.equal(validateCronExpression('99 9 * * *').valid, false);
});

test('computes next run times for intervals and once schedules', () => {
  const from = new Date('2026-12-21T10:00:30.000Z');
  const nextMin = computeNextRunAt('every_minute', { fromDate: from, timezone: 'UTC' });
  assert.equal(nextMin, '2026-12-21T10:01:00.000Z');

  const nextHour = computeNextRunAt('hourly', { fromDate: from, timezone: 'UTC' });
  assert.equal(nextHour, '2026-12-21T11:00:00.000Z');

  const futureOnce = '2026-12-25T08:00:00.000Z';
  assert.equal(computeNextRunAt('once', { runAt: futureOnce, fromDate: from }), futureOnce);
  assert.equal(computeNextRunAt('once', { runAt: '2020-01-01T00:00:00.000Z', fromDate: from }), null);
});
