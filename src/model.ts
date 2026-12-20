export interface Component {
  id: string;
  name: string;
  file: string;
  line: number; // 1-based
  column: number; // 1-based
  /** Source signals for classification: renders `children`/`<Outlet>`, host elements and JSX elements it owns. */
  renders?: { children: boolean; outlet: boolean; host: number; jsx: number };
}
export interface Connection {
  id: string;
  from: string;
  to: string;
  line: number;
  order: number;
  /** Set when the usage is a route element; the path, '' for an index route, '*' when unknown. */
  route?: string;
  /** The element is the outermost one the parent component returns (it wraps the parent's content). */
  outer?: boolean;
}
export interface ComponentGraph {
  components: Component[];
  connections: Connection[];
  roots: string[];
  scanned: number;
  truncated: boolean;
}
export type HostMessage =
  | { type: 'graph'; graph: ComponentGraph }
  | { type: 'error'; message: string }
  | { type: 'scanning' }
  | { type: 'selection'; id: string }
  /** Select a component defined in this workspace-relative file, from the Explorer or Component Files. */
  | { type: 'reveal'; file: string; component?: string };
