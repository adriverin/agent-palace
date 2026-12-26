import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Problem, useActs, useStore } from './bits.tsx';
import { useCommands } from './commands.tsx';
import { connection } from './connection.ts';
import { Avatar, Hub, icons } from './icons.tsx';
import { byTask, delivery, groups, receivers, targetName, taskTarget, visible, type Item, type Target } from './model.ts';
import { setDraft } from './panel.tsx';

const nameOf = (i: Item) => i.session.name || 'Untitled';
const list = (names: string[]) => (names.length > 3 ? `${names.slice(0, 2).join(', ')} and ${names.length - 2} more` : names.join(', '));

/** Writes to one agent, to several, or to the orchestrator, from anywhere on the page. */
export function Dock({ to, onTo, focus }: { to: Target[]; /** Null: whoever is the default. */ onTo: (t: Target[] | null) => void; /** Goes up each time the field should take the focus. */ focus: number }) {
  const { sessions, tasks } = useStore(), { open, lead } = useActs();
  const [text, setText] = useState('');
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState('');
  const [problem, setProblem] = useState('');
  const field = useRef<HTMLTextAreaElement>(null), box = useRef<HTMLFormElement>(null);

  const items = [...sessions.values()], open_ = items.filter((i) => visible(i.session, 'open', '')), leads = open_.filter((i) => i.session.directs !== null);
  const chosen = receivers(to, items), all = chosen.map((i) => ({ item: i, d: delivery(i) })), ready = all.filter((x) => x.d.how !== 'no'), not = all.flatMap((x) => (x.d.how === 'no' ? [{ item: x.item, ...x.d }] : []));
  const group = to.length === 1 && targetName(to[0]!);
  const title = group || (chosen.length ? list(chosen.map(nameOf)) : 'Send to…');

  const commands = useCommands({ of: all.length === 1 && all[0]!.d.how === 'send' ? { key: chosen[0]!.session.key } : null, text, setText, field });

  /** What was said about the last message is not true of other receivers. */
  const change = (t: Target[]) => { setSent(''); setProblem(''); onTo(t); };
  useEffect(() => { if (focus) { setSent(''); setProblem(''); field.current?.focus(); } }, [focus]);
  useEffect(() => { if (field.current) { field.current.style.height = 'auto'; field.current.style.height = `${Math.min(field.current.scrollHeight, 180)}px`; } }, [text]);
  useEffect(() => {
    if (!picking) return;
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setPicking(false);
    addEventListener('pointerdown', away);
    return () => removeEventListener('pointerdown', away);
  }, [picking]);
  useEffect(() => {
    if (!sent) return;
    const t = setTimeout(() => setSent(''), 6000);
    return () => clearTimeout(t);
  }, [sent]);

  const send = async (e?: FormEvent) => {
    e?.preventDefault();
    if (busy || !text.trim()) return;
    if (!chosen.length) return setPicking(true);
    if (!ready.length) return;
    setBusy(true);
    setProblem('');
    const failed: { key: string; line: string }[] = [];
    await Promise.all(ready.map(async ({ item: { session: s }, d }) => {
      try {
        const [r] = s.requests;
        if (d.how === 'answer') await connection.call('respond', { key: s.key, requestId: r!.id, answer: { type: 'answers', answers: { [r!.questions![0]!.id]: [text.trim()] } } });
        else await connection.call('send', { key: s.key, text });
      } catch (x) {
        failed.push({ key: s.key, line: `${s.name || 'Untitled'}: ${(x as Error).message}` });
      }
    }));
    setBusy(false);
    const went = ready.filter((r) => !failed.some((f) => f.key === r.item.session.key));
    setSent(went.length ? `Sent to ${list(went.map((r) => nameOf(r.item)))}` : '');
    // Once is meant for all of them; the next message rarely is.
    if (!failed.length && chosen.length > 1) onTo(null);
    if (!failed.length) return setText((now) => (now === text ? '' : now)); // the next one may have been begun
    // The text stays for those that did not get it, and only for them.
    setProblem(failed.map((f) => f.line).join('\n'));
    onTo(failed.map((f) => f.key));
  };
  const only = (t: Target) => { change([t]); setPicking(false); field.current?.focus(); };
  const row = (t: Target, label: string, icon: React.ReactNode, note = '') => (
    <li key={t}>
      <button type="button" aria-label={note ? `${label}, ${note}` : label} onClick={() => only(t)}>{icon}<span>{label}{note && <small>{note}</small>}</span></button>
      <input type="checkbox" aria-label={`Also ${label}`} title="Write to several" checked={to.includes(t)} onChange={(e) => change(e.target.checked ? [...to, t] : to.filter((x) => x !== t))} />
    </li>
  );
  const open1 = not.length === 1 && chosen.length === 1 && not[0]!.ask ? chosen[0]! : null;
  return (
    <form className="dock" ref={box} aria-label="Message agents" onSubmit={(e) => void send(e)}
      onKeyDown={(e) => { if (e.key !== 'Escape' || !(picking || document.activeElement === field.current)) return; e.stopPropagation(); if (picking) setPicking(false); else field.current?.blur(); }}>
      {picking && (
        <div className="picker">
          <ul aria-label="Orchestrators">
            {leads.map((i) => row(i.session.key, nameOf(i), <Avatar session={i.session} size={26} />, i.session.directs ? `Directs ${i.session.directs}` : 'Directs all projects'))}
            {!leads.length && <li><button type="button" onClick={() => { setPicking(false); lead(text.trim() ? { prompt: text } : {}); }}><Hub size={26} /><span>Start an orchestrator<small>One agent that directs the others for you</small></span></button></li>}
          </ul>
          {groups(open_.filter((i) => i.session.directs === null)).map((g) => (
            <ul key={g.project} aria-label={g.project}>
              {row(`project:${g.project}`, `Everyone in ${g.project}`, <span className="many">{g.items.length}</span>)}
              {byTask(g.project, g.items, tasks, [], false).filter((t) => t.name && t.items.length > 1).map((t) => row(taskTarget(g.project, t.name), targetName(taskTarget(g.project, t.name)), <span className="many">{t.items.length}</span>))}
              {g.items.map((i) => { const d = delivery(i); return row(i.session.key, nameOf(i), <Avatar session={i.session} size={26} />, d.how === 'no' ? d.why : ''); })}
            </ul>
          ))}
          <ul aria-label="All projects">{row('all', 'Everyone', <span className="many">{open_.length - leads.length}</span>)}</ul>
        </div>
      )}
      {!picking && commands.items}
      {(problem || sent || (chosen.length > 0 && not.length > 0)) && (
        <div className="dock-note" role="status">
          {sent && <p className="sent">{icons.check}{sent}</p>}
          <Problem>{problem}</Problem>
          {!sent && !problem && not.length > 0 && <p>{chosen.length > 1 ? `Reaches ${ready.length} of ${chosen.length}. Not ${list(not.map((n) => `${nameOf(n.item)} (${n.why})`))}.` : `${nameOf(not[0]!.item)} ${not[0]!.why}.`}</p>}
          {open1 && <button type="button" onClick={() => { setDraft(open1.session.key, text); setText(''); onTo(null); open(open1.session.key); }}>Open it</button>}
        </div>
      )}
      <div className="dock-row">
        <button type="button" className="to" aria-haspopup="true" aria-expanded={picking} onClick={() => setPicking(!picking)} aria-label={`To: ${title}`}>
          {chosen.length === 1 && !group ? <Avatar session={chosen[0]!.session} size={24} /> : <span className="many">{chosen.length || icons.plus}</span>}<span className="to-name">{title}</span>{icons.down}
        </button>
        <textarea ref={field} rows={1} aria-label="Message" {...commands.props} value={text} onChange={(e) => { setText(e.target.value); setSent(''); }}
          placeholder={all.length === 1 && all[0]!.d.how === 'answer' ? 'Answer its question' : chosen.length === 1 && chosen[0]!.session.directs !== null ? 'Tell it what you want done' : 'Write a message'}
          onKeyDown={(e) => { if (!commands.onKeyDown(e) && e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); } }} />
        {!text && <kbd aria-hidden="true">⌘K</kbd>}
        <button className="send" aria-label="Send the message" disabled={busy || !text.trim() || (chosen.length > 0 && !ready.length)}>{icons.up}</button>
      </div>
    </form>
  );
}
