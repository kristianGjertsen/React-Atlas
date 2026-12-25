import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { build } from 'esbuild';

const require = createRequire(import.meta.url);
const load = async entry => {
  const result = await build({ entryPoints: [entry], bundle: true, platform: 'node', format: 'cjs', write: false, external: ['vscode', 'typescript'] });
  return result.outputFiles[0].text;
};
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

test('descendants follow source identity through shared components and cycles', async () => {
  const module = { exports: {} };
  vm.runInNewContext(await load('src/previewFollow.ts'), { module, exports: module.exports, require });
  const { descendantsOf, shouldSwitch } = module.exports;
  const edge = (from, to) => ({ id: from + to, from, to, line: 1, order: 0 });
  const graph = { components: [], roots: [], scanned: 0, truncated: false, connections: [
    edge('a#A', 'b#B'), edge('a#A', 'c#C'), edge('b#B', 'shared#S'), edge('c#C', 'shared#S'),
    edge('shared#S', 'loop#L'), edge('loop#L', 'shared#S'), edge('other#Card', 'x#X'),
  ] };
  assert.deepEqual(Array.from(descendantsOf(graph, 'a#A')).sort(), ['b#B', 'c#C', 'loop#L', 'shared#S']);
  assert.deepEqual([...descendantsOf(graph, 'shared#S')].sort(), ['loop#L', 'shared#S']);
  assert.equal(descendantsOf(graph, 'a#A').has('x#X'), false, 'a component with the same name elsewhere is not a child');
  const ask = (mode, next, inside, explicit = false) => shouldSwitch({ mode, explicit, current: 'a#A', next, inSubtree: () => inside });
  assert.equal(ask('smart', 'b#B', true), false);
  assert.equal(ask('smart', 'x#X', false), true);
  assert.equal(ask('editor', 'b#B', true), true);
  assert.equal(ask('locked', 'x#X', false), false);
  assert.equal(ask('locked', 'x#X', false, true), true);
  for (const mode of ['smart', 'editor', 'page', 'locked']) assert.equal(ask(mode, undefined, false, true), false, 'files without components keep the preview');
});

test('Page mode finds the nearest page, keeps the current one and never picks the app root', async () => {
  const module = { exports: {} };
  vm.runInNewContext(await load('src/previewFollow.ts'), { module, exports: module.exports, require });
  const { pageOf, routeOf } = module.exports;
  const component = (id, renders = { jsx: 1, host: 1 }) => ({ id, name: id.split('#')[1], file: id.split('#')[0], line: 1, renders });
  const edge = (from, to, route) => ({ id: from + to, from, to, line: 1, order: 0, ...(route !== undefined ? { route } : {}) });
  const graph = { roots: ['App.tsx#App'], scanned: 0, truncated: false,
    components: ['App.tsx#App', 'pages/Home.tsx#Home', 'pages/Users.tsx#Users', 'Navbar.tsx#Navbar', 'List.tsx#List', 'Button.tsx#Button'].map(id => component(id)),
    connections: [
      edge('App.tsx#App', 'Navbar.tsx#Navbar'), edge('App.tsx#App', 'pages/Home.tsx#Home', '/'), edge('App.tsx#App', 'pages/Users.tsx#Users', '/users/:id'),
      edge('pages/Home.tsx#Home', 'Button.tsx#Button'), edge('pages/Users.tsx#Users', 'List.tsx#List'), edge('List.tsx#List', 'Button.tsx#Button'),
      edge('Navbar.tsx#Navbar', 'Button.tsx#Button'),
    ] };
  assert.equal(pageOf(graph, 'pages/Users.tsx#Users'), 'pages/Users.tsx#Users', 'a page is its own page');
  assert.equal(pageOf(graph, 'List.tsx#List'), 'pages/Users.tsx#Users');
  assert.equal(pageOf(graph, 'Button.tsx#Button'), 'pages/Home.tsx#Home', 'the nearest page');
  assert.equal(pageOf(graph, 'Button.tsx#Button', 'pages/Users.tsx#Users'), 'pages/Users.tsx#Users', 'the page in the preview wins when it renders the component');
  assert.equal(pageOf(graph, 'Button.tsx#Button', 'Navbar.tsx#Navbar'), 'pages/Home.tsx#Home', 'a preferred non-page is ignored');
  assert.equal(pageOf(graph, 'Navbar.tsx#Navbar'), undefined, 'rendered only by the app root: no page');
  assert.equal(pageOf(graph, 'App.tsx#App'), undefined);
  assert.equal(routeOf(graph, 'pages/Users.tsx#Users'), '/users/:id');
  assert.equal(routeOf(graph, 'List.tsx#List'), undefined);
});

test('Live Preview follows by mode, keeps the preview in its subtree and remembers the mode', async t => {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'component-follow-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const sources = {
    'src/App.tsx': "import { Page } from './Page';\nexport function App() { return <Route path=\"/users/:userId\" element={<Page />} />; }\n",
    'src/Page.tsx': "import { Card } from './Card';\nexport function Page() { return <section><Card /></section>; }\n",
    'src/Card.tsx': "export function Card({ deep }: { deep?: boolean }) { return <div>{deep ? null : <Badge />}</div>; }\nexport function Badge() { return <span><Card deep /></span>; }\n",
    'src/Other.tsx': "import { Card } from './Card';\nexport function Other() { return <p />; }\n",
    'src/theme.tsx': "import { createContext } from 'react';\nexport const ThemeContext = createContext(null);\nexport function useTheme() { return null; }\n",
  };
  for (const [file, text] of Object.entries(sources)) { mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); writeFileSync(path.join(root, file), text); }
  mkdirSync(path.join(root, 'node_modules/.cache/react-atlas'), { recursive: true });
  writeFileSync(path.join(root, 'node_modules/.cache/react-atlas/server.json'), JSON.stringify({ root, url: 'http://localhost:5199/', pid: process.pid }));

  const disposable = { dispose() {} };
  const uri = fsPath => ({ scheme: 'file', fsPath, toString: () => 'file://' + fsPath });
  const folder = { uri: uri(root), name: 'demo', index: 0 };
  const editorFor = (file, marker) => {
    const text = sources[file];
    return { document: { uri: uri(path.join(root, file)), languageId: 'typescriptreact', getText: () => text, offsetAt: offset => offset }, selection: { active: text.indexOf(marker) } };
  };
  const stored = new Map();
  const globalState = { get: key => stored.get(key), update: async (key, value) => { stored.set(key, value); } };

  function activate() {
    const handlers = {};
    const commands = {};
    let provider;
    const subscriptions = [];
    const api = {
      ViewColumn: { Beside: -2 },
      Uri: { file: uri, joinPath: (base, ...parts) => uri(path.join(base.fsPath, ...parts)) },
      RelativePattern: class {},
      commands: { registerCommand: (name, handler) => { commands[name] = handler; return disposable; }, executeCommand: async () => {} },
      workspace: {
        isTrusted: true, workspaceFolders: [folder],
        getWorkspaceFolder: () => folder,
        getConfiguration: () => ({ get: (_name, fallback) => fallback }),
        findFiles: async () => Object.keys(sources).map(file => uri(path.join(root, file))),
        onDidSaveTextDocument: () => disposable,
        createFileSystemWatcher: () => ({ ...disposable, onDidChange: () => disposable, onDidCreate: () => disposable, onDidDelete: () => disposable }),
      },
      window: {
        activeTextEditor: undefined,
        registerWebviewViewProvider: (_id, value) => { provider = value; return disposable; },
        onDidChangeActiveTextEditor: handler => { handlers.editor = handler; return disposable; },
        onDidChangeTextEditorSelection: handler => { handlers.selection = handler; return disposable; },
      },
    };
    const module = { exports: {} };
    vm.runInNewContext(bundle, { module, exports: module.exports, require: name => name === 'vscode' ? api : require(name), setTimeout, clearTimeout, setInterval, clearInterval, URL, process });
    const live = module.exports.registerLivePreview({ subscriptions, extensionUri: uri('/extension'), globalState });
    const messages = [];
    let receive;
    const webview = { cspSource: 'test', asWebviewUri: value => value.fsPath, postMessage: async message => { messages.push(message); return true; }, onDidReceiveMessage: handler => { receive = handler; return disposable; } };
    const view = { webview, visible: true, show() {}, onDidChangeVisibility: () => disposable, onDidDispose: () => disposable };
    api.window.activeTextEditor = editorFor('src/Page.tsx', '<section>');
    provider.resolveWebviewView(view);
    const stop = () => { for (const item of subscriptions) item.dispose(); };
    return { api, handlers, commands, messages, live, send: message => receive(message), stop };
  }
  const bundle = await load('src/livePreview.ts');

  const app = activate();
  t.after(app.stop);
  const targets = () => app.messages.filter(message => message.type === 'target');
  /** Waits until the newest target message matches, so negative checks run after the host settled. */
  async function expectTarget(name, editing) {
    for (let waited = 0; waited < 8000; waited += 50) {
      const last = targets().at(-1);
      if (last && last.name === name && last.editing?.name === editing) break;
      await sleep(50);
    }
    const last = targets().at(-1);
    assert.equal(last?.name, name);
    assert.equal(last?.editing?.name, editing);
    assert.match(last.url, /__react_atlas_preview__\/\?target=src%2F/);
  }
  const go = async (file, marker) => { app.handlers.editor(editorFor(file, marker)); await sleep(250); };

  app.send({ type: 'ready' });
  await sleep(50);
  assert.equal(app.messages.find(message => message.type === 'follow')?.mode, 'smart', 'Smart Follow is the default');
  await expectTarget('Page');

  // Smart Follow: children, shared components and cycles keep the previewed root.
  await go('src/Card.tsx', '<div>'); await expectTarget('Page', 'Card');
  await go('src/Card.tsx', '<span>'); await expectTarget('Page', 'Badge');
  assert.equal(targets().filter(message => message.name !== 'Page').length, 0, 'no other component was loaded');
  // Files without components keep the preview.
  await go('src/theme.tsx', 'createContext(null)'); await expectTarget('Page');
  // Outside the subtree: switch, and the new preview is the root from now on.
  await go('src/Other.tsx', '<p'); await expectTarget('Other');
  await go('src/Card.tsx', '<div>'); await expectTarget('Card');
  await go('src/Card.tsx', '<span>'); await expectTarget('Card', 'Badge');

  // The eye in the map previews without the editor, and the 2 s poll does not undo it.
  await app.live.previewComponent(path.join(root, 'src/Other.tsx'), 'Other');
  await expectTarget('Other');
  await sleep(2300);
  assert.equal(targets().at(-1).name, 'Other', 'kept until you navigate');
  await go('src/Page.tsx', '<section>'); await expectTarget('Page');
  await go('src/Card.tsx', '<div>'); await expectTarget('Page', 'Card');

  // Locked keeps the preview; the explicit preview action overrides it.
  app.send({ type: 'follow', mode: 'locked' });
  await go('src/Other.tsx', '<p'); await expectTarget('Page', 'Other');
  assert.deepEqual({ ...targets().at(-1).editing }, { id: 'src/Other.tsx#Other', name: 'Other', file: 'Other.tsx' }, 'Locked outlines the component at the cursor too');
  app.api.window.activeTextEditor = editorFor('src/Other.tsx', '<p');
  await app.commands['reactAtlas.preview']();
  await expectTarget('Other');

  // Follow Editor previews every component at the cursor.
  app.send({ type: 'follow', mode: 'editor' });
  await go('src/Card.tsx', '<span>'); await expectTarget('Badge');
  await go('src/Page.tsx', '<section>'); await expectTarget('Page');
  await go('src/theme.tsx', 'createContext(null)'); await expectTarget('Page');

  // Page mode: the page that renders the component, with the component outlined, at the page's route.
  app.send({ type: 'follow', mode: 'page' });
  await go('src/Card.tsx', '<span>'); await expectTarget('Page', 'Badge');
  assert.equal(new URL(targets().at(-1).url).searchParams.get('route'), '/users/:userId');
  await go('src/Card.tsx', '<div>'); await expectTarget('Page', 'Card');
  await go('src/Page.tsx', '<section>'); await expectTarget('Page');
  // No page renders Other: it is shown on its own, and the view says so.
  await go('src/Other.tsx', '<p'); await expectTarget('Other');
  assert.equal(targets().at(-1).page, 'none');
  // The eye still previews the component itself; navigating finds its page again.
  await app.live.previewComponent(path.join(root, 'src/Card.tsx'), 'Card');
  await expectTarget('Card');
  await go('src/Card.tsx', '<div>'); await expectTarget('Page', 'Card');

  // Selecting in the map updates an open preview, as the follow mode says, and stays until you navigate.
  const card = path.join(root, 'src/Card.tsx');
  await app.live.showSelection(card, 'Badge'); await expectTarget('Page', 'Badge');
  app.send({ type: 'follow', mode: 'smart' });
  await app.live.showSelection(card, 'Badge'); await expectTarget('Badge');
  await sleep(2300);
  assert.equal(targets().at(-1).name, 'Badge', 'the poll keeps the selection');
  app.send({ type: 'follow', mode: 'locked' });
  await app.live.showSelection(path.join(root, 'src/Other.tsx'), 'Other');
  await sleep(300);
  assert.equal(targets().at(-1).name, 'Badge', 'Locked keeps the preview');
  app.send({ type: 'follow', mode: 'page' });
  await go('src/Card.tsx', '<div>'); await expectTarget('Page', 'Card');
  app.stop();

  // The mode is remembered between sessions.
  const again = activate();
  t.after(again.stop);
  again.send({ type: 'ready' });
  await sleep(50);
  assert.equal(again.messages.find(message => message.type === 'follow')?.mode, 'page');
  again.stop();
});
