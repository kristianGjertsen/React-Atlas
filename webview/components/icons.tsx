export const Chevron = ({ open }: { open: boolean }) =>
  <svg className={'chevron' + (open ? ' open' : '')} viewBox="0 0 16 16" aria-hidden="true"><path d="M6 4l4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.5" /></svg>;
export const FileIcon = () =>
  <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 1.5h5l3 3v10H4z M9 1.5v3h3" fill="none" stroke="currentColor" strokeWidth="1.2" /></svg>;
/** Live Preview: the same icon as the command in the editor title bar (icons/preview.svg). */
export const PreviewIcon = () =>
  <svg className="brand-icon" viewBox="0 0 40 40" aria-hidden="true"><path d="M3 21 C11 3 29 3 37 21" fill="none" strokeWidth="2.5" strokeLinecap="round" /><path d="M11 20 A9 9 0 0 0 29 20" fill="none" strokeWidth="2" strokeLinecap="round" /><circle cx="20" cy="19" r="4.8" stroke="none" /></svg>;
export const PageIcon = () =>
  <svg className="kind" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 2.5h9v11h-9z M5.5 5.5h5 M5.5 8h5 M5.5 10.5h3" fill="none" stroke="currentColor" strokeWidth="1.1" /></svg>;
export const ComponentIcon = () =>
  <svg className="kind" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2l5.5 3v6L8 14l-5.5-3V5z M2.5 5L8 8l5.5-3 M8 8v6" fill="none" stroke="currentColor" strokeWidth="1.1" /></svg>;
export const ExpandAllIcon = () =>
  <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 2.5h10v11H3z M5.5 8h5 M8 5.5v5" fill="none" stroke="currentColor" strokeWidth="1.2" /></svg>;
export const CollapseAllIcon = () =>
  <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 2.5h10v11H3z M5.5 8h5" fill="none" stroke="currentColor" strokeWidth="1.2" /></svg>;
const stroke = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.2, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
export const RootIcon = () =>
  <svg className="kind" viewBox="0 0 16 16" aria-hidden="true"><rect x="2.5" y="2.5" width="11" height="11" rx="2" {...stroke} /><path d="M2.5 6h11" {...stroke} /></svg>;
export const LayoutIcon = () =>
  <svg className="kind" viewBox="0 0 16 16" aria-hidden="true"><rect x="2.5" y="2.5" width="11" height="11" rx="1" {...stroke} /><path d="M2.5 5.5h11 M2.5 10.5h11" {...stroke} /></svg>;
export const WrapperIcon = () =>
  <svg className="kind" viewBox="0 0 16 16" aria-hidden="true"><path d="M5 3H3.5v10H5 M11 3h1.5v10H11" {...stroke} /></svg>;
export const UtilityIcon = () =>
  <svg className="kind" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="2" {...stroke} /><path d="M8 2.5v2 M8 11.5v2 M2.5 8h2 M11.5 8h2" {...stroke} /></svg>;
export const SharedIcon = () =>
  <svg className="shared-icon" viewBox="0 0 16 16" aria-hidden="true"><circle cx="4.5" cy="8" r="2" {...stroke} /><circle cx="11.5" cy="4.5" r="2" {...stroke} /><circle cx="11.5" cy="11.5" r="2" {...stroke} /><path d="M6.3 7.1l3.4-1.7 M6.3 8.9l3.4 1.7" {...stroke} /></svg>;
export const FitIcon = () =>
  <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 6V2.5H6 M10 2.5h3.5V6 M13.5 10v3.5H10 M6 13.5H2.5V10" {...stroke} /></svg>;
export const FocusIcon = () =>
  <svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="2.2" {...stroke} /><circle cx="8" cy="8" r="5.5" {...stroke} /></svg>;
export const SidebarIcon = () =>
  <svg viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="2.5" width="12" height="11" rx="1" fill="none" stroke="currentColor" strokeWidth="1.2" /><path d="M6 2.5v11" fill="none" stroke="currentColor" strokeWidth="1.2" /></svg>;
export const MinimapIcon = () =>
  <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 3.5h12v9H2z" fill="none" stroke="currentColor" strokeWidth="1.2" /><path d="M8.5 8.5h4v3h-4z" fill="currentColor" opacity=".7" /></svg>;
export const ArchitectureIcon = () =>
  <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 6.5h3v3h-3z M10.5 2.5h3v3h-3z M10.5 10.5h3v3h-3z M5.5 8h2.5 M8 4v8 M8 4h2.5 M8 12h2.5" fill="none" stroke="currentColor" strokeWidth="1.2" /></svg>;
