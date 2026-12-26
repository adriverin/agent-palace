// What comes after what: planned agents, and the lines that start them.
import { useState, type FormEvent } from 'react';
import type { Planned } from '@acc/daemon/hub';
import { Code, IconButton, Problem, useActs, useAction, useCode, useStore } from './bits.tsx';
import { connection } from './connection.ts';
import { Dialog, Switch } from './dialogs.tsx';
import { Avatar, icons, Kind, Sign } from './icons.tsx';
import { agentName, before, endOf, isPlanned, plannedNeeds, plannedRule, plannedStatus, type End } from './model.ts';

/** Its outline is broken as long as there is no agent behind it. */
export function PlannedCard({ planned: p }: { planned: Planned }) {
  const state = useStore(), { plan } = useActs();
  const { run, busy, error } = useAction();
  const { tone, label } = plannedStatus(p, state.links, state), line = error || p.error, code = useCode()(p), told = p.prompt.trim() === p.name;
  return (
    <article className={`tile planned ${tone === 'idle' ? '' : tone}`}>
      <button className={`card ${told ? 'brief' : ''}`} title="Change it" onClick={() => plan(p.key)}>
        <span className="head">
          <Kind id={p.adapterId} size={36} />
          <span className="who"><span className="state"><Code>{code}</Code><span className={`status ${tone}`}><span>{label}</span></span></span><span className="name">{p.name}</span></span>
        </span>
        {!told && <span className="goal">{p.prompt}</span>}
        {line && <span className="news problem">{line}</span>}
        <span className="meta"><span>{agentName(p.adapterId)}</span>{p.state !== 'starting' && before(p.key, state.links).length > 0 && <span>{plannedRule(p, state.links, state)}</span>}</span>
      </button>
      <span className="acts">
        {p.state !== 'starting' && <IconButton label={`Start ${p.name} now`} disabled={busy} onClick={() => void run(() => connection.call('start_planned', { key: p.key }))}>{icons.play}</IconButton>}
      </span>
    </article>
  );
}

/** In the inbox: something can go on, or could not. */
export function NextButtons({ target, from }: { target: string; from: string }) {
  const { planned, links } = useStore(), { plan, then } = useActs();
  const { run, busy, error } = useAction();
  const p = planned.get(target), l = links.find((x) => x.from === from && x.to === target);
  return (
    <>
      <div className="buttons small">
        {p && <button className="primary" disabled={busy} onClick={() => void run(() => connection.call('start_planned', { key: target }))}>{p.state === 'failed' ? 'Try again' : 'Start it'}</button>}
        {p && <button onClick={() => plan(target)}>Change it</button>}
        {!p && l && <button className="primary" disabled={busy} onClick={() => void run(() => connection.call('then', { from, to: target, now: true }))}>Try again</button>}
        {!p && l && <button onClick={() => then({ from, to: target })}>Change it</button>}
      </div>
      <Problem>{error}</Problem>
    </>
  );
}

/** For an open agent: what it came after, and what comes after it. */
export function Follow({ of }: { of: string }) {
  const state = useStore(), { links, sessions, planned } = state, { open, launch, plan, then } = useActs();
  const self = endOf(of, state);
  if (!self) return null;
  const came = links.filter((l) => l.kind === 'then' && l.to === of && l.doneAt), next = links.filter((l) => l.kind === 'then' && l.from === of);
  const go = (key: string) => (isPlanned(key) ? plan(key) : open(key));
  return (
    <div className="follow" role="group" aria-label="Before and after">
      {came.map((l) => { const e = endOf(l.from, state); return e && <button key={l.from} className="link" disabled={!e.sessions.length || l.from.startsWith('task:')} onClick={() => go(l.from)}>After {e.name}</button>; })}
      {next.map((l) => {
        const p = planned.get(l.to), s = sessions.get(l.to)?.session, name = p?.name ?? s?.name ?? '';
        if (!p && !s) return null;
        const note = p ? plannedStatus(p, links, state).label : l.doneAt ? '' : l.error ? 'was not told' : 'gets a prompt';
        return <button key={l.to} className="chip-button" aria-label={`Next: ${name}${note ? `, ${note}` : ''}`} title={note} onClick={() => (p ? plan(l.to) : l.doneAt ? open(l.to) : then({ from: of, to: l.to }))}>{icons.next}{s ? <Avatar session={s} size={20} /> : p && plannedNeeds(p, links) ? <Sign tone="need" size={20} /> : <Kind id={p!.adapterId} size={20} />}<span>{name}</span></button>;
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
  const { run, busy, error } = useAction(), { launch } = useActs();
  if (!a || !b) return null;
  const item = state.sessions.get(to), of = state.sessions.get(from)?.session ?? item?.session;
  // The app does not close a program in a terminal by itself, and some agents cannot be written to at all.
  if (item && !was && !item.can.send.ok && (!item.can.attach.ok || item.can.attach.confirm)) return (
    <Dialog title={`After ${a.name}`} onClose={onClose}>
      <p>{item.can.attach.ok ? <>{b.name} runs in a terminal, so nothing can be sent to it from here. Open it and continue it here first, or plan a new agent for this.</> : <>{b.name} cannot be given a prompt: {item.can.attach.why === 'Already attached.' ? item.can.send.why : item.can.attach.why}</>}</p>
      <div className="buttons end"><button onClick={onClose}>Cancel</button><button className="primary" autoFocus onClick={() => launch({ project: of!.project, ...(of!.task ? { task: of!.task } : {}), after: [from] })}>Plan a new agent</button></div>
    </Dialog>
  );
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => { await connection.call('then', { from, to, prompt, passOn, now: now && a.state === 'finished' }); onClose(); });
  };
  return (
    <Dialog title={`After ${a.name}`} onClose={onClose}>
      <form onSubmit={submit}>
        <label className="big">What should {b.name} do then?<textarea rows={4} autoFocus required placeholder="For example: review what was changed." value={prompt} onChange={(e) => setPrompt(e.target.value)} /></label>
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
