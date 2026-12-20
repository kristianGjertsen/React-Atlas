import ts from 'typescript';
import * as path from 'node:path';
import type { Component, ComponentGraph, Connection } from './model';
import { componentName, componentPattern } from './componentSyntax';

const slash = (s: string) => s.split(path.sep).join('/');
const abs = (p: string) => path.resolve(p);

function isInside(root: string, file: string): boolean {
  const relative = path.relative(root, file);
  return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}

export function compilerOptionsFor(root: string): ts.CompilerOptions {
  const configPath = ['tsconfig.app.json', 'tsconfig.json', 'jsconfig.json']
    .map(f => path.join(root, f)).find(f => ts.sys.fileExists(f));
  let options: ts.CompilerOptions = {
    jsx: ts.JsxEmit.Preserve,
    allowJs: true, checkJs: false,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    target: ts.ScriptTarget.ESNext,
    skipLibCheck: true
  };
  if (configPath) {
    const config = ts.readConfigFile(configPath, ts.sys.readFile);
    if (!config.error) {
      const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, root);
      options = { ...options, ...parsed.options, allowJs: true, noEmit: true };
    }
  }
  return options;
}

/**
 * Parsed files are kept between scans, per project, and reused until a file changes on disk: a rescan after
 * a save parses only that file. Library declarations (lib.d.ts, @types) are parsed once.
 */
interface ProjectCache { optionsKey: string; files: Map<string, { stamp: number; source: ts.SourceFile }>; program?: ts.Program }
const projects = new Map<string, ProjectCache>();
const stampOf = (file: string) => ts.sys.getModifiedTime?.(file)?.getTime() ?? -1;

function cachedProgram(root: string, rootNames: string[], options: ts.CompilerOptions) {
  const optionsKey = JSON.stringify(options);
  let cache = projects.get(root);
  if (!cache || cache.optionsKey !== optionsKey) { cache = { optionsKey, files: new Map() }; projects.set(root, cache); }
  const files = cache.files;
  const host = ts.createCompilerHost(options, true);
  const read = host.getSourceFile.bind(host);
  host.getSourceFile = (fileName, language, onError, shouldCreate) => {
    const stamp = stampOf(fileName);
    const known = files.get(fileName);
    if (known && known.stamp === stamp && !shouldCreate) return known.source;
    const source = read(fileName, language, onError, shouldCreate);
    if (source) files.set(fileName, { stamp, source }); else files.delete(fileName);
    return source;
  };
  const program = ts.createProgram({ rootNames, options, host, oldProgram: cache.program });
  cache.program = program;
  // Files that left the program (deleted, or no longer imported) are dropped from the cache.
  if (files.size > program.getSourceFiles().length * 1.5) {
    const used = new Set(program.getSourceFiles().map(source => source.fileName));
    for (const name of files.keys()) if (!used.has(name)) files.delete(name);
  }
  return program;
}

export function analyzeProject(root: string, files: string[], truncated = false): ComponentGraph {
  root = abs(root);
  const selected = new Set(files.map(abs));
  const options = compilerOptionsFor(root);
  const program = cachedProgram(root, [...selected], options);
  const checker = program.getTypeChecker();
  const sources = program.getSourceFiles().filter(s => !s.isDeclarationFile && selected.has(abs(s.fileName)) && isInside(root, s.fileName));
  const definitions = new Map<ts.Node, Component>();
  const components = new Map<string, Component>();
  const visitDefinitions = (source: ts.SourceFile, node: ts.Node) => {
    const name = componentName(node);
    if (name && componentPattern.test(name)) {
      const file = slash(path.relative(root, source.fileName));
      const id = file + '#' + name;
      const pos = source.getLineAndCharacterOfPosition(node.getStart(source));
      if (!components.has(id)) {
        const component = { id, name, file, line: pos.line + 1, column: pos.character + 1 };
        components.set(id, component);
        definitions.set(node, component);
      }
    }
    ts.forEachChild(node, child => visitDefinitions(source, child));
  };
  for (const source of sources) visitDefinitions(source, source);

  function resolve(tag: ts.JsxTagNameExpression): Component | undefined {
    let symbol = checker.getSymbolAtLocation(tag);
    if (!symbol && ts.isPropertyAccessExpression(tag)) symbol = checker.getSymbolAtLocation(tag.name);
    if (!symbol) return undefined;
    if (symbol.flags & ts.SymbolFlags.Alias) {
      try { symbol = checker.getAliasedSymbol(symbol); } catch { return undefined; }
    }
    for (const declaration of symbol.declarations ?? []) {
      let n: ts.Node | undefined = declaration;
      // Some symbols point at the declaration name or an export assignment.
      for (let i = 0; n && i < 4; i++, n = n.parent) {
        const component = definitions.get(n);
        if (component) return component;
        if (ts.isSourceFile(n)) break;
      }
    }
    return undefined;
  }

  const symbolOf = (node: ts.Node) => {
    let symbol = checker.getSymbolAtLocation(node);
    if (symbol && symbol.flags & ts.SymbolFlags.Alias) { try { symbol = checker.getAliasedSymbol(symbol); } catch {} }
    return symbol;
  };

  /**
   * JSX outside every component, in a module-level variable or helper function: route tables such as
   * `const pages = { '/': <Home /> }`, `const routes = [{ path, element: <Home /> }]` or
   * `const router = createBrowserRouter(routes)`. A component that refers to one renders its elements,
   * also through other module-level variables and across files.
   */
  interface Detached { elements: { node: ts.JsxOpeningElement | ts.JsxSelfClosingElement; source: ts.SourceFile }[]; refs: Set<ts.Symbol> }
  const detached = new Map<ts.Symbol, Detached>();
  const detachedNames = new Set<string>();
  for (const source of sources) {
    for (const statement of source.statements) {
      const declarations: (ts.VariableDeclaration | ts.FunctionDeclaration)[] = ts.isVariableStatement(statement)
        ? statement.declarationList.declarations.filter(d => ts.isIdentifier(d.name) && d.initializer)
        : ts.isFunctionDeclaration(statement) && statement.name && statement.body ? [statement] : [];
      for (const declaration of declarations) {
        const body = ts.isFunctionDeclaration(declaration) ? declaration.body : declaration.initializer;
        if (definitions.has(declaration) || !declaration.name || !body) continue;
        const symbol = symbolOf(declaration.name);
        if (!symbol) continue;
        const entry: Detached = { elements: [], refs: new Set() };
        const walk = (node: ts.Node) => {
          if (definitions.has(node)) return; // a component's own JSX belongs to that component
          if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) entry.elements.push({ node, source });
          else if (ts.isIdentifier(node) && node.text !== (declaration.name as ts.Identifier).text) {
            const referenced = symbolOf(node);
            if (referenced) entry.refs.add(referenced);
          }
          ts.forEachChild(node, walk);
        };
        walk(body);
        detached.set(symbol, entry);
        detachedNames.add((declaration.name as ts.Identifier).text);
      }
    }
  }
  function detachedElements(symbol: ts.Symbol, seen = new Set<ts.Symbol>()): Detached['elements'] {
    const entry = detached.get(symbol);
    if (!entry || seen.has(symbol)) return [];
    seen.add(symbol);
    return [...entry.elements, ...[...entry.refs].flatMap(ref => detachedElements(ref, seen))];
  }
  /** The route of an element in a table keyed by path: `{ '/kontakt': <ContactPage /> }`. */
  function keyedRoute(node: ts.JsxOpeningElement | ts.JsxSelfClosingElement): string | undefined {
    let parent = (ts.isJsxSelfClosingElement(node) ? node : node.parent).parent;
    while (parent && (ts.isParenthesizedExpression(parent) || ts.isAsExpression(parent) || ts.isSatisfiesExpression(parent))) parent = parent.parent;
    if (!parent || !ts.isPropertyAssignment(parent)) return undefined;
    const key = ts.isStringLiteral(parent.name) || ts.isNoSubstitutionTemplateLiteral(parent.name) ? parent.name.text : undefined;
    return key !== undefined && /^[/*]/.test(key) ? key : undefined;
  }

  const connections: Connection[] = [];
  const stats = (component: Component) => component.renders ??= { children: false, outlet: false, host: 0, jsx: 0 };
  /** Each module-level table counts once per component that refers to it. */
  const usedTables = new Set<string>();
  function visitUsages(source: ts.SourceFile, node: ts.Node, owner?: Component, ownerNode?: ts.Node) {
    if (definitions.has(node)) { owner = definitions.get(node); ownerNode = node; }
    if (owner && ts.isIdentifier(node) && detachedNames.has(node.text)) {
      const symbol = symbolOf(node);
      if (symbol && detached.has(symbol) && !usedTables.has(owner.id + '>' + node.text)) {
        usedTables.add(owner.id + '>' + node.text);
        const pos = source.getLineAndCharacterOfPosition(node.getStart(source));
        for (const element of detachedElements(symbol)) {
          const renders = stats(owner);
          renders.jsx++;
          if (/^[a-z]/.test(element.node.tagName.getText(element.source))) renders.host++;
          const target = resolve(element.node.tagName);
          if (!target || target.id === owner.id) continue;
          const route = routeOf(element.node, element.source) ?? keyedRoute(element.node);
          connections.push({ id: owner.id + ':' + node.getStart(source) + ':' + element.source.fileName + ':' + element.node.getStart(element.source),
            from: owner.id, to: target.id, line: pos.line + 1, order: node.getStart(source), ...(route !== undefined ? { route } : {}) });
        }
      }
    }
    if (owner && (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node))) {
      const renders = stats(owner);
      renders.jsx++;
      const tag = node.tagName.getText(source);
      if (/^[a-z]/.test(tag)) renders.host++;
      if (tag === 'Outlet' || tag.endsWith('.Outlet')) renders.outlet = true;
      const target = resolve(node.tagName);
      if (target) {
        const pos = source.getLineAndCharacterOfPosition(node.getStart(source));
        const route = routeOf(node, source);
        const outer = isOutermost(node, ownerNode);
        connections.push({ id: owner.id + ':' + node.getStart(source), from: owner.id, to: target.id, line: pos.line + 1, order: node.getStart(source), ...(route !== undefined ? { route } : {}), ...(outer ? { outer } : {}) });
      }
    }
    // `{children}` or `{props.children}` rendered in JSX: the component wraps what it is given.
    if (owner && ts.isJsxExpression(node) && node.expression &&
      ((ts.isIdentifier(node.expression) && node.expression.text === 'children') ||
       (ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'children'))) stats(owner).children = true;
    ts.forEachChild(node, child => visitUsages(source, child, owner, ownerNode));
  }
  /** The element wraps everything the component returns: no other element (fragments aside) contains it. */
  function isOutermost(node: ts.Node, ownerNode: ts.Node | undefined) {
    for (let p = (ts.isJsxOpeningElement(node) ? node.parent : node).parent; p && p !== ownerNode; p = p.parent)
      if (ts.isJsxElement(p) || ts.isJsxSelfClosingElement(p)) return false;
    return true;
  }
  /** Routing information: `<Route element={<X/>} path="…">` or `{ path: '…', element: <X/> }`. */
  function routeOf(node: ts.Node, source: ts.SourceFile): string | undefined {
    const container = ts.isJsxSelfClosingElement(node) ? node : node.parent;
    let parent = container.parent;
    if (parent && ts.isParenthesizedExpression(parent)) parent = parent.parent;
    if (parent && ts.isJsxExpression(parent) && parent.parent && ts.isJsxAttribute(parent.parent)) {
      const attribute = parent.parent;
      const element = attribute.parent.parent;
      if (!/^(element|component|Component)$/.test(attribute.name.getText(source)) || !/(^|\.)\w*Route$/.test(element.tagName.getText(source))) return;
      const path = element.attributes.properties.find(p => ts.isJsxAttribute(p) && p.name.getText(source) === 'path') as ts.JsxAttribute | undefined;
      const index = element.attributes.properties.some(p => ts.isJsxAttribute(p) && p.name.getText(source) === 'index');
      return path?.initializer && ts.isStringLiteral(path.initializer) ? path.initializer.text : index ? '' : '*';
    }
    if (parent && ts.isPropertyAssignment(parent) && /^(element|Component|component)$/.test(parent.name.getText(source)) && ts.isObjectLiteralExpression(parent.parent)) {
      const path = parent.parent.properties.find(p => ts.isPropertyAssignment(p) && p.name.getText(source) === 'path') as ts.PropertyAssignment | undefined;
      const index = parent.parent.properties.some(p => p.name?.getText(source) === 'index');
      if (path && ts.isStringLiteralLike(path.initializer)) return path.initializer.text;
      if (index) return '';
    }
  }
  for (const source of sources) visitUsages(source, source);
  const inbound = new Set(connections.filter(c => c.from !== c.to).map(c => c.to));
  const roots = [...components.values()].filter(c => !inbound.has(c.id)).sort((a, b) => {
    const rank = (c: Component) => c.name === 'App' ? 0 : /Page$/.test(c.name) ? 1 : 2;
    return rank(a) - rank(b) || a.file.localeCompare(b.file) || a.line - b.line;
  }).map(c => c.id);
  return {
    components: [...components.values()].sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line),
    connections, roots, scanned: sources.length, truncated
  };
}
