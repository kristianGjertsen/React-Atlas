import { ProjectCard } from './ProjectCard';

const projects = [
  { title: 'Orbit', category: 'Digital product', color: 'violet' },
  { title: 'Fieldwork', category: 'Brand & web', color: 'sage' }
];

export function Projects() {
  return <section className="projects" id="work"><div className="section-heading"><h2>Selected work</h2><p>2025–26</p></div><div className="project-grid">{projects.map((project) => <ProjectCard key={project.title} {...project} />)}</div></section>;
}
