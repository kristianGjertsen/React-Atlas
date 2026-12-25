import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, realpathSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { devScriptConfig, viteCommand } from '../runtime/dev-script.mjs';

const launcher = path.resolve('runtime/start-dev.mjs');

/** Runs the launcher in a project whose Vite is a stand-in with the given package.json fields. */
function launch(t, manifest, dev) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'ra-start-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'app', scripts: { dev } }));
  if (manifest) {
    const vite = path.join(root, 'node_modules/vite');
    mkdirSync(path.join(vite, 'dist/node'), { recursive: true });
    writeFileSync(path.join(vite, 'package.json'), JSON.stringify({ name: 'vite', type: 'module', ...manifest }));
    writeFileSync(path.join(vite, 'dist/node/index.js'), `export async function createServer({ root, plugins, ...config }) {
  return { async listen() {}, printUrls() { console.log(JSON.stringify({ root, plugins: plugins.flat().length, config, stage: process.env.STAGE })); } };
}
`);
  }
  return { root, ...spawnSync(process.execPath, [launcher, root], { encoding: 'utf8', timeout: 30_000 }) };
}

const entry = './dist/node/index.js';
const shapes = {
  'a string, as in Vite 8': { exports: { '.': entry, './package.json': './package.json' } },
  'an import condition': { exports: { '.': { import: entry }, './package.json': './package.json' } },
  'an import condition with types': { exports: { '.': { import: { types: './index.d.ts', default: entry } }, './package.json': './package.json' } },
  'only a default condition': { exports: { '.': { default: entry }, './package.json': './package.json' } },
  'main without exports': { main: entry },
};
for (const [name, manifest] of Object.entries(shapes)) {
  test(`the launcher starts the project's Vite when its entry is ${name}`, t => {
    const result = launch(t, manifest);
    assert.equal(result.status, 0, result.stderr);
    const started = JSON.parse(result.stdout);
    assert.equal(started.root, result.root);
    assert.ok(started.plugins > 0, 'the Live Preview plugin is added');
  });
}

test('the launcher says so when the project has no Vite', t => {
  const result = launch(t);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /could not find Vite/);
});

test('the launcher uses the options and variables of the dev script', t => {
  const result = launch(t, { main: entry }, 'STAGE=test vite --port 3000 --mode staging --config other.config.js --profile');
  assert.equal(result.status, 0, result.stderr);
  const started = JSON.parse(result.stdout);
  assert.equal(started.stage, 'test');
  assert.deepEqual(started.config, { mode: 'staging', configFile: path.join(result.root, 'other.config.js'), server: { port: 3000 } });
  assert.match(result.stderr, /does not use these options.*--profile/);
});

test('the launcher says so when it cannot read the options, and starts anyway', t => {
  const result = launch(t, { main: entry }, 'concurrently "vite --port 3000" "node api.js"');
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout).config, {});
  assert.match(result.stderr, /could not read the Vite options/);
});

test('Vite commands are read as the shell and Vite read them', () => {
  const read = (script, env = {}) => viteCommand(script, env);
  assert.deepEqual(read('vite').options, {});
  assert.deepEqual(read('npm run codegen && cross-env A=1 B="two words" npx --yes vite dev --host --strict-port'),
    { env: { A: '1', B: 'two words' }, root: undefined, options: { host: true, strictPort: true }, ignored: [] });
  assert.deepEqual(read('vite build && vite serve app --port=$PORT --host 0.0.0.0 --open /admin --no-clearScreen -m qa -l warn', { PORT: '4000' }),
    { env: {}, root: 'app', options: { port: 4000, host: '0.0.0.0', open: '/admin', clearScreen: false, mode: 'qa', logLevel: 'warn' }, ignored: [] });
  assert.deepEqual(read('export A=1 && node_modules/.bin/vite --force --cors & node api.js').env, { A: '1' });
  assert.deepEqual(read('vite --port 3000 > log.txt 2>&1').options, { port: 3000 });
  for (const script of ['vite build', 'vitest', 'next dev', '']) assert.equal(read(script), undefined);
});

test('a dev script for another folder does not change the dev server', () => {
  const work = path.resolve('/work');
  const app = path.join(work, 'app');
  assert.equal(devScriptConfig('vite --port 3000', work, app), undefined);
  assert.deepEqual(devScriptConfig('vite app --port 3000', work, app).config, { server: { port: 3000 } });
  assert.deepEqual(devScriptConfig('vite -c app/vite.config.js', work, app).config, { configFile: path.join(app, 'vite.config.js'), server: {} });
});
