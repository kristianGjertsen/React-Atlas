import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import type { GraphNode } from '../lib/tree';
import { describe, type Info } from '../lib/classify';
import { KindIcon } from './KindIcon';
import { PreviewIcon, FileIcon, FocusIcon, SharedIcon } from './icons';

export type MapNodeData = GraphNode & {
  info?: Info;
  selected: boolean;
  /** Another occurrence of the selected component (same source identity). */
  twin: boolean;
  /** On the path from the top to the selection. */
  onPath: boolean;
  toggle: () => void;
  open: () => void;
  preview: () => void;
  focus: () => void;
};
export type ComponentNode = Node<MapNodeData, 'component'>;

const list = (names: string[], max = 4) => names.length > max ? names.slice(0, max).join(', ') + ` +${names.length - max}` : names.join(', ');

export function MapNode({ data }: NodeProps<ComponentNode>) {
  const { component, info } = data;
  const kind = info?.kind ?? 'component';
  const collapsed = !data.expanded && data.childCount > 0;
  const className = ['map-node', 'kind-' + kind, data.selected && 'selected', data.twin && 'twin', data.onPath && 'on-path', info?.shared && 'shared'].filter(Boolean).join(' ');
  return <div className={className} style={{ width: data.width }}>
    <Handle type="target" position={Position.Left} isConnectable={false} />
    <KindIcon kind={kind} />
    <span className="node-name">{component.name}</span>
    {data.count > 1 && <span className="badge repeat" title={`Rendered ${data.count} times in this parent`}>×{data.count}</span>}
    {info?.shared && <span className="badge shared" title={`Shared: used by ${info.parents.length} components`}><SharedIcon /></span>}
    {data.recursive && <span className="badge" title="Recursive: this component renders itself further down">↻</span>}
    {data.childCount > 0 && <button className="toggle nodrag nopan" title={collapsed ? `Expand: show ${data.childCount} child component${data.childCount === 1 ? '' : 's'}` : 'Collapse: hide the child components'}
      aria-label={`${collapsed ? 'Expand' : 'Collapse'} ${component.name}`} aria-expanded={!collapsed}
      onClick={event => { event.stopPropagation(); data.toggle(); }}>{collapsed ? data.childCount : '−'}</button>}
    <div className="node-card" role="tooltip">
      <div className="card-title"><KindIcon kind={kind} /><strong>{component.name}</strong></div>
      <div className="card-line">{describe(component, info)}</div>
      <div className="card-line mono">{component.file}:{component.line}</div>
      {info?.shared && <div className="card-line">Used by {list(info.parents)}</div>}
      {!!info?.pages.length && kind !== 'page' && kind !== 'root' && <div className="card-line">On {info.pages.length === 1 ? 'page' : 'pages'} {list(info.pages)}</div>}
      <div className="card-actions">
        <button className="icon nodrag nopan" title={`Open Source: open ${component.name} in the editor (or double-click the node)`} aria-label={`Open ${component.name} source`} onClick={event => { event.stopPropagation(); data.open(); }}><FileIcon /></button>
        <button className="icon nodrag nopan" title={`Live Preview: render ${component.name} on its own in Live Preview`} aria-label={`Preview ${component.name}`} onClick={event => { event.stopPropagation(); data.preview(); }}><PreviewIcon /></button>
        <button className="icon nodrag nopan" title={`Focus: show ${component.name} as the root with its children`} aria-label={`Focus ${component.name}`} onClick={event => { event.stopPropagation(); data.focus(); }}><FocusIcon /></button>
      </div>
    </div>
    <Handle type="source" position={Position.Right} isConnectable={false} />
  </div>;
}
