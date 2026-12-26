import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { IconButton, useActs, useDrop, useStore } from './bits.tsx';
import { icons } from './icons.tsx';
import { findProjects, projectTabs, sortInbox } from './model.ts';

/** One line for each project with something open, and what matters most there. The search also finds the others. */
export function Projects({ project, onChosen }: { project: string | null; onChosen?: () => void }) {
  const { sessions, tasks, planned, links, projects, supportsProjects } = useStore(), { go, project: add } = useActs(), [query, setQuery] = useState('');
  const all = projectTabs(sessions.values(), tasks, [...planned.values()], links, projects), nav = useRef<HTMLElement>(null), searched = !!query.trim();
  useEffect(() => { nav.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' }); }, [project, all.length]);
  // One that has nothing open any more stays while it is in view.
  if (project !== null && !all.some((p) => p.name === project)) all.push({ name: project, need: 0, open: 0, tone: null });
  const found = findProjects(all, sessions.values(), query);
  const choose = (name: string | null) => { setQuery(''); go(name); onChosen?.(); };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Enter' && searched && found[0]) choose(found[0].name);
    // Only the search ends, not what is open beside it.
    if (e.key === 'Escape' && query) { e.stopPropagation(); setQuery(''); }
  };
  return (
    <div className="project-box">
      <div className="seek-row">
        <label className="seek">{icons.search}<input type="search" placeholder="Search projects" aria-label="Search projects" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={onKeyDown} /></label>
        {supportsProjects && <IconButton label="New project" onClick={() => { onChosen?.(); add(); }}>{icons.plus}</IconButton>}
      </div>
      <nav className="project-list" aria-label="Projects" ref={nav}>
        {!searched && <button aria-current={project === null ? 'page' : undefined} onClick={() => choose(null)}><span className="sign">{icons.grid}</span><span className="of">All projects</span></button>}
        {found.map((p) => (
          <button key={p.name} title={p.name} aria-label={p.need ? `${p.name}, ${p.need} waiting for you` : p.name} aria-current={p.name === project ? 'page' : undefined} onClick={() => choose(p.name)}>
            <span className="sign">{p.need ? <span className="badge-count" title={`${p.need} waiting for you`}>{p.need}</span> : p.tone ? <i className={`dot ${p.tone}`} /> : <i className="dot none" />}</span>
            <span className="of">{p.name}</span>
            {p.open > 0 && <span className="n" title={`${p.open} open`}>{p.open}</span>}
          </button>
        ))}
        {searched && !found.length && <p className="empty" role="status">No project has this name.</p>}
        {searched && !found.length && supportsProjects && <button className="make" onClick={() => { const name = query.trim(); setQuery(''); onChosen?.(); add(name); }}><span className="sign">{icons.plus}</span><span className="of">Create “{query.trim()}”</span></button>}
      </nav>
    </div>
  );
}

/** The name of the project in view. Without the list at the side, the same list drops down from it. */
export function ProjectTitle({ project, drops, count }: { project: string | null; drops: boolean; /** Say how many wait for the user, where nothing else does. */ count: boolean }) {
  const { inbox } = useStore(), { open, toggle, close, on } = useDrop();
  const waiting = count ? sortInbox([...inbox.values()]).blocking.length : 0, name = project ?? 'All projects';
  if (!drops) return <h2 className="page-title" title={name}>{name}</h2>;
  return (
    <div className="project-menu" {...on}>
      <h2 className="page-title">
        <button aria-expanded={open} aria-label={`Project: ${name}${waiting ? `, ${waiting} waiting for you` : ''}`} onClick={toggle}>
          <span className="of">{name}</span>{icons.down}{waiting > 0 && project !== null && <span className="badge-count">{waiting}</span>}
        </button>
      </h2>
      {open && <Projects project={project} onChosen={close} />}
    </div>
  );
}
