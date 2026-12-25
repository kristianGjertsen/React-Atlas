import * as vscode from 'vscode';
import * as path from 'node:path';
import { randomBytes } from 'node:crypto';
import { registerFileExplorer } from './fileExplorer';
import { registerLivePreview } from './livePreview';
import { registerDevServers } from './devServer';
import { registerCodeLens } from './codeLens';
import { createGraphStore, type GraphStore } from './graphStore';
import { openReplacing } from './openReplacing';
import type { ComponentGraph, HostMessage } from './model';

const EMPTY: ComponentGraph = { components: [], connections: [], roots: [], scanned: 0, truncated: false };
let panel: vscode.WebviewPanel | undefined;
/** Selects the components of a file in the open map; set while the map is open. */
let revealInPanel: ((file: vscode.Uri, component?: string) => void) | undefined;
type Preview = ReturnType<typeof registerLivePreview>;

/** The file a menu passed: a Uri from the Explorer or an editor tab, or a node from Component Files. */
function fileArgument(target: unknown): vscode.Uri | undefined {
  const isUri = (value: unknown): value is vscode.Uri => !!value && typeof value === 'object' && typeof (value as vscode.Uri).fsPath === 'string' && typeof (value as vscode.Uri).scheme === 'string';
  if (isUri(target)) return target;
  const uri = target && typeof target === 'object' ? (target as { uri?: unknown }).uri : undefined;
  return isUri(uri) ? uri : vscode.window.activeTextEditor?.document.uri;
}

export function activate(context: vscode.ExtensionContext) {
  const graphs = createGraphStore(context);
  const livePreview = registerLivePreview(context, graphs, registerDevServers(context));
  registerFileExplorer(context);
  registerCodeLens(context, graphs, livePreview.previewComponent);
  context.subscriptions.push(
    vscode.commands.registerCommand('reactAtlas.open', () => openExplorer(context, graphs, livePreview)),
    // CodeLens passes the component's name too; the Explorer passes the selected files there instead.
    vscode.commands.registerCommand('reactAtlas.revealInMap', (target?: unknown, component?: unknown) => {
      const file = fileArgument(target);
      if (file) return openExplorer(context, graphs, livePreview, file, typeof component === 'string' ? component : undefined);
    }),
  );
}
export function deactivate() { panel?.dispose(); }

async function openExplorer(context: vscode.ExtensionContext, graphs: GraphStore, preview: Preview, reveal?: vscode.Uri, component?: string) {
  if (panel) { panel.reveal(); if (reveal) revealInPanel?.(reveal, component); return; }
  const active = reveal ?? vscode.window.activeTextEditor?.document.uri;
  const workspace = (active && vscode.workspace.getWorkspaceFolder(active)) || vscode.workspace.workspaceFolders?.[0];
  if (!workspace || workspace.uri.scheme !== 'file') {
    vscode.window.showWarningMessage('Open a local React project folder first.');
    return;
  }
  if (!vscode.workspace.isTrusted) {
    vscode.window.showWarningMessage('Trust this workspace before running React Atlas.');
    return;
  }
  const dist = vscode.Uri.joinPath(context.extensionUri, 'dist');
  const current = vscode.window.createWebviewPanel(
    'reactAtlas.map', 'React Atlas', vscode.ViewColumn.Active,
    { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [dist] }
  );
  // The tab shows the same icon as the Open Component Graph action, darker in light themes.
  current.iconPath = {
    light: vscode.Uri.joinPath(context.extensionUri, 'icons', 'graph-light.svg'),
    dark: vscode.Uri.joinPath(context.extensionUri, 'icons', 'graph.svg'),
  };
  panel = current;
  let graph = EMPTY;
  let scanned = false;
  let pending = reveal && { file: reveal, component };
  function select(file: vscode.Uri, component?: string) {
    const name = path.basename(file.fsPath);
    if (vscode.workspace.getWorkspaceFolder(file)?.uri.fsPath !== workspace!.uri.fsPath) {
      void vscode.window.showInformationMessage(`${name} is outside ${workspace!.name}, the folder this map shows.`);
      return;
    }
    const relative = path.relative(workspace!.uri.fsPath, file.fsPath).split(path.sep).join('/');
    if (!graph.components.some(c => c.file === relative)) {
      void vscode.window.showInformationMessage(`No React components were found in ${name}.`);
      return;
    }
    post({ type: 'reveal', file: relative, ...(component ? { component } : {}) });
  }
  revealInPanel = (file, component) => { if (scanned) select(file, component); else pending = { file, component }; };
  let disposed = false;
  /** Sources changed while the map was hidden: it rescans when shown. */
  let behind = false;
  let revision = 0;
  const disposables: vscode.Disposable[] = [];
  const post = (message: HostMessage) => { if (!disposed) void current.webview.postMessage(message); };
  /** The shared analysis (also used by Live Preview and CodeLens); `force` scans again, for Refresh. */
  async function scan(force = false) {
    const myRevision = ++revision;
    if (force) graphs.refresh(workspace!);
    post({ type: 'scanning' });
    try {
      const next = await graphs.scan(workspace!);
      if (disposed || myRevision !== revision) return;
      graph = next;
      post({ type: 'graph', graph });
      scanned = true;
      if (pending) { const { file, component } = pending; pending = undefined; select(file, component); }
    } catch (error) {
      post({ type: 'error', message: 'Scan failed: ' + String(error) });
    }
  }
  const nonce = randomBytes(16).toString('hex');
  const script = current.webview.asWebviewUri(vscode.Uri.joinPath(dist, 'webview.js'));
  const css = current.webview.asWebviewUri(vscode.Uri.joinPath(dist, 'webview.css'));
  const source = current.webview.cspSource;
  const html = `<!doctype html><html lang="en"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}'; style-src ${source} 'unsafe-inline'; img-src ${source} data:; font-src ${source}; frame-src http://localhost:* http://127.0.0.1:* http://[::1]:* https://localhost:* https://127.0.0.1:* https://[::1]:*;">
<link rel="stylesheet" href="${css}"><title>React Atlas</title></head>
<body><div id="root"></div><script nonce="${nonce}" src="${script}"></script></body></html>`;
  disposables.push(current.webview.onDidReceiveMessage(async (message: unknown) => {
    if (!message || typeof message !== 'object') return;
    const msg = message as Record<string, unknown>;
    if (msg.type === 'ready') {
      await scan();
    } else if (msg.type === 'refresh') {
      await scan(true);
    } else if ((msg.type === 'openComponent' || msg.type === 'previewComponent' || msg.type === 'selectComponent') && typeof msg.id === 'string') {
      // Only verified component definitions from this workspace can be opened or previewed.
      const component = graph.components.find(c => c.id === msg.id);
      if (!component) return;
      const file = vscode.Uri.file(path.resolve(workspace!.uri.fsPath, component.file));
      try {
        // The eye previews the component without opening it in the editor, so the map stays in view.
        if (msg.type === 'previewComponent') { await preview.previewComponent(file.fsPath, component.name); return; }
        if (msg.type === 'selectComponent') { await preview.showSelection(file.fsPath, component.name); return; }
        const position = new vscode.Position(component.line - 1, component.column - 1);
        await openReplacing(file, { viewColumn: vscode.ViewColumn.Active, preserveFocus: false, selection: new vscode.Range(position, position) });
      } catch (error) { post({ type: 'error', message: String(error) }); }
    }
  }));
  // Install the host listener before the page can send its ready message.
  current.webview.html = html;
  // Rescans once saves settle; a hidden map does nothing until it is shown again.
  disposables.push(
    graphs.onDidChange(() => { if (current.visible) void scan(); else behind = true; }),
    current.onDidChangeViewState(() => { if (current.visible && behind) { behind = false; void scan(); } }),
  );
  disposables.push(current.onDidDispose(() => {
    disposed = true;
    for (const disposable of disposables) disposable.dispose();
    if (panel === current) { panel = undefined; revealInPanel = undefined; }
  }));
}
