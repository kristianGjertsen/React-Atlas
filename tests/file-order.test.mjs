import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { readdirSync } from 'node:fs';
import path from 'node:path';

const result = await build({ stdin: { contents: "export * from './src/fileOrder'; export { analyzeProject, compilerOptionsFor } from './src/analyzer';", resolveDir: '.', loader: 'ts' }, bundle: true, platform: 'node', format: 'cjs', write: false, external: ['typescript'] });
const module = { exports: {} };
new Function('module', 'exports', 'require', result.outputFiles[0].text)(module, module.exports, createRequire(import.meta.url));
const { analyzeProject, compilerOptionsFor, entryFiles, importGraph, flowRanks, folderRanks, flowOrder, manualOrder, moveNames, shiftName, excludeMatcher } = module.exports;

const entries = (...names) => names.map(name => ({ name: name.replace(/\/$/, ''), folder: name.endsWith('/') }));
const names = list => list.map(e => e.name + (e.folder ? '/' : ''));

function demoFlow() {
  const root = path.resolve('demo');
  const files = readdirSync(path.join(root, 'src'), { recursive: true }).filter(f => /\.[jt]sx?$/.test(f)).map(f => 'src/' + f.split(path.sep).join('/'));
  const graph = analyzeProject(root, files.map(f => path.join(root, f)));
  const ranks = flowRanks(graph, importGraph(root, files, compilerOptionsFor(root)), entryFiles(root, files, ['index.html']));
  return { ranks, folders: folderRanks(ranks) };
}

test('component flow follows the entry, then JSX composition depth-first, then other imports', () => {
  const { ranks, folders } = demoFlow();
  const order = [...ranks.keys()];
  assert.deepEqual(order.slice(0, 2), ['index.html', 'src/main.tsx']);
  assert.deepEqual(order.filter(f => f.startsWith('src/components/')).map(f => path.basename(f, '.tsx')), ['Header', 'Hero', 'Action', 'Projects', 'ProjectCard', 'Footer']);
  assert(order.indexOf('src/style.css') > order.indexOf('src/App.tsx'));
  const sorted = flowOrder(entries('Footer.tsx', 'Action.tsx', 'Header.tsx', 'notes.md', 'Hero.tsx', 'ProjectCard.tsx', 'Projects.tsx', 'icons/'), 'src/components', ranks, folders);
  assert.deepEqual(names(sorted), ['icons/', 'Header.tsx', 'Hero.tsx', 'Action.tsx', 'Projects.tsx', 'ProjectCard.tsx', 'Footer.tsx', 'notes.md']);
  assert.deepEqual(names(flowOrder(entries('README.md', 'src/', 'index.html', 'package.json'), '', ranks, folders)), ['src/', 'index.html', 'package.json', 'README.md']);
});

test('manual order keeps saved positions, puts new folders first and new files last', () => {
  assert.deepEqual(names(manualOrder(entries('b.ts', 'a/', 'c.ts', 'z/'), undefined)), ['a/', 'z/', 'b.ts', 'c.ts']);
  // The user placed a file above a folder: that override is kept; a new folder still goes first, a new file last.
  assert.deepEqual(names(manualOrder(entries('b.ts', 'a/', 'c.ts', 'new/', 'd.ts'), ['c.ts', 'a', 'gone.ts', 'b.ts'])), ['new/', 'c.ts', 'a/', 'b.ts', 'd.ts']);
});

test('new folders are inserted before the first saved file', () => {
  assert.deepEqual(names(manualOrder(entries('b.ts', 'a/', 'new/', 'd.ts'), ['a/', 'b.ts'].map(n => n.replace('/', '')))), ['a/', 'new/', 'b.ts', 'd.ts']);
  assert.deepEqual(names(manualOrder(entries('b.ts', 'new/'), ['b.ts'])), ['new/', 'b.ts']);
});

test('drag-and-drop lands in the target slot in both directions, and with several items', () => {
  const order = ['a', 'b', 'c', 'd', 'e'];
  assert.deepEqual(moveNames(order, ['a'], 'c'), ['b', 'c', 'a', 'd', 'e']);
  assert.deepEqual(moveNames(order, ['e'], 'b'), ['a', 'e', 'b', 'c', 'd']);
  assert.deepEqual(moveNames(order, ['b', 'd'], 'a'), ['b', 'd', 'a', 'c', 'e']);
  assert.deepEqual(moveNames(order, ['b'], undefined), ['a', 'c', 'd', 'e', 'b']);
  assert.deepEqual(moveNames(order, ['b'], 'b'), order);
  assert.deepEqual(shiftName(order, 'a', -1), order);
  assert.deepEqual(shiftName(order, 'c', 1), ['a', 'b', 'd', 'c', 'e']);
});

test('files.exclude patterns hide matching paths', () => {
  const excluded = excludeMatcher({ '**/.git': true, '**/.DS_Store': true, '**/*.{log,tmp}': true, 'build': true, 'keep': false });
  for (const file of ['.git', 'a/.git', '.DS_Store', 'src/x/.DS_Store', 'out.log', 'a/b.tmp', 'build']) assert(excluded(file), file);
  for (const file of ['src', 'gitignore', 'keep', 'a/build', 'log']) assert(!excluded(file), file);
});
