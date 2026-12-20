import ts from 'typescript';

/** PascalCase with at least one lowercase letter: excludes constants such as PROJECTS, DEFAULT_CONFIG or BX. */
export const componentPattern = /^[A-Z](?=[A-Za-z0-9_$]*[a-z])[A-Za-z0-9_$]*$/;

/**
 * A call that wraps a component: `memo(() => …)`, `forwardRef(function …)`, `memo(Card)`, `lazy(() => import(…))`,
 * `observer(memo(Card))`. Calls such as `createContext(null)` or `defineConfig({…})` are not components.
 */
function wrapsComponent(call: ts.CallExpression): boolean {
  return call.arguments.some(argument => ts.isArrowFunction(argument) || ts.isFunctionExpression(argument) || ts.isClassExpression(argument)
    || (ts.isIdentifier(argument) && componentPattern.test(argument.text))
    || (ts.isCallExpression(argument) && wrapsComponent(argument)))
    // HOC factories: connect(mapState)(Card), styled(Button)(…)
    || (ts.isCallExpression(call.expression) && wrapsComponent(call.expression));
}

/** The declared name when `node` declares a function, class or wrapped component. */
export function componentName(node: ts.Node): string | undefined {
  if (ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) return node.name?.text;
  if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
    const init = node.initializer;
    if (ts.isArrowFunction(init) || ts.isFunctionExpression(init) || (ts.isCallExpression(init) && wrapsComponent(init))) return node.name.text;
  }
  return undefined;
}
