import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { ancestorKeys, appTreeRows, keyOf, pathOf, treeRoots, treeRows, type TreeRow } from '../lib/tree';
import type { ExplorerState } from '../hooks/useExplorer';
import { patchState, savedState } from '../lib/vscode';
import { Chevron, CollapseAllIcon, ExpandAllIcon, PreviewIcon, FileIcon, SidebarIcon } from './icons';
import { KindIcon } from './KindIcon';

type Props = Pick<ExplorerState, 'graph' | 'info' | 'selection' | 'select' | 'openSource' | 'openPreview' | 'setSidebarHidden'>;

/**
 * Navigation only, at the density of the native Explorer: the app tree, then a collapsed section of
 * components nothing renders. Selection is shared with the graph; nothing else opens on click.
 */
export function ComponentList({ graph, info, selection, select, openSource, openPreview, setSidebarHidden }: Props) {
  const saved = useMemo(savedState, []);
  const [query, setQuery] = useState('');
  const [expanded, setExpandedState] = useState<Set<string> | undefined>(saved.sidebarExpanded && new Set(saved.sidebarExpanded));
  const [unreferencedOpen, setUnreferencedOpen] = useState(saved.unreferencedOpen ?? false);
  const [focused, setFocused] = useState('');
  const list = useRef<HTMLDivElement>(null);

  // The app (and file-system routed pages) form the main tree; other roots are unreferenced.
  const { main, unreferenced } = useMemo(() => {
    const all = treeRoots(graph);
    const isMain = (id: string) => ['root', 'page'].includes(info.get(id)?.kind ?? '');
    const main = all.filter(isMain);
    if (!main.length && all[0]) main.push(all[0]);
    return { main, unreferenced: all.filter(id => !main.includes(id)) };
  }, [graph, info]);

  const setExpanded = (update: (previous: Set<string>) => Set<string>) => setExpandedState(previous => {
    const next = update(previous ?? new Set());
    patchState({ sidebarExpanded: [...next] });
    return next;
  });
  // Only App starts open; after that the user's expansion is kept, also across rescans and reloads.
  useEffect(() => { if (!expanded && main[0]) setExpanded(() => new Set([keyOf([main[0]])])); }, [main[0]]);
  const open = expanded ?? new Set<string>();

  // A selection made in the graph or revealed from VS Code opens its branch here and scrolls it into view.
  useEffect(() => {
    if (!selection || selection.from === 'sidebar') return;
    setExpanded(previous => new Set([...previous, ...ancestorKeys(selection.key)]));
    if (unreferenced.includes(pathOf(selection.key)[0])) toggleSection(true);
    setFocused(selection.key);
    requestAnimationFrame(() => list.current?.querySelector(`[data-key="${CSS.escape(selection.key)}"]`)?.scrollIntoView({ block: 'nearest' }));
  }, [selection]);

  const mainRows = useMemo(() => appTreeRows(graph, open, query, main).rows, [graph, open, query, main]);
  const otherRows = useMemo(() => appTreeRows(graph, open, query, unreferenced).rows, [graph, open, query, unreferenced]);
  const sectionOpen = unreferencedOpen || (!!query && otherRows.length > 0);
  const rows = sectionOpen ? [...mainRows, ...otherRows] : mainRows;
  const current = rows.find(row => row.key === focused) ?? rows.find(row => row.key === selection?.key) ?? rows[0];

  useEffect(() => {
    if (current && list.current?.contains(document.activeElement)) list.current.querySelector<HTMLElement>(`[data-key="${CSS.escape(current.key)}"]`)?.focus();
  }, [current?.key]);

  function toggleSection(next = !unreferencedOpen) { setUnreferencedOpen(next); patchState({ unreferencedOpen: next }); }
  const toggle = (row: TreeRow, value = !row.expanded) => {
    if (query) return;
    setExpanded(previous => {
      const next = new Set(previous);
      if (value) next.add(row.key); else next.delete(row.key);
      return next;
    });
  };
  const choose = (row: TreeRow) => { setFocused(row.key); select(row.component.id, row.key, 'sidebar'); };
  const expandAll = () => setExpanded(() => new Set([...main, ...(unreferencedOpen ? unreferenced : [])].flatMap(r => treeRows(graph, r, 'all').rows).filter(r => r.childCount).map(r => r.key)));

  function onKeyDown(event: KeyboardEvent) {
    if (!current || event.target instanceof HTMLInputElement) return;
    const index = rows.indexOf(current);
    const go = (row?: TreeRow) => { if (row) { event.preventDefault(); choose(row); } };
    switch (event.key) {
      case 'ArrowDown': return go(rows[index + 1]);
      case 'ArrowUp': return go(rows[index - 1]);
      case 'Home': return go(rows[0]);
      case 'End': return go(rows.at(-1));
      case 'ArrowRight':
        event.preventDefault();
        if (current.childCount && !current.expanded) toggle(current, true); else if (current.expanded) go(rows[index + 1]);
        return;
      case 'ArrowLeft':
        event.preventDefault();
        if (current.expanded) toggle(current, false); else go(rows.find(row => row.key === current.parent));
        return;
      case 'Enter': event.preventDefault(); return openSource(current.component.id);
      case ' ': event.preventDefault(); if (current.childCount) toggle(current); return;
    }
  }

  const renderRow = (row: TreeRow) => {
    const chosen = row.key === selection?.key;
    const twin = !chosen && row.component.id === selection?.id;
    const meta = info.get(row.component.id);
    return <div key={row.key} data-key={row.key} role="treeitem" aria-level={row.depth + 1} aria-selected={chosen}
      aria-expanded={row.childCount ? row.expanded : undefined} tabIndex={row === current ? 0 : -1}
      className={'tree-row kind-' + (meta?.kind ?? 'component') + (chosen ? ' selected' : '') + (twin ? ' twin' : '')}
      style={{ paddingLeft: 8 + row.depth * 12 }}
      // A new row opens when chosen; clicking the chosen row again folds it.
      onClick={() => { const again = row === current; choose(row); if (row.childCount && (!row.expanded || again)) toggle(row); }}
      onDoubleClick={() => openSource(row.component.id)} title={`${row.component.file}:${row.component.line}`}>
      {Array.from({ length: row.depth }, (_, i) => <span key={i} className="guide" style={{ left: 15 + i * 12 }} />)}
      <span className="twistie" onClick={event => { event.stopPropagation(); if (row.childCount) toggle(row); }}>{row.childCount > 0 && <Chevron open={row.expanded} />}</span>
      <KindIcon kind={meta?.kind} />
      <span className="tree-name">{row.component.name}</span>
      {meta?.shared && <span className="shared-dot" title={'Shared · used by ' + meta.parents.join(', ')} />}
      <span className="row-actions">
        <button className="icon" title={`Open Source: open ${row.component.name} in the editor`} aria-label={`Open ${row.component.name} source`} tabIndex={-1}
          onClick={event => { event.stopPropagation(); openSource(row.component.id); }}><FileIcon /></button>
        <button className="icon" title={`Live Preview: render ${row.component.name} on its own in Live Preview`} aria-label={`Preview ${row.component.name}`} tabIndex={-1}
          onClick={event => { event.stopPropagation(); openPreview(row.component.id); }}><PreviewIcon /></button>
      </span>
    </div>;
  };

  return <nav className="component-list" aria-label="Components">
    <div className="list-heading">
      <h2>Components</h2>
      <div className="icon-actions">
        <button className="icon" title="Expand All: open every branch in the tree" aria-label="Expand all" onClick={expandAll}><ExpandAllIcon /></button>
        <button className="icon" title="Collapse All: close every branch" aria-label="Collapse all" onClick={() => setExpanded(() => new Set())}><CollapseAllIcon /></button>
        <button className="icon" title="Hide Sidebar: give the graph the full width" aria-label="Hide sidebar" onClick={() => setSidebarHidden(true)}><SidebarIcon /></button>
      </div>
    </div>
    <input className="filter" aria-label="Find a component" placeholder="Find a component" title="Filter the tree by name. Matches keep the path to them." value={query} onChange={e => setQuery(e.target.value)} />
    <div className="tree-rows" role="tree" aria-label="App component tree" ref={list} onKeyDown={onKeyDown}>
      {mainRows.map(renderRow)}
      {!mainRows.length && <p className="hint tree-note">{query ? 'No matches.' : 'No components found.'}</p>}
      {unreferenced.length > 0 && (!query || otherRows.length > 0) && <>
        <button className="section-header" aria-expanded={sectionOpen} onClick={() => toggleSection()}
          title="Unreferenced: components that no other component renders">
          <Chevron open={sectionOpen} /><span>Unreferenced</span><span className="count">{unreferenced.length}</span>
        </button>
        {sectionOpen && otherRows.map(renderRow)}
      </>}
    </div>
  </nav>;
}
