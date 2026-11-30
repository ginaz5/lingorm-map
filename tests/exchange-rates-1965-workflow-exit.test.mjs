import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const workflow = await readFile(new URL('../.github/workflows/exchange-rates-1965.yml', import.meta.url), 'utf8');
const operation = workflow.split('      - name: Run the reviewed Preview operation\n')[1];
assert.ok(operation, 'the tested operation must exist');
const body = operation.split('        run: |\n')[1];
assert.ok(body, 'the tested operation must have a shell body');
const script = body.split('\n').map(line => line.startsWith('          ') ? line.slice(10) : line).join('\n');

async function runOperation(t, { code, output }) {
  const directory = await mkdtemp(join(tmpdir(), 'orange-workflow-exit-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const summaryPath = join(directory, 'summary.md');
  await writeFile(summaryPath, '');
  await writeFile(join(directory, 'npm'), '#!/bin/bash\nprintf \'%s\\n\' "$TEST_ACTION_OUTPUT"\nexit "$TEST_ACTION_EXIT"\n', { mode: 0o755 });
  const result = spawnSync('bash', ['-c', script], {
    encoding: 'utf8',
    env: { ...process.env, PATH: `${directory}:${process.env.PATH ?? ''}`,
      ACTION_MODE: 'publish-all-python', ACTION_TARGET: 'production', GITHUB_STEP_SUMMARY: summaryPath,
      TEST_ACTION_OUTPUT: output, TEST_ACTION_EXIT: String(code) },
  });
  assert.equal(result.error, undefined);
  return { ...result, summary: await readFile(summaryPath, 'utf8') };
}

test('a dispatch delayed beyond the collection window visibly fails without claiming a refresh', async t => {
  const result = await runOperation(t, { code: 3,
    output: 'npm command banner\n' + JSON.stringify({ outcome: 'skipped', reason: 'outside_schedule', sourceRequestCount: 0, published: 0 }) });
  assert.equal(result.status, 1);
  assert.match(result.stdout, /::error title=Orange rate dispatch delayed::/);
  assert.match(result.summary, /No collection ran: the scheduled dispatch/);
  assert.match(result.summary, /outside_schedule/);
  assert.match(result.summary, /no rates were refreshed/);
  assert.match(result.summary, /manual production refresh/);
});

test('expected operational skips remain neutral while collector failures retain their exit codes', async t => {
  for (const reason of ['paused', 'cooldown', 'busy', 'disabled', 'unknown_outcome', 'operation_abandoned', 'netlify_collector_active']) {
    await t.test(reason, async t => {
      const result = await runOperation(t, { code: 3, output: JSON.stringify({ outcome: 'skipped', reason }) });
      assert.equal(result.status, 0);
      assert.doesNotMatch(result.stdout, /::error/);
      assert.match(result.summary, /skipped without a new source request/);
    });
  }
  for (const code of [0, 1, 2]) {
    await t.test(`exit ${code}`, async t => {
      const result = await runOperation(t, { code, output: JSON.stringify({ outcome: code === 0 ? 'complete' : 'failed' }) });
      assert.equal(result.status, code);
      assert.doesNotMatch(result.summary, /skipped/);
    });
  }
});

test('an unreadable skip summary fails instead of reporting a neutral skipped run', async t => {
  for (const output of ['invalid summary', JSON.stringify({ outcome: 'skipped' })]) {
    const result = await runOperation(t, { code: 3, output });
    assert.equal(result.status, 1);
    assert.doesNotMatch(result.summary, /skipped without a new source request/);
  }
});
