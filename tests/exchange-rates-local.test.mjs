import assert from 'node:assert/strict';
import test from 'node:test';
import { getDeployStore } from '@netlify/blobs';
import { cacheStatus, fixtureCache, localStoreOptions, parseArgs, productionCache, seedCache } from '../scripts/exchange-rates-local.mjs';
import { isValidSnapshot, EXCHANGE_KEYS as GREEN_KEYS } from '../netlify/functions/_shared/exchange-rates-contract.mjs';
import { EXCHANGE_KEYS as ORANGE_KEYS } from '../netlify/functions/_shared/exchange-rates-1965-contract.mjs';
import { isValidBranchQuote } from '../src/data/exchange-rates-1965-branch.js';
import { parseExchangeRatesPayload } from '../src/features/exchange-rates.js';
import { parseBranchCachePayload } from '../src/data/exchange-rates-1965-branch.js';
import { serveExchangeRates } from '../netlify/functions/exchange-rates.mjs';
import { serveBranchCache } from '../netlify/functions/exchange-rates-1965-cache.mjs';
import GREEN from '../data/superrich-branches.json' with { type: 'json' };

const NOW = Date.parse('2026-12-12T07:12:00.000Z');
function store() {
  const entries = new Map();
  return { entries, async setJSON(key, value) { entries.set(key, structuredClone(value)); },
    async getWithMetadata(key) { return entries.has(key) ? { data: structuredClone(entries.get(key)), metadata: {} } : null; } };
}
const stores = () => ({ greenStore: store(), orangeStore: store() });

test('local CLI requires an explicit fixture or production source and rejects arbitrary targets', () => {
  assert.deepEqual(parseArgs(['seed', '--source', 'fixture']), { command: 'seed', source: 'fixture', state: 'available' });
  assert.deepEqual(parseArgs(['status']), { command: 'status' });
  for (const args of [[], ['seed'], ['seed', '--source', 'url'], ['seed', '--source', 'fixture', '--target', 'production'],
    ['seed', '--source', 'production', '--state', 'expired'], ['seed', '--source', 'fixture', '--source', 'production']]) {
    assert.throws(() => parseArgs(args), /Usage/);
  }
});

test('all 64 seeded quotes pass the real server and browser contracts; expiry withdraws them', async () => {
  const input = stores(), data = fixtureCache({ nowMs: NOW });
  assert.ok(isValidSnapshot(data.snapshot));
  assert.equal(data.snapshot.branches.length, 26);
  assert.equal(data.quotes.length, 38);
  assert.ok(data.quotes.every(isValidBranchQuote));
  await seedCache({ ...input, data });
  const result = await cacheStatus({ ...input, nowMs: NOW });
  assert.equal(result.green.validBranches, 26);
  assert.equal(result.orange.validBranches, 38);
  const greenBody = await (await serveExchangeRates({ store: input.greenStore, nowMs: NOW })).json();
  const orangeBody = await (await serveBranchCache({ store: input.orangeStore, nowImpl: () => NOW })).json();
  assert.ok(parseExchangeRatesPayload(greenBody));
  assert.equal(parseBranchCachePayload(orangeBody).quotes.length, 38);
  const expired = await cacheStatus({ ...input, nowMs: Date.parse(data.snapshot.expiresAt) });
  assert.equal(expired.green.validBranches, 0);
  assert.equal(expired.orange.validBranches, 0);
});

for (const state of ['expired', 'disabled', 'missing']) {
  test(`local ${state} scenario hides previous valid quotes through the real readers`, async () => {
    const input = stores();
    await seedCache({ ...input, data: fixtureCache({ nowMs: NOW }) });
    await seedCache({ ...input, data: fixtureCache({ nowMs: NOW, state }) });
    const result = await cacheStatus({ ...input, nowMs: NOW });
    assert.equal(result.green.validBranches, 0);
    assert.equal(result.orange.validBranches, 0);
    assert.equal(result.green.enabled, state !== 'disabled');
    assert.equal(result.orange.enabled, state !== 'disabled');
    assert.equal(input.greenStore.entries.has('exchange-rates/breaker'), false);
    assert.equal(input.orangeStore.entries.has('exchange-rates-1965/breaker'), false);
  });
}

test('production import only GETs fixed public cache APIs and preserves quote times and rates', async () => {
  const input = stores(), data = fixtureCache({ nowMs: NOW - 1000 });
  await seedCache({ ...input, data });
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
    return url.endsWith('/api/exchange-rates')
      ? serveExchangeRates({ store: input.greenStore, nowMs: NOW })
      : serveBranchCache({ store: input.orangeStore, nowImpl: () => NOW });
  };
  const imported = await productionCache({ fetchImpl, nowMs: NOW });
  assert.deepEqual(imported.snapshot, data.snapshot);
  assert.deepEqual(imported.quotes, data.quotes);
  assert.equal(calls.length, 2);
  for (const { url, options } of calls) {
    assert.ok(['https://lingorm-map.netlify.app/api/exchange-rates', 'https://lingorm-map.netlify.app/api/exchange-rates-1965-cache'].includes(url));
    assert.equal(options.redirect, 'error');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.headers.Authorization, undefined);
    assert.equal(options.method, undefined);
  }
  assert.equal(imported.greenControl.enabledAt, data.snapshot.attemptedAt);
  assert.equal(imported.orangeControl.controlVersion, data.orangeControl.controlVersion);
});

test('production import refuses partial coverage and quotes expiring during import', async () => {
  const input = stores(), data = fixtureCache({ nowMs: NOW });
  await seedCache({ ...input, data });
  const read = async url => url.endsWith('/api/exchange-rates')
    ? serveExchangeRates({ store: input.greenStore, nowMs: NOW })
    : serveBranchCache({ store: input.orangeStore, nowImpl: () => NOW });
  await assert.rejects(productionCache({ fetchImpl: read, nowMs: Date.parse(data.snapshot.expiresAt) }), /26 green/);
  const partial = async url => {
    const response = await read(url);
    if (!url.endsWith('/api/exchange-rates-1965-cache')) return response;
    const body = await response.json();
    body.quotes.pop();
    return Response.json(body);
  };
  await assert.rejects(productionCache({ fetchImpl: partial, nowMs: NOW }), /26 green/);
  assert.deepEqual(input.greenStore.entries.get(GREEN_KEYS.control), data.greenControl);
  assert.deepEqual(input.orangeStore.entries.get(ORANGE_KEYS.control), data.orangeControl);
});

test('SDK rejects ambient runtime context and uses only loopback deploy 0', async () => {
  const old = process.env.NETLIFY_BLOBS_CONTEXT;
  process.env.NETLIFY_BLOBS_CONTEXT = Buffer.from(JSON.stringify({ deployID: '1234', siteID: 'remote',
    edgeURL: 'https://remote.invalid', token: 'remote-token', primaryRegion: 'remote' })).toString('base64');
  try {
    assert.throws(() => localStoreOptions({ siteID: 'unlinked', endpoint: 'http://localhost:9876', token: 'local-token', name: 'exchange-rates' }), /inherited Blobs context/);
    delete process.env.NETLIFY_BLOBS_CONTEXT;
    const requests = [];
    const options = localStoreOptions({ siteID: 'unlinked', endpoint: 'http://localhost:9876', token: 'local-token', name: 'exchange-rates' });
    const local = getDeployStore({ ...options, fetch: async (url, init) => {
      requests.push({ url: String(url), token: new Headers(init.headers).get('authorization') });
      return new Response(null, { status: 200 });
    } });
    await local.setJSON('exchange-rates/control', { test: true });
    assert.ok(requests.length > 0);
    for (const request of requests) {
      assert.equal(new URL(request.url).origin, 'http://localhost:9876');
      assert.match(decodeURIComponent(request.url), /deploy:0:exchange-rates/);
      assert.equal(request.token, 'Bearer local-token');
    }
    for (const endpoint of ['https://api.netlify.com', 'http://localhost.evil:9876', 'http://user:pass@localhost:9876']) {
      assert.throws(() => localStoreOptions({ ...options, endpoint }), /loopback/);
    }
  } finally {
    if (old === undefined) delete process.env.NETLIFY_BLOBS_CONTEXT;
    else process.env.NETLIFY_BLOBS_CONTEXT = old;
  }
});

test('branch counts follow the reviewed mappings instead of fixed numbers', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('../scripts/exchange-rates-local.mjs', import.meta.url), 'utf8');
  // A literal count would make seeding fail with a false "expired" error once a mapping changes.
  assert.doesNotMatch(source, /validBranches !== \d/);
  assert.doesNotMatch(source, /all \d+ green \+ \d+ orange/);
  assert.equal(fixtureCache({ nowMs: NOW }).snapshot.branches.length, Object.keys(GREEN.branches).length);
});
