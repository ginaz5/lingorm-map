import { state } from '../core/state.js';
import { parseBranchCachePayload } from '../data/exchange-rates-1965-branch.js';

export const BRANCH_CACHE_TIMEOUT_MS = 12_000;
export const BRANCH_CACHE_API = '/api/exchange-rates-1965-cache';
export const BRANCH_CACHE_POLL_MS = 60_000;
/** @typedef {{quote:any|null, expiresAtMs:number|null, reason:string|null}} BranchQueryState */
/** @type {ReturnType<typeof setTimeout>|null} */
let timer = null;
/** @type {(()=>void)|null} */
let onChange = null;
let generation = 0;
/** @type {Promise<void>|null} */
let cacheRequest = null;
/** @type {ReturnType<typeof setTimeout>|null} */
let cacheTimer = null;
/** @type {AbortController|null} */
let cacheController = null;

/** Reject delayed old generations; invalidate all branches on disable/re-enable.
 * @param {any} payload
 */
function observeControl(payload) {
  const observedAtMs = Date.parse(payload.checkedAt);
  if (observedAtMs < state.exchange1965BranchObservedAtMs && payload.controlVersion !== state.exchange1965BranchControlVersion) return false;
  state.exchange1965BranchObservedAtMs = Math.max(state.exchange1965BranchObservedAtMs, observedAtMs);
  state.exchange1965Enabled = payload.enabled;
  if (payload.enabled === false || (payload.controlVersion && payload.controlVersion !== state.exchange1965BranchControlVersion)) {
    for (const entry of Object.values(state.exchange1965Branches)) { entry.quote = null; entry.expiresAtMs = null; }
    state.exchange1965BranchControlVersion = payload.controlVersion;
  }
  return true;
}

/** @param {string} slug @returns {BranchQueryState|undefined} */
export function getBranchQueryState(slug) {
  const entry = state.exchange1965Branches[slug];
  if (!entry) return undefined;
  // Render paths independently guard time, including a suspended tab that has
  // not processed its expiry callback yet.
  const expired = entry.expiresAtMs !== null && entry.expiresAtMs <= Date.now();
  return { ...entry, quote: !expired && entry.expiresAtMs !== null ? entry.quote : null,
    reason: expired && entry.quote ? 'expired' : entry.reason };
}

/** @param {string} slug @param {'USD_1965'|'TWD_1965'} denom */
export function getExchangeRateCell1965(slug, denom) {
  return getBranchQueryState(slug)?.quote?.branch.rates[denom] ?? null;
}

function notify() { onChange?.(); }

export function expireBranchQueries() {
  const now = Date.now();
  let changed = false;
  for (const entry of Object.values(state.exchange1965Branches)) {
    if (entry.expiresAtMs !== null && entry.expiresAtMs <= now) {
      if (entry.quote) entry.reason = 'expired';
      entry.quote = null;
      entry.expiresAtMs = null;
      changed = true;
    }
  }
  if (changed) notify();
  scheduleExpiry();
}

function scheduleExpiry() {
  if (timer !== null) clearTimeout(timer);
  const deadlines = Object.values(state.exchange1965Branches).map(entry => entry.expiresAtMs)
    .filter((/** @type {number|null} */ value) => value !== null);
  timer = deadlines.length ? setTimeout(expireBranchQueries, Math.max(0, Math.min(.../** @type {number[]} */ (deadlines)) - Date.now())) : null;
}

/** Read shared cache only; errors retain existing quotes until their own expiry. */
export function loadCachedBranchQuotes() {
  if (cacheRequest) return cacheRequest;
  const sequence = generation;
  const request = Promise.resolve().then(async () => {
    if (generation !== sequence) return;
    const controller = new AbortController();
    cacheController = controller;
    const startedAtMs = Date.now();
    const timeout = setTimeout(() => controller.abort(), BRANCH_CACHE_TIMEOUT_MS);
    try {
      const response = await fetch(BRANCH_CACHE_API, { cache: 'no-store', signal: controller.signal });
      if (!response.ok) return;
      const payload = parseBranchCachePayload(await response.json());
      if (generation !== sequence || !payload || !observeControl(payload)) return;
      for (const quote of payload.quotes) {
        const current = getBranchQueryState(quote.slug);
        if (current?.quote && Date.parse(current.quote.completedAt) > Date.parse(quote.completedAt)) continue;
        const expiresAtMs = startedAtMs + Date.parse(quote.expiresAt) - Date.parse(payload.checkedAt);
        if (expiresAtMs <= Date.now()) continue;
        state.exchange1965Branches[quote.slug] = { quote, expiresAtMs, reason: null };
      }
      notify();
    } catch { /* A cache-read failure never turns into an upstream request. */ }
    finally {
      clearTimeout(timeout);
      if (generation === sequence) {
        cacheController = null;
        expireBranchQueries();
      }
    }
  }).finally(() => {
    if (cacheRequest === request) cacheRequest = null;
    if (generation === sequence) scheduleCacheRead();
  });
  cacheRequest = request;
  return request;
}

function canReadCache() {
  return document.visibilityState !== 'hidden' && (typeof navigator === 'undefined' || navigator.onLine !== false);
}

function scheduleCacheRead() {
  if (cacheTimer !== null) clearTimeout(cacheTimer);
  cacheTimer = canReadCache() ? setTimeout(() => { void loadCachedBranchQuotes(); }, BRANCH_CACHE_POLL_MS) : null;
}

export function cancelBranchQueries() {
  generation++;
  if (cacheTimer !== null) clearTimeout(cacheTimer);
  cacheTimer = null;
  cacheController?.abort();
  cacheController = null;
  cacheRequest = null;
  if (timer !== null) clearTimeout(timer);
  timer = null;
}

/** @param {()=>void} listener */
export function initBranchQueries(listener) {
  onChange = listener;
  const resume = () => {
    expireBranchQueries();
    if (canReadCache()) void loadCachedBranchQuotes();
    else scheduleCacheRead();
  };
  document.addEventListener('visibilitychange', resume);
  window.addEventListener('pageshow', resume);
  window.addEventListener('online', resume);
  window.addEventListener('offline', resume);
  expireBranchQueries();
  if (canReadCache()) void loadCachedBranchQuotes();
}
