// Retired Netlify collector binding, retained to fence immutable old deployments.
// Actions must stop if this historical producer is ever enabled again.

export const NETLIFY_CONTROL_KEY = 'exchange-rates-1965/netlify/control';
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const HEX64 = /^[a-f0-9]{64}$/;
const DEPLOY = /^[a-f0-9]{24}$/;
/** @param {any} value @param {string[]} keys */
const exact = (value, keys) => value !== null && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));

/** Server-only binding. Its HMAC key must never enter a public response or log.
 * @param {any} value
 */
export function validNetlifyControl(value) {
  return exact(value, ['schemaVersion', 'enabled', 'bindingVersion', 'quoteControlVersion', 'deployID', 'commit', 'branch', 'context', 'hmacKey', 'changedAt']) &&
    value.schemaVersion === 1 && typeof value.enabled === 'boolean' && UUID.test(value.bindingVersion) &&
    UUID.test(value.quoteControlVersion) && DEPLOY.test(value.deployID) && /^[a-f0-9]{40}$/.test(value.commit) &&
    typeof value.branch === 'string' && /^[A-Za-z0-9_./-]{1,255}$/.test(value.branch) &&
    ['production', 'deploy-preview'].includes(value.context) && (value.context !== 'production' || value.branch === 'main') &&
    HEX64.test(value.hmacKey) && typeof value.changedAt === 'string' && Number.isFinite(Date.parse(value.changedAt));
}
