import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import { build } from 'esbuild';

const require = createRequire(import.meta.url);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

test('the occurrence to reveal is the shortest rendering path, or its own root', async () => {
  const result = await build({ entryPoints: ['webview/lib/tree.ts'], bundle: true, format: 'cjs', write: false, platform: 'node' });
  const module = { exports: {} };
  new Function('module', 'exports', result.outputFiles[0].text)(module, module.exports);
  const { occurrenceKey } = module.exports;
  const c = name => ({ id: name, name, file: name + '.tsx', line: 1, column: 1 });
  const e = (from, to) => ({ id: from + to, from, to, line: 1, order: 1 });
  const graph = { components: ['App', 'Layout', 'Page', 'Card', 'Loose'].map(c), roots: ['App', 'Loose'], scanned: 5, truncated: false,
    connections: [e('App', 'Layout'), e('Layout', 'Page'), e('Page', 'Card'), e('App', 'Card'), e('Card', 'Page')] };
  assert.equal(occurrenceKey(graph, ['App', 'Loose'], 'Card'), JSON.stringify(['App', 'Card']), 'shortest path, cycles are safe');
  assert.equal(occurrenceKey(graph, ['App', 'Loose'], 'Page'), JSON.stringify(['App', 'Layout', 'Page']));
  assert.equal(occurrenceKey(graph, ['App', 'Loose'], 'Loose'), JSON.stringify(['Loose']));
});

test('Reveal in React Atlas opens the map and selects the file, from the Explorer or Component Files', async () => {
  const card = { id: 'src/Card.tsx#Card', name: 'Card', file: 'src/Card.tsx', line: 1, column: 1 };
  const graph = { components: [card], connections: [], roots: [card.id], scanned: 2, truncated: false };
  const result = await build({
    entryPoints: ['src/extension.ts'], bundle: true, platform: 'node', format: 'cjs', write: false, external: ['vscode'],
    plugins: [{ name: 'fixture-analysis', setup(build) {
      build.onLoad({ filter: /\/analyzer\.ts$/ }, () => ({ contents: `export function analyzeProject() { return ${JSON.stringify(graph)}; }`, loader: 'ts' }));
      build.onLoad({ filter: /\/fileExplorer\.ts$/ }, () => ({ contents: 'export function registerFileExplorer() {}', loader: 'ts' }));
    } }],
  });
  const commands = {};
  const posted = [];
  const notices = [];
  let receive;
  let panels = 0;
  let revealed = 0;
  const disposable = { dispose() {} };
  const uri = file => ({ scheme: 'file', fsPath: file });
  const workspace = { uri: uri('/workspace'), name: 'workspace' };
  const api = {
    ViewColumn: { Active: -1 },
    commands: { registerCommand: (name, handler) => { commands[name] = handler; return disposable; }, executeCommand: async () => {} },
    Uri: { file: uri, joinPath: (base, ...parts) => uri([base.fsPath, ...parts].join('/')) },
    RelativePattern: class {},
    EventEmitter: class { constructor() { this.event = () => ({ dispose() {} }); } fire() {} dispose() {} },
    languages: { registerCodeLensProvider: () => ({ dispose() {} }) },
    workspace: {
      workspaceFolders: [workspace], isTrusted: true,
      getWorkspaceFolder: file => file.fsPath.startsWith('/workspace/') ? workspace : undefined,
      getConfiguration: () => ({ get: (_name, fallback) => fallback }),
      findFiles: async () => [uri('/workspace/src/Card.tsx')],
      onDidSaveTextDocument: () => disposable,
      onDidChangeConfiguration: () => disposable, onDidGrantWorkspaceTrust: () => disposable, onDidChangeWorkspaceFolders: () => disposable,
      createFileSystemWatcher: () => ({ ...disposable, onDidChange: () => disposable, onDidCreate: () => disposable, onDidDelete: () => disposable }),
    },
    window: {
      showInformationMessage: async message => { notices.push(message); },
      showWarningMessage: async () => {},
      createWebviewPanel: () => {
        panels++;
        return { visible: true, reveal: () => { revealed++; }, onDidDispose: () => disposable, onDidChangeViewState: () => disposable, webview: {
          set html(_value) {}, cspSource: 'test', asWebviewUri: () => 'test',
          postMessage: async message => { posted.push(message); },
          onDidReceiveMessage: handler => { receive = handler; return disposable; },
        } };
      },
      registerWebviewViewProvider: () => disposable, onDidChangeActiveTextEditor: () => disposable, onDidCloseTerminal: () => disposable, onDidChangeTextEditorSelection: () => disposable,
    },
  };
  const module = { exports: {} };
  vm.runInNewContext(result.outputFiles[0].text, { module, exports: module.exports, require: name => name === 'vscode' ? api : require(name), setTimeout, clearTimeout, setInterval, clearInterval });
  module.exports.activate({ subscriptions: [], extensionUri: uri('/extension'), globalState: { get() {}, async update() {} }, workspaceState: { get: (_key, fallback) => fallback, async update() {} } });

  // From the Explorer: a Uri. The map opens, scans, then selects.
  await commands['reactAtlas.revealInMap'](uri('/workspace/src/Card.tsx'));
  assert.equal(panels, 1);
  await receive({ type: 'ready' });
  await sleep(10);
  const types = posted.map(m => m.type);
  assert.ok(types.indexOf('graph') < types.indexOf('reveal'), 'the graph arrives before the selection');
  assert.equal(posted.at(-1).file, 'src/Card.tsx');

  // From Component Files: a node with a uri. The open map is brought forward, not opened again.
  await commands['reactAtlas.revealInMap']({ uri: uri('/workspace/src/Card.tsx'), folder: false });
  assert.equal(panels, 1);
  assert.equal(revealed, 1);
  assert.equal(posted.filter(m => m.type === 'reveal').length, 2);
  assert.equal(posted.at(-1).component, undefined);

  // From CodeLens: the component's name selects that component; the Explorer's selection array is not a name.
  await commands['reactAtlas.revealInMap'](uri('/workspace/src/Card.tsx'), 'Card');
  assert.deepEqual({ ...posted.at(-1) }, { type: 'reveal', file: 'src/Card.tsx', component: 'Card' });
  await commands['reactAtlas.revealInMap'](uri('/workspace/src/Card.tsx'), [uri('/workspace/src/Card.tsx')]);
  assert.equal(posted.at(-1).component, undefined);
  posted.splice(posted.length - 2, 2);

  // Files without components, and files from elsewhere, explain instead.
  await commands['reactAtlas.revealInMap'](uri('/workspace/src/useThing.ts'));
  await commands['reactAtlas.revealInMap'](uri('/other/App.tsx'));
  assert.match(notices[0], /No React components were found in useThing\.ts/);
  assert.match(notices[1], /outside workspace/);
  assert.equal(posted.filter(m => m.type === 'reveal').length, 2);
});
