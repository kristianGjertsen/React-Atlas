import { useRef } from 'react';
import { useExplorer } from './hooks/useExplorer';
import { TopBar } from './components/TopBar';
import { GraphPane } from './components/GraphPane';
import { ComponentList } from './components/ComponentList';

const MIN = 160;

export function App() {
  const explorer = useExplorer();
  const { sidebarWidth, setSidebarWidth, sidebarHidden, setSidebarHidden } = explorer;
  const sash = useRef<HTMLDivElement>(null);

  // Drag like a VS Code sash; dragging well below the minimum hides the sidebar.
  function onPointerDown(event: React.PointerEvent) {
    event.preventDefault();
    const element = sash.current!;
    element.setPointerCapture(event.pointerId);
    const startX = event.clientX;
    const start = sidebarWidth;
    let width = start;
    document.body.classList.add('resizing');
    const move = (e: PointerEvent) => {
      width = Math.round(Math.min(window.innerWidth * 0.6, Math.max(MIN, start + e.clientX - startX)));
      setSidebarWidth(width, false);
      if (start + e.clientX - startX < MIN / 2) element.classList.add('will-hide'); else element.classList.remove('will-hide');
    };
    const up = (e: PointerEvent) => {
      element.removeEventListener('pointermove', move);
      element.classList.remove('will-hide');
      document.body.classList.remove('resizing');
      if (start + e.clientX - startX < MIN / 2) { setSidebarWidth(start); setSidebarHidden(true); } else setSidebarWidth(width);
    };
    element.addEventListener('pointermove', move);
    element.addEventListener('pointerup', up, { once: true });
  }

  return <main className="shell">
    <TopBar {...explorer} />
    {explorer.error && <div className="error" role="alert">{explorer.error}<button aria-label="Dismiss error" title="Dismiss" onClick={() => explorer.setError('')}>×</button></div>}
    <div className="workspace">
      {!sidebarHidden && <>
        <div className="sidebar" style={{ width: sidebarWidth }}><ComponentList {...explorer} /></div>
        <div ref={sash} className="sash" role="separator" aria-orientation="vertical" aria-label="Resize sidebar" title="Drag to resize the sidebar · drag fully left to hide it · double-click to reset"
          onPointerDown={onPointerDown} onDoubleClick={() => setSidebarWidth(260)} />
      </>}
      <GraphPane {...explorer} />
    </div>
    {explorer.graph.truncated && <div className="notice-inline">Scan limit reached. Some components may be missing.</div>}
  </main>;
}
