import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, realpathSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const launcher = path.resolve('runtime/start-dev.mjs');

/** Runs the launcher in a project whose Vite is a stand-in with the given package.json fields. */
function launch(t, manifest) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'ra-start-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'app' }));
  if (manifest) {
    const vite = path.join(root, 'node_modules/vite');
    mkdirSync(path.join(vite, 'dist/node'), { recursive: true });
    writeFileSync(path.join(vite, 'package.json'), JSON.stringify({ name: 'vite', type: 'module', ...manifest }));
    writeFileSync(path.join(vite, 'dist/node/index.js'), `export async function createServer({ root, plugins }) {
  return { async listen() {}, printUrls() { console.log(JSON.stringify({ root, plugins: plugins.flat().length })); } };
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
