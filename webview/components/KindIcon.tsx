import type { Kind } from '../lib/classify';
import { ComponentIcon, LayoutIcon, PageIcon, RootIcon, UtilityIcon, WrapperIcon } from './icons';

export function KindIcon({ kind }: { kind: Kind | undefined }) {
  switch (kind) {
    case 'root': return <RootIcon />;
    case 'page': return <PageIcon />;
    case 'layout': return <LayoutIcon />;
    case 'wrapper': return <WrapperIcon />;
    case 'utility': return <UtilityIcon />;
    default: return <ComponentIcon />;
  }
}
