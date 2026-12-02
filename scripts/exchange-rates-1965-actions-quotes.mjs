import { ORANGE_BRANCHES, isValidBranchQuote } from '../src/data/exchange-rates-1965-branch.js';
import { branchCacheKey } from '../netlify/functions/_shared/exchange-rates-1965-branch-cache.mjs';
import { EXCHANGE_KEYS, isValidControl } from '../netlify/functions/_shared/exchange-rates-1965-contract.mjs';
import { readEntry } from '../netlify/functions/_shared/exchange-rates-1965-storage.mjs';
import { nextUtcHalfHour } from '../src/data/exchange-rate-timing.js';

const EXPIRING_SOON_MS = 5 * 60_000;
const STORE_TIMEOUT_MS = 8_000;

/** @param {unknown} value @returns {value is number} */
const validTime = value => Number.isSafeInteger(value) && Number(value) >= 0 &&
  Number.isFinite(new Date(Number(value)).getTime());

/** @typedef {'deadline'|'disabled'|'stale_control'|'storage_unavailable'|'invalid_request'|'lease_lost'|'cancelled'} ActionsCacheReason */

/** A cache-only Actions attempt has no collector, source client, or mutation
 * path. Recheck the control and time after the reads: a previously usable quote
 * must not become a cache hit after expiry, rotation, cancellation, or lost
 * operation ownership. Publicly usable old-slot quotes still need refreshing
 * and cannot satisfy the collector's current-half-hour contract.
 * @param {{store:any,slug:string,controlVersion:string,signal?:AbortSignal,nowImpl?:()=>number,
 * beforeRead?:()=>Promise<boolean>}} input
 */
export async function readActionsBranchCache({ store, slug, controlVersion, signal, nowImpl = Date.now, beforeRead }) {
  /** @param {ActionsCacheReason|null} reason */
  const result = reason => ({ status: reason === null ? 'cache_hit' : 'not_attempted', sourceSucceeded: false,
    sourceRequestCount: 0, reason, retryAt: null, diagnostics: [] });
  /** @returns {Promise<ActionsCacheReason|null>} */
  const stopped = async () => {
    if (signal?.aborted) return 'cancelled';
    if (!validTime(nowImpl())) return 'deadline';
    if (beforeRead && !await beforeRead()) return signal?.aborted ? 'cancelled' : 'lease_lost';
    return signal?.aborted ? 'cancelled' : !validTime(nowImpl()) ? 'deadline' : null;
  };
  try {
    if (signal?.aborted) return result('cancelled');
    if (!Object.hasOwn(ORANGE_BRANCHES, slug) || typeof controlVersion !== 'string' || !controlVersion || !validTime(nowImpl())) {
      return result('invalid_request');
    }
    let reason = await stopped();
    if (reason) return result(reason);
    const first = (await readEntry(store, EXCHANGE_KEYS.control))?.data;
    reason = await stopped();
    if (reason) return result(reason);
    if (first === undefined) return result('stale_control');
    if (!isValidControl(first)) return result('storage_unavailable');
    if (!first.enabled) return result('disabled');
    if (first.controlVersion !== controlVersion) return result('stale_control');
    const quote = (await readEntry(store, branchCacheKey(slug)))?.data;
    reason = await stopped();
    if (reason) return result(reason);
    const latest = (await readEntry(store, EXCHANGE_KEYS.control))?.data;
    reason = await stopped();
    if (reason) return result(reason);
    if (latest === undefined) return result('stale_control');
    if (!isValidControl(latest)) return result('storage_unavailable');
    if (!latest.enabled) return result('disabled');
    if (latest.controlVersion !== controlVersion) return result('stale_control');
    const nowMs = nowImpl();
    if (!isValidBranchQuote(quote) || quote.slug !== slug || quote.controlVersion !== controlVersion ||
        Date.parse(quote.attemptedAt) < Date.parse(latest.enabledAt ?? '') ||
        Date.parse(quote.completedAt) > nowMs || Date.parse(quote.expiresAt) <= nowMs ||
        nowMs >= nextUtcHalfHour(Date.parse(quote.attemptedAt))) return result('deadline');
    return result(null);
  } catch { return result(signal?.aborted ? 'cancelled' : 'storage_unavailable'); }
}

/** Read the fixed inventory without extending, publishing or exposing its quotes.
 * Execution order is deliberately separate from the ledger's canonical order.
 * A failed or unknown read fails inspection rather than reporting false coverage.
 * @param {{store:any,control:unknown,nowImpl?:()=>number,previousResults?:unknown}} input
 */
export async function inspectActionsQuotes({ store, control, nowImpl = Date.now, previousResults }) {
  if (!isValidControl(control)) throw new Error('invalid_control');
  if (!validTime(nowImpl())) throw new Error('invalid_actions_clock');
  const slugs = Object.keys(ORANGE_BRANCHES);
  /** @type {Map<string,number>} */
  const previousPriority = new Map();
  if (Array.isArray(previousResults)) for (const result of previousResults) {
    if (!result || typeof result !== 'object' || !Object.hasOwn(ORANGE_BRANCHES, result.slug) || previousPriority.has(result.slug)) continue;
    if (result.status === 'not_attempted') previousPriority.set(result.slug, 0);
    else if (['source_failed', 'source_unknown', 'publication_failed', 'cleanup_failed'].includes(result.status)) previousPriority.set(result.slug, 2);
  }
  /** @type {Array<any>} */
  let entries;
  try { entries = await Promise.all(slugs.map(slug => readEntry(store, branchCacheKey(slug)))); }
  catch { throw new Error('actions_quote_inspection_failed'); }
  const nowMs = nowImpl();
  if (!validTime(nowMs)) throw new Error('invalid_actions_clock');
  const enabledAtMs = control.enabledAt === null ? Number.POSITIVE_INFINITY : Date.parse(control.enabledAt);
  const rows = slugs.map((slug, index) => {
    const quote = entries[index]?.data;
    const usableIdentity = control.enabled && isValidBranchQuote(quote) && quote.slug === slug &&
      quote.controlVersion === control.controlVersion && Date.parse(quote.attemptedAt) >= enabledAtMs &&
      Date.parse(quote.completedAt) <= nowMs;
    const expiresAtMs = usableIdentity ? Date.parse(quote.expiresAt) : 0;
    const attemptedAtMs = usableIdentity ? Date.parse(quote.attemptedAt) : 0;
    return { slug, index, expiresAtMs, attemptedAtMs,
      // Missing and expired quotes are equally unavailable. Keep them in the
      // same execution tier so a persistently failing missing branch cannot
      // keep blocking last round's untouched branches with expired quotes.
      priority: usableIdentity && expiresAtMs > nowMs ? 2 : 0,
      previousPriority: previousPriority.get(slug) ?? 1 };
  });
  const valid = rows.filter(row => row.priority === 2);
  const earliest = valid.reduce((value, row) => Math.min(value, row.expiresAtMs), Number.POSITIVE_INFINITY);
  const coverage = { checkedAt: new Date(nowMs).toISOString(), total: slugs.length, valid: valid.length,
    expiringSoon: valid.filter(row => row.expiresAtMs <= nowMs + EXPIRING_SOON_MS).length,
    earliestExpiresAt: Number.isFinite(earliest) ? new Date(earliest).toISOString() : null };
  rows.sort((a, b) => a.priority - b.priority || a.previousPriority - b.previousPriority ||
    a.expiresAtMs - b.expiresAtMs || a.attemptedAtMs - b.attemptedAtMs || a.index - b.index);
  return { branchOrder: rows.map(row => row.slug), coverage };
}

/** Bound every SDK operation, including the complete response body. A timeout
 * permanently closes this wrapper and rejects other operations already waiting.
 * An SDK write cannot be cancelled: it may still complete remotely, so its late
 * success must never authorize another source request or follow-up write.
 * @param {any} store
 * @param {{timeoutMs?:number}} [input]
 */
export function createBoundedActionsStore(store, { timeoutMs = STORE_TIMEOUT_MS } = {}) {
  if (!store || typeof store.getWithMetadata !== 'function' || typeof store.setJSON !== 'function' ||
      !Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) throw new Error('invalid_actions_store');
  let timedOut = false;
  /** @type {(error:Error)=>void} */
  let invalidate = () => {};
  /** @type {Promise<never>} */
  const invalidated = new Promise((_, reject) => { invalidate = reject; });
  /** @param {'getWithMetadata'|'setJSON'} method @param {any[]} args */
  const call = async (method, args) => {
    if (timedOut) throw new Error('actions_store_timeout');
    const timer = setTimeout(() => {
      timedOut = true;
      invalidate(new Error('actions_store_timeout'));
    }, timeoutMs);
    try {
      const operation = Promise.resolve().then(() => {
        if (timedOut) throw new Error('actions_store_timeout');
        return store[method](...args);
      }).catch(() => { throw new Error(timedOut ? 'actions_store_timeout' : 'actions_store_unavailable'); });
      return await Promise.race([operation, invalidated]);
    } finally { clearTimeout(timer); }
  };
  return {
    /** @param {string} key @param {any} [options] */
    getWithMetadata: (key, options) => call('getWithMetadata', [key, options]),
    /** @param {string} key @param {unknown} value @param {any} [options] */
    setJSON: (key, value, options) => call('setJSON', [key, value, options]),
    get timedOut() { return timedOut; },
  };
}
