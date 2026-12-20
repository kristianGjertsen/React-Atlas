declare function acquireVsCodeApi(): { postMessage(message: unknown): void; getState(): unknown; setState(state: unknown): void };

export const vscode = acquireVsCodeApi();

/** Webview state shared by several parts of the map; each part only patches its own keys. */
export interface MapState {
  mode?: 'overview' | 'focus';
  /** Graph branches open in the graph, by full-path key; shared by Overview and Focus. */
  graphOpen?: string[];
  minimap?: boolean;
  sidebarWidth?: number;
  sidebarHidden?: boolean;
  sidebarExpanded?: string[];
  unreferencedOpen?: boolean;
}
export const savedState = (): MapState => (vscode.getState() as MapState | null) ?? {};
export const patchState = (patch: MapState) => vscode.setState({ ...savedState(), ...patch });
