import ts from 'typescript';
import path from 'node:path';
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';

export const previewPrefix = '/__component_explorer_preview__/';
export const entryPrefix = '/__component_explorer_entry__.js';
const componentName = /^[A-Z][A-Za-z0-9_$]*$/;
const inside = (root, file) => { const relative = path.relative(root, file); return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative); };

export function previewFile(root, relative) {
  if (typeof relative !== 'string' || !/\.[jt]sx$/.test(relative)) throw new Error('Select a JSX or TSX component file.');
  const file = realpathSync(path.resolve(root, relative));
  if (!inside(realpathSync(root), file) || file.split(path.sep).includes('node_modules')) throw new Error('Preview files must be inside this project.');
  return file;
}

export function declarations(ast) {
  const result = [];
  for (const statement of ast.statements) {
    if ((ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) && statement.name && componentName.test(statement.name.text)) result.push(statement);
    if (ts.isVariableStatement(statement)) for (const node of statement.declarationList.declarations) {
      if (ts.isIdentifier(node.name) && componentName.test(node.name.text) && node.initializer &&
        (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer) || ts.isCallExpression(node.initializer))) result.push(node);
    }
  }
  return result;
}

/** A private development export lets even non-exported top-level components render alone. */
export function exposeComponent(source, file, name) {
  if (!componentName.test(name)) throw new Error('Invalid component name.');
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.JSX);
  if (!declarations(ast).some(node => node.name.text === name)) throw new Error(`${name} is not a top-level component. Move nested component definitions to module scope to preview them.`);
  return source + `\nexport { ${name} as __ce_preview_component };\n`;
}

export const SAMPLE_DAY = '2025-03-14';
export const SAMPLE_TIME = '2025-03-14T10:30:00.000Z';
const words = name => name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[\s_-]+/).filter(Boolean);
const notDates = new Set(['update', 'validate', 'candidate', 'mandate', 'accommodate']);
/**
 * Names that hold dates get a real date, so code such as `format(new Date(dueDate))` or `.toISOString()`
 * does not throw "Invalid time value". Covers camelCase (dueDate, createdAt, startTime) and compound words
 * (invoicedate, fakturadato).
 */
function sampleDate(name) {
  const parts = words(name);
  const last = parts[parts.length - 1] ?? '';
  if (parts.length > 1 && last === 'at' || last === 'timestamp' || last === 'datetime' || (parts.length > 1 && last === 'time')) return SAMPLE_TIME;
  if (parts.some(part => (part.endsWith('date') && !notDates.has(part)) || part.endsWith('dates') || part.endsWith('dato') || ['deadline', 'birthday'].includes(part)) || (parts.length > 1 && last === 'on')) return SAMPLE_DAY;
  if (last === 'month' || last === 'måned') return SAMPLE_DAY.slice(0, 7);
  return undefined;
}

/** Values that Intl and Date APIs validate: anything else throws a RangeError ("Invalid time zone specified"). */
function sampleIntl(name) {
  const joined = words(name).join('');
  if (/(timezone|tz)$/.test(joined) || joined === 'zone') return 'Europe/Oslo';
  if (/(locale|lang)$/.test(joined)) return 'nb-NO';
  if (/currency(code)?$/.test(joined)) return 'NOK';
  if (/(country|region)code$/.test(joined)) return 'NO';
  return undefined;
}

function sampleString(name) {
  const intl = sampleIntl(name);
  if (intl) return intl;
  const date = sampleDate(name);
  if (date) return date;
  if (/^(href|url|link)$/i.test(name)) return '#';
  if (/^(image|img|src|avatar|imageUrl)$/i.test(name)) return 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="600" height="360"><rect width="600" height="360" fill="#dbeafe"/><text x="300" y="185" text-anchor="middle" font-family="sans-serif" font-size="28" fill="#334155">Preview image</text></svg>');
  if (/color/i.test(name)) return '#3b82f6';
  if (/description|text|summary|body/i.test(name)) return 'Example content to help you preview and edit this component.';
  if (/title|name|label/i.test(name)) return 'Example ' + name.replace(/([A-Z])/g, ' $1').toLowerCase();
  if (/language/i.test(name)) return 'TypeScript';
  if (/id$/i.test(name)) return 'preview-1';
  return 'Example ' + name;
}

/** Marker for a prop that holds a component: the value is a reference id or a placeholder kind. */
export const COMPONENT = '__ce_component';

/**
 * Whether a type is a React component: 'exotic' for forwardRef/memo/lazy objects and classes (rendered as
 * elements, may take refs), 'callable' for functions that return elements (components and render props).
 */
export function componentKind(checker, type) {
  if (type.isUnion()) {
    for (const member of type.types) {
      if (member.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Null)) continue;
      const kind = componentKind(checker, member);
      if (kind) return kind;
    }
    return undefined;
  }
  if (!(type.flags & ts.TypeFlags.Object)) return undefined;
  if (checker.getPropertyOfType(type, '$$typeof')) return 'exotic';
  const instance = checker.getSignaturesOfType(type, ts.SignatureKind.Construct).map(s => s.getReturnType());
  if (instance.some(t => checker.getPropertyOfType(t, 'render') && checker.getPropertyOfType(t, 'props'))) return 'exotic';
  const calls = checker.getSignaturesOfType(type, ts.SignatureKind.Call);
  if (calls.length && calls.every(s => /\b(Element|ReactNode|ReactElement|ReactPortal)\b/.test(checker.typeToString(s.getReturnType())))) return 'callable';
  return undefined;
}

/** A module the preview imports a component from: a package (bare) or a project file. */
function moduleRef(specifier, fromFile, exportName, context) {
  const resolved = ts.resolveModuleName(specifier, fromFile, context.options, ts.sys).resolvedModule?.resolvedFileName;
  const local = resolved && !resolved.endsWith('.d.ts') && !resolved.split(path.sep).includes('node_modules') && inside(context.root, resolved);
  if (local) return { file: resolved, exportName };
  // Packages, and aliases only Vite knows: Vite resolves the specifier itself.
  if (!specifier.startsWith('.') && !specifier.startsWith('/')) return { bare: specifier, exportName };
  return undefined;
}

/**
 * The component an identifier (`User`, `Icons.User`) refers to in `source`, by its import or its
 * top-level definition. Works on syntax alone, so it also serves files outside the type-checked program.
 */
export function componentReference(node, source, context) {
  let head, member;
  if (ts.isIdentifier(node)) head = node.text;
  else if ((ts.isQualifiedName(node) && ts.isIdentifier(node.left)) || (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression))) {
    head = ts.isQualifiedName(node) ? node.left.text : node.expression.text;
    member = ts.isQualifiedName(node) ? node.right.text : node.name.text;
  } else return undefined;
  if (!/^[A-Z]/.test(member ?? head)) return undefined;
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier) || !statement.importClause) continue;
    const clause = statement.importClause;
    const bindings = clause.namedBindings;
    let exportName;
    if (!member && clause.name?.text === head) exportName = 'default';
    if (member && bindings && ts.isNamespaceImport(bindings) && bindings.name.text === head) exportName = member;
    if (!member && bindings && ts.isNamedImports(bindings)) {
      const element = bindings.elements.find(e => e.name.text === head);
      if (element) exportName = (element.propertyName ?? element.name).text;
    }
    if (exportName) return moduleRef(statement.moduleSpecifier.text, source.fileName, exportName, context);
  }
  // Defined in the same file: the preview can import it even when it is not exported.
  if (!member && declarations(source).some(d => d.name.text === head)) return { file: source.fileName, expose: head };
  return undefined;
}

/** Records a reference for the preview to import and returns its marker. */
function referenceMarker(reference, context) {
  // Real paths, as previewFile uses for the selected component, so ids and imports agree.
  if (reference.file) { try { reference = { ...reference, file: realpathSync(reference.file) }; } catch { return { [COMPONENT]: 'placeholder' }; } }
  const where = reference.bare ?? path.relative(realpathSync(context.root), reference.file).split(path.sep).join('/');
  const id = where + '#' + (reference.expose ?? reference.exportName);
  if (!context.components.has(id)) context.components.set(id, { id, ...reference });
  return { [COMPONENT]: id };
}

/** `typeof User` in a prop's type, directly or through one type alias, names the real component. */
function typeReference(checker, declaration, context) {
  let node = declaration && (ts.isPropertySignature(declaration) || ts.isPropertyDeclaration(declaration)) ? declaration.type : undefined;
  if (node && ts.isTypeReferenceNode(node)) {
    let symbol = checker.getSymbolAtLocation(node.typeName);
    if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
    node = symbol?.declarations?.find(ts.isTypeAliasDeclaration)?.type;
  }
  if (!node || !ts.isTypeQueryNode(node)) return undefined;
  const reference = componentReference(node.exprName, node.getSourceFile(), context);
  return reference && referenceMarker(reference, context);
}

export function sampleType(checker, type, name, depth = 0, seen = new Set(), context, declaration) {
  if (name === 'children') return 'Preview content';
  if (depth > 6 || seen.has(type)) return null;
  // Props that take a component: the real one from the type, otherwise a stand-in the preview renders.
  if (!/^on[A-Z]/.test(name)) {
    const kind = componentKind(checker, type);
    if (kind) return (context && typeReference(checker, declaration, context)) ?? { [COMPONENT]: kind === 'callable' ? 'placeholder:function' : 'placeholder' };
  }
  if (checker.getSignaturesOfType(type, ts.SignatureKind.Call).length) return { __ce_callback: true };
  // A Date prop becomes a real Date in the preview (see materialize in isolated-client.js).
  if (type.symbol?.name === 'Date' && checker.getPropertyOfType(type, 'getTime')) return { __ce_date: SAMPLE_TIME };
  if (type.flags & ts.TypeFlags.StringLiteral) return type.value;
  if (type.flags & ts.TypeFlags.NumberLiteral) return type.value;
  if (type.flags & ts.TypeFlags.BooleanLike) return true;
  if (type.isUnion()) {
    const usable = type.types.filter(t => !(t.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Null | ts.TypeFlags.Never)));
    if (usable.length && usable.every(t => t.flags & ts.TypeFlags.BooleanLike)) return true;
    return usable.length ? sampleType(checker, usable[0], name, depth, seen, context, declaration) : null;
  }
  if (type.flags & ts.TypeFlags.StringLike) return sampleString(name);
  if (type.flags & ts.TypeFlags.NumberLike) return /year/i.test(name) ? 2025 : sampleDate(name)?.length > 10 || /^(timestamp|ms)$/i.test(name) ? Date.parse(SAMPLE_TIME) : 3;
  if (type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) return /^on[A-Z]/.test(name) ? { __ce_callback: true } : sampleString(name);
  const next = new Set(seen).add(type);
  if (checker.isArrayType(type) || checker.isTupleType(type)) {
    const elements = checker.getTypeArguments(type);
    if (checker.isTupleType(type)) return elements.map(t => sampleType(checker, t, name, depth + 1, next, context));
    const value = elements[0] ? sampleType(checker, elements[0], name, depth + 1, next, context) : 'Example';
    return [value];
  }
  const result = {};
  for (const property of checker.getPropertiesOfType(type).slice(0, 60)) {
    if (property.flags & ts.SymbolFlags.Optional || ['ref', 'key', '__proto__', 'constructor', 'prototype'].includes(property.name)) continue;
    const declaration = property.valueDeclaration ?? property.declarations?.[0];
    if (declaration) result[property.name] = sampleType(checker, checker.getTypeOfSymbolAtLocation(property, declaration), property.name, depth + 1, next, context, declaration);
  }
  return result;
}

// Props that usually pick a look; the first one found becomes the main axis of the Variants view.
const VARIANT_PROPS = ['variant', 'appearance', 'kind', 'intent', 'tone', 'color', 'colorScheme', 'severity', 'status', 'type', 'size', 'shape', 'level', 'emphasis', 'theme'];
const MAX_VALUES = 12;

/** The values of a finite union of string or number literals (`'primary' | 'secondary'`), else null. */
function literalValues(type) {
  const parts = type.isUnion() ? type.types : [type];
  const values = [];
  for (const part of parts) {
    if (part.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Null | ts.TypeFlags.Void | ts.TypeFlags.Never)) continue;
    if (!(part.flags & (ts.TypeFlags.StringLiteral | ts.TypeFlags.NumberLiteral))) return null;
    values.push(part.value);
  }
  return values.length >= 2 && values.length <= MAX_VALUES && new Set(values.map(v => typeof v)).size === 1 ? values : null;
}

/**
 * Variant axes: props whose type is a finite set of literals in the project's own code (HTML attributes such
 * as type="button" from @types/react are left out), then the values a well-known variant prop gets in JSX
 * usages, for JavaScript or props typed as plain string. Well-known names come first.
 */
export function variantAxes(checker, propsType, usage = new Map(), defaults = {}) {
  const axes = [];
  if (propsType) for (const property of checker.getPropertiesOfType(propsType)) {
    const declaration = property.valueDeclaration ?? property.declarations?.[0];
    if (!declaration || /[\\/]node_modules[\\/]/.test(declaration.getSourceFile().fileName)) continue;
    const values = literalValues(checker.getTypeOfSymbolAtLocation(property, declaration));
    if (values) axes.push({ prop: property.name, values, from: 'type' });
  }
  for (const [prop, values] of usage) {
    // type="submit" or type="email" in usages is the HTML attribute passed through, not a variant.
    if (!VARIANT_PROPS.includes(prop) || prop === 'type' || values.size < 2 || axes.some(axis => axis.prop === prop)) continue;
    axes.push({ prop, values: [...values].slice(0, MAX_VALUES), from: 'usage' });
  }
  const rank = axis => { const index = VARIANT_PROPS.indexOf(axis.prop); return index < 0 ? VARIANT_PROPS.length : index; };
  return axes.sort((a, b) => rank(a) - rank(b)).slice(0, 4)
    .map(axis => defaults[axis.prop] !== undefined ? { ...axis, default: defaults[axis.prop] } : axis);
}

/** Distinct literal values of well-known variant props across every JSX usage of the component. */
export function usageVariants(root, name) {
  const pattern = new RegExp('<' + name + '[\\s/>]');
  const values = new Map();
  for (const file of sourceFiles(root)) {
    let source;
    source = readSource(file);
    if (source === undefined || !pattern.test(source)) continue;
    const ast = parsed(file, source);
    const visit = node => {
      const opening = ts.isJsxElement(node) ? node.openingElement : ts.isJsxSelfClosingElement(node) ? node : undefined;
      if (opening && ts.isIdentifier(opening.tagName) && opening.tagName.text === name) {
        for (const attribute of opening.attributes.properties) {
          if (!ts.isJsxAttribute(attribute) || !ts.isIdentifier(attribute.name) || !VARIANT_PROPS.includes(attribute.name.text)) continue;
          const initializer = attribute.initializer;
          const value = initializer && (ts.isStringLiteral(initializer) ? initializer.text : ts.isJsxExpression(initializer) ? literal(initializer.expression) : undefined);
          if (typeof value === 'string' || typeof value === 'number') (values.get(attribute.name.text) ?? values.set(attribute.name.text, new Set()).get(attribute.name.text)).add(value);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(ast);
  }
  return values;
}

function compilerOptions(root) {
  const configFile = ['tsconfig.app.json', 'tsconfig.json', 'jsconfig.json'].map(name => path.join(root, name)).find(existsSync);
  let options = {};
  if (configFile) {
    const config = ts.readConfigFile(configFile, ts.sys.readFile);
    if (!config.error) options = ts.parseJsonConfigFileContent(config.config, ts.sys, root).options;
  }
  return { jsx: ts.JsxEmit.ReactJSX, moduleResolution: ts.ModuleResolutionKind.Bundler, target: ts.ScriptTarget.ESNext, ...options, allowJs: true, noEmit: true, skipLibCheck: true };
}

export function fixtureFor(root, relative, name) {
  const file = previewFile(root, relative);
  const options = compilerOptions(root);
  const program = cachedProgram(root, file, options);
  const checker = program.getTypeChecker();
  const ast = program.getSourceFile(file);
  const declaration = ast && declarations(ast).find(node => node.name.text === name);
  if (!declaration) throw new Error(`No top-level component named ${name} was found in this file.`);
  const type = checker.getTypeAtLocation(declaration.name);
  const signature = checker.getSignaturesOfType(type, ts.SignatureKind.Call)[0];
  const parameter = signature?.getParameters()[0];
  let propsType = parameter && checker.getTypeOfSymbolAtLocation(parameter, parameter.valueDeclaration ?? declaration);
  if (!propsType && ts.isClassDeclaration(declaration)) {
    const instance = checker.getSignaturesOfType(type, ts.SignatureKind.Construct)[0]?.getReturnType();
    const props = instance?.getProperty('props');
    if (props) propsType = checker.getTypeOfSymbolAtLocation(props, declaration);
  }
  const context = { root, options, components: new Map() };
  const props = propsType ? sampleType(checker, propsType, 'props', 0, new Set(), context) : {};
  // Avoid replacing explicit defaults in destructured parameters with samples.
  const fn = ts.isVariableDeclaration(declaration) ? declaration.initializer : declaration;
  const first = fn && 'parameters' in fn ? fn.parameters[0] : undefined;
  const defaults = {};
  if (first && ts.isObjectBindingPattern(first.name)) for (const binding of first.name.elements) {
    if (!binding.initializer || !ts.isIdentifier(binding.propertyName ?? binding.name)) continue;
    const prop = (binding.propertyName ?? binding.name).text;
    delete props[prop];
    const value = literal(binding.initializer);
    if (value !== undefined) defaults[prop] = value;
  }
  const variants = variantAxes(checker, propsType, usageVariants(root, name), defaults);
  const merged = { ...props, ...usageProps(root, name, context) };
  // Only components a prop still refers to are imported.
  const used = new Set(Object.values(merged).flatMap(function ids(value) {
    if (!value || typeof value !== 'object') return [];
    if (typeof value[COMPONENT] === 'string') return [value[COMPONENT]];
    return Object.values(value).flatMap(ids);
  }));
  return { props: merged, file, variants, components: [...context.components.values()].filter(c => used.has(c.id)) };
}

const skipDirectories = new Set(['node_modules', '.git', 'dist', 'build', 'coverage', '.next', 'out']);
// ---------- Caches: a preview recomputed after a save reads and parses only what changed ----------

/** Source text by file, while its modification time stays the same. */
const texts = new Map();
function readSource(file) {
  let stamp;
  try { stamp = statSync(file).mtimeMs; } catch { texts.delete(file); return undefined; }
  const known = texts.get(file);
  if (known?.stamp === stamp) return known.text;
  let text;
  try { text = readFileSync(file, 'utf8'); } catch { return undefined; }
  texts.set(file, { stamp, text });
  return text;
}
/** Syntax trees for usage scans, by file and text. */
const trees = new Map();
function parsed(file, source) {
  const known = trees.get(file);
  if (known?.source === source) return known.ast;
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.JSX);
  trees.set(file, { source, ast });
  return ast;
}
/** The project's JSX files, listed once until a file is added or removed (see forgetSources). */
const listings = new Map();
export function forgetSources(root) { if (root) listings.delete(root); else listings.clear(); }

/** Type checking programs reuse unchanged files (lib.d.ts, @types, the project's own) between previews. */
const programs = new Map();
function cachedProgram(root, file, options) {
  const optionsKey = JSON.stringify(options);
  let cache = programs.get(root);
  if (!cache || cache.optionsKey !== optionsKey) { cache = { optionsKey, files: new Map() }; programs.set(root, cache); }
  const host = ts.createCompilerHost(options, true);
  const read = host.getSourceFile.bind(host);
  host.getSourceFile = (fileName, language, onError, shouldCreate) => {
    const stamp = ts.sys.getModifiedTime?.(fileName)?.getTime() ?? -1;
    const known = cache.files.get(fileName);
    if (known && known.stamp === stamp && !shouldCreate) return known.source;
    const source = read(fileName, language, onError, shouldCreate);
    if (source) cache.files.set(fileName, { stamp, source }); else cache.files.delete(fileName);
    return source;
  };
  const program = ts.createProgram({ rootNames: [file], options, host, oldProgram: cache.program });
  cache.program = program;
  if (cache.files.size > 4000) cache.files.clear(); // previews across a very large project: start over
  return program;
}

function sourceFiles(root, limit = 3000) {
  const listed = listings.get(root);
  if (listed) return listed;
  const result = listSourceFiles(root, limit);
  listings.set(root, result);
  return result;
}
function listSourceFiles(root, limit) {
  const result = [];
  const stack = [root];
  while (stack.length && result.length < limit) {
    const directory = stack.pop();
    let entries = [];
    try { entries = readdirSync(directory, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      if (entry.isDirectory()) { if (!skipDirectories.has(entry.name) && !entry.name.startsWith('.')) stack.push(path.join(directory, entry.name)); }
      else if (/\.[jt]sx$/.test(entry.name)) result.push(path.join(directory, entry.name));
    }
  }
  return result;
}

function literal(expression) {
  if (!expression) return undefined;
  if (ts.isStringLiteral(expression) || ts.isNoSubstitutionTemplateLiteral(expression)) return expression.text;
  if (ts.isNumericLiteral(expression)) return Number(expression.text);
  if (expression.kind === ts.SyntaxKind.TrueKeyword) return true;
  if (expression.kind === ts.SyntaxKind.FalseKeyword) return false;
  if (ts.isPrefixUnaryExpression(expression) && expression.operator === ts.SyntaxKind.MinusToken && ts.isNumericLiteral(expression.operand)) return -Number(expression.operand.text);
  return undefined;
}

/** Literal props and component references from the first real JSX usage make the preview look like the app, without running it. */
export function usageProps(root, name, context = { root, options: compilerOptions(root), components: new Map() }) {
  const pattern = new RegExp('<' + name + '[\\s/>]');
  for (const file of sourceFiles(root)) {
    let source;
    source = readSource(file);
    if (source === undefined || !pattern.test(source)) continue;
    const ast = parsed(file, source);
    let found;
    const visit = node => {
      if (found) return;
      const opening = ts.isJsxElement(node) ? node.openingElement : ts.isJsxSelfClosingElement(node) ? node : undefined;
      if (opening && ts.isIdentifier(opening.tagName) && opening.tagName.text === name) {
        const props = {};
        for (const attribute of opening.attributes.properties) {
          if (!ts.isJsxAttribute(attribute) || !ts.isIdentifier(attribute.name)) continue;
          const key = attribute.name.text;
          if (key === 'key' || key === 'ref') continue;
          const initializer = attribute.initializer;
          let value = !initializer ? true : ts.isStringLiteral(initializer) ? initializer.text : ts.isJsxExpression(initializer) ? literal(initializer.expression) : undefined;
          // icon={User}: the same component the app passes, imported the same way.
          if (value === undefined && initializer && ts.isJsxExpression(initializer) && initializer.expression) {
            const reference = componentReference(initializer.expression, ast, context);
            if (reference) value = referenceMarker(reference, context);
          }
          if (value !== undefined) props[key] = value;
        }
        if (ts.isJsxElement(node)) {
          const text = node.children.map(child => ts.isJsxText(child) ? child.text : ts.isJsxExpression(child) ? literal(child.expression) ?? '\u0000' : '\u0000').join('');
          if (!text.includes('\u0000') && text.trim()) props.children = text.replace(/\s+/g, ' ').trim();
        }
        found = props;
        return;
      }
      ts.forEachChild(node, visit);
    };
    visit(ast);
    if (found && Object.keys(found).length) return found;
  }
  return {};
}

/** Load styles and conventional i18n setup without importing/mounting the app entry. */
export function setupImports(root) {
  const options = compilerOptions(root);
  const entries = ['src/main.tsx', 'src/main.jsx', 'src/index.tsx', 'src/index.jsx', 'src/App.tsx', 'src/App.jsx', 'main.tsx'].map(file => path.join(root, file)).filter(existsSync);
  const imports = new Set();
  const visited = new Set();
  function visit(file, depth) {
    if (depth > 3 || visited.has(file) || !inside(root, file) || file.includes('node_modules')) return;
    visited.add(file);
    const ast = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
    for (const statement of ast.statements) {
      if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
      const specifier = statement.moduleSpecifier.text;
      if (!statement.importClause && /\.(css|scss|sass|less)$/.test(specifier)) {
        const style = path.resolve(path.dirname(file), specifier);
        if (inside(root, style) && existsSync(style)) imports.add(style);
        continue;
      }
      const resolved = ts.resolveModuleName(specifier, file, options, ts.sys).resolvedModule?.resolvedFileName;
      if (!resolved || !inside(root, resolved) || resolved.includes('node_modules')) continue;
      if (!statement.importClause && /(^|[\\/])i18n(?:[\\/]|\.)/.test(resolved)) imports.add(resolved);
      // Only follow the entry's App module, not every component's unrelated CSS.
      if (/^App\.[jt]sx?$/.test(path.basename(resolved))) visit(resolved, depth + 1);
    }
  }
  entries.forEach(file => visit(file, 0));
  return [...imports];
}
