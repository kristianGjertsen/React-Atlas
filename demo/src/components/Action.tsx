export function Action({ label }: { label: string }) {
  return <a className="action" href="#work">{label} <span aria-hidden="true">↗</span></a>;
}
