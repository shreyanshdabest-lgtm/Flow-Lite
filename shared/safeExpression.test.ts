import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateCondition, evaluateExpression, interpolateTemplate } from './safeExpression';

test('evaluates arithmetic and precedence safely', () => {
  assert.equal(evaluateExpression('2 + 3 * 4', {}), 14);
  assert.equal(evaluateExpression('(2 + 3) * 4', {}), 20);
  assert.equal(evaluateExpression('10 % 3', {}), 1);
  assert.throws(() => evaluateExpression('10 / 0', {}), /Division by zero/);
});

test('evaluates property access, helpers, and templates', () => {
  const ctx = { input: { message: '  hello flowlite  ', count: 5, items: ['a', 'b', 'c'] } };
  assert.equal(evaluateExpression('upper(trim(input.message))', ctx), 'HELLO FLOWLITE');
  assert.equal(evaluateExpression('len(input.items)', ctx), 3);
  assert.equal(evaluateExpression('input.count > 2 ? "high" : "low"', ctx), 'high');
  assert.equal(interpolateTemplate('Msg: {{upper(trim(input.message))}} (#{{input.count}})', ctx), 'Msg: HELLO FLOWLITE (#5)');
});

test('blocks prototype pollution and unknown functions', () => {
  assert.throws(() => evaluateExpression('input.__proto__', { input: {} }), /disallowed/);
  assert.throws(() => evaluateExpression('constructor.prototype', {}), /disallowed/);
  assert.throws(() => evaluateExpression('eval("1+1")', {}), /Unknown or disallowed function/);
});

test('evaluates structured conditions', () => {
  assert.equal(evaluateCondition(200, 'equals', '200'), true);
  assert.equal(evaluateCondition(5, 'greater_than', 2), true);
  assert.equal(evaluateCondition('flowlite', 'contains', 'lite'), true);
  assert.equal(evaluateCondition('', 'is_empty', ''), true);
  assert.equal(evaluateCondition(['x'], 'is_not_empty', ''), true);
});
