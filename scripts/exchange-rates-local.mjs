// Local Netlify Dev cache only. No cloud credentials or upstream collector.
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { getDeployStore } from '@netlify/blobs';
import { BlobsServer } from '@netlify/blobs/server';
import GREEN from '../data/superrich-branches.json' with { type: 'json' };
import { ORANGE_BRANCHES, parseBranchCachePayload } from '../src/data/exchange-rates-1965-branch.js';
import { quoteExpiryMs } from '../src/data/exchange-rate-timing.js';
import { buildSnapshot, createControl, EXCHANGE_KEYS as GREEN_KEYS, isValidSnapshot } from '../netlify/functions/_shared/exchange-rates-contract.mjs';
import { EXCHANGE_KEYS as ORANGE_KEYS } from '../netlify/functions/_shared/exchange-rates-1965-contract.mjs';
import { branchCacheKey } from '../netlify/functions/_shared/exchange-rates-1965-branch-cache.mjs';
import { serveExchangeRates } from '../netlify/functions/exchange-rates.mjs';
import { serveBranchCache } from '../netlify/functions/exchange-rates-1965-cache.mjs';

const ROOT = new URL('../', import.meta.url);
const PRODUCTION = 'https://lingorm-map.netlify.app';
// Expected counts follow the reviewed mappings, so adding a branch needs no edit here.
const GREEN_COUNT = Object.keys(GREEN.branches).length;
const ORANGE_COUNT = Object.keys(ORANGE_BRANCHES).length;
const USAGE = 'Usage: npm run fx:local -- seed --source fixture|production [--state available|expired|disabled|missing], or npm run fx:local -- status';

export function parseArgs(args) {
  if (args.length === 1 && args[0] === 'status') return { command: 'status' };
  if (args[0] !== 'seed') throw new Error(USAGE);
  const options = {};
  for (let index = 1; index < args.length; index += 2) {
    const key = args[index];
    if (!['--source', '--state'].includes(key) || !args[index + 1] || Object.hasOwn(options, key)) throw new Error(USAGE);
    options[key] = args[index + 1];
  }
  const source = options['--source'];
  const state = options['--state'] ?? 'available';
  if (!['fixture', 'production'].includes(source) || !['available', 'expired', 'disabled', 'missing'].includes(state)
      || (source === 'production' && state !== 'available')) throw new Error(USAGE);
  return { command: 'seed', source, state };
}

const cell = (denom, rateScaledE6) => ({ denom, rateScaledE6, displayDecimals: 3, unavailableReason: null });
const control = (version, nowMs, enabled = true) => createControl({ enabled, nowMs,
  controlVersion: version, updatedBy: 'manual', disabledReason: enabled ? null : 'local_test' });

/** Synthetic quotes use the real contracts and expiry rules, never live rates. */
export function fixtureCache({ nowMs = Date.now(), state = 'available' } = {}) {
  const timestamp = state === 'expired' ? nowMs - 2 * 60 * 60_000 : nowMs;
  const greenVersion = randomUUID(), orangeVersion = randomUUID();
  const greenBranches = Object.entries(GREEN.branches).map(([slug, mapping], index) => ({
    slug, ...mapping, status: 'ok', rates: {
      USD_100: cell('USD_100', 33_000_000 + index * 10_000),
      USD_50: cell('USD_50', 33_000_000 + index * 10_000),
      TWD: cell('TWD', 1_000_000 + index * 1_000),
    },
  }));
  const snapshot = buildSnapshot({ runId: randomUUID(), controlVersion: greenVersion,
    attemptedAtMs: timestamp, completedAtMs: timestamp,
    sourceBranchIds: greenBranches.map(branch => branch.officialId), branches: greenBranches,
    unknownBranchCount: 0, missingBranchCount: 0 });
  const quotes = Object.entries(ORANGE_BRANCHES).map(([slug, mapping], index) => ({
    schemaVersion: 1, slug, controlVersion: orangeVersion,
    attemptedAt: new Date(timestamp).toISOString(), completedAt: new Date(timestamp).toISOString(),
    expiresAt: new Date(quoteExpiryMs(timestamp)).toISOString(),
    branch: { slug, ...mapping, status: 'ok', rates: {
      USD_1965: cell('USD_1965', 33_100_000 + index * 10_000),
      TWD_1965: cell('TWD_1965', 1_000_000 + index * 1_000),
    } },
  }));
  return {
    greenControl: control(greenVersion, timestamp, state !== 'disabled'),
    orangeControl: control(orangeVersion, timestamp, state !== 'disabled'),
    snapshot: state === 'missing' ? null : snapshot,
    quotes: state === 'missing' ? [] : quotes,
  };
}

/** Read only the two fixed public APIs. Reject partial/expired caches before any local write. */
export async function productionCache({ fetchImpl = fetch, nowMs = Date.now() } = {}) {
  const read = async path => {
    const response = await fetchImpl(`${PRODUCTION}${path}`, {
      redirect: 'error', credentials: 'omit', headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error('Production cache API unavailable; local cache was not changed.');
    return response.json();
  };
  const [green, rawOrange] = await Promise.all([read('/api/exchange-rates'), read('/api/exchange-rates-1965-cache')]);
  const orange = parseBranchCachePayload(rawOrange);
  const snapshot = green.snapshot;
  if (green.schemaVersion !== 1 || green.enabled !== true || !isValidSnapshot(snapshot)
      || snapshot.controlVersion !== green.controlVersion || Date.parse(snapshot.expiresAt) <= nowMs
      || Date.parse(snapshot.completedAt) > nowMs || snapshot.branches.length !== GREEN_COUNT
      || !snapshot.branches.every(branch => {
        const expected = GREEN.branches[branch.slug];
        return expected && expected.officialId === branch.officialId && expected.branchCode === branch.branchCode
          && branch.status === 'ok';
      }) || !orange?.enabled || orange.quotes.length !== ORANGE_COUNT
      || orange.quotes.some(quote => Date.parse(quote.expiresAt) <= nowMs || Date.parse(quote.completedAt) > nowMs)) {
    throw new Error(`Production does not have all ${GREEN_COUNT} green + ${ORANGE_COUNT} orange valid quotes. Try during collection hours, or use --source fixture. Local cache was not changed.`);
  }
  // Public APIs omit control timestamps. A local control can safely start at
  // the earliest imported attempt, without changing quote identity or lifetime.
  return { snapshot, quotes: orange.quotes,
    greenControl: control(green.controlVersion, Date.parse(snapshot.attemptedAt)),
    orangeControl: control(orange.controlVersion, Math.min(...orange.quotes.map(quote => Date.parse(quote.attemptedAt)))),
  };
}

export async function seedCache({ greenStore, orangeStore, data }) {
  // Disable readers while replacing data. Fresh fixture control versions also
  // fence older local quotes in the missing-data scenario.
  for (const [store, key, next] of [[greenStore, GREEN_KEYS.control, data.greenControl], [orangeStore, ORANGE_KEYS.control, data.orangeControl]]) {
    await store.setJSON(key, { ...next, enabled: false, disabledAt: next.changedAt, disabledReason: 'local_seed' });
  }
  if (data.snapshot) await greenStore.setJSON(GREEN_KEYS.snapshot, data.snapshot);
  for (const quote of data.quotes) await orangeStore.setJSON(branchCacheKey(quote.slug), quote);
  await greenStore.setJSON(GREEN_KEYS.control, data.greenControl);
  await orangeStore.setJSON(ORANGE_KEYS.control, data.orangeControl);
}

/** Exercise the same API readers the browser calls. */
export async function cacheStatus({ greenStore, orangeStore, nowMs = Date.now() }) {
  const [greenResponse, orangeResponse] = await Promise.all([
    serveExchangeRates({ store: greenStore, nowMs }),
    serveBranchCache({ store: orangeStore, nowImpl: () => nowMs }),
  ]);
  const green = await greenResponse.json(), orange = await orangeResponse.json();
  if (!greenResponse.ok || !orangeResponse.ok) throw new Error('Local cache API read failed.');
  return { green: { enabled: green.enabled, validBranches: green.snapshot?.branches.length ?? 0,
    expiresAt: green.snapshot?.expiresAt ?? null },
  orange: { enabled: orange.enabled, validBranches: orange.quotes.length,
    earliestExpiry: orange.quotes.map(quote => quote.expiresAt).sort()[0] ?? null } };
}

export function localStoreOptions({ siteID, endpoint, token, name }) {
  // Blobs gives runtime context precedence over explicit client options.
  // Refuse inherited context rather than risk selecting a deployed store.
  if (process.env.NETLIFY_BLOBS_CONTEXT || globalThis.netlifyBlobsContext) {
    throw new Error('Run in a plain local shell without an inherited Blobs context.');
  }
  const url = new URL(endpoint);
  if (url.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
      || url.username || url.password || !['exchange-rates', 'exchange-rates-1965'].includes(name)) {
    throw new Error('Only a loopback Netlify Dev Blobs server is allowed.');
  }
  return { siteID, deployID: '0', name, token, region: 'us-east-1', consistency: 'strong',
    apiURL: url.origin, edgeURL: url.origin, uncachedEdgeURL: url.origin };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (process.env.NETLIFY === 'true' || process.env.CONTEXT === 'production' || process.env.CONTEXT === 'deploy-preview') {
    throw new Error('This command is only for local development.');
  }
  // Do not load .env or accept a PAT, endpoint, target, or output directory.
  // Only Netlify Dev's fixed sandbox path and deploy ID 0 can be written.
  let siteID = 'unlinked';
  try {
    const state = JSON.parse(await readFile(new URL('.netlify/state.json', ROOT), 'utf8'));
    if (typeof state.siteId !== 'string' || !/^[a-f0-9-]{36}$/i.test(state.siteId)) throw new Error('Invalid local Netlify site ID.');
    siteID = state.siteId;
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
  const data = args.command === 'seed'
    ? args.source === 'fixture' ? fixtureCache({ state: args.state }) : await productionCache()
    : null;
  // Surface sandbox listen errors cleanly before starting the SDK server.
  await new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => probe.close(error => error ? reject(error) : resolve()));
  });
  // Use an explicit local-only token, never ambient cloud credentials.
  const token = randomUUID();
  const localServer = new BlobsServer({ directory: fileURLToPath(new URL('.netlify/blobs-serve', ROOT)), token });
  try {
    const { port } = await localServer.start();
    const stores = Object.fromEntries(['green', 'orange'].map(brand => [`${brand}Store`, getDeployStore(localStoreOptions({
      siteID, endpoint: `http://localhost:${port}`, token,
      name: brand === 'green' ? 'exchange-rates' : 'exchange-rates-1965',
    }))]));
    if (data) await seedCache({ ...stores, data });
    console.log(args.source === 'fixture' ? 'LOCAL SYNTHETIC TEST RATES / 本機模擬匯率，非真實報價。'
      : args.source === 'production' ? 'LOCAL COPY / 正式站只讀快取的本機副本，保留原時間與有效期。' : 'LOCAL CACHE / 本機快取');
    const status = await cacheStatus(stores);
    console.log(JSON.stringify(status, null, 2));
    if (args.command === 'seed' && args.state === 'available'
        && (status.green.validBranches !== GREEN_COUNT || status.orange.validBranches !== ORANGE_COUNT)) {
      throw new Error('Quotes expired during setup. Seed again. / 準備期間報價已過期，請重新建立本機快取。');
    }
    console.log('Open http://localhost:8888 with netlify dev. / 啟動 netlify dev 後開啟 localhost:8888。');
  } finally { await localServer.stop(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => { console.error(error.code === 'EPERM'
    ? 'Cannot open the local Blobs server. Run this command in your own terminal. / 無法開啟本機 Blobs，請在自己的終端機執行。'
    : error.message); process.exitCode = 1; });
}
