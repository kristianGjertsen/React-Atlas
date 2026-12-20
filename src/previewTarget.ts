import ts from 'typescript';
import * as path from 'node:path';
import { componentName, componentPattern } from './componentSyntax';

export function componentAt(source: string, file: string, root: string, offset: number) {
  const relative = path.relative(root, file).split(path.sep).join('/');
  if (relative.startsWith('../') || path.isAbsolute(relative)) return;
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, /tsx$/.test(file) ? ts.ScriptKind.TSX : ts.ScriptKind.JSX);
  const candidates: { id: string; name: string; start: number; end: number }[] = [];
  function visit(node: ts.Node) {
    const name = componentName(node);
    if (name && componentPattern.test(name)) candidates.push({ id: relative + '#' + name, name, start: node.getStart(ast), end: node.end });
    ts.forEachChild(node, visit);
  }
  visit(ast);
  return candidates.filter(c => offset >= c.start && offset <= c.end).sort((a, b) => (a.end - a.start) - (b.end - b.start))[0] ?? candidates[0];
}

const scriptKind = (file: string) =>
  /\.tsx$/i.test(file) ? ts.ScriptKind.TSX : /\.jsx$/i.test(file) ? ts.ScriptKind.JSX : /\.[mc]?ts$/i.test(file) ? ts.ScriptKind.TS : ts.ScriptKind.JS;

/** The components a source file defines, by name, with the offset where each definition starts. */
export function componentsIn(source: string, file: string): { name: string; start: number }[] {
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, scriptKind(file));
  const found = new Map<string, number>();
  function visit(node: ts.Node) {
    const name = componentName(node);
    if (name && componentPattern.test(name) && !found.has(name)) found.set(name, node.getStart(ast));
    ts.forEachChild(node, visit);
  }
  visit(ast);
  return [...found].map(([name, start]) => ({ name, start }));
}

export function previewServer(value: unknown, root: string): string | undefined {
  if (!value || typeof value !== 'object') return;
  const record = value as { root?: unknown; url?: unknown };
  if (record.root !== root || typeof record.url !== 'string') return;
  try {
    const url = new URL(record.url);
    if (!['http:', 'https:'].includes(url.protocol) || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.username || url.password) return;
    return url.toString();
  } catch { return; }
}

/**
 * The file and position in a `vscode://file/…:line:column` link that the runtime puts on rendered elements.
 * Returns undefined for anything else.
 */
export function sourceLocation(url: string): { file: string; line: number; column: number } | undefined {
  const match = /^vscode:\/\/file\/(.+):(\d+):(\d+)$/.exec(url);
  if (!match) return undefined;
  let file: string;
  try { file = decodeURIComponent(match[1]); } catch { return undefined; }
  if (!/^[A-Za-z]:\//.test(file)) file = '/' + file;
  return { file: path.normalize(file), line: Math.max(1, Number(match[2])), column: Math.max(1, Number(match[3])) };
}
