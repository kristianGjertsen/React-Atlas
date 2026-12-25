import path from 'node:path';
import { mkdirSync, writeFileSync, readFileSync, unlinkSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

/** Only called by the serve-only plugin; no ports or project paths are hardcoded. */
export function registerPreviewServer(server, root) {
  if (!root || !server.httpServer) return;
  const file = path.join(root, 'node_modules/.cache/react-atlas/server.json');
  const token = randomUUID();
  function publish() {
    const address = server.httpServer.address();
    if (!address || typeof address === 'string') return;
    const scheme = server.config?.server?.https ? 'https' : 'http';
    const url = `${scheme}://localhost:${address.port}${server.config?.base || '/'}`;
    try {
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, JSON.stringify({ root, url, token, pid: process.pid }));
    } catch (error) { server.config?.logger?.warn('Component preview discovery could not be written: ' + error); }
  }
  server.httpServer.once('listening', publish);
  if (server.httpServer.listening) publish();
  const remove = () => {
    try { if (JSON.parse(readFileSync(file, 'utf8')).token === token) unlinkSync(file); } catch {}
  };
  server.httpServer.once('close', remove);
  // A server that exits without closing (a closed terminal, Ctrl+C) still removes its file.
  process.once('exit', remove);
}
