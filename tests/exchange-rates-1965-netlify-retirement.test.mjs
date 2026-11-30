import assert from 'node:assert/strict';
import { access, readFile, readdir } from 'node:fs/promises';
import test from 'node:test';
import { config as greenSchedule } from '../netlify/functions/exchange-rates-fetch.mjs';

test('Netlify deploys orange cache APIs and a dispatch-only schedule', async () => {
  const names = await readdir(new URL('../netlify/functions/', import.meta.url));
  assert.deepEqual(names.filter(name => name.startsWith('exchange-rates-1965-')).sort(), [
    'exchange-rates-1965-branch.mjs',
    'exchange-rates-1965-cache.mjs',
    'exchange-rates-1965-dispatch.mjs',
    'exchange-rates-1965-runtime.mjs',
  ]);
  assert.equal(greenSchedule.schedule, '0,30 1-15 * * *');
});

test('retired Netlify collector tools and standalone Python bundle have no build entry point', async () => {
  for (const path of [
    'netlify/functions/_shared/exchange-rates-1965-python-runtime.mjs',
    'scripts/exchange-rates-1965-netlify-control.mjs',
    'scripts/prepare-superrich1965-python.mjs',
  ]) {
    await assert.rejects(access(new URL(`../${path}`, import.meta.url)), { code: 'ENOENT' });
  }
  const build = await readFile(new URL('../build.sh', import.meta.url), 'utf8');
  const configuration = await readFile(new URL('../netlify.toml', import.meta.url), 'utf8');
  assert.doesNotMatch(build, /prepare-superrich1965-python|\.runtime\//);
  assert.doesNotMatch(configuration, /exchange-rates-1965-(?:worker|schedule)|exchange-rates-1965-python-http\.py|\.runtime\//);
  const { scripts } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(Object.hasOwn(scripts, 'fx:1965:netlify:control'), false);
});

test('Actions retains its Python transport and management entry points', async () => {
  const { scripts } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(scripts['fx:1965:actions'], 'node scripts/exchange-rates-1965-actions.mjs');
  assert.equal(scripts['fx:1965:actions:control'], 'node scripts/exchange-rates-1965-actions-control.mjs');
  for (const path of ['exchange-rates-1965-python.mjs', 'exchange-rates-1965-python-http.py']) {
    await access(new URL(`../scripts/${path}`, import.meta.url));
  }
});
