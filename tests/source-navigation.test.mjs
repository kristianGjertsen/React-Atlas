import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import { build } from 'esbuild';

const require = createRequire(import.meta.url);

test('only an explicit verified source request opens an editor, in the active group at the definition', async () => {
  const component = { id: 'src/Card.tsx#Card', name: 'Card', file: 'src/Card.tsx', line: 12, column: 8 };
  const graph = { components: [component], connections: [], roots: [component.id], scanned: 1, truncated: false };
  const result = await build({
    entryPoints: ['src/extension.ts'], bundle: true, platform: 'node', format: 'cjs', write: false, external: ['vscode'],
    plugins: [{ name: 'fixture-analysis', setup(build) {
      build.onLoad({ filter: /\/analyzer\.ts$/ }, () => ({ contents: `export function analyzeProject() { return ${JSON.stringify(graph)}; }`, loader: 'ts' }));
      build.onLoad({ filter: /\/fileExplorer\.ts$/ }, () => ({ contents: 'export function registerFileExplorer() {}', loader: 'ts' }));
    } }],
  });
  let openMap, receive;
  const opened = [];
  const disposable = { dispose() {} };
  const uri = file => ({ scheme: 'file', fsPath: file });
  const workspace = { uri: uri('/workspace') };
  const api = {
    ViewColumn: { Active: -1 },
    commands: { registerCommand: (name, handler) => { if (name === 'reactAtlas.open') openMap = handler; return disposable; } },
    Uri: { file: uri, joinPath: (base, ...parts) => uri([base.fsPath, ...parts].join('/')) },
    RelativePattern: class {},
    EventEmitter: class { constructor() { this.event = () => ({ dispose() {} }); } fire() {} dispose() {} },
    languages: { registerCodeLensProvider: () => ({ dispose() {} }) },
    Position: class { constructor(line, character) { this.line = line; this.character = character; } },
    Range: class { constructor(start, end) { this.start = start; this.end = end; } },
    workspace: {
      workspaceFolders: [workspace], isTrusted: true,
      getConfiguration: () => ({ get: (_name, fallback) => fallback }),
      findFiles: async () => [uri('/workspace/src/Card.tsx')],
      openTextDocument: async file => ({ uri: file }),
      onDidSaveTextDocument: () => disposable,
      onDidChangeConfiguration: () => disposable, onDidGrantWorkspaceTrust: () => disposable, onDidChangeWorkspaceFolders: () => disposable,
      createFileSystemWatcher: () => ({ ...disposable, onDidChange: () => disposable, onDidCreate: () => disposable, onDidDelete: () => disposable }),
    },
    window: {
      createWebviewPanel: (_type, _title, group) => {
        assert.equal(group, api.ViewColumn.Active);
        return { visible: true, onDidDispose: () => disposable, onDidChangeViewState: () => disposable, webview: {
          set html(_value) { assert.equal(typeof receive, 'function', 'Host listener must be ready before HTML loads'); },
          cspSource: 'test', asWebviewUri: () => 'test', postMessage() {},
          onDidReceiveMessage: handler => { receive = handler; return disposable; },
        } };
      },
      showTextDocument: async (document, options) => opened.push({ document, options }),
      registerWebviewViewProvider: () => disposable, onDidChangeActiveTextEditor: () => disposable, onDidCloseTerminal: () => disposable, onDidChangeTextEditorSelection: () => disposable,
    },
  };
  const module = { exports: {} };
  vm.runInNewContext(result.outputFiles[0].text, { module, exports: module.exports, require: name => name === 'vscode' ? api : require(name), setTimeout, clearTimeout, setInterval, clearInterval });
  module.exports.activate({ subscriptions: [], extensionUri: uri('/extension'), globalState: { get() {}, async update() {} }, workspaceState: { get: (_key, fallback) => fallback, async update() {} } });
  await openMap();
  await receive({ type: 'ready' });
  assert.equal(opened.length, 0);
  await receive({ type: 'openComponent', id: '../../outside' });
  assert.equal(opened.length, 0);
  await receive({ type: 'openComponent', id: component.id });
  assert.equal(opened.length, 1);
  assert.equal(opened[0].document.uri.fsPath, '/workspace/src/Card.tsx');
  assert.equal(opened[0].options.viewColumn, api.ViewColumn.Active);
  assert.equal(opened[0].options.preserveFocus, false);
  assert.equal(opened[0].options.selection.start.line, 11);
  assert.equal(opened[0].options.selection.start.character, 7);
});
