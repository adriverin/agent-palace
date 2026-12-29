// An agent that has not started: its card, and the conversation that is ready to begin.
// Sending its prompt starts it, and the same card goes on as the agent.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Planned } from '@acc/daemon/hub';
// The same rule as for an import. Unlike the rest of the daemon, this file needs nothing of Node.
import { visible } from '../../daemon/src/unseen.ts';
import { AttachButton, AttachMore, Chips, useCardFiles } from './attach.tsx';
import { Code, Editable, IconButton, Problem, useAction, useActs, useCode, useNow, useStore } from './bits.tsx';
import { useCommands } from './commands.tsx';
import { connection, here } from './connection.ts';
import { Part } from './details.tsx';
import { draftOf, setDraft } from './drafts.ts';
import { LongText } from './field.tsx';
import { icons, Kind } from './icons.tsx';
import { shortly } from './limits.tsx';
import { EffortSelect, effortsOf, ModelOptions, useModels } from './models.tsx';
import { agentName, before, plannedRule, plannedStatus } from './model.ts';
import { WaitsFor } from './next.tsx';
import { Brought } from './record.tsx';
import { meant } from './request.tsx';

/** Its outline is broken as long as there is no agent behind it. */
export function PlannedCard({ planned: p, selected }: { planned: Planned; selected: boolean }) {
  const state = useStore(), { open } = useActs();
  const { run, busy, error } = useAction();
  const { tone, label } = plannedStatus(p, state.links, state), line = error || p.error, code = useCode()(p), told = p.prompt.trim() === p.name;
  const waits = before(p.key, state.links).length > 0, start = p.state === 'failed' ? 'Try again' : waits && p.state === 'waiting' ? 'Start now' : 'Start';
  // Somebody else may have written its prompt, so that comes first. Sending it from its panel is what starts it.
  const go = () => (p.imported ? open(p.key) : void run(() => connection.call('start_planned', { key: p.key })));
  return (
    <article className={`tile planned ${tone === 'idle' ? '' : tone}`} aria-label={p.name}>
      <button className={`card ${told ? 'brief' : ''}`} aria-pressed={selected} title="Open it to read, change and send its prompt" onClick={() => open(p.key)}>
        <span className="head">
          <Kind id={p.adapterId} size={36} />
          <span className="who"><span className="state"><Code>{code}</Code><span className={`status ${tone}`}><span>{label}</span></span></span><span className="name">{p.name}</span></span>
        </span>
        {!told && <span className="goal">{p.prompt}</span>}
        {line && <span className="news problem">{line}</span>}
        <span className="meta"><span>{agentName(p.adapterId)}</span>{p.imported && <span title="It came with a campus file. Only you can start it.">Imported</span>}{p.state !== 'starting' && waits && <span>{plannedRule(p, state.links, state)}</span>}</span>
      </button>
      {p.state !== 'starting' && <span className="acts" {...meant}><button className="start" aria-label={`${start}: ${p.name}`} title={p.imported ? 'Opens it, so that you can read its prompt before you send it' : waits && p.state === 'waiting' ? 'Sends its prompt now, without waiting' : 'Sends its prompt'} disabled={busy} onClick={go}>{icons.play}{start}{p.imported && '…'}</button></span>}
    </article>
  );
}

/** Like the panel of an agent. There is no conversation yet, so it says when that begins. */
export function PlannedPanel({ planned: p, onClose, children }: { planned: Planned; onClose: () => void; /** What changes its width. */ children?: ReactNode }) {
  const state = useStore(), { tasks, links, adapters, sessions } = state, code = useCode()(p), { tone, label } = plannedStatus(p, links, state);
  const { run, busy, error } = useAction(), [removing, setRemoving] = useState(false);
  const change = (what: object) => connection.call('replan', { key: p.key, ...what }), set = (what: object) => void run(() => change(what));
  const after = before(p.key, links).map((l) => l.from), canAsk = adapters.find((a) => a.id === p.adapterId)?.canAsk ?? true, by = p.by && (sessions.get(p.by)?.session.name || 'an agent');
  /** Its prompt came with a campus file. It stays on top as long as this is open, also once it was changed and is the user's own. */
  const [foreign] = useState(!!p.imported && !!p.prompt);
  return (
    <aside className={`panel planned ${foreign ? 'foreign' : ''}`} aria-label={p.name} {...meant}>
      {children}
      <header>
        <div className="row head">
          <IconButton className="back" label="Back" onClick={onClose}>{icons.back}</IconButton>
          <Kind id={p.adapterId} size={40} />
          <span className="who">
            <Editable label="Name" className="title" value={p.name} placeholder="Untitled" onSave={(name) => change({ name })} />
            <span className="state"><Code>{code}</Code><span className={`status ${tone}`}><span>{label}</span></span></span>
          </span>
          <IconButton className="close" label="Close" title="Close (Esc)" onClick={onClose}>{icons.close}</IconButton>
        </div>
      </header>
      <div className="inside">
      <div className="details" tabIndex={0} role="group" aria-label="Before it starts">
        <Problem>{error || p.error}</Problem>
        <Part title="When it starts">
          {!after.length && <p>{p.imported ? 'When you send its prompt.' : 'When you send its prompt below, or press Start on its card. An orchestrator can start it, too.'}</p>}
          {p.imported && <p className="why">It came with a campus file, so only you can start it. Once you change the prompt or when it starts, this is a card like any other.</p>}
          <WaitsFor self={p.key} project={p.project} task={p.task} after={after} starts={p.starts} passOn={p.passOn} disabled={busy}
            onAdd={(from) => void run(() => connection.call('then', { from, to: p.key, now: true }))} onRemove={(from) => void run(() => connection.call('unlink', { from, to: p.key }))}
            onStarts={(starts) => set({ starts })} onPassOn={(passOn) => set({ passOn })} />
        </Part>
        <Part title="This agent">
          <dl>
            <dt>Task</dt><dd><Editable label="Task" value={p.task} placeholder="General" choices={tasks.filter((t) => t.project === p.project).map((t) => t.name)} onSave={(task) => change({ task })} /></dd>
            <dt>Folder</dt><dd><Editable label="Folder" value={p.cwd} placeholder="~/Desktop/my-project" onSave={(cwd) => change({ cwd })} /></dd>
            <dt>Permissions</dt><dd>{canAsk ? (
              <span className="segments" role="group" aria-label="Permissions">
                <button aria-pressed={p.approvals !== 'ask'} disabled={busy} onClick={() => set({ approvals: 'native' })}>As in {agentName(p.adapterId)} itself</button>
                <button aria-pressed={p.approvals === 'ask'} disabled={busy} onClick={() => set({ approvals: 'ask' })}>Ask me</button>
              </span>
            ) : `As in ${agentName(p.adapterId)} itself`}</dd>
            {by && <><dt>Written by</dt><dd>{by}</dd></>}
          </dl>
          <div className="buttons small">
            <button disabled={busy} onClick={() => { if (!removing) return setRemoving(true); void run(async () => { await connection.call('unplan', { key: p.key }); onClose(); }); }}>{removing ? 'Really remove it' : 'Remove this card'}</button>
            {removing && <button onClick={() => setRemoving(false)}>Keep it</button>}
          </div>
        </Part>
        <Brought of={p.key} />
      </div>
      <FirstPrompt key={p.key} planned={p} foreign={foreign} />
      </div>
    </aside>
  );
}

/** What is typed is kept with the card after this long. */
const pause = 600;

/** The prompt, ready to be sent. Often it is a long text, so here Enter makes a new line: sending half of it could not be undone. */
function FirstPrompt({ planned: p, foreign }: { planned: Planned; /** Show all of it, however long it is. */ foreign: boolean }) {
  const { adapters, link } = useStore(), now = useNow(), models = useModels({ adapter: p.adapterId });
  const { run, busy, error } = useAction(), saving = useAction();
  const [text, setText] = useState(() => draftOf(p.key) || p.prompt), field = useRef<HTMLTextAreaElement>(null);
  const commands = useCommands({ of: { adapter: p.adapterId, cwd: p.cwd }, text, setText, field });
  /** What the card said when the two were last the same. */
  const kept = useRef(p.prompt), changed = text.trim() !== '' && text.trim() !== p.prompt;
  const latest = useRef({ text, changed });
  latest.current = { text, changed };
  // Someone else can change the card, such as an agent or a phone. What is being typed here goes before that.
  useEffect(() => {
    if (text.trim() === kept.current) setText(p.prompt);
    kept.current = p.prompt;
  }, [p.prompt]);
  // If it starts by itself just now, what was not kept yet moves on to its conversation.
  useEffect(() => setDraft(p.key, changed ? text : ''), [p.key, text, changed]);
  const save = () => { if (latest.current.changed) void saving.run(() => connection.call('replan', { key: p.key, prompt: latest.current.text })); };
  useEffect(() => {
    if (!changed) return;
    const wait = setTimeout(save, pause);
    return () => clearTimeout(wait);
  }, [text, changed]);
  useEffect(() => () => { if (latest.current.changed) void connection.call('replan', { key: p.key, prompt: latest.current.text }).catch(() => {}); }, [p.key]);
  const hidden = foreign ? visible(text).hidden : 0;

  const form = useRef<HTMLFormElement>(null), [adding, setAdding] = useState(false);
  const files = useCardFiles(p.key, form, p.files ?? [], (all) => void saving.run(() => connection.call('replan', { key: p.key, files: all })));
  const off = busy || link !== 'online' || p.state === 'starting' || !text.trim() || files.waits;
  const send = async () => {
    if (off) return;
    setDraft(p.key, '');
    files.keep(files.paths);
    if (!await run(() => connection.call('start_planned', { key: p.key, prompt: text, files: files.paths }))) setDraft(p.key, changed ? text : '');
  };
  const setAgent = (adapter: string) => {
    const of = (id: string) => adapters.find((a) => a.id === id), same = of(adapter)?.provider === of(p.adapterId)?.provider && of(adapter)?.provider !== 'acp';
    // Accounts of one provider have the same models. For another agent the name means nothing.
    void run(() => connection.call('replan', { key: p.key, adapter, ...(same ? {} : { model: '', effort: '' }), ...(p.approvals === 'ask' && !of(adapter)?.canAsk ? { approvals: 'native' } : {}) }));
  };
  // A level that the other model does not have would mean nothing.
  const setModel = (model: string) => void run(() => connection.call('replan', { key: p.key, model, ...(p.effort && !effortsOf(models, model).levels.includes(p.effort) ? { effort: '' } : {}) }));
  return (
    <form className="composer first" ref={form} {...files.props} onSubmit={(e) => { e.preventDefault(); void send(); }}>
      {commands.items}
      {foreign && <p className="origin" role="note">This prompt came with a campus file, so somebody else may have written it. Read it to the end before you start the agent.{hidden > 0 && <strong> It has {hidden} {hidden === 1 ? 'character' : 'characters'} in it that you cannot see, but the agent can.</strong>}</p>}
      <span className="lists">
        <select aria-label="Agent" value={p.adapterId} disabled={busy} onChange={(e) => setAgent(e.target.value)}>
          {adapters.filter((a) => a.health.ok || a.id === p.adapterId).map((a) => <option key={a.id} value={a.id}>{[agentName(a.id), a.health.ok ? shortly(a.usage, now) : 'not available'].filter(Boolean).join(' · ')}</option>)}
        </select>
        {(!!models?.length || p.model) && (
          <select aria-label="Model" value={p.model} disabled={busy} onChange={(e) => setModel(e.target.value)}>
            <option value="">Its default model</option>
            {p.model && !models?.some((m) => m.id === p.model) && <option value={p.model}>{p.model}</option>}
            <ModelOptions all={models ?? []} />
          </select>
        )}
        <EffortSelect of={effortsOf(models, p.model)} value={p.effort ?? ''} disabled={busy} onChange={(effort) => void run(() => connection.call('replan', { key: p.key, effort }))} />
      </span>
      <LongText field={field} up whole={foreign} rows={4} aria-label="Prompt" {...commands.props} placeholder="What should it do?" value={text} onChange={(e) => setText(e.target.value)} onBlur={save}
        onKeyDown={(e) => { if (!commands.onKeyDown(e) && e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); } }} />
      <Chips files={files} />
      {adding && <AttachMore files={files} cwd={p.cwd} onClose={() => { setAdding(false); field.current?.focus(); }} />}
      <div className="row">
        <AttachButton open={adding} onOpen={setAdding} disabled={p.state === 'starting'} />
        <p className="why">This is its first prompt. Changes are kept. Sending it{here && ' (⌘↩)'} starts the agent.</p>
        <button className="primary" disabled={off}>{p.state === 'starting' || busy ? 'Starting' : 'Send and start'}</button>
      </div>
      <Problem>{error || saving.error}</Problem>
    </form>
  );
}
