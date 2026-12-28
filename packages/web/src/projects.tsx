import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { IconButton, Tally, useActs, useDrop, useStore } from './bits.tsx';
import { show } from './filter.ts';
import { icons } from './icons.tsx';
import { counts, findProjects, isWorker, projectOf, projectTabs, sortInbox, type Kind } from './model.ts';

/** What one wants to know of a project without opening it. That the others rest says itself. */
const telling: Kind[] = ['fail', 'need', 'limit', 'work', 'wait', 'good'];

/** One line for each project with something open, and what matters most there. The search also finds the others. */
export function Projects({ project, onChosen }: { project: string | null; onChosen?: () => void }) {
  const { sessions, tasks, planned, links, projects, supportsProjects } = useStore(), { go, project: add } = useActs(), [query, setQuery] = useState('');
  const all = projectTabs(sessions.values(), tasks, [...planned.values()], links, projects), nav = useRef<HTMLElement>(null), searched = !!query.trim();
  useEffect(() => { nav.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' }); }, [project, all.length]);
  // One that has nothing open any more stays while it is in view.
  if (project !== null && !all.some((p) => p.name === project)) all.push({ name: project, need: 0, open: 0, tone: null });
  const found = findProjects(all, sessions.values(), query);
  const inside = Map.groupBy([...[...sessions.values()].filter((i) => isWorker(i) && counts(i.session) && i.session.taskState !== 'done').map((i) => i.session), ...planned.values()], projectOf);
  /** Whoever comes by its name sees all of it. */
  const choose = (name: string | null, kind?: Kind) => { setQuery(''); show({ filter: kind ?? 'open', query: '' }); go(name); onChosen?.(); };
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
          <div key={p.name} className={`entry-of ${p.name === project ? 'now' : ''}`}>
            <button title={p.name} aria-label={p.need ? `${p.name}, ${p.need} waiting for you` : p.name} aria-current={p.name === project ? 'page' : undefined} onClick={() => choose(p.name)}>
              <span className="sign">{p.need ? <span className="badge-count" title={`${p.need} waiting for you`}>{p.need}</span> : p.tone ? <i className={`dot ${p.tone}`} /> : <i className="dot none" />}</span>
              <span className="of">{p.name}</span>
              {p.open > 0 && <span className="n" title={`${p.open} open`}>{p.open}</span>}
            </button>
            <Tally of={inside.get(p.name) ?? []} where={p.name} only={telling} words={2} onChoose={(kind) => choose(p.name, kind)} />
          </div>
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
