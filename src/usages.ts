import type { ComponentGraph } from './model';
import { pagesIn, routeOf } from './previewFollow';

export interface UsageFile {
  /** Workspace-relative file that renders the component. */
  file: string;
  /** Usages in that file, in source order. */
  usages: { line: number; by: string }[];
}
export interface UsageSummary {
  name: string;
  kind: 'root' | 'page' | 'component';
  route?: string;
  /** JSX usages in other components (a component rendering itself is not counted). */
  count: number;
  /** Files with usages, most usages first. */
  files: UsageFile[];
  /** Names of the pages it ends up on, nearest first; empty for pages and the app root. */
  pages: string[];
}

/** How a component is used, from the component graph. Undefined for anything the analysis does not know. */
export function usageSummary(graph: ComponentGraph, id: string): UsageSummary | undefined {
  const byId = new Map(graph.components.map(component => [component.id, component]));
  const component = byId.get(id);
  if (!component) return undefined;
  const pages = pagesIn(graph);
  const files = new Map<string, UsageFile>();
  let count = 0;
  for (const connection of [...graph.connections].sort((a, b) => a.line - b.line)) {
    if (connection.to !== id || connection.from === id) continue;
    const user = byId.get(connection.from);
    if (!user) continue;
    count++;
    const entry = files.get(user.file) ?? files.set(user.file, { file: user.file, usages: [] }).get(user.file)!;
    entry.usages.push({ line: connection.line, by: user.name });
  }
  const isRoot = !pages.has(id) && count === 0 && graph.roots[0] === id;
  const kind = pages.has(id) ? 'page' : isRoot ? 'root' : 'component';
  return {
    name: component.name, kind, route: kind === 'page' ? routeOf(graph, id) : undefined, count,
    files: [...files.values()].sort((a, b) => b.usages.length - a.usages.length || a.file.localeCompare(b.file)),
    pages: kind === 'component' ? pagesAbove(graph, id, pages).map(page => byId.get(page)?.name ?? page) : [],
  };
}

/** Pages that render `id` through other components, nearest first. Pages end a branch: the app root is never one. */
function pagesAbove(graph: ComponentGraph, id: string, pages: Set<string>) {
  const parents = new Map<string, string[]>();
  for (const connection of graph.connections) {
    if (connection.from === connection.to) continue;
    (parents.get(connection.to) ?? parents.set(connection.to, []).get(connection.to)!).push(connection.from);
  }
  const found: string[] = [];
  const seen = new Set([id]);
  let level = [id];
  while (level.length) {
    const next: string[] = [];
    for (const child of level) for (const parent of parents.get(child) ?? []) {
      if (seen.has(parent)) continue;
      seen.add(parent);
      if (pages.has(parent)) found.push(parent); else next.push(parent);
    }
    level = next;
  }
  return found;
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

/** The CodeLens text: "8 usages · 3 pages", "Page /about · 1 usage", "App root". */
export function lensTitle(summary: UsageSummary): string {
  if (summary.kind === 'root') return 'App root';
  const usages = summary.count ? plural(summary.count, 'usage') : 'No usages';
  if (summary.kind === 'page') return [summary.route ? `Page ${summary.route}` : 'Page', usages].join(' · ');
  return summary.pages.length ? `${usages} · ${plural(summary.pages.length, 'page')}` : usages;
}
