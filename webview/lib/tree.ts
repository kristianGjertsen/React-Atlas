import type { Component, ComponentGraph } from '../../src/model';

export interface TreeRow {
  key: string;
  component: Component;
  depth: number;
  count: number;
  recursive: boolean;
  childCount: number;
  expanded: boolean;
  parent?: string;
}

/** Page candidates are source conventions, not inferred application routes. */
export function pageCandidates(graph: ComponentGraph) {
  return graph.components.filter(c => /(^|\/)(pages|routes)\//i.test(c.file) || /Page$/.test(c.name) || /(^|\/)page\.[jt]sx$/.test(c.file));
}

export const keyOf = (path: string[]) => JSON.stringify(path);
export const pathOf = (key: string): string[] => { try { const path = JSON.parse(key); return Array.isArray(path) ? path : []; } catch { return []; } };
/** Keys of every ancestor row of a key, outermost first. */
export const ancestorKeys = (key: string) => { const path = pathOf(key); return path.slice(0, -1).map((_, i) => keyOf(path.slice(0, i + 1))); };

function children(graph: ComponentGraph) {
  const outbound = new Map<string, Map<string, number>>();
  for (const edge of [...graph.connections].sort((a, b) => a.order - b.order)) {
    const list = outbound.get(edge.from) ?? new Map<string, number>();
    list.set(edge.to, (list.get(edge.to) ?? 0) + 1);
    outbound.set(edge.from, list);
  }
  return outbound;
}

/**
 * Visible rows of the component hierarchy in JSX order. Repeated references under one parent become one
 * row with a count; recursive references are marked and not expanded. `expanded` holds row keys.
 */
export function treeRows(graph: ComponentGraph, rootId: string, expanded: Set<string> | 'all', limit = 1500) {
  const components = new Map(graph.components.map(c => [c.id, c]));
  const outbound = children(graph);
  const rows: TreeRow[] = [];
  let capped = false;
  const visit = (id: string, path: string[], count: number, parent?: string) => {
    const component = components.get(id);
    if (!component) return;
    if (rows.length >= limit || path.length > 40) { capped = true; return; }
    const key = keyOf([...path, id]);
    const recursive = path.includes(id);
    const next = recursive ? new Map<string, number>() : outbound.get(id) ?? new Map<string, number>();
    const childCount = [...next.keys()].filter(child => components.has(child)).length;
    const open = childCount > 0 && (expanded === 'all' || expanded.has(key));
    rows.push({ key, component, depth: path.length, count, recursive, childCount, expanded: open, parent });
    if (open) for (const [child, occurrences] of next) visit(child, [...path, id], occurrences, key);
  };
  if (rootId) visit(rootId, [], 1);
  return { rows, capped };
}

/** The root and its direct children start open, so two levels of the page are visible at once. */
export function initialExpanded(graph: ComponentGraph, rootId: string) {
  const keys = new Set([keyOf([rootId])]);
  for (const child of children(graph).get(rootId)?.keys() ?? []) if (child !== rootId) keys.add(keyOf([rootId, child]));
  return keys;
}

/** Every component once at the top level of the app tree: roots (App first), plus any only reachable through a cycle. */
export function treeRoots(graph: ComponentGraph) {
  const roots = graph.roots.filter(id => graph.components.some(c => c.id === id));
  const reached = new Set<string>();
  const outbound = children(graph);
  const stack = [...roots];
  while (stack.length) {
    const id = stack.pop()!;
    if (reached.has(id)) continue;
    reached.add(id);
    stack.push(...(outbound.get(id)?.keys() ?? []));
  }
  return [...roots, ...graph.components.filter(c => !reached.has(c.id)).map(c => c.id)];
}

/** Rows of the whole app tree. A search keeps matching rows and the path that leads to them. */
export function appTreeRows(graph: ComponentGraph, expanded: Set<string>, query = '', roots = treeRoots(graph)) {
  const needle = query.trim().toLowerCase();
  if (!needle) {
    const rows = roots.flatMap(root => treeRows(graph, root, expanded).rows);
    return { rows, capped: rows.length >= 1500 };
  }
  const all = roots.flatMap(root => treeRows(graph, root, 'all').rows);
  const byKey = new Map(all.map(row => [row.key, row]));
  const keep = new Set<string>();
  for (const row of all) {
    if (!`${row.component.name} ${row.component.file}`.toLowerCase().includes(needle)) continue;
    for (let key: string | undefined = row.key; key && !keep.has(key); key = byKey.get(key)?.parent) keep.add(key);
  }
  const rows = all.filter(row => keep.has(row.key)).map(row => ({ ...row, expanded: row.childCount > 0 && all.some(child => child.parent === row.key && keep.has(child.key)) }));
  return { rows, capped: false };
}

export type GraphNode = {
  key: string;
  component: Component;
  depth: number;
  x: number;
  y: number;
  width: number;
  count: number;
  recursive: boolean;
  childCount: number;
  expanded: boolean;
  parent?: string;
};
export interface GraphLayout { nodes: GraphNode[]; edges: { id: string; source: string; target: string }[]; capped: boolean }

export const NODE_HEIGHT = 22;
const ROW = 28;
export const COLUMN_GAP = 34;
const TREE_GAP = ROW;

/** Rendered width of a node: border, padding, icon, name and whichever badges it shows. */
export function nodeWidth(text: number, extras: { count?: number; shared?: boolean; recursive?: boolean; toggle?: string }) {
  let width = 2 + 10 + 14 + 5 + text;
  if ((extras.count ?? 1) > 1) width += 5 + 6 * (1 + String(extras.count).length);
  if (extras.shared) width += 5 + 12;
  if (extras.recursive) width += 5 + 9;
  if (extras.toggle) width += 5 + 2 + Math.max(18, 10 + 6.5 * extras.toggle.length);
  return Math.round(Math.min(280, Math.max(56, width)));
}
/** Text width estimate for tests and before fonts are known. */
export const estimateText = (name: string, bold = false) => name.length * (bold ? 7.4 : 6.9);

/**
 * Compact left-to-right tree. Leaves are stacked tightly, parents centered on their children, so
 * nodes and edges never overlap; expanding or collapsing simply produces a new layout.
 * With `focus`, the focused occurrence is the only root. Keys stay full paths from the top, so
 * expansion state is shared with the whole-app view.
 */
export function layoutGraph(graph: ComponentGraph, roots: string[], expanded: Set<string> | 'all', options: { focus?: string; shared?: Set<string>; limit?: number; measure?: (component: Component) => number } = {}): GraphLayout {
  const components = new Map(graph.components.map(c => [c.id, c]));
  const outbound = children(graph);
  const focus = options.focus ? pathOf(options.focus) : undefined;
  const base = focus ? focus.length - 1 : 0;
  const limit = options.limit ?? 800;
  const nodes: GraphNode[] = [];
  const edges: GraphLayout['edges'] = [];
  let capped = false;
  let row = 0;
  function visit(id: string, path: string[], count: number, parent?: string): GraphNode | undefined {
    const component = components.get(id);
    if (!component) return;
    if (nodes.length >= limit || path.length - base > 40) { capped = true; return; }
    const full = [...path, id];
    const key = keyOf(full);
    const recursive = path.includes(id);
    const next = recursive ? [] : [...(outbound.get(id) ?? new Map<string, number>())].filter(([child]) => components.has(child));
    const open = next.length > 0 && (expanded === 'all' || expanded.has(key));
    const node: GraphNode = { key, component, depth: path.length - base, x: 0, y: 0, width: 0, count, recursive, childCount: next.length, expanded: open, parent };
    nodes.push(node);
    const ys: number[] = [];
    if (open) for (const [child, occurrences] of next) {
      const childNode = visit(child, full, occurrences, key);
      if (childNode) { ys.push(childNode.y); edges.push({ id: key + '>' + childNode.key, source: key, target: childNode.key }); }
    }
    node.y = ys.length ? (ys[0] + ys[ys.length - 1]) / 2 : row++ * ROW;
    const toggle = !open && next.length ? String(next.length) : next.length ? '−' : '';
    node.width = nodeWidth(options.measure?.(component) ?? estimateText(component.name), { count, shared: options.shared?.has(id), recursive, toggle });
    return node;
  }
  if (focus?.length) visit(focus[focus.length - 1], focus.slice(0, -1), 1);
  else for (const root of roots) {
    if (nodes.length) row += TREE_GAP / ROW;
    visit(root, [], 1);
  }
  const columns: number[] = [];
  for (const node of nodes) columns[node.depth] = Math.max(columns[node.depth] ?? 0, node.width);
  const offsets = columns.reduce<number[]>((acc, width, i) => (acc.push(i ? acc[i - 1] + columns[i - 1] + COLUMN_GAP : 0), acc), []);
  for (const node of nodes) { node.x = offsets[node.depth]; node.y = node.y - NODE_HEIGHT / 2; }
  return { nodes, edges, capped };
}

/**
 * The architecture-level starting point: roots open, and every branch that leads to a page open
 * down to the page. Pages and ordinary component subtrees start collapsed. Structural wrappers
 * (providers, layouts) with a single child are opened too, so a chain of providers does not hide the app.
 * Other roots, such as unreferenced components, start collapsed.
 */
export function architectureExpansion(graph: ComponentGraph, roots: string[], kindOf: (id: string) => string | undefined, limit = 400) {
  const outbound = children(graph);
  const memo = new Map<string, boolean>();
  const visiting = new Set<string>();
  const leadsToPage = (id: string): boolean => {
    const known = memo.get(id);
    if (known !== undefined) return known;
    if (visiting.has(id)) return false;
    visiting.add(id);
    let found = false;
    for (const child of outbound.get(id)?.keys() ?? []) if (kindOf(child) === 'page' || leadsToPage(child)) { found = true; break; }
    visiting.delete(id);
    memo.set(id, found);
    return found;
  };
  const keys = new Set<string>();
  const walk = (path: string[]) => {
    const id = path[path.length - 1];
    const next = outbound.get(id);
    if (keys.size >= limit || !next?.size || path.slice(0, -1).includes(id)) return;
    const kind = kindOf(id);
    const structural = (kind === 'wrapper' || kind === 'layout') && next.size === 1;
    // Of the roots, only the app itself opens; trees of unreferenced components stay collapsed below it.
    if (path.length === 1 ? !(id === roots[0] || kind === 'root' || leadsToPage(id)) : (kind === 'page' || !(leadsToPage(id) || structural))) return;
    keys.add(keyOf(path));
    for (const child of next.keys()) walk([...path, child]);
  };
  for (const root of roots) walk([root]);
  return keys;
}

/** Rows open down to `depth` levels below each start key (depth 0 = only the start rows). */
export function expandedToDepth(graph: ComponentGraph, starts: string[][], depth: number) {
  const outbound = children(graph);
  const keys = new Set<string>();
  const walk = (path: string[], level: number) => {
    if (level >= depth) return;
    const id = path[path.length - 1];
    if (path.slice(0, -1).includes(id)) return;
    const next = outbound.get(id);
    if (!next?.size) return;
    keys.add(keyOf(path));
    for (const child of next.keys()) walk([...path, child], level + 1);
  };
  for (const start of starts) walk(start, 0);
  return keys;
}

/**
 * The occurrence to show for a component: the shortest rendering path from the first root that reaches it,
 * or the component as its own root when nothing renders it.
 */
export function occurrenceKey(graph: ComponentGraph, roots: string[], id: string) {
  const outbound = children(graph);
  for (const root of roots) {
    const queue: string[][] = [[root]];
    const seen = new Set([root]);
    while (queue.length) {
      const path = queue.shift()!;
      const last = path[path.length - 1];
      if (last === id) return keyOf(path);
      for (const child of outbound.get(last)?.keys() ?? []) if (!seen.has(child)) { seen.add(child); queue.push([...path, child]); }
    }
  }
  return keyOf([id]);
}

/**
 * File-tree style connector: siblings share one straight trunk halfway into the column gap, and only the
 * turn into each child is rounded. Overlapping trunks coincide exactly, so there are no stubs or double lines.
 */
export function treePath(sourceX: number, sourceY: number, targetX: number, targetY: number) {
  const trunk = Math.max(sourceX + 4, targetX - COLUMN_GAP / 2);
  const dy = targetY - sourceY;
  if (Math.abs(dy) < 0.5) return `M ${sourceX} ${sourceY} H ${targetX}`;
  const radius = Math.min(6, Math.abs(dy) / 2, targetX - trunk);
  const sign = Math.sign(dy);
  return `M ${sourceX} ${sourceY} H ${trunk} V ${targetY - sign * radius} Q ${trunk} ${targetY} ${trunk + radius} ${targetY} H ${targetX}`;
}
