import { useEffect, useRef, useState } from 'react';
import { useActs, useStore } from './bits.tsx';
import { icons } from './icons.tsx';
import { projectTabs, sortInbox } from './model.ts';

/** One line for each project with something open, and what matters most there. */
export function Projects({ project, onChosen }: { project: string | null; onChosen?: () => void }) {
  const { sessions, tasks, planned, links } = useStore(), { go } = useActs();
  const all = projectTabs(sessions.values(), tasks, [...planned.values()], links), nav = useRef<HTMLElement>(null);
  useEffect(() => { nav.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' }); }, [project, all.length]);
  // One that has nothing open any more stays while it is in view.
  if (project !== null && !all.some((p) => p.name === project)) all.push({ name: project, need: 0, open: 0, tone: null });
  const choose = (name: string | null) => { go(name); onChosen?.(); };
  return (
    <nav className="project-list" aria-label="Projects" ref={nav}>
      <button aria-current={project === null ? 'page' : undefined} onClick={() => choose(null)}><span className="sign">{icons.grid}</span><span className="of">All projects</span></button>
      {all.map((p) => (
        <button key={p.name} title={p.name} aria-label={p.need ? `${p.name}, ${p.need} waiting for you` : p.name} aria-current={p.name === project ? 'page' : undefined} onClick={() => choose(p.name)}>
          <span className="sign">{p.need ? <span className="badge-count" title={`${p.need} waiting for you`}>{p.need}</span> : p.tone ? <i className={`dot ${p.tone}`} /> : <i className="dot none" />}</span>
          <span className="of">{p.name}</span>
          {p.open > 0 && <span className="n" title={`${p.open} open`}>{p.open}</span>}
        </button>
      ))}
    </nav>
  );
}

/** The same as a list that drops down, where there is no room for it at the side. */
export function ProjectMenu({ project, count }: { project: string | null; /** Say how many wait for the user, where nothing else does. */ count: boolean }) {
  const { inbox } = useStore(), [open, setOpen] = useState(false), box = useRef<HTMLDivElement>(null);
  const waiting = sortInbox([...inbox.values()]).blocking.length;
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    addEventListener('pointerdown', away);
    return () => removeEventListener('pointerdown', away);
  }, [open]);
  const name = project ?? 'All projects';
  return (
    <div className="project-menu" ref={box} onKeyDown={(e) => { if (e.key === 'Escape' && open) { e.stopPropagation(); setOpen(false); box.current?.querySelector('button')?.focus(); } }}>
      <button aria-expanded={open} aria-label={`Project: ${name}${count && waiting ? `, ${waiting} waiting for you` : ''}`} onClick={() => setOpen(!open)}>
        <span className="of">{name}</span>{icons.down}{count && waiting > 0 && project !== null && <span className="badge-count">{waiting}</span>}
      </button>
      {open && <Projects project={project} onChosen={() => setOpen(false)} />}
    </div>
  );
}
