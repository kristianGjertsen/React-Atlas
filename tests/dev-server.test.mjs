import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const bundle = await build({ entryPoints: ['src/devServer.ts'], bundle: true, platform: 'node', format: 'cjs', write: false, external: ['vscode', 'typescript'] });
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

test('the terminal shows while the dev server starts, and ready is reported once it answers', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'ra-dev-'));
  const subscriptions = [];
  try {
    const config = path.join(root, 'vite.config.js');
    writeFileSync(config, 'export default {}');
    writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'app', dependencies: { react: '19' }, devDependencies: { vite: '6' } }));
    const uri = fsPath => ({ fsPath });
    const events = [];
    let closed;
    const api = {
      Uri: { file: uri, joinPath: (base, ...parts) => uri(path.join(base.fsPath, ...parts)) },
      ThemeIcon: class {},
      commands: { registerCommand: () => ({ dispose() {} }) },
      window: {
        createTerminal: () => { const terminal = { show: () => events.push('terminal'), sendText() {}, dispose() { closed(terminal); } }; api.last = terminal; return terminal; },
        onDidCloseTerminal: listener => { closed = listener; return { dispose() {} }; },
      },
      workspace: { isTrusted: true, getWorkspaceFolder: () => ({ uri: uri(root) }) },
    };
    const module = { exports: {} };
    new Function('module', 'exports', 'require', bundle.outputFiles[0].text)(module, module.exports, name => name === 'vscode' ? api : require(name));
    const servers = module.exports.registerDevServers({ subscriptions, extensionUri: uri('/extension') });
    servers.onReady(() => events.push('ready'));
    const cache = path.join(root, 'node_modules/.cache/react-atlas');
    mkdirSync(cache, { recursive: true });
    const publish = () => writeFileSync(path.join(cache, 'server.json'), JSON.stringify({ root, url: 'http://localhost:5173/', token: 't', pid: process.pid }));

    // Closed before the server came up: a server started some other way later does not bring the preview forward.
    await servers.act('dev', config);
    api.last.dispose();
    publish();
    await wait(700);
    assert.deepEqual(events, ['terminal']);
    rmSync(path.join(cache, 'server.json'));

    await servers.act('dev', config);
    await wait(700);
    assert.deepEqual(events, ['terminal', 'terminal'], 'the terminal stays while the server starts');
    publish();
    await wait(1200);
    assert.deepEqual(events, ['terminal', 'terminal', 'ready']);
  } finally {
    subscriptions.forEach(s => s.dispose());
    rmSync(root, { recursive: true, force: true });
  }
});
