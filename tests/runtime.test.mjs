import { test } from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';
import path from 'node:path';
import componentExplorer, { instrumentJsx } from '../runtime/vite-plugin.mjs';

test('instrument DOM tags, not custom components, and preserve valid JSX', () => {
  const root = path.resolve('demo');
  const file = path.join(root,'src','Example.tsx');
  const code = "function Hero(){return <section><Child/><div>{[1,2].map(x=><span key={x}>{x}</span>)}</div></section>}";
  const result = instrumentJsx(code,file,root);
  assert.equal((result.match(/data-ce-id="src\/Example\.tsx#Hero"/g)||[]).length,3);
  assert.match(result,/<Child\/>/);
  const emitted = ts.transpileModule(result,{compilerOptions:{jsx:ts.JsxEmit.ReactJSX},reportDiagnostics:true});
  assert.equal(emitted.diagnostics.length,0);
});

test('instrument named arrow component and skip outside root/duplicates', () => {
  const root = path.resolve('demo');
  const file = path.join(root,'src','Card.tsx');
  assert.match(instrumentJsx('export const Card = () => <article />',file,root),/data-ce-id="src\/Card\.tsx#Card"/);
  assert.equal(instrumentJsx('const Card = () => <article data-ce-id="a" />',file,root),null);
  assert.equal(instrumentJsx('const Card = () => <article />',path.resolve('external/Card.tsx'),root),null);
  assert.equal(componentExplorer().apply,'serve');
});

test('source URLs point to component definitions with encoded paths and exact lines', () => {
  const root = path.resolve('demo');
  const file = path.join(root, 'src', 'A # card.tsx');
  const source = '\nexport function Hero() {\n  return <section />;\n}\n\nexport const Card = () => <article />;';
  const result = instrumentJsx(source, file, root);
  const urls = [...result.matchAll(/data-ce-source="([^"]+)"/g)].map(match => match[1]);
  assert.equal(urls.length, 2);
  const elements = [...result.matchAll(/data-ce-element="([^"]+)"/g)].map(match => match[1]);
  assert.match(elements[0], /A%20%23%20card.tsx:3:10$/);
  assert.match(elements[1], /A%20%23%20card.tsx:6:27$/);
  assert.match(urls[0], /A%20%23%20card.tsx:2:17$/);
  assert.match(urls[1], /A%20%23%20card.tsx:6:14$/);
  assert.equal(decodeURIComponent(new URL(urls[0]).pathname).replace(/:2:17$/, ''), file);
});

test('bridge source changes reload the page and middleware serves the current source', async () => {
  const { EventEmitter } = await import('node:events');
  const { readFileSync } = await import('node:fs');
  const watcher = new EventEmitter();
  let watchedFile;
  watcher.add = file => { watchedFile = file; };
  const httpServer = new EventEmitter();
  const messages = [];
  let handler;
  componentExplorer().configureServer({
    watcher, httpServer,
    ws: { send: message => messages.push(message) },
    middlewares: { use: (_route, callback) => { handler = callback; } },
  });
  assert.equal(watchedFile, path.resolve('runtime/bridge.js'));
  watcher.emit('change', path.resolve('runtime/unrelated.js'));
  assert.equal(messages.length, 0);
  watcher.emit('change', watchedFile);
  assert.deepEqual(messages, [{ type: 'full-reload', path: '*' }]);
  const headers = {};
  let body;
  handler({}, { setHeader: (key, value) => { headers[key] = value; }, end: value => { body = value; } });
  assert.equal(body, readFileSync(watchedFile, 'utf8'));
  assert.equal(headers['Cache-Control'], 'no-store');
  httpServer.emit('close');
  assert.equal(watcher.listenerCount('change'), 0);
});
