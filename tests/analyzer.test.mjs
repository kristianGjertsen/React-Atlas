import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readdirSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
const require = createRequire(import.meta.url);
const { analyzeProject } = require('../dist/analyzer.cjs');

test('demo: source-order graph and nested imported components', () => {
  const root = path.resolve('demo');
  const files = readdirSync(path.join(root, 'src'), { recursive: true }).filter(file => /\.tsx$/.test(file)).map(file => path.join(root, 'src', file));
  const graph = analyzeProject(root, files);
  assert.equal(graph.components.length, 7);
  assert.equal(graph.roots[0], 'src/App.tsx#App');
  const appEdges = graph.connections.filter(e => e.from === 'src/App.tsx#App').sort((a,b) => a.order - b.order);
  assert.deepEqual(appEdges.map(e => e.to.split('#')[1]), ['Header','Hero','Projects','Footer']);
  assert(graph.connections.some(e => e.from.endsWith('#Hero') && e.to.endsWith('#Action')));
  assert(graph.connections.some(e => e.from.endsWith('#Projects') && e.to.endsWith('#ProjectCard')));
  assert(graph.components.every(c => c.line > 0 && c.column > 0));
});

test('renamed imports, local components, fragments, repeated uses and recursion', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'ce-'));
  try {
    mkdirSync(path.join(root,'src'));
    writeFileSync(path.join(root,'tsconfig.json'), JSON.stringify({compilerOptions:{jsx:'preserve',module:'esnext',moduleResolution:'bundler',baseUrl:'.',paths:{'@/*':['src/*']}}}));
    const parent = path.join(root,'src','App.tsx');
    const child = path.join(root,'src','Card.tsx');
    writeFileSync(parent, "import { Card as Tile } from '@/Card'; const Local = () => <span />; export function App(){return <><Tile/><Local/><Tile/></>;}");
    writeFileSync(child, "export function Card(){return <article><Card/></article>}");
    const graph = analyzeProject(root,[parent,child]);
    assert.equal(graph.components.length,3);
    assert.deepEqual(graph.connections.filter(e=>e.from.endsWith('#App')).map(e=>e.to.split('#')[1]), ['Card','Local','Card']);
    assert(graph.connections.some(e=>e.from===e.to));
  } finally { rmSync(root,{recursive:true,force:true}); }
});

test('routing and render signals: <Route element>, route objects, children and Outlet', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'ra-route-'));
  try {
    mkdirSync(path.join(root, 'src'));
    const file = path.join(root, 'src', 'App.tsx');
    writeFileSync(file, `
      const Home = () => <main><h1>Home</h1></main>;
      const About = () => <section />;
      function Shell({ children }) { return <div><Outlet />{children}</div>; }
      function Quiet() { useEffect(() => {}, []); return null; }
      const routes = [{ path: '/about', element: <About /> }];
      export function App() { return <Shell><Quiet /><Routes><Route path="/" element={<Home />} /><Route index element={<About />} /></Routes></Shell>; }
    `);
    const graph = analyzeProject(root, [file]);
    const byName = name => graph.components.find(c => c.name === name);
    const routes = graph.connections.filter(c => c.route !== undefined).map(c => c.to.split('#')[1] + ' ' + c.route).sort();
    assert.deepEqual(routes, ['About ', 'Home /']);
    assert.deepEqual(byName('Shell').renders, { children: true, outlet: true, host: 1, jsx: 2 });
    assert.equal(byName('Quiet').renders, undefined, 'renders nothing');
    assert.equal(byName('Home').renders.host, 2);
    const outer = graph.connections.filter(c => c.outer).map(c => c.to.split('#')[1]);
    assert.deepEqual(outer, ['Shell'], 'only the element that wraps everything App returns');
    // Route objects outside a component are not usages, so they add no connection.
    assert.equal(graph.connections.filter(c => c.to.endsWith('#About')).length, 1);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('routes kept in module-level tables: keyed maps, route arrays, routers and helpers, across files', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'ra-table-'));
  try {
    mkdirSync(path.join(root, 'src', 'pages'), { recursive: true });
    const pages = path.join(root, 'src', 'pages', 'index.tsx');
    const routes = path.join(root, 'src', 'routes.tsx');
    const app = path.join(root, 'src', 'App.tsx');
    const router = path.join(root, 'src', 'Router.tsx');
    writeFileSync(pages, `
      export const HomePage = () => <main />;
      export const ContactPage = () => <main />;
      export const FaqPage = () => <main />;
      export const Banner = () => <div />;
    `);
    writeFileSync(routes, `
      import { HomePage, ContactPage, FaqPage } from './pages';
      export const routeComponents = { '/': <HomePage />, '/kontakt': <ContactPage /> };
      const extra = [{ path: '/faq', element: <FaqPage /> }];
      export function allRoutes() { return [...Object.entries(routeComponents).map(([path, element]) => ({ path, element })), ...extra]; }
    `);
    writeFileSync(app, `
      import { routeComponents } from './routes';
      export function App() { return <Routes>{Object.entries(routeComponents).map(([p, e]) => <Route key={p} path={p} element={e} />)}</Routes>; }
    `);
    writeFileSync(router, `
      import { allRoutes } from './routes';
      const router = createBrowserRouter(allRoutes());
      export function Root() { return <RouterProvider router={router} />; }
    `);
    const graph = analyzeProject(root, [pages, routes, app, router]);
    const from = name => graph.connections.filter(c => c.from.endsWith('#' + name)).map(c => c.to.split('#')[1] + ' ' + (c.route ?? '-')).sort();
    assert.deepEqual(from('App'), ['ContactPage /kontakt', 'HomePage /'], 'keyed map, imported from another file');
    assert.deepEqual(from('Root'), ['ContactPage /kontakt', 'FaqPage /faq', 'HomePage /'], 'through a router and a helper, transitively');
    assert(!graph.connections.some(c => c.to.endsWith('#Banner')), 'unrendered stays unrendered');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('a table of components rendered through a variable tag: routes[path] ?? NotFound', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'ra-tag-'));
  try {
    mkdirSync(path.join(root, 'src'));
    const pages = path.join(root, 'src', 'pages.tsx');
    const app = path.join(root, 'src', 'App.tsx');
    writeFileSync(pages, 'export default function HomePage() { return <main />; }\nexport function ContactPage() { return <main />; }\nexport function AdminPage() { return <main />; }');
    writeFileSync(app, `
      import HomePage, { ContactPage, AdminPage } from './pages';
      const routes = { '/': HomePage, '/kontakt': ContactPage };
      const admin = [{ path: '/admin', Component: AdminPage }];
      function NotFound() { return <p />; }
      function Header() { return <header />; }
      export function App() {
        const Page = routes[location.pathname] ?? NotFound;
        const Admin = admin[0].Component;
        return <div><Header /><main><Page /></main><Admin /></div>;
      }
    `);
    const graph = analyzeProject(root, [pages, app]);
    const edges = graph.connections.filter(c => c.from.endsWith('#App')).sort((a, b) => a.order - b.order).map(c => c.to.split('#')[1] + (c.route !== undefined ? ' ' + c.route : ''));
    assert.deepEqual(edges, ['Header', 'HomePage /', 'ContactPage /kontakt', 'NotFound', 'AdminPage /admin'], 'in render order, with routes');
    assert.deepEqual(graph.roots.map(id => id.split('#')[1]), ['App']);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('rescans reuse unchanged files but see every change on disk', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'component-rescan-'));
  try {
    const app = path.join(root, 'src/App.tsx');
    const card = path.join(root, 'src/Card.tsx');
    mkdirSync(path.dirname(app), { recursive: true });
    writeFileSync(card, 'export function Card() { return <div />; }');
    writeFileSync(app, "import { Card } from './Card'; export function App() { return <Card />; }");
    const first = analyzeProject(root, [app, card]);
    assert.deepEqual(first.components.map(c => c.name).sort(), ['App', 'Card']);
    assert.deepEqual(JSON.stringify(analyzeProject(root, [app, card])), JSON.stringify(first), 'unchanged project, same graph');
    // A save: new content and a newer modification time.
    writeFileSync(card, 'export function Card() { return <Badge />; }\nexport function Badge() { return <span />; }');
    utimesSync(card, new Date(), new Date(Date.now() + 5000));
    const second = analyzeProject(root, [app, card]);
    assert.deepEqual(second.components.map(c => c.name).sort(), ['App', 'Badge', 'Card']);
    assert.ok(second.connections.some(c => c.from === 'src/Card.tsx#Card' && c.to === 'src/Card.tsx#Badge'));
  } finally { rmSync(root, { recursive: true, force: true }); }
});
