import { BaseEdge, type EdgeProps } from '@xyflow/react';
import { treePath } from '../lib/tree';

export function TreeEdge({ id, sourceX, sourceY, targetX, targetY, style, interactionWidth }: EdgeProps) {
  return <BaseEdge id={id} path={treePath(sourceX, sourceY, targetX, targetY)} style={style} interactionWidth={interactionWidth ?? 0} />;
}
