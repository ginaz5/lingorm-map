import assert from 'node:assert/strict';
import test from 'node:test';
import { hasRetryableSourceFailure } from '../netlify/functions/_shared/exchange-rates-1965-retry.mjs';

const nearExpiry = remaining => ({ stage: 'token', status: 200, reason: 'near_expiry_token', tokenRemainingSeconds: remaining });
const tokenTimeout = () => ({ stage: 'token', status: null, reason: 'timeout', timeoutPhase: 'headers' });

test('only a fully observed short-lived token and a resolved token timeout permit renewal retry', () => {
  for (const remaining of [0, 14, 30]) {
    assert.equal(hasRetryableSourceFailure([nearExpiry(remaining)], 1), true);
    assert.equal(hasRetryableSourceFailure([tokenTimeout(), nearExpiry(remaining)], 2), true);
  }
  assert.equal(hasRetryableSourceFailure([{ stage: 'rate', status: null, reason: 'timeout', timeoutPhase: 'headers' }], 1), true);
});

test('unknown, expired, unsafe or incompletely counted token evidence cannot authorize another quote', () => {
  const cases = [
    { diagnostics: [nearExpiry(-1)], count: 1 },
    { diagnostics: [nearExpiry(31)], count: 1 },
    { diagnostics: [nearExpiry(14.5)], count: 1 },
    { diagnostics: [nearExpiry(null)], count: 1 },
    { diagnostics: [{ ...nearExpiry(14), reason: 'expired_token' }], count: 1 },
    { diagnostics: [{ ...nearExpiry(14), reason: 'invalid_token_json' }], count: 1 },
    { diagnostics: [{ ...nearExpiry(14), status: 500 }], count: 1 },
    { diagnostics: [{ ...nearExpiry(14), cfMitigated: 'challenge' }], count: 1 },
    { diagnostics: [{ ...nearExpiry(14), challenge: true }], count: 1 },
    { diagnostics: [{ ...nearExpiry(14), timeoutPhase: 'body' }], count: 1 },
    { diagnostics: [nearExpiry(14)], count: 2 },
    { diagnostics: [nearExpiry(14)], count: 0 },
    { diagnostics: [{ stage: 'rate', status: 200 }, nearExpiry(14)], count: 2 },
    { diagnostics: [{ stage: 'token', status: 200 }, nearExpiry(14)], count: 2 },
    { diagnostics: [{ ...tokenTimeout(), timeoutPhase: 'body' }, nearExpiry(14)], count: 2 },
    { diagnostics: [{ ...tokenTimeout(), timeoutPhase: undefined }, nearExpiry(14)], count: 2 },
    { diagnostics: [{ stage: 'token', status: 403 }, nearExpiry(14)], count: 2 },
    { diagnostics: [{ stage: 'token', status: 429 }, nearExpiry(14)], count: 2 },
    { diagnostics: [tokenTimeout(), tokenTimeout(), nearExpiry(14)], count: 3 },
    { diagnostics: [null, nearExpiry(14)], count: 2 },
    { diagnostics: [], count: 1 },
  ];
  for (const { diagnostics, count } of cases) assert.equal(hasRetryableSourceFailure(diagnostics, count), false, JSON.stringify({ diagnostics, count }));
});
