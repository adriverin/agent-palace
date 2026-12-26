import { useState } from 'react';
import { useActs, useStore } from './bits.tsx';
import { Canvas } from './canvas.tsx';
import { icons } from './icons.tsx';
import { agentName, byTask, projectBrief, projectOf, sortInbox, storedProject, visible, visiblePlan, type Filter, type Item } from './model.ts';
import { Digest, Lead, Overview, ProjectTools, Tasks, useOpenAgents } from './overview.tsx';

const filters: [Filter, string][] = [['open', 'All'], ['need', 'Need you'], ['work', 'Working'], ['review', 'Finished'], ['idle', 'Idle'], ['next', 'Planned'], ['done', 'Done']];
const dots = { open: '', need: 'need', work: 'work', review: 'good', idle: 'idle', next: 'none', done: '' } as const;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? `agent ${one}` : `agents ${many}`}`;

export type View = 'canvas' | 'list';

/** All projects as a list, or one project as a canvas or a list. */
export function Stage({ project, view, onView, selected }: { project: string | null; view: View; /** Left out where there is no room for a canvas. */ onView?: (v: View) => void; selected: string | null }) {
  const { sessions, adapters, inbox, tasks, links, planned } = useStore();
  const [filter, setFilter] = useState<Filter>('open');
  const [query, setQuery] = useState('');
  const everyone = [...sessions.values()], here = everyone.filter((i) => project === null || (i.session.directs === null && projectOf(i.session) === project));
  // One that directs all projects belongs where it has directed someone.
  const above = (i: Item) => i.session.directs !== null && (i.session.directs === storedProject(project ?? '') || (!i.session.directs && links.some((l) => l.kind === 'lead' && l.from === i.session.key && here.some((x) => x.session.key === l.to))));
  const leads = project === null ? [] : everyone.filter((i) => above(i) && visible(i.session, filter, query));
  const later = [...planned.values()].filter((p) => project === null || projectOf(p) === project), plans = later.filter((p) => visiblePlan(p, filter, query, links));
  const items = here.filter((i) => visible(i.session, filter, query)), plain = filter === 'open' && !query;
  const groups = project === null ? [] : byTask(project, items, tasks, everyone, plain, plans);
  const count = (f: Filter) => here.filter((i) => visible(i.session, f, '')).length + later.filter((p) => visiblePlan(p, f, '', links)).length;
  // The inbox and not the state: what was dismissed needs nobody any more.
  const need = new Set(sortInbox([...inbox.values()]).blocking.map((i) => i.sessionKey)).size, work = count('work'), done = count('review');
  const title = need ? plural(need, 'needs you', 'need you') : work ? plural(work, 'is working', 'are working') : done ? plural(done, 'has finished', 'have finished') : 'All quiet';
  const canvas = project !== null && view === 'canvas' && !!onView, empty = !items.length && !plans.length && !groups.length && !(canvas && leads.length);
  return (
    <section className={`stage ${canvas ? 'as-canvas' : ''}`} aria-label="Agents">
      {project !== null ? <ProjectHead name={project} view={view} {...(onView ? { onView } : {})} /> : count('open') > 0 && <h2 className="hero">{title}</h2>}
      <div className="bar">
        <div className="pills" role="group" aria-label="Show">
          {filters.map(([f, label]) => {
            const n = count(f);
            // Always there, so that nothing jumps while states change.
            return <button key={f} aria-pressed={filter === f} className={n ? '' : 'none'} onClick={() => setFilter(filter === f ? 'open' : f)}>{dots[f] && <i className={`dot ${dots[f]}`} />}{label} <span className="n">{n}</span></button>;
          })}
        </div>
        <label className="find">{icons.search}<input type="search" placeholder="Search" aria-label="Search agents" value={query} onChange={(e) => setQuery(e.target.value)} /></label>
      </div>
      {adapters.filter((a) => !a.health.ok).map((a) => <p key={a.id} className="problem">{agentName(a.id)}: {a.health.note}</p>)}
      {empty && (
        <div className="nothing">{query ? <p>No agent matches your search.</p> : filter !== 'open' ? <p>{filter === 'done' ? 'No agent is marked as done yet.' : 'No agent is in this state.'}</p>
          : project !== null ? <><h2 className="hero">Nothing open here</h2><p>Start with “New task” or “New agent”.</p></>
          : <><h2 className="hero">No agents yet</h2><p>Start one with “New agent”, or open Claude Code or Codex in a terminal and it appears here.</p></>}</div>
      )}
      {!empty && (project === null ? <Overview items={items} plans={plans} plain={plain} selected={selected} />
        : canvas ? <Canvas key={project} project={project} groups={groups} leads={leads} complete={plain} selected={selected} />
        : <div className="projects">
            {leads.map((i) => <Lead key={i.session.key} session={i.session} selected={i.session.key === selected} />)}
            <Tasks project={project} groups={groups} selected={selected} />
          </div>)}
    </section>
  );
}

function ProjectHead({ name, view, onView }: { name: string; view: View; onView?: (v: View) => void }) {
  const { briefs } = useStore(), { task } = useActs();
  const all = useOpenAgents(name), brief = projectBrief(name, briefs), list = view === 'list' || !onView;
  return (
    <>
      <header className="project-head">
        <h2>{name}</h2>
        {brief && !list && <p title={brief.body.status}>{brief.body.headline}</p>}
        <span className="spring" />
        <ProjectTools name={name} all={all} />
        <button className="new-task" title="New task" onClick={() => task({ project: storedProject(name) })}>{icons.frame}<span>New task</span></button>
        {onView && <div className="segments" role="group" aria-label="View">{(['canvas', 'list'] as const).map((v) => <button key={v} aria-pressed={view === v} onClick={() => onView(v)}>{v === 'canvas' ? 'Canvas' : 'List'}</button>)}</div>}
      </header>
      {brief && list && all.length > 1 && <Digest brief={brief} all={all} />}
    </>
  );
}
