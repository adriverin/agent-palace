// What goes on at a place of the campus, with what the dashboard can do about it: all projects, one of them (a town), or
// a task (a building). Each lists what is in it, so these are also the way through the campus for who cannot see the picture.
import { useEffect, useRef, type ReactNode } from 'react';
import type { AgentView } from '@acc/campus/scene';
import { castle, sizes, theMap, type BuildingPlace, type TownPlace } from '@acc/campus/world';
import type { Session } from '@acc/core';
import { Problem, Split, useActs, useStore } from './bits.tsx';
import { Summary } from './campus-cards.tsx';
import type { Change, Reach } from './campus-controls.tsx';
import { details, kindOf, label, tally } from './campus-lookup.ts';
import { Long, Name, renameTask } from './campus-name.tsx';
import { Dialog } from './dialogs.tsx';
import { icons, Sign } from './icons.tsx';
import { projectBrief, projectOf, taskBrief, taskTarget } from './model.ts';
import { useOpenAgents } from './overview.tsx';
import { TaskProgress } from './subtasks.tsx';
import { History, usePast } from './story.tsx';
import { urgency, type Frame } from './scene.ts';

export interface SheetProps {
  frame: Frame;
  /** The world and the building where the character is. */
  here: { place: string; building: string | null };
  /** Goes there and closes this. */
  go: (...to: Parameters<Reach>) => void;
  /** Opens the sheet of another place. */
  look: (id: string, history?: boolean) => void;
  open: (agent: string) => void;
  /** It was opened to see what has happened there. */
  history: boolean;
  close: () => void;
  /** Opens the settings for this place. */
  change: (id: string, how?: Partial<Change>) => void;
  addTask: (project: string) => void;
  addAgent: (building: string) => void;
}
export function Sheet({ id, ...p }: SheetProps & { id: string }) {
  const { towns, buildings } = p.frame.state.campus!, town = towns.find((t) => t.id === id && !t.closed), building = buildings.find((b) => b.id === id && !b.closed);
  // It can close while one looks at it. Then this is about all projects, which has to be said.
  const closed = [...towns, ...buildings].find((x) => x.id === id);
  return town ? <TownSheet key={id} town={town} {...p} /> : building ? <BuildingSheet key={id} b={building} {...p} /> : <MapSheet {...p} closed={closed && ('project' in closed ? projectOf(closed) : closed.name)} />;
}

const byName = <T,>(name: (x: T) => string) => (a: T, b: T) => name(a).localeCompare(name(b), undefined, { sensitivity: 'base', numeric: true });
const Line = ({ icon, name, about, onOpen, children }: { icon: ReactNode; name: string; about: string; onOpen: () => void; children?: ReactNode }) =>
  <li><button onClick={onOpen}>{icon}<span><strong>{name}</strong><small>{about}</small></span></button>{children}</li>;
const Person = ({ a, open, children }: { a: AgentView; open: (key: string) => void; children?: ReactNode }) => (
  <li><button onClick={() => open(a.key)}><Sign tone={kindOf[a.mood]} size={18} />
    <span><strong>{label(a)}</strong><small className={`status ${kindOf[a.mood]}`}>{details(a)}</small>{(a.line || a.goal) && <small>{a.line || a.goal}</small>}</span>
  </button>{children}</li>
);

/** Opens the list of all that is hidden, or can be, at this place. */
const Hide = ({ change, id }: { change: SheetProps['change']; id: string }) => <button onClick={() => change(id, { page: 'Hide from campus' })}>{icons.hide}Hide from campus</button>;

function MapSheet({ frame: { state, scene }, go, look, close, change, closed }: SheetProps & { /** What was shown here until now. */ closed: string | undefined }) {
  const acts = useActs(), { towns, buildings } = state.campus!, open = towns.filter((t) => !t.closed), middle = buildings.find((b) => b.id === castle && !b.closed);
  const says = (id: string) => tally(scene.places.get(id)?.counts ?? {}), waits = (id: string) => scene.places.get(id)?.issues.length ?? 0, name = (t: TownPlace) => scene.places.get(t.id)?.name ?? projectOf(t);
  return (
    <Dialog title="All projects" onClose={close}>
      {closed && <p className="campus-gone" role="alert">“{closed}” has closed, because nothing is open there any more.</p>}
      <div className="buttons small">
        <button className="primary" onClick={() => { close(); acts.project(); }}>{icons.plus}New project</button>
        <button onClick={() => change(castle)}>{icons.settings}Customise</button>
        {open.length > 0 && <Hide change={change} id={castle} />}
      </div>
      <ul className="destinations">
        {middle && <Line icon={icons.frame} name={scene.places.get(castle)?.name ?? middle.name} about={says(castle) || 'For who directs all projects'} onOpen={() => look(castle)}><button aria-label={`Jump to ${middle.name}`} onClick={() => go({ kind: 'building', id: castle })}>Jump</button></Line>}
        {open.sort(byName(name)).sort((a, b) => Number(!!a.hidden) - Number(!!b.hidden) || waits(b.id) - waits(a.id)).map((t) => (
          <Line key={t.id} icon={icons.map} name={name(t)} about={[t.hidden ? 'Hidden' : '', says(t.id) || 'Nobody there yet'].filter(Boolean).join(' · ')} onOpen={() => look(t.id)}>
            {!t.hidden && <button aria-label={`Jump to ${name(t)}`} onClick={() => go({ kind: 'town', id: t.id })}>Jump</button>}
          </Line>
        ))}
      </ul>
      {!open.length && <p className="why">Each project with something open is a town here. There is none yet.</p>}
    </Dialog>
  );
}

/** What each agent there came to, and what was committed, newest first. A line opens the conversation. */
function Happened({ of, all, begin, open, children }: { of: { project: string; task?: string }; all: Session[]; begin: boolean; open: () => void; children?: ReactNode }) {
  const { supportsHistory } = useStore(), { past, error, more } = usePast(of, all), el = useRef<HTMLDivElement>(null);
  useEffect(() => { if (begin && past) el.current?.scrollIntoView({ block: 'start' }); }, [begin, !!past]);
  if (!supportsHistory) return null;
  return <div ref={el} className="told"><History past={past} onOpen={open} onMore={more} />{children}<Problem>{error}</Problem></div>;
}

/** The top of a sheet: what it is, how far it is, and what it is about. */
function Head({ frame: { state, scene, members }, id, what, about, children }: { frame: Frame; id: string; what: string; about?: string | undefined; children?: ReactNode }) {
  const view = scene.places.get(id), all = members.get(id) ?? [], later = all.filter((a) => a.mood === 'planned').length;
  return <>
    <div className="row">{children}<small>{what}</small><span className="spring" />{view?.progress && <TaskProgress {...view.progress} />}</div>
    {about && <Long lines={4}>{about}</Long>}
    <Split sessions={all.flatMap((a) => (view?.progress && a.role !== 'worker' ? [] : state.sessions.get(a.key)?.session ?? []))} />
    {later > 0 && <p className="why">{later} not started</p>}
  </>;
}

function TownSheet({ town, frame, history, here, go, look, open, close, change, addTask }: SheetProps & { town: TownPlace }) {
  const acts = useActs(), { state, scene, members } = frame, name = projectOf(town), everyone = useOpenAgents(name);
  const then = (act: () => void) => () => { close(); act(); }, sign = (b: BuildingPlace) => scene.places.get(b.id)?.name ?? b.name, waits = (b: BuildingPlace) => scene.places.get(b.id)?.issues.length ?? 0;
  const buildings = state.campus!.buildings.filter((b) => b.town === town.id && !b.closed).sort(byName(sign)).sort((a, b) => waits(b) - waits(a) || Number(!a.prefix) - Number(!b.prefix));
  const waiting = (members.get(town.id) ?? []).filter((a) => a.needs).sort((a, b) => urgency(a) - urgency(b));
  return (
    <Dialog title={scene.places.get(town.id)?.name ?? name} onClose={close}>
      <Head frame={frame} id={town.id} what={town.hidden ? 'Hidden from the campus' : 'Project'}><button className="link" onClick={() => look(theMap)}>{icons.back}All projects</button></Head>
      <div className="buttons small">
        <button className="primary" onClick={then(() => addTask(town.project))}>{icons.plus}New task</button>
        <button onClick={then(() => acts.launch({ project: town.project }))}>{icons.addAgent}New agent</button>
        {everyone.length > 0 && <button onClick={then(() => acts.write([`project:${name}`]))}>{icons.write}Write to everyone</button>}
        {!town.hidden && here.place !== town.id && <button onClick={() => go({ kind: 'town', id: town.id })}>{icons.map}Jump there</button>}
        {!town.hidden && <button onClick={() => change(town.id)}>{icons.settings}Customise</button>}
        <Hide change={change} id={town.id} />
      </div>
      {town.project && <Summary whole of={{ project: town.project }} brief={projectBrief(town.project, state.briefs)} about={everyone} />}
      <ul className="destinations">
        {waiting.map((a) => <Person key={a.key} a={a} open={open}>{!town.hidden && !buildings.some((b) => b.hidden && members.get(b.id)?.includes(a)) && <button aria-label={`Jump to ${label(a)}`} onClick={() => go({ kind: 'agent', key: a.key })}>Jump</button>}</Person>)}
        {buildings.map((b) => (
          <Line key={b.id} icon={icons.frame} name={sign(b)} about={[b.hidden ? 'Hidden' : '', b.prefix, tally(scene.places.get(b.id)?.counts ?? {}) || (b.prefix ? 'Nobody there yet' : 'For who directs this project')].filter(Boolean).join(' · ')} onOpen={() => look(b.id)}>
            {!town.hidden && !b.hidden && <button aria-label={`Jump to ${sign(b)}`} onClick={() => go({ kind: 'building', id: b.id })}>Jump</button>}
          </Line>
        ))}
      </ul>
      {town.project && <Happened of={{ project: town.project }} all={everyone} begin={history} open={close} />}
    </Dialog>
  );
}

function BuildingSheet({ b, frame, history, here, go, look, open, close, change, addAgent }: SheetProps & { b: BuildingPlace }) {
  const acts = useActs(), { state, scene, members } = frame, { towns, desks } = state.campus!, town = towns.find((t) => t.id === b.town), name = town ? projectOf(town) : '';
  const then = (act: () => void) => () => { close(); act(); }, task = b.prefix ? state.tasks.find((t) => t.project === town?.project && t.prefix === b.prefix) : undefined;
  const all = members.get(b.id) ?? [], who = all.toSorted((x, y) => urgency(x) - urgency(y)), away = !!(town?.hidden || b.hidden), standing = scene.places.get(b.id)?.standing ?? 0;
  const seated = new Set(desks.filter((d) => d.building === b.id).map((d) => d.agent)), room = seated.size < sizes[b.size]!, directs = !b.prefix && (!town || !!town.project);
  const sign = scene.places.get(b.id)?.name ?? b.name, on = all.flatMap((a) => state.sessions.get(a.key)?.session ?? []);
  return (
    <Dialog title={sign} heading={task && <Name value={task.name} what="the task" onSave={(to) => renameTask(task.project, task.name, to, b)} />} onClose={close}>
      <Head frame={frame} id={b.id} what={b.prefix ? [b.prefix, task && sign !== task.name ? `“${sign}” on its sign` : '', away ? 'Hidden from the campus' : ''].filter(Boolean).join(' · ') : town ? 'For the whole project' : 'For all projects'} about={task?.about}>
        <button className="link" onClick={() => look(b.town)}>{icons.back}<span>{town ? scene.places.get(town.id)?.name ?? name : 'All projects'}</span></button>
      </Head>
      {directs && <p className="why">Orchestrators {town ? 'of this project' : 'for all projects'} sit here, and whoever answers the message bar about {town ? 'it' : 'them'}.</p>}
      <div className="buttons small">
        <button className="primary" onClick={then(() => addAgent(b.id))}>{icons.addAgent}{directs ? 'Start an orchestrator' : 'New agent'}</button>
        {task && who.length > 0 && <button onClick={then(() => acts.write([taskTarget(name, task.name)]))}>{icons.write}Write to everyone</button>}
        {task && <button onClick={then(() => acts.task({ project: task.project, name: task.name }))}>{icons.more}Edit task</button>}
        {!away && here.building !== b.id && <button onClick={() => go({ kind: 'building', id: b.id })}>{icons.map}Jump there</button>}
        {!away && <button onClick={() => change(b.id)}>{icons.settings}Customise</button>}
        {task && <Hide change={change} id={b.id} />}
      </div>
      {task && <Summary whole of={{ project: task.project, task: task.name }} brief={taskBrief(state, task.project, task.name)} about={on} />}
      {standing > 0 && <p className="why">{standing} {standing === 1 ? 'has' : 'have'} no desk, because the largest building has {sizes.at(-1)}. They work like the others.</p>}
      <ul className="destinations">
        {who.map((a) => <Person key={a.key} a={a} open={open}>
          {!away && room && seated.has(a.key) && <button aria-label={`Move ${label(a)} to another desk`} title="Give it another desk in this building" onClick={() => change(b.id, { mover: a.key })}>Move</button>}
          {!away && seated.has(a.key) && <button aria-label={`Jump to ${label(a)}`} onClick={() => go({ kind: 'agent', key: a.key })}>Jump</button>}
        </Person>)}
      </ul>
      {!who.length && <p className="why">Nobody is here yet.</p>}
      {task && <Happened of={{ project: task.project, task: task.name }} all={on} begin={history} open={close}>
        <p className="why">What was committed stands in the history of <button className="link" onClick={() => look(b.town, true)}>{name}</button>.</p>
      </Happened>}
    </Dialog>
  );
}
