// Started by React Atlas from VS Code: the project's own Vite dev server, from its own vite.config, with the
// Live Preview plugin added. Nothing in the project changes. Usage: node start-dev.mjs <project folder>
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = path.resolve(process.argv[2] ?? process.cwd());

/** The project's own Vite, found the way Node would find it from the project folder. */
function projectVite() {
  const require = createRequire(path.join(root, 'package.json'));
  let manifest;
  try { manifest = require.resolve('vite/package.json'); } catch { return undefined; }
  const pkg = JSON.parse(readFileSync(manifest, 'utf8'));
  const main = pkg.exports?.['.'];
  const entry = typeof main === 'string' ? main : main?.import ?? main?.default ?? pkg.module ?? pkg.main;
  const file = typeof entry === 'string' ? entry : entry?.default;
  return file && pathToFileURL(path.join(path.dirname(manifest), file)).href;
}

const vite = projectVite();
if (!vite) {
  console.error('React Atlas could not find Vite in this project. Install the project\'s dependencies first, for example with npm install.');
  process.exit(1);
}
const { createServer } = await import(vite);
const { default: reactAtlas } = await import('./vite-plugin.mjs');
// The config file is found and loaded from `root` as usual; the plugin is added to the plugins it lists.
const server = await createServer({ root, plugins: [reactAtlas()] });
await server.listen();
server.printUrls();
server.bindCLIShortcuts?.({ print: true });
