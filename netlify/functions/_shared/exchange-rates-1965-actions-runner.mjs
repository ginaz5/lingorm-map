import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { ORANGE_BRANCHES } from '../../../src/data/exchange-rates-1965-branch.js';
import { conditionalSetJSON, readEntry } from './exchange-rates-1965-storage.mjs';
import { TOKEN_FAILURE_REASONS } from './exchange-rates-1965-source-telemetry.mjs';

// Keep room for all 38 branches and token readiness waits before the final
// 180-second source attempt plus 30-second finalization reserve is needed.
export const ACTIONS_BUDGET_MS = 15 * 60_000;
const LEGACY_ACTIONS_BUDGET_MS = 12 * 60_000;
export const ACTIONS_ATTEMPT_BUDGET_MS = 180_000;
export const ACTIONS_CACHE_BUDGET_MS = 30_000;
export const ACTIONS_FINALIZE_BUDGET_MS = 30_000;
export const ACTIONS_MAX_RETRY_WAIT_MS = 120_000;
export const ACTIONS_MAX_RETRIES = 2;
const SOURCE_START_BUDGET_MS = 105_000;
export const ACTIONS_JOB_KEY = 'exchange-rates-1965/actions/job';
// The only collection mode left after the staged rollout. Ledger identities keep
// the mode/scope fields, so publish-all-python records written before the trim stay valid.
export const ACTIONS_MODE = 'publish-all-python';
export const ACTIONS_SCOPE = 'all';
const ACTIONS_BRANCH_STATUSES = Object.freeze([
  'cache_hit', 'published', 'source_failed', 'source_unknown', 'publication_failed', 'cleanup_failed', 'not_attempted',
]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SHA = /^[0-9a-f]{40}$/;
const SAFE_REASONS = new Set(['busy', 'cooldown', 'disabled', 'stale_control', 'invalid_control', 'unavailable',
  'storage_unavailable', 'invalid_request', 'invalid_configuration', 'invalid_result', 'lease_lost', 'deadline',
  'aborted', 'unknown_outcome', 'source_blocked', 'source_failed', 'source_partial', 'paused', 'guard_missing',
  'guard_invalid', 'guard_unavailable', 'guard_busy', 'guard_paused', 'guard_cooldown', 'operation_conflict',
  'operation_abandoned', 'invalid_operation', 'publication_failed', 'http_error', 'timeout', 'invalid', 'cancelled',
  'source_guard_missing', 'source_guard_invalid', 'source_guard_unavailable', 'source_epoch_mismatch',
  'source_guard_conflict', 'lease_expired', 'invalid_guard_input', 'stale_target', 'cleanup_failed', 'source_request_denied', ...TOKEN_FAILURE_REASONS]);
const SKIP_REASONS = new Set(['busy', 'cooldown', 'disabled', 'stale_control', 'paused']);
/** @param {unknown} value @returns {value is Record<string,any>} */
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
/** @param {any} value */
const finiteTime = value => Number.isSafeInteger(value) && value >= 0;
/** @param {any} value */
const safeReason = value => SAFE_REASONS.has(value) ? value : 'unavailable';
/** @param {any} value */
const isoOrNull = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString() === value ? value : null;

/** The runner collects the reviewed inventory, never a caller-supplied list.
 * @returns {string[]}
 */
export function actionsSlugs() {
  const slugs = Object.keys(ORANGE_BRANCHES);
  if (slugs.length !== 38) throw new Error('invalid_configuration');
  return slugs;
}

/** @param {string} repository @param {string} runId */
export const actionsOperationKey = (repository, runId) => `exchange-rates-1965/actions/operations/${repository}/${runId}`;

/** Copy the identity allowlist; credentials and extra caller fields never enter a ledger or summary.
 * @param {any} input
 */
function identityFor(input) {
  const { repository, runId, mode, scope, commit, controlVersion, target } = input;
  if (typeof repository !== 'string' || !/^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/.test(repository) ||
      typeof runId !== 'string' || !/^[1-9][0-9]{0,19}$/.test(runId) || !SHA.test(commit ?? '') ||
      !UUID.test(controlVersion ?? '') || mode !== ACTIONS_MODE || scope !== ACTIONS_SCOPE || !isObject(target) ||
      !['preview-reviewed', 'production'].includes(target.alias) || !UUID.test(target.siteID ?? '') ||
      typeof target.branch !== 'string' || !/^[A-Za-z0-9_./-]{1,255}$/.test(target.branch) ||
      !SHA.test(target.commit ?? '') || !['deploy-preview', 'branch-deploy', 'production'].includes(target.context) ||
      (target.alias === 'production' ? target.context !== 'production' || target.deployID !== null
        : target.context === 'production' || !/^[0-9a-f]{24}$/.test(target.deployID ?? ''))) return null;
  return { repository, runId, mode, scope, commit, controlVersion,
    target: { alias: target.alias, siteID: target.siteID, deployID: target.deployID,
      branch: target.branch, commit: target.commit, context: target.context } };
}

/** @param {string} slug @param {string|null} [reason] */
const untouched = (slug, reason = null) => ({ slug, status: 'not_attempted', sourceSucceeded: false,
  sourceRequestCount: 0, reason, retryAt: null, diagnostics: [] });

// Token GET, its single timeout retry (exchange-rates-1965-anonymous.mjs), and the rate POST.
const MAX_BRANCH_SOURCE_REQUESTS = 3;

/** Only the two HTTP stages and fixed reasons are exposed, never arbitrary headers or body text.
 * @param {unknown} value
 */
function safeDiagnostics(value) {
  return Array.isArray(value) ? value.slice(0, MAX_BRANCH_SOURCE_REQUESTS).filter(entry => isObject(entry) && ['token', 'rate'].includes(entry.stage))
    .map(entry => ({ stage: entry.stage, status: Number.isInteger(entry.status) && entry.status >= 100 && entry.status <= 599 ? entry.status : null,
      challenge: entry.cfMitigated === 'challenge' || entry.challenge === true,
      reason: entry.reason === null || entry.reason === undefined ? null : safeReason(entry.reason),
      ...(['headers', 'body'].includes(entry.timeoutPhase) ? { timeoutPhase: entry.timeoutPhase } : {}),
      ...(entry.stage === 'token' && Number.isSafeInteger(entry.tokenRemainingSeconds) && Math.abs(entry.tokenRemainingSeconds) <= 86_400
        ? { tokenRemainingSeconds: entry.tokenRemainingSeconds } : {}),
      ...(entry.stage === 'token' && (entry.tokenReissued === 0 || entry.tokenReissued === 1) ? { tokenReissued: entry.tokenReissued } : {}),
    })) : [];
}

/** @param {unknown} value @param {string} slug */
function branchResult(value, slug) {
  const invalid = { ...untouched(slug, 'invalid_result'), status: 'source_unknown' };
  if (!isObject(value) || !ACTIONS_BRANCH_STATUSES.includes(value.status) || typeof value.sourceSucceeded !== 'boolean' ||
      !Number.isSafeInteger(value.sourceRequestCount) || value.sourceRequestCount < 0 || value.sourceRequestCount > MAX_BRANCH_SOURCE_REQUESTS) return invalid;
  const success = ['published', 'publication_failed'].includes(value.status);
  if ((success && !value.sourceSucceeded) || (value.sourceSucceeded && !success && !['source_unknown', 'cleanup_failed'].includes(value.status)) ||
      (['cache_hit', 'not_attempted'].includes(value.status) && value.sourceRequestCount !== 0) ||
      (value.sourceSucceeded && value.sourceRequestCount === 0)) return invalid;
  return { slug, status: value.status, sourceSucceeded: value.sourceSucceeded, sourceRequestCount: value.sourceRequestCount,
    reason: value.reason === null || value.reason === undefined ? null : safeReason(value.reason),
    retryAt: isoOrNull(value.retryAt), diagnostics: safeDiagnostics(value.diagnostics) };
}

/** Cache completion has a closed zero-source result contract. Validate raw
 * callback values as well as telemetry so neither can hide an HTTP attempt.
 * @param {unknown} value
 */
function isCacheOnlyResult(value) {
  return isObject(value) && ['cache_hit', 'not_attempted'].includes(value.status) &&
    value.sourceSucceeded === false && value.sourceRequestCount === 0 && value.retryEligible !== true &&
    (value.sourceEpoch === undefined || value.sourceEpoch === null) &&
    (value.diagnostics === undefined || Array.isArray(value.diagnostics) && value.diagnostics.length === 0) &&
    (value.status !== 'cache_hit' || value.reason == null && value.retryAt == null);
}

/** Retain bounded source evidence from a misbehaving cache callback while
 * refusing to classify it as a successful cache read.
 * @param {unknown} value @param {string} slug
 */
function invalidCacheResult(value, slug) {
  return branchResult({ ...(isObject(value) ? value : untouched(slug)),
    status: 'source_unknown', reason: 'invalid_result' }, slug);
}

/** A final branch disposition is separate from its counted source attempts.
 * A retry can recover from another authorized producer's cache without erasing
 * the first attempt's HTTP requests or claiming fresh source validation.
 * @param {string} slug @param {any[]} attempts
 */
function aggregateAttempts(slug, attempts) {
  const settled = attempts.filter(attempt => attempt.state === 'settled').map(attempt => attempt.result);
  if (!settled.length) return untouched(slug);
  const last = settled.at(-1);
  const sourceRequestCount = settled.reduce((count, result) => count + result.sourceRequestCount, 0);
  return { ...last, slug,
    status: last.status === 'not_attempted' && sourceRequestCount > 0 ? 'source_failed' : last.status,
    sourceRequestCount, diagnostics: settled.flatMap(result => result.diagnostics) };
}

/** Explicit eligibility is supplied only after the collector finishes cleanup.
 * Never infer permission to retry from a synthetic 503 or a generic timeout.
 * @param {any} value @param {any} result
 */
function eligibleRetry(value, result) {
  const last = result.diagnostics.at(-1);
  return value?.retryEligible === true && value?.cleanupSucceeded === true && UUID.test(value?.sourceEpoch ?? '') &&
    result.status === 'source_failed' && !result.sourceSucceeded && result.sourceRequestCount > 0 &&
    result.reason === 'unavailable' && last?.stage === 'rate' && last.status === null &&
    last.reason === 'timeout' && last.timeoutPhase === 'headers' && !last.challenge &&
    !result.diagnostics.some((/** @type {any} */ entry) => entry.challenge || entry.status === 403 || entry.status === 429);
}

/** @param {any} operation @param {boolean} replayed */
function retrySummary(operation, replayed) {
  /** @type {any[][]} */
  const attempts = operation?.schemaVersion === 2 ? operation.attempts : [];
  /** @type {any[]} */
  const reservations = operation?.schemaVersion === 2 ? operation.retryReservations : [];
  const second = attempts.flatMap(entries => entries.slice(1));
  return { reserved: replayed ? 0 : reservations.length,
    // A started second collector may only read a newly available cache. Count
    // "sent" only from settled HTTP evidence, never from intent alone.
    sent: replayed ? 0 : second.filter(attempt => attempt.state === 'settled' && attempt.result.sourceRequestCount > 0).length,
    recovered: replayed ? 0 : second.filter(attempt => attempt.state === 'settled' && ['published', 'cache_hit'].includes(attempt.result.status)).length,
    exhausted: replayed ? 0 : second.filter(attempt => attempt.state === 'settled' && !['published', 'cache_hit'].includes(attempt.result.status)).length,
    budgetSkipped: replayed ? 0 : operation?.retryBudgetSkipped ?? 0 };
}

/** @param {any} identity @param {any[]} results @param {{reason?:string|null,exitCode?:number,replayed?:boolean,operation?:any}} [options] */
function summarize(identity, results, { reason = null, exitCode = 0, replayed = false, operation = null } = {}) {
  /** @param {string} status */
  const count = status => results.filter(result => result.status === status).length;
  const sourceRequestCount = results.reduce((total, result) => total + result.sourceRequestCount, 0);
  const sourceSucceeded = results.filter(result => result.sourceSucceeded).length;
  const requested = results.length;
  const failures = count('source_failed') + count('source_unknown') + count('publication_failed') + count('cleanup_failed');
  const retryAt = results.map(result => result.retryAt).filter(Boolean).sort().at(-1) ?? null;
  return { schemaVersion: operation?.schemaVersion ?? 2, repository: identity?.repository ?? null, runId: identity?.runId ?? null,
    commit: identity?.commit ?? null, target: identity?.target ?? null, mode: identity?.mode ?? null, scope: identity?.scope ?? null,
    requested, cacheHit: count('cache_hit'), sourceSucceeded, published: count('published'), failed: failures,
    notAttempted: count('not_attempted'), sourceRequestCount: replayed ? 0 : sourceRequestCount,
    attemptSourceRequestCount: replayed ? 0 : sourceRequestCount,
    ...(replayed ? { historicalSourceRequestCount: sourceRequestCount, historicalSourceValidated: requested > 0 && sourceSucceeded === requested } : {}),
    sourceValidated: !replayed && requested > 0 && sourceSucceeded === requested,
    stoppedSlug: (results.find(result => !['cache_hit', 'published', 'not_attempted'].includes(result.status)) ??
      results.find(result => result.status === 'not_attempted' && result.reason !== null) ??
      results.find(result => !['cache_hit', 'published'].includes(result.status)))?.slug ?? null,
    outcome: exitCode === 0 ? 'complete' : exitCode === 2 ? 'invalid_configuration' : exitCode === 3 ? 'skipped' : 'stopped',
    reason, retryAt, exitCode, replayed, retries: retrySummary(operation, replayed),
    failedAttempts: replayed ? 0 : operation?.schemaVersion === 2
      ? operation.attempts.flat().filter((/** @type {any} */ attempt) => attempt.state === 'settled' &&
        ['source_failed', 'source_unknown', 'publication_failed', 'cleanup_failed'].includes(attempt.result.status)).length : failures,
    ...(operation?.schemaVersion === 2 ? { attempts: operation.attempts.map((/** @type {any[]} */ entries, /** @type {number} */ index) => ({ slug: results[index].slug,
      attempts: entries.map(attempt => ({ ...attempt,
        result: replayed && attempt.result ? { ...attempt.result, historicalSourceRequestCount: attempt.result.sourceRequestCount, sourceRequestCount: 0 } : attempt.result })) })) } : {}),
    results: replayed ? results.map(result => ({ ...result, historicalSourceRequestCount: result.sourceRequestCount, sourceRequestCount: 0 })) : results };
}

/** @param {Record<string,any>} value @param {string[]} keys */
const exactKeys = (value, keys) => Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const OPERATION_KEYS = ['schemaVersion', 'identity', 'status', 'ownerId', 'createdAtMs', 'deadlineAtMs',
  'completedAtMs', 'currentSlug', 'results', 'reason', 'exitCode'];
const RESULT_KEYS = ['slug', 'status', 'sourceSucceeded', 'sourceRequestCount', 'reason', 'retryAt', 'diagnostics'];
const ATTEMPT_KEYS = ['attempt', 'state', 'reservedAtMs', 'startedAtMs', 'completedAtMs', 'result', 'sourceEpoch', 'retryEligible'];

/** @param {any} result @param {string} slug */
function validSingleResult(result, slug) {
  const normalized = /** @type {Record<string, any>} */ (branchResult(result, slug));
  return isObject(result) && exactKeys(result, RESULT_KEYS) && result.slug === slug &&
    RESULT_KEYS.every(key => key === 'diagnostics' ? JSON.stringify(normalized[key]) === JSON.stringify(result[key]) : normalized[key] === result[key]);
}

/** @param {any} attempt @param {number} index @param {string} slug @param {any} operation @param {number} nowMs */
function validAttempt(attempt, index, slug, operation, nowMs) {
  if (!isObject(attempt) || !exactKeys(attempt, ATTEMPT_KEYS) || attempt.attempt !== index + 1 ||
      !['reserved', 'settled'].includes(attempt.state) || !finiteTime(attempt.reservedAtMs) ||
      attempt.reservedAtMs < operation.createdAtMs || attempt.reservedAtMs > nowMs ||
      !(attempt.startedAtMs === null || finiteTime(attempt.startedAtMs) && attempt.startedAtMs >= attempt.reservedAtMs && attempt.startedAtMs <= nowMs) ||
      !(attempt.sourceEpoch === null || UUID.test(attempt.sourceEpoch)) || typeof attempt.retryEligible !== 'boolean') return false;
  if (attempt.state === 'reserved') return attempt.completedAtMs === null && attempt.result === null &&
    attempt.sourceEpoch === null && !attempt.retryEligible;
  return attempt.startedAtMs !== null && finiteTime(attempt.completedAtMs) && attempt.completedAtMs >= attempt.startedAtMs &&
    attempt.completedAtMs <= nowMs && validSingleResult(attempt.result, slug) &&
    (!attempt.retryEligible || eligibleRetry({ ...attempt.result, retryEligible: true,
      cleanupSucceeded: true, sourceEpoch: attempt.sourceEpoch }, attempt.result));
}

/** @param {any} value @param {string[]} slugs @param {number} nowMs */
function validAttempts(value, slugs, nowMs) {
  if (!Array.isArray(value.attempts) || value.attempts.length !== slugs.length || !Array.isArray(value.retryReservations) ||
      value.retryReservations.length > ACTIONS_MAX_RETRIES || !Number.isSafeInteger(value.retryBudgetSkipped) ||
      value.retryBudgetSkipped < 0 || value.retryBudgetSkipped > 1) return false;
  let retryCount = 0;
  if (!value.attempts.every((/** @type {any[]} */ entries, /** @type {number} */ index) => {
    if (!Array.isArray(entries) || entries.length > 2 || !entries.every((attempt, attemptIndex) =>
      validAttempt(attempt, attemptIndex, slugs[index], value, nowMs))) return false;
    if (entries.length === 2) {
      if (entries[0].state !== 'settled' || !entries[0].retryEligible || entries[1].reservedAtMs < entries[0].completedAtMs) return false;
      retryCount++;
      const reservation = value.retryReservations.find((/** @type {any} */ item) => item?.slug === slugs[index]);
      if (!reservation || reservation.reservedAtMs !== entries[1].reservedAtMs || reservation.sent !== (entries[1].startedAtMs !== null)) return false;
    }
    return JSON.stringify(aggregateAttempts(slugs[index], entries)) === JSON.stringify(value.results[index]);
  })) return false;
  return retryCount === value.retryReservations.length && new Set(value.retryReservations.map((/** @type {any} */ item) => item?.slug)).size === retryCount &&
    value.retryReservations.every((/** @type {any} */ item) => isObject(item) && exactKeys(item, ['slug', 'reservedAtMs', 'sent']) &&
      slugs.includes(item.slug) && finiteTime(item.reservedAtMs) && typeof item.sent === 'boolean');
}

/** A pending record is an unused intent, not a resumable collection result.
 * @param {any} value @param {any} identity @param {string[]} slugs @param {number} nowMs
 */
function validOperation(value, identity, slugs, nowMs) {
  return isObject(value) && [1, 2].includes(value.schemaVersion) && JSON.stringify(value.identity) === JSON.stringify(identity) &&
    exactKeys(value, value.schemaVersion === 1 ? OPERATION_KEYS : [...OPERATION_KEYS, 'attempts', 'retryReservations', 'retryBudgetSkipped']) && finiteTime(nowMs) &&
    ['pending', 'running', 'complete', 'stopped', 'abandoned'].includes(value.status) &&
    (value.ownerId === null || typeof value.ownerId === 'string' && UUID.test(value.ownerId)) &&
    finiteTime(value.createdAtMs) && value.createdAtMs <= nowMs && finiteTime(value.deadlineAtMs) &&
    // Existing operations retain their original deadline, including pending
    // intents. Only v2 writers create the new 15-minute budget; v1 used 12.
    (value.deadlineAtMs === value.createdAtMs + LEGACY_ACTIONS_BUDGET_MS ||
      value.schemaVersion === 2 && value.deadlineAtMs === value.createdAtMs + ACTIONS_BUDGET_MS) && Array.isArray(value.results) &&
    value.results.length === slugs.length && value.results.every((/** @type {any} */ result, /** @type {number} */ index) => {
      return value.schemaVersion === 1 ? validSingleResult(result, slugs[index])
        : isObject(result) && exactKeys(result, RESULT_KEYS) && result.slug === slugs[index];
    }) && (value.schemaVersion === 1 || validAttempts(value, slugs, nowMs)) &&
    (value.currentSlug === null || slugs.includes(value.currentSlug)) &&
    (value.status === 'pending' ? value.ownerId === null && value.currentSlug === null && value.exitCode === null &&
      value.completedAtMs === null && value.reason === null && value.results.every((/** @type {any} */ result) =>
        result.status === 'not_attempted' && result.sourceSucceeded === false && result.sourceRequestCount === 0 &&
        result.reason === null && result.retryAt === null && result.diagnostics.length === 0) &&
        (value.schemaVersion === 1 || value.attempts.every((/** @type {any[]} */ entries) => entries.length === 0) && value.retryReservations.length === 0 && value.retryBudgetSkipped === 0)
      : value.status === 'running' ? UUID.test(value.ownerId) && value.exitCode === null &&
        value.completedAtMs === null && value.reason === null
        : finiteTime(value.completedAtMs) && value.completedAtMs >= value.createdAtMs && value.completedAtMs <= nowMs &&
          (value.status === 'complete' ? UUID.test(value.ownerId) && value.currentSlug === null && value.reason === null && value.exitCode === 0 &&
            value.results.every((/** @type {any} */ result) => ['cache_hit', 'published'].includes(result.status))
            : value.status === 'stopped' ? UUID.test(value.ownerId) && value.currentSlug === null &&
              typeof value.reason === 'string' && SAFE_REASONS.has(value.reason) && [1, 2, 3].includes(value.exitCode)
              : value.reason === 'unknown_outcome' && value.exitCode === 3));
}

/** @param {any} value @param {number} nowMs */
function validJob(value, nowMs) {
  return isObject(value) && value.schemaVersion === 1 && typeof value.operationKey === 'string' &&
    exactKeys(value, ['schemaVersion', 'operationKey', 'ownerId', 'status', 'deadlineAtMs']) &&
    /^exchange-rates-1965\/actions\/operations\/[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}\/[1-9][0-9]{0,19}$/.test(value.operationKey) &&
    typeof value.ownerId === 'string' && UUID.test(value.ownerId) && finiteTime(nowMs) &&
    finiteTime(value.deadlineAtMs) && value.deadlineAtMs <= nowMs + ACTIONS_BUDGET_MS &&
    ['running', 'complete', 'stopped', 'abandoned'].includes(value.status);
}

/** Durable invocation ledger and bounded serial collector. The caller supplies a reviewed
 * branch collector and its target/source stores; this module never opens a network client.
 * @param {{store:any,repository:string,runId:string,commit:string,controlVersion:string,target:any,mode:'publish-all-python',scope:'all',
 * collectorImpl:(input:any)=>Promise<any>,cacheCollectorImpl?:(input:any)=>Promise<any>,signal?:AbortSignal,nowImpl?:()=>number,randomUUIDImpl?:()=>string,
 * randomImpl?:()=>number,sleepImpl?:(ms:number,signal:AbortSignal)=>Promise<void>,branchOrder?:string[],
 * retryCheckImpl?:(input:any)=>Promise<{ok:boolean,reason?:string,retryAtMs?:number|null}>}} input
 */
export async function runActionsCollector(input) {
  const identity = identityFor(input);
  if (!identity || typeof input.collectorImpl !== 'function' || !input.store) return summarize(null, [], { reason: 'invalid_configuration', exitCode: 2 });
  let slugs;
  try { slugs = actionsSlugs(); } catch { return summarize(identity, [], { reason: 'invalid_configuration', exitCode: 2 }); }
  const order = input.branchOrder ?? slugs;
  if (!Array.isArray(order) || order.length !== slugs.length || new Set(order).size !== slugs.length ||
      !order.every(slug => slugs.includes(slug))) return summarize(identity, [], { reason: 'invalid_configuration', exitCode: 2 });
  const { store, collectorImpl, nowImpl = Date.now, randomUUIDImpl = randomUUID, randomImpl = Math.random,
    sleepImpl = async (ms, signal) => { await delay(ms, undefined, { signal }); } } = input;
  const operationKey = actionsOperationKey(identity.repository, identity.runId);
  const operationId = `${identity.repository}/${identity.runId}`;
  /** @type {any[]} */
  let results = slugs.map(slug => untouched(slug));
  /** @type {any} */
  let entry = null;
  /** @type {any} */
  let jobEntry = null;
  /** @type {any} */
  let operation = null;
  /** @type {string|null} */
  let ownerId = null;
  const budgetController = new AbortController();
  const signal = input.signal ? AbortSignal.any([input.signal, budgetController.signal]) : budgetController.signal;
  let timeoutId;
  /** @param {number} [budget] @param {string} [expectedSlug] */
  const owns = async (budget = 0, expectedSlug) => {
    if (signal.aborted || !operation || nowImpl() + budget >= operation.deadlineAtMs) return false;
    const current = await readEntry(store, operationKey);
    const currentJob = await readEntry(store, ACTIONS_JOB_KEY);
    const checkedAtMs = nowImpl();
    return !signal.aborted && checkedAtMs + budget < operation.deadlineAtMs &&
      validOperation(current?.data, identity, slugs, checkedAtMs) && validJob(currentJob?.data, checkedAtMs) &&
      current.data.status === 'running' && current.data.ownerId === ownerId &&
      JSON.stringify(current.data.identity) === JSON.stringify(identity) && current.data.deadlineAtMs === operation.deadlineAtMs &&
      (expectedSlug === undefined || current.data.currentSlug === expectedSlug) &&
      currentJob.data.status === 'running' && currentJob.data.operationKey === operationKey &&
      currentJob.data.ownerId === ownerId && currentJob.data.deadlineAtMs === operation.deadlineAtMs;
  };
  /** @param {any} updated */
  const persistOperation = async updated => {
    const write = await conditionalSetJSON(store, operationKey, updated, entry);
    if (!write.modified || !write.etag) throw new Error('lease_lost');
    operation = updated;
    entry = { data: operation, etag: write.etag };
  };
  /** @param {string|null} reason @param {number} exitCode */
  const finish = async (reason, exitCode) => {
    if (jobEntry) {
      const job = { ...jobEntry.data, status: exitCode === 0 ? 'complete' : 'stopped' };
      try {
        const write = await conditionalSetJSON(store, ACTIONS_JOB_KEY, job, jobEntry);
        if (!write.modified) { reason = 'lease_lost'; exitCode = 1; }
        else jobEntry = null;
      } catch { reason = 'storage_unavailable'; exitCode = 1; }
    }
    await persistOperation({ ...operation, results, currentSlug: null, status: exitCode === 0 ? 'complete' : 'stopped',
      completedAtMs: nowImpl(), reason, exitCode });
    return summarize(identity, results, { reason, exitCode, operation });
  };
  try {
    if (signal.aborted) return summarize(identity, results, { reason: 'aborted', exitCode: 1 });
    entry = await readEntry(store, operationKey);
    if (!entry) {
      const createdAtMs = nowImpl();
      if (!finiteTime(createdAtMs) || !finiteTime(createdAtMs + ACTIONS_BUDGET_MS)) return summarize(identity, results, { reason: 'invalid_configuration', exitCode: 2 });
      const pending = { schemaVersion: 2, identity, status: 'pending', ownerId: null, createdAtMs,
        deadlineAtMs: createdAtMs + ACTIONS_BUDGET_MS, completedAtMs: null, currentSlug: null, results, reason: null, exitCode: null,
        attempts: slugs.map(() => []), retryReservations: [], retryBudgetSkipped: 0 };
      const write = await conditionalSetJSON(store, operationKey, pending, null);
      entry = write.modified ? { data: pending, etag: write.etag } : await readEntry(store, operationKey);
    }
    if (!entry || !validOperation(entry.data, identity, slugs, nowImpl())) return summarize(identity, results, { reason: 'operation_conflict', exitCode: 2 });
    operation = entry.data;
    results = operation.results.map((/** @type {any} */ result) => ({ ...result }));
    if (['complete', 'stopped'].includes(operation.status)) {
      return summarize(identity, results, { reason: operation.reason === null ? null : safeReason(operation.reason),
        exitCode: [0, 1, 2, 3].includes(operation.exitCode) ? operation.exitCode : 1, replayed: true, operation });
    }
    if (operation.status === 'abandoned') return summarize(identity, results, { reason: 'operation_abandoned', exitCode: 3, replayed: true, operation });
    if (operation.deadlineAtMs <= nowImpl()) {
      await persistOperation({ ...operation, status: 'abandoned', completedAtMs: nowImpl(), reason: 'unknown_outcome', exitCode: 3 });
      return summarize(identity, results, { reason: 'operation_abandoned', exitCode: 3, replayed: true, operation });
    }
    if (operation.status === 'running') return summarize(identity, results, { reason: 'busy', exitCode: 3, replayed: true, operation });
    ownerId = randomUUIDImpl();
    if (!UUID.test(ownerId)) return summarize(identity, results, { reason: 'invalid_configuration', exitCode: 2 });
    const claimed = { ...operation, ownerId, status: 'running' };
    const write = await conditionalSetJSON(store, operationKey, claimed, entry);
    if (!write.modified || !write.etag) return summarize(identity, results, { reason: 'busy', exitCode: 3 });
    operation = claimed;
    entry = { data: claimed, etag: write.etag };

    const oldJob = await readEntry(store, ACTIONS_JOB_KEY);
    if (oldJob && !validJob(oldJob.data, nowImpl())) return await finish('invalid_operation', 1);
    if (oldJob?.data.status === 'running' && oldJob.data.deadlineAtMs > nowImpl()) return await finish('busy', 3);
    if (oldJob?.data.status === 'running') {
      const oldOperation = await readEntry(store, oldJob.data.operationKey);
      const oldIdentity = identityFor(oldOperation?.data?.identity ?? {});
      if (!oldOperation || !oldIdentity || !validOperation(oldOperation.data, oldIdentity, actionsSlugs(), nowImpl()) ||
          oldOperation.data.ownerId !== oldJob.data.ownerId || !['running', 'complete', 'stopped', 'abandoned'].includes(oldOperation.data.status)) {
        return await finish('invalid_operation', 1);
      }
      if (oldOperation.data.status === 'running') {
        const abandoned = await conditionalSetJSON(store, oldJob.data.operationKey,
          { ...oldOperation.data, status: 'abandoned', completedAtMs: nowImpl(), reason: 'unknown_outcome', exitCode: 3 }, oldOperation);
        if (!abandoned.modified) return await finish('busy', 3);
      }
    }
    const job = { schemaVersion: 1, operationKey, ownerId, status: 'running', deadlineAtMs: operation.deadlineAtMs };
    const jobWrite = await conditionalSetJSON(store, ACTIONS_JOB_KEY, job, oldJob);
    if (!jobWrite.modified || !jobWrite.etag) return await finish('busy', 3);
    jobEntry = { data: job, etag: jobWrite.etag };
    timeoutId = setTimeout(() => budgetController.abort('deadline'), Math.max(0, operation.deadlineAtMs - nowImpl()));

    const admissionBudget = ACTIONS_ATTEMPT_BUDGET_MS + ACTIONS_FINALIZE_BUDGET_MS;
    const cacheAdmissionBudget = ACTIONS_CACHE_BUDGET_MS + ACTIONS_FINALIZE_BUDGET_MS;
    const hasCacheCollector = typeof input.cacheCollectorImpl === 'function';
    let cacheOnly = false;
    const stoppedReason = (budget = admissionBudget) => signal.aborted && !budgetController.signal.aborted ? 'aborted'
      : nowImpl() + budget >= operation.deadlineAtMs ? 'deadline' : 'lease_lost';
    /** A smaller read-only admission never follows ownership failure alone.
     * Revalidate the same operation/job with the cache budget before proceeding.
     * Once selected, cache-only completion cannot resume source work.
     * @param {string} [slug]
     */
    const admitFirstAttempt = async slug => {
      if (!cacheOnly && hasCacheCollector && nowImpl() + admissionBudget >= operation.deadlineAtMs) cacheOnly = true;
      if (await owns(cacheOnly ? cacheAdmissionBudget : admissionBudget, slug)) return true;
      if (!cacheOnly && hasCacheCollector && nowImpl() + admissionBudget >= operation.deadlineAtMs) {
        cacheOnly = true;
        return owns(cacheAdmissionBudget, slug);
      }
      return false;
    };
    const jitter = () => {
      const value = randomImpl();
      return Math.floor(Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0)) * 5_000);
    };
    for (let orderIndex = 0; orderIndex < order.length; orderIndex++) {
      const slug = order[orderIndex], index = slugs.indexOf(slug);
      if (!await admitFirstAttempt()) return await finish(stoppedReason(cacheOnly ? cacheAdmissionBudget : admissionBudget), 1);
      let attempt = 1;
      while (attempt <= 2) {
        const reservedAtMs = nowImpl();
        if (operation.schemaVersion === 2) {
          const attempts = operation.attempts.map((/** @type {any[]} */ entries) => [...entries]);
          attempts[index].push({ attempt, state: 'reserved', reservedAtMs, startedAtMs: null, completedAtMs: null,
            result: null, sourceEpoch: null, retryEligible: false });
          const retryReservations = attempt === 2
            ? [...operation.retryReservations, { slug, reservedAtMs, sent: false }] : operation.retryReservations;
          // Persist both the retry reservation and the prior settled attempt
          // before waiting or making another source call. An interrupted
          // reservation remains non-resumable with the original operation.
          await persistOperation({ ...operation, currentSlug: slug, results, attempts, retryReservations });
        } else await persistOperation({ ...operation, currentSlug: slug, results });

        if (attempt === 2) {
          const retryCheckImpl = input.retryCheckImpl;
          if (typeof retryCheckImpl !== 'function') return await finish('invalid_configuration', 1);
          const previous = operation.attempts[index][0];
          const checkInput = { slug, sourceEpoch: previous.sourceEpoch, retryAt: previous.result.retryAt,
            signal, deadlineAtMs: operation.deadlineAtMs };
          const check = await retryCheckImpl(checkInput);
          if (!check?.ok) return await finish(safeReason(check?.reason), 1);
          const retryAtMs = Math.max(nowImpl(), Date.parse(previous.result.retryAt ?? '') || 0, check.retryAtMs ?? 0);
          if (!finiteTime(retryAtMs)) return await finish('invalid_result', 1);
          const waitMs = retryAtMs - nowImpl() + jitter();
          if (waitMs > ACTIONS_MAX_RETRY_WAIT_MS || !await owns(waitMs + admissionBudget, slug)) {
            await persistOperation({ ...operation, retryBudgetSkipped: 1 });
            return await finish('deadline', 1);
          }
          if (waitMs > 0) await sleepImpl(waitMs, signal);
          if (!await owns(admissionBudget, slug)) {
            await persistOperation({ ...operation, retryBudgetSkipped: 1 });
            return await finish(stoppedReason(), 1);
          }
          const ready = await retryCheckImpl(checkInput);
          if (!ready?.ok) return await finish(safeReason(ready?.reason), 1);
          if (ready.retryAtMs != null && ready.retryAtMs > nowImpl()) return await finish('cooldown', 1);
        }

        if (attempt === 1 ? !await admitFirstAttempt(slug) : !await owns(admissionBudget, slug)) {
          return await finish(stoppedReason(cacheOnly ? cacheAdmissionBudget : admissionBudget), 1);
        }
        const startedAtMs = nowImpl();
        const attemptDeadlineAtMs = Math.min(operation.deadlineAtMs - ACTIONS_FINALIZE_BUDGET_MS,
          startedAtMs + (cacheOnly ? ACTIONS_CACHE_BUDGET_MS : ACTIONS_ATTEMPT_BUDGET_MS));
        if (operation.schemaVersion === 2) {
          const attempts = operation.attempts.map((/** @type {any[]} */ entries) => [...entries]);
          attempts[index][attempt - 1] = { ...attempts[index][attempt - 1], startedAtMs };
          const retryReservations = operation.retryReservations.map((/** @type {any} */ reservation) => reservation.slug === slug
            ? { ...reservation, sent: true } : reservation);
          await persistOperation({ ...operation, attempts, retryReservations });
        }
        const attemptController = new AbortController();
        const attemptSignal = AbortSignal.any([signal, attemptController.signal]);
        /** @type {(value:any)=>void} */
        let stopCache = () => {};
        const cacheStopped = new Promise(resolve => { stopCache = resolve; });
        const cacheAbort = () => stopCache(untouched(slug, signal.aborted && !budgetController.signal.aborted ? 'cancelled' : 'deadline'));
        if (cacheOnly) {
          attemptSignal.addEventListener('abort', cacheAbort, { once: true });
          // Cancellation can arrive during the awaited start-record write,
          // before this listener exists. Do not wait for another abort event.
          if (attemptSignal.aborted) cacheAbort();
        }
        const attemptTimer = setTimeout(() => attemptController.abort('deadline'), Math.max(0, attemptDeadlineAtMs - nowImpl()));
        /** @type {any} */
        let observed = null;
        /** @type {any} */
        let invalidCacheEvidence = null;
        let invalidCacheTelemetry = false, acceptingResult = true;
        let returned, collectorThrew = false;
        try {
          const collect = cacheOnly ? input.cacheCollectorImpl : collectorImpl;
          if (typeof collect !== 'function') throw new Error('invalid_configuration');
          const work = collect({ slug, signal: attemptSignal, attempt, attemptDeadlineAtMs, cacheOnly,
            deadlineAtMs: operation.deadlineAtMs, operationId, operationKey, ownerId,
            beforeSource: async (budget = SOURCE_START_BUDGET_MS) => {
              if (cacheOnly || attemptSignal.aborted || nowImpl() + budget >= attemptDeadlineAtMs ||
                  !await owns(budget + ACTIONS_FINALIZE_BUDGET_MS, slug)) return false;
              // Ownership checks read remote state. That wait can consume the
              // attempt's remaining budget even while the whole round is live.
              return !attemptSignal.aborted && nowImpl() + budget < attemptDeadlineAtMs;
            },
            beforePublish: async () => {
              if (attemptSignal.aborted || nowImpl() >= attemptDeadlineAtMs ||
                  !await owns(ACTIONS_FINALIZE_BUDGET_MS, slug)) return false;
              return !attemptSignal.aborted && nowImpl() < attemptDeadlineAtMs;
            },
            canContinue: () => !attemptSignal.aborted && nowImpl() < attemptDeadlineAtMs,
            onResult: (/** @type {any} */ result) => {
              if (!acceptingResult) return;
              if (cacheOnly && !isCacheOnlyResult(result)) {
                invalidCacheTelemetry = true;
                invalidCacheEvidence ??= result;
              }
              observed = result;
            } });
          returned = cacheOnly ? await Promise.race([work, cacheStopped]) : await work;
        } catch {
          collectorThrew = true;
          observed ??= { status: 'source_unknown', sourceSucceeded: false, sourceRequestCount: 0,
            reason: attemptSignal.aborted ? 'aborted' : 'unknown_outcome' };
        } finally {
          acceptingResult = false;
          clearTimeout(attemptTimer);
          attemptSignal.removeEventListener('abort', cacheAbort);
        }
        const invalidCacheReturn = cacheOnly && !isCacheOnlyResult(returned);
        let normalized = cacheOnly && (invalidCacheTelemetry || invalidCacheReturn)
          ? invalidCacheResult(invalidCacheTelemetry ? invalidCacheEvidence : returned, slug)
          : branchResult(observed ?? returned, slug);
        if (cacheOnly && !invalidCacheTelemetry && !invalidCacheReturn &&
            (attemptSignal.aborted || nowImpl() >= attemptDeadlineAtMs)) {
          normalized = untouched(slug, signal.aborted && !budgetController.signal.aborted ? 'cancelled' : 'deadline');
        }
        if (operation.schemaVersion === 2) {
          const attempts = operation.attempts.map((/** @type {any[]} */ entries) => [...entries]);
          const raw = observed ?? returned;
          attempts[index][attempt - 1] = { ...attempts[index][attempt - 1], state: 'settled',
            completedAtMs: nowImpl(), result: normalized,
            sourceEpoch: UUID.test(raw?.sourceEpoch ?? '') ? raw.sourceEpoch : null,
            retryEligible: !cacheOnly && !collectorThrew && !attemptSignal.aborted && eligibleRetry(raw, normalized) };
          results = results.map((result, resultIndex) => resultIndex === index ? aggregateAttempts(slug, attempts[index]) : result);
          await persistOperation({ ...operation, currentSlug: null, results, attempts });
        } else {
          results = results.map((result, resultIndex) => resultIndex === index ? normalized : result);
          await persistOperation({ ...operation, currentSlug: null, results });
        }
        const result = results[index];
        if (collectorThrew) return await finish(signal.aborted ? 'aborted' : 'unknown_outcome', 1);
        if (attemptSignal.aborted || cacheOnly && nowImpl() >= attemptDeadlineAtMs) return await finish(normalized.status === 'not_attempted' &&
          normalized.sourceRequestCount === 0 && normalized.reason === 'cancelled'
          ? 'cancelled' : signal.aborted ? 'aborted' : 'deadline', 1);
        if (['cache_hit', 'published'].includes(result.status)) break;
        const retryEligible = operation.schemaVersion === 2 && attempt === 1 &&
          operation.attempts[index][0].retryEligible && typeof input.retryCheckImpl === 'function' &&
          operation.retryReservations.length < ACTIONS_MAX_RETRIES;
        if (retryEligible) { attempt++; continue; }
        const sourceStarted = results.some(item => item.sourceRequestCount > 0 || item.status === 'source_unknown');
        return await finish(result.reason ?? 'unavailable', result.status === 'not_attempted' && !sourceStarted && SKIP_REASONS.has(result.reason) ? 3 : 1);
      }
      const result = results[index];
      if (signal.aborted || nowImpl() >= operation.deadlineAtMs) return await finish(signal.aborted && !budgetController.signal.aborted ? 'aborted' : 'deadline', 1);
      if (orderIndex + 1 < order.length && result.sourceRequestCount > 0) {
        const random = randomImpl();
        const ms = 2_000 + Math.floor(Math.max(0, Math.min(1, Number.isFinite(random) ? random : 0)) * 3_000);
        if (nowImpl() + ms + (hasCacheCollector ? cacheAdmissionBudget : admissionBudget) >= operation.deadlineAtMs) return await finish('deadline', 1);
        await sleepImpl(ms, signal);
      }
    }
    if (!await owns()) return await finish(signal.aborted ? 'aborted' : 'lease_lost', 1);
    return await finish(null, 0);
  } catch {
    // Never propagate storage, callback, signal or transport exception messages.
    const reason = signal.aborted ? 'aborted' : 'storage_unavailable';
    // A failed settlement CAS leaves its reserved attempt uncertain. Never
    // manufacture a terminal record by combining uncommitted results with the
    // older attempt history; the original running operation stays closed.
    if (operation?.status === 'running' && operation.ownerId === ownerId && entry &&
        JSON.stringify(operation.results) === JSON.stringify(results)) {
      try { return await finish(reason, 1); } catch { /* Unknown writes stay closed for inspection. */ }
    }
    return summarize(identity, results, { reason, exitCode: 1, operation });
  } finally {
    clearTimeout(timeoutId);
  }
}
