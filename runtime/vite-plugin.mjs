import ts from 'typescript';
import { registerPreviewServer } from './discovery.mjs';
import { createIsolatedPreview } from './isolated-preview.mjs';
import { exposeComponent, previewPrefix } from './fixtures.mjs';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const bridgeFile = fileURLToPath(new URL('./bridge.js', import.meta.url));
const slash = s => s.split(path.sep).join('/');
const isName = s => /^[A-Z][A-Za-z0-9_$]*$/.test(s);

/** Development-only transform. Never adds instrumentation to production builds. */
export function instrumentJsx(source, absoluteFile, root) {
  const file = slash(path.relative(root, absoluteFile));
  if (file.startsWith('../') || path.isAbsolute(file) || !/\.[jt]sx$/.test(file)) return null;
  const ast = ts.createSourceFile(absoluteFile, source, ts.ScriptTarget.Latest, true, file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.JSX);
  const edits = [];
  function nameOf(node) {
    if ((ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) && node.name && isName(node.name.text)) return node.name.text;
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && isName(node.name.text) && node.initializer &&
       (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer) || ts.isCallExpression(node.initializer))) return node.name.text;
  }
  function visit(node, owner) {
    const name = nameOf(node);
    if (name) {
      const position = ast.getLineAndCharacterOfPosition((node.name ?? node).getStart(ast));
      owner = { name, line: position.line + 1, column: position.character + 1 };
    }
    if (owner && (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
      ts.isIdentifier(node.tagName) && /^[a-z]/.test(node.tagName.text)) {
      const already = node.attributes.properties.some(p => ts.isJsxAttribute(p) && p.name.getText(ast) === 'data-ce-id');
      if (!already) {
        const id = file + '#' + owner.name;
        // JSX attribute string values are HTML entities; encode paths safely.
        const safe = id.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
        const elementPosition = ast.getLineAndCharacterOfPosition(node.getStart(ast));
        const sourceUrl = 'vscode://file/' + slash(path.resolve(absoluteFile)).replace(/^\//, '').split('/').map(encodeURIComponent).join('/') + ':' + owner.line + ':' + owner.column;
        const elementUrl = sourceUrl.replace(/:\d+:\d+$/, ':' + (elementPosition.line + 1) + ':' + (elementPosition.character + 1));
        edits.push([node.tagName.end, ' data-ce-id="' + safe + '" data-ce-source="' + sourceUrl + '" data-ce-element="' + elementUrl + '"']);
      }
    }
    ts.forEachChild(node, child => visit(child, owner));
  }
  visit(ast, undefined);
  if (!edits.length) return null;
  let code = source;
  for (const [offset, text] of edits.sort((a, b) => b[0] - a[0])) code = code.slice(0, offset) + text + code.slice(offset);
  return code;
}

export default function componentExplorer() {
  let root;
  const isolated = createIsolatedPreview();
  return {
    name: 'component-explorer-dev',
    enforce: 'pre',
    apply: 'serve',
    configResolved(config) { root = config.root; isolated.configResolved(config); },
    resolveId: isolated.resolveId,
    load: isolated.load,
    configureServer(server) {
      registerPreviewServer(server, root);
      isolated.configureServer(server);
      // This file is read from disk, so Vite's config dependency tracking cannot see it.
      server.watcher.add(bridgeFile);
      const reloadBridge = file => {
        if (path.resolve(file) === bridgeFile) server.ws.send({ type: 'full-reload', path: '*' });
      };
      server.watcher.on('change', reloadBridge);
      server.httpServer?.once('close', () => server.watcher.off('change', reloadBridge));
      server.middlewares.use('/__component_explorer_bridge__.js', (_req, response) => {
        response.setHeader('Content-Type', 'text/javascript; charset=utf-8');
        response.setHeader('Cache-Control', 'no-store');
        response.end(readFileSync(bridgeFile, 'utf8'));
      });
    },
    transformIndexHtml(_html, context) {
      if (context?.path?.includes(previewPrefix)) return [];
      return [{ tag: 'script', attrs: { type: 'module', src: '/__component_explorer_bridge__.js' }, injectTo: 'head' }];
    },
    transform(source, id) {
      const [file, query = ''] = id.split('?');
      if (!root || file.includes('node_modules') || !/\.[jt]sx$/.test(file)) return;
      const selected = new URLSearchParams(query).get('__ce_component');
      // The previewed component is instrumented too, so its own elements can be outlined and Option-clicked.
      if (selected) return { code: exposeComponent(instrumentJsx(source, file, root) ?? source, file, selected), map: null };
      if (query) return;
      const code = instrumentJsx(source, file, root);
      if (code !== null) return { code, map: null };
    }
  };
}
