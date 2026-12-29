import { useCallback, useEffect, useImperativeHandle, useRef, useState, type ReactNode, type Ref } from 'react';
import type { Session } from '@acc/core';
import { clears } from '@acc/core/finished';
import { clock, usedUp } from '@acc/core/limits';
import { Code, Editable, IconButton, Problem, StatusLine, StepsBar, useActs, useAction, useCode, useNow, useStore } from './bits.tsx';
import { AttachButton, AttachMore, Chips, useFiles } from './attach.tsx';
import { Changes } from './changes.tsx';
import { useCommands } from './commands.tsx';
import { clearable, ClearContext } from './clear.tsx';
import { connection } from './connection.ts';
import { Conversation } from './conversation.tsx';
import { Details } from './details.tsx';
import { draftOf, setDraft } from './drafts.ts';
import { Avatar, icons } from './icons.tsx';
import { shortly } from './limits.tsx';
import { EffortSelect, effortsOf, ModelOptions, useModels } from './models.tsx';
import { agentName, compose, goOn, handing, modelName, progress, successors, type Item } from './model.ts';
import { meant, Request } from './request.tsx';

export type Tab = 'conversation' | 'changes' | 'details';
const tabs: [Tab, string][] = [['conversation', 'Conversation'], ['changes', 'Changes'], ['details', 'Details']];

export function Panel({ item, tab, onTab, onClose, children }: { item: Item; tab: Tab; onTab: (t: Tab) => void; onClose: () => void; /** What changes its width. */ children?: ReactNode }) {
  const { session: s, can } = item;
  const online = useStore().link === 'online', p = progress(s), code = useCode()(s);
  const { run, busy, error } = useAction();
  const call = (method: string, params: object = {}) => () => void run(() => connection.call(method, { key: s.key, ...params }));
  const composer = useRef<{ mention: (place: string) => void }>(null);
  const mention = useCallback((place: string) => composer.current?.mention(place), []);
  const running = s.connection === 'live' && ['working', 'waiting_permission', 'waiting_input'].includes(s.execution) && s.evidence === 'observed';
  return (
    <aside className="panel" aria-label={s.name || 'Untitled'}>
      {children}
      <header>
        <div className="row head">
          <IconButton className="back" label="Back" onClick={onClose}>{icons.back}</IconButton>
          <Avatar session={s} size={40} />
          <span className="who">
            <Editable label="Name" className="title" value={s.name} placeholder="Untitled" onSave={(name) => connection.call('edit', { key: s.key, name })} />
            <span className="state"><Code>{code}</Code><StatusLine session={s} /></span>
          </span>
          {running && can.interrupt.ok && <button className="act" title="Interrupt" disabled={busy} onClick={call('interrupt')}>{icons.stop}<span>Interrupt</span></button>}
          {!s.attached && s.connection === 'live' && can.attach.ok && !can.attach.confirm && <button disabled={busy} onClick={call('attach')} title="See messages and permission requests here as they happen">Join</button>}
          {s.taskState === 'done'
            ? <button disabled={busy} onClick={call('edit', { taskState: 'active' })}>Reopen</button>
            : <button className="act" title="Mark as done" disabled={busy} onClick={call('edit', { taskState: 'done' })}>{icons.check}<span>Mark as done</span></button>}
          <IconButton className="close" label="Close the conversation" title="Close (Esc)" onClick={onClose}>{icons.close}</IconButton>
        </div>
        <div className="row">
          <div className="segments" role="group" aria-label="In this panel">
            {tabs.map(([t, label]) => <button key={t} aria-pressed={tab === t} onClick={() => onTab(t)}>{label}</button>)}
          </div>
          <span className="spring" />
          {p && tab !== 'details' && <button className="at-step" title={p.now || 'All steps done'} onClick={() => onTab('details')}><StepsBar of={p} working={running} />{p.done} of {p.total}<span className="hidden"> steps done</span></button>}
        </div>
        <Problem>{error}</Problem>
      </header>
      {tab === 'changes' ? <Changes session={s} online={online} onMention={mention} /> : tab === 'details' ? <Details key={s.key} session={s} onGone={onClose} /> : <Conversation session={s} online={online} />}
      {s.requests.map((r) => (
        <section key={r.id} className="pinned" aria-label="Request">
          {r.kind !== 'question' && <p className="what">{r.title}</p>}
          <Request sessionKey={s.key} request={r} />
        </section>
      ))}
      <Composer ref={composer} item={item} online={online} onSent={() => tab === 'details' && onTab('conversation')} />
    </aside>
  );
}

function Composer({ item, online, onSent, ref }: { item: Item; online: boolean; onSent: () => void; ref: Ref<{ mention: (place: string) => void }> }) {
  const { session: s } = item, { open } = useActs(), { adapters } = useStore(), now = useNow();
  const c = compose(item), others = s.cwd ? successors(s, adapters, now) : [];
  const [chosen, choose] = useState(''), next = others.find((o) => o.id === chosen), hand = next && handing(s, next);
  // Like another agent, another model is for the next prompt and what follows it.
  const reach = next ? next.id : c.mode === 'off' || c.mode === 'wait' ? '' : s.adapterId, canModel = !!adapters.find((a) => a.id === reach)?.canModel;
  const models = useModels(!canModel ? null : next ? { adapter: next.id } : { key: s.key }), [model, setModel] = useState(''), [effort, setEffort] = useState('');
  /** The model belongs to the conversation, so another account that gets all of it goes on with the same one. */
  const same = !next || next.whole;
  const efforts = effortsOf(models, model || (same ? s.model : '')), kept = same && efforts.levels.includes(s.effort ?? '') ? s.effort : '';
  /** What holds from this prompt on. With another model, some agents would go back to its default, although the list says that the level stays. */
  const engine = () => { const level = efforts.levels.includes(effort) ? effort : model ? kept : ''; return { ...(model ? { model } : {}), ...(level ? { effort: level } : {}) }; };
  const asBefore = () => { setModel(''); setEffort(''); };
  const [text, setText] = useState(() => draftOf(s.key));
  const form = useRef<HTMLFormElement>(null), files = useFiles(s.key, form, '.panel'), [adding, setAdding] = useState(false);
  const [asking, setAsking] = useState(false), [clearing, setClearing] = useState(false);
  const { run, busy, error } = useAction();
  const field = useRef<HTMLTextAreaElement>(null);
  // An agent of another kind gets the prompt with all that was said before, so for it this is text.
  const commands = useCommands({ of: !next ? { key: s.key } : next.whole ? { adapter: next.id, cwd: s.cwd } : null, text, setText, field });
  const plan = (id: string) => shortly(adapters.find((a) => a.id === id)?.usage, now), spent = usedUp(adapters.find((a) => a.id === s.adapterId)?.usage, now);
  const label = (id: string, name: string) => [name, plan(id)].filter(Boolean).join(' · ');
  useEffect(() => setDraft(s.key, text), [text, s.key]);
  useEffect(() => { if (field.current) { field.current.style.height = 'auto'; field.current.style.height = `${Math.min(field.current.scrollHeight, 220)}px`; } }, [text]);

  useImperativeHandle(ref, () => ({
    mention(place) {
      setText((t) => `${t}${t && !/\s$/.test(t) ? ' ' : ''}${place} `);
      field.current?.focus();
    },
  }), []);

  const off = busy || !online || files.waits || (hand ? !hand.ok : c.mode === 'off' || c.mode === 'wait');
  const send = async (confirmed = false) => {
    if (!text.trim() && !files.paths.length) return;
    if (clears(text) && clearable(s)) return setClearing(true);
    if (off) return;
    if (c.mode === 'confirm' && !confirmed) return setAsking(true);
    setAsking(false);
    if (!await run(() => connection.call('send', { key: s.key, text, confirmed, ...engine(), ...files.given() }))) return;
    files.sent();
    setText((now) => (now === text ? '' : now)); // the next one may have been begun
    asBefore();
    onSent();
  };
  const copy = async () => {
    setAsking(false);
    await run(async () => { const { key } = await launchCopy(s, text, { ...(kept ? { effort: kept } : {}), ...engine(), ...files.given() }); files.sent(); open(key); });
    setText('');
  };
  const pass = async () => {
    if (off || !await run(() => connection.call('continue_with', { key: s.key, adapter: next!.id, text: text.trim() || goOn, ...engine(), ...files.given() }))) return;
    files.sent();
    setText((now) => (now === text ? '' : now));
    choose('');
    asBefore();
    onSent();
  };
  const go = () => void (next ? pass() : c.mode === 'copy' && !clears(text) ? (text.trim() || files.paths.length) && !off && copy() : send());
  return (
    <form className="composer" ref={form} {...meant} {...files.props} onSubmit={(e) => { e.preventDefault(); go(); }}>
      {clearing ? <ClearContext session={s} onEnd={(cleared) => { setClearing(false); if (clears(text)) setText(''); if (cleared) onSent(); }} /> : asking ? (
        <div className="confirm" role="alertdialog" aria-label="Confirm">
          <p>{c.note}</p>
          <div className="buttons">
            <button type="button" autoFocus onClick={() => setAsking(false)}>Cancel</button>
            <button type="button" onClick={() => void copy()}>Use a copy instead</button>
            <button type="button" onClick={() => void send(true)}>{c.mode === 'confirm' ? c.yes : c.label}</button>
          </div>
        </div>
      ) : (
        <>
          {commands.items}
          <span className="lists">
            {others.length > 0 && (
              <select aria-label="Continue with" title="Another agent can go on with this conversation" value={next?.id ?? ''} disabled={busy} onChange={(e) => { choose(e.target.value); asBefore(); }}>
                <option value="">{spent ? `${agentName(s.adapterId)} · used up` : label(s.adapterId, agentName(s.adapterId))}</option>
                {others.map((o) => <option key={o.id} value={o.id}>{label(o.id, o.name)}</option>)}
              </select>
            )}
            {!!models?.length && (
              <select aria-label="Model" title="From the next prompt on" value={model} disabled={busy} onChange={(e) => setModel(e.target.value)}>
                <option value="">{same ? modelName(models, s.model) || 'Model as before' : 'Its default model'}</option>
                <ModelOptions all={models} {...(same ? { inUse: s.model } : {})} />
              </select>
            )}
            <EffortSelect of={efforts} value={effort} now={kept} disabled={busy} onChange={setEffort} />
            {clearable(s) && <IconButton className="erase" label="Clear context" title="Clear context: the same agent, but it forgets the conversation" disabled={busy || !online} onClick={() => setClearing(true)}>{icons.erase}</IconButton>}
          </span>
          <Chips files={files} />
          <textarea ref={field} rows={1} aria-label="Prompt" {...commands.props} placeholder={next ? goOn : s.execution === 'working' && c.mode === 'send' ? 'Redirect it' : 'Write a prompt'} value={text} disabled={!next && c.mode === 'off'}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (!commands.onKeyDown(e) && e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); go(); } }} />
          {adding && <AttachMore files={files} cwd={s.cwd} onClose={() => { setAdding(false); field.current?.focus(); }} />}
          <div className="row">
            <AttachButton open={adding} onOpen={setAdding} disabled={!next && c.mode === 'off'} />
            <p className="why">{hand ? hand.note : c.mode === 'confirm' ? '' : c.note || (spent ? `The plan of ${agentName(s.adapterId)} is used up${spent.until ? ` until ${clock(spent.until, now)}` : ''}.${others.some((o) => !o.spent) ? ' Another agent can go on.' : ''}` : '')}</p>
            <button className="primary" disabled={off || (!next && !text.trim() && !files.list.length)}>{next ? (busy ? 'Changing' : 'Continue') : c.label}</button>
          </div>
        </>
      )}
      <Problem>{error}</Problem>
    </form>
  );
}

const launchCopy = (s: Session, prompt: string, engine: { model?: string; effort?: string; files?: string[] }): Promise<{ key: string }> =>
  connection.call('launch', { adapter: s.adapterId, cwd: s.cwd, forkOf: s.nativeId, name: `Copy of ${s.name || 'untitled'}`, ...engine, ...(s.task ? { task: s.task } : {}), project: s.project, ...(prompt.trim() ? { prompt } : {}) });
