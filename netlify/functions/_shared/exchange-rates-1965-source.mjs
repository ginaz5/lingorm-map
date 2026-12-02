import { branchQuoteFailure1965, DENOMS_1965, parseBranchExchange1965 } from '../../../src/data/exchange-rates-1965.js';
import { parseRetryAfter } from './exchange-rates-1965-breaker.mjs';
import { readSourceRequests, readTransportTimeout, sourceRequestWasDenied, TOKEN_FAILURE_REASONS } from './exchange-rates-1965-source-telemetry.mjs';

export const SOURCE_BASE_URL = 'https://www.superrich1965.com/spr/front/exchange-rate';
export const SOURCE_TIMEOUT_MS = 5_000;
export const SOURCE_DEADLINE_MS = 25_000;
export const SOURCE_MIN_START_GAP_MS = 200;
export const SOURCE_RETRY_MIN_WAIT_MS = 500;
export const SOURCE_MAX_CONCURRENCY = 2;
export const SOURCE_USER_AGENT = 'LingOrmBangkokMap/1.0 (+https://lingorm-map.netlify.app; contact: site issue form)';

/**
 * Pacing profiles. Every timing decision — start gap, per-request timeout,
 * whole-round deadline and the retry budget check — reads the SAME resolved
 * profile, so a slower client can never disagree with `canRetry()`.
 * @typedef {{name:string, concurrency:number, minStartGapMs:number, requestTimeoutMs:number, deadlineMs:number}} SourceProfile
 */

/** Netlify Scheduled Function defaults. Unchanged from the original constants. */
/** @type {SourceProfile} */
export const NETLIFY_SOURCE_PROFILE = Object.freeze({
  name: 'netlify',
  concurrency: SOURCE_MAX_CONCURRENCY,
  minStartGapMs: SOURCE_MIN_START_GAP_MS,
  requestTimeoutMs: SOURCE_TIMEOUT_MS,
  deadlineMs: SOURCE_DEADLINE_MS,
});

/**
 * @param {SourceProfile|'netlify'} [profile]
 * @param {{sourceDeadlineMs?:number, requestTimeoutMs?:number}} [overrides]
 * @returns {SourceProfile}
 */
export function resolveSourceProfile(profile = NETLIFY_SOURCE_PROFILE, overrides = {}) {
  const base = profile === 'netlify' ? NETLIFY_SOURCE_PROFILE : profile;
  if (!base || typeof base !== 'object') throw new Error('invalid_source_profile');
  const resolved = {
    name: typeof base.name === 'string' && base.name ? base.name : 'custom',
    concurrency: base.concurrency,
    minStartGapMs: base.minStartGapMs,
    requestTimeoutMs: overrides.requestTimeoutMs ?? base.requestTimeoutMs,
    deadlineMs: overrides.sourceDeadlineMs ?? base.deadlineMs,
  };
  const positive = (/** @type {unknown} */ value) => typeof value === 'number' && Number.isFinite(value) && value > 0;
  if (!positive(resolved.requestTimeoutMs) || !positive(resolved.deadlineMs) ||
      !Number.isSafeInteger(resolved.concurrency) || resolved.concurrency < 1 ||
      typeof resolved.minStartGapMs !== 'number' || !Number.isFinite(resolved.minStartGapMs) || resolved.minStartGapMs < 0) {
    throw new Error('invalid_source_profile');
  }
  return Object.freeze(resolved);
}

/** @param {number} ms */
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

/**
 * @param {{fetchImpl:typeof fetch, nowImpl:()=>number, sleepImpl:(ms:number)=>Promise<void>, functionStartedAtMs:number, profile:SourceProfile, signal?:AbortSignal}} input
 */
function createPacedRequester({ fetchImpl, nowImpl, sleepImpl, functionStartedAtMs, profile, signal: externalSignal }) {
  const deadlineAt = functionStartedAtMs + profile.deadlineMs;
  const master = new AbortController();
  let gate = Promise.resolve();
  let lastStartAt = Number.NEGATIVE_INFINITY;
  /** @type {Array<Record<string, string|number|null>>} */
  const diagnostics = [];
  /** @type {number[]} */
  const requestStartTimes = [];
  let requestCount = 0;

  async function reserveStart() {
    /** @type {()=>void} */
    let release = () => {};
    /** @type {Promise<void>} */
    const mine = new Promise(resolve => { release = () => resolve(); });
    const previous = gate;
    gate = mine;
    await previous;
    try {
      const waitMs = Math.max(0, lastStartAt + profile.minStartGapMs - nowImpl());
      if (externalSignal?.aborted || nowImpl() + waitMs >= deadlineAt) return null;
      if (waitMs > 0) await sleepImpl(waitMs);
      const startedAt = nowImpl();
      if (startedAt >= deadlineAt || master.signal.aborted || externalSignal?.aborted) return null;
      lastStartAt = startedAt;
      requestStartTimes.push(startedAt);
      return startedAt;
    } finally {
      release();
    }
  }

  /** @param {{officialId:number, branchNo:string, companyCode:string}} branch */
  async function request(branch) {
    const startedAt = await reserveStart();
    if (startedAt === null) return { kind: 'deadline', reason: 'timeout' };
    const remaining = deadlineAt - nowImpl();
    if (remaining <= 0) return { kind: 'deadline', reason: 'timeout' };
    const timeoutController = new AbortController();
    const timeoutId = setTimeout(() => timeoutController.abort('timeout'), Math.min(profile.requestTimeoutMs, remaining));
    const signal = AbortSignal.any([master.signal, timeoutController.signal, ...(externalSignal ? [externalSignal] : [])]);
    let observed = false;
    let requestStarted = false;
    /** @param {unknown} value @param {Record<string, string|number|null>} fallback */
    const observe = (value, fallback) => {
      const entries = readSourceRequests(value) ?? [fallback];
      requestCount += entries.length;
      diagnostics.push(...entries.map(entry => ({ ...entry, officialId: branch.officialId })));
      observed = true;
      return entries;
    };
    try {
      signal.throwIfAborted();
      requestStarted = true;
      const response = await fetchImpl(`${SOURCE_BASE_URL}/get`, {
        method: 'POST',
        redirect: 'error',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'User-Agent': SOURCE_USER_AGENT,
        },
        body: JSON.stringify({ filters: [
          { field: 'company_code', value: branch.companyCode },
          { field: 'branch_no', value: branch.branchNo },
        ] }),
        signal,
      });
      const retryAfterMs = parseRetryAfter(response.headers.get('retry-after'), nowImpl());
      // Diagnostics contain bounded headers only, never the source payload.
      const header = (/** @type {string} */ name) => response.headers.get(name)?.replace(/[^\x20-\x7e]/g, '').slice(0, 100) ?? null;
      observe(response, { status: response.status,
        cfMitigated: header('cf-mitigated'), contentType: header('content-type'),
        retryAfter: header('retry-after'), rayId: header('cf-ray') });
      if (response.status === 403 || response.status === 429 || response.headers.get('cf-mitigated')?.toLowerCase() === 'challenge') {
        master.abort('source_blocked');
        return { kind: 'blocked', status: response.status, retryAfterMs };
      }
      if (!response.ok) {
        return response.status >= 500
          ? { kind: 'retryable', reason: 'http_error', status: response.status, retryAfterMs }
          : { kind: 'fatal', reason: 'http_error', status: response.status };
      }
      const body = await response.text();
      let payload;
      try { payload = JSON.parse(body); } catch { return { kind: 'fatal', reason: 'invalid' }; }
      return { kind: 'ok', payload };
    } catch (error) {
      if (!requestStarted) return { kind: 'deadline', reason: 'timeout' };
      const timeoutPhase = readTransportTimeout(error);
      const reason = timeoutController.signal.aborted || timeoutPhase ? 'timeout' : 'http_error';
      // Headers may already have been counted before a timed-out body stream
      // fails. Annotate that observation without inventing another HTTP call.
      if (observed && timeoutPhase && !signal.aborted) {
        const last = diagnostics.at(-1);
        if (last) { last.reason = 'timeout'; last.timeoutPhase = timeoutPhase; }
      }
      const entries = observed ? [] : observe(error, { status: null, reason });
      const challenge = entries.find(entry => entry.status === 403 || entry.status === 429 || entry.cfMitigated === 'challenge');
      if (challenge) {
        master.abort('source_blocked');
        return { kind: 'blocked', status: challenge.status ?? 403,
          retryAfterMs: parseRetryAfter(challenge.retryAfter, nowImpl()) };
      }
      if (sourceRequestWasDenied(error)) {
        const last = entries.at(-1);
        // The denied HTTP call never started. A successful token renewal may
        // have recovered an earlier timeout, but an unrecovered actual HTTP
        // failure still counts toward source protection.
        const requestDeniedOnly = entries.length === 0 || last?.stage === 'token' &&
          last.status === 200 && last.reason === null;
        return { kind: 'not_attempted', reason: 'source_request_denied', requestDeniedOnly };
      }
      if (entries.some(entry => entry.reason === 'invalid' ||
          (typeof entry.reason === 'string' && TOKEN_FAILURE_REASONS.includes(entry.reason)))) return { kind: 'fatal', reason: 'invalid' };
      return { kind: 'retryable', reason };
    } finally {
      clearTimeout(timeoutId);
    }
  }

  return { request, requestStartTimes, deadlineAt, diagnostics, get requestCount() { return requestCount; } };
}

/** @param {number} nowMs @param {number} deadlineAt @param {number} waitMs @param {SourceProfile} profile */
function canRetry(nowMs, deadlineAt, waitMs, profile) {
  // Reserve a full request timeout plus a conservative pacing slot, both taken
  // from the SAME profile the requester paces with. The requester may not need
  // the whole gap, but a retry must never start with less than the profile's
  // contracted request budget.
  return nowMs + waitMs + profile.minStartGapMs + profile.requestTimeoutMs <= deadlineAt;
}

/** @param {any} result */
function unavailableReason(result) {
  return result?.reason === 'timeout' ? 'timeout' : result?.reason === 'invalid' ? 'invalid' : 'http_error';
}

/** Fetch only the reviewed fixed mapping. No live inventory or automatic identity matching. */
/**
 * @param {{mapping:any, fetchImpl?:typeof fetch, nowImpl?:()=>number, sleepImpl?:(ms:number)=>Promise<void>, functionStartedAtMs?:number, sourceDeadlineMs?:number, requestTimeoutMs?:number, profile?:SourceProfile|'netlify', allowRetry?:boolean, signal?:AbortSignal}} input
 */
export async function collectSourceQuotes({
  mapping,
  fetchImpl = fetch,
  nowImpl = Date.now,
  sleepImpl = sleep,
  functionStartedAtMs = nowImpl(),
  sourceDeadlineMs,
  requestTimeoutMs,
  profile: requestedProfile = NETLIFY_SOURCE_PROFILE,
  allowRetry = true,
  signal,
}) {
  const profile = resolveSourceProfile(requestedProfile, {
    ...(sourceDeadlineMs === undefined ? {} : { sourceDeadlineMs }),
    ...(requestTimeoutMs === undefined ? {} : { requestTimeoutMs }),
  });
  const mapped = Object.entries(mapping.branches).map(([slug, branch]) => ({ slug, ...branch }));
  const requester = createPacedRequester({ fetchImpl, nowImpl, sleepImpl, functionStartedAtMs, profile, signal });
  let retryUsed = false;
  // These IDs describe the requested inventory, not an upstream identity claim.
  const sourceBranchIds = mapped.map(branch => branch.officialId);
  /** @type {number[]} */
  const unknownIds = [];
  /** @type {number[]} */
  const missingIds = [];
  const branchResults = new Map();
  /** @type {any} */
  let blockedResult = null;
  let requestDenied = false;

  if (!blockedResult) {
    const targets = mapped;
    let cursor = 0;
    const worker = async () => {
      while (!blockedResult && !requestDenied && cursor < targets.length) {
        const branch = targets[cursor++];
        const result = await requester.request(branch);
        branchResults.set(branch.officialId, result);
        if (result.kind === 'blocked') blockedResult = result;
        if (result.kind === 'not_attempted') requestDenied = true;
        if (result.kind === 'deadline') break;
      }
    };
    await Promise.all(Array.from({ length: Math.min(profile.concurrency, targets.length) }, worker));

    if (allowRetry && !signal?.aborted && !blockedResult && !requestDenied && !retryUsed && branchResults.size === targets.length) {
      const candidate = targets.find(branch => branchResults.get(branch.officialId)?.kind === 'retryable');
      if (candidate !== undefined) {
        const first = branchResults.get(candidate.officialId);
        const retryAt = first.retryAfterMs ?? nowImpl() + SOURCE_RETRY_MIN_WAIT_MS;
        const waitMs = Math.max(SOURCE_RETRY_MIN_WAIT_MS, retryAt - nowImpl());
        if (canRetry(nowImpl(), requester.deadlineAt, waitMs, profile)) {
          retryUsed = true;
          await sleepImpl(waitMs);
          branchResults.set(candidate.officialId, await requester.request(candidate));
          if (branchResults.get(candidate.officialId).kind === 'blocked') blockedResult = branchResults.get(candidate.officialId);
        }
      }
    }
  }

  const quotes = mapped.map(branch => {
    const result = branchResults.get(branch.officialId);
    const quote = result?.kind === 'ok'
      ? parseBranchExchange1965(result.payload, { branchNo: branch.branchNo })
      : branchQuoteFailure1965(branch.branchNo, unavailableReason(result));
    return { slug: branch.slug, officialId: branch.officialId, companyCode: branch.companyCode, quote };
  });
  const validRateCount = quotes.reduce((count, branch) => count + DENOMS_1965.filter(denom => branch.quote.rates[denom].rateScaledE6 !== null).length, 0);
  const complete = quotes.length > 0 && quotes.every(branch => branch.quote.status === 'ok');
  const outcome = blockedResult ? 'blocked' : complete ? 'complete' : validRateCount > 0 ? 'partial' : 'failed';
  return {
    sourceBranchIds,
    unknownIds,
    missingIds,
    quotes,
    outcome,
    requestDenied: !blockedResult && requestDenied,
    requestDeniedOnly: !blockedResult && requestDenied && [...branchResults.values()].every(result =>
      result.kind === 'ok' || result.kind === 'not_attempted' && result.requestDeniedOnly),
    blockedStatus: blockedResult?.status ?? null,
    retryAfterMs: blockedResult?.retryAfterMs ?? null,
    requestCount: requester.requestCount,
    requestStartTimes: requester.requestStartTimes,
    retryUsed,
    profile,
    diagnostics: requester.diagnostics,
  };
}
