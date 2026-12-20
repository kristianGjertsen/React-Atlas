import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import { build } from 'esbuild';

const require = createRequire(import.meta.url);
const load = async entry => {
  const result = await build({ entryPoints: [entry], bundle: true, platform: 'node', format: 'cjs', write: false, external: ['vscode', 'typescript'] });
  const module = { exports: {} };
  vm.runInNewContext(result.outputFiles[0].text, { module, exports: module.exports, require });
  return module.exports;
};
/** Values from the vm realm, as plain data of this one. */
const plain = value => JSON.parse(JSON.stringify(value));

test('usage summaries count JSX usages per file and the pages a component ends up on', async () => {
  const { usageSummary, lensTitle } = await load('src/usages.ts');
  const component = id => ({ id, name: id.split('#')[1], file: id.split('#')[0], line: 1, column: 1, renders: { children: false, outlet: false, host: 1, jsx: 1 } });
  let n = 0;
  const edge = (from, to, line, route) => ({ id: String(n++), from, to, line, order: line, ...(route !== undefined ? { route } : {}) });
  const ids = ['src/App.tsx#App', 'src/pages/Home.tsx#HomePage', 'src/pages/Users.tsx#UsersPage', 'src/Navbar.tsx#Navbar', 'src/List.tsx#List', 'src/Button.tsx#Button', 'src/Unused.tsx#Unused'];
  const graph = { roots: ['src/App.tsx#App', 'src/Unused.tsx#Unused'], scanned: 0, truncated: false, components: ids.map(component), connections: [
    edge('src/App.tsx#App', 'src/Navbar.tsx#Navbar', 3), edge('src/App.tsx#App', 'src/pages/Home.tsx#HomePage', 5, '/'),
    edge('src/App.tsx#App', 'src/pages/Users.tsx#UsersPage', 6, '/users'),
    edge('src/pages/Home.tsx#HomePage', 'src/Button.tsx#Button', 9), edge('src/pages/Home.tsx#HomePage', 'src/Button.tsx#Button', 4),
    edge('src/pages/Users.tsx#UsersPage', 'src/List.tsx#List', 2), edge('src/List.tsx#List', 'src/Button.tsx#Button', 7),
    edge('src/Navbar.tsx#Navbar', 'src/Button.tsx#Button', 2), edge('src/Button.tsx#Button', 'src/Button.tsx#Button', 1),
  ] };
  const button = usageSummary(graph, 'src/Button.tsx#Button');
  assert.equal(button.count, 4, 'a component rendering itself is not a usage');
  assert.deepEqual(plain(button.files).map(f => [f.file, f.usages.map(u => u.line)]), [['src/pages/Home.tsx', [4, 9]], ['src/List.tsx', [7]], ['src/Navbar.tsx', [2]]]);
  assert.deepEqual(plain(button.pages).sort(), ['HomePage', 'UsersPage'], 'pages through other components; the app root is not a page');
  assert.equal(lensTitle(button), '4 usages · 2 pages');
  assert.equal(lensTitle(usageSummary(graph, 'src/List.tsx#List')), '1 usage · 1 page');
  assert.equal(lensTitle(usageSummary(graph, 'src/Navbar.tsx#Navbar')), '1 usage');
  assert.equal(lensTitle(usageSummary(graph, 'src/pages/Users.tsx#UsersPage')), 'Page /users · 1 usage');
  assert.equal(lensTitle(usageSummary(graph, 'src/App.tsx#App')), 'App root');
  assert.equal(lensTitle(usageSummary(graph, 'src/Unused.tsx#Unused')), 'No usages');
  assert.equal(usageSummary(graph, 'src/Button.tsx#Other'), undefined);
});

test('components in a file are found with their definition offsets, not constants or contexts', async () => {
  const { componentsIn } = await load('src/previewTarget.ts');
  const source = "import { createContext, memo } from 'react';\nexport const Theme = createContext(null);\nexport function Button() { return <button />; }\nconst Card = memo(() => <div />);\nexport default class Panel extends React.Component { render() { return <section />; } }\n";
  const found = componentsIn(source, '/app/src/Button.tsx');
  assert.deepEqual(plain(found).map(c => c.name), ['Button', 'Card', 'Panel']);
  assert.equal(source.slice(found[0].start).startsWith('export function Button'), true);
  assert.equal(componentsIn('export const x = 1;', '/app/src/util.ts').length, 0);
});
