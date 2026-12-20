import * as vscode from 'vscode';
import { scanWorkspace } from './scan';
import type { ComponentGraph } from './model';

export interface GraphStore {
  /** The component analysis of a workspace folder, or undefined when the scan failed. */
  graphFor(folder: vscode.WorkspaceFolder): Promise<ComponentGraph | undefined>;
  /** The same analysis, rejecting with the reason when the scan failed (the map shows it). */
  scan(folder: vscode.WorkspaceFolder): Promise<ComponentGraph>;
  /** Drops the analysis of a folder now, for an explicit refresh. */
  refresh(folder: vscode.WorkspaceFolder): void;
  /** Fires once source files stopped changing for a moment and the analyses were dropped. */
  onDidChange: vscode.Event<void>;
}

const IGNORED = /(^|[\\/])(node_modules|dist|build|coverage|\.next|out)([\\/]|$)/;
/** Saves in a row (Auto Save, formatting, a git checkout) lead to one rescan, this long after the last one. */
export const SETTLE_MS = 1500;

/**
 * One analysis per workspace folder, shared by the map, Live Preview and CodeLens. While files keep changing,
 * the last analysis is still served; nothing is rescanned until something asks after the change settled.
 */
export function createGraphStore(context: vscode.ExtensionContext): GraphStore {
  const graphs = new Map<string, Promise<ComponentGraph>>();
  const listeners = new Set<() => void>();
  let watcher: vscode.FileSystemWatcher | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const settled = () => {
    graphs.clear();
    for (const listener of [...listeners]) listener();
  };
  const stale = (uri: vscode.Uri) => {
    if (IGNORED.test(uri.fsPath)) return;
    clearTimeout(timer);
    timer = setTimeout(settled, SETTLE_MS);
  };
  function watch() {
    if (watcher) return;
    watcher = vscode.workspace.createFileSystemWatcher('**/*.{tsx,jsx,ts,js,mts,mjs,cts,cjs}');
    context.subscriptions.push(watcher, watcher.onDidChange(stale), watcher.onDidCreate(stale), watcher.onDidDelete(stale),
      { dispose: () => clearTimeout(timer) });
  }
  function scan(folder: vscode.WorkspaceFolder) {
    watch();
    const key = folder.uri.toString();
    let graph = graphs.get(key);
    if (!graph) {
      graph = scanWorkspace(folder);
      graphs.set(key, graph);
      // A failed scan is not cached: the next request tries again.
      graph.catch(() => { if (graphs.get(key) === graph) graphs.delete(key); });
    }
    return graph;
  }
  return {
    scan,
    graphFor: folder => scan(folder).catch(() => undefined),
    refresh: folder => { graphs.delete(folder.uri.toString()); },
    onDidChange(listener, thisArgs?, disposables?) {
      const bound = () => listener.call(thisArgs);
      listeners.add(bound);
      const disposable = { dispose: () => { listeners.delete(bound); } };
      disposables?.push(disposable);
      return disposable;
    },
  };
}
