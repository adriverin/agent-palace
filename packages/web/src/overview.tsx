import type { Session } from '@acc/core';
import type { Brief, Planned, ProjectBrief } from '@acc/daemon/hub';
import { Code, GoOn, IconButton, Points, StatusLine, Summarise, Tally, useActs, useNow, useStore } from './bits.tsx';
import { Avatar, Hub, icons } from './icons.tsx';
import { ago, briefOf, bucket, byTask, groups, inOrder, news, outdated, projectBrief, projectOf, storedProject, taskKey, taskTarget, visible, workOn, type Item, type TaskGroup } from './model.ts';
import { AddSubtask, Columns, TaskProgress, WorkCard } from './subtasks.tsx';

/** Every project: how it stands, and its agents. Orchestrators come first, because they stand above the projects. */
export function Overview({ items, plans, plain, selected, taskProjects, query }: { taskProjects: string[]; query: string; items: Item[]; plans: Planned[]; /** Nothing is filtered or searched. */ plain: boolean; selected: string | null }) {
  const leads = items.filter((i) => i.session.directs !== null), workers = items.filter((i) => i.session.directs === null), by = groups(workers);
  // A project can consist entirely of tasks and plans.
  const all = [...by, ...[...new Set([...plans.map(projectOf), ...taskProjects])].filter((p) => !by.some((g) => g.project === p)).map((project) => ({ project, items: [] as Item[] }))].sort((a, b) => a.project.localeCompare(b.project, undefined, { sensitivity: 'base' }));
  return (
    <div className="projects">
      {leads.map((i) => <Lead key={i.session.key} session={i.session} selected={i.session.key === selected} />)}
      {plain && !leads.length && workers.length > 1 && <Invitation />}
      {all.map((g) => <Project showTasks={taskProjects.includes(g.project)} query={query} key={g.project} name={g.project} items={g.items} plans={plans} selected={selected} />)}
    </div>
  );
}

/** Its open agents, whatever is filtered. */
export function useOpenAgents(project: string): Session[] {
  const { sessions } = useStore();
  return [...sessions.values()].map((i) => i.session).filter((s) => projectOf(s) === project && s.directs === null && visible(s, 'open', ''));
}

export function WriteToAll({ name }: { name: string }) {
  const { write } = useActs();
  return <IconButton label={`Write to everyone in ${name}`} onClick={() => write([`project:${name}`])}>{icons.write}</IconButton>;
}

function Project({ name, items, plans, selected, showTasks, query }: { showTasks: boolean; query: string; name: string; items: Item[]; plans: Planned[]; selected: string | null }) {
  const { briefs, sessions, tasks } = useStore(), { go, launch } = useActs();
  const all = useOpenAgents(name), brief = projectBrief(name, briefs);
  return (
    <section className="project" aria-label={name}>
      <header>
        <h3><button className="plain-button" title="Open this project" onClick={() => go(name)}>{name}{icons.next}</button></h3>
        <Tally of={[...all, ...plans.filter((p) => projectOf(p) === name)]} where={name} bar words={5} />
        <span className="spring" />
        {all.length > 0 && storedProject(name) && <Summarise of={{ project: name }} again={!!brief || all.some((s) => briefs.has(s.key))} />}
        {all.length > 1 && <WriteToAll name={name} />}
        <IconButton label={`Add an agent to ${name}`} onClick={() => launch({ project: storedProject(name) })}>{icons.plus}</IconButton>
      </header>
      {brief && all.length > 1 && <Digest brief={brief} all={all} />}
      <Tasks project={name} groups={byTask(name, items, tasks, sessions.values(), showTasks, plans, query)} selected={selected} />
    </section>
  );
}

/** The agents of a project, by task. */
export function Tasks({ project, groups: all, selected, kanban = false, query = '' }: { kanban?: boolean; query?: string; project: string; groups: TaskGroup[]; selected: string | null }) {
  const { launch } = useActs(), { sessions, planned } = useStore();
  return (
    <div className="tasks">
      {all.map((g) => {
        const tiles = <div className="tiles">{inOrder(g).map((x) => <WorkCard key={'session' in x ? x.session.key : x.key} of={x} selected={selected} />)}</div>;
        if (!g.name) return <div key="" className="task loose">{tiles}</div>;
        return (
          <section key={g.name} className="task" aria-label={`Task ${g.name}`}>
            <TaskHead project={project} group={g} kanban={kanban} />
            {g.about && <p className="about" title={g.about}>{g.about}</p>}
            {kanban ? (workOn(storedProject(project), g.name, sessions.values(), planned.values()).total ? <Columns project={project} group={g} selected={selected} query={query} /> : <div className="no-subtasks"><AddSubtask project={project} name={g.name} /></div>)
              : g.items.length || g.planned.length ? tiles : <p className="room"><AddSubtask project={project} name={g.name} /><button onClick={() => launch({ project: storedProject(project), task: g.name })}>{icons.addAgent}Add an agent</button></p>}
          </section>
        );
      })}
    </div>
  );
}

/** The name of a task, how its agents stand, and what can be done with it. */
export function TaskHead({ project, group: { name, rest, prefix, about, items, planned }, kanban = false }: { kanban?: boolean; project: string; group: TaskGroup }) {
  const { write, launch, task } = useActs(), state = useStore(), work = workOn(storedProject(project), name, state.sessions.values(), state.planned.values());
  return (
    <header className="task-head">
      <div className="task-summary">
        <Code>{prefix}</Code><h4 title={about ? `${name}\n\n${about}` : rest ? 'Agents that have no other task' : name}>{name}</h4>
        {!rest && work.planned.length + work.done > 0 && <TaskProgress {...work} />}
        <Tally of={[...work.items.map((i) => i.session).filter((s) => bucket(s) !== 'done'), ...work.planned]} where={name} />
      </div>
      {(kanban ? work.total : items.length + planned.length) > 0 && <AddSubtask project={project} name={name} />}
      {items.length > 1 && <IconButton label={`Write to everyone on ${name}`} onClick={() => write([taskTarget(project, name)])}>{icons.write}</IconButton>}
      <IconButton label={`Add an agent to ${name}`} onClick={() => launch({ project: storedProject(project), task: name })}>{icons.addAgent}</IconButton>
      {/* What comes next is in here itself unless it gets a task, so it would wait for itself. */}
      {!rest && <IconButton label={`Plan what comes after ${name}`} onClick={() => launch({ project: storedProject(project), after: [taskKey(storedProject(project), name)] })}>{icons.next}</IconButton>}
      <IconButton label={`Edit the task ${name}`} onClick={() => task({ project: storedProject(project), name })}>{icons.more}</IconButton>
    </header>
  );
}

export function Digest({ brief: b, all }: { brief: Brief<ProjectBrief>; all: Session[] }) {
  const now = useNow(), moved = all.filter((s) => outdated(s, b)).length;
  return (
    <div className="digest">
      <div>
        <p className="headline">{b.body.headline}</p>
        <p>{b.body.status}</p>
        <p className="why">Written by {b.by} {ago(now - b.madeAt)}.{moved > 0 && ` ${moved} ${moved === 1 ? 'agent has' : 'agents have'} moved on since.`}</p>
      </div>
      {b.body.watch.length > 0 && <Points title="Watch" icon={icons.warn} kind="watch" points={b.body.watch} />}
      {b.body.next.length > 0 && <Points title="Next" icon={icons.next} kind="next" points={b.body.next} />}
    </div>
  );
}

export function Lead({ session: s, selected }: { session: Session; selected: boolean }) {
  const { links, sessions, briefs } = useStore(), { open, write } = useActs();
  const team = links.filter((l) => l.kind === 'lead' && l.from === s.key).flatMap((l) => sessions.get(l.to)?.session ?? []);
  return (
    <section className={`lead-card ${selected ? 'selected' : ''}`} aria-label={s.name}>
      <button className="lead-main" aria-pressed={selected} onClick={() => open(s.key)}>
        <Avatar session={s} size={48} />
        <span className="who">
          <span className="name">{s.name}</span>
          <span className="why">Directs {s.directs || 'all projects'}</span>
          <StatusLine session={s} />
        </span>
        <span className="news">{news(s, briefOf(s, briefs)) || 'Tell it what you want done.'}</span>
      </button>
      {team.length > 0 && <div className="team" role="group" aria-label="Agents it directed">{team.slice(-8).map((t) => <button key={t.key} title={t.name} aria-label={`Open ${t.name}`} onClick={() => open(t.key)}><Avatar session={t} size={26} /></button>)}</div>}
      <div className="buttons"><GoOn item={sessions.get(s.key)!} /><button className="primary" onClick={() => write([s.key])}>Write to it</button></div>
    </section>
  );
}

const Invitation = () => {
  const { lead } = useActs();
  return (
    <section className="lead-card invitation" aria-label="Orchestrator">
      <Hub size={40} />
      <p><strong>Let one agent direct the others</strong><span>An orchestrator follows your agents, gives them work, answers their questions and tells you how it stands. Permissions stay with you.</span></p>
      <button onClick={() => lead()}>Start an orchestrator</button>
    </section>
  );
};
