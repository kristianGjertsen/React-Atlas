import { useEffect, useMemo, useRef, useState } from 'react';
import { ReactFlow, Background, MiniMap, type ReactFlowInstance, type Edge } from '@xyflow/react';
import { MapNode, type ComponentNode } from './MapNode';
import { TreeEdge } from './TreeEdge';
import { ancestorKeys, architectureExpansion, estimateText, keyOf, layoutGraph, NODE_HEIGHT, pathOf, type GraphNode } from '../lib/tree';
import type { ExplorerState } from '../hooks/useExplorer';
import { patchState, savedState } from '../lib/vscode';
import { ArchitectureIcon, FitIcon, MinimapIcon, SharedIcon, SidebarIcon } from './icons';
import { KindIcon } from './KindIcon';
import { kindLabel } from '../lib/classify';

const nodeTypes = { component: MapNode };
const edgeTypes = { tree: TreeEdge };
type Zoom = 'near' | 'mid' | 'far';
const bucket = (zoom: number): Zoom => zoom >= 0.8 ? 'near' : zoom >= 0.45 ? 'mid' : 'far';
/** Below this zoom names get hard to read, so the first view does not shrink a large graph to fit. */
const READABLE = 0.75;
type Props = Pick<ExplorerState, 'graph' | 'info' | 'roots' | 'selection' | 'select' | 'mode' | 'setMode' | 'scanning' | 'openSource' | 'openPreview' | 'sidebarHidden' | 'setSidebarHidden'>;
type Point = { x: number; y: number };

export function GraphPane({ graph, info, roots, selection, select, mode, setMode, scanning, openSource, openPreview, sidebarHidden, setSidebarHidden }: Props) {
  const saved = useMemo(savedState, []);
  // One expansion state for both modes: keys are full paths from the top, so Focus refines the same tree.
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(saved.graphOpen ?? []));
  const initialized = useRef(!!saved.graphOpen);
  const [focusRoot, setFocusRoot] = useState<string>();
  const [minimap, setMinimapState] = useState(saved.minimap ?? false);
  const [flow, setFlow] = useState<ReactFlowInstance<ComponentNode, Edge>>();
  const [zoom, setZoom] = useState<Zoom>('near');
  const canvas = useRef<HTMLDivElement>(null);
  // Zooming out drops secondary detail; names stay inside their nodes so labels never overlap.
  const track = (value: number) => { const next = bucket(value); if (next !== zoom) setZoom(next); };

  const shared = useMemo(() => new Set([...info].filter(([, i]) => i.shared).map(([id]) => id)), [info]);
  const topKey = roots[0] ? keyOf([roots[0]]) : undefined;
  const rootKey = mode === 'focus' ? focusRoot ?? topKey : undefined;
  const architecture = () => new Set([...architectureExpansion(graph, roots, id => info.get(id)?.kind), ...(topKey ? [topKey] : [])]);

  // The first scan starts at the architecture level; later scans keep what you opened.
  useEffect(() => {
    if (initialized.current || !roots.length) return;
    initialized.current = true;
    setExpanded(architecture());
  }, [roots.join('\n')]);
  useEffect(() => { if (initialized.current) patchState({ graphOpen: [...expanded] }); }, [expanded]);

  // ---------- Viewport stability ----------
  // Layout changes are anchored on the node you interacted with: the whole layout is shifted so that
  // node keeps its coordinates. The camera does not move, so zoom and position are kept.
  const anchor = useRef<string[]>([]);
  const placed = useRef(new Map<string, Point>());
  const offset = useRef<Point>({ x: 0, y: 0 });
  const reveal = useRef('');
  const viewed = useRef(false);
  /** Anchor on `key`, or on its nearest ancestor that is already on screen. */
  const anchorOn = (key: string) => { anchor.current = [key, ...ancestorKeys(key).reverse()]; };

  // Measure names with the webview's real font, bold for the root and pages.
  const measure = useMemo(() => {
    const context = document.createElement('canvas').getContext('2d');
    const family = getComputedStyle(document.body).fontFamily || 'system-ui';
    const cache = new Map<string, number>();
    return (component: { id: string; name: string }) => {
      const bold = ['root', 'page'].includes(info.get(component.id)?.kind ?? '');
      const key = (bold ? 'b:' : '') + component.name;
      let width = cache.get(key);
      if (width === undefined) {
        if (context) { context.font = `${bold ? 600 : 400} 12px ${family}`; width = Math.ceil(context.measureText(component.name).width) + 1; }
        else width = estimateText(component.name, bold);
        cache.set(key, width);
      }
      return width;
    };
  }, [info]);
  const layout = useMemo(() => {
    const result = layoutGraph(graph, roots, expanded, { focus: rootKey, shared, measure });
    const byKey = new Map(result.nodes.map(node => [node.key, node]));
    const key = anchor.current.find(candidate => placed.current.has(candidate) && byKey.has(candidate));
    if (key) {
      const before = placed.current.get(key)!;
      const now = byKey.get(key)!;
      offset.current = { x: before.x - now.x, y: before.y - now.y };
    }
    for (const node of result.nodes) { node.x += offset.current.x; node.y += offset.current.y; }
    placed.current = new Map(result.nodes.map(node => [node.key, { x: node.x, y: node.y }]));
    return result;
  }, [graph, roots, expanded, rootKey, shared, measure]);

  const size = () => ({ width: canvas.current?.clientWidth || 800, height: canvas.current?.clientHeight || 600 });
  /** First view: fit when names stay readable, otherwise start at the root at a readable zoom. */
  function initialView(nodes: GraphNode[]) {
    if (!flow || !nodes.length) return;
    const { width, height } = size();
    const left = Math.min(...nodes.map(n => n.x)), right = Math.max(...nodes.map(n => n.x + n.width));
    const top = Math.min(...nodes.map(n => n.y)), bottom = Math.max(...nodes.map(n => n.y + NODE_HEIGHT));
    const fit = Math.min(1.1, (width - 48) / (right - left), (height - 48) / (bottom - top));
    if (fit >= READABLE) {
      void flow.setViewport({ zoom: fit, x: (width - (right - left) * fit) / 2 - left * fit, y: (height - (bottom - top) * fit) / 2 - top * fit });
    } else {
      const root = nodes[0];
      const z = 0.9;
      void flow.setViewport({ zoom: z, x: 32 - root.x * z, y: height / 2 - (root.y + NODE_HEIGHT / 2) * z });
    }
  }
  /** Scrolls a node into view at the current zoom, only when it is off screen. */
  function ensureVisible(key: string) {
    const node = layout.nodes.find(n => n.key === key);
    if (!flow || !node) return;
    const { x, y, zoom: z } = flow.getViewport();
    const { width, height } = size();
    const left = node.x * z + x, top = node.y * z + y;
    if (left >= 8 && top >= 8 && left + node.width * z <= width - 8 && top + NODE_HEIGHT * z <= height - 8) return;
    void flow.setCenter(node.x + node.width / 2, node.y + NODE_HEIGHT / 2, { zoom: z, duration: 200 });
  }
  useEffect(() => {
    if (!flow || !layout.nodes.length) return;
    if (!viewed.current) { viewed.current = true; requestAnimationFrame(() => initialView(layout.nodes)); return; }
    if (reveal.current) { const key = reveal.current; reveal.current = ''; ensureVisible(key); }
  }, [layout, flow]);

  // ---------- Navigation ----------
  const open = (keys: string[]) => setExpanded(previous => keys.every(k => previous.has(k)) ? previous : new Set([...previous, ...keys]));
  const toggle = (key: string, value: boolean) => {
    anchorOn(key);
    setExpanded(previous => {
      const next = new Set(previous);
      if (value) next.add(key); else next.delete(key);
      return next;
    });
  };
  /** Focus: the occurrence becomes the root, with its direct children. */
  function enterFocus(key: string) {
    if (!key) return;
    if (mode === 'focus' && key === rootKey) { ensureVisible(key); return; }
    anchorOn(key);
    reveal.current = key;
    open([key]);
    setFocusRoot(key);
    setMode('focus');
  }
  /** Back to Overview with the focused branch opened, so it stays where it was on screen. */
  function enterOverview() {
    if (mode === 'focus' && rootKey) { anchorOn(rootKey); reveal.current = rootKey; open(ancestorKeys(rootKey)); }
    setMode('overview');
  }
  function resetView() {
    const keep = rootKey ?? topKey;
    if (keep) anchorOn(keep);
    setExpanded(new Set([...architecture(), ...(rootKey ? [rootKey] : [])]));
  }
  function setMinimap(next: boolean) { setMinimapState(next); patchState({ minimap: next }); }

  // A selection made in the sidebar, the Overview breadcrumbs or revealed from VS Code: Focus re-roots on it, Overview opens its branch.
  useEffect(() => {
    if (!selection || selection.from === 'graph') return;
    if (mode === 'focus') { enterFocus(selection.key); return; }
    anchorOn(selection.key);
    const ancestors = ancestorKeys(selection.key);
    // Already open: no new layout comes, so scroll to it now.
    if (ancestors.every(key => expanded.has(key))) { ensureVisible(selection.key); return; }
    reveal.current = selection.key;
    open(ancestors);
  }, [selection]);

  const path = selection ? new Set(ancestorKeys(selection.key)) : new Set<string>();
  const nodes: ComponentNode[] = layout.nodes.map(node => ({
    id: node.key, type: 'component', position: { x: node.x, y: node.y }, draggable: false, selectable: false,
    // Known sizes: the minimap and Fit need them, and nodes recreated on each render lose React Flow's measurements.
    initialWidth: node.width, initialHeight: NODE_HEIGHT,
    data: {
      ...node, info: info.get(node.component.id),
      selected: selection?.key === node.key,
      twin: !!selection && selection.id === node.component.id && selection.key !== node.key,
      onPath: path.has(node.key),
      toggle: () => toggle(node.key, !node.expanded),
      open: () => openSource(node.component.id),
      preview: () => openPreview(node.component.id),
      focus: () => { select(node.component.id, node.key, 'graph'); enterFocus(node.key); },
    },
  }));
  const edges: Edge[] = layout.edges.map(edge => {
    const onPath = path.has(edge.target) || selection?.key === edge.target;
    // The highlighted path is drawn above the shared trunks it overlaps.
    return { ...edge, type: 'tree', className: onPath ? 'on-path' : undefined, zIndex: onPath ? 1 : 0, focusable: false };
  });

  // Breadcrumbs: in Focus, the root's ancestors stay reachable here.
  const insideFocus = (key: string) => !rootKey || key === rootKey || ancestorKeys(key).includes(rootKey);
  const crumbs = selection && insideFocus(selection.key) ? pathOf(selection.key) : rootKey ? pathOf(rootKey) : [];
  const rootDepth = rootKey ? pathOf(rootKey).length - 1 : -1;
  const nameOf = (id: string) => graph.components.find(c => c.id === id)?.name ?? id;
  function crumb(i: number) {
    const key = keyOf(crumbs.slice(0, i + 1));
    if (mode !== 'focus') { select(crumbs[i], key, 'sidebar'); return; }
    select(crumbs[i], key, 'graph');
    if (i < rootDepth) enterFocus(key);
    else ensureVisible(key);
  }
  const selected = selection && info.get(selection.id);
  const selectedInfo = !selected ? '' : [
    kindLabel[selected.kind] + (selected.route !== undefined && selected.route !== '*' ? ' ' + (selected.route || 'index') : ''),
    selected.shared ? `shared · used by ${selected.parents.join(', ')}` : '',
    selected.pages.length && selected.kind !== 'page' && selected.kind !== 'root' ? `on ${selected.pages.join(', ')}` : '',
  ].filter(Boolean).join(' · ');

  return <section className="graph pane" aria-label="Component graph">
    <div className="graph-toolbar">
      {sidebarHidden && <button className="icon" title="Show Sidebar: bring back the component tree" aria-label="Show sidebar" onClick={() => setSidebarHidden(false)}><SidebarIcon /></button>}
      <div className="segmented" role="radiogroup" aria-label="Graph mode">
        <button role="radio" aria-checked={mode === 'overview'} onClick={enterOverview} title="Architecture: pages and the branches that lead to them. Expand any branch to explore it.">Overview</button>
        <button role="radio" aria-checked={mode === 'focus'} onClick={() => enterFocus(selection?.key ?? rootKey ?? topKey ?? '')} title="The selected component as root, with its direct children">Focus</button>
      </div>
      <button className="icon" title="Reset to Architecture View: collapse everything back to the pages and the branches that lead to them" aria-label="Reset to architecture view" onClick={resetView}><ArchitectureIcon /></button>
      <button className="icon" title="Fit to View: zoom to show every visible node" aria-label="Fit to view" onClick={() => void flow?.fitView({ padding: 0.12, duration: 200, maxZoom: 1.1, minZoom: 0.2 })}><FitIcon /></button>
      <button className="icon" title={minimap ? 'Hide Minimap' : 'Show Minimap: an overview of the graph you can drag and zoom in'} aria-label="Minimap" aria-pressed={minimap} onClick={() => setMinimap(!minimap)}><MinimapIcon /></button>
      <nav className="crumbs" aria-label="Selection path">
        {crumbs.map((id, i) => <span key={i}>
          {i > 0 && <span className="sep">›</span>}
          <button className={[i === crumbs.length - 1 && 'current', i < rootDepth && 'outside'].filter(Boolean).join(' ')} title={i < rootDepth ? `Focus ${nameOf(id)}: make it the root` : mode === 'focus' ? `Show ${nameOf(id)}` : `Select ${nameOf(id)}`} onClick={() => crumb(i)}>{nameOf(id)}</button>
        </span>)}
      </nav>
      {selected && <span className="selection-info" title={selectedInfo}>{selectedInfo}</span>}
    </div>
    <div ref={canvas} className={'graph-canvas zoom-' + zoom}>
      {nodes.length ? <ReactFlow nodes={nodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes} onInit={instance => { setFlow(instance); track(instance.getZoom()); }}
        onMove={(_, viewport) => track(viewport.zoom)}
        nodesDraggable={false} nodesConnectable={false} elementsSelectable={false}
        onNodeClick={(_, node) => { anchorOn(node.id); select(node.data.component.id, node.id, 'graph'); }}
        onNodeDoubleClick={(_, node) => openSource(node.data.component.id)}
        minZoom={0.2} maxZoom={2} proOptions={{ hideAttribution: true }}>
        <Background gap={20} size={1} color="var(--grid)" />
        {minimap && <MiniMap<ComponentNode> pannable zoomable ariaLabel="Minimap" nodeBorderRadius={3}
          nodeClassName={node => 'kind-' + (node.data.info?.kind ?? 'component') + (node.data.selected ? ' selected' : '')} />}
      </ReactFlow> : <div className="empty">{scanning ? 'Scanning components…' : 'No components found. Open a React project with JSX or TSX files.'}</div>}
      <div className="legend" aria-hidden="true">
        <span className="kind-page"><KindIcon kind="page" />Page</span>
        <span className="kind-layout"><KindIcon kind="layout" />Layout</span>
        <span className="kind-utility"><KindIcon kind="utility" />Utility</span>
        <span><SharedIcon />Shared</span>
        <span>×N repeated</span>
      </div>
      {layout.capped && <div className="notice">Showing the first {layout.nodes.length} nodes. Collapse branches or use Focus.</div>}
    </div>
  </section>;
}
