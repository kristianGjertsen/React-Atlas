import ts from 'typescript';
import * as path from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import type { ComponentGraph } from './model';

export type SortMode = 'flow' | 'manual';
export interface Entry { name: string; folder: boolean }

const slash = (s: string) => s.split(path.sep).join('/');
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const byName = (a: Entry, b: Entry) => collator.compare(a.name, b.name);
const foldersFirst = (a: Entry, b: Entry) => Number(b.folder) - Number(a.folder);
const entryNames = ['src/main', 'src/index', 'main', 'index', 'app/layout', 'src/app/layout', 'pages/_app', 'src/pages/_app'];
const scriptExtensions = ['.tsx', '.jsx', '.ts', '.js', '.mjs', '.cjs'];

/** Entry modules referenced by HTML files, then conventional framework entries. */
export function entryFiles(root: string, files: string[], htmlFiles: string[]) {
  const known = new Set(files);
  const result: string[] = [];
  for (const html of htmlFiles) {
    result.push(html);
    let source = '';
    try { source = readFileSync(path.join(root, html), 'utf8'); } catch { continue; }
    for (const match of source.matchAll(/<script\b[^>]*\bsrc=["']([^"']+)["']/gi)) {
      const src = match[1].split(/[?#]/)[0];
      if (/^[a-z]+:/i.test(src) || src.startsWith('//')) continue;
      // Vite resolves root-absolute script paths from the HTML file's folder; prefer that.
      const local = slash(path.normalize(path.join(path.dirname(html), src.replace(/^\//, ''))));
      const fromRoot = slash(path.normalize(src.replace(/^\//, '')));
      const file = [local, fromRoot].find(candidate => known.has(candidate));
      if (file) result.push(file);
    }
  }
  for (const name of entryNames) for (const extension of scriptExtensions) {
    const file = name + extension;
    if (known.has(file)) result.push(file);
  }
  return [...new Set(result)];
}

/** Imported workspace files per file, in source order (code and side-effect assets such as CSS). */
export function importGraph(root: string, files: string[], options: ts.CompilerOptions) {
  const known = new Set(files);
  const graph = new Map<string, string[]>();
  const host = ts.sys;
  for (const file of files) {
    const absolute = path.join(root, file);
    let source: string;
    try { source = readFileSync(absolute, 'utf8'); } catch { continue; }
    const imports: string[] = [];
    for (const reference of ts.preProcessFile(source, true, true).importedFiles) {
      const specifier = reference.fileName;
      let resolved = ts.resolveModuleName(specifier, absolute, options, host).resolvedModule?.resolvedFileName;
      if (!resolved && specifier.startsWith('.')) {
        const candidate = path.resolve(path.dirname(absolute), specifier);
        if (existsSync(candidate)) resolved = candidate;
      }
      if (!resolved) continue;
      const relative = slash(path.relative(root, resolved));
      if (relative.startsWith('../') || relative.includes('node_modules/')) continue;
      if (known.has(relative) || existsSync(resolved)) imports.push(relative);
      // A declaration file stands in for its JavaScript implementation; keep them together.
      if (relative.endsWith('.d.ts')) for (const extension of ['.js', '.mjs', '.cjs', '.jsx']) {
        const implementation = relative.slice(0, -5) + extension;
        if (known.has(implementation)) imports.push(implementation);
      }
    }
    graph.set(file, imports);
  }
  return graph;
}

/**
 * Reading order of the app: start at its entries and walk depth-first, following the components
 * each file renders (in JSX order) before its remaining imports. Lower rank = earlier in the flow.
 */
export function flowRanks(graph: ComponentGraph, imports: Map<string, string[]>, entries: string[]) {
  const componentsByFile = new Map<string, ComponentGraph['components']>();
  for (const component of graph.components) {
    const list = componentsByFile.get(component.file) ?? [];
    list.push(component);
    componentsByFile.set(component.file, list);
  }
  const fileOf = new Map(graph.components.map(c => [c.id, c.file]));
  const rendered = new Map<string, string[]>();
  for (const edge of [...graph.connections].sort((a, b) => a.order - b.order)) {
    const list = rendered.get(edge.from) ?? [];
    list.push(edge.to);
    rendered.set(edge.from, list);
  }
  const ranks = new Map<string, number>();
  const visit = (start: string) => {
    const stack = [start];
    while (stack.length) {
      const file = stack.pop()!;
      if (ranks.has(file)) continue;
      ranks.set(file, ranks.size);
      const next: string[] = [];
      for (const component of [...(componentsByFile.get(file) ?? [])].sort((a, b) => a.line - b.line))
        for (const child of rendered.get(component.id) ?? []) { const target = fileOf.get(child); if (target) next.push(target); }
      next.push(...(imports.get(file) ?? []));
      // Reverse so the first child is visited first.
      for (let i = next.length - 1; i >= 0; i--) if (!ranks.has(next[i])) stack.push(next[i]);
    }
  };
  for (const entry of entries) visit(entry);
  for (const root of graph.roots) { const file = fileOf.get(root); if (file) visit(file); }
  return ranks;
}

/** Rank of a folder is the earliest rank of any file inside it. */
export function folderRanks(ranks: Map<string, number>) {
  const result = new Map<string, number>();
  for (const [file, rank] of ranks) {
    let folder = path.posix.dirname(file);
    while (folder !== '.' && folder !== '/') {
      if ((result.get(folder) ?? Infinity) > rank) result.set(folder, rank);
      folder = path.posix.dirname(folder);
    }
  }
  return result;
}

export function flowOrder(entries: Entry[], parent: string, ranks: Map<string, number>, folders: Map<string, number>) {
  const rank = (entry: Entry) => {
    const relative = parent ? parent + '/' + entry.name : entry.name;
    return (entry.folder ? folders.get(relative) : ranks.get(relative)) ?? Infinity;
  };
  return [...entries].sort((a, b) => foldersFirst(a, b) || rank(a) - rank(b) || byName(a, b));
}

/**
 * Saved names keep their positions; entries the user has not placed yet go where the native
 * explorer would put them: new folders after the leading folders, new files alphabetically at the end.
 */
export function manualOrder(entries: Entry[], saved: string[] | undefined, fallback = (list: Entry[]) => [...list].sort((a, b) => foldersFirst(a, b) || byName(a, b))) {
  if (!saved?.length) return fallback(entries);
  const byKey = new Map(entries.map(e => [e.name, e]));
  const result = saved.filter(name => byKey.has(name)).map(name => byKey.get(name)!);
  const placed = new Set(result.map(e => e.name));
  const rest = fallback(entries.filter(e => !placed.has(e.name)));
  const newFolders = rest.filter(e => e.folder);
  const firstFile = result.findIndex(e => !e.folder);
  result.splice(firstFile === -1 ? result.length : firstFile, 0, ...newFolders);
  result.push(...rest.filter(e => !e.folder));
  return result;
}

/** Moves names next to the target: after it when dragged downwards, otherwise before it. */
export function moveNames(order: string[], moved: string[], target?: string) {
  const set = new Set(moved);
  const items = moved.filter(name => order.includes(name));
  if (!items.length || (target !== undefined && set.has(target))) return order;
  const remaining = order.filter(name => !set.has(name));
  if (target === undefined || !remaining.includes(target)) return [...remaining, ...items];
  const downwards = order.indexOf(items[0]) < order.indexOf(target);
  const index = remaining.indexOf(target) + (downwards ? 1 : 0);
  return [...remaining.slice(0, index), ...items, ...remaining.slice(index)];
}

export function shiftName(order: string[], name: string, delta: -1 | 1) {
  const index = order.indexOf(name);
  const next = index + delta;
  if (index === -1 || next < 0 || next >= order.length) return order;
  const result = [...order];
  [result[index], result[next]] = [result[next], result[index]];
  return result;
}

/** Minimal glob support for files.exclude patterns: **, *, ?, {a,b}, [abc]. */
export function globToRegExp(glob: string) {
  let pattern = '';
  for (let i = 0; i < glob.length; i++) {
    const char = glob[i];
    if (char === '*') {
      if (glob[i + 1] === '*') {
        i++;
        if (glob[i + 1] === '/') { i++; pattern += '(?:.*/)?'; } else pattern += '.*';
      } else pattern += '[^/]*';
    } else if (char === '?') pattern += '[^/]';
    else if (char === '{') {
      const end = glob.indexOf('}', i);
      if (end === -1) { pattern += '\\{'; continue; }
      pattern += '(?:' + glob.slice(i + 1, end).split(',').map(part => globToRegExp(part).source.slice(1, -1)).join('|') + ')';
      i = end;
    } else if (char === '[') {
      const end = glob.indexOf(']', i);
      if (end === -1) { pattern += '\\['; continue; }
      pattern += '[' + glob.slice(i + 1, end).replace(/^!/, '^').replace(/\\/g, '\\\\') + ']';
      i = end;
    } else pattern += char.replace(/[.+^$()|\\]/g, '\\$&');
  }
  return new RegExp('^' + pattern + '$');
}

export function excludeMatcher(patterns: Record<string, unknown>) {
  const regexes = Object.entries(patterns).filter(([, enabled]) => enabled === true).map(([glob]) => globToRegExp(glob.replace(/^\.\//, '').replace(/\/$/, '')));
  return (relative: string) => regexes.some(regex => regex.test(relative));
}
