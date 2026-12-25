import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { registerPreviewServer } from '../runtime/discovery.mjs';

const result = await build({ entryPoints: ['src/previewTarget.ts'], bundle: true, platform: 'node', format: 'cjs', write: false, external: ['typescript'] });
const { createRequire } = await import('node:module');
const module = { exports: {} };
new Function('module', 'exports', 'require', result.outputFiles[0].text)(module, module.exports, createRequire(import.meta.url));
const { componentAt, previewServer, sourceLocation } = module.exports;

test('preview follows the component at the cursor, including multiple definitions and wrappers', () => {
  const root = path.resolve('/project');
  const file = path.join(root, 'src/Cards.tsx');
  const source = 'export function Card() { return <article />; }\nexport const List = memo(() => <section><Card /></section>);';
  assert.equal(componentAt(source, file, root, source.indexOf('<article')).id, 'src/Cards.tsx#Card');
  assert.equal(componentAt(source, file, root, source.indexOf('<section')).id, 'src/Cards.tsx#List');
  assert.equal(componentAt(source, file, root, 0).name, 'Card');
  assert.equal(componentAt(source, path.resolve('/outside/Card.tsx'), root, 0), undefined);
  const theme = "export const ThemeContext = createContext(null);\nexport const Lazy = lazy(() => import('./Lazy'));\nexport const Plain = memo(Card);";
  assert.equal(componentAt(theme, file, root, theme.indexOf('null')).name, 'Lazy', 'a context is not a component');
  assert.equal(componentAt(theme, file, root, theme.indexOf('Card)')).name, 'Plain');
});

test('server discovery validates the project and allows only local HTTP(S)', () => {
  const root = '/project';
  const pid = process.pid;
  assert.equal(previewServer({ root, url: 'http://localhost:5174/', pid }, root), 'http://localhost:5174/');
  for (const url of ['https://example.com', 'http://user:password@localhost:5173/', 'file:///tmp/test']) assert.equal(previewServer({ root, url, pid }, root), undefined);
  assert.equal(previewServer({ root: '/other', url: 'http://localhost:5173', pid }, root), undefined);
});

test('a discovery file left by a server that was killed is ignored', () => {
  const root = '/project';
  const url = 'http://localhost:5173/';
  assert.equal(previewServer({ root, url, pid: 4242 }, root, () => false), undefined, 'its process no longer runs');
  assert.equal(previewServer({ root, url }, root), undefined, 'written before servers recorded their process');
  assert.equal(previewServer({ root, url, pid: 4242 }, root, () => true), url);
});

test('Vite publishes its actual port and removes discovery on shutdown', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'component-preview-'));
  const httpServer = new EventEmitter();
  httpServer.address = () => ({ port: 5199 });
  try {
    registerPreviewServer({ httpServer, config: { base: '/app/', server: {} } }, root);
    httpServer.emit('listening');
    const file = path.join(root, 'node_modules/.cache/react-atlas/server.json');
    const record = JSON.parse(readFileSync(file, 'utf8'));
    assert.equal(record.root, root);
    assert.equal(record.url, 'http://localhost:5199/app/');
    assert.equal(record.pid, process.pid);
    httpServer.emit('close');
    assert.equal(existsSync(file), false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('Option-click links from the preview resolve to a file and position', () => {
  assert.deepEqual({ ...sourceLocation('vscode://file/Users/me/app/src/My%20Card.tsx:12:5') }, { file: path.normalize('/Users/me/app/src/My Card.tsx'), line: 12, column: 5 });
  assert.equal(sourceLocation('vscode://file/C:/app/src/Card.tsx:3:1').file, path.normalize('C:/app/src/Card.tsx'));
  for (const bad of ['https://example.com/a.tsx:1:1', 'vscode://file/a.tsx', 'vscode://file/%E0%A4%A.tsx:1:1', 'javascript:alert(1)']) assert.equal(sourceLocation(bad), undefined, bad);
});
