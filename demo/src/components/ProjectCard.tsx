import { useState } from 'react';
export function ProjectCard({ title, category, color }: { title: string; category: string; color: string }) {
  const [liked, setLiked] = useState(false);
  return <article className="project-card"><div className={'project-art ' + color}><div aria-hidden="true" className="art-shape" /></div><div className="project-meta"><div><h3>{title}</h3><p>{category}</p></div><button aria-label={liked ? 'Unlike project' : 'Like project'} onClick={() => setLiked(!liked)}>{liked ? '♥' : '♡'}</button></div></article>;
}
