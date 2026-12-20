import type { ExplorerState } from '../hooks/useExplorer';
export function TopBar({ refresh, scanning, graph }: Pick<ExplorerState, 'refresh' | 'scanning' | 'graph'>) {
  return <header className="topbar">
    <div className="brand"><strong title="Component Explorer: the components in this workspace and how they render each other">Component Explorer</strong><small title="Components found by analyzing the source, and the number of files analyzed">{scanning ? 'Scanning…' : `${graph.components.length} components · ${graph.scanned} files`}</small></div>
    <button disabled={scanning} onClick={refresh} title="Scan: analyze the workspace again for components">↻ Scan</button>
  </header>;
}
