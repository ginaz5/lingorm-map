// Dispatch only: this module must never import rate collectors or Blob storage.
export const DISPATCH_SITE_ID = 'b5ac142c-7e21-4910-90f7-1719a9d90d5d';
export const DISPATCH_URL = 'https://api.github.com/repos/ginaz5/lingorm-map/actions/workflows/exchange-rates-1965.yml/dispatches';
export const DISPATCH_TIMEOUT_MS = 8_000;

/** Dispatch one fixed production job. An ambiguous POST is never retried here:
 * the workflow's concurrency and current-half-hour cache handle duplicate runs.
 * The dedicated fine-grained token is a production-only secret. Prefer Functions
 * scope; plans without granular scopes need approval for their default scopes.
 * @param {{env?:Record<string,string|undefined>,context?:any,fetchImpl?:typeof fetch,nowImpl?:()=>number}} input
 */
export async function dispatchExchangeRates1965({ env = process.env, context, fetchImpl = fetch, nowImpl = Date.now } = {}) {
  if (env.EXCHANGE_RATES_1965_DISPATCH_ENABLED !== 'true') return { outcome: 'skipped', reason: 'disabled' };
  if (env.NETLIFY_DEV !== undefined || context?.site?.id !== DISPATCH_SITE_ID || context?.deploy?.context !== 'production') {
    return { outcome: 'skipped', reason: 'invalid_runtime' };
  }
  const now = nowImpl();
  if (!Number.isFinite(now)) return { outcome: 'skipped', reason: 'invalid_clock' };
  const hour = new Date(now).getUTCHours();
  if (!Number.isFinite(hour)) return { outcome: 'skipped', reason: 'invalid_clock' };
  // Recheck actual invocation time; a delayed trigger must not run overnight.
  if (hour < 1 || hour >= 16) return { outcome: 'skipped', reason: 'outside_schedule' };
  const token = env.EXCHANGE_RATES_1965_GITHUB_TOKEN;
  if (typeof token !== 'string' || !token || token.length > 4_096 || /[^\x21-\x7e]/.test(token)) {
    return { outcome: 'failed', reason: 'invalid_credentials' };
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), DISPATCH_TIMEOUT_MS);
  try {
    const response = await fetchImpl(DISPATCH_URL, {
      method: 'POST', redirect: 'error', credentials: 'omit', cache: 'no-store', signal: controller.signal,
      headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json', 'X-GitHub-Api-Version': '2022-11-28' },
      body: JSON.stringify({ ref: 'main', inputs: { action: 'publish-all-python', target: 'production', scheduled: 'true' } }),
    });
    // The pinned API version returns 204. Never read or expose response bodies.
    if (response.status === 204) return { outcome: 'dispatched', reason: null, httpStatus: 204 };
    const reason = [401, 403].includes(response.status) ? 'authorization_failed'
      : response.status === 429 ? 'rate_limited' : 'http_error';
    return { outcome: 'failed', reason, httpStatus: response.status };
  } catch {
    // A timeout/network error can occur after GitHub accepted the POST.
    return { outcome: 'failed', reason: controller.signal.aborted ? 'dispatch_timeout' : 'dispatch_unknown' };
  } finally {
    clearTimeout(timeout);
  }
}
