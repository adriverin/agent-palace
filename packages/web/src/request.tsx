import { useId, useState, type FormEvent, type MouseEvent } from 'react';
import type { AgentRequest, Answer, Question } from '@acc/core';
import { Diff, IconButton, Problem, useAction, useStore } from './bits.tsx';
import { connection } from './connection.ts';
import { icons } from './icons.tsx';

/** The last touch: what it began on, where and when, and how many there were in a row. */
let touch = { on: null as Node | null, x: 0, y: 0, at: -Infinity, count: 0 };
const follow = (e: PointerEvent) => {
  if (!e.isPrimary) return;
  if (e.type === 'pointerup') touch.at = e.pointerType === 'mouse' ? -Infinity : e.timeStamp;
  else if (e.pointerType === 'mouse') touch.at = -Infinity;
  else {
    const again = e.timeStamp - touch.at < 500 && Math.hypot(e.clientX - touch.x, e.clientY - touch.y) < 30;
    touch = { on: e.target as Node, x: e.clientX, y: e.clientY, at: e.timeStamp, count: again ? touch.count + 1 : 1 };
  }
};
// Before anything else hears of it, because a panel may open at once.
for (const type of ['pointerdown', 'pointerup'] as const) addEventListener(type, follow, true);

/**
 * A panel, or the next entry of a list, can come up under the pointer between the two clicks of a
 * double-click. The second would then press a button that nobody has read. The browser goes on
 * counting although the element is another one: `detail` is 2 for that click, 1 again once the time
 * for a double-click has passed or the pointer has moved, and 0 for the keyboard.
 */
function isMeant({ detail, target, timeStamp }: MouseEvent): boolean {
  if (detail > 1) return false;
  if (!detail || timeStamp - touch.at > 1000) return true;
  // A finger is different in two ways. Its click goes to what is there once the finger is up, even if
  // the touch began on something else. And not every browser counts its taps.
  const control = (target as Element).closest('button, label');
  return touch.count < 2 && (!control || control.contains(touch.on));
}
/** For what surrounds buttons that allow, answer, start or remove something: they get only clicks that were meant for them. */
export const meant = {
  onClickCapture: (e: MouseEvent) => {
    if (isMeant(e)) return;
    e.preventDefault();
    e.stopPropagation();
  },
};

/** Something an agent is held up by, with everything needed to decide. */
export function Request({ sessionKey, request: r }: { sessionKey: string; request: AgentRequest }) {
  const { run, busy, error } = useAction();
  const { sessions, adapters } = useStore(), s = sessions.get(sessionKey)?.session;
  const [relaxed, setRelaxed] = useState(false);
  const canRelax = r.kind === 'permission' && s?.attached && s.approvals === 'user' && adapters.find((a) => a.id === s.adapterId)?.canAutomatic;
  const relax = async () => { if (await run(() => connection.call('approvals', { key: sessionKey, to: 'automatic' }))) setRelaxed(true); };
  const inTerminal = s?.attached === false;
  const note = inTerminal && <p className="why">Its terminal asks this too. The first answer counts.</p>;
  const respond = (answer: Answer) => run(() => connection.call('respond', { key: sessionKey, requestId: r.id, answer }));
  const decide = (decision: 'allow' | 'allow_session' | 'deny') => () => void respond({ type: 'decision', decision });
  // Where the agent decides how far this goes, it is called what the agent calls it.
  const always = r.sessionLabel ?? 'Allow this session';
  if (r.kind === 'question') return <><Questions questions={r.questions ?? []} busy={busy} error={error} onAnswer={(answers) => respond({ type: 'answers', answers })} />{note}</>;
  return (
    <div className="request" {...meant}>
      {r.careful && <p className="careful">Look at this one closely before you allow it.</p>}
      {r.command && <pre className="code">{r.command}</pre>}
      {r.detail && (r.files ? <Diff text={r.files.some((f) => r.detail!.includes(f)) ? r.detail : `${r.files.join('\n')}\n${r.detail}`} /> : r.command ? <p className="why">{r.detail}</p> : <pre className="code">{r.detail}</pre>)}
      {/* Said only where it is not the folder that the agent works in anyway. */}
      {r.cwd && r.cwd !== s?.cwd && <p className="where">in {r.cwd}</p>}
      <div className="buttons">
        {r.choices.includes('allow') && <button className={r.careful ? '' : 'primary'} disabled={busy} onClick={decide('allow')}>Allow once</button>}
        {r.choices.includes('allow_session') && <button disabled={busy} onClick={decide('allow_session')}>{always}</button>}
        {r.choices.includes('deny') && <button disabled={busy} onClick={decide('deny')}>Reject</button>}
      </div>
      {r.choices.includes('allow_session') && <p className="why">{r.sessionScope ? <>“{always}” covers: <code>{r.sessionScope}</code></> : r.sessionLabel ? `The agent decides what “${always}” covers. It may last longer than this session.` : `The agent’s own rules decide what “${always}” covers.`}</p>}
      {canRelax && !relaxed && <p><button className="link relax" disabled={busy} onClick={() => void relax()} title="Claude’s auto mode: it checks each step itself and holds back risky ones. You can switch back in the conversation.">Stop asking for routine steps</button></p>}
      {relaxed && <p className="why" role="status">From now on Claude lets routine steps pass. This one still needs you.</p>}
      {note}
      <Problem>{error}</Problem>
    </div>
  );
}

const other = '\u0000other';

export function Questions({ questions, busy, error, onAnswer }: { questions: Question[]; busy: boolean; error: string; onAnswer: (a: Record<string, string[]>) => void }) {
  const [chosen, setChosen] = useState<Record<string, string[]>>({});
  const [only] = questions;
  // The usual case takes one click: one question with one answer.
  const quick = questions.length === 1 && !only!.multiSelect;
  const [text, setText] = useState<Record<string, string>>({});
  const name = useId();
  const answerOf = (q: Question) => {
    const own = text[q.id]?.trim();
    if (!q.options.length) return own ? [own] : [];
    return (chosen[q.id] ?? []).flatMap((c) => (c === other ? (own ? [own] : []) : [c]));
  };
  const pick = (q: Question, label: string, on: boolean) =>
    setChosen((c) => ({ ...c, [q.id]: q.multiSelect ? [...(c[q.id] ?? []).filter((x) => x !== label), ...(on ? [label] : [])] : [label] }));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onAnswer(Object.fromEntries(questions.map((q) => [q.id, answerOf(q)])));
  };
  if (quick) {
    const q = only!, own = text[q.id]?.trim() ?? '';
    return (
      <form className="request" {...meant} onSubmit={(e) => { e.preventDefault(); if (own) onAnswer({ [q.id]: [own] }); }}>
        <fieldset disabled={busy}>
          <legend>{q.text}</legend>
          {q.options.map((o) => <button key={o.label} type="button" className="answer" onClick={() => onAnswer({ [q.id]: [o.label] })}>{o.label}{o.description && <small>{o.description}</small>}</button>)}
          <span className="own">
            <input type="text" aria-label="Your answer" placeholder={q.options.length ? 'Something else' : 'Your answer'} value={text[q.id] ?? ''} onChange={(e) => setText({ [q.id]: e.target.value })} />
            <IconButton className="send" type="submit" label="Answer" disabled={!own}>{icons.up}</IconButton>
          </span>
        </fieldset>
        <Problem>{error}</Problem>
      </form>
    );
  }
  return (
    <form className="request" {...meant} onSubmit={submit}>
      {questions.map((q) => (
        <fieldset key={q.id}>
          <legend>{q.text}</legend>
          {q.options.map((o) => (
            <label key={o.label} className="option">
              <input type={q.multiSelect ? 'checkbox' : 'radio'} name={`${name}${q.id}`} checked={chosen[q.id]?.includes(o.label) ?? false} onChange={(e) => pick(q, o.label, e.target.checked)} />
              <span>{o.label}{o.description && <small>{o.description}</small>}</span>
            </label>
          ))}
          {q.options.length > 0 ? (
            <label className="option">
              <input type={q.multiSelect ? 'checkbox' : 'radio'} name={`${name}${q.id}`} checked={chosen[q.id]?.includes(other) ?? false} onChange={(e) => pick(q, other, e.target.checked)} />
              <input type="text" aria-label="Another answer" placeholder="Another answer" value={text[q.id] ?? ''} onFocus={() => !chosen[q.id]?.includes(other) && pick(q, other, true)} onChange={(e) => setText({ ...text, [q.id]: e.target.value })} />
            </label>
          ) : (
            <input type="text" aria-label="Your answer" placeholder="Your answer" value={text[q.id] ?? ''} onChange={(e) => setText({ ...text, [q.id]: e.target.value })} />
          )}
        </fieldset>
      ))}
      <div className="buttons"><button className="primary" disabled={busy || !questions.every((q) => answerOf(q).length)}>Answer</button></div>
      <Problem>{error}</Problem>
    </form>
  );
}
