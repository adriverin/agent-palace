// What is not to be seen on the campus: one list of all projects with their tasks, and a check box for each. The daemon
// keeps it, so all pages see the same. The dashboard goes on showing everything.
import { useEffect, useRef, useState } from 'react';
import type { CampusConfig } from '@acc/campus/world';
import { Problem, useAction } from './bits.tsx';
import { hideable } from './campus-lookup.ts';
import { connection } from './connection.ts';

/** Takes these towns and buildings off the campus, or brings them back to where they were. */
export const hide = (ids: string[], off: boolean) => connection.call('campus_edit', { edits: ids.map((id) => ({ type: off ? 'hide' : 'show', id })) });

/** From so many lines on, one can search. */
const many = 9;

export function HideList({ config, first }: { config: CampusConfig; /** The one that this was opened for. */ first?: string | null | undefined }) {
  const [query, setQuery] = useState(''), { run, error, setError } = useAction(), list = useRef<HTMLUListElement>(null);
  /** Pressed, and not yet so in the campus. */
  const [wanted, want] = useState<ReadonlyMap<string, boolean>>(new Map());
  const all = hideable(config), found = hideable(config, query), off = (p: { id: string; hidden: boolean }) => wanted.get(p.id) ?? p.hidden;
  const lines = all.flatMap((t) => [t, ...t.tasks]), hidden = lines.filter(off);
  useEffect(() => { list.current?.querySelector('[data-first]')?.scrollIntoView({ block: 'center' }); }, []);
  // The answer comes before the campus that it changed, and in between the check would be gone again.
  const latest = useRef(lines);
  latest.current = lines;
  const settle = () => { const now = new Map(latest.current.map((p) => [p.id, p.hidden])); want((was) => { const left = [...was].filter(([id, to]) => now.has(id) && now.get(id) !== to); return left.length === was.size ? was : new Map(left); }); };
  useEffect(settle, [config]);
  const set = (ids: string[], to: boolean) => {
    want((was) => new Map([...was, ...ids.map((id) => [id, to] as const)]));
    void run(() => hide(ids, to)).then((ok) => (ok ? settle() : want((was) => new Map([...was].filter(([id]) => !ids.includes(id))))));
  };
  const line = ({ id, name, hidden, note }: { id: string; name: string; hidden: boolean; note: string }, under?: boolean) => (
    <label className={under ? 'gone' : ''} title={under ? 'Hidden with its project' : undefined} {...(id === first ? { 'data-first': '' } : {})}>
      <input type="checkbox" checked={under || off({ id, hidden })} disabled={under} onChange={(e) => set([id], e.target.checked)} />
      <span>{name}</span>{note && <small>{note}</small>}
    </label>
  );
  return (
    <section className="campus-hide" aria-label="Hide from campus">
      <p className="why">Whatever is checked is hidden from the campus. The dashboard still shows it, its agents go on, and its place is kept.</p>
      {lines.length >= many && <input type="search" aria-label="Find a project or task" placeholder="Find a project or task" value={query} spellCheck={false} autoComplete="off" onChange={(e) => setQuery(e.target.value)} />}
      <ul ref={list}>
        {found.map((t) => {
          const some = t.tasks.filter(off).length;
          return (
            <li key={t.id}>
              {line({ ...t, note: !off(t) && some ? `${some} of ${t.count} tasks hidden` : '' })}
              {t.tasks.length > 0 && <ul>{t.tasks.map((b) => <li key={b.id}>{line({ ...b, note: b.prefix }, off(t))}</li>)}</ul>}
            </li>
          );
        })}
      </ul>
      {!found.length && <p className="why" role="status">{all.length ? 'Nothing is called that.' : 'There is no project on the campus yet.'}</p>}
      <div className="row"><small role="status">{hidden.length ? `${hidden.length} hidden` : 'Nothing is hidden'}</small><span className="spring" /><button type="button" disabled={!hidden.length} onClick={() => set(hidden.map((p) => p.id), false)}>Show all</button></div>
      <Problem onClose={() => setError('')}>{error}</Problem>
    </section>
  );
}
