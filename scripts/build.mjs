import * as esbuild from 'esbuild';
import { mkdir, copyFile, readdir } from 'node:fs/promises';
const watch = process.argv.includes('--watch');
await mkdir('dist', { recursive: true });
const configs = [
  { entryPoints: ['webview/live-preview.ts'], outfile: 'dist/live-preview.js', bundle: true, platform: 'browser', target: 'chrome110', format: 'iife' },
  { entryPoints: ['src/extension.ts'], outfile: 'dist/extension.cjs', bundle: true, platform: 'node', target: 'node18', format: 'cjs', external: ['vscode'], sourcemap: true },
  { entryPoints: ['webview/main.tsx'], outfile: 'dist/webview.js', bundle: true, platform: 'browser', target: 'chrome110', format: 'iife', sourcemap: true, loader: { '.css': 'css' }, define: { 'process.env.NODE_ENV': '"production"' } },
  { entryPoints: ['src/analyzer.ts'], outfile: 'dist/analyzer.cjs', bundle: true, platform: 'node', target: 'node18', format: 'cjs' },
  // The Vite plugin, self-contained (TypeScript included) so a project can load it without installing anything.
  // TypeScript is CommonJS and requires Node built-ins, which an ES module bundle needs createRequire for.
  { entryPoints: ['runtime/vite-plugin.mjs'], outfile: 'dist/runtime/vite-plugin.mjs', bundle: true, platform: 'node', target: 'node18', format: 'esm',
    // __filename also tells TypeScript where its lib.*.d.ts files are: they are copied next to the plugin.
    banner: { js: "import { createRequire as __raCreateRequire } from 'node:module'; import { fileURLToPath as __raPath } from 'node:url'; import { dirname as __raDirname } from 'node:path'; const require = __raCreateRequire(import.meta.url); const __filename = __raPath(import.meta.url); const __dirname = __raDirname(__filename);" } }
];
await mkdir('dist/runtime', { recursive: true });
// Read from disk next to the plugin at run time.
for (const file of ['bridge.js', 'isolated-client.js', 'start-dev.mjs', 'dev-script.mjs']) await copyFile('runtime/' + file, 'dist/runtime/' + file);
// The type checker that generates sample props needs the standard library types (Date, Array, Promise).
for (const file of await readdir('node_modules/typescript/lib')) {
  if (/^lib\..*\.d\.ts$|^lib\.d\.ts$/.test(file)) await copyFile('node_modules/typescript/lib/' + file, 'dist/runtime/' + file);
}
for (const config of configs) {
  if (watch) { const context = await esbuild.context(config); await context.watch(); }
  else await esbuild.build(config);
}
console.log(watch ? 'Watching extension sources.' : 'Build complete.');
