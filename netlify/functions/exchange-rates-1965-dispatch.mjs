import { dispatchExchangeRates1965 } from './_shared/exchange-rates-1965-dispatch.mjs';

/** Netlify blocks public URL invocation for Scheduled Functions. Authenticated
 * Run now invocations still pass the same production/site/time/enable guards.
 * https://docs.netlify.com/build/functions/scheduled-functions/
 * @param {Request} request @param {any} context
 */
export default async function exchangeRates1965Dispatch(request, context) {
  const result = await dispatchExchangeRates1965({ context });
  const message = JSON.stringify({ event: 'exchange_rates_1965_dispatch', ...result });
  if (result.outcome !== 'failed') {
    console.log(message);
    return;
  }
  console.error(message);
  // Missing credentials and explicit 4xx rejections never enqueue a workflow;
  // surface those failures in Netlify. A timeout, network error or 5xx may happen
  // after acceptance, so log those failures without inducing an automatic retry.
  if (result.reason === 'invalid_credentials' ||
      (typeof result.httpStatus === 'number' && result.httpStatus >= 400 && result.httpStatus < 500)) {
    throw new Error('exchange_rates_1965_dispatch_rejected');
  }
}

export const config = { schedule: '7,37 1-15 * * *' };
