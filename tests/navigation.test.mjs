import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

async function load(file) {
  const result = await build({ entryPoints: [file], bundle: true, platform: 'node', format: 'esm', write: false });
  return import('data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].text).toString('base64'));
}
const { treeRows, initialExpanded, pageCandidates, layoutGraph, expandedToDepth, architectureExpansion, treePath, appTreeRows, treeRoots, NODE_HEIGHT } = await load('webview/lib/tree.ts');
const { classify } = await load('webview/lib/classify.ts');
const component = (name, file = `src/${name}.tsx`) => ({ id: name, name, file, line: 1, column: 1 });
const graph = {
  components: [component('HomePage', 'src/pages/Home.tsx'), component('Cards'), component('Card'), component('Icon')],
  connections: [
    ['HomePage', 'Cards'], ['Cards', 'Card'], ['Cards', 'Card'], ['Card', 'Icon'], ['Icon', 'Card'],
  ].map(([from, to], order) => ({ id: String(order), from, to, order, line: order + 1 })),
  roots: ['HomePage'], scanned: 4, truncated: false,
};
const key = (...ids) => JSON.stringify(ids);

test('page candidates include pages referenced by the app and exclude ordinary components', () => {
  assert.deepEqual(pageCandidates({ ...graph, roots: [] }).map(c => c.id), ['HomePage']);
});

const names = rows => rows.map(r => '  '.repeat(r.depth) + r.component.name);

test('the hierarchy starts with the page and its children open, in JSX order', () => {
  const { rows } = treeRows(graph, 'HomePage', initialExpanded(graph, 'HomePage'));
  assert.deepEqual(names(rows), ['HomePage', '  Cards', '    Card']);
  assert.equal(rows[2].count, 2, 'repeated references are grouped');
  assert.equal(rows[2].childCount, 1);
  assert.equal(rows[2].expanded, false);
  assert.equal(rows[2].parent, rows[1].key);
});

test('collapsing hides a branch; expanding reveals only immediate children', () => {
  const expanded = new Set([key('HomePage')]);
  assert.deepEqual(names(treeRows(graph, 'HomePage', expanded).rows), ['HomePage', '  Cards']);
  expanded.add(key('HomePage', 'Cards'));
  assert.deepEqual(names(treeRows(graph, 'HomePage', expanded).rows), ['HomePage', '  Cards', '    Card']);
  assert.deepEqual(names(treeRows(graph, 'HomePage', new Set()).rows), ['HomePage']);
});

test('expand all stops at recursive references and keeps row keys unique', () => {
  const { rows } = treeRows(graph, 'HomePage', 'all');
  assert.deepEqual(names(rows), ['HomePage', '  Cards', '    Card', '      Icon', '        Card']);
  assert.equal(rows.at(-1).recursive, true);
  assert.equal(rows.at(-1).childCount, 0);
  assert.equal(new Set(rows.map(r => r.key)).size, rows.length);
});

test('large trees are capped', () => {
  const children = Array.from({ length: 2000 }, (_, i) => component(`Child${i}`));
  const large = { ...graph, components: [component('App'), ...children], connections: children.map((c, order) => ({ id: c.id, from: 'App', to: c.id, order, line: 1 })) };
  const tree = treeRows(large, 'App', 'all');
  assert.equal(tree.rows.length, 1500);
  assert.equal(tree.capped, true);
});

const overlaps = nodes => nodes.some((a, i) => nodes.some((b, j) => i < j && a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + NODE_HEIGHT && b.y < a.y + NODE_HEIGHT));

test('graph layout: left-to-right columns, parents centered, no overlaps when expanding', () => {
  const wide = { ...graph, components: [...graph.components, component('A'), component('B'), component('C')],
    connections: [...graph.connections, ...['A', 'B', 'C'].map((to, i) => ({ id: 'x' + i, from: 'HomePage', to, order: 50 + i, line: 1 }))] };
  for (const depth of [1, 2, 3, 99]) {
    const { nodes, edges } = layoutGraph(wide, ['HomePage'], expandedToDepth(wide, [['HomePage']], depth));
    assert.equal(overlaps(nodes), false, 'depth ' + depth);
    const byKey = new Map(nodes.map(n => [n.key, n]));
    assert.ok(edges.every(e => byKey.get(e.source).x < byKey.get(e.target).x), 'edges go left to right');
    for (const parent of nodes.filter(n => n.expanded && n.childCount)) {
      const kids = nodes.filter(n => n.parent === parent.key).map(n => n.y);
      assert.equal(parent.y, (Math.min(...kids) + Math.max(...kids)) / 2);
    }
  }
  const collapsed = layoutGraph(wide, ['HomePage'], new Set([key('HomePage')]));
  assert.deepEqual(collapsed.nodes.map(n => n.component.name), ['HomePage', 'Cards', 'A', 'B', 'C']);
  assert.equal(collapsed.nodes[1].expanded, false);
  assert.equal(collapsed.nodes[1].childCount, 1);
});

test('graph focus mode roots the graph at the focused occurrence and keeps full-path keys', () => {
  const wide = { ...graph, components: [...graph.components, component('Other')], connections: [...graph.connections, { id: 'o', from: 'HomePage', to: 'Other', order: 60, line: 1 }] };
  const focus = key('HomePage', 'Cards', 'Card');
  const { nodes } = layoutGraph(wide, ['HomePage'], new Set([focus]), { focus });
  assert.deepEqual(nodes.map(n => n.component.name), ['Card', 'Icon'], 'only the focused component and its direct children');
  assert.equal(nodes[0].key, focus);
  assert.equal(nodes[0].depth, 0);
  assert.equal(nodes[0].x, 0);
  // Collapsed by default below the root: deeper levels need manual expansion.
  assert.equal(layoutGraph(wide, ['HomePage'], new Set(), { focus }).nodes.length, 1);
});

test('the architecture view opens the way to pages and leaves ordinary subtrees collapsed', () => {
  const ids = ['App', 'Providers', 'Shell', 'Home', 'Settings', 'Hero', 'Button', 'Footer', 'Link'];
  const edge = (from, to) => ({ id: from + to, from, to, order: 1, line: 1 });
  const app = { components: ids.map(name => component(name)), roots: ['App'], scanned: 9, truncated: false, connections: [
    edge('App', 'Providers'), edge('Providers', 'Shell'), edge('Shell', 'Home'), edge('Shell', 'Settings'), edge('Shell', 'Footer'),
    edge('Home', 'Hero'), edge('Hero', 'Button'), edge('Footer', 'Link'), edge('Settings', 'Shell'),
  ] };
  const kinds = { App: 'root', Providers: 'wrapper', Home: 'page', Settings: 'page' };
  const open = architectureExpansion(app, ['App'], id => kinds[id] ?? 'component');
  assert.deepEqual([...open].map(k => JSON.parse(k).join('/')), ['App', 'App/Providers', 'App/Providers/Shell']);
  const { nodes } = layoutGraph(app, ['App'], open);
  assert.deepEqual(nodes.map(n => n.component.name), ['App', 'Providers', 'Shell', 'Home', 'Settings', 'Footer']);
  assert.equal(nodes.find(n => n.component.name === 'Home').childCount, 1, 'every collapsed branch can still be expanded');
  // Unreferenced trees start collapsed below the app.
  const withLoose = { ...app, components: [...app.components, component('Loose'), component('Inner')], connections: [...app.connections, edge('Loose', 'Inner')] };
  assert.equal(architectureExpansion(withLoose, ['App', 'Loose'], id => kinds[id] ?? 'component').has(JSON.stringify(['Loose'])), false);
  // Without pages, the root still opens one level.
  assert.deepEqual([...architectureExpansion(app, ['App'], () => 'component')].map(k => JSON.parse(k).join('/')), ['App']);
});

test('classification uses routes, relationships and source signals; uncertain stays a component', () => {
  const c = (name, file, renders) => ({ ...component(name, file), renders });
  const edge = (from, to, extra = {}) => ({ id: from + to + (extra.route ?? ''), from, to, order: 1, line: 1, ...extra });
  const app = {
    components: [
      c('App', 'src/App.tsx', { children: false, outlet: false, host: 0, jsx: 6 }),
      c('Home', 'src/screens/Home.tsx', { children: false, outlet: false, host: 4, jsx: 6 }),
      c('Settings', 'src/Settings.tsx', { children: false, outlet: false, host: 4, jsx: 6 }),
      c('SettingsPage', 'src/pages/SettingsPage.tsx', { children: false, outlet: false, host: 3, jsx: 3 }),
      c('PageLooking', 'src/pages/PageLooking.tsx', { children: false, outlet: false, host: 3, jsx: 3 }),
      c('Frame', 'src/Frame.tsx', { children: true, outlet: false, host: 3, jsx: 5 }),
      c('ThemeProvider', 'src/ThemeProvider.tsx', { children: true, outlet: false, host: 0, jsx: 1 }),
      c('ScrollToTop', 'src/ScrollToTop.tsx', undefined),
      c('Button', 'src/Button.tsx', { children: true, outlet: false, host: 1, jsx: 1 }),
    ],
    connections: [
      edge('App', 'ThemeProvider'), edge('App', 'ScrollToTop'), edge('App', 'Home', { route: '/' }), edge('App', 'Settings', { route: '/settings' }),
      edge('Home', 'Frame', { outer: true }), edge('Settings', 'Frame', { outer: true }), edge('Home', 'Button'), { ...edge('Home', 'Button'), id: 'again' }, edge('Settings', 'Button'), edge('Frame', 'SettingsPage'), edge('Home', 'PageLooking'),
    ],
    roots: ['App'], scanned: 9, truncated: false,
  };
  const info = classify(app);
  const kind = id => info.get(id).kind;
  assert.equal(kind('App'), 'root');
  assert.equal(kind('Home'), 'page', 'route element, although the name has no Page suffix');
  assert.equal(info.get('Settings').route, '/settings');
  assert.equal(kind('SettingsPage'), 'page', 'page name inside a pages folder');
  assert.equal(kind('PageLooking'), 'component', 'a pages folder alone is not enough when another component renders it');
  assert.equal(kind('Frame'), 'layout', 'wraps children and is shared by two pages');
  assert.equal(kind('ThemeProvider'), 'wrapper');
  assert.equal(kind('ScrollToTop'), 'utility');
  assert.equal(kind('Button'), 'component', 'renders children in two pages, but inside them, not around them');
  assert.equal(info.get('Button').shared, true, 'used by two different parents');
  assert.deepEqual(info.get('Button').parents, ['Home', 'Settings']);
  assert.deepEqual(info.get('Button').pages, ['Home', 'Settings']);
  assert.equal(info.get('ScrollToTop').shared, false);
});

test('an unrendered file under pages/ is a file-system route only when no routes are declared in code', () => {
  const c = (name, file) => ({ ...component(name, file), renders: { children: false, outlet: false, host: 2, jsx: 2 } });
  const components = [c('App', 'src/App.tsx'), c('HomePage', 'src/pages/HomePage/HomePage.tsx'), c('Banner', 'src/pages/HomePage/Banner/Banner.tsx')];
  const routed = { components, connections: [{ id: 'r', from: 'App', to: 'HomePage', order: 1, line: 1, route: '/' }], roots: ['App', 'Banner'], scanned: 3, truncated: false };
  assert.equal(classify(routed).get('Banner').kind, 'component', 'React Router project: a folder name is not a route');
  const next = { components, connections: [], roots: ['App', 'HomePage', 'Banner'], scanned: 3, truncated: false };
  assert.equal(classify(next).get('Banner').kind, 'page', 'Next.js pages router');
});

test('sidebar tree: whole app from its roots, plus components only reachable through a cycle', () => {
  const withOrphans = { ...graph, components: [...graph.components, component('Loose'), component('A'), component('B')],
    connections: [...graph.connections, { id: 'a', from: 'A', to: 'B', order: 90, line: 1 }, { id: 'b', from: 'B', to: 'A', order: 91, line: 1 }],
    roots: ['HomePage', 'Loose'] };
  assert.deepEqual(treeRoots(withOrphans), ['HomePage', 'Loose', 'A', 'B']);
  const rows = appTreeRows(withOrphans, initialExpanded(withOrphans, 'HomePage')).rows;
  assert.deepEqual(names(rows), ['HomePage', '  Cards', '    Card', 'Loose', 'A', 'B']);
});

test('sidebar search keeps the path to every match, open, and nothing else', () => {
  const { rows } = appTreeRows(graph, new Set(), 'icon');
  assert.deepEqual(names(rows), ['HomePage', '  Cards', '    Card', '      Icon']);
  assert.ok(rows.slice(0, 3).every(r => r.expanded));
  assert.equal(rows[3].expanded, false);
  assert.deepEqual(appTreeRows(graph, new Set(), 'nothing').rows, []);
});

const { hostMessage } = await load('webview/lib/hostMessages.ts');
test('host graph messages from VS Code internal frames are accepted; previews and runtime messages are ignored', () => {
  const internalFrame = {};
  const preview = {};
  const message = { type: 'graph', graph };
  assert.equal(hostMessage({ source: internalFrame, data: message }, [preview]), message);
  assert.equal(hostMessage({ source: null, data: message }, [preview]), message);
  assert.equal(hostMessage({ source: preview, data: message }, [preview]), undefined);
  assert.equal(hostMessage({ source: internalFrame, data: { ...message, channel: 'react-atlas-v1' } }, []), undefined);
  assert.equal(hostMessage({ source: null, data: { type: 'graph', graph: {} } }, []), undefined);
  assert.equal(hostMessage({ source: null, data: { type: 'error', message: 'Scan failed' } }, []).message, 'Scan failed');
});

test('tree edges: siblings share one straight trunk, only the turn into each child is rounded', () => {
  const trunkOf = path => Number(path.match(/H ([\d.]+) V/)[1]);
  const paths = [10, 40, 100].map(y => treePath(100, 40, 200, y));
  assert.equal(new Set(paths.filter(p => p.includes(' V ')).map(trunkOf)).size, 1, 'one trunk x for all siblings');
  assert.equal(trunkOf(paths[0]), 200 - 17);
  assert.equal(paths[1], 'M 100 40 H 200', 'a child level with its parent is a straight line');
  assert.doesNotMatch(paths[2].split(' V ')[0], /Q/, 'no rounding where siblings leave the parent');
  assert.match(paths[2], /Q 183 100 189 100 H 200$/);
});
