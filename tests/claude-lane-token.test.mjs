import test from 'node:test';
import assert from 'node:assert/strict';
import { assess } from '../scripts/claude-lane/refresh-token.mjs';

test('same token with long life is a successful refresh', () => {
  assert.deepEqual(assess('abc', { access_token: 'abc', expires_in: 5184000 }), { outcome: 'refreshed', days: 60 });
});
test('changed token string with long life is a successful refresh, never revealed', () => {
  const r = assess('abc', { access_token: 'xyz', expires_in: 5184000 });
  assert.equal(r.outcome, 'refreshed');
  assert.equal(r.days, 60);
  assert.equal(r.token_string_changed, true);
  assert.equal(JSON.stringify(r).includes('xyz'), false);
});
test('changed token string with short life still fails loudly', () => {
  const r = assess('abc', { access_token: 'xyz', expires_in: 86400 * 5 });
  assert.equal(r.outcome, 'expiring_soon');
  assert.equal(JSON.stringify(r).includes('xyz'), false);
});
test('missing or bad expires_in fails loudly', () => {
  assert.equal(assess('abc', { access_token: 'xyz' }).outcome, 'expiring_soon');
  assert.equal(assess('abc', { access_token: 'abc', expires_in: 'x' }).outcome, 'expiring_soon');
});
test('short remaining life and API errors fail loudly', () => {
  assert.equal(assess('abc', { access_token: 'abc', expires_in: 86400 * 5 }).outcome, 'expiring_soon');
  assert.equal(assess('abc', { error: { message: 'Session has expired' } }).outcome, 'refresh_failed');
  assert.equal(assess('abc', null).outcome, 'refresh_failed');
});
