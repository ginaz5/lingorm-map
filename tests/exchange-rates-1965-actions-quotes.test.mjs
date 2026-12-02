import assert from 'node:assert/strict';
import test from 'node:test';
import { inspectActionsQuotes, createBoundedActionsStore, readActionsBranchCache } from '../scripts/exchange-rates-1965-actions-quotes.mjs';
import { ORANGE_BRANCHES } from '../src/data/exchange-rates-1965-branch.js';
import { quoteExpiryMs } from '../src/data/exchange-rate-timing.js';
import { branchCacheKey } from '../netlify/functions/_shared/exchange-rates-1965-branch-cache.mjs';
import { FakeBlobStore, enabledControl, uuid } from './helpers/exchange-rates-store.mjs';
import { EXCHANGE_KEYS } from '../netlify/functions/_shared/exchange-rates-1965-contract.mjs';

const START = Date.parse('2026-12-02T02:00:00.000Z');
const SLUGS = Object.keys(ORANGE_BRANCHES);
const CONTROL = enabledControl(uuid(1), START - 24 * 60 * 60_000);

function quote(slug, attemptedAtMs = START, expiresAtMs = quoteExpiryMs(attemptedAtMs)) {
  return { schemaVersion: 1, slug, controlVersion: CONTROL.controlVersion,
    attemptedAt: new Date(attemptedAtMs).toISOString(), completedAt: new Date(attemptedAtMs + 100).toISOString(),
    expiresAt: new Date(expiresAtMs).toISOString(), branch: { slug, ...ORANGE_BRANCHES[slug], status: 'ok',
      rates: Object.fromEntries(['USD_1965', 'TWD_1965'].map(denom => [denom, {
        denom, rateScaledE6: 1_000_000, displayDecimals: 2, unavailableReason: null,
      }])) } };
}

function seedAll(store, attemptedAtMs = START) {
  for (const slug of SLUGS) store.seed(branchCacheKey(slug), quote(slug, attemptedAtMs));
}

const CACHE_SLUG = SLUGS[0];
function cacheReaderHarness() {
  const store = new FakeBlobStore();
  store.seed(EXCHANGE_KEYS.control, CONTROL);
  store.seed(branchCacheKey(CACHE_SLUG), quote(CACHE_SLUG));
  let now = START + 1_000;
  const input = { store, slug: CACHE_SLUG, controlVersion: CONTROL.controlVersion, nowImpl: () => now };
  return { store, input, advance: ms => { now += ms; }, read: options => readActionsBranchCache({ ...input, ...options }) };
}

test('cache-only completion reads control, current-slot quote and control without any mutation or source evidence', async () => {
  const h = cacheReaderHarness();
  const saved = structuredClone([...h.store.entries]);
  let checks = 0;
  const result = await h.read({ beforeRead: async () => { checks++; return true; } });
  assert.deepEqual(result, { status: 'cache_hit', sourceSucceeded: false, sourceRequestCount: 0,
    reason: null, retryAt: null, diagnostics: [] });
  assert.equal(checks, 4, 'operation ownership is checked around each remote read');
  assert.deepEqual(h.store.calls.map(call => [call.operation, call.key]), [
    ['get', EXCHANGE_KEYS.control], ['get', branchCacheKey(CACHE_SLUG)], ['get', EXCHANGE_KEYS.control],
  ]);
  assert.deepEqual([...h.store.entries], saved);
  assert.doesNotMatch(JSON.stringify(result), /rateScaledE6|controlVersion|branchNo/);
});

test('cache-only completion never turns missing, invalid, expired or previous-slot quotes into source work', async () => {
  const changes = [
    h => h.store.entries.delete(branchCacheKey(CACHE_SLUG)),
    h => h.store.seed(branchCacheKey(CACHE_SLUG), { private: 'PRIVATE_BAD_BODY' }),
    h => h.store.seed(branchCacheKey(CACHE_SLUG), quote(CACHE_SLUG, START, START + 1_000)),
    h => h.store.seed(branchCacheKey(CACHE_SLUG), quote(CACHE_SLUG, START - 30 * 60_000)),
    h => h.store.seed(branchCacheKey(CACHE_SLUG), quote(SLUGS[1])),
    h => h.store.seed(branchCacheKey(CACHE_SLUG), { ...quote(CACHE_SLUG), controlVersion: uuid(2) }),
    h => h.store.seed(branchCacheKey(CACHE_SLUG), quote(CACHE_SLUG, Date.parse(CONTROL.enabledAt) - 1_000)),
    h => h.store.seed(branchCacheKey(CACHE_SLUG), { ...quote(CACHE_SLUG), completedAt: new Date(START + 2_000).toISOString() }),
  ];
  for (const change of changes) {
    const h = cacheReaderHarness(); change(h);
    const result = await h.read();
    assert.equal(result.status, 'not_attempted');
    assert.equal(result.reason, 'deadline');
    assert.equal(result.sourceRequestCount, 0);
    assert.ok(h.store.calls.every(call => call.operation === 'get'));
    assert.doesNotMatch(JSON.stringify(result), /PRIVATE/);
  }
});

test('cache-only completion stops for disabled, changed, missing or invalid control', async () => {
  for (const [change, reason] of [
    [h => h.store.seed(EXCHANGE_KEYS.control, { ...CONTROL, enabled: false,
      disabledAt: new Date(START).toISOString(), disabledReason: 'manual' }), 'disabled'],
    [h => h.store.seed(EXCHANGE_KEYS.control, { ...CONTROL, controlVersion: uuid(2) }), 'stale_control'],
    [h => h.store.entries.delete(EXCHANGE_KEYS.control), 'stale_control'],
    [h => h.store.seed(EXCHANGE_KEYS.control, { body: 'PRIVATE_CONTROL' }), 'storage_unavailable'],
  ]) {
    const h = cacheReaderHarness(); change(h);
    const result = await h.read();
    assert.equal(result.status, 'not_attempted');
    assert.equal(result.reason, reason);
    assert.equal(h.store.calls.length, 1);
  }
});

test('cache-only completion detects a control change while reading a valid quote', async () => {
  const h = cacheReaderHarness();
  const read = h.store.getWithMetadata.bind(h.store);
  h.store.getWithMetadata = async (key, options) => {
    const result = await read(key, options);
    if (key === branchCacheKey(CACHE_SLUG)) h.store.seed(EXCHANGE_KEYS.control, { ...CONTROL, controlVersion: uuid(3) });
    return result;
  };
  assert.equal((await h.read()).reason, 'stale_control');
  assert.ok(h.store.calls.every(call => call.operation === 'get'));
});

test('cache-only completion rechecks cancellation and ownership after each read', async () => {
  for (const readIndex of [1, 2, 3]) {
    for (const interrupted of ['cancelled', 'lease_lost']) {
      const h = cacheReaderHarness(), controller = new AbortController();
      const read = h.store.getWithMetadata.bind(h.store);
      let reads = 0, owned = true;
      h.store.getWithMetadata = async (key, options) => {
        const result = await read(key, options);
        if (++reads === readIndex) {
          owned = false;
          if (interrupted === 'cancelled') controller.abort();
        }
        return result;
      };
      const result = await h.read({ signal: controller.signal, beforeRead: async () => owned });
      assert.equal(result.reason, interrupted);
      assert.equal(result.sourceRequestCount, 0);
      assert.equal(reads, readIndex);
    }
  }
});

test('cache-only completion refuses a quote that crosses the half-hour boundary during reads', async () => {
  const h = cacheReaderHarness();
  h.advance(30 * 60_000 - 1_001);
  const read = h.store.getWithMetadata.bind(h.store);
  h.store.getWithMetadata = async (key, options) => {
    const result = await read(key, options);
    if (key === branchCacheKey(CACHE_SLUG)) h.advance(2);
    return result;
  };
  const result = await h.read();
  assert.equal(result.status, 'not_attempted');
  assert.equal(result.reason, 'deadline');
  assert.equal(result.sourceRequestCount, 0);
});

test('cache-only completion validates input and initial ownership before any store access', async () => {
  for (const extra of [{ slug: 'unreviewed' }, { controlVersion: '' }, { nowImpl: () => Number.NaN }]) {
    const h = cacheReaderHarness();
    assert.equal((await h.read(extra)).reason, 'invalid_request');
    assert.equal(h.store.calls.length, 0);
  }
  const h = cacheReaderHarness(), controller = new AbortController();
  controller.abort();
  assert.equal((await h.read({ signal: controller.signal })).reason, 'cancelled');
  assert.equal((await h.read({ beforeRead: async () => false })).reason, 'lease_lost');
  assert.equal(h.store.calls.length, 0);
});

test('cache-only completion does not leak storage or ownership errors', async () => {
  const h = cacheReaderHarness();
  h.store.getWithMetadata = async () => { throw new Error('PRIVATE_AUTH_BODY'); };
  const result = await h.read();
  assert.equal(result.reason, 'storage_unavailable');
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE/);
  const other = cacheReaderHarness();
  const failed = await other.read({ beforeRead: async () => { throw new Error('PRIVATE_OWNER'); } });
  assert.equal(failed.reason, 'storage_unavailable');
  assert.equal(other.store.calls.length, 0);
});

test('inspection reads all 38 reviewed quotes, preserves canonical ties and reports only coverage', async () => {
  const store = new FakeBlobStore();
  seedAll(store);
  const before = structuredClone([...store.entries]);
  const result = await inspectActionsQuotes({ store, control: CONTROL, nowImpl: () => START + 1_000 });
  assert.deepEqual(result.branchOrder, SLUGS);
  assert.deepEqual(result.coverage, { checkedAt: new Date(START + 1_000).toISOString(), total: 38,
    valid: 38, expiringSoon: 0, earliestExpiresAt: new Date(quoteExpiryMs(START)).toISOString() });
  assert.deepEqual([...store.entries], before);
  assert.equal(store.calls.length, 38);
  assert.ok(store.calls.every(call => call.operation === 'get' && call.options.consistency === 'strong'));
  assert.doesNotMatch(JSON.stringify(result), /rateScaledE6|controlVersion|branchNo/);
});

test('missing and invalid quotes precede expired, then valid quotes by expiry and attempt time', async () => {
  const store = new FakeBlobStore();
  seedAll(store);
  store.entries.delete(branchCacheKey(SLUGS[8]));
  store.seed(branchCacheKey(SLUGS[9]), { body: 'PRIVATE_INVALID' });
  store.seed(branchCacheKey(SLUGS[7]), quote(SLUGS[7], START - 60 * 60_000));
  store.seed(branchCacheKey(SLUGS[6]), quote(SLUGS[6], START - 59 * 60_000));
  store.seed(branchCacheKey(SLUGS[5]), quote(SLUGS[5], START - 30 * 60_000));
  store.seed(branchCacheKey(SLUGS[4]), quote(SLUGS[4], START - 20 * 60_000));
  const result = await inspectActionsQuotes({ store, control: CONTROL, nowImpl: () => START + 6 * 60_000 });
  assert.deepEqual(result.branchOrder.slice(0, 6), [SLUGS[8], SLUGS[9], SLUGS[7], SLUGS[6], SLUGS[5], SLUGS[4]]);
  assert.equal(result.coverage.valid, 34);
  assert.equal(result.coverage.earliestExpiresAt, new Date(START + 35 * 60_000).toISOString());
});

test('wrong slug, stale control, pre-enable quotes and future completion are not usable coverage', async () => {
  const store = new FakeBlobStore();
  seedAll(store);
  store.seed(branchCacheKey(SLUGS[0]), quote(SLUGS[1]));
  store.seed(branchCacheKey(SLUGS[1]), { ...quote(SLUGS[1]), controlVersion: uuid(2) });
  store.seed(branchCacheKey(SLUGS[2]), quote(SLUGS[2], Date.parse(CONTROL.enabledAt) - 1000));
  store.seed(branchCacheKey(SLUGS[3]), { ...quote(SLUGS[3]), completedAt: new Date(START + 60_000).toISOString() });
  const result = await inspectActionsQuotes({ store, control: CONTROL, nowImpl: () => START + 1_000 });
  assert.deepEqual(result.branchOrder.slice(0, 4), SLUGS.slice(0, 4));
  assert.equal(result.coverage.valid, 34);
});

test('previous untouched branches precede failed branches on equal cache urgency', async () => {
  const store = new FakeBlobStore();
  const result = await inspectActionsQuotes({ store, control: CONTROL, nowImpl: () => START,
    previousResults: [{ slug: SLUGS[0], status: 'source_failed' }, { slug: SLUGS[20], status: 'not_attempted' },
      { slug: SLUGS[21], status: 'not_attempted' }, { slug: 'unreviewed', status: 'not_attempted' }] });
  assert.deepEqual(result.branchOrder.slice(0, 3), [SLUGS[20], SLUGS[21], SLUGS[1]]);
  assert.equal(result.branchOrder.at(-1), SLUGS[0]);
  assert.equal(result.coverage.valid, 0);
  assert.equal(result.coverage.earliestExpiresAt, null);
});

test('untouched tail branches precede a persistently failed branch even when their old quotes have different timestamps', async () => {
  for (const elapsed of [1_000, 6 * 60_000]) {
    const store = new FakeBlobStore();
    seedAll(store);
    const failed = SLUGS[15], tail = SLUGS[16];
    store.seed(branchCacheKey(failed), quote(failed, START - 29 * 60_000));
    store.seed(branchCacheKey(tail), quote(tail, START - 28 * 60_000));
    const result = await inspectActionsQuotes({ store, control: CONTROL, nowImpl: () => START + elapsed,
      previousResults: [{ slug: failed, status: 'source_failed' }, { slug: tail, status: 'not_attempted' }] });
    assert.ok(result.branchOrder.indexOf(tail) < result.branchOrder.indexOf(failed));
  }
});

test('a persistently failed missing quote cannot starve untouched expired quotes, while valid quotes stay last', async () => {
  const store = new FakeBlobStore();
  seedAll(store, START - 2 * 60 * 60_000);
  const failed = SLUGS[0], untouched = SLUGS[1], fresh = SLUGS.at(-1);
  store.entries.delete(branchCacheKey(failed));
  store.seed(branchCacheKey(fresh), quote(fresh));
  const result = await inspectActionsQuotes({ store, control: CONTROL, nowImpl: () => START + 1_000,
    previousResults: SLUGS.map(slug => ({ slug, status: slug === failed ? 'source_failed' : 'not_attempted' })) });
  assert.equal(result.branchOrder[0], untouched);
  assert.ok(result.branchOrder.indexOf(untouched) < result.branchOrder.indexOf(failed));
  assert.equal(result.branchOrder.at(-2), failed);
  assert.equal(result.branchOrder.at(-1), fresh);
  assert.equal(result.coverage.valid, 1);
  assert.equal(result.coverage.expiringSoon, 0);
});

test('coverage counts expiry at now as expired and includes the five-minute boundary', async () => {
  const store = new FakeBlobStore();
  store.seed(branchCacheKey(SLUGS[0]), quote(SLUGS[0], START - 10 * 60_000, START));
  store.seed(branchCacheKey(SLUGS[1]), quote(SLUGS[1], START - 10 * 60_000, START + 5 * 60_000));
  store.seed(branchCacheKey(SLUGS[2]), quote(SLUGS[2], START - 10 * 60_000, START + 5 * 60_000 + 1));
  const result = await inspectActionsQuotes({ store, control: CONTROL, nowImpl: () => START });
  assert.equal(result.coverage.valid, 2);
  assert.equal(result.coverage.expiringSoon, 1);
  assert.equal(result.coverage.earliestExpiresAt, new Date(START + 5 * 60_000).toISOString());
});

test('disabled control has no publicly usable coverage and invalid inputs fail before reads', async () => {
  const store = new FakeBlobStore();
  seedAll(store);
  const disabled = { ...CONTROL, enabled: false, disabledAt: new Date(START).toISOString(), disabledReason: 'manual' };
  const result = await inspectActionsQuotes({ store, control: disabled, nowImpl: () => START + 1_000 });
  assert.equal(result.coverage.valid, 0);
  store.calls.length = 0;
  await assert.rejects(inspectActionsQuotes({ store, control: {}, nowImpl: () => START }), /invalid_control/);
  await assert.rejects(inspectActionsQuotes({ store, control: CONTROL, nowImpl: () => Number.NaN }), /invalid_actions_clock/);
  assert.equal(store.calls.length, 0);
});

test('an unreadable branch fails inspection without a partial or invented coverage result', async () => {
  const store = new FakeBlobStore();
  store.getWithMetadata = async () => { throw new Error('PRIVATE_BODY_OR_TOKEN'); };
  await assert.rejects(inspectActionsQuotes({ store, control: CONTROL, nowImpl: () => START }), error => {
    assert.equal(error.message, 'actions_quote_inspection_failed');
    return true;
  });
});

test('bounded store forwards SDK arguments and safe responses without changing CAS semantics', async () => {
  const raw = new FakeBlobStore();
  const store = createBoundedActionsStore(raw);
  const written = await store.setJSON('key', { value: 1 }, { onlyIfNew: true });
  assert.equal(written.modified, true);
  assert.deepEqual((await store.getWithMetadata('key', { type: 'json' })).data, { value: 1 });
  assert.equal((await store.setJSON('key', { value: 2 }, { onlyIfNew: true })).modified, false);
  assert.equal(store.timedOut, false);
});

test('ordinary SDK failures expose fixed errors rather than credential-bearing messages', async () => {
  const raw = { getWithMetadata() { throw new Error('PRIVATE_TOKEN'); }, setJSON: async () => { throw new Error('PRIVATE_BODY'); } };
  const store = createBoundedActionsStore(raw);
  await assert.rejects(store.getWithMetadata('key'), { message: 'actions_store_unavailable' });
  await assert.rejects(store.setJSON('key', {}), { message: 'actions_store_unavailable' });
  assert.equal(store.timedOut, false);
});

test('a timed-out read permanently invalidates every in-flight and future wrapper operation', async () => {
  let release, calls = 0;
  const pending = new Promise(resolve => { release = resolve; });
  const raw = { getWithMetadata: () => { calls++; return pending; }, setJSON: () => { calls++; return pending; } };
  const store = createBoundedActionsStore(raw, { timeoutMs: 10 });
  const first = store.getWithMetadata('key'), second = store.setJSON('other', {});
  const settled = await Promise.allSettled([first, second]);
  assert.ok(settled.every(result => result.status === 'rejected' && result.reason.message === 'actions_store_timeout'));
  assert.equal(store.timedOut, true);
  release({ data: 'PRIVATE_LATE_BODY' });
  await assert.rejects(store.getWithMetadata('later'), { message: 'actions_store_timeout' });
  await assert.rejects(store.setJSON('later', {}), { message: 'actions_store_timeout' });
  assert.equal(calls, 2);
});

test('a late SDK write may commit but can never authorize a subsequent wrapper write', async () => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const raw = new FakeBlobStore();
  raw.beforeSet = () => gate;
  const store = createBoundedActionsStore(raw, { timeoutMs: 10 });
  await assert.rejects(store.setJSON('guard', { reserved: true }, { onlyIfNew: true }), { message: 'actions_store_timeout' });
  release();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(raw.entries.get('guard').data.reserved, true);
  await assert.rejects(store.setJSON('follow-up', {}), { message: 'actions_store_timeout' });
  assert.equal(raw.entries.has('follow-up'), false);
  assert.equal(raw.calls.length, 1);
});
