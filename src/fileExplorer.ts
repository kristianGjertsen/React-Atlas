import * as vscode from 'vscode';
import * as path from 'node:path';
import { analyzeProject, compilerOptionsFor } from './analyzer';
import { findSources, SCAN_EXCLUDE } from './scan';
import { openReplacing } from './openReplacing';
import { classify, type Kind } from '../webview/lib/classify';
import type { ComponentGraph } from './model';
import {
  entryFiles, excludeMatcher, flowOrder, flowRanks, folderRanks, importGraph, manualOrder, moveNames, shiftName,
  type Entry, type SortMode,
} from './fileOrder';

/** Files that can define React components, as the Reveal in React Atlas action accepts them. */
const SOURCE = /\.(tsx|jsx|ts|js|mts|mjs)$/i;

const VIEW = 'reactAtlas.files';
const MIME = 'application/vnd.code.tree.reactatlas.files';
const MODE_KEY = 'reactAtlas.files.mode';
const ORDER_KEY = 'reactAtlas.files.manualOrder';

interface FileNode {
  uri: vscode.Uri;
  folder: boolean;
  workspace: vscode.WorkspaceFolder;
  parent?: FileNode;
  isRoot?: boolean;
}
interface Flow { ranks: Map<string, number>; folders: Map<string, number>; signature: string; icons: FileIcons; iconSignature: string }

/** Workspace-relative file -> the icon shown for it. Pages, the app root and non-component files keep the theme icon. */
type FileIcons = Map<string, 'component' | 'layout'>;
const KIND_RANK: Record<Kind, number> = { component: 1, wrapper: 1, utility: 1, layout: 2, page: 3, root: 3 };

/** A file defining several components is shown as its most significant one: page or root, then layout, then component. */
function fileIcons(graph: ComponentGraph): FileIcons {
  const fileOf = new Map(graph.components.map(c => [c.id, c.file]));
  const best = new Map<string, Kind>();
  for (const [id, info] of classify(graph)) {
    const file = fileOf.get(id);
    if (!file) continue;
    const current = best.get(file);
    if (!current || KIND_RANK[info.kind] > KIND_RANK[current]) best.set(file, info.kind);
  }
  const icons: FileIcons = new Map();
  for (const [file, kind] of best) {
    if (kind === 'layout') icons.set(file, 'layout');
    else if (KIND_RANK[kind] === 1) icons.set(file, 'component');
  }
  return icons;
}

const slash = (s: string) => s.split(path.sep).join('/');
const relativeTo = (workspace: vscode.WorkspaceFolder, uri: vscode.Uri) => slash(path.relative(workspace.uri.fsPath, uri.fsPath));
const keyOf = (uri: vscode.Uri) => uri.toString();
const parentKey = (node: FileNode) => keyOf(node.parent?.uri ?? node.workspace.uri);
const nameOf = (uri: vscode.Uri) => path.basename(uri.fsPath);

/** Order lives only in workspaceState: no file, name or import on disk is changed. */
class FileOrderProvider implements vscode.TreeDataProvider<FileNode>, vscode.TreeDragAndDropController<FileNode> {
  readonly dropMimeTypes = [MIME];
  readonly dragMimeTypes = [MIME, 'text/uri-list'];
  private readonly changed = new vscode.EventEmitter<FileNode | undefined | void>();
  readonly onDidChangeTreeData = this.changed.event;
  private readonly nodes = new Map<string, FileNode>();
  private readonly flows = new Map<string, Promise<Flow>>();
  private readonly shown = new Map<string, string[]>();
  /** Icons per workspace, from the last finished analysis. */
  private readonly icons = new Map<string, FileIcons>();
  view?: vscode.TreeView<FileNode>;
  /** The top level has been listed: before that, VS Code cannot reveal a node in the tree. */
  loaded = false;

  constructor(private readonly state: vscode.Memento, private readonly extensionUri: vscode.Uri) {}

  get mode(): SortMode { return this.state.get<SortMode>(MODE_KEY) === 'manual' ? 'manual' : 'flow'; }
  private get manual() { return this.state.get<Record<string, string[]>>(ORDER_KEY) ?? {}; }
  private async saveManual(next: Record<string, string[]>) { await this.state.update(ORDER_KEY, next); }

  async setMode(mode: SortMode) {
    await this.state.update(MODE_KEY, mode);
    await vscode.commands.executeCommand('setContext', 'reactAtlas.files.mode', mode);
    this.describe();
    this.refresh();
  }
  describe() {
    if (this.view) this.view.description = this.mode === 'flow' ? 'Component Flow' : 'Manual';
  }
  refresh(node?: FileNode) { this.changed.fire(node); }

  /** Re-analyzes only when asked; the tree refreshes only if the flow order actually changed. */
  invalidateFlow(workspace: vscode.WorkspaceFolder) {
    const key = keyOf(workspace.uri);
    const previous = this.flows.get(key);
    if (!previous) return;
    this.flows.delete(key);
    if (!this.view?.visible) { this.icons.delete(key); return; }
    void Promise.all([previous.catch(() => undefined), this.flow(workspace)]).then(([before, after]) => {
      this.icons.set(key, after.icons);
      const reordered = this.mode === 'flow' && before?.signature !== after.signature;
      if (reordered || before?.iconSignature !== after.iconSignature) this.refresh();
    }, () => {});
  }

  private flow(workspace: vscode.WorkspaceFolder) {
    const key = keyOf(workspace.uri);
    let flow = this.flows.get(key);
    if (!flow) {
      flow = (async () => {
        const root = workspace.uri.fsPath;
        const { files } = await findSources(workspace, '**/*.{tsx,jsx,ts,js,mjs,cjs}');
        const html = await vscode.workspace.findFiles(new vscode.RelativePattern(workspace, '**/*.html'), SCAN_EXCLUDE, 50);
        const relative = files.map(file => slash(path.relative(root, file)));
        const htmlFiles = html.map(uri => relativeTo(workspace, uri)).sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b));
        const graph = analyzeProject(root, files);
        const imports = importGraph(root, relative, compilerOptionsFor(root));
        const ranks = flowRanks(graph, imports, entryFiles(root, relative, htmlFiles));
        const icons = fileIcons(graph);
        const iconSignature = [...icons].map(([file, icon]) => file + ':' + icon).sort().join('\n');
        return { ranks, folders: folderRanks(ranks), signature: [...ranks.keys()].join('\n'), icons, iconSignature };
      })();
      this.flows.set(key, flow);
      flow.catch(() => this.flows.delete(key));
    }
    return flow;
  }

  private node(uri: vscode.Uri, folder: boolean, workspace: vscode.WorkspaceFolder, parent?: FileNode, isRoot = false) {
    const key = keyOf(uri);
    const existing = this.nodes.get(key);
    if (existing && existing.folder === folder && existing.parent === parent) return existing;
    const node: FileNode = { uri, folder, workspace, parent, isRoot };
    this.nodes.set(key, node);
    return node;
  }

  private excluded(workspace: vscode.WorkspaceFolder) {
    return excludeMatcher(vscode.workspace.getConfiguration('files', workspace.uri).get<Record<string, unknown>>('exclude') ?? {});
  }

  getTreeItem(node: FileNode): vscode.TreeItem {
    const item = new vscode.TreeItem(node.uri, node.folder
      ? (node.isRoot ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.Collapsed)
      : vscode.TreeItemCollapsibleState.None);
    item.id = keyOf(node.uri);
    if (node.isRoot) item.label = node.workspace.name;
    // The file type is part of the context value: menus on custom tree items cannot read resourceExtname,
    // which would otherwise come from the active editor instead of the item.
    item.contextValue = node.isRoot ? 'root' : node.folder ? 'folder' : SOURCE.test(node.uri.fsPath) ? 'file.source' : 'file';
    item.tooltip = node.isRoot ? node.workspace.uri.fsPath : relativeTo(node.workspace, node.uri);
    if (!node.folder) {
      item.command = { command: 'reactAtlas.files.open', title: 'Open', arguments: [node.uri] };
      const icon = this.icons.get(keyOf(node.workspace.uri))?.get(relativeTo(node.workspace, node.uri));
      if (icon) item.iconPath = vscode.Uri.joinPath(this.extensionUri, 'icons', icon + '.svg');
    }
    return item;
  }

  getParent(node: FileNode) { return node.parent; }

  async getChildren(node?: FileNode): Promise<FileNode[]> {
    const folders = vscode.workspace.workspaceFolders ?? [];
    if (!node) {
      const top = folders.length === 1 ? await this.children(folders[0].uri, folders[0], undefined) : folders.map(folder => this.node(folder.uri, true, folder, undefined, true));
      this.loaded = true;
      return top;
    }
    return node.folder ? this.children(node.uri, node.workspace, node) : [];
  }

  private async children(uri: vscode.Uri, workspace: vscode.WorkspaceFolder, parent: FileNode | undefined) {
    let listing: [string, vscode.FileType][];
    try { listing = await vscode.workspace.fs.readDirectory(uri); } catch { return []; }
    const excluded = this.excluded(workspace);
    const parentRelative = uri.toString() === workspace.uri.toString() ? '' : relativeTo(workspace, uri);
    const entries: Entry[] = listing
      .filter(([name]) => !excluded(parentRelative ? parentRelative + '/' + name : name))
      .map(([name, type]) => ({ name, folder: (type & vscode.FileType.Directory) !== 0 }));
    let ordered: Entry[];
    const workspaceKey = keyOf(workspace.uri);
    if (this.mode === 'flow') {
      try {
        const flow = await this.flow(workspace);
        this.icons.set(workspaceKey, flow.icons);
        ordered = flowOrder(entries, parentRelative, flow.ranks, flow.folders);
      } catch {
        ordered = manualOrder(entries, undefined);
      }
    } else {
      ordered = manualOrder(entries, this.manual[keyOf(uri)]);
      // Manual order needs no analysis, so the list is shown at once and the icons follow when it finishes.
      if (!this.icons.has(workspaceKey)) {
        this.icons.set(workspaceKey, new Map());
        void this.flow(workspace).then(flow => { this.icons.set(workspaceKey, flow.icons); this.refresh(); }, () => {});
      }
    }
    this.shown.set(keyOf(uri), ordered.map(e => e.name));
    return ordered.map(e => this.node(vscode.Uri.joinPath(uri, e.name), e.folder, workspace, parent));
  }

  /** Builds the node chain for a file so the view can reveal it, like the native explorer. */
  async nodeFor(uri: vscode.Uri): Promise<FileNode | undefined> {
    const workspace = vscode.workspace.getWorkspaceFolder(uri);
    if (!workspace || uri.scheme !== 'file') return;
    const relative = relativeTo(workspace, uri);
    if (!relative || relative.startsWith('..') || this.excluded(workspace)(relative)) return;
    const multi = (vscode.workspace.workspaceFolders?.length ?? 0) > 1;
    let parent = multi ? this.node(workspace.uri, true, workspace, undefined, true) : undefined;
    let current = workspace.uri;
    const parts = relative.split('/');
    for (let i = 0; i < parts.length; i++) {
      current = vscode.Uri.joinPath(current, parts[i]);
      parent = this.node(current, i < parts.length - 1, workspace, parent);
    }
    return parent;
  }

  private async currentOrder(folder: vscode.Uri, workspace: vscode.WorkspaceFolder, parent: FileNode | undefined) {
    const shown = this.shown.get(keyOf(folder));
    if (shown) return shown;
    await this.children(folder, workspace, parent);
    return this.shown.get(keyOf(folder)) ?? [];
  }

  /** Saves a new order for one folder; reordering in Component Flow switches to Manual from what is shown. */
  private async reorder(sample: FileNode, change: (order: string[]) => string[]) {
    const folder = sample.parent?.uri ?? sample.workspace.uri;
    const before = await this.currentOrder(folder, sample.workspace, sample.parent);
    const after = change(before);
    if (after.join('\n') === before.join('\n')) return;
    await this.saveManual({ ...this.manual, [keyOf(folder)]: after });
    if (this.mode === 'flow') {
      await this.setMode('manual');
      vscode.window.setStatusBarMessage('$(list-ordered) Component Files: switched to Manual order', 4000);
    } else this.refresh(sample.parent);
  }

  handleDrag(source: readonly FileNode[], data: vscode.DataTransfer) {
    const nodes = source.filter(node => !node.isRoot);
    data.set(MIME, new vscode.DataTransferItem(nodes));
    data.set('text/uri-list', new vscode.DataTransferItem(nodes.map(node => node.uri.toString()).join('\r\n')));
  }

  async handleDrop(target: FileNode | undefined, data: vscode.DataTransfer) {
    const nodes = data.get(MIME)?.value as FileNode[] | undefined;
    if (!nodes?.length) return;
    const parent = parentKey(nodes[0]);
    if (nodes.some(node => parentKey(node) !== parent)) {
      vscode.window.setStatusBarMessage('Component Files: drag items from one folder at a time', 4000);
      return;
    }
    const names = nodes.map(node => nameOf(node.uri));
    const containing = nodes[0].parent?.uri ?? nodes[0].workspace.uri;
    // Dropping on the containing folder (or empty space at its level) moves items to the end.
    if (!target || (target.folder && keyOf(target.uri) === keyOf(containing))) {
      if (!target && nodes[0].parent && !nodes[0].parent.isRoot) return this.outside();
      return this.reorder(nodes[0], order => moveNames(order, names));
    }
    if (parentKey(target) !== parent) return this.outside();
    return this.reorder(nodes[0], order => moveNames(order, names, nameOf(target.uri)));
  }

  private outside() {
    vscode.window.setStatusBarMessage('Component Files only changes the order inside a folder. Files are never moved.', 5000);
  }

  move(node: FileNode, delta: -1 | 1) { return this.reorder(node, order => shiftName(order, nameOf(node.uri), delta)); }

  async resetFolder(node?: FileNode) {
    const folder = node ? (node.folder ? node.uri : node.parent?.uri ?? node.workspace.uri) : undefined;
    if (!folder) return;
    const next = { ...this.manual };
    delete next[keyOf(folder)];
    await this.saveManual(next);
    this.refresh();
  }

  async resetAll() {
    await this.saveManual({});
    this.refresh();
  }

  /** Keeps saved positions when files or folders are renamed in VS Code. */
  async renamed(files: readonly { oldUri: vscode.Uri; newUri: vscode.Uri }[]) {
    const next = { ...this.manual };
    let dirty = false;
    for (const { oldUri, newUri } of files) {
      const oldParent = keyOf(vscode.Uri.joinPath(oldUri, '..'));
      const newParent = keyOf(vscode.Uri.joinPath(newUri, '..'));
      const list = next[oldParent];
      if (list?.includes(nameOf(oldUri))) {
        next[oldParent] = oldParent === newParent
          ? list.map(name => name === nameOf(oldUri) ? nameOf(newUri) : name)
          : list.filter(name => name !== nameOf(oldUri));
        dirty = true;
      }
      const prefix = keyOf(oldUri);
      for (const key of Object.keys(next)) {
        if (key === prefix || key.startsWith(prefix + '/')) {
          next[keyOf(newUri) + key.slice(prefix.length)] = next[key];
          delete next[key];
          dirty = true;
        }
      }
    }
    if (dirty) await this.saveManual(next);
  }
}

/** Moves files to the trash after a confirmation. Folders are left alone. */
async function deleteFiles(nodes: readonly FileNode[]) {
  const files = nodes.filter(node => !node.folder);
  if (!files.length) return;
  const question = files.length === 1 ? `Delete '${nameOf(files[0].uri)}'?` : `Delete ${files.length} files?`;
  const names = files.slice(0, 10).map(node => relativeTo(node.workspace, node.uri));
  if (files.length > names.length) names.push(`and ${files.length - names.length} more`);
  const choice = await vscode.window.showWarningMessage(question, { modal: true, detail: names.join('\n') + '\n\nYou can restore from the Trash.' }, 'Move to Trash');
  if (choice !== 'Move to Trash') return;
  const failed: string[] = [];
  for (const { uri } of files) {
    try { await vscode.workspace.fs.delete(uri, { useTrash: true }); }
    catch (error) { failed.push(`${nameOf(uri)}: ${error instanceof Error ? error.message : String(error)}`); }
  }
  if (failed.length) void vscode.window.showErrorMessage('Could not delete ' + failed.join('; '));
}

export function registerFileExplorer(context: vscode.ExtensionContext) {
  const provider = new FileOrderProvider(context.workspaceState, context.extensionUri);
  const view = vscode.window.createTreeView(VIEW, { treeDataProvider: provider, dragAndDropController: provider, canSelectMany: true, showCollapseAll: true });
  provider.view = view;
  provider.describe();

  void vscode.commands.executeCommand('setContext', 'reactAtlas.files.mode', provider.mode);

  const selected = (node?: FileNode) => node ?? view.selection[0];
  let timers = new Map<string, ReturnType<typeof setTimeout>>();
  const sourceChanged = (uri: vscode.Uri) => {
    if (!/\.(tsx|jsx|ts|js|mjs|cjs|html|css|scss|sass|less)$/.test(uri.fsPath) || /[\\/](node_modules|\.git)[\\/]/.test(uri.fsPath)) return;
    const workspace = vscode.workspace.getWorkspaceFolder(uri);
    if (!workspace) return;
    const key = keyOf(workspace.uri);
    clearTimeout(timers.get(key));
    timers.set(key, setTimeout(() => provider.invalidateFlow(workspace), 800));
  };
  let structure: ReturnType<typeof setTimeout> | undefined;
  const structureChanged = (uri: vscode.Uri) => {
    // Git and package managers, and tools such as Vite writing caches in node_modules, change no file you work on.
    if (/[\\/](\.git|node_modules)([\\/]|$)/.test(uri.fsPath)) return;
    sourceChanged(uri);
    clearTimeout(structure);
    structure = setTimeout(() => provider.refresh(), 300);
  };
  const watcher = vscode.workspace.createFileSystemWatcher('**/*');

  const reveal = async (editor: vscode.TextEditor | undefined) => {
    if (!editor || !view.visible || !provider.loaded || vscode.workspace.getConfiguration('explorer').get('autoReveal') === false) return;
    const node = await provider.nodeFor(editor.document.uri);
    if (node) try { await view.reveal(node, { select: true, focus: false, expand: false }); } catch {}
  };

  context.subscriptions.push(
    view, watcher,
    watcher.onDidCreate(structureChanged), watcher.onDidDelete(structureChanged), watcher.onDidChange(sourceChanged),
    vscode.workspace.onDidRenameFiles(event => void provider.renamed(event.files)),
    vscode.workspace.onDidChangeWorkspaceFolders(() => provider.refresh()),
    vscode.workspace.onDidChangeConfiguration(event => { if (event.affectsConfiguration('files.exclude')) provider.refresh(); }),
    vscode.window.onDidChangeActiveTextEditor(editor => void reveal(editor)),
    view.onDidChangeVisibility(event => { if (event.visible) void reveal(vscode.window.activeTextEditor); }),
    { dispose() { for (const timer of timers.values()) clearTimeout(timer); timers = new Map(); clearTimeout(structure); } },
    vscode.commands.registerCommand('reactAtlas.files.open', (uri: vscode.Uri) => openReplacing(uri, { preserveFocus: true })),
    // Opening a view also shows it when it was hidden or moved.
    vscode.commands.registerCommand('reactAtlas.showComponentFiles', () => vscode.commands.executeCommand(VIEW + '.focus')),
    vscode.commands.registerCommand('reactAtlas.files.sortFlow', () => provider.setMode('flow')),
    vscode.commands.registerCommand('reactAtlas.files.sortManual', () => provider.setMode('manual')),
    vscode.commands.registerCommand('reactAtlas.files.refresh', () => {
      for (const folder of vscode.workspace.workspaceFolders ?? []) provider.invalidateFlow(folder);
      provider.refresh();
    }),
    vscode.commands.registerCommand('reactAtlas.files.moveUp', (node?: FileNode) => { const n = selected(node); if (n && !n.isRoot) return provider.move(n, -1); }),
    vscode.commands.registerCommand('reactAtlas.files.moveDown', (node?: FileNode) => { const n = selected(node); if (n && !n.isRoot) return provider.move(n, 1); }),
    vscode.commands.registerCommand('reactAtlas.files.resetFolder', (node?: FileNode) => provider.resetFolder(selected(node))),
    vscode.commands.registerCommand('reactAtlas.files.resetAll', async () => {
      const choice = await vscode.window.showWarningMessage('Reset the manual order of every folder in this workspace?', { modal: true }, 'Reset');
      if (choice === 'Reset') await provider.resetAll();
    }),
    vscode.commands.registerCommand('reactAtlas.files.openToSide', (node?: FileNode) => {
      const n = selected(node);
      if (n && !n.folder) return vscode.commands.executeCommand('vscode.open', n.uri, { viewColumn: vscode.ViewColumn.Beside });
    }),
    vscode.commands.registerCommand('reactAtlas.files.revealInExplorer', (node?: FileNode) => {
      const n = selected(node);
      if (n) return vscode.commands.executeCommand('revealInExplorer', n.uri);
    }),
    // The context menu passes the clicked item and the whole selection; the keyboard shortcut passes neither.
    vscode.commands.registerCommand('reactAtlas.files.delete', async (node?: FileNode, nodes?: FileNode[]) => {
      await deleteFiles(nodes?.length ? nodes : node ? [node] : view.selection);
      provider.refresh();
    }),
    vscode.commands.registerCommand('reactAtlas.files.copyRelativePath', (node?: FileNode) => {
      const n = selected(node);
      if (n) return vscode.env.clipboard.writeText(relativeTo(n.workspace, n.uri));
    }),
  );
}
