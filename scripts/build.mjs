import * as esbuild from 'esbuild';
import { mkdir } from 'node:fs/promises';
const watch = process.argv.includes('--watch');
await mkdir('dist', { recursive: true });
const configs = [
  { entryPoints: ['webview/live-preview.ts'], outfile: 'dist/live-preview.js', bundle: true, platform: 'browser', target: 'chrome110', format: 'iife' },
  { entryPoints: ['src/extension.ts'], outfile: 'dist/extension.cjs', bundle: true, platform: 'node', target: 'node18', format: 'cjs', external: ['vscode'], sourcemap: true },
  { entryPoints: ['webview/main.tsx'], outfile: 'dist/webview.js', bundle: true, platform: 'browser', target: 'chrome110', format: 'iife', sourcemap: true, loader: { '.css': 'css' }, define: { 'process.env.NODE_ENV': '"production"' } },
  { entryPoints: ['src/analyzer.ts'], outfile: 'dist/analyzer.cjs', bundle: true, platform: 'node', target: 'node18', format: 'cjs' }
];
for (const config of configs) {
  if (watch) { const context = await esbuild.context(config); await context.watch(); }
  else await esbuild.build(config);
}
console.log(watch ? 'Watching extension sources.' : 'Build complete.');
