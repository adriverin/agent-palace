// What stands on the card beside an agent, a building or a town: how it stands, and what one can do about it. It reads the
// state of the page and makes the calls that the cards and panels of the dashboard make. There is no other way to do anything here.
import { useEffect, useState, type ReactNode } from 'react';
import type { AgentView, Counts } from '@acc/campus/scene';
import type { BuildingPlace, TownPlace } from '@acc/campus/world';
import type { Session, TaskState } from '@acc/core';
import { atWork } from '@acc/core/finished';
import type { Brief, Planned, ProjectBrief } from '@acc/daemon/hub';
import { Code, IconButton, Problem, StepsBar, Summarise, useAction, useActs, useNow, useStore } from './bits.tsx';
import { counted, details, kindFor, label } from './campus-lookup.ts';
import { Long, Name, renameTask } from './campus-name.tsx';
import type { Aim } from './campus-hover.tsx';
import { connection } from './connection.ts';
import { Avatar, icons, Kind, Sign } from './icons.tsx';
import { Entry } from './inbox.tsx';
import { ago, agentName, before, briefOf, compose, delivery, goal, goOn, inWords, modelName, onBoard, outdated, plainStep, plannedRule, progress, projectBrief, projectOf, shortName, standing, taskBrief, workOn, type Item } from './model.ts';
import { urgency, type Frame } from './scene.ts';
import { Ahead } from './story.tsx';
import { TaskProgress } from './subtasks.tsx';

export interface CardProps {
  target: Aim;
  frame: Frame;
  /** Opened with a finger, which cannot just move away. */
  finger: boolean;
  close: () => void;
  /** Opens the panel of an agent, the sheet of a place, or goes there. */
  open: (agent: string) => void;
  look: (id: string, history?: boolean) => void;
  enter: (town: string) => void;
  addTask: (project: string) => void;
  addAgent: (building: string) => void;
  /** This agent was marked as done here. As it was before. */
  onDone: (was: Session) => void;
}

export function HoverCard(p: CardProps) {
  const { target: t } = p, state = useStore();
  if (t.kind === 'agent') {
    // The same card goes on when the agent starts.
    const key = state.planned.has(t.key) ? t.key : connection.became.get(t.key) ?? t.key, planned = state.planned.get(key), item = state.sessions.get(key);
    return planned ? <PlannedAgent planned={planned} {...p} /> : item ? <Agent item={item} {...p} /> : <Gone {...p} />;
  }
  const { towns, buildings } = state.campus!, town = towns.find((x) => x.id === t.id), b = buildings.find((x) => x.id === t.id);
  return town ? <Town town={town} {...p} /> : b ? <Building b={b} {...p} /> : <Gone {...p} />;
}
const Gone = ({ close }: CardProps) => { useEffect(close, []); return null; };

/** The frame of each card. `foot`: the buttons, always in sight. */
function Card({ sign, name, title, state, finger, close, children, foot, error }: { sign: ReactNode; name: string; title: ReactNode; state?: ReactNode; finger: boolean; close: () => void; children: ReactNode; foot: ReactNode; error?: ReactNode }) {
  return (
    <section aria-label={`About ${name}`}>
      <header>{sign}<div className="who">{title}{state}</div>{finger && <IconButton label="Close" onClick={close}>{icons.close}</IconButton>}</header>
      <div className="body">{children}</div>
      {error}
      <footer className="buttons small">{foot}</footer>
    </section>
  );
}
const Fact = ({ name, note, children }: { name: string; note?: ReactNode; children: ReactNode }) => <div className="fact"><h4>{name}{note && <small>{note}</small>}</h4>{children}</div>;
/** How many are in which state, in words and with the signs of the picture. */
export const Tally = ({ counts }: { counts: Counts }) => <p className="legend">{counted(counts).map(({ kind, says }) => <span key={kind}><Sign tone={kind} size={15} />{says}</span>)}</p>;

/** So long "Undo" stays when the pointer has left. */
export const regret = 6000;
/** Marks sessions as done, and can take that back: each then has the state that it had. */
function useDone() {
  const act = useAction(), [was, setWas] = useState<{ key: string; state: TaskState }[] | null>(null), [fresh, setFresh] = useState(false);
  useEffect(() => {
    if (!fresh) return;
    const t = setTimeout(() => setFresh(false), regret);
    return () => clearTimeout(t);
  }, [fresh]);
  const set = (all: { key: string; state: TaskState }[]) => act.run(async () => { for (const { key, state } of all) await connection.call('edit', { key, taskState: state }); });
  return {
    ...act, was, fresh,
    done: (all: Session[]) => { const old = all.map((s) => ({ key: s.key, state: s.taskState })); void set(old.map(({ key }) => ({ key, state: 'done' }))).then((ok) => { if (ok) { setWas(old); setFresh(true); } }); },
    undo: () => void set(was!).then((ok) => { if (ok) setWas(null); }),
  };
}

function Agent({ item, finger, close, open, onDone }: CardProps & { item: Item }) {
  const { session: s, can } = item, state = useStore(), now = useNow(), acts = useActs(), { run, busy, error, setError } = useAction(), [marked, setMarked] = useState(false);
  const at = standing(s, state, now), brief = briefOf(s, state.briefs), steps = progress(s), name = s.name || 'Untitled', working = s.connection === 'live' && s.execution === 'working';
  const call = (method: string, params: object = {}) => () => void run(() => connection.call(method, { key: s.key, ...params }));
  // The card goes, so that the pointer is free for the next agent. In an effect, because by then another card can be open, and that one stays.
  useEffect(() => { if (marked) close(); }, [marked]);
  const done = () => void run(() => connection.call('edit', { key: s.key, taskState: 'done' })).then((ok) => { if (ok) { onDone(s); setMarked(true); } });
  // What waits for the user, exactly as under Notifications: with all that would be allowed. What comes after it has a card of its own.
  const asks = [...state.inbox.values()].filter((i) => i.sessionKey === s.key && i.kind !== 'finished' && i.kind !== 'next').sort((a, b) => a.openedAt - b.openedAt);
  const running = s.connection === 'live' && ['working', 'waiting_permission', 'waiting_input'].includes(s.execution) && s.evidence === 'observed';
  const over = s.taskState === 'done', stopped = !running && !over && !s.question && s.prompt && ['fail', 'need', 'idle', 'off'].includes(at.kind) && compose(item).mode === 'send';
  const asked = s.prompt || goal(s, onBoard(s.key, state.boards, state.boardTasks), brief), told = brief && (brief.body.text || [brief.body.goal, brief.body.progress].filter(Boolean).join(' '));
  const last = working ? plainStep(s.activity) : s.lastTurn?.error || s.said || plainStep(s.activity), write = delivery(item).how !== 'no' && !over;
  return (
    <Card name={name} finger={finger} close={close} sign={<Avatar session={s} size={34} />} error={<Problem onClose={() => setError('')}>{error}</Problem>}
      title={<div className="row"><Code>{shortName(s, state)}</Code><Name value={name} what="the agent" onSave={(name) => connection.call('edit', { key: s.key, name })} /></div>}
      state={<span className={`status ${at.kind}`} title={at.why}><span>{inWords(at)}</span>{at.time && <span className="time">{at.time}</span>}</span>}
      foot={<>
        {over ? <button disabled={busy} onClick={call('edit', { taskState: 'active' })}>Reopen</button>
          : <button className={at.kind === 'good' ? 'primary' : ''} disabled={busy} onClick={done}>{icons.check}Mark as done</button>}
        {running && can.interrupt.ok && <button disabled={busy} onClick={call('interrupt')}>{icons.stop}Interrupt</button>}
        {stopped && <button disabled={busy} title={`Sends “${goOn}”`} onClick={call('send', { text: goOn })}>{icons.play}Go on</button>}
        {write && <IconButton label={`Write to ${name}`} onClick={() => { close(); acts.write([s.key]); }}>{icons.write}</IconButton>}
        <button onClick={() => { close(); open(s.key); }}>{icons.aside}Open</button>
      </>}>
      <p className="campus-kind">{[s.directs !== null ? (s.chat ? 'Project conversation' : 'Orchestrator') : '', agentName(s.adapterId), modelName([], s.model)].filter(Boolean).join(' · ')}{s.branch && <span className="branch" title={`Branch ${s.branch}`}>{s.branch}</span>}</p>
      {asks.length > 0 && <ul className="asks">{asks.map((i) => <Entry key={i.key} item={i} bare />)}</ul>}
      {asked && <Fact name="Asked"><Long lines={3}>{asked}</Long></Fact>}
      {told && <Fact name="Summary" note={`${ago(now - brief.madeAt)}${outdated(s, brief) ? ', moved on since' : ''}`}><Long lines={4}>{told}</Long></Fact>}
      {steps && <Fact name="Plan" note={`${steps.done} of ${steps.total}`}><StepsBar of={steps} working={working} /><p className="campus-long">{steps.now || 'All steps done'}</p></Fact>}
      {last && last !== asked && !(asks.length && s.question?.text === last) && <Fact name={working ? 'Now' : 'Last'} note={ago(now - s.lastEventAt)}><Long lines={3} className={s.lastTurn?.error === last ? 'failed' : ''}>{last}</Long></Fact>}
    </Card>
  );
}

function PlannedAgent({ planned: p, finger, close, open }: CardProps & { planned: Planned }) {
  const state = useStore(), now = useNow(), { run, busy, error, setError } = useAction(), at = standing(p, state, now), waits = before(p.key, state.links).length > 0;
  // The words and the call of its card on the dashboard. A prompt that came with a file is read first.
  const start = p.state === 'failed' ? 'Try again' : waits && p.state === 'waiting' ? 'Start now' : 'Start';
  const go = () => { if (p.imported) { close(); open(p.key); } else void run(() => connection.call('start_planned', { key: p.key })); };
  return (
    <Card name={p.name} finger={finger} close={close} sign={<Avatar session={p} size={34} />} error={<Problem onClose={() => setError('')}>{error || p.error}</Problem>}
      title={<div className="row"><Code>{shortName(p, state)}</Code><Name value={p.name} what="the agent" onSave={(name) => connection.call('replan', { key: p.key, name })} /></div>}
      state={<span className={`status ${at.kind}`} title={at.why}><span>{inWords(at)}</span></span>}
      foot={<>
        <button className="primary" disabled={busy || p.state === 'starting'} title={p.imported ? 'Read its prompt first' : 'Sends its prompt'} onClick={go}>{icons.play}{p.state === 'starting' ? 'Starting' : start}{p.imported && '…'}</button>
        <button onClick={() => { close(); open(p.key); }}>{icons.aside}Open</button>
      </>}>
      <p className="campus-kind">{[agentName(p.adapterId), modelName([], p.model), waits && p.state !== 'starting' ? `Starts ${plannedRule(p, state.links, state)}` : '', p.imported ? 'Imported' : ''].filter(Boolean).join(' · ')}</p>
      {p.prompt ? <Fact name="Prompt"><Long lines={6}>{p.prompt}</Long></Fact> : <p className="why">No prompt yet.</p>}
    </Card>
  );
}

/** The summary of a task or a project: one line and the longer text, how old it is, and the button to write it. `whole`: with all there is to it, where there is room. */
export function Summary({ of, brief, about, whole = false }: { of: { project: string; task?: string }; brief: Brief<ProjectBrief> | null | undefined; /** Open agents that it is about. */ about: Session[]; whole?: boolean }) {
  const now = useNow(), moved = brief ? about.filter((s) => outdated(s, brief)).length : 0;
  return (
    <Fact name="Summary" note={brief ? `by ${brief.by}, ${ago(now - brief.madeAt)}${moved ? `. ${moved} moved on since` : ''}` : ''}>
      {brief ? <><p className="campus-long"><strong>{brief.body.headline}</strong></p>{brief.body.status && <Long lines={whole ? 7 : 4}>{brief.body.status}</Long>}{whole && <Ahead of={brief.body} />}{whole && brief.body.story && <details><summary>How it got here</summary>{brief.body.story.map((p, n) => <p key={n}>{p}</p>)}</details>}</> : <p className="why">Not written yet.</p>}
      <Summarise of={of} again={!!brief} />
    </Fact>
  );
}

/** Who waits for the user there, and what for. */
function Waiting({ all, open }: { all: AgentView[]; open: (key: string) => void }) {
  const waiting = all.filter((a) => a.needs).sort((a, b) => urgency(a) - urgency(b)), most = 3, [whole, setWhole] = useState(false);
  if (!waiting.length) return null;
  return (
    <Fact name="Waits for you">
      <ul className="campus-waiting">{(whole ? waiting : waiting.slice(0, most)).map((a) => <li key={a.key}><button title={details(a)} onClick={() => open(a.key)}><Sign tone={kindFor(a)} size={18} /><span><strong>{label(a)}</strong><small>{a.line || a.status}</small></span></button></li>)}</ul>
      {waiting.length > most && <button type="button" className="link" aria-expanded={whole} onClick={() => setWhole(!whole)}>{whole ? 'Less' : `${waiting.length - most} more`}</button>}
    </Fact>
  );
}

function Building({ b, frame: { scene, members }, finger, close, open, look, addAgent }: CardProps & { b: BuildingPlace }) {
  const state = useStore(), marks = useDone(), town = state.campus!.towns.find((t) => t.id === b.town), task = b.prefix ? state.tasks.find((t) => t.project === town?.project && t.prefix === b.prefix) : undefined;
  const brief = task && taskBrief(state, task.project, task.name), view = scene.places.get(b.id), all = members.get(b.id) ?? [], sign = view?.name ?? b.name, then = (act: () => void) => () => { close(); act(); };
  const work = task && workOn(task.project, task.name, state.sessions.values(), state.planned.values()), on = work?.items.map((i) => i.session).filter((s) => s.taskState !== 'done') ?? [];
  // As in the dialog of the task: only once nothing in it is still to be started. Whoever is at work would go on, so there is nothing to mark yet.
  const canFinish = on.length > 0 && !work!.planned.length && !on.some(atWork), directs = !b.prefix && (!town || !!town.project);
  return (
    <Card name={sign} finger={finger} close={close} sign={<span className="campus-sign">{icons.frame}</span>} error={<Problem onClose={() => marks.setError('')}>{marks.error}</Problem>}
      title={<div className="row"><Code>{b.prefix}</Code>{task ? <Name value={task.name} what="the task" onSave={(to) => renameTask(task.project, task.name, to, b)} /> : <span className="campus-name"><strong>{sign}</strong></span>}</div>}
      state={<div className="row"><small>{[town ? scene.places.get(town.id)?.name ?? projectOf(town) : 'All projects', task && sign !== task.name ? `“${sign}” on its sign` : ''].filter(Boolean).join(' · ')}</small>{work && work.total > 0 && <TaskProgress {...work} />}</div>}
      foot={<>
        <button onClick={then(() => addAgent(b.id))}>{icons.addAgent}{directs ? 'New orchestrator' : 'New agent'}</button>
        {marks.was ? <button data-stay={marks.fresh ? '' : undefined} disabled={marks.busy} onClick={marks.undo}>Undo</button>
          : canFinish && <button disabled={marks.busy} title="Marks its agents as done" onClick={() => marks.done(on)}>{icons.check}Mark as done</button>}
        <button onClick={then(() => look(b.id, !!task))}>{task ? <>{icons.past}History</> : <>{icons.info}About</>}</button>
      </>}>
      {all.length ? <Tally counts={view?.counts ?? {}} /> : <p className="why">{marks.was ? 'All done.' : 'No agents yet.'}</p>}
      <Waiting all={all} open={(key) => { close(); open(key); }} />
      {task?.about && !brief && <Fact name="Description"><Long lines={3}>{task.about}</Long></Fact>}
      {task && <Summary of={{ project: task.project, task: task.name }} brief={brief} about={on} />}
      {task?.about && brief && <Fact name="Description"><Long lines={2}>{task.about}</Long></Fact>}
      {directs && <p className="why">Orchestrators and the project conversation sit here.</p>}
    </Card>
  );
}

function Town({ town, frame: { scene, members }, finger, close, open, look, enter, addTask }: CardProps & { town: TownPlace }) {
  const state = useStore(), acts = useActs(), view = scene.places.get(town.id), all = members.get(town.id) ?? [], name = projectOf(town), sign = view?.name ?? name, then = (act: () => void) => () => { close(); act(); };
  return (
    <Card name={sign} finger={finger} close={close} sign={<span className="campus-sign">{icons.map}</span>}
      title={<div className="row"><span className="campus-name"><strong>{sign}</strong></span></div>}
      state={<div className="row"><small>{sign === name ? 'Project' : `Project ${name}`}</small>{view?.progress && <TaskProgress {...view.progress} />}</div>}
      foot={<>
        <button className="primary" onClick={then(() => enter(town.id))}>{icons.next}Go in</button>
        <button onClick={then(() => addTask(town.project))}>{icons.plus}New task</button>
        <button onClick={then(() => acts.launch({ project: town.project }))}>{icons.addAgent}New agent</button>
        <IconButton label={`Summary and history of ${sign}`} onClick={then(() => look(town.id, true))}>{icons.past}</IconButton>
      </>}>
      {all.length ? <Tally counts={view?.counts ?? {}} /> : <p className="why">No agents yet.</p>}
      <Waiting all={all} open={(key) => { close(); open(key); }} />
      {town.project && <Summary of={{ project: town.project }} brief={projectBrief(town.project, state.briefs)} about={all.flatMap((a) => state.sessions.get(a.key)?.session ?? [])} />}
    </Card>
  );
}
