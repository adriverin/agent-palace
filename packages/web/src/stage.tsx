import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { IconButton, Problem, useActs, useAction, useCode, useStore } from './bits.tsx';
import { Canvas } from './canvas.tsx';
import { connection } from './connection.ts';
import { icons } from './icons.tsx';
import { agentName, byTask, isChat, isLead, projectFolders, projectOf, sortInbox, storedProject, visible, visiblePlan, workOn, type Filter, type Item } from './model.ts';
import { Lead, Overview, Tasks, useOpenAgents, WriteToAll } from './overview.tsx';
import { Story } from './story.tsx';

const filters: [Filter, string][] = [['open', 'All'], ['need', 'Need you'], ['work', 'Working'], ['review', 'Finished'], ['idle', 'Idle'], ['next', 'Not started'], ['done', 'Done']];
const dots = { open: '', need: 'need', work: 'work', review: 'good', idle: 'idle', next: 'none', done: '' } as const;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? `agent ${one}` : `agents ${many}`}`;

export type View = 'canvas' | 'kanban' | 'list';
const views: [View, string][] = [['canvas', 'Canvas'], ['kanban', 'Kanban'], ['list', 'List']];

/** A project where nothing is open: where it is, and how to begin. */
function Fresh({ project }: { project: string }) {
  const { projects, sessions } = useStore(), { launch, task, go } = useActs(), { run, busy, error } = useAction();
  const name = storedProject(project), added = projects.some((p) => p.name === name), folder = projectFolders(sessions.values(), projects).find((f) => f.project === name)?.cwd;
  return (
    <>
      <h2 className="hero">Nothing open here</h2>
      {folder && <p className="at-folder">{icons.folder}{folder}</p>}
      <div className="buttons"><button className="primary" onClick={() => launch({ project: name })}>{icons.addAgent}Start an agent</button><button onClick={() => task({ project: name })}>{icons.plus}New task</button></div>
      {added && <p><button className="link" disabled={busy} onClick={() => void run(async () => { await connection.call('remove_project', { name }); go(null); })} title="Its folder is not touched">Take this project off the list</button></p>}
      <Problem>{error}</Problem>
    </>
  );
}

/** All projects as a list, or one project as a canvas, a board or a list. */
export function Stage({ project, view, onView, selected, covered, bar, kept }: { /** For when it is shown again. */ kept: { current: { query: string; filter: Filter; project: string | null; scroll: number } }; project: string | null; view: View; /** The column at the side is open, and so lies over a canvas. */ covered: boolean; /** Left out where there is no room for a canvas. */ onView?: (v: View) => void; selected: string | null; /** Where the filters and tools go in the bar at the top; null until it is there. Left out where they stand above the agents. */ bar?: HTMLElement | null }) {
  const { sessions, adapters, inbox, tasks, links, planned, startsSubtasks, supportsProjects, supportsGuides } = useStore(), { task, guides, project: add } = useActs();
  const open = useOpenAgents(project ?? '');
  const kanban = project !== null && view === 'kanban' && !!onView && !!startsSubtasks;
  const [chosen, setFilter] = useState<Filter>(kept.current.filter);
  const filter = kanban ? 'open' : chosen;
  const [query, setQuery] = useState(kept.current.query), code = useCode();
  useEffect(() => { Object.assign(kept.current, { query, filter: chosen }); }, [query, chosen]);
  const everyone = [...sessions.values()].filter((i) => !isChat(i)), here = everyone.filter((i) => project === null || (i.session.directs === null && projectOf(i.session) === project));
  // One that directs all projects belongs where it has directed someone.
  const above = (i: Item) => isLead(i) && (i.session.directs === storedProject(project ?? '') || (!i.session.directs && links.some((l) => l.kind === 'lead' && l.from === i.session.key && here.some((x) => x.session.key === l.to))));
  const leads = project === null ? [] : everyone.filter((i) => above(i) && visible(i.session, filter, query));
  const later = [...planned.values()].filter((p) => project === null || projectOf(p) === project), plans = later.filter((p) => visiblePlan(p, filter, query, links, code(p)));
  const items = here.filter((i) => visible(i.session, filter, query, code(i.session))), plain = filter === 'open' && !query;
  const groups = project === null ? [] : byTask(project, items, tasks, everyone, filter === 'open', plans, query).filter((g) => !kanban || g.name);
  const total = groups.reduce((n, g) => n + (kanban ? workOn(storedProject(project), g.name, everyone, planned.values()).total : 0), 0);
  const overviewTasks = project === null && filter === 'open' ? [...new Set(tasks.map(projectOf))].filter((p) => byTask(p, [], tasks, everyone, true, [], query).length) : [];
  const count = (f: Filter) => here.filter((i) => visible(i.session, f, '')).length + later.filter((p) => visiblePlan(p, f, '', links)).length;
  // The inbox and not the state: what was dismissed needs nobody any more.
  const need = new Set(sortInbox([...inbox.values()]).blocking.map((i) => i.sessionKey)).size, work = count('work'), done = count('review');
  const title = need ? plural(need, 'needs you', 'need you') : work ? plural(work, 'is working', 'are working') : done ? plural(done, 'has finished', 'have finished') : 'All quiet';
  const canvas = project !== null && view === 'canvas' && !!onView, empty = kanban ? !groups.length : !overviewTasks.length && !items.length && !plans.length && !groups.length && !(canvas && leads.length);
  const stage = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const el = stage.current!;
    if (kept.current.project === project) el.scrollTop = kept.current.scroll;
    return () => { Object.assign(kept.current, { project, scroll: el.scrollTop }); };
  }, [project]);
  const [created, setCreated] = useState('');
  useEffect(() => {
    if (!created) return;
    if (!canvas) {
      const lane = [...stage.current!.querySelectorAll<HTMLElement>('.task')].find((el) => el.getAttribute('aria-label') === `Task ${created}`);
      lane?.scrollIntoView({ block: 'center' });
    }
    setCreated('');
  }, [created, canvas]);
  const story = !!project && !!storedProject(project) && <Story key={project} project={project} all={open} row={bar === undefined} />;
  const tools = (
    <div className="bar">
      <div className="finder">
        {kanban ? <p className="board-count">{groups.length} {groups.length === 1 ? 'task' : 'tasks'} · {total} {total === 1 ? 'agent' : 'agents'}</p> : <div className="pills" role="group" aria-label="Show">
          {filters.map(([f, label]) => {
            const n = count(f);
            // A state that nobody is in says nothing, unless it is the one in view.
            if (!n && f !== 'open' && f !== filter) return null;
            return <button key={f} aria-pressed={filter === f} onClick={() => setFilter(filter === f ? 'open' : f)}>{dots[f] && <i className={`dot ${dots[f]}`} />}{label} <span className="n">{n}</span></button>;
          })}
        </div>}
        {bar !== undefined && story}
        <label className="find" title="Search">{icons.search}<input type="search" placeholder="Search" aria-label={kanban ? 'Search tasks' : 'Search agents and tasks'} value={query} onChange={(e) => setQuery(e.target.value)} /></label>
      </div>
      {project !== null && <div className="bar-tools">
        {supportsGuides && <IconButton label="Instructions for agents" title="CLAUDE.md and AGENTS.md: what the agents of this project are told" onClick={() => guides(storedProject(project))}>{icons.guide}</IconButton>}
        {open.length > 1 && <WriteToAll name={project} />}
        <button className="new-task" title="New task" onClick={() => task({ project: storedProject(project), onCreated: (name) => { setFilter('open'); setQuery(''); setCreated(name); } })}>{icons.plus}<span>New task</span></button>
        {onView && <div className="segments" role="group" aria-label="View">{views.filter(([v]) => v !== 'kanban' || startsSubtasks).map(([v, label]) => <button key={v} aria-label={label} title={label} aria-pressed={view === v} onClick={() => onView(v)}>{icons[v]}</button>)}</div>}
      </div>}
    </div>
  );
  return (
    <section ref={stage} className={`stage ${canvas ? 'as-canvas' : ''}`} aria-label="Agents">
      {project === null && count('open') > 0 && <h2 className="hero">{title}</h2>}
      {bar === undefined ? <>{story}{tools}</> : bar && createPortal(tools, bar)}
      {adapters.filter((a) => !a.health.ok).map((a) => <p key={a.id} className="problem">{agentName(a.id)}: {a.health.note}</p>)}
      {empty && (
        <div className="nothing">{query ? <p>No matches found.</p> : filter !== 'open' ? <p>{filter === 'done' ? 'No agent is marked as done yet.' : 'No agent is in this state.'}</p>
          : kanban ? <><h2 className="hero">No tasks yet</h2><p>Create a task, then add agents to it that start now, after others or later.</p></>
          : project !== null ? <Fresh project={project} />
          : <><h2 className="hero">No agents yet</h2><p>Start one with “New agent”, or open Claude Code or Codex in a terminal and it appears here.</p>{supportsProjects && <div className="buttons"><button onClick={() => add()}>{icons.plus}New project</button></div>}</>}</div>
      )}
      {!empty && (project === null ? <Overview taskProjects={overviewTasks} query={query} items={items} plans={plans} plain={plain} selected={selected} />
        : canvas ? <Canvas key={project} project={project} groups={groups} leads={leads} complete={plain} selected={selected} covered={covered} />
        : <div className="projects">
            {!kanban && leads.map((i) => <Lead key={i.session.key} session={i.session} selected={i.session.key === selected} />)}
            <Tasks kanban={kanban} query={query} project={project} groups={groups} selected={selected} />
          </div>)}
    </section>
  );
}
