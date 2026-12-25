import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { readdirSync, mkdtempSync, mkdirSync, writeFileSync, rmSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const bundle = await build({ entryPoints: ['src/fileExplorer.ts'], bundle: true, platform: 'node', format: 'cjs', write: false, external: ['vscode', 'typescript'] });

function fakeVscode(root) {
  const uri = fsPath => ({ scheme: 'file', fsPath, toString: () => 'file://' + fsPath });
  const workspace = { uri: uri(root), name: path.basename(root), index: 0 };
  const commands = new Map();
  const status = [];
  const tabs = [];
  let view;
  const disposable = { dispose() {} };
  const event = () => disposable;
  class EventEmitter { listeners = []; event = listener => { this.listeners.push(listener); return disposable; }; fire(value) { this.listeners.forEach(l => l(value)); } }
  const api = {
    EventEmitter,
    TreeItem: class { constructor(resource, collapsibleState) { this.resourceUri = resource; this.collapsibleState = collapsibleState; } },
    TreeItemCollapsibleState: { None: 0, Collapsed: 1, Expanded: 2 },
    FileType: { File: 1, Directory: 2 },
    ViewColumn: { Beside: -2 },
    DataTransferItem: class { constructor(value) { this.value = value; } },
    RelativePattern: class { constructor(base, pattern) { this.base = base; this.pattern = pattern; } },
    Uri: { file: uri, joinPath: (base, ...parts) => uri(path.join(base.fsPath, ...parts)) },
    env: { clipboard: { writeText: async () => {} } },
    commands: { registerCommand: (name, handler) => { commands.set(name, handler); return disposable; }, executeCommand: async () => {} },
    window: {
      createTreeView: (_id, options) => (view = { ...options, visible: true, selection: [], reveal: async () => {}, onDidChangeVisibility: event, dispose() {} }),
      tabGroups: { all: [{ tabs }], close: async closing => { for (const tab of closing) tabs.splice(tabs.indexOf(tab), 1); } },
      showTextDocument: async document => { if (!tabs.some(t => t.input.uri.fsPath === document.uri.fsPath)) tabs.push({ input: { uri: document.uri }, isDirty: false, isPinned: false }); },
      setStatusBarMessage: message => { status.push(message); return disposable; },
      showWarningMessage: async () => undefined, onDidChangeActiveTextEditor: event, activeTextEditor: undefined,
    },
    workspace: {
      workspaceFolders: [workspace],
      getWorkspaceFolder: () => workspace,
      getConfiguration: section => ({ get: (key, fallback) => section === 'files' && key === 'exclude' ? { '**/.git': true, '**/.DS_Store': true } : fallback }),
      openTextDocument: async file => ({ uri: file }),
      fs: { readDirectory: async folder => readdirSync(folder.fsPath, { withFileTypes: true }).map(e => [e.name, e.isDirectory() ? 2 : 1]) },
      findFiles: async pattern => {
        const extensions = pattern.pattern.includes('html') ? ['.html'] : ['.tsx', '.jsx', '.ts', '.js', '.mjs', '.cjs'];
        return readdirSync(root, { recursive: true }).filter(f => !/(^|[\\/])(node_modules|dist)([\\/]|$)/.test(f) && extensions.includes(path.extname(f))).map(f => uri(path.join(root, f)));
      },
      createFileSystemWatcher: () => ({ ...disposable, onDidChange: event, onDidCreate: event, onDidDelete: event }),
      onDidRenameFiles: event, onDidChangeWorkspaceFolders: event, onDidChangeConfiguration: event,
    },
  };
  return { api, commands, status, uri, tabs, get view() { return view; } };
}

function activate(root, memento) {
  const fake = fakeVscode(root);
  const module = { exports: {} };
  new Function('module', 'exports', 'require', bundle.outputFiles[0].text)(module, module.exports, name => name === 'vscode' ? fake.api : require(name));
  module.exports.registerFileExplorer({ subscriptions: [], workspaceState: memento, extensionUri: fake.uri('/extension') });
  return fake;
}
const memento = () => { const data = new Map(); return { get: key => data.get(key), update: async (key, value) => { data.set(key, value); } }; };
const label = node => path.basename(node.uri.fsPath) + (node.folder ? '/' : '');

test('Component Files: flow order, drag-and-drop to Manual, persistence and renames, without touching files', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'ra-files-'));
  try {
    cpSync(path.resolve('demo/src'), path.join(root, 'src'), { recursive: true });
    cpSync(path.resolve('demo/index.html'), path.join(root, 'index.html'));
    writeFileSync(path.join(root, 'README.md'), '# demo');
    writeFileSync(path.join(root, '.DS_Store'), '');
    mkdirSync(path.join(root, 'docs'));
    const before = JSON.stringify(readdirSync(root, { recursive: true }).sort());
    const state = memento();
    let fake = activate(root, state);
    let provider = fake.view.treeDataProvider;
    assert.equal(fake.view.description, 'Component Flow');

    const top = await provider.getChildren();
    assert.deepEqual(top.map(label), ['src/', 'docs/', 'index.html', 'README.md']);
    const src = await provider.getChildren(top[0]);
    const components = await provider.getChildren(src.find(n => label(n) === 'components/'));
    assert.deepEqual(components.map(label), ['Header.tsx', 'Hero.tsx', 'Action.tsx', 'Projects.tsx', 'ProjectCard.tsx', 'Footer.tsx']);
    const item = provider.getTreeItem(components[0]);
    assert.equal(item.command.command, 'reactAtlas.files.open');
    assert.equal(item.resourceUri, components[0].uri);
    // Menus read the file type from the item, not from whichever editor happens to be active.
    assert.equal(item.contextValue, 'file.source');
    assert.equal(provider.getTreeItem(top.find(n => label(n) === 'README.md')).contextValue, 'file');
    assert.equal(provider.getTreeItem(top[0]).contextValue, 'folder');
    // Component files get the component icon; the app root, folders and other files keep the theme icon.
    assert.equal(item.iconPath.fsPath, path.join('/extension', 'icons', 'component.svg'));
    assert.equal(provider.getTreeItem(src.find(n => label(n) === 'App.tsx')).iconPath, undefined);
    assert.equal(provider.getTreeItem(top.find(n => label(n) === 'README.md')).iconPath, undefined);
    assert.equal(provider.getTreeItem(top[0]).iconPath, undefined);

    // Drag Footer onto Header: switches to Manual and keeps the rest of the flow order.
    const data = new Map();
    provider.handleDrag([components[5]], data);
    assert.match(data.get('text/uri-list').value, /Footer\.tsx$/);
    await provider.handleDrop(components[0], data);
    assert.equal(fake.view.description, 'Manual');
    const manual = (await provider.getChildren(src.find(n => label(n) === 'components/'))).map(label);
    assert.deepEqual(manual, ['Footer.tsx', 'Header.tsx', 'Hero.tsx', 'Action.tsx', 'Projects.tsx', 'ProjectCard.tsx']);

    // A file can be placed above a folder in Manual mode.
    const drag = new Map();
    provider.handleDrag([top[3]], drag);
    await provider.handleDrop(top[0], drag);
    assert.deepEqual((await provider.getChildren()).map(label), ['README.md', 'src/', 'docs/', 'index.html']);

    // Dropping into another folder never moves anything.
    const across = new Map();
    provider.handleDrag([components[2]], across);
    await provider.handleDrop(top[2], across);
    assert.match(fake.status.at(-1), /never moved/);

    // Keyboard move and persistence across a restart with the same workspace state.
    await fake.commands.get('reactAtlas.files.moveDown')(components[0]);
    fake = activate(root, state);
    provider = fake.view.treeDataProvider;
    assert.equal(fake.view.description, 'Manual');
    const reopenedSrc = (await provider.getChildren()).find(n => label(n) === 'src/');
    const folder = (await provider.getChildren(reopenedSrc)).find(n => label(n) === 'components/');
    assert.deepEqual((await provider.getChildren(folder)).map(label), ['Footer.tsx', 'Hero.tsx', 'Header.tsx', 'Action.tsx', 'Projects.tsx', 'ProjectCard.tsx']);

    // A rename made in VS Code keeps the saved slot.
    const old = fake.uri(path.join(root, 'src/components/Hero.tsx'));
    const renamed = fake.uri(path.join(root, 'src/components/Intro.tsx'));
    await provider.renamed([{ oldUri: old, newUri: renamed }]);
    const saved = state.get('reactAtlas.files.manualOrder')[folder.uri.toString()];
    assert.deepEqual(saved.slice(0, 3), ['Footer.tsx', 'Intro.tsx', 'Header.tsx']);

    await fake.commands.get('reactAtlas.files.sortFlow')();
    assert.equal((await provider.getChildren(folder)).map(label)[0], 'Header.tsx');
    assert.equal(JSON.stringify(readdirSync(root, { recursive: true }).sort()), before, 'the filesystem is unchanged');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('opening files from Component Files replaces the last tab it opened, but keeps edited and already-open tabs', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'ra-tabs-'));
  try {
    for (const name of ['a.tsx', 'b.tsx', 'c.tsx', 'd.tsx']) writeFileSync(path.join(root, name), '');
    const fake = activate(root, memento());
    const open = fake.commands.get('reactAtlas.files.open');
    const file = name => fake.uri(path.join(root, name));
    const names = () => fake.tabs.map(t => path.basename(t.input.uri.fsPath));
    await open(file('a.tsx'));
    await open(file('b.tsx'));
    assert.deepEqual(names(), ['b.tsx']);
    fake.tabs[0].isDirty = true;
    await open(file('c.tsx'));
    assert.deepEqual(names(), ['b.tsx', 'c.tsx'], 'unsaved changes are never closed');
    fake.tabs.push({ input: { uri: file('d.tsx') }, isDirty: false, isPinned: false });
    await open(file('d.tsx'));
    await open(file('a.tsx'));
    assert.deepEqual(names(), ['b.tsx', 'd.tsx', 'a.tsx'], 'a file the user already had open stays open');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('Delete asks first, then moves only the selected files to the trash and reports failures', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'ra-delete-'));
  try {
    for (const name of ['a.tsx', 'b.tsx', 'c.tsx']) writeFileSync(path.join(root, name), '');
    mkdirSync(path.join(root, 'folder'));
    const fake = activate(root, memento());
    const deleted = [], questions = [], errors = [];
    let answer;
    fake.api.window.showWarningMessage = async (message, options) => { questions.push([message, options]); return answer; };
    fake.api.window.showErrorMessage = async message => { errors.push(message); };
    fake.api.workspace.fs.delete = async (uri, options) => {
      if (uri.fsPath.endsWith('c.tsx')) throw new Error('no access');
      deleted.push([path.basename(uri.fsPath), options.useTrash]);
    };
    const nodes = await fake.view.treeDataProvider.getChildren();
    const node = name => nodes.find(n => path.basename(n.uri.fsPath) === name);
    const remove = fake.commands.get('reactAtlas.files.delete');

    await remove(node('a.tsx'));
    assert.equal(questions[0][0], "Delete 'a.tsx'?");
    assert.equal(questions[0][1].modal, true);
    assert.deepEqual(deleted, [], 'cancelling deletes nothing');

    answer = 'Move to Trash';
    await remove(node('folder'));
    assert.equal(questions.length, 1, 'folders are never deleted');

    await remove(node('a.tsx'), [node('a.tsx'), node('folder'), node('c.tsx')]);
    assert.deepEqual(deleted, [['a.tsx', true]]);
    assert.match(errors[0], /c\.tsx: no access/);

    fake.view.selection = [node('b.tsx')];
    await remove();
    assert.deepEqual(deleted.at(-1), ['b.tsx', true]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
