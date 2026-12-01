import assert from 'node:assert/strict';
import test from 'node:test';
import exchangeRates1965Dispatch, { config } from '../netlify/functions/exchange-rates-1965-dispatch.mjs';
import { dispatchExchangeRates1965, DISPATCH_SITE_ID, DISPATCH_URL, DISPATCH_TIMEOUT_MS } from '../netlify/functions/_shared/exchange-rates-1965-dispatch.mjs';

const TOKEN = 'github_pat_fake_dispatch_test_only';
const ENV = { EXCHANGE_RATES_1965_DISPATCH_ENABLED: 'true', EXCHANGE_RATES_1965_GITHUB_TOKEN: TOKEN };
const CONTEXT = { site: { id: DISPATCH_SITE_ID }, deploy: { context: 'production' } };
const NOW = Date.parse('2026-11-30T01:07:00.000Z');
const input = (overrides = {}) => ({ env: ENV, context: CONTEXT, nowImpl: () => NOW, ...overrides });
const noFetch = async () => { assert.fail('closed dispatch guard must make zero HTTP requests'); };

test('production schedule dispatches exactly one fixed main workflow without exposing credentials', async () => {
  assert.equal(config.schedule, '7,37 1-15 * * *');
  let requests = 0;
  const result = await dispatchExchangeRates1965(input({
    env: { ...ENV, GITHUB_REPOSITORY: 'untrusted/repository', GITHUB_REF: 'other-branch', GITHUB_API_URL: 'https://untrusted.invalid' },
    fetchImpl: async (url, options) => {
      requests++;
      assert.equal(url, DISPATCH_URL);
      assert.equal(options.method, 'POST');
      assert.equal(options.redirect, 'error');
      assert.equal(options.credentials, 'omit');
      assert.equal(options.cache, 'no-store');
      const headers = new Headers(options.headers);
      assert.equal(headers.get('Authorization'), `Bearer ${TOKEN}`);
      assert.equal(headers.get('Accept'), 'application/vnd.github+json');
      assert.equal(headers.get('X-GitHub-Api-Version'), '2022-11-28');
      assert.deepEqual(JSON.parse(options.body), { ref: 'main', inputs: {
        action: 'publish-all-python', target: 'production', scheduled: 'true',
      } });
      return new Response(null, { status: 204 });
    },
  }));
  assert.equal(requests, 1);
  assert.deepEqual(result, { outcome: 'dispatched', reason: null, httpStatus: 204 });
  assert.doesNotMatch(JSON.stringify(result), /github_pat|Bearer/);
});

test('dispatch requires the exact enable flag and a trusted production runtime', async () => {
  for (const enabled of [undefined, '', 'false', 'TRUE', 'true ', '1']) {
    const result = await dispatchExchangeRates1965(input({ env: { ...ENV, EXCHANGE_RATES_1965_DISPATCH_ENABLED: enabled }, fetchImpl: noFetch }));
    assert.deepEqual(result, { outcome: 'skipped', reason: 'disabled' });
  }
  for (const context of [undefined, {}, { site: { id: 'other-site' }, deploy: { context: 'production' } },
    { site: CONTEXT.site, deploy: { context: 'deploy-preview' } }, { site: CONTEXT.site, deploy: { context: 'branch-deploy' } },
    { site: CONTEXT.site }, { deploy: CONTEXT.deploy }]) {
    const result = await dispatchExchangeRates1965(input({ context, fetchImpl: noFetch }));
    assert.deepEqual(result, { outcome: 'skipped', reason: 'invalid_runtime' });
  }
  const local = await dispatchExchangeRates1965(input({ env: { ...ENV, NETLIFY_DEV: 'false' }, fetchImpl: noFetch }));
  assert.deepEqual(local, { outcome: 'skipped', reason: 'invalid_runtime' });
});

test('actual invocation time enforces the UTC 01:00 inclusive to 16:00 exclusive window', async () => {
  for (const [iso, allowed] of [
    ['2026-11-30T00:59:59.999Z', false], ['2026-11-30T01:00:00.000Z', true],
    ['2026-11-30T15:59:59.999Z', true], ['2026-11-30T16:00:00.000Z', false],
    ['2026-11-30T23:37:00.000Z', false],
  ]) {
    let requests = 0;
    const result = await dispatchExchangeRates1965(input({ nowImpl: () => Date.parse(iso), fetchImpl: async () => {
      requests++;
      return new Response(null, { status: 204 });
    } }));
    assert.equal(requests, allowed ? 1 : 0, iso);
    assert.equal(result.reason, allowed ? null : 'outside_schedule', iso);
  }
  for (const invalid of [NaN, Infinity, 1e300]) {
    assert.deepEqual(await dispatchExchangeRates1965(input({ nowImpl: () => invalid, fetchImpl: noFetch })),
      { outcome: 'skipped', reason: 'invalid_clock' });
  }
});

test('missing, whitespace and oversized credentials fail closed without HTTP requests', async () => {
  for (const token of [undefined, '', ' ', ` ${TOKEN}`, `${TOKEN}\n`, `${TOKEN}\t`, 'x'.repeat(4_097)]) {
    const result = await dispatchExchangeRates1965(input({ env: { ...ENV, EXCHANGE_RATES_1965_GITHUB_TOKEN: token }, fetchImpl: noFetch }));
    assert.deepEqual(result, { outcome: 'failed', reason: 'invalid_credentials' });
  }
});

test('GitHub authorization, throttling, redirect and HTTP failures never retry or read response bodies', async () => {
  for (const [status, reason] of [[401, 'authorization_failed'], [403, 'authorization_failed'], [429, 'rate_limited'],
    [302, 'http_error'], [404, 'http_error'], [422, 'http_error'], [500, 'http_error'], [200, 'http_error']]) {
    let requests = 0;
    const result = await dispatchExchangeRates1965(input({ fetchImpl: async (url, options) => {
      requests++;
      assert.equal(options.redirect, 'error');
      return { status, json: () => assert.fail('must not parse upstream data'), text: () => assert.fail('must not read upstream body') };
    } }));
    assert.equal(requests, 1);
    assert.deepEqual(result, { outcome: 'failed', reason, httpStatus: status });
    assert.doesNotMatch(JSON.stringify(result), /github_pat|Bearer/);
  }
});

test('an ambiguous network failure never retries or exposes the upstream error', async () => {
  let requests = 0;
  const result = await dispatchExchangeRates1965(input({ fetchImpl: async () => {
    requests++;
    throw new Error(`private upstream error ${TOKEN}`);
  } }));
  assert.equal(requests, 1);
  assert.deepEqual(result, { outcome: 'failed', reason: 'dispatch_unknown' });
});

test('the dispatch POST aborts after eight seconds with no retry', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let requests = 0;
  let signal;
  const pending = dispatchExchangeRates1965(input({ fetchImpl: async (url, options) => {
    requests++;
    signal = options.signal;
    return new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(new Error(`private ${TOKEN}`)), { once: true }));
  } }));
  t.mock.timers.tick(DISPATCH_TIMEOUT_MS - 1);
  assert.equal(signal.aborted, false);
  t.mock.timers.tick(1);
  assert.equal(signal.aborted, true);
  assert.deepEqual(await pending, { outcome: 'failed', reason: 'dispatch_timeout' });
  assert.equal(requests, 1);
});

function handlerHarness(t) {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const envNames = [...Object.keys(ENV), 'NETLIFY_DEV'];
  const previous = Object.fromEntries(envNames.map(name => [name, process.env[name]]));
  Object.assign(process.env, ENV);
  delete process.env.NETLIFY_DEV;
  t.after(() => {
    for (const name of envNames) {
      if (previous[name] === undefined) delete process.env[name];
      else process.env[name] = previous[name];
    }
  });
  return {
    log: t.mock.method(console, 'log', () => {}),
    error: t.mock.method(console, 'error', () => {}),
  };
}

test('scheduled handler logs ambiguous failures as errors without throwing or using request input', async t => {
  const { log, error } = handlerHarness(t);
  const fetch = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, DISPATCH_URL);
    assert.equal(JSON.parse(options.body).inputs.target, 'production');
    throw new Error(`untrusted response body with secret ${TOKEN}`);
  });
  const request = new Request('https://lingorm-map.netlify.app/.netlify/functions/exchange-rates-1965-dispatch?target=untrusted', {
    method: 'POST', body: JSON.stringify({ ref: 'other', inputs: { target: 'preview-reviewed' } }),
  });
  assert.equal(await exchangeRates1965Dispatch(request, CONTEXT), undefined);
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(log.mock.callCount(), 0);
  assert.equal(error.mock.callCount(), 1);
  assert.deepEqual(JSON.parse(error.mock.calls[0].arguments[0]), {
    event: 'exchange_rates_1965_dispatch', outcome: 'failed', reason: 'dispatch_unknown',
  });
});

test('scheduled handler throws a fixed safe code for missing credentials and definite GitHub rejections', async t => {
  const { log, error } = handlerHarness(t);
  const request = new Request('https://lingorm-map.netlify.app/');
  const fetch = t.mock.method(globalThis, 'fetch', noFetch);
  delete process.env.EXCHANGE_RATES_1965_GITHUB_TOKEN;
  await assert.rejects(exchangeRates1965Dispatch(request, CONTEXT), { message: 'exchange_rates_1965_dispatch_rejected' });
  assert.equal(fetch.mock.callCount(), 0);
  assert.deepEqual(JSON.parse(error.mock.calls[0].arguments[0]), {
    event: 'exchange_rates_1965_dispatch', outcome: 'failed', reason: 'invalid_credentials',
  });
  process.env.EXCHANGE_RATES_1965_GITHUB_TOKEN = TOKEN;
  for (const status of [400, 401, 403, 404, 405, 422, 429]) {
    fetch.mock.mockImplementation(async () => new Response(`private upstream body ${TOKEN}`, { status }));
    await assert.rejects(exchangeRates1965Dispatch(request, CONTEXT), { message: 'exchange_rates_1965_dispatch_rejected' });
    const entry = JSON.parse(error.mock.calls.at(-1).arguments[0]);
    assert.equal(entry.httpStatus, status);
    assert.equal(entry.outcome, 'failed');
  }
  assert.equal(fetch.mock.callCount(), 7);
  assert.equal(log.mock.callCount(), 0);
  assert.doesNotMatch(JSON.stringify(error.mock.calls.map(call => call.arguments)), /github_pat|Bearer|private upstream/);
});

test('scheduled handler logs 5xx as ambiguous, while disabled and invalid runtimes remain deliberate skips', async t => {
  const { log, error } = handlerHarness(t);
  const request = new Request('https://lingorm-map.netlify.app/');
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(`private upstream body ${TOKEN}`, { status: 503 }));
  assert.equal(await exchangeRates1965Dispatch(request, CONTEXT), undefined);
  assert.equal(fetch.mock.callCount(), 1);
  assert.deepEqual(JSON.parse(error.mock.calls[0].arguments[0]), {
    event: 'exchange_rates_1965_dispatch', outcome: 'failed', reason: 'http_error', httpStatus: 503,
  });
  process.env.EXCHANGE_RATES_1965_DISPATCH_ENABLED = 'false';
  assert.equal(await exchangeRates1965Dispatch(request, CONTEXT), undefined);
  process.env.EXCHANGE_RATES_1965_DISPATCH_ENABLED = 'true';
  assert.equal(await exchangeRates1965Dispatch(request, { ...CONTEXT, deploy: { context: 'deploy-preview' } }), undefined);
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(error.mock.callCount(), 1);
  assert.deepEqual(log.mock.calls.map(call => JSON.parse(call.arguments[0]).reason), ['disabled', 'invalid_runtime']);
});
