import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import FIXTURE from './fixtures/superrich1965/exchange-rate-00.json' with { type: 'json' };
import { parseActionsArgs, runActionsCommand } from '../scripts/exchange-rates-1965-actions.mjs';
import { openActionsTarget, resolveActionsTarget, PROJECT_SITE_ID, PRODUCTION_COMMIT_ENV } from '../netlify/functions/_shared/exchange-rates-1965-actions-target.mjs';
import { EXCHANGE_KEYS, createControl } from '../netlify/functions/_shared/exchange-rates-1965-contract.mjs';
import { SOURCE_GUARD_KEY, bootstrapSourceGuard, setSourceGuardPaused } from '../netlify/functions/_shared/exchange-rates-1965-source-guard.mjs';
import { branchCacheKey } from '../netlify/functions/_shared/exchange-rates-1965-branch-cache.mjs';
import { queryBranchRates } from '../netlify/functions/_shared/exchange-rates-1965-on-demand.mjs';
import { FakeBlobStore, uuid } from './helpers/exchange-rates-store.mjs';
import { NETLIFY_CONTROL_KEY } from '../netlify/functions/_shared/exchange-rates-1965-netlify.mjs';
import { ORANGE_BRANCHES } from '../src/data/exchange-rates-1965-branch.js';
import { recordTransportTimeout } from '../netlify/functions/_shared/exchange-rates-1965-source-telemetry.mjs';

const SHA = 'a'.repeat(40), DEPLOY_SHA = 'b'.repeat(40), DEPLOY = '1'.repeat(24);
const START = Date.parse('2026-10-22T01:00:00Z');
const FIRST_SLUG = Object.keys(ORANGE_BRANCHES)[0];
const ENV = { GITHUB_ACTIONS: 'true', GITHUB_REPOSITORY: 'ginaz5/lingorm-map', GITHUB_RUN_ID: '5678',
  GITHUB_SHA: SHA, GITHUB_REF: 'refs/heads/main', GITHUB_EVENT_NAME: 'workflow_dispatch' };
const SCHEDULE_ENV = { ...ENV, GITHUB_EVENT_NAME: 'schedule', EXCHANGE_RATES_1965_SCHEDULE_ENABLED: 'true' };
const policy = { kind: 'production', branch: 'main', commitPolicy: 'environment-reviewed', context: 'production' };
const config = { schemaVersion: 1, siteID: PROJECT_SITE_ID, targets: { production: policy,
  'preview-reviewed': { kind: 'preview', branch: 'codex/test', commit: SHA, context: 'deploy-preview', deployID: DEPLOY } } };

async function harness(t, startMs = START) {
  t.mock.method(console, 'info', () => {});
  const store = new FakeBlobStore(), sourceGuardStore = new FakeBlobStore();
  store.seed(EXCHANGE_KEYS.control, createControl({ enabled: true, nowMs: START - 1000, controlVersion: uuid(1), updatedBy: 'manual' }));
  await bootstrapSourceGuard({ store: sourceGuardStore, legacyBreakers: [null], legacyReviewed: true, nowMs: START - 1000, randomUUIDImpl: () => uuid(2) });
  await setSourceGuardPaused({ store: sourceGuardStore, paused: false, nowMs: START - 1000 });
  let now = startMs, sequence = 10;
  const h = { store, sourceGuardStore, http: [], verified: 0, verify: () => true };
  h.input = { env: { ...ENV }, nowImpl: () => now, randomUUIDImpl: () => uuid(sequence++), randomImpl: () => 0,
    sleepImpl: async ms => { now += ms; },
    openTargetImpl: async () => ({ store, sourceGuardStore,
      target: { alias: 'production', kind: 'production', siteID: PROJECT_SITE_ID, branch: 'main', commit: DEPLOY_SHA, context: 'production' },
      metadata: { id: DEPLOY }, verifyCurrent: async () => { h.verified++; return h.verify(h.verified); } }),
    fetchImpl: async () => assert.fail('Node source transport must not run'),
    pythonFetchImpl: async (url, options) => { h.http.push({ url, options }); return Response.json(String(url).includes('oauth2/callback')
      ? { accessToken: 'PRIVATE_TEST_TOKEN', expires_in: 3600 } : FIXTURE); },
  };
  h.run = (mode = 'publish-all-python') => runActionsCommand([mode, '--target', 'production'], h.input);
  return h;
}

test('an enabled Netlify collector blocks GitHub source work while allowing read-only inspect', async t => {
  const h = await harness(t);
  h.store.seed(NETLIFY_CONTROL_KEY, { schemaVersion: 1, enabled: true, bindingVersion: uuid(3),
    quoteControlVersion: uuid(1), deployID: DEPLOY, commit: DEPLOY_SHA, branch: 'main', context: 'production',
    hmacKey: '1'.repeat(64), changedAt: new Date(START).toISOString() });
  const result = await h.run('publish-all-python');
  assert.equal(result.exitCode, 3);
  assert.equal(result.summary.reason, 'netlify_collector_active');
  assert.equal(h.http.length, 0);
  assert.equal((await h.run('inspect')).summary.outcome, 'inspected');
  assert.equal(h.http.length, 0);
});

test('Actions preserves the disabled binding that protects immutable legacy Netlify deployments', async t => {
  const h = await harness(t);
  const binding = { schemaVersion: 1, enabled: false, bindingVersion: uuid(3),
    quoteControlVersion: uuid(1), deployID: DEPLOY, commit: DEPLOY_SHA, branch: 'main', context: 'production',
    hmacKey: '1'.repeat(64), changedAt: new Date(START).toISOString() };
  h.store.seed(NETLIFY_CONTROL_KEY, binding);
  const result = await h.run();
  assert.equal(result.exitCode, 0);
  assert.equal(result.summary.published, 38);
  assert.equal(result.summary.sourceRequestCount, 39);
  assert.deepEqual(h.store.entries.get(NETLIFY_CONTROL_KEY).data, binding);
});

test('a malformed legacy Netlify binding prevents Actions source work', async t => {
  const h = await harness(t);
  h.store.seed(NETLIFY_CONTROL_KEY, { enabled: false });
  const result = await h.run();
  assert.equal(result.exitCode, 2);
  assert.equal(result.summary.reason, 'invalid_target_configuration');
  assert.equal(h.http.length, 0);
});

test('production accepts only inspect and the full Python publish, without caller overrides', () => {
  for (const mode of ['inspect', 'publish-all-python']) {
    assert.deepEqual(parseActionsArgs([mode, '--target','production']), { mode, alias:'production', scope: 'all' });
    for (const extra of [['--scope','all'], ['--slug','superrich1965-56'], ['--url','https://example.test'], ['--force','true']]) {
      assert.throws(() => parseActionsArgs([mode,'--target','production',...extra]));
    }
  }
  // Retired rollout modes are rejected outright.
  for (const mode of ['probe', 'probe-python', 'publish', 'publish-python', 'publish-five-python']) {
    assert.throws(() => parseActionsArgs([mode,'--target','production']));
  }
});

test('production commit policy binds only the selected target and rejects invalid or mixed configuration', async () => {
  assert.equal(resolveActionsTarget('preview-reviewed',config,{}).commit,SHA);
  const target=resolveActionsTarget('production',config,{[PRODUCTION_COMMIT_ENV]:DEPLOY_SHA});
  assert.equal(target.commit,DEPLOY_SHA);assert.equal(Object.hasOwn(target,'commitPolicy'),false);
  for(const value of [undefined,'','main','A'.repeat(40),'b'.repeat(39),'b'.repeat(40)+'\n']) {
    await assert.rejects(openActionsTarget({alias:'production',targetsInput:config,env:{[PRODUCTION_COMMIT_ENV]:value},
      fetchImpl:async()=>assert.fail('unbound target must not fetch metadata'),getStoreImpl:()=>assert.fail('no store')}),/invalid_target_configuration/);
  }
  for(const extra of [{commit:DEPLOY_SHA},{deployID:DEPLOY},{commitPolicy:'unreviewed'}]) {
    assert.throws(()=>resolveActionsTarget('production',{...config,targets:{production:{...policy,...extra}}},{[PRODUCTION_COMMIT_ENV]:DEPLOY_SHA}));
  }
});

test('the production target uses published-main and does not depend on a manually updated Environment SHA', async () => {
  const targetsInput = JSON.parse(await readFile(new URL('../config/exchange-rates-1965-actions-targets.json', import.meta.url), 'utf8'));
  assert.deepEqual(resolveActionsTarget('production', targetsInput), { alias: 'production', siteID: PROJECT_SITE_ID,
    kind: 'production', branch: 'main', commitPolicy: 'published-main', context: 'production' });
  const inspected = await runActionsCommand(['inspect', '--target', 'production'], {
    env: { NETLIFY_SITE_ID: PROJECT_SITE_ID, NETLIFY_AUTH_TOKEN: 'PRIVATE_ADMIN_TOKEN', [PRODUCTION_COMMIT_ENV]: SHA },
    targetsInput,
    fetchImpl: async url => Response.json(String(url).includes('/sites/')
      ? { id: PROJECT_SITE_ID, published_deploy: { id: DEPLOY } }
      : { id: DEPLOY, site_id: PROJECT_SITE_ID, context: 'production', branch: 'main', state: 'ready', commit_ref: DEPLOY_SHA }),
    openTargetImpl: async input => {
      const opened = await openActionsTarget({ ...input, getStoreImpl: () => new FakeBlobStore(),
        getDeployStoreImpl: () => assert.fail('production must not use a deploy store') });
      assert.equal(opened.target.commit, DEPLOY_SHA);
      return opened;
    },
    pythonFetchImpl: async () => assert.fail('inspect must not request the source'),
  });
  assert.equal(inspected.exitCode, 0);
  assert.equal(inspected.summary.target.commit, DEPLOY_SHA);
  assert.equal(inspected.summary.metadata.id, DEPLOY);
  assert.equal(inspected.summary.sourceRequestCount, 0);
});

test('production metadata revalidation rejects a changed deployment and keeps credentials private', async () => {
  let current=DEPLOY, commit=DEPLOY_SHA;
  const opened=await openActionsTarget({alias:'production',targetsInput:config,
    env:{NETLIFY_SITE_ID:PROJECT_SITE_ID,NETLIFY_AUTH_TOKEN:'PRIVATE_ADMIN_TOKEN',[PRODUCTION_COMMIT_ENV]:DEPLOY_SHA},
    fetchImpl:async url=>Response.json(String(url).includes('/sites/')?{id:PROJECT_SITE_ID,published_deploy:{id:current}}
      :{id:current,site_id:PROJECT_SITE_ID,context:'production',branch:'main',state:'ready',commit_ref:commit}),
    getStoreImpl:()=>({}),getDeployStoreImpl:()=>assert.fail('production must use site store')});
  assert.equal(await opened.verifyCurrent(),true);
  current='2'.repeat(24);assert.equal(await opened.verifyCurrent(),false);
  current=DEPLOY;commit=SHA;assert.equal(await opened.verifyCurrent(),false);
  assert.equal(JSON.stringify(opened).includes('PRIVATE_ADMIN_TOKEN'),false);
});

test('published-main pins the deployment before stores open and stops when it changes before source or publication', async t => {
  for (const changedAt of ['before_source', 'before_publish']) {
    const h = await harness(t);
    let deployID = DEPLOY;
    h.input.env = { ...ENV, NETLIFY_SITE_ID: PROJECT_SITE_ID, NETLIFY_AUTH_TOKEN: 'PRIVATE_ADMIN_TOKEN' };
    h.input.targetsInput = { ...config, targets: { production: { ...policy, commitPolicy: 'published-main' } } };
    h.input.fetchImpl = async url => Response.json(String(url).includes('/sites/')
      ? { id: PROJECT_SITE_ID, published_deploy: { id: deployID } }
      : { id: deployID, site_id: PROJECT_SITE_ID, context: 'production', branch: 'main', state: 'ready', commit_ref: DEPLOY_SHA });
    h.input.openTargetImpl = async input => {
      const opened = await openActionsTarget({ ...input, getStoreImpl: options => {
        assert.equal(deployID, DEPLOY, 'the deployment is selected before stores open');
        return options.name === 'exchange-rates-1965' ? h.store : h.sourceGuardStore;
      }, getDeployStoreImpl: () => assert.fail('production must not use a deploy store') });
      assert.equal(opened.target.commit, DEPLOY_SHA);
      if (changedAt === 'before_source') deployID = '2'.repeat(24);
      return opened;
    };
    const sourceFetch = h.input.pythonFetchImpl;
    h.input.pythonFetchImpl = async (url, options) => {
      const response = await sourceFetch(url, options);
      if (!String(url).includes('oauth2/callback')) deployID = '2'.repeat(24);
      return response;
    };
    const result = await h.run();
    assert.equal(result.exitCode, 1);
    assert.equal(result.summary.reason, changedAt === 'before_source' ? 'stale_target' : 'lease_lost');
    assert.equal(result.summary.target.commit, DEPLOY_SHA);
    assert.equal(result.summary.published, 0);
    assert.equal(result.summary.sourceSucceeded, changedAt === 'before_source' ? 0 : 1);
    assert.equal(h.http.length, changedAt === 'before_source' ? 0 : 2);
    assert.equal(h.store.entries.has(branchCacheKey(FIRST_SLUG)), false);
    assert.equal(h.sourceGuardStore.entries.get(SOURCE_GUARD_KEY).data.unresolvedAttempt, null);
  }
});

test('a schedule event may only run the enabled full production publish',async()=>{
  const scheduled=SCHEDULE_ENV;
  const rejected=[
    [scheduled,'inspect','production'],
    [scheduled,'publish-all-python','preview-reviewed'],
    ...[undefined,'','false','TRUE','1'].map(value=>[{...scheduled,EXCHANGE_RATES_1965_SCHEDULE_ENABLED:value},'publish-all-python','production']),
    [{...scheduled,GITHUB_REF:'refs/heads/other'},'publish-all-python','production'],
  ];
  for(const [env,mode,target] of rejected) {
    const result=await runActionsCommand([mode,'--target',target],{env,nowImpl:()=>Date.parse('2026-10-22T17:03:00Z'),
      openTargetImpl:async()=>assert.fail('a rejected schedule must not open target'),pythonFetchImpl:async()=>assert.fail('zero source')});
    assert.equal(result.exitCode,2);assert.equal(result.summary.reason,'invalid_actions_identity');assert.equal(result.summary.sourceRequestCount,0);
  }
});

test('a delayed schedule outside the Bangkok collection window skips before opening the target', async () => {
  for (const time of ['00:59:59.999', '16:00:00.000', '17:03:00.000']) {
    const result = await runActionsCommand(['publish-all-python', '--target', 'production'], {
      env: SCHEDULE_ENV,
      nowImpl: () => Date.parse(`2026-10-22T${time}Z`),
      openTargetImpl: async () => assert.fail('an out-of-window schedule must not open the target'),
      fetchImpl: async () => assert.fail('an out-of-window schedule must not request target metadata'),
      pythonFetchImpl: async () => assert.fail('an out-of-window schedule must not request the source'),
    });
    assert.equal(result.exitCode, 3, time);
    assert.equal(result.summary.outcome, 'skipped', time);
    assert.equal(result.summary.reason, 'outside_schedule', time);
    assert.equal(result.summary.sourceRequestCount, 0, time);
    assert.equal(result.summary.published, 0, time);
    assert.equal(result.summary.sourceValidated, false, time);
  }
});

test('an enabled schedule publishes all 38 production branches at 08:00 Bangkok time',async t=>{
  const h=await harness(t);
  h.input.env=SCHEDULE_ENV;
  const result=await h.run();assert.equal(result.exitCode,0);assert.equal(result.summary.published,38);
  assert.equal(result.summary.sourceRequestCount,39);assert.equal(h.http.length,39);
});

test('an enabled Netlify collector blocks a scheduled GitHub run just before 23:00 Bangkok time',async t=>{
  const h=await harness(t,Date.parse('2026-10-22T15:59:59.999Z'));
  h.input.env=SCHEDULE_ENV;
  h.store.seed(NETLIFY_CONTROL_KEY, { schemaVersion: 1, enabled: true, bindingVersion: uuid(3),
    quoteControlVersion: uuid(1), deployID: DEPLOY, commit: DEPLOY_SHA, branch: 'main', context: 'production',
    hmacKey: '1'.repeat(64), changedAt: new Date(START).toISOString() });
  const result=await h.run();assert.equal(result.exitCode,3);assert.equal(result.summary.reason,'netlify_collector_active');
  assert.equal(h.http.length,0);
});

test('manual production dispatch remains available outside the Bangkok collection window', async t => {
  const h = await harness(t, Date.parse('2026-10-22T17:03:00Z'));
  const result = await h.run();
  assert.equal(result.exitCode, 0);
  assert.equal(result.summary.published, 38);
  assert.equal(result.summary.sourceRequestCount, 39);
  assert.equal(h.http.length, 39);
});

test('a manual run outside main or this repository is rejected before opening stores',async()=>{
  for(const extra of [{GITHUB_REF:'refs/heads/other'},{GITHUB_REPOSITORY:'other/repo'},{GITHUB_EVENT_NAME:'push'}]) {
    const result=await runActionsCommand(['publish-all-python','--target','production'],{env:{...ENV,...extra},
      openTargetImpl:async()=>assert.fail('invalid identity must not open target')});
    assert.equal(result.exitCode,2);assert.equal(result.summary.reason,'invalid_actions_identity');
  }
});

test('production manual publish keeps independent exact workflow/deployment identities and zero-HTTP replay',async t=>{
  const h=await harness(t);const result=await h.run();assert.equal(result.exitCode,0);assert.equal(result.summary.published,38);
  assert.equal(result.summary.commit,SHA);assert.equal(result.summary.target.commit,DEPLOY_SHA);assert.equal(h.http.length,39);
  const verified=h.verified;assert.ok(verified>=76);
  await setSourceGuardPaused({store:h.sourceGuardStore,paused:true,nowMs:START});
  const replay=await h.run();assert.equal(replay.exitCode,0);assert.equal(replay.summary.replayed,true);
  assert.equal(replay.summary.sourceRequestCount,0);assert.equal(h.http.length,39);assert.equal(h.verified,verified);
  h.input.env.GITHUB_SHA='c'.repeat(40);const conflict=await h.run();assert.equal(conflict.exitCode,2);assert.equal(h.http.length,39);
});

test('production publish of all 38 runs serially and preserves guard history',async t=>{
  const h=await harness(t);
  const guard=h.sourceGuardStore.entries.get(SOURCE_GUARD_KEY).data;guard.breaker.blockLevel=2;h.sourceGuardStore.seed(SOURCE_GUARD_KEY,guard);
  const result=await h.run('publish-all-python');assert.equal(result.exitCode,0);assert.equal(result.summary.published,38);
  assert.equal(result.summary.sourceRequestCount,39);assert.equal(result.summary.cacheHit,0);assert.equal(h.http.length,39);
  const after=h.sourceGuardStore.entries.get(SOURCE_GUARD_KEY).data;assert.equal(after.breaker.blockLevel,2);assert.equal(after.unresolvedAttempt,null);assert.equal(after.leaseId,null);
});

test('deployment mismatch before source stops without source HTTP or quote publication',async t=>{
  const h=await harness(t);h.verify=()=>false;const result=await h.run();assert.equal(result.exitCode,1);
  assert.equal(result.summary.reason,'stale_target');assert.equal(h.http.length,0);assert.equal(h.store.entries.has(branchCacheKey(FIRST_SLUG)),false);
});

test('deployment change during source HTTP prevents publication and settles the known source attempt',async t=>{
  const h=await harness(t);let current=true;h.verify=()=>current;
  const fetch=h.input.pythonFetchImpl;
  h.input.pythonFetchImpl=async(url,options)=>{const response=await fetch(url,options);if(!String(url).includes('oauth2/callback'))current=false;return response;};
  const result=await h.run();assert.equal(result.exitCode,1);
  assert.equal(result.summary.sourceSucceeded,1);assert.equal(result.summary.published,0);assert.equal(h.http.length,2);
  assert.equal(h.store.entries.has(branchCacheKey(FIRST_SLUG)),false);assert.equal(h.sourceGuardStore.entries.get(SOURCE_GUARD_KEY).data.unresolvedAttempt,null);
});

test('deployment change after token GET prevents the rate POST',async t=>{
  const h=await harness(t);let current=true;h.verify=()=>current;
  const fetch=h.input.pythonFetchImpl;
  h.input.pythonFetchImpl=async(url,options)=>{const response=await fetch(url,options);current=false;return response;};
  const result=await h.run();assert.equal(result.exitCode,1);
  assert.equal(h.http.length,1);assert.equal(result.summary.published,0);
  assert.equal(result.summary.retries.sent,0);
  assert.equal(h.sourceGuardStore.entries.get(SOURCE_GUARD_KEY).data.unresolvedAttempt,null);
});

test('three refused pre-token checks send no source HTTP and never open a source breaker',async t=>{
  const h=await harness(t);
  for(let round=0;round<3;round++){
    let checks=0;h.verify=()=>++checks===1;
    h.input.env.GITHUB_RUN_ID=String(6000+round);
    const result=await h.run();
    assert.equal(result.exitCode,1);assert.equal(result.summary.reason,'source_request_denied');
    assert.equal(result.summary.sourceRequestCount,0);assert.equal(h.http.length,0);
    assert.equal(h.sourceGuardStore.entries.get(SOURCE_GUARD_KEY).data.breaker.consecutiveFailedRuns,0);
    const breaker=h.store.entries.get(EXCHANGE_KEYS.breaker)?.data;
    assert.equal(breaker?.consecutiveFailedRuns??0,0);
    assert.ok(!breaker?.blockedUntil||Date.parse(breaker.blockedUntil)<=h.input.nowImpl());
    await h.input.sleepImpl(2_000);
  }
});

test('refused rate check retains its successful token request without penalizing the source',async t=>{
  const h=await harness(t);h.verify=count=>count<=2;
  const result=await h.run();
  assert.equal(result.exitCode,1);assert.equal(result.summary.reason,'source_request_denied');
  assert.equal(result.summary.sourceRequestCount,1);assert.equal(h.http.length,1);
  assert.equal(h.sourceGuardStore.entries.get(SOURCE_GUARD_KEY).data.breaker.consecutiveFailedRuns,0);
  assert.equal(h.store.entries.get(EXCHANGE_KEYS.breaker)?.data.consecutiveFailedRuns??0,0);
  assert.equal(h.store.entries.has(branchCacheKey(FIRST_SLUG)),false);
  assert.equal(result.summary.retries.sent,0);
});

test('deployment change before a cache-only tail stops completion without another source request',async t=>{
  const h=await harness(t), slugs=Object.keys(ORANGE_BRANCHES);
  const fetch=h.input.pythonFetchImpl;
  h.input.pythonFetchImpl=async(url,options)=>{
    if(!String(url).includes('oauth2/callback'))await h.input.sleepImpl(20_000,options.signal);
    return fetch(url,options);
  };
  let collected=0;
  h.input.queryImpl=async options=>{
    assert.ok(++collected<=24);
    const result=await queryBranchRates(options);
    if(collected===1){
      const first=h.store.entries.get(branchCacheKey(FIRST_SLUG)).data;
      for(const slug of slugs.slice(24))h.store.seed(branchCacheKey(slug),{...first,slug,
        branch:{...first.branch,slug,...ORANGE_BRANCHES[slug]}});
    }
    if(collected===24)h.verify=()=>false;
    return result;
  };
  const result=await h.run();
  assert.equal(result.exitCode,1);assert.equal(result.summary.reason,'stale_target');
  assert.equal(result.summary.published,24);assert.equal(result.summary.cacheHit,0);
  assert.equal(result.summary.notAttempted,14);assert.equal(result.summary.failed,0);
  assert.equal(result.summary.sourceRequestCount,25);assert.equal(h.http.length,25);
  assert.equal(collected,24);
});

test('a scheduled round started before closing may finish its bounded retry after closing',async t=>{
  const h=await harness(t,Date.parse('2026-10-22T15:59:00Z'));
  h.input.env={...SCHEDULE_ENV};
  let failed=false;
  const fetch=h.input.pythonFetchImpl;
  h.input.pythonFetchImpl=async(url,options)=>{
    if(!String(url).includes('oauth2/callback')&&!failed){
      failed=true;h.http.push({url,options});await h.input.sleepImpl(25_000,options.signal);
      throw recordTransportTimeout(new Error('python_source_timeout'),'headers');
    }
    return fetch(url,options);
  };
  const result=await h.run();
  assert.equal(result.exitCode,0);assert.equal(result.summary.published,38);
  assert.equal(result.summary.retries.sent,1);assert.equal(result.summary.retries.recovered,1);
  assert.ok(h.input.nowImpl()>Date.parse('2026-10-22T16:00:00Z'));
});

test('missing control or paused guard keeps production source untouched',async t=>{
  for(const state of ['missing','disabled','paused']) {
    const h=await harness(t);
    if(state==='missing')h.store.entries.delete(EXCHANGE_KEYS.control);
    if(state==='disabled'){const c=h.store.entries.get(EXCHANGE_KEYS.control).data;c.enabled=false;c.disabledAt=c.changedAt;c.disabledReason='manual';h.store.seed(EXCHANGE_KEYS.control,c);}
    if(state==='paused')await setSourceGuardPaused({store:h.sourceGuardStore,paused:true,nowMs:START});
    const result=await h.run();assert.equal(result.exitCode,3);assert.equal(h.http.length,0);assert.equal(h.verified,0);
  }
});

test('workflow keeps manual runs and accepts variable-gated main-only automatic dispatch without GitHub cron',async()=>{
  const workflow=await readFile(new URL('../.github/workflows/exchange-rates-1965.yml',import.meta.url),'utf8');
  assert.doesNotMatch(workflow,/\bcron\s*:/);assert.match(workflow,/github.event_name == 'workflow_dispatch'/);
  assert.match(workflow,/scheduled:\s*\n\s+description:[^\n]*\n\s+type: boolean\s*\n\s+required: false\s*\n\s+default: false/);
  assert.match(workflow,/vars.EXCHANGE_RATES_1965_SCHEDULE_ENABLED == 'true'/);
  assert.match(workflow,/ACTION_MODE: \$\{\{ inputs.scheduled == true && 'publish-all-python' \|\| inputs.action \}\}/);
  assert.match(workflow,/ACTION_TARGET: \$\{\{ inputs.scheduled == true && 'production' \|\| inputs.target \}\}/);
  assert.match(workflow,/EXCHANGE_RATES_1965_SCHEDULED_DISPATCH: \$\{\{ inputs.scheduled == true && 'true' \|\| 'false' \}\}/);
  assert.match(workflow,/EXCHANGE_RATES_1965_SCHEDULE_ENABLED: \$\{\{ vars.EXCHANGE_RATES_1965_SCHEDULE_ENABLED \}\}/);
  assert.match(workflow,/group: exchange-rates-1965-source/);assert.match(workflow,/cancel-in-progress: false/);
  assert.match(workflow,/environment: superrich1965-preview/);assert.match(workflow,/github.ref == 'refs\/heads\/main'/);
  assert.ok(workflow.indexOf('NETLIFY_AUTH_TOKEN:')>workflow.indexOf('Verify Python stdlib transport offline'));
  assert.doesNotMatch(workflow,/GITHUB_EVENT_SCHEDULE:/);
  // Only the two remaining modes are offered or accepted.
  assert.doesNotMatch(workflow,/probe|publish-python|publish-five-python/);
  assert.match(workflow,/inspect\|publish-all-python\) ;;/);
});
