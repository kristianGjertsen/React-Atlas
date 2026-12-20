import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { build } from 'esbuild';

const require = createRequire(import.meta.url);
const result = await build({ entryPoints: ['src/viteProject.ts'], bundle: true, platform: 'node', format: 'cjs', write: false });
const module = { exports: {} };
new Function('module', 'exports', 'require', result.outputFiles[0].text)(module, module.exports, require);
const { projectAt, configAbove, packageManagerFor, viteServersIn } = module.exports;

test('Live Preview finds the Vite project of a file, and whether its vite.config already adds the plugin', t => {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'ra-project-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (file, text) => { mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); writeFileSync(path.join(root, file), text); };
  write('pnpm-lock.yaml', '');
  write('package.json', JSON.stringify({ name: 'monorepo', private: true }));
  write('apps/web/package.json', JSON.stringify({ name: 'web', scripts: { dev: 'vite' }, dependencies: { react: '^19.0.0' } }));
  write('apps/web/vite.config.ts', "export default { plugins: [] };\n");
  write('apps/web/src/App.tsx', 'export function App() { return null; }\n');
  write('apps/demo/package.json', JSON.stringify({ name: 'demo', devDependencies: { '@vitejs/plugin-react': '^4.0.0' } }));
  write('apps/demo/vite.config.js', "import reactAtlas from '../../runtime/vite-plugin.mjs';\nexport default { plugins: [reactAtlas()] };\n");

  const config = configAbove(path.join(root, 'apps/web/src/App.tsx'), root);
  assert.equal(config, path.join(root, 'apps/web/vite.config.ts'));
  assert.deepEqual({ ...projectAt(config, root) }, { config, root: path.join(root, 'apps/web'), packageDir: path.join(root, 'apps/web'), name: 'web', react: true, inConfig: false, devScript: true });
  const demo = projectAt(path.join(root, 'apps/demo/vite.config.js'), root);
  assert.equal(demo.react && demo.inConfig && !demo.devScript, true);
  assert.equal(configAbove(path.join(root, 'README.md'), root), undefined);

  assert.equal(packageManagerFor(path.join(root, 'apps/web'), root), 'pnpm');
  write('apps/web/package.json', JSON.stringify({ name: 'web', packageManager: 'yarn@4.1.0' }));
  assert.equal(packageManagerFor(path.join(root, 'apps/web'), root), 'yarn');
});

test('a dev server already running for the project is found, so it can be stopped before React Atlas starts one', () => {
  const app = path.join('/work', 'shop');
  const other = path.join('/work', 'blog');
  const bin = (dir, ...rest) => path.join(dir, 'node_modules', ...rest);
  const processes = [
    { pid: 1, command: 'npm run dev', cwd: app },
    { pid: 2, command: `node ${bin(app, '.bin', 'vite')}`, cwd: app },
    { pid: 3, command: `node ${bin(app, '.pnpm', 'vite@6.4.6', 'node_modules', 'vite', 'bin', 'vite.js')} --port 3000` },
    { pid: 4, command: `node ${bin(other, '.bin', 'vite')}`, cwd: other },
    // A monorepo app run with the shared Vite at the repository root: told apart by its working folder.
    { pid: 5, command: `node ${bin('/work', '.bin', 'vite')}`, cwd: app },
    { pid: 6, command: `node ${bin(app, 'vitest', 'vitest.mjs')}`, cwd: app },
    { pid: 7, command: `node /extensions/react-atlas/dist/runtime/start-dev.mjs ${app}`, cwd: app },
  ];
  assert.deepEqual(viteServersIn(processes, [app]).map(p => p.pid), [2, 3, 5]);
  assert.deepEqual(viteServersIn(processes, [other]).map(p => p.pid), [4]);
});
