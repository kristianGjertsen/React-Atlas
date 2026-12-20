import type { ComponentGraph } from './model';
import { classify } from '../webview/lib/classify';

/** How Live Preview reacts to editor navigation. */
export type FollowMode = 'smart' | 'editor' | 'page' | 'locked';
export const FOLLOW_MODES: readonly FollowMode[] = ['smart', 'editor', 'page', 'locked'];
export const isFollowMode = (value: unknown): value is FollowMode => FOLLOW_MODES.includes(value as FollowMode);

/**
 * Every component that `id` renders, directly or through other components, by source identity
 * (`file#name`). Shared components and cycles are visited once.
 */
export function descendantsOf(graph: ComponentGraph, id: string): Set<string> {
  const children = new Map<string, string[]>();
  for (const connection of graph.connections) {
    const list = children.get(connection.from);
    if (list) list.push(connection.to); else children.set(connection.from, [connection.to]);
  }
  const seen = new Set<string>();
  const stack = [...(children.get(id) ?? [])];
  while (stack.length) {
    const next = stack.pop()!;
    if (seen.has(next)) continue;
    seen.add(next);
    for (const child of children.get(next) ?? []) if (!seen.has(child)) stack.push(child);
  }
  return seen;
}

export interface FollowInput {
  mode: FollowMode;
  /** The preview action was used explicitly: it overrides every mode. */
  explicit: boolean;
  /** Source identity of the component in the preview, if any. */
  current?: string;
  /** Source identity of the component at the cursor; undefined in files without components. */
  next?: string;
  /** Whether `next` is in the subtree of `current`. Only asked in Smart Follow. */
  inSubtree: () => boolean;
}

/** Whether the preview should switch to the component at the cursor. */
export function shouldSwitch({ mode, explicit, current, next, inSubtree }: FollowInput): boolean {
  if (!next) return false; // CSS, hooks, config: keep the preview
  if (!current) return true;
  if (next === current) return false;
  if (explicit || mode === 'editor') return true;
  if (mode === 'locked') return false;
  return !inSubtree();
}

const pageKinds = new WeakMap<ComponentGraph, Set<string>>();
/** Components the graph classifies as pages (route elements, file-system routes, pages folders). */
export function pagesIn(graph: ComponentGraph) {
  let pages = pageKinds.get(graph);
  if (!pages) {
    pages = new Set([...classify(graph)].filter(([, info]) => info.kind === 'page').map(([id]) => id));
    pageKinds.set(graph, pages);
  }
  return pages;
}

/**
 * The page that `id` is used on, for Page mode: `id` itself if it is a page, otherwise the nearest page
 * that renders it through other components. `prefer` (the page in the preview) wins whenever it renders
 * `id`, so moving between components of one page keeps that page. Undefined when no page renders it,
 * such as for the app root and components rendered only outside the routes.
 */
export function pageOf(graph: ComponentGraph, id: string, prefer?: string): string | undefined {
  const pages = pagesIn(graph);
  if (pages.has(id)) return id;
  const parents = new Map<string, string[]>();
  for (const connection of graph.connections) {
    if (connection.from === connection.to) continue;
    const list = parents.get(connection.to);
    if (list) list.push(connection.from); else parents.set(connection.to, [connection.from]);
  }
  // Breadth first, so the nearest page wins; a page ends its branch, as pages are not nested in each other.
  let nearest: string | undefined;
  const seen = new Set([id]);
  let level = [id];
  while (level.length) {
    const next: string[] = [];
    for (const child of level) for (const parent of parents.get(child) ?? []) {
      if (seen.has(parent)) continue;
      seen.add(parent);
      if (pages.has(parent)) { if (parent === prefer) return prefer; nearest ??= parent; }
      else next.push(parent);
    }
    if (nearest && (!prefer || !pages.has(prefer))) return nearest;
    level = next;
  }
  return nearest;
}

/** The route path a component is the element of, if the analysis found one. */
export function routeOf(graph: ComponentGraph, id: string): string | undefined {
  return graph.connections.find(connection => connection.to === id && typeof connection.route === 'string' && connection.route)?.route;
}
