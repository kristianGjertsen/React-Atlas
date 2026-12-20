import type { Component, ComponentGraph } from '../../src/model';

export type Kind = 'root' | 'page' | 'layout' | 'wrapper' | 'utility' | 'component';

export interface Info {
  kind: Kind;
  /** Why it was classified this way, shown on hover. */
  reason: string;
  route?: string;
  /** Distinct parent components that render it (source identity, not occurrences). */
  parents: string[];
  /** Pages and roots whose tree reaches it. */
  pages: string[];
  shared: boolean;
}

const pageFolder = /(^|\/)(pages?|routes?|views|screens)\//i;
const nextPage = /(^|\/)app\/(?:.+\/)?page\.[jt]sx$|(^|\/)pages\/(?!_|api\/).+\.[jt]sx$/;
const nextLayout = /(^|\/)app\/(?:.+\/)?layout\.[jt]sx$/;
const layoutName = /(Layout|Shell|Frame|Template|Scaffold)$/;
const wrapperName = /(Provider|Providers|Boundary|Wrapper|Guard|Context|Suspense|Router|Theme)$/;

/**
 * Classifies components from routing, relationships and source signals; names and folders only
 * strengthen other evidence. Anything uncertain stays a regular component.
 */
export function classify(graph: ComponentGraph): Map<string, Info> {
  const byId = new Map(graph.components.map(c => [c.id, c]));
  const parents = new Map<string, Set<string>>();
  const children = new Map<string, Set<string>>();
  const routes = new Map<string, string>();
  for (const edge of graph.connections) {
    if (edge.from === edge.to) continue;
    (parents.get(edge.to) ?? parents.set(edge.to, new Set()).get(edge.to)!).add(edge.from);
    (children.get(edge.from) ?? children.set(edge.from, new Set()).get(edge.from)!).add(edge.to);
    if (edge.route !== undefined && !routes.has(edge.to)) routes.set(edge.to, edge.route);
  }
  const root = graph.roots.find(id => (children.get(id)?.size ?? 0) > 0) ?? graph.roots[0];
  const kinds = new Map<string, { kind: Kind; reason: string }>();
  // Routes declared in code (React Router and similar) mean folders are not file-system routes.
  const codeRoutes = routes.size > 0;

  // Pages first: layouts are recognized partly by being shared between pages.
  for (const c of graph.components) {
    if (c.id === root) { kinds.set(c.id, { kind: 'root', reason: 'Application root' }); continue; }
    if (routes.has(c.id)) kinds.set(c.id, { kind: 'page', reason: `Route element${routes.get(c.id) ? ' for ' + routes.get(c.id) : ''}` });
    // File-system routes are never rendered by another component; a folder name alone is not enough.
    else if (!codeRoutes && nextPage.test(c.file) && !parents.get(c.id)?.size) kinds.set(c.id, { kind: 'page', reason: 'File-system route' });
    else if (/Page$/.test(c.name) && pageFolder.test(c.file)) kinds.set(c.id, { kind: 'page', reason: 'Page name in a pages folder' });
  }
  const isPage = (id: string) => kinds.get(id)?.kind === 'page';
  for (const c of graph.components) {
    if (kinds.has(c.id)) continue;
    const renders = c.renders;
    const wraps = !!renders && (renders.children || renders.outlet);
    // Layout evidence is structural: the component is the outermost element of the pages that use it.
    const pageParents = new Set(graph.connections.filter(e => e.to === c.id && e.outer && isPage(e.from)).map(e => e.from)).size;
    if (nextLayout.test(c.file)) kinds.set(c.id, { kind: 'layout', reason: 'File-system layout' });
    else if (wraps && renders!.outlet) kinds.set(c.id, { kind: 'layout', reason: 'Renders nested routes (<Outlet>)' });
    else if (wraps && (layoutName.test(c.name) || pageParents >= 2) && renders!.host > 0) kinds.set(c.id, { kind: 'layout', reason: pageParents >= 2 ? `Wraps ${pageParents} pages` : 'Wraps page content' });
    else if (wraps && renders!.host === 0) kinds.set(c.id, { kind: 'wrapper', reason: 'Only wraps its children' });
    else if (wraps && wrapperName.test(c.name) && renders!.host <= 1) kinds.set(c.id, { kind: 'wrapper', reason: 'Provider or boundary' });
    else if (!renders || renders.jsx === 0) kinds.set(c.id, { kind: 'utility', reason: 'Renders no elements' });
    else kinds.set(c.id, { kind: 'component', reason: '' });
  }

  // Which pages (or the root) reach each component, for "used on" hints.
  const reach = new Map<string, Set<string>>();
  const owners = graph.components.filter(c => isPage(c.id) || c.id === root).map(c => c.id);
  for (const owner of owners) {
    const stack = [...children.get(owner) ?? []];
    const seen = new Set<string>();
    while (stack.length) {
      const id = stack.pop()!;
      if (seen.has(id)) continue;
      seen.add(id);
      if (isPage(id) && owner === root) continue; // the root reaches pages; credit their content to the pages
      (reach.get(id) ?? reach.set(id, new Set()).get(id)!).add(owner);
      stack.push(...children.get(id) ?? []);
    }
  }

  const result = new Map<string, Info>();
  for (const c of graph.components) {
    const { kind, reason } = kinds.get(c.id)!;
    const parentIds = [...parents.get(c.id) ?? []];
    const name = (id: string) => byId.get(id)?.name ?? id;
    const pages = [...reach.get(c.id) ?? []].filter(id => id !== root || reach.get(c.id)!.size === 1);
    result.set(c.id, {
      kind, reason, route: routes.get(c.id),
      parents: parentIds.map(name).sort(),
      pages: pages.map(name).sort(),
      shared: parentIds.length >= 2 && kind !== 'root',
    });
  }
  return result;
}

export const kindLabel: Record<Kind, string> = {
  root: 'App root', page: 'Page', layout: 'Layout', wrapper: 'Wrapper', utility: 'Utility', component: 'Component',
};

export function describe(component: Component, info: Info | undefined) {
  return info ? kindLabel[info.kind] + (info.reason ? ' · ' + info.reason : '') : 'Component';
}
