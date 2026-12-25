import { useEffect, useMemo, useRef, useState } from 'react';
import type { ComponentGraph } from '../../src/model';
import { patchState, savedState, vscode } from '../lib/vscode';
import { hostMessage } from '../lib/hostMessages';
import { classify } from '../lib/classify';
import { keyOf, occurrenceKey, treeRoots } from '../lib/tree';

const emptyGraph: ComponentGraph = { components: [], connections: [], roots: [], scanned: 0, truncated: false };
export type GraphMode = 'overview' | 'focus';
/** One occurrence in the rendering hierarchy: `key` is its path from the top, `id` its source identity. */
/** `reveal` comes from VS Code (Explorer or Component Files): both the sidebar and the graph bring it into view. */
export interface Selection { id: string; key: string; from: 'sidebar' | 'graph' | 'reveal' }

export function useExplorer() {
  const saved = savedState();
  const [graph, setGraph] = useState(emptyGraph);
  // The latest graph, for host messages that arrive right after it in the same tick.
  const latest = useRef(emptyGraph);
  const [selection, setSelection] = useState<Selection | undefined>();
  const [mode, setModeState] = useState<GraphMode>(saved.mode ?? 'overview');
  const [sidebarWidth, setSidebarWidthState] = useState(saved.sidebarWidth ?? 260);
  const [sidebarHidden, setSidebarHiddenState] = useState(saved.sidebarHidden ?? false);
  const [scanning, setScanning] = useState(true);
  const [error, setError] = useState('');
  const info = useMemo(() => classify(graph), [graph]);
  const roots = useMemo(() => treeRoots(graph), [graph]);

  useEffect(() => {
    function onHost(event: MessageEvent) {
      const message = hostMessage(event, []);
      if (!message) return;
      if (message.type === 'scanning') setScanning(true);
      if (message.type === 'graph') {
        latest.current = message.graph;
        setGraph(message.graph); setScanning(false); setError('');
        // Keep the selection across rescans when the component still exists.
        setSelection(previous => previous && message.graph.components.some(c => c.id === previous.id) ? previous : undefined);
      }
      if (message.type === 'reveal') {
        const current = latest.current;
        const inFile = current.components.filter(c => c.file === message.file);
        // The component asked for (CodeLens), else the one named like the file (Button.tsx → Button), then the first one.
        const base = message.file.split('/').pop()!.replace(/\.[^.]+$/, '');
        const component = inFile.find(c => c.name === message.component) ?? inFile.find(c => c.name === base) ?? inFile.find(c => c.name.toLowerCase() === base.toLowerCase()) ?? inFile[0];
        if (component) setSelection({ id: component.id, key: occurrenceKey(current, treeRoots(current), component.id), from: 'reveal' });
      }
      if (message.type === 'error') { setError(message.message); setScanning(false); }
    }
    window.addEventListener('message', onHost);
    vscode.postMessage({ type: 'ready' });
    return () => window.removeEventListener('message', onHost);
  }, []);

  useEffect(() => {
    if (!scanning) return;
    const timeout = setTimeout(() => {
      setScanning(false);
      setError('The scan did not respond within 30 seconds. Try Scan again.');
    }, 30000);
    return () => clearTimeout(timeout);
  }, [scanning]);

  // A component selected in the map shows in an open Live Preview. Arrow keys move fast, so only where you stop counts.
  useEffect(() => {
    if (!selection || selection.from === 'reveal') return;
    const timeout = setTimeout(() => vscode.postMessage({ type: 'selectComponent', id: selection.id }), 200);
    return () => clearTimeout(timeout);
  }, [selection]);

  function setMode(next: GraphMode) { setModeState(next); patchState({ mode: next }); }
  function setSidebarWidth(next: number, save = true) { setSidebarWidthState(next); if (save) patchState({ sidebarWidth: next }); }
  function setSidebarHidden(next: boolean) { setSidebarHiddenState(next); patchState({ sidebarHidden: next }); }
  function select(id: string, key: string, from: Selection['from']) { setSelection({ id, key, from }); }
  function selectComponent(id: string) { select(id, keyOf([id]), 'sidebar'); }
  function refresh() { setScanning(true); setError(''); vscode.postMessage({ type: 'refresh' }); }
  function openSource(id: string) { vscode.postMessage({ type: 'openComponent', id }); }
  function openPreview(id: string) { vscode.postMessage({ type: 'previewComponent', id }); }
  return { graph, info, roots, selection, select, selectComponent, mode, setMode, sidebarWidth, setSidebarWidth, sidebarHidden, setSidebarHidden, scanning, error, setError, refresh, openSource, openPreview };
}
export type ExplorerState = ReturnType<typeof useExplorer>;
