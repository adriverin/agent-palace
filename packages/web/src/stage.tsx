import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { atWork } from '@acc/core/finished';
import { IconButton, Problem, useActs, useAction, useCode, useNow, useStore } from './bits.tsx';
import { Canvas } from './canvas.tsx';
import { connection } from './connection.ts';
import { show, toggle, useShown } from './filter.ts';
import { icons, Sign } from './icons.tsx';
import { agentName, byTask, isChat, isLead, projectFolders, projectOf, sortInbox, standing, storedProject, visible, visiblePlan, workOn, type Filter, type Item } from './model.ts';
import { Lead, Overview, Tasks, useOpenAgents, WriteToAll } from './overview.tsx';
import { Story } from './story.tsx';

const filters: [Filter, string][] = [['open', 'All'], ['fail', 'Failed'], ['need', 'Wait for you'], ['limit', 'Plan used up'], ['work', 'Working'], ['wait', 'Wait for others'], ['good', 'Finished'], ['idle', 'Idle'], ['planned', 'Not started'], ['off', 'Not connected'], ['done', 'Done']];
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
export function Stage({ project, view, onView, selected, covered, bar, kept }: { /** For when it is shown again. */ kept: { current: { project: string | null; scroll: number } }; project: string | null; view: View; /** The column at the side is open, and so lies over a canvas. */ covered: boolean; /** Left out where there is no room for a canvas. */ onView?: (v: View) => void; selected: string | null; /** Where the filters and tools go in the bar at the top; null until it is there. Left out where they stand above the agents. */ bar?: HTMLElement | null }) {
  const state = useStore(), { sessions, adapters, inbox, tasks, links, planned, startsSubtasks, supportsProjects, supportsGuides } = state, { task, guides, project: add } = useActs(), now = useNow();
  const open = useOpenAgents(project ?? '');
  const kanban = project !== null && view === 'kanban' && !!onView && !!startsSubtasks;
  const { filter: chosen, query } = useShown(), filter = kanban ? 'open' : chosen, code = useCode();
  const everyone = [...sessions.values()].filter((i) => !isChat(i)), here = everyone.filter((i) => project === null || (i.session.directs === null && projectOf(i.session) === project));
  // One that directs all projects belongs where it has directed someone.
  const above = (i: Item) => isLead(i) && (i.session.directs === storedProject(project ?? '') || (!i.session.directs && links.some((l) => l.kind === 'lead' && l.from === i.session.key && here.some((x) => x.session.key === l.to))));
  const leads = project === null ? [] : everyone.filter((i) => above(i) && visible(i.session, filter, query, '', state, now));
  const later = [...planned.values()].filter((p) => project === null || projectOf(p) === project), plans = later.filter((p) => visiblePlan(p, filter, query, state, code(p), now));
  const items = here.filter((i) => visible(i.session, filter, query, code(i.session), state, now)), plain = filter === 'open' && !query;
  const groups = project === null ? [] : byTask(project, items, tasks, everyone, filter === 'open', plans, query).filter((g) => !kanban || g.name);
  const total = groups.reduce((n, g) => n + (kanban ? workOn(storedProject(project), g.name, everyone, planned.values()).total : 0), 0);
  const overviewTasks = project === null && filter === 'open' ? [...new Set(tasks.map(projectOf))].filter((p) => byTask(p, [], tasks, everyone, true, [], query).length) : [];
  const count = (f: Filter) => here.filter((i) => visible(i.session, f, '', '', state, now)).length + later.filter((p) => visiblePlan(p, f, '', state, '', now)).length;
  // The inbox and not the state: what was dismissed needs nobody any more.
  // One that failed or whose plan is used up has an entry there, too, but does not wait for the user.
  const asks = (key: string) => { const s = sessions.get(key)?.session; return !!s && !['fail', 'limit'].includes(standing(s, state, now).kind); };
  const need = new Set(sortInbox([...inbox.values()]).blocking.map((i) => i.sessionKey).filter(asks)).size, failed = count('fail'), work = here.filter((i) => atWork(i.session)).length, done = count('good');
  const title = need ? `${plural(need, 'waits for you', 'wait for you')}${failed ? `, ${failed} failed` : ''}` : failed ? plural(failed, 'has failed', 'have failed') : work ? plural(work, 'is working', 'are working') : done ? plural(done, 'has finished', 'have finished') : 'All quiet';
  const canvas = project !== null && view === 'canvas' && !!onView, empty = kanban ? !groups.length : !overviewTasks.length && !items.length && !plans.length && !groups.length && !(canvas && leads.length);
  const stage = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const el = stage.current!;
    if (kept.current.project === project) el.scrollTop = kept.current.scroll;
    // Another project is seen from its beginning. On a small screen all of it scrolls together with what is around it.
    else el.scrollTop = el.closest('main')!.scrollTop = 0;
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
  // A state that nobody is in says nothing, unless it is the one in view.
  const pills = filters.map(([f, label]) => ({ f, label, n: count(f) })).filter(({ f, n }) => n || f === 'open' || f === filter);
  const tools = (
    <div className="bar">
      <div className="finder">
        {kanban ? <p className="board-count">{groups.length} {groups.length === 1 ? 'task' : 'tasks'} · {total} {total === 1 ? 'agent' : 'agents'}</p> : <div className={`pills ${pills.length > 6 ? 'packed' : ''}`} role="group" aria-label="Show">
          {pills.map(({ f, label, n }) => <button key={f} aria-label={`${label} ${n}`} title={label} aria-pressed={filter === f} onClick={() => toggle(f)}>{f !== 'open' && <Sign tone={f} size={16} />}<span className="label">{label}</span> <span className="n">{n}</span></button>)}
        </div>}
        {bar !== undefined && story}
        <label className="find" title="Search">{icons.search}<input type="search" placeholder="Search" aria-label={kanban ? 'Search tasks' : 'Search agents and tasks'} value={query} onChange={(e) => show({ query: e.target.value })} /></label>
      </div>
      {project !== null && <div className="bar-tools">
        {supportsGuides && <IconButton label="Instructions for agents" title="CLAUDE.md and AGENTS.md: what the agents of this project are told" onClick={() => guides(storedProject(project))}>{icons.guide}</IconButton>}
        {open.length > 1 && <WriteToAll name={project} />}
        <button className="new-task" title="New task" onClick={() => task({ project: storedProject(project), onCreated: (name) => { show({ filter: 'open', query: '' }); setCreated(name); } })}>{icons.plus}<span>New task</span></button>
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
