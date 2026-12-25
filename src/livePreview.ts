import * as vscode from 'vscode';
import * as path from 'node:path';
import { randomBytes } from 'node:crypto';
import { componentAt, discoveredServer, sourceLocation } from './previewTarget';
import { openReplacing } from './openReplacing';
import { descendantsOf, isFollowMode, pageOf, routeOf, shouldSwitch, type FollowMode } from './previewFollow';
import { createGraphStore, type GraphStore } from './graphStore';
import type { DevServers } from './devServer';

const VIEW = 'reactAtlas.previewView';
const WINDOW = 'reactAtlas.previewWindow';
type Location = 'panel' | 'editor' | 'window';

/** A preview surface: the panel view (default) or an editor tab that can float in its own window. */
interface Host {
  webview: vscode.Webview;
  readonly visible: boolean;
  reveal(): void;
}

/** A component the preview can show: its Vite root, workspace folder and source identity. */
interface Target {
  root: string;
  folder: vscode.WorkspaceFolder;
  file: string;
  id: string; // relative to the Vite root, as the runtime expects
  name: string;
}
/** Source identity in the component graph: workspace-relative file and component name. */
const graphId = (target: Target) => path.relative(target.folder.uri.fsPath, target.file).split(path.sep).join('/') + '#' + target.name;
const sameSource = (a?: Target, b?: Target) => !!a && !!b && a.file === b.file && a.name === b.name;
const FOLLOW_KEY = 'reactAtlas.livePreview.follow';

const serverAt = discoveredServer;

export function registerLivePreview(context: vscode.ExtensionContext, graphs: GraphStore = createGraphStore(context), devServers?: DevServers) {
  let view: vscode.WebviewView | undefined;
  let floating: vscode.WebviewPanel | undefined;
  let editor: vscode.TextEditor | undefined;
  /** The component in the preview. It changes only as the follow mode allows. */
  let current: Target | undefined;
  let follow: FollowMode = isFollowMode(context.globalState.get(FOLLOW_KEY)) ? context.globalState.get<FollowMode>(FOLLOW_KEY)! : 'smart';
  /** Set by the preview action: the next update shows the editor's component in any mode. */
  let forced = false;
  /** The cursor's component at the last follow decision; null makes the next update only record it. */
  let seenCursor: string | null = '';
  /**
   * The component at the cursor while the preview keeps another one (Smart Follow inside its subtree, or
   * Locked). The preview outlines it where it is rendered.
   */
  let editing: Target | undefined;
  /** Page mode found no page that renders the component in the preview. */
  let pageless = false;
  let posted = '';
  let revision = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let poll: ReturnType<typeof setInterval> | undefined;
  /** The existing component analysis, per workspace folder, shared with CodeLens and rescanned after source changes. */
  const graphFor = (folder: vscode.WorkspaceFolder) => graphs.graphFor(folder);
  /** Polls for the dev server only while a preview surface exists. */
  /** Polls for the dev server only while the preview is visible: hidden, it wakes nothing up. */
  const startPolling = () => { poll ??= setInterval(() => void update(), 2000); };
  const stopPolling = () => { clearInterval(poll); poll = undefined; };

  const viewHost = (): Host | undefined => view && { webview: view.webview, get visible() { return view!.visible; }, reveal: () => view!.show(true) };
  const floatingHost = (): Host | undefined => floating && { webview: floating.webview, get visible() { return floating!.visible; }, reveal: () => floating!.reveal(undefined, true) };
  /** Only one surface renders the app at a time; the panel shows a placeholder while the preview floats. */
  const active = () => floatingHost() ?? viewHost();

  /** The nearest folder above `file` whose Vite server runs the React Atlas plugin. */
  async function viteRoot(file: string, folder: vscode.WorkspaceFolder) {
    let root = path.dirname(file);
    while (root === folder.uri.fsPath || root.startsWith(folder.uri.fsPath + path.sep)) {
      const url = await serverAt(root);
      if (url) return { root, url };
      if (root === folder.uri.fsPath) break;
      root = path.dirname(root);
    }
    return undefined;
  }
  /** A component of the graph (`file#Name`, workspace-relative) as a preview target. */
  async function targetFor(folder: vscode.WorkspaceFolder, id: string): Promise<Target | undefined> {
    const split = id.lastIndexOf('#');
    const file = path.join(folder.uri.fsPath, ...id.slice(0, split).split('/'));
    const server = await viteRoot(file, folder);
    if (!server) return undefined;
    const name = id.slice(split + 1);
    return { root: server.root, folder, file, name, id: path.relative(server.root, file).split(path.sep).join('/') + '#' + name };
  }
  /** The component at the editor's cursor, with the Vite root that serves it. */
  async function atCursor(): Promise<{ target?: Target; server: boolean }> {
    const document = editor?.document;
    if (!editor || !document || document.uri.scheme !== 'file') return { server: true };
    const folder = vscode.workspace.getWorkspaceFolder(document.uri);
    if (!folder) return { server: true };
    const server = await viteRoot(document.uri.fsPath, folder);
    if (!server) return { server: false };
    const found = componentAt(document.getText(), document.uri.fsPath, server.root, document.offsetAt(editor.selection.active));
    return { server: true, target: found && { root: server.root, folder, file: document.uri.fsPath, id: found.id, name: found.name } };
  }

  async function update() {
    const host = active();
    if (!host || !host.visible) { stopPolling(); return; }
    if (!vscode.workspace.isTrusted) return;
    const request = ++revision;
    const explicit = forced;
    const cursor = await atCursor();
    let next = cursor.target;
    const cursorKey = next ? next.file + '#' + next.name : '';
    // Follow decisions are made when you navigate, not on every poll: an explicit preview from the map
    // stays until the cursor moves to another component.
    const moved = explicit || (seenCursor !== null && cursorKey !== seenCursor);
    // Page mode resolves the page even for the component in the preview: it may have been shown on its own.
    if (next && moved && (!sameSource(next, current) || (follow === 'page' && !explicit))) {
      // Without a graph the decision falls back to the editor's component.
      const graph = follow === 'locked' && current && !explicit ? undefined : await graphFor(next.folder);
      if (request !== revision) return;
      // A capitalized constant or context is not a component the analysis knows: keep the preview.
      if (graph && !graph.truncated && !explicit && !graph.components.some(c => c.id === graphId(next!))) next = undefined;
      if (follow === 'page' && !explicit && graph) {
        // Page mode: the page that renders the cursor's component, with the component outlined on it.
        if (next) {
          const sameFolder = !!current && current.folder.uri.toString() === next.folder.uri.toString();
          const pageId = pageOf(graph, graphId(next), sameFolder ? graphId(current!) : undefined);
          const page = pageId && pageId !== graphId(next) ? await targetFor(next.folder, pageId) : undefined;
          if (request !== revision) return;
          if (page) { if (!sameSource(page, current)) current = page; editing = next; pageless = false; }
          else { current = next; editing = undefined; pageless = !pageId; }
        } else editing = undefined;
      } else {
        let inside: boolean | undefined;
        const inSubtree = () => inside ??= !!graph && !!current && !!next && current.folder.uri.toString() === next.folder.uri.toString()
          && descendantsOf(graph, graphId(current)).has(graphId(next));
        if (shouldSwitch({ mode: follow, explicit, current: current && graphId(current), next: next && graphId(next), inSubtree })) { current = next; editing = undefined; pageless = false; }
        // Not switching: in Smart Follow the cursor is inside the subtree; Locked keeps the preview regardless.
        else editing = next;
      }
    } else if (moved) editing = undefined;
    seenCursor = cursorKey;
    forced = false;
    if (!current) {
      posted = '';
      if (cursor.server) void host.webview.postMessage({ type: 'status', message: 'Place the cursor in a named React component.' });
      else await noServer(host, request, editor?.document.uri.fsPath);
      return;
    }
    const shown = current;
    const url = await serverAt(shown.root);
    if (request !== revision || active()?.webview !== host.webview) return;
    if (!url) {
      posted = '';
      await noServer(host, request, shown.file);
      return;
    }
    const isolatedUrl = new URL('__react_atlas_preview__/', url);
    isolatedUrl.searchParams.set('target', shown.id);
    // A route element renders at its route, so route parameters such as :companyId have a value.
    const graph = await graphFor(shown.folder);
    if (request !== revision || active()?.webview !== host.webview) return;
    const route = graph && routeOf(graph, graphId(shown));
    if (route) isolatedUrl.searchParams.set('route', route);
    // Ids are relative to the Vite root, so only a component served by the same root can be outlined.
    const outline = editing && editing.root === shown.root ? editing : undefined;
    const key = [isolatedUrl, outline?.id, follow === 'page', pageless].join('\n');
    if (posted !== key) {
      posted = key;
      void host.webview.postMessage({ type: 'target', url: isolatedUrl.toString(), id: shown.id, name: shown.name, route,
        page: follow === 'page' ? (pageless ? 'none' : 'page') : undefined,
        editing: outline && { id: outline.id, name: outline.name, file: path.basename(outline.file) } });
    }
  }

  /** No dev server with the plugin: says so, with a button that starts one. */
  async function noServer(host: Host, request: number, file: string | undefined) {
    const status = devServers
      ? await devServers.status(file)
      : { message: 'Start this project’s Vite server with the React Atlas plugin. Preview connects automatically.' };
    if (request !== revision || active()?.webview !== host.webview) return;
    void host.webview.postMessage({ type: 'status', ...status });
  }

  function schedule(next?: vscode.TextEditor) {
    if (next && ['typescriptreact', 'javascriptreact'].includes(next.document.languageId)) editor = next;
    clearTimeout(timer);
    timer = setTimeout(() => void update(), 120);
  }
  // Shown again (or moved): polling resumes with the update.
  const restart = () => { posted = ''; revision++; startPolling(); schedule(); };
  const sendFollow = (webview: vscode.Webview) => void webview.postMessage({ type: 'follow', mode: follow });
  async function setFollow(mode: FollowMode) {
    follow = mode;
    await context.globalState.update(FOLLOW_KEY, mode);
    for (const host of [viewHost(), floatingHost()]) if (host) sendFollow(host.webview);
    // Follow Editor and Page catch up at once; Smart Follow and Locked keep the preview until you navigate.
    if (mode === 'editor' || mode === 'page') { seenCursor = ''; schedule(); }
    else { posted = ''; schedule(); }
  }

  function render(webview: vscode.Webview) {
    webview.options = { enableScripts: true, localResourceRoots: [vscode.Uri.joinPath(context.extensionUri, 'dist')] };
    const nonce = randomBytes(16).toString('hex');
    const script = webview.asWebviewUri(vscode.Uri.joinPath(context.extensionUri, 'dist/live-preview.js'));
    const css = webview.asWebviewUri(vscode.Uri.joinPath(context.extensionUri, 'dist/live-preview.css'));
    webview.html = `<!doctype html><html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}'; style-src ${webview.cspSource} 'unsafe-inline'; frame-src http://localhost:* http://127.0.0.1:* http://[::1]:* https://localhost:* https://127.0.0.1:* https://[::1]:*;">
<link rel="stylesheet" href="${css}"></head><body>
<div class="toolbar" role="toolbar" aria-label="Live Preview"><strong id="name" class="name">Live Preview</strong><span id="status" class="status" data-state="idle" role="status"><i class="dot"></i><span id="status-text">Waiting</span></span><span class="spacer"></span><span id="views" class="views" role="radiogroup" aria-label="Preview or variants" hidden><button data-view="single" role="radio" title="Preview: the component once, with the props from the inspector">Preview</button><button data-view="grid" role="radio" title="Variants: every value of the variant prop side by side, with the same other props">Variants</button></span><select id="variant" class="variant" hidden></select><span id="views-separator" class="separator" aria-hidden="true" hidden></span><span class="screens" role="radiogroup" aria-label="Screen size"><button class="icon" data-screen="fit" role="radio" title="Panel: render at the width of this panel, as is" aria-label="Panel width"><svg viewBox="0 0 16 16" aria-hidden="true"><rect x="1.5" y="3" width="13" height="10" rx="1" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/><path d="M4.5 8h7 M4.5 8l1.5-1.5 M4.5 8l1.5 1.5 M11.5 8L10 6.5 M11.5 8L10 9.5" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/></svg></button><button class="icon" data-screen="desktop" role="radio" title="Desktop: render as on a 1280 px wide screen. Zooms out only when the component does not fit." aria-label="Desktop"><svg viewBox="0 0 16 16" aria-hidden="true"><rect x="1.5" y="2.5" width="13" height="8.5" rx="1" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/><path d="M6 13.5h4 M8 11v2.5" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/></svg></button><button class="icon" data-screen="mobile" role="radio" title="Mobile: render as on a 390 px wide phone. Zooms out only when the component does not fit." aria-label="Mobile"><svg viewBox="0 0 16 16" aria-hidden="true"><rect x="4.5" y="1.5" width="7" height="13" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/><path d="M7.25 12.5h1.5" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/></svg></button></span><span id="zoom" class="zoom" hidden></span><span class="separator" aria-hidden="true"></span><span class="follow" role="radiogroup" aria-label="Follow mode"><button class="icon" data-follow="smart" role="radio" title="Smart Follow: keep this preview while you edit components it renders. Switch when you open a component outside it." aria-label="Smart Follow"><svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="4" cy="3.5" r="1.5" fill="none" stroke="currentColor" stroke-width="1.2"/><circle cx="11" cy="8" r="1.5" fill="none" stroke="currentColor" stroke-width="1.2"/><circle cx="11" cy="12.5" r="1.5" fill="none" stroke="currentColor" stroke-width="1.2"/><path d="M4 5v6c0 .8.7 1.5 1.5 1.5h4 M4 8h5.5" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/></svg></button><button class="icon" data-follow="editor" role="radio" title="Follow Editor: always preview the component at the cursor." aria-label="Follow Editor"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 2.5h1.2c.5 0 .8.4.8.8v9.4c0 .4-.3.8-.8.8H6 M10 2.5H8.8c-.5 0-.8.4-.8.8v9.4c0 .4.3.8.8.8H10 M6.5 8h3" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/></svg></button><button class="icon" data-follow="page" role="radio" title="Page: preview the page the component at the cursor is used on, with the component outlined in red. A component that no page renders is shown on its own." aria-label="Page"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 1.5h5.5L12.5 4.5v9.5c0 .3-.2.5-.5.5H4c-.3 0-.5-.2-.5-.5V2c0-.3.2-.5.5-.5z M9.5 1.5v3h3" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/><rect x="5.5" y="8" width="5" height="3.5" fill="none" stroke="#f14c4c" stroke-width="1.2"/></svg></button><button class="icon" data-follow="locked" role="radio" title="Locked: keep this preview while you navigate. Live updates continue." aria-label="Locked"><svg viewBox="0 0 16 16" aria-hidden="true"><rect x="3.5" y="7" width="9" height="6.5" rx="1" fill="none" stroke="currentColor" stroke-width="1.2"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" fill="none" stroke="currentColor" stroke-width="1.2"/></svg></button></span><span class="separator" aria-hidden="true"></span><button id="props" class="icon" title="Props: edit the sample props passed to the component" aria-label="Toggle props inspector" aria-pressed="false"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5.5 2.5C4 2.5 4 3.5 4 5s-.8 2.5-1.8 3c1 .5 1.8 1.5 1.8 3s0 2.5 1.5 2.5 M10.5 2.5c1.5 0 1.5 1 1.5 2.5s.8 2.5 1.8 3c-1 .5-1.8 1.5-1.8 3s0 2.5-1.5 2.5" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/></svg></button><button id="reload" class="icon" title="Reconnect: reload the preview from the Vite server" aria-label="Reconnect"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M13 8a5 5 0 1 1-1.5-3.6 M13 2.5v3h-3" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/></svg></button></div>
<div class="body"><div id="stage"><div id="message" class="message" hidden></div><div id="error" class="error" role="alert" hidden><pre id="error-text"></pre><button id="error-close" class="icon" title="Dismiss the error" aria-label="Dismiss error"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8 M12 4l-8 8" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/></svg></button></div></div><div id="resizer" class="resizer" role="separator" aria-orientation="vertical" title="Drag to resize · double-click to reset" hidden></div><aside id="inspector" class="inspector" aria-label="Props" hidden><div class="inspector-bar"><div class="tabs" role="tablist"><button role="tab" data-mode="fields" title="Fields: edit each prop with its own control">Fields</button><button role="tab" data-mode="json" title="JSON: edit all props as one JSON object">JSON</button></div><span class="spacer"></span><button id="reset" class="secondary small" title="Reset: go back to the generated sample props">Reset</button><button id="apply" class="primary small" title="Apply: render the component with these props (⌘/Ctrl+Enter)">Apply</button></div><div class="inspector-body"><div id="fields" class="fields"></div><textarea id="json" class="mono json" spellcheck="false" aria-label="Props as JSON" hidden></textarea><p id="inspector-error" class="inspector-error" hidden></p></div></aside></div>
<script nonce="${nonce}" src="${script}"></script></body></html>`;
  }

  function onMessage(webview: vscode.Webview, message: unknown) {
    const type = (message as { type?: unknown } | undefined)?.type;
    if (type === 'attach') { void moveToPanel(); return; }
    if (type === 'openSource') { void openSource((message as { url?: unknown }).url); return; }
    if (type === 'statusAction') { const { kind, config } = message as { kind?: unknown; config?: unknown }; void devServers?.act(kind, config); return; }
    if (type === 'follow') { const mode = (message as { mode?: unknown }).mode; if (isFollowMode(mode)) void setFollow(mode); return; }
    if (type !== 'ready' && type !== 'retry') return;
    sendFollow(webview);
    if (floating && view && webview === view.webview) { detachedNotice(); return; }
    restart();
  }
  const detachedNotice = () => void view?.webview.postMessage({ type: 'detached' });

  async function openFloating(location: Exclude<Location, 'panel'>) {
    if (floating) { floating.reveal(undefined, false); return; }
    const panel = vscode.window.createWebviewPanel(WINDOW, 'Live Preview', { viewColumn: vscode.ViewColumn.Beside, preserveFocus: false },
      { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [vscode.Uri.joinPath(context.extensionUri, 'dist')] });
    floating = panel;
    panel.iconPath = {
      light: vscode.Uri.joinPath(context.extensionUri, 'icons', 'preview-light.svg'),
      dark: vscode.Uri.joinPath(context.extensionUri, 'icons', 'preview.svg'),
    };
    const listeners = [
      panel.webview.onDidReceiveMessage(message => onMessage(panel.webview, message)),
      panel.onDidChangeViewState(() => { if (panel.visible) restart(); }),
    ];
    panel.onDidDispose(() => {
      listeners.forEach(listener => listener.dispose());
      if (floating !== panel) return;
      floating = undefined;
      // Back to the panel view: it renders again.
      if (view) render(view.webview);
      restart();
    });
    render(panel.webview);
    startPolling();
    detachedNotice();
    if (location === 'window') {
      // Floating editor windows exist since VS Code 1.85; elsewhere the tab stays where it opened.
      try { await vscode.commands.executeCommand('workbench.action.moveEditorToNewWindow'); } catch {}
    }
  }

  /** Option-click in the preview: opens the definition or JSX line, only for files in this workspace. */
  async function openSource(url: unknown) {
    const location = typeof url === 'string' ? sourceLocation(url) : undefined;
    if (!location) return;
    const file = vscode.Uri.file(location.file);
    if (!vscode.workspace.getWorkspaceFolder(file)) return;
    const position = new vscode.Position(location.line - 1, location.column - 1);
    try {
      await openReplacing(file, { viewColumn: editor?.viewColumn ?? vscode.ViewColumn.One, preserveFocus: false, selection: new vscode.Range(position, position) });
    } catch (error) { void vscode.window.showWarningMessage('Could not open the source: ' + String(error)); }
  }

  /** Reveals the preview where it already is, or opens it at the configured location. */
  async function showSurface(preserveFocus = false) {
    const existing = active();
    if (existing) { existing.reveal(); restart(); return; }
    const location = vscode.workspace.getConfiguration('reactAtlas').get<Location>('livePreview.location', 'panel');
    if (location === 'panel') await vscode.commands.executeCommand(VIEW + '.focus', { preserveFocus });
    else await openFloating(location);
    restart();
  }

  /** Previews a component from the map without touching the editor. Following resumes when you navigate. */
  async function previewComponent(file: string, name: string) {
    if (!vscode.workspace.isTrusted) { void vscode.window.showWarningMessage('Trust this workspace to enable component previews.'); return; }
    const folder = vscode.workspace.getWorkspaceFolder(vscode.Uri.file(file));
    if (!folder) return;
    const root = (await viteRoot(file, folder))?.root ?? folder.uri.fsPath;
    current = { root, folder, file, name, id: path.relative(root, file).split(path.sep).join('/') + '#' + name };
    editing = undefined;
    pageless = false;
    seenCursor = null;
    forced = false;
    await showSurface();
  }

  /**
   * A component selected in the map, shown in a preview that is already open and visible. It never opens or reveals
   * the preview and keeps focus in the map. Locked keeps the preview; Page shows the page with the component outlined.
   */
  async function showSelection(file: string, name: string) {
    const host = active();
    if (!host?.visible || follow === 'locked' || !vscode.workspace.isTrusted) return;
    const folder = vscode.workspace.getWorkspaceFolder(vscode.Uri.file(file));
    if (!folder) return;
    const request = ++revision;
    const root = (await viteRoot(file, folder))?.root ?? folder.uri.fsPath;
    const target: Target = { root, folder, file, name, id: path.relative(root, file).split(path.sep).join('/') + '#' + name };
    let page: Target | undefined;
    let pageId: string | undefined;
    if (follow === 'page') {
      const graph = await graphFor(folder);
      const sameFolder = !!current && current.folder.uri.toString() === folder.uri.toString();
      pageId = graph && pageOf(graph, graphId(target), sameFolder ? graphId(current!) : undefined);
      page = pageId && pageId !== graphId(target) ? await targetFor(folder, pageId) : undefined;
    }
    if (request !== revision) return;
    if (page) { current = page; editing = target; pageless = false; }
    else { current = target; editing = undefined; pageless = follow === 'page' && !pageId; }
    // The preview keeps the selection until the cursor moves to another component.
    seenCursor = null;
    forced = false;
    schedule();
  }

  async function moveToPanel() {
    floating?.dispose();
    await vscode.commands.executeCommand(VIEW + '.focus');
  }

  // The terminal covered the preview while the server started. Focus stays where you are working.
  devServers?.onReady(() => void showSurface(true));

  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(VIEW, {
      resolveWebviewView(current) {
        view = current;
        editor = vscode.window.activeTextEditor ?? editor;
        current.webview.options = { enableScripts: true, localResourceRoots: [vscode.Uri.joinPath(context.extensionUri, 'dist')] };
        const listeners = [
          current.webview.onDidReceiveMessage(message => onMessage(current.webview, message)),
          current.onDidChangeVisibility(() => { if (current.visible && !floating) restart(); }),
        ];
        current.onDidDispose(() => { listeners.forEach(listener => listener.dispose()); if (view === current) view = undefined; });
        render(current.webview);
        startPolling();
      },
    }, { webviewOptions: { retainContextWhenHidden: true } }),
    vscode.window.onDidChangeActiveTextEditor(next => schedule(next)),
    vscode.window.onDidChangeTextEditorSelection(event => schedule(event.textEditor)),
    vscode.workspace.onDidSaveTextDocument(document => { if (document === editor?.document) schedule(); }),
    vscode.commands.registerCommand('reactAtlas.preview', async () => {
      if (!vscode.workspace.isTrusted) { void vscode.window.showWarningMessage('Trust this workspace to enable component previews.'); return; }
      const activeEditor = vscode.window.activeTextEditor;
      if (activeEditor && ['typescriptreact', 'javascriptreact'].includes(activeEditor.document.languageId)) editor = activeEditor;
      forced = true;
      await showSurface();
    }),
    vscode.commands.registerCommand('reactAtlas.previewInWindow', () => openFloating('window')),
    vscode.commands.registerCommand('reactAtlas.previewInEditor', () => openFloating('editor')),
    vscode.commands.registerCommand('reactAtlas.previewToPanel', moveToPanel),
    { dispose() { clearTimeout(timer); clearInterval(poll); floating?.dispose(); } },
  );
  return { previewComponent, showSelection };
}
