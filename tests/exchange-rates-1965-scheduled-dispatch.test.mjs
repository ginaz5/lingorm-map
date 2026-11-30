import assert from 'node:assert/strict';
import test from 'node:test';

import { runActionsCommand, SCHEDULED_DISPATCH_ENV, SCHEDULE_ENABLED_ENV } from '../scripts/exchange-rates-1965-actions.mjs';
import { EXCHANGE_KEYS, createControl } from '../netlify/functions/_shared/exchange-rates-1965-contract.mjs';
import { bootstrapSourceGuard, setSourceGuardPaused } from '../netlify/functions/_shared/exchange-rates-1965-source-guard.mjs';
import { FakeBlobStore, uuid } from './helpers/exchange-rates-store.mjs';

const ENV = { GITHUB_ACTIONS: 'true', GITHUB_REPOSITORY: 'ginaz5/lingorm-map', GITHUB_RUN_ID: '1234',
  GITHUB_SHA: 'a'.repeat(40), GITHUB_REF: 'refs/heads/main', GITHUB_EVENT_NAME: 'workflow_dispatch',
  [SCHEDULED_DISPATCH_ENV]: 'true', [SCHEDULE_ENABLED_ENV]: 'true' };
const START = Date.parse('2026-11-30T01:00:00Z');
const command = (mode = 'publish-all-python', target = 'production') => [mode, '--target', target];

async function collectorHarness(t, { env = ENV, nowMs = START, enabled = true, paused = false } = {}) {
  t.mock.method(console, 'info', () => {});
  const store = new FakeBlobStore(), sourceGuardStore = new FakeBlobStore();
  store.seed(EXCHANGE_KEYS.control, createControl({ enabled, nowMs: START - 1_000, controlVersion: uuid(1),
    updatedBy: 'manual', disabledReason: enabled ? null : 'manual_disabled' }));
  await bootstrapSourceGuard({ store: sourceGuardStore, legacyBreakers: [null], legacyReviewed: true,
    nowMs: START - 1_000, randomUUIDImpl: () => uuid(2) });
  await setSourceGuardPaused({ store: sourceGuardStore, paused, nowMs: START - 1_000 });
  const calls = [];
  const input = { env, nowImpl: () => nowMs,
    openTargetImpl: async () => ({ store, sourceGuardStore,
      target: { alias: 'production', kind: 'production', commit: 'b'.repeat(40) },
      metadata: { id: '1'.repeat(24) }, verifyCurrent: async () => true }),
    fetchImpl: async () => assert.fail('this identity test must not issue HTTP'),
    pythonFetchImpl: async () => assert.fail('this identity test must not issue source HTTP'),
    runCollectorImpl: async options => { calls.push(options); return { exitCode: 0, outcome: 'complete', published: 38 }; },
  };
  return { input, calls };
}

test('timer dispatch accepts only enabled full production work from the main-only workflow', async t => {
  const cases = [
    ['inspect', 'production', ENV],
    ['publish-all-python', 'preview-reviewed', ENV],
    ...[undefined, '', 'false', 'TRUE', '1'].map(value => ['publish-all-python', 'production', { ...ENV, [SCHEDULE_ENABLED_ENV]: value }]),
    ['publish-all-python', 'production', { ...ENV, GITHUB_REF: 'refs/heads/other' }],
    ['publish-all-python', 'production', { ...ENV, GITHUB_REPOSITORY: 'other/repo' }],
    ['publish-all-python', 'production', { ...ENV, GITHUB_ACTIONS: 'false' }],
    ['publish-all-python', 'production', { ...ENV, [SCHEDULED_DISPATCH_ENV]: 'TRUE' }],
  ];
  for (const [mode, target, env] of cases) {
    const result = await runActionsCommand(command(mode, target), { env, nowImpl: () => START,
      openTargetImpl: async () => assert.fail('rejected timer dispatch must not open a target'),
      pythonFetchImpl: async () => assert.fail('rejected timer dispatch must not request source data') });
    assert.equal(result.exitCode, 2);
    assert.equal(result.summary.reason, 'invalid_actions_identity');
    assert.equal(result.summary.sourceRequestCount, 0);
  }
  const h = await collectorHarness(t);
  const accepted = await runActionsCommand(command(), h.input);
  assert.equal(accepted.exitCode, 0);
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].scope, 'all');
  assert.equal(h.calls[0].mode, 'publish-all-python');
  assert.equal(h.calls[0].target.kind, 'production');
  assert.equal(h.calls[0].runId, ENV.GITHUB_RUN_ID);
});

test('a queued timer dispatch outside the actual collection window opens no store and sends no source request', async () => {
  for (const time of ['00:59:59.999', '16:00:00.000', '23:59:59.999']) {
    const result = await runActionsCommand(command(), { env: ENV, nowImpl: () => Date.parse(`2026-11-30T${time}Z`),
      openTargetImpl: async () => assert.fail('out-of-window timer dispatch must not open a target'),
      pythonFetchImpl: async () => assert.fail('out-of-window timer dispatch must not contact source') });
    assert.equal(result.exitCode, 3, time);
    assert.deepEqual(result.summary, { mode: 'publish-all-python', outcome: 'skipped', reason: 'outside_schedule',
      sourceRequestCount: 0, published: 0, sourceValidated: false });
  }
});

test('timer dispatch is accepted at the first and last instants within collection hours', async t => {
  for (const time of ['01:00:00.000', '15:59:59.999']) {
    const h = await collectorHarness(t, { nowMs: Date.parse(`2026-11-30T${time}Z`) });
    const result = await runActionsCommand(command(), h.input);
    assert.equal(result.exitCode, 0, time);
    assert.equal(h.calls.length, 1, time);
  }
});

test('manual dispatch remains usable outside collection hours when the scheduled flag is false or absent', async t => {
  for (const flag of ['false', undefined]) {
    const h = await collectorHarness(t, { nowMs: Date.parse('2026-11-30T20:00:00Z'),
      env: { ...ENV, [SCHEDULED_DISPATCH_ENV]: flag, [SCHEDULE_ENABLED_ENV]: 'false' } });
    const result = await runActionsCommand(command(), h.input);
    assert.equal(result.exitCode, 0);
    assert.equal(h.calls.length, 1);
  }
});

test('timer dispatch preserves the quote control and shared source pause gates', async t => {
  for (const state of [{ enabled: false, reason: 'disabled' }, { paused: true, reason: 'paused' }]) {
    const h = await collectorHarness(t, state);
    const result = await runActionsCommand(command(), h.input);
    assert.equal(result.exitCode, 3);
    assert.equal(result.summary.reason, state.reason);
    assert.equal(result.summary.sourceRequestCount, 0);
    assert.equal(h.calls.length, 0);
  }
});
