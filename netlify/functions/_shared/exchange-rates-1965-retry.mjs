/** Evidence shared by the private collector and the durable Actions reader.
 * This grants no retry by itself: cleanup, ownership, control, cooldown and
 * budget checks still belong to their existing callers.
 * @param {unknown} diagnostics @param {number} sourceRequestCount
 */
export function hasRetryableSourceFailure(diagnostics, sourceRequestCount) {
  if (!Number.isSafeInteger(sourceRequestCount) || sourceRequestCount < 1 || sourceRequestCount > 3 ||
      !Array.isArray(diagnostics) || diagnostics.length === 0 ||
      diagnostics.some(entry => entry === null || typeof entry !== 'object' ||
        entry.challenge === true || entry.cfMitigated === 'challenge' || entry.status === 403 || entry.status === 429)) return false;
  const last = diagnostics.at(-1);
  // Preserve the existing rate timeout policy. The headers phase is recorded
  // only from private Python transport evidence, not a generic error string.
  if (last.stage === 'rate' && last.status === null && last.reason === 'timeout' && last.timeoutPhase === 'headers') return true;
  // A rejected short-lived token never authorizes a rate POST. At most one
  // earlier token timeout may have been recovered by this HTTP 200 response.
  // Remaining seconds are floored: zero can mean a still-live subsecond token;
  // expired tokens have their own non-retryable classification.
  return sourceRequestCount === diagnostics.length && diagnostics.length <= 2 &&
    last.stage === 'token' && last.status === 200 && last.reason === 'near_expiry_token' &&
    Number.isSafeInteger(last.tokenRemainingSeconds) && last.tokenRemainingSeconds >= 0 && last.tokenRemainingSeconds <= 30 &&
    last.timeoutPhase === undefined && diagnostics.slice(0, -1).every(entry =>
      entry.stage === 'token' && entry.status === null && entry.reason === 'timeout' && entry.timeoutPhase === 'headers');
}
