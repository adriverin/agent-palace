import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { Session } from '@acc/core';
import { clearing, clears } from '@acc/core/finished';
import { AttachButton, AttachMore, Chips, moveFiles, useFiles } from './attach.tsx';
import { Code, IconButton, Problem, useActs, useCode, useStore } from './bits.tsx';
import { clearable } from './clear.tsx';
import { useCommands } from './commands.tsx';
import { CallError, connection } from './connection.ts';
import { useAgent } from './dialogs.tsx';
import { EnginePicker, keepEngine, lastEngine, type Engine } from './engine.tsx';
import { Avatar, Bubble, Hub, icons } from './icons.tsx';
import { byTask, chatOf, chatScope, chatTarget, delivery, groups, isLead, isWorker, receivers, targetName, taskTarget, visible, type Item, type Target } from './model.ts';
import { draftOf, setDraft } from './drafts.ts';
import { Talk, talkName } from './talk.tsx';

const nameOf = (i: Item) => i.session.name || 'Untitled';
const list = (names: string[]) => (names.length > 3 ? `${names.slice(0, 2).join(', ')} and ${names.length - 2} more` : names.join(', '));

const noFiles = 'It waits for an answer, and an answer cannot have files. Send them with the message after it.';

interface Props {
  to: Target[];
  /** Null: whoever is the default. */
  onTo: (t: Target[] | null) => void;
  /** Goes up each time the field should take the focus. */
  focus: number;
  /** The project in view, by its stored name, or '' for all. */
  scope: string;
  /** Whether the conversation about the project is unfolded. */
  talk: boolean;
  onTalk: (open: boolean) => void;
  /** The message was sent or deleted. */
  onEmpty?: () => void;
  /** The agent whose conversation is open at the side. */
  aside: string | null;
}

/** Talks about the project in view, or writes to one agent, to several, or to an orchestrator, from anywhere on the page. */
export function Dock({ to, onTo, focus, scope, talk, onTalk, onEmpty, aside }: Props) {
  const { sessions, tasks, adapters, supportsChat } = useStore(), { open, lead } = useActs(), code = useCode();
  const [text, setText] = useState(() => draftOf('dock'));
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState('');
  const [problem, setProblem] = useState('');
  const field = useRef<HTMLTextAreaElement>(null), box = useRef<HTMLFormElement>(null), area = useRef<HTMLDivElement>(null);
  const files = useFiles('dock', box), [adding, setAdding] = useState(false), nothing = !text.trim() && !files.list.length;
  useEffect(() => { setDraft('dock', text); if (!text && !files.list.length) onEmpty?.(); }, [text, files.list.length]);
  const [agent, setAgent] = useAgent();
  /** What the user chose for this conversation, or, without a key, for the one that begins next. */
  const [wanted, setWanted] = useState<(Engine & { for: string }) | null>(null);
  /** The bar is or was in use, so it should know the names of the models. */
  const [near, setNear] = useState(false);
  /** The first message about a project, until there is an agent that has it. */
  const [asked, setAsked] = useState('');
  /** A message that can only be sent if the user agrees to this. */
  const [unsure, setUnsure] = useState<{ message: string; note: string; clear?: string } | null>(null);

  const items = [...sessions.values()], open_ = items.filter((i) => visible(i.session, 'open', '')), leads = open_.filter(isLead), workers = open_.filter(isWorker);
  const about = chatScope(to), chat = about === null ? undefined : chatOf(about, items);
  const chosen = about === null ? receivers(to, items) : chat ? [chat] : [], all = chosen.map((i) => ({ item: i, d: delivery(i) })), ready = all.filter((x) => x.d.how !== 'no'), not = all.flatMap((x) => (x.d.how === 'no' ? [{ item: x.item, ...x.d }] : []));
  const group = to.length === 1 && targetName(to[0]!);
  // Who answers can be chosen for a conversation about a project; an agent stays itself, but it can change its model.
  const subject = about !== null ? chat?.session : all.length === 1 && all[0]!.d.how === 'send' ? chosen[0]!.session : undefined, pick = wanted?.for === (subject?.key ?? '') ? wanted : null;
  const engine: Engine = pick ?? (subject ? { agent: subject.adapterId, model: '', effort: '' } : lastEngine(agent)), choice = { ...(engine.model ? { model: engine.model } : {}), ...(engine.effort ? { effort: engine.effort } : {}) };
  const can = about === null ? (subject ? [subject.adapterId] : []) : adapters.filter((a) => a.health.ok || a.id === subject?.adapterId).map((a) => a.id);
  const chooseEngine = (e: Engine) => {
    setWanted({ ...e, for: subject?.key ?? '' });
    if (about === null) return;
    // The next conversation begins with the same.
    keepEngine(e);
    setAgent(e.agent);
  };
  // What a decision is needed for is asked when it comes to that. What it waits for stands in the conversation above.
  const barred = about === null ? not : not.filter((n) => !n.ask);
  const title = about !== null ? talkName(about) : group || (chosen.length ? list(chosen.map(nameOf)) : 'Send to…');

  const commands = useCommands({ of: all.length === 1 && all[0]!.d.how === 'send' ? { key: chosen[0]!.session.key } : null, text, setText, field });

  /** What was said about the last message is not true of other receivers. */
  const change = (t: Target[]) => { setSent(''); setProblem(''); setUnsure(null); onTo(t); };
  useEffect(() => { if (focus) { setSent(''); setProblem(''); field.current?.focus(); } }, [focus]);
  useEffect(() => { if (field.current) { field.current.style.height = 'auto'; field.current.style.height = `${Math.min(field.current.scrollHeight, 180)}px`; } }, [text]);
  useEffect(() => {
    if (!picking) return;
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setPicking(false);
    addEventListener('pointerdown', away);
    return () => removeEventListener('pointerdown', away);
  }, [picking]);
  // --- the conversation about a project ---
  const beside = !!chat && chat.session.key === aside, showing = talk && about !== null && !beside, ended = chat?.session.lastTurn?.endedAt ?? 0;
  const [seen, setSeen] = useState(Date.now);
  useEffect(() => { if (showing || beside) setSeen((t) => Math.max(t, ended)); }, [showing, beside, ended]);
  const hint = !chat || showing || beside ? '' : chat.session.requests.length ? 'It waits for your answer.' : ended > seen ? chat.session.said || 'It has answered.' : '';
  // What one could ask is only of use while one is about to.
  const idle = showing && !chat && !asked;
  useEffect(() => {
    if (!idle) return;
    const away = (e: PointerEvent) => !area.current?.contains(e.target as Node) && onTalk(false);
    addEventListener('pointerdown', away);
    return () => removeEventListener('pointerdown', away);
  }, [idle, onTalk]);
  /** For the agent that a message would go to. */
  const askToClear = (s: Session | undefined, message: string) => {
    if (s && clearable(s)) return setUnsure({ message, note: clearing(s), clear: s.key });
    setProblem(!s && about === null ? 'Clear the context of one agent at a time.' : 'Nothing has been said that it could forget.');
  };
  const clear = async (key: string) => {
    setBusy(true);
    await connection.call('clear', { key, confirmed: true }).then(() => { setUnsure(null); setText(''); }, (e: Error) => setProblem(e.message));
    setBusy(false);
  };
  const ask = async (message: string, confirmed = false) => {
    if (busy || files.waits || (!message.trim() && !files.paths.length) || barred.length) return;
    if (clears(message)) return askToClear(chat?.session, message);
    if (chat?.session.requests.length && files.paths.length) return setProblem(noFiles);
    setBusy(true);
    setProblem('');
    setUnsure(null);
    if (!chat) setAsked(message);
    onTalk(true);
    try {
      const [r] = chat?.session.requests ?? [];
      if (r) await connection.call('respond', { key: chat!.session.key, requestId: r.id, answer: { type: 'answers', answers: { [r.questions![0]!.id]: [message.trim()] } } });
      else if (chat && engine.agent !== chat.session.adapterId) await connection.call('continue_with', { key: chat.session.key, adapter: engine.agent, text: message, ...choice, ...files.given() });
      else await connection.call('ask_project', { project: about, text: message, adapter: engine.agent, confirmed, ...choice, ...files.given() });
      files.sent();
      setWanted(null);
      setText((now) => (now === message ? '' : now)); // the next one may have been begun
    } catch (e) {
      if (e instanceof CallError && e.code === 'needs_confirmation') setUnsure({ message, note: e.message });
      else setProblem((e as Error).message);
    }
    setAsked('');
    setBusy(false);
  };

  useEffect(() => {
    if (!sent) return;
    const t = setTimeout(() => setSent(''), 6000);
    return () => clearTimeout(t);
  }, [sent]);

  const send = async (e?: FormEvent) => {
    e?.preventDefault();
    if (busy || nothing || files.waits) return;
    if (about !== null) return ask(text);
    if (!chosen.length) return setPicking(true);
    if (!ready.length) return;
    if (clears(text)) return askToClear(chosen.length === 1 ? chosen[0]!.session : undefined, text);
    if (files.paths.length && ready.some((r) => r.d.how === 'answer')) return setProblem(noFiles);
    setUnsure(null);
    setBusy(true);
    setProblem('');
    const failed: { key: string; line: string }[] = [];
    await Promise.all(ready.map(async ({ item: { session: s }, d }) => {
      try {
        const [r] = s.requests;
        if (d.how === 'answer') await connection.call('respond', { key: s.key, requestId: r!.id, answer: { type: 'answers', answers: { [r!.questions![0]!.id]: [text.trim()] } } });
        else await connection.call('send', { key: s.key, text, ...(s.key === subject?.key ? choice : {}), ...files.given() });
      } catch (x) {
        failed.push({ key: s.key, line: `${s.name || 'Untitled'}: ${(x as Error).message}` });
      }
    }));
    setBusy(false);
    if (!failed.length) setWanted(null);
    const went = ready.filter((r) => !failed.some((f) => f.key === r.item.session.key));
    setSent(went.length ? `Sent to ${list(went.map((r) => nameOf(r.item)))}` : '');
    // Once is meant for all of them; the next message rarely is.
    if (!failed.length && chosen.length > 1) onTo(null);
    if (!failed.length) {
      files.sent();
      return setText((now) => (now === text ? '' : now)); // the next one may have been begun
    }
    // The text stays for those that did not get it, and only for them.
    setProblem(failed.map((f) => f.line).join('\n'));
    onTo(failed.map((f) => f.key));
  };
  const only = (t: Target) => { change([t]); setPicking(false); field.current?.focus(); };
  const row = (t: Target, label: string, icon: React.ReactNode, note = '') => (
    <li key={t}>
      <button type="button" aria-label={note ? `${label}, ${note}` : label} onClick={() => only(t)}>{icon}<span>{label}{note && <small>{note}</small>}</span></button>
      <input type="checkbox" aria-label={`Also ${label}`} title="Write to several" checked={to.includes(t)} onChange={(e) => change(e.target.checked ? [...(about === null ? to : []), t] : to.filter((x) => x !== t))} />
    </li>
  );
  const talkRow = (project: string) => (
    <li key={chatTarget(project)}><button type="button" aria-current={about === project} onClick={() => only(chatTarget(project))}><Bubble size={26} /><span>{talkName(project)}<small>{project ? 'Ask about the project as a whole' : 'Ask about everything that goes on'}</small></span></button></li>
  );
  const open1 = about === null && not.length === 1 && chosen.length === 1 && not[0]!.ask ? chosen[0]! : null;
  return (
    <div className="dock-area" ref={area} onKeyDown={(e) => {
      if (e.key !== 'Escape' || !(picking || showing || document.activeElement === field.current)) return;
      e.stopPropagation();
      if (picking) setPicking(false);
      else if (showing) onTalk(false);
      else field.current?.blur();
    }}>
    {showing && <Talk project={about} item={chat} asked={asked} agent={engine.agent} onAsk={(q) => void ask(q)} onClose={() => onTalk(false)} />}
    <form className="dock" ref={box} aria-label="Message agents" {...files.props} onSubmit={(e) => void send(e)}>
      {picking && (
        <div className="picker">
          {supportsChat && <ul aria-label="Projects as a whole">{[...new Set([scope, ''])].map(talkRow)}</ul>}
          <ul aria-label="Orchestrators">
            {leads.map((i) => row(i.session.key, nameOf(i), <Avatar session={i.session} size={26} />, i.session.directs ? `Directs ${i.session.directs}` : 'Directs all projects'))}
            {!leads.length && <li><button type="button" onClick={() => { setPicking(false); lead(text.trim() ? { prompt: text } : {}); }}><Hub size={26} /><span>Start an orchestrator<small>One agent that directs the others for you</small></span></button></li>}
          </ul>
          {groups(workers).map((g) => (
            <ul key={g.project} aria-label={g.project}>
              {row(`project:${g.project}`, `Everyone in ${g.project}`, <span className="many">{g.items.length}</span>)}
              {byTask(g.project, g.items, tasks, [], false).filter((t) => t.name && t.items.length > 1).map((t) => row(taskTarget(g.project, t.name), targetName(taskTarget(g.project, t.name)), <span className="many">{t.items.length}</span>))}
              {g.items.map((i) => { const d = delivery(i); return row(i.session.key, nameOf(i), <Avatar session={i.session} size={26} />, [code(i.session), d.how === 'no' ? d.why : ''].filter(Boolean).join(' · ')); })}
            </ul>
          ))}
          <ul aria-label="All projects">{row('all', 'Everyone', <span className="many">{workers.length}</span>)}</ul>
        </div>
      )}
      {!picking && commands.items}
      {(problem || sent || unsure || hint || (about === null && chosen.length > 0 && barred.length > 0)) && (
        <div className="dock-note" role="status">
          {sent && <p className="sent">{icons.check}{sent}</p>}
          <Problem>{problem}</Problem>
          {unsure && <><p>{unsure.note}</p><button type="button" onClick={() => setUnsure(null)}>Cancel</button><button type="button" disabled={busy} onClick={() => void (unsure.clear ? clear(unsure.clear) : ask(unsure.message, true))}>{unsure.clear ? 'Clear context' : 'Go on here'}</button></>}
          {hint && !unsure && !problem && <><p className="of">{hint}</p><button type="button" onClick={() => onTalk(true)}>Show</button></>}
          {!sent && !problem && about === null && barred.length > 0 && <p>{chosen.length > 1 ? `Reaches ${ready.length} of ${chosen.length}. Not ${list(barred.map((n) => `${nameOf(n.item)} (${n.why})`))}.` : `${nameOf(barred[0]!.item)} ${barred[0]!.why}.`}</p>}
          {open1 && <button type="button" onClick={() => { setDraft(open1.session.key, text); moveFiles('dock', open1.session.key); setText(''); onTo(null); open(open1.session.key); }}>Open it</button>}
        </div>
      )}
      <div className="dock-row choices">
        <button type="button" className="to" aria-haspopup="true" aria-expanded={picking} onClick={() => setPicking(!picking)} aria-label={`To: ${title}`}>
          {about !== null ? (chat ? <Avatar session={chat.session} size={24} /> : <Bubble size={24} />) : chosen.length === 1 && !group ? <Avatar session={chosen[0]!.session} size={24} /> : <span className="many">{chosen.length || icons.plus}</span>}{about === null && chosen.length === 1 && !group && <Code>{code(chosen[0]!.session)}</Code>}<span className="to-name">{title}</span>{icons.down}
        </button>
        {can.length > 0 && <EnginePicker session={subject} agents={can} value={engine} near={near} onChoose={chooseEngine} />}
        <span className="spring" />
        {chat && !beside && <IconButton className="fold" label={showing ? 'Fold the conversation' : 'Show the conversation'} aria-expanded={showing} onClick={() => onTalk(!showing)}>{icons.down}</IconButton>}
      </div>
      <Chips files={files} />
      {adding && <AttachMore files={files} cwd={chosen.length === 1 ? chosen[0]!.session.cwd : ''} onClose={() => { setAdding(false); field.current?.focus(); }} />}
      <div className="dock-row">
        <AttachButton open={adding} onOpen={setAdding} />
        <textarea ref={field} rows={1} aria-label="Message" {...commands.props} value={text} onFocus={() => { setNear(true); if (about !== null && !chat) onTalk(true); }} onChange={(e) => { setText(e.target.value); setSent(''); }}
          placeholder={all.length === 1 && all[0]!.d.how === 'answer' ? 'Answer its question' : about !== null ? `Ask about ${about || 'all projects'}` : chosen.length === 1 && chosen[0]!.session.directs !== null ? 'Tell it what you want done' : 'Write a message'}
          onKeyDown={(e) => { if (!commands.onKeyDown(e) && e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); } }} />
        {!text && <kbd aria-hidden="true">⌘K</kbd>}
        <button className="send" aria-label="Send the message" disabled={busy || nothing || files.waits || (about === null ? chosen.length > 0 && !ready.length : barred.length > 0)}>{icons.up}</button>
      </div>
    </form>
    </div>
  );
}
