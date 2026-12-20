import type { HostMessage } from '../../src/model';

/** VS Code can deliver messages through its internal frame, not window.parent. */
export function hostMessage(event: Pick<MessageEvent, 'data' | 'source'>, previewWindows: (Window | null)[]): HostMessage | undefined {
  if (event.source && previewWindows.includes(event.source as Window)) return;
  const data = event.data;
  if (!data || typeof data !== 'object' || data.channel) return;
  if (data.type === 'scanning') return data;
  if (data.type === 'reveal' && typeof data.file === 'string' && (data.component === undefined || typeof data.component === 'string')) return data;
  if (data.type === 'error' && typeof data.message === 'string') return data;
  if (data.type === 'graph' && data.graph && Array.isArray(data.graph.components) && Array.isArray(data.graph.connections) && Array.isArray(data.graph.roots)) return data;
}
