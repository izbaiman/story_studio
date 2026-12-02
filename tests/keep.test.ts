import test from 'node:test';
import assert from 'node:assert/strict';
import { Box, expired, KEEP_MS, projectKey, timeLeft } from '../lib/keep.ts';

test('kept for two days', () => {
  assert.equal(KEEP_MS, 2 * 24 * 3600e3);
  assert.equal(expired(0, KEEP_MS), false);
  assert.equal(expired(0, KEEP_MS + 1), true);
});
test('time left reads naturally', () => {
  assert.equal(timeLeft(0, 0), '2 days');
  assert.equal(timeLeft(0, 24 * 3600e3), '24 hours');
  assert.equal(timeLeft(0, KEEP_MS), 'about an hour');
});
test('one story never shares a key prefix with another', () => {
  assert.notEqual(projectKey('web', 'a|b'), projectKey('web', 'a') + '|b');
  assert.ok(!projectKey('web', 'https://x.com/a|b').includes('|'));
});
test('a box works in memory when the browser has no storage', () => {
  const b = new Box('own:1');
  b.set('x', [1]);
  assert.deepEqual(b.get('x'), [1]);
  b.drop('x');
  assert.equal(b.get('x'), undefined);
});
