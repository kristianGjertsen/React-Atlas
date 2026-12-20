import path from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { fixtureFor, forgetSources, previewFile, setupImports, previewPrefix, entryPrefix } from './fixtures.mjs';

const clientFile = fileURLToPath(new URL('./isolated-client.js', import.meta.url));
const virtualPrefix = '\0component-explorer-preview:';
const escapeHtml = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

export function parseTarget(root, raw) {
  if (typeof raw !== 'string') throw new Error('No component selected.');
  const split = raw.lastIndexOf('#');
  const relative = raw.slice(0, split);
  const name = raw.slice(split + 1);
  if (split < 1 || !/^[A-Z][A-Za-z0-9_$]*$/.test(name)) throw new Error('Invalid component selection.');
  return { file: previewFile(root, relative), relative, name };
}

export function createIsolatedPreview() {
  let root;
  let base = '/';
  /** Fixtures of the components previewed lately, newest last. Older ones are computed again when opened. */
  const cache = new Map();
  const CACHED = 6;
  function remember(raw, fixture) {
    cache.delete(raw);
    cache.set(raw, fixture);
    while (cache.size > CACHED) cache.delete(cache.keys().next().value);
  }
  function importUrl(file) { return base + path.relative(root, file).split(path.sep).map(encodeURIComponent).join('/'); }
  function moduleFor(raw) {
    const { relative, name, file } = parseTarget(root, raw);
    let fixture = cache.get(raw);
    if (!fixture) { fixture = fixtureFor(root, relative, name); remember(raw, fixture); }
    const setup = setupImports(root).map(file => `import ${JSON.stringify(importUrl(file))};`).join('\n');
    const wrapper = ['component-explorer.preview.tsx', 'component-explorer.preview.jsx'].map(file => path.join(root, file)).find(existsSync);
    let wrapperCode = 'const Wrapper = null;';
    if (wrapper) wrapperCode = `import Wrapper from ${JSON.stringify(importUrl(wrapper))};`;
    else {
      try {
        createRequire(path.join(root, 'package.json')).resolve('react-router-dom');
        // A namespace import: Routes and Route are missing in react-router-dom v5, where the page renders unrouted.
        wrapperCode = 'import * as RouterDom from "react-router-dom";\nconst Wrapper = routerWrapper(React, RouterDom);';
      } catch {}
    }
    // Components that props refer to, imported on demand: a missing one becomes a placeholder, not a failed page.
    const loaders = (fixture.components ?? []).map(component => {
      const url = component.bare ?? importUrl(component.file) + (component.expose ? '?__ce_component=' + encodeURIComponent(component.expose) : '');
      const pick = component.expose ? '__ce_preview_component' : component.exportName;
      return `  ${JSON.stringify(component.id)}: () => import(${JSON.stringify(url)}).then(module => module[${JSON.stringify(pick)}]),`;
    }).join('\n');
    return `import React from 'react';
import { createRoot } from 'react-dom/client';
import { __ce_preview_component as Selected } from ${JSON.stringify(importUrl(file) + '?__ce_component=' + encodeURIComponent(name))};
${setup}
${wrapperCode}
${readFileSync(clientFile, 'utf8')}
mountPreview(React, createRoot, Selected, ${JSON.stringify(fixture.props)}, Wrapper, ${JSON.stringify(raw)}, {
${loaders}
}, ${JSON.stringify(fixture.variants ?? [])});
if (import.meta.hot) {
  // Sent only when this preview's sample props or variants changed; other edits arrive through Vite HMR.
  import.meta.hot.on('component-explorer:preview-update', data => {
    if (!data || !Array.isArray(data.targets) || data.targets.includes(${JSON.stringify(raw)})) window.location.reload();
  });
}
`;
  }
  return {
    configResolved(config) { root = config.root; base = config.base || '/'; },
    resolveId(id) { if (id.startsWith(entryPrefix + '?')) return virtualPrefix + new URL(id, 'http://localhost').searchParams.get('target'); },
    load(id) { if (id.startsWith(virtualPrefix)) return moduleFor(id.slice(virtualPrefix.length)); },
    configureServer(server) {
      server.watcher.add(clientFile);
      const invalidate = targets => {
        for (const module of server.moduleGraph?.idToModuleMap?.values() ?? []) {
          if (module.id?.startsWith(virtualPrefix) && (!targets || targets.includes(module.id.slice(virtualPrefix.length)))) server.moduleGraph.invalidateModule(module);
        }
        server.ws.send({ type: 'custom', event: 'component-explorer:preview-update', data: targets ? { targets } : {} });
      };
      /**
       * After saves settle, the fixtures of open previews are computed again. A preview reloads only when its
       * props or variants changed: everything else is ordinary Vite HMR, so its state survives.
       */
      let timer;
      const refresh = () => {
        const targets = [];
        for (const [raw, before] of [...cache]) {
          let after;
          try { const { relative, name } = parseTarget(root, raw); after = fixtureFor(root, relative, name); } catch { cache.delete(raw); targets.push(raw); continue; }
          if (JSON.stringify(after) !== JSON.stringify(before)) { cache.set(raw, after); targets.push(raw); }
        }
        if (targets.length) invalidate(targets);
      };
      const changed = file => {
        // A change to the preview client itself (developing this extension) reloads every preview.
        if (file === clientFile) { cache.clear(); invalidate(); return; }
        if (!root || !file.startsWith(root + path.sep) || !/\.[jt]sx?$/.test(file)) return;
        clearTimeout(timer);
        timer = setTimeout(refresh, 300);
      };
      const listed = file => { if (root && file.startsWith(root + path.sep)) { forgetSources(root); changed(file); } };
      server.watcher.on('change', changed);
      server.watcher.on('add', listed);
      server.watcher.on('unlink', listed);
      server.httpServer?.once('close', () => {
        clearTimeout(timer);
        server.watcher.off('change', changed);
        server.watcher.off('add', listed);
        server.watcher.off('unlink', listed);
      });
      server.middlewares.use(previewPrefix, async (request, response) => {
        response.setHeader('Cache-Control', 'no-store');
        response.setHeader('Content-Type', 'text/html; charset=utf-8');
        try {
          const raw = new URL(request.url, 'http://localhost').searchParams.get('target');
          const { name } = parseTarget(root, raw);
          const script = base + entryPrefix.slice(1) + '?target=' + encodeURIComponent(raw);
          // Only the component: tools live in the VS Code webview, so nothing here restyles it.
          const html = `<!doctype html><html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(name)} preview</title>
<style>#ce-component{min-height:100vh;box-sizing:border-box;padding:12px}</style></head><body><div id="ce-component"></div><script type="module" src="${escapeHtml(script)}"></script></body></html>`;
          response.end(await server.transformIndexHtml(base + previewPrefix.slice(1), html));
        } catch (error) {
          response.statusCode = 400;
          const message = JSON.stringify(String(error.message)).replace(/</g, '\\u003c');
          response.end(`<!doctype html><html><body><script>parent.postMessage({ channel: 'component-explorer-v1', type: 'isolatedError', message: ${message} }, '*');</script></body></html>`);
        }
      });
    },
  };
}
