// What comes after what, and the lines that say so.
import { useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { isDefault } from '@acc/core/codes';
import type { Planned } from '@acc/daemon/hub';
import { IconButton, Problem, useActs, useAction, useStore } from './bits.tsx';
import { connection } from './connection.ts';
import { Dialog, Switch } from './dialogs.tsx';
import { LongText } from './field.tsx';
import { Avatar, icons, Kind, Sign } from './icons.tsx';
import { endOf, plannedNeeds, plannedStatus, taskKey, visible, type End } from './model.ts';

const reached = { finished: 'has finished', held: 'needs you', open: 'not finished yet' };

interface Waits {
  /** The card that waits, if it is there already. */
  self?: string;
  project: string | undefined;
  /** Its own task. It cannot wait for that. */
  task: string;
  after: string[];
  onAdd: (key: string) => void;
  onRemove: (key: string) => void;
  starts: Planned['starts'];
  onStarts: (starts: Planned['starts']) => void;
  passOn: boolean;
  onPassOn: (on: boolean) => void;
  disabled?: boolean;
  children?: ReactNode;
}
/** What has to finish before an agent starts, and what happens then. */
export function WaitsFor({ self, project, task, after, onAdd, onRemove, starts, onStarts, passOn, onPassOn, disabled = false, children }: Waits) {
  const state = useStore(), { sessions, planned, tasks, settings } = state, name = useId();
  const ends = after.flatMap((k) => endOf(k, state) ?? []), near = (p: string) => project === undefined || p === project;
  /** Those that could be told to decide. One that has yet to start gets the tools then. */
  const deciders = settings.handOver ? ends.filter((e) => planned.has(e.key) || e.sessions.some((s) => sessions.get(s.key)?.can.startNext)) : [];
  const decider = ends.length === 1 ? ends[0]!.name : 'The agent that finishes last';
  const options: [string, { key: string; name: string }[]][] = [
    ['Tasks', tasks.filter((t) => near(t.project) && !isDefault(t) && !(t.project === project && t.name === task.trim())).map((t) => ({ key: taskKey(t.project, t.name), name: t.name }))],
    ['Agents', [...sessions.values()].filter((i) => near(i.session.project) && visible(i.session, 'open', '')).map((i) => ({ key: i.session.key, name: i.session.name || 'Untitled' }))],
    ['Not started', [...planned.values()].filter((p) => near(p.project) && p.key !== self).map((p) => ({ key: p.key, name: p.name }))],
  ];
  const sign = (e: End) => (e.sessions.length === 1 ? <Avatar session={e.sessions[0]!} size={26} /> : planned.has(e.key) ? <Kind id={planned.get(e.key)!.adapterId} /> : <Sign tone={e.state === 'finished' ? 'good' : e.state === 'held' ? 'need' : 'work'} size={26} />);
  return (
    <div className="after">
      {ends.length > 0 && <ul aria-label="It waits for">{ends.map((e) => <li key={e.key}>{sign(e)}<span>{e.name}<small>{e.key.startsWith('task:') ? 'Task, ' : ''}{reached[e.state]}</small></span><IconButton label={`Do not wait for ${e.name}`} disabled={disabled} onClick={() => onRemove(e.key)}>{icons.close}</IconButton></li>)}</ul>}
      <select aria-label="Wait for" value="" disabled={disabled} onChange={(e) => onAdd(e.target.value)}>
        <option value="">{after.length ? 'And also after…' : 'Start it after…'}</option>
        {options.map(([label, all]) => { const left = all.filter((o) => !after.includes(o.key)); return left.length > 0 && <optgroup key={label} label={label}>{left.map((o) => <option key={o.key} value={o.key}>{o.name}</option>)}</optgroup>; })}
      </select>
      {ends.length > 0 && (
        <>
          {children}
          <fieldset className="choice stack">
            <legend>{ends.length === 1 ? 'When it has finished' : 'When all have finished'}</legend>
            <label><input type="radio" name={name} disabled={disabled} checked={starts === 'itself'} onChange={() => onStarts('itself')} />Start by itself</label>
            <label><input type="radio" name={name} disabled={disabled} checked={starts === 'ok'} onChange={() => onStarts('ok')} />Ask me first</label>
            <label className={deciders.length ? '' : 'off'}><input type="radio" name={name} disabled={disabled || !deciders.length} checked={starts === 'agent'} onChange={() => onStarts('agent')} /><span>{decider} decides<small>{deciders.length ? 'It is asked when it has finished, and can leave a note.' : !settings.handOver ? 'Switched off in the settings.' : 'Not possible: it runs in a terminal, or was started before this could be done.'}</small></span></label>
          </fieldset>
          <Switch label="Pass on the result" note={`It is told what ${ends.length === 1 ? ends[0]!.name : 'they'} said last.`} on={passOn} onChange={onPassOn} />
        </>
      )}
    </div>
  );
}

/** In the inbox: something can go on, or could not. */
export function NextButtons({ target, from }: { target: string; from: string }) {
  const { planned, links } = useStore(), { open, then } = useActs();
  const { run, busy, error } = useAction();
  const p = planned.get(target), l = links.find((x) => x.from === from && x.to === target);
  return (
    <>
      <div className="buttons small">
        {/* One from a campus file is read first. Its panel has the button that starts it. */}
        {p && <button className="primary" disabled={busy} onClick={() => (p.imported ? open(target) : void run(() => connection.call('start_planned', { key: target })))}>{p.state === 'failed' ? 'Try again' : 'Start it'}{p.imported && '…'}</button>}
        {p && !p.imported && <button onClick={() => open(target)}>Open it</button>}
        {!p && l && <button className="primary" disabled={busy} onClick={() => void run(() => connection.call('then', { from, to: target, now: true }))}>Try again</button>}
        {!p && l && <button onClick={() => then({ from, to: target })}>Change it</button>}
      </div>
      <Problem>{error}</Problem>
    </>
  );
}

/** For an open agent: what it came after, and what comes after it. */
export function Follow({ of }: { of: string }) {
  const state = useStore(), { links, sessions, planned } = state, { open, launch, then } = useActs();
  const self = endOf(of, state);
  if (!self) return null;
  const came = links.filter((l) => l.kind === 'then' && l.to === of && l.doneAt), next = links.filter((l) => l.kind === 'then' && l.from === of);
  return (
    <div className="follow" role="group" aria-label="Before and after">
      {came.map((l) => { const e = endOf(l.from, state); return e && <button key={l.from} className="link" disabled={!e.sessions.length || l.from.startsWith('task:')} onClick={() => open(l.from)}>After {e.name}</button>; })}
      {next.map((l) => {
        const p = planned.get(l.to), s = sessions.get(l.to)?.session, name = p?.name ?? s?.name ?? '';
        if (!p && !s) return null;
        const note = p ? plannedStatus(p, links, state).label : l.doneAt ? '' : l.error ? 'was not told' : 'gets a prompt';
        return <button key={l.to} className="chip-button" aria-label={`Next: ${name}${note ? `, ${note}` : ''}`} title={note} onClick={() => (p || l.doneAt ? open(l.to) : then({ from: of, to: l.to }))}>{icons.next}{s ? <Avatar session={s} size={20} /> : p && plannedNeeds(p, links) ? <Sign tone="need" size={20} /> : <Kind id={p!.adapterId} size={20} />}<span>{name}</span></button>;
      })}
      <button className="chip-button add" onClick={() => launch({ project: self.project, ...(self.task ? { task: self.task } : {}), after: [of] })}>{icons.plus}<span>What comes next</span></button>
    </div>
  );
}

/** Whether what has been finished already counts. Only asked when there is something. */
export function Count({ ends, now, onNow }: { ends: End[]; now: boolean; onNow: (now: boolean) => void }) {
  const done = ends.filter((e) => e.state === 'finished');
  if (!done.length) return null;
  const all = done.length === ends.length, one = done.length === 1 ? done[0]!.name : 'They';
  return (
    <fieldset className="choice stack">
      <legend>{done.length === 1 ? `${one} has finished already.` : `${done.map((e) => e.name).join(' and ')} have finished already.`}</legend>
      <label><input type="radio" name="count" checked={now} onChange={() => onNow(true)} />{all ? 'Go on right away' : 'That is enough'}</label>
      <label><input type="radio" name="count" checked={!now} onChange={() => onNow(false)} />Wait until {done.length === 1 ? 'it has' : 'they have'} finished something new</label>
    </fieldset>
  );
}

/** A line between two agents that run already: what the second one is told when the first has finished. */
export function ThenSheet({ from, to, onClose }: { from: string; to: string; onClose: () => void }) {
  const state = useStore(), a = endOf(from, state), b = endOf(to, state), was = state.links.find((l) => l.from === from && l.to === to && l.kind === 'then' && !l.doneAt);
  const [prompt, setPrompt] = useState(was?.prompt ?? '');
  const [passOn, setPassOn] = useState(was?.passOn ?? true);
  const [now, setNow] = useState(a?.state === 'finished' && !was);
  const { run, busy, error } = useAction(), { launch } = useActs(), id = useId(), field = useRef<HTMLTextAreaElement>(null);
  if (!a || !b) return null;
  const item = state.sessions.get(to), of = state.sessions.get(from)?.session ?? item?.session;
  // The app does not close a program in a terminal by itself, and some agents cannot be written to at all.
  if (item && !was && !item.can.send.ok && (!item.can.attach.ok || item.can.attach.confirm)) return (
    <Dialog title={`After ${a.name}`} onClose={onClose}>
      <p>{item.can.attach.ok ? <>{b.name} runs in a terminal, so nothing can be sent to it from here. Open it and continue it here first, or plan a new agent for this.</> : <>{b.name} cannot be given a prompt: {item.can.attach.why === 'Already attached.' ? item.can.send.why : item.can.attach.why}</>}</p>
      <div className="buttons end"><button onClick={onClose}>Cancel</button><button className="primary" data-focus onClick={() => launch({ project: of!.project, ...(of!.task ? { task: of!.task } : {}), after: [from] })}>Plan a new agent</button></div>
    </Dialog>
  );
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => { await connection.call('then', { from, to, prompt, passOn, now: now && a.state === 'finished' }); onClose(); });
  };
  return (
    <Dialog title={`After ${a.name}`} onClose={onClose}>
      <form onSubmit={submit}>
        <div className="big"><label htmlFor={id}>What should {b.name} do then?</label><LongText id={id} field={field} rows={4} data-focus="" required placeholder="For example: review what was changed." value={prompt} onChange={(e) => setPrompt(e.target.value)} /></div>
        <Count ends={[a]} now={now} onNow={setNow} />
        <div className="settings"><Switch label="Pass on the result" note={`${b.name} is told what ${a.name} said last.`} on={passOn} onChange={setPassOn} /></div>
        <p className="why">If {b.name} is at work then, the prompt waits until it has finished.</p>
        <Problem>{error || was?.error}</Problem>
        <div className="buttons end">
          {was && <button type="button" disabled={busy} onClick={() => void run(async () => { await connection.call('unlink', { from, to }); onClose(); })}>Remove</button>}
          <span className="spring" />
          <button type="button" onClick={onClose}>Cancel</button><button className="primary" disabled={busy}>{was ? 'Save' : 'Connect'}</button>
        </div>
      </form>
    </Dialog>
  );
}
