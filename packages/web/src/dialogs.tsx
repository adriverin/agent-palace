import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { chosenTask, defaultTask, isDefault } from '@acc/core/codes';
import { atWork } from '@acc/core/finished';
import type { Settings } from '@acc/daemon/hub';
import { IconButton, Info, Problem, useActs, useAction, useNow, useStore } from './bits.tsx';
import { AttachButton, AttachMore, Chips, useSheetFiles } from './attach.tsx';
import { connection, here, type Adapter } from './connection.ts';
import { LongText } from './field.tsx';
import { Avatar, Hub, icons, Kind } from './icons.tsx';
import { least, Meter, shortly } from './limits.tsx';
import { EffortField, ModelField, ModelOptions, StartsWith, useModels } from './models.tsx';
import { agentName, duration, projectFolders, visible } from './model.ts';

export function Dialog({ title, heading = title, onClose, children }: { title: string; /** In place of the title in words. */ heading?: ReactNode; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current!.showModal();
    // It gives the focus to its first button, which closes it. `autoFocus` of React comes too early to change that.
    ref.current!.querySelector<HTMLElement>('[data-focus]')?.focus();
  }, []);
  return (
    <dialog ref={ref} onClose={onClose} aria-label={title} onClick={(e) => e.target === ref.current && ref.current.close()}>
      <div className="body">
        <div className="row"><h2>{heading}</h2><span className="spring" /><IconButton label="Close" onClick={() => ref.current?.close()}>{icons.close}</IconButton></div>
        {children}
      </div>
    </dialog>
  );
}

export function AgentChoice({ value, onChange, only }: { value: string; onChange: (id: string) => void; only?: string[] }) {
  const { adapters } = useStore(), now = useNow(), id = useId();
  return (
    <fieldset className="kinds">
      <legend>Agent</legend>
      {adapters.filter((a) => !only || only.includes(a.id)).map((a) => {
        const plan = a.health.ok ? shortly(a.usage, now) : '', much = least(a.usage, now);
        return (
          <label key={a.id} title={a.health.ok ? '' : a.health.note}>
            <input type="radio" name="agent" checked={value === a.id} disabled={!a.health.ok} onChange={() => onChange(a.id)} aria-label={agentName(a.id)} {...(plan ? { 'aria-describedby': `${id}-${a.id}` } : {})} />
            <Kind id={a.id} /><span>{agentName(a.id)}{plan && <small id={`${id}-${a.id}`}>{plan.charAt(0).toUpperCase() + plan.slice(1)}</small>}{plan && much !== null && <Meter value={much} />}</span>
          </label>
        );
      })}
    </fieldset>
  );
}

/** The one used last, if it is available. */
export function useAgent() {
  const { adapters } = useStore();
  const last = localStorage.getItem('acc-agent');
  const [id, set] = useState(() => (adapters.find((a) => a.id === last && a.health.ok) ?? adapters.find((a) => a.health.ok))?.id ?? '');
  return [id, (v: string) => { localStorage.setItem('acc-agent', v); set(v); }] as const;
}

interface Past {
  key: string;
  name?: string;
  cwd?: string;
  updatedAt?: number;
}

export function PastConversations({ onClose }: { onClose: () => void }) {
  const { open } = useActs();
  const [agent, setAgent] = useAgent();
  const [list, setList] = useState<Past[] | null>(null);
  const [query, setQuery] = useState('');
  const [problem, setProblem] = useState('');
  const { run, busy, error } = useAction();
  const now = useNow();
  useEffect(() => {
    let current = true;
    setList(null);
    setProblem('');
    connection.call('stored', { adapter: agent, limit: 300 }).then((l) => current && setList(l), (e: Error) => current && setProblem(e.message));
    return () => void (current = false);
  }, [agent]);
  const words = query.toLowerCase().split(/\s+/);
  const shown = list?.filter((p) => words.every((w) => `${p.name} ${p.cwd}`.toLowerCase().includes(w))) ?? [];
  return (
    <Dialog title="Past conversations" onClose={onClose}>
      <AgentChoice value={agent} onChange={setAgent} />
      <input type="search" data-focus placeholder="Title or folder" aria-label="Search" value={query} onChange={(e) => setQuery(e.target.value)} />
      <Problem>{problem || error}</Problem>
      <ul className="past">
        {!list && !problem && <li className="empty">Loading.</li>}
        {list && !shown.length && <li className="empty">Nothing found.</li>}
        {shown.slice(0, 100).map((p) => (
          <li key={p.key}>
            <button disabled={busy} onClick={() => void run(async () => { await connection.call('track', { key: p.key }); onClose(); open(p.key); })}>
              <strong>{p.name || 'Untitled'}</strong><span>{p.cwd}{p.updatedAt ? `, ${duration(now - p.updatedAt)} ago` : ''}</span>
            </button>
          </li>
        ))}
      </ul>
      <p className="why">Opening one starts nothing until you send a prompt.</p>
    </Dialog>
  );
}

/** Creation only defines the shared goal. Membership belongs to an existing task. */
export function TaskSheet({ project, name: was, onCreated, onClose }: { project: string; onCreated?: (name: string) => void; /** Empty for a new one. */ name: string; onClose: () => void }) {
  const { sessions, tasks, planned } = useStore();
  const current = tasks.find((t) => t.project === project && t.name === was), later = [...planned.values()].filter((p) => was && p.project === project && p.task === was).length;
  const [name, setName] = useState(was), [about, setAbout] = useState(current?.about ?? '');
  const [removing, setRemoving] = useState(false);
  const { run, busy, error } = useAction();
  const agents = !was ? [] : [...sessions.values()].map((i) => i.session).filter((s) => s.directs === null && s.project === project && (visible(s, 'open', '') || (s.task === was && s.taskState !== 'done'))).sort((a, b) => Number(!!chosenTask(a, tasks)) - Number(!!chosenTask(b, tasks)) || a.name.localeCompare(b.name));
  /** Only what the user changed, so that nothing else is undone that happens meanwhile. */
  const [changed, setChanged] = useState<Record<string, boolean>>({});
  const on = agents.filter((s) => s.task === was), rest = !!current && isDefault(current), others = tasks.find((t) => t.project === project && isDefault(t))?.name ?? defaultTask;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      if (!was) {
        const made = await connection.call('add_task', { project, name, about });
        onCreated?.(made.name);
      } else {
        const { name: now } = await connection.call('rename_task', { project, name: was, to: name, about });
        for (const [key, joins] of Object.entries(changed)) if (joins !== on.some((s) => s.key === key)) await connection.call('edit', { key, task: joins ? now : '' });
      }
      onClose();
    });
  };
  const finish = () => void run(async () => { for (const s of on) await connection.call('edit', { key: s.key, taskState: 'done' }); onClose(); });
  return (
    <Dialog title={was ? 'Task' : 'New task'} onClose={onClose}>
      <form className="task-form" onSubmit={submit}>
        <p className="task-path">{icons.frame}{project || 'No project'}</p>
        <label>Task title<input type="text" required data-focus={was ? undefined : ''} placeholder="Main goal" value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label><span>Description <small>optional</small></span><textarea rows={4} placeholder="Shared goals and criteria for success" value={about} onChange={(e) => setAbout(e.target.value)} /></label>
        {rest && <p className="why">Agents without another task are here, so it cannot be removed.</p>}
        {was && agents.length > 0 && (
          <fieldset className="members">
            <legend>Agents</legend>
            <ul>{agents.map((s) => (
              <li key={s.key}><label><Avatar session={s} size={26} /><span>{s.name || 'Untitled'}{chosenTask(s, tasks) && s.task !== was && <small>now on {s.task}</small>}</span><input type="checkbox" disabled={rest && s.task === was} checked={changed[s.key] ?? (s.task === was)} onChange={(e) => setChanged({ ...changed, [s.key]: e.target.checked })} /></label></li>
            ))}</ul>
          </fieldset>
        )}
        {on.some(atWork) && <p className="why">Still at work: {on.filter(atWork).map((s) => s.name || 'Untitled').join(', ')}. The task stays until that stops.</p>}
        {removing && <p role="alert">This also removes {later === 1 ? 'the agent that has' : `${later} agents that have`} not started, with {later === 1 ? 'its prompt' : 'their prompts'}. The others move to “{others}”.</p>}
        <Problem>{error}</Problem>
        <div className="buttons end">
          {was && !rest && <button type="button" className="remove" disabled={busy} title={`Its agents move to “${others}”`} onClick={() => {
            if (later && !removing) return setRemoving(true);
            void run(async () => { await connection.call('remove_task', { project, name: was }); onClose(); });
          }}>{removing ? 'Confirm removal' : 'Remove task'}</button>}
          {on.length > 0 && !later && <button type="button" disabled={busy} title="Marks its agents as done" onClick={finish}>Mark as done</button>}
          <span className="spring" />
          <button type="button" onClick={onClose}>Cancel</button><button className="primary" disabled={busy || !name.trim()}>{was ? 'Save' : 'Create task'}</button>
        </div>
      </form>
    </Dialog>
  );
}

/** Starts an agent that directs the others. */
/** Puts a new agent at the desk on the campus that was clicked. If that is taken by now, or the agent went to another task, it has a desk already, and that is as good. */
export const seat = async (agent: string, desk?: string) => { if (desk) await connection.call('campus_edit', { edits: [{ type: 'seat', agent, desk }] }).catch(() => {}); };

export function LeadSheet({ directs: first, prompt: begun, desk, onClose }: { directs: string; prompt: string; desk?: string | undefined; onClose: () => void }) {
  const { sessions, projects: added } = useStore(), { open } = useActs();
  const [agent, setAgent] = useAgent();
  const [directs, setDirects] = useState(first);
  const [prompt, setPrompt] = useState(begun), [model, setModel] = useState(''), [effort, setEffort] = useState('');
  const { run, busy, error } = useAction(), id = useId(), field = useRef<HTMLTextAreaElement>(null);
  const form = useRef<HTMLFormElement>(null), files = useSheetFiles('lead', form), [adding, setAdding] = useState(false);
  const projects = [...new Set([...projectFolders([...sessions.values()].filter((i) => visible(i.session, 'open', '')), added).map((r) => r.project), first])].filter(Boolean);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const { key } = await connection.call('launch', { adapter: agent, cwd: '', directs, ...(model.trim() ? { model } : {}), ...(effort ? { effort } : {}), ...(prompt.trim() ? { prompt } : {}), ...files.given() });
      files.sent();
      await seat(key, desk);
      onClose();
      open(key);
    });
  };
  return (
    <Dialog title="New orchestrator" onClose={onClose}>
      <form ref={form} onSubmit={submit} {...files.props}>
        <div className="intro">
          <Hub size={52} />
          <ul>
            <li>{icons.check}Gives your agents work, answers their questions and can start more.</li>
            <li>{icons.check}Keeps the project summary up to date and asks you for decisions.</li>
            <li>{icons.close}Can never give a permission. Those requests come to you.</li>
          </ul>
        </div>
        <AgentChoice value={agent} onChange={(id) => { setAgent(id); setModel(''); setEffort(''); }} />
        <div className="pair"><ModelField key={agent} agent={agent} value={model} onChange={setModel} /><EffortField agent={agent} model={model} value={effort} onChange={setEffort} /></div>
        <fieldset className="chips">
          <legend>Directs</legend>
          {['', ...projects].map((p) => <button key={p} type="button" aria-pressed={directs === p} onClick={() => setDirects(p)}>{p || 'All projects'}</button>)}
        </fieldset>
        <div className="big"><label htmlFor={id}>What should it do?</label><LongText id={id} field={field} rows={4} data-focus="" placeholder="For example: finish the release and check the result" value={prompt} onChange={(e) => setPrompt(e.target.value)} /></div>
        <Chips files={files} />
        {adding ? <AttachMore files={files} onClose={() => { setAdding(false); field.current?.focus(); }} /> : <AttachButton wide open={false} onOpen={setAdding} />}
        <p className="why">It uses your plan like any agent.</p>
        <Problem>{error}</Problem>
        <div className="buttons end"><button type="button" onClick={onClose}>Cancel</button><button className="primary" disabled={busy || !agent || files.waits}>{busy ? 'Starting' : 'Start'}</button></div>
      </form>
    </Dialog>
  );
}

const noticeKey = 'acc-notify';
/** Browsers show none for pages that came without HTTPS, except on the Mac itself. */
const canNotify = () => isSecureContext && 'Notification' in window;
export const wantsNotice = () => canNotify() && localStorage.getItem(noticeKey) === 'on' && Notification.permission === 'granted';

export function Switch({ label, note, info, on, busy, onChange }: { label: string; note?: string; /** What only few want to know. */ info?: string; on: boolean; busy?: boolean; onChange: (on: boolean) => void }) {
  const id = useId();
  // It says which control it is for. Otherwise that would be the first one in it, the (i).
  return (
    <label className="switch" htmlFor={`${id}-on`}><span>{label}{info && <Info id={id} about={label}>{info}</Info>}{note && <small>{note}</small>}</span>
      <input id={`${id}-on`} type="checkbox" role="switch" aria-label={label} {...(info ? { 'aria-describedby': id } : {})} checked={on} disabled={busy} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}

/** Which model of one provider writes the summaries. */
function SummaryModel({ of: a, note, alone, value, busy, onChange }: { of: Adapter; /** With what there is to know about the choice. */ note: boolean; /** It is clear whose model it is. */ alone: boolean; value: { id: string; name: string } | undefined; busy: boolean; onChange: (model: { id: string; name: string } | null) => void }) {
  const all = useModels({ adapter: a.id }), kind = agentName(a.provider);
  return (
    <label className="switch"><span>{alone ? 'Summary model' : `${kind} model`}{note && <small>A larger one uses more of your plan.</small>}</span>
      <select aria-label={`Model for summaries by ${kind}`} value={value?.id ?? ''} disabled={busy} onChange={(e) => onChange(e.target.value ? { id: e.target.value, name: all?.find((m) => m.id === e.target.value)?.name ?? e.target.value } : null)}>
        <option value="">{a.summaries && a.summaries !== kind ? `${a.summaries} (small)` : 'Small model'}</option>
        {value && !all?.some((m) => m.id === value.id) && <option value={value.id}>{value.name}</option>}
        <ModelOptions all={all ?? []} />
      </select>
    </label>
  );
}

export function SettingsSheet({ onClose }: { onClose: () => void }) {
  const { settings, adapters, cardProblem } = useStore();
  const [notice, setNotice] = useState(wantsNotice);
  const { run, busy, error, setError } = useAction();
  /** Shown at once, and taken back if it could not be saved. */
  const [wanted, setWanted] = useState<Partial<Settings>>({});
  const now = { ...settings, ...wanted };
  const set = (change: Partial<Settings>, send = change) => { setWanted(change); void run(() => connection.call('settings', send)).then(() => setWanted({})); };
  const startable = adapters.filter((a) => a.canModel && (a.health.ok || now.starting?.[a.id]));
  const writers = adapters.filter((a) => a.summaries), chosen = writers.find((a) => a.id === now.summariesBy);
  /** One of each provider that can come to write one, because its accounts have the same models. */
  const kinds = (chosen ? [chosen] : writers).filter((a, n, all) => all.findIndex((x) => x.provider === a.provider) === n);
  const toggle = async (on: boolean) => {
    const allowed = on && (await Notification.requestPermission()) === 'granted';
    localStorage.setItem(noticeKey, allowed ? 'on' : 'off');
    setNotice(allowed);
    setError(on && !allowed ? 'The browser blocks notifications. Allow them in its site settings.' : '');
  };
  return (
    <Dialog title="Settings" onClose={onClose}>
      <div className="settings">
        {canNotify() && <Switch label="Notify me" note="While this page is in the background." on={notice} onChange={(on) => void toggle(on)} />}
        {/* Missing if the app behind this page is older. */}
        {now.starting && startable.length > 0 && <div className="starts"><h3>New agents start with</h3><p className="why">Unless you choose something else, also when another agent starts them.</p></div>}
        {now.starting && startable.map((a) => <StartsWith key={a.id} agent={a.id} value={now.starting[a.id] ?? {}} busy={busy} onChange={(to) => set({ starting: { ...now.starting, [a.id]: to } }, { starting: { [a.id]: to } })} />)}
        <Switch label="Card summaries" note="Each one uses a little of your plan." info="One sentence on what you asked and one on what came of it. A small model writes them each time an agent stops." on={now.cardSummaries} busy={busy} onChange={(cardSummaries) => set({ cardSummaries })} />
        {now.cardSummaries && now.cardMinutes !== undefined && (
          <label className="switch"><span>While an agent works<small>Only if something has happened.</small></span>
            <select aria-label="Card summaries while an agent works" value={now.cardMinutes} disabled={busy} onChange={(e) => set({ cardMinutes: Number(e.target.value) })}>
              {[5, 15, 30].map((n) => <option key={n} value={n}>Every {n} minutes</option>)}
              <option value={60}>Every hour</option>
              <option value={0}>Not until it stops</option>
            </select>
          </label>
        )}
        {now.cardSummaries && cardProblem && <p className="why careful">The last one failed: {cardProblem} Next try in ten minutes.</p>}
        <Switch label="Automatic project summaries" note="Each one uses a little of your plan." info="Projects and tasks are summarised again when agents finish, at most every 3 minutes." on={now.autoSummaries} busy={busy} onChange={(autoSummaries) => set({ autoSummaries })} />
        {now.planTasks !== undefined && <Switch label="Agents can plan tasks" note="They can read and add tasks, and agents that start later. Nothing starts by that." info="Agents plan in their own project, orchestrators in those that they direct." on={now.planTasks} busy={busy} onChange={(planTasks) => set({ planTasks })} />}
        <Switch label="Agents can start others" note="The one planned after them, or one that you ask for. Never with more rights than their own." on={now.handOver} busy={busy} onChange={(handOver) => set({ handOver })} />
        <label className="switch" htmlFor="acc-summaries-by"><span>Summaries by<Info id="acc-writers" about="Summaries by">With “Same provider”, Claude writes about Claude and Codex about Codex.</Info><small>Gets the latest messages of the agent.</small></span>
          <select id="acc-summaries-by" aria-label="Summaries by" value={now.summariesBy} disabled={busy} onChange={(e) => set({ summariesBy: e.target.value })}>
            <option value="">Same provider</option>
            {writers.map((a) => <option key={a.id} value={a.id}>{agentName(a.id)}</option>)}
          </select>
        </label>
        {now.summaryModels && kinds.map((a, n) => <SummaryModel key={a.id} of={a} note={n === 0} alone={kinds.length === 1} value={now.summaryModels[a.provider]} busy={busy} onChange={(m) => { const { [a.provider]: _, ...others } = now.summaryModels; set({ summaryModels: { ...others, ...(m ? { [a.provider]: m } : {}) } }); }} />)}
        {!here && <div className="switch"><span>This device<small>To come back it needs a new code.</small></span><button type="button" onClick={() => void connection.leave()}>Disconnect</button></div>}
      </div>
      <Problem>{error}</Problem>
    </Dialog>
  );
}
