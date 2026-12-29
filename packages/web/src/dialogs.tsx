import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { chosenTask, defaultTask, isDefault } from '@acc/core/codes';
import { atWork } from '@acc/core/finished';
import type { Settings } from '@acc/daemon/hub';
import { IconButton, Problem, useActs, useAction, useNow, useStore } from './bits.tsx';
import { AttachButton, AttachMore, Chips, useSheetFiles } from './attach.tsx';
import { connection, here, type Adapter } from './connection.ts';
import { LongText } from './field.tsx';
import { Avatar, Hub, icons, Kind } from './icons.tsx';
import { least, Meter, shortly } from './limits.tsx';
import { EffortField, ModelField, ModelOptions, useModels } from './models.tsx';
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
      <input type="search" data-focus placeholder="Search by title or folder" aria-label="Search" value={query} onChange={(e) => setQuery(e.target.value)} />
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
      <p className="why">Opening one shows its messages. It only starts running when you send a prompt.</p>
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
        <label>Task title<input type="text" required data-focus={was ? undefined : ''} placeholder="What’s the main goal?" value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label><span>Description <small>optional</small></span><textarea rows={4} placeholder="Describe the shared goals, features or criteria for success." value={about} onChange={(e) => setAbout(e.target.value)} /></label>
        {!was && <p className="why">Then add agents to it. They can start now, after others or later.</p>}
        {rest && <p className="why">Agents that you give no other task come here, so this one always stays. To take an agent out, put it on another task.</p>}
        {was && agents.length > 0 && (
          <fieldset className="members">
            <legend>Agents on this task</legend>
            <ul>{agents.map((s) => (
              <li key={s.key}><label><Avatar session={s} size={26} /><span>{s.name || 'Untitled'}{chosenTask(s, tasks) && s.task !== was && <small>now on {s.task}</small>}</span><input type="checkbox" disabled={rest && s.task === was} checked={changed[s.key] ?? (s.task === was)} onChange={(e) => setChanged({ ...changed, [s.key]: e.target.checked })} /></label></li>
            ))}</ul>
          </fieldset>
        )}
        {on.some(atWork) && <p className="why">{on.filter(atWork).map((s) => s.name || 'Untitled').join(', ')} still at work. Marked as done, the task stays until that has stopped.</p>}
        {removing && <p role="alert">Removing this task also removes {later === 1 ? 'the agent' : `${later} agents`} on it that {later === 1 ? 'has' : 'have'} not started, with {later === 1 ? 'its prompt' : 'their prompts'}. Its agents move to “{others}”.</p>}
        <Problem>{error}</Problem>
        <div className="buttons end">
          {was && !rest && <button type="button" className="remove" disabled={busy} title={`Its agents move to “${others}”`} onClick={() => {
            if (later && !removing) return setRemoving(true);
            void run(async () => { await connection.call('remove_task', { project, name: was }); onClose(); });
          }}>{removing ? 'Confirm removal' : 'Remove task'}</button>}
          {on.length > 0 && !later && <button type="button" disabled={busy} title="Marks its agents as done, which takes it off the canvas" onClick={finish}>Mark as done</button>}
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
    <Dialog title="Start an orchestrator" onClose={onClose}>
      <form ref={form} onSubmit={submit} {...files.props}>
        <div className="intro">
          <Hub size={52} />
          <ul>
            <li>{icons.check}It follows your agents, gives them work, answers their questions and can start more of them.</li>
            <li>{icons.check}It keeps the project summary up to date and tells you when it needs a decision.</li>
            <li>{icons.close}It can never give a permission. Those requests still come to you.</li>
          </ul>
        </div>
        <AgentChoice value={agent} onChange={(id) => { setAgent(id); setModel(''); setEffort(''); }} />
        <div className="pair"><ModelField key={agent} agent={agent} value={model} onChange={setModel} /><EffortField agent={agent} model={model} value={effort} onChange={setEffort} /></div>
        <fieldset className="chips">
          <legend>Directs</legend>
          {['', ...projects].map((p) => <button key={p} type="button" aria-pressed={directs === p} onClick={() => setDirects(p)}>{p || 'All projects'}</button>)}
        </fieldset>
        <div className="big"><label htmlFor={id}>What do you want done?</label><LongText id={id} field={field} rows={4} data-focus="" placeholder="For example: finish the release. Split the work between the agents and check the result." value={prompt} onChange={(e) => setPrompt(e.target.value)} /></div>
        <Chips files={files} />
        {adding ? <AttachMore files={files} onClose={() => { setAdding(false); field.current?.focus(); }} /> : <AttachButton wide open={false} onOpen={setAdding} />}
        <p className="why">It is an agent of its own, so it uses your plan like the others.</p>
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

export const Switch = ({ label, note, on, busy, onChange }: { label: string; note?: string; on: boolean; busy?: boolean; onChange: (on: boolean) => void }) => (
  <label className="switch"><span>{label}{note && <small>{note}</small>}</span><input type="checkbox" role="switch" checked={on} disabled={busy} onChange={(e) => onChange(e.target.checked)} /></label>
);

/** Which model of one provider writes the summaries. */
function SummaryModel({ of: a, note, alone, value, busy, onChange }: { of: Adapter; /** With what there is to know about the choice. */ note: boolean; /** It is clear whose model it is. */ alone: boolean; value: { id: string; name: string } | undefined; busy: boolean; onChange: (model: { id: string; name: string } | null) => void }) {
  const all = useModels({ adapter: a.id }), kind = agentName(a.provider);
  return (
    <label className="switch"><span>{alone ? 'Model for summaries' : `${kind} writes them with`}{note && <small>The small one is quick and enough for this. A larger one uses more of your plan.</small>}</span>
      <select aria-label={`Model for summaries by ${kind}`} value={value?.id ?? ''} disabled={busy} onChange={(e) => onChange(e.target.value ? { id: e.target.value, name: all?.find((m) => m.id === e.target.value)?.name ?? e.target.value } : null)}>
        <option value="">{a.summaries && a.summaries !== kind ? `${a.summaries} (small)` : 'Its small model'}</option>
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
  const set = (change: Partial<Settings>) => { setWanted(change); void run(() => connection.call('settings', change)).then(() => setWanted({})); };
  const writers = adapters.filter((a) => a.summaries), chosen = writers.find((a) => a.id === now.summariesBy);
  /** One of each provider that can come to write one, because its accounts have the same models. */
  const kinds = (chosen ? [chosen] : writers).filter((a, n, all) => all.findIndex((x) => x.provider === a.provider) === n);
  const toggle = async (on: boolean) => {
    const allowed = on && (await Notification.requestPermission()) === 'granted';
    localStorage.setItem(noticeKey, allowed ? 'on' : 'off');
    setNotice(allowed);
    setError(on && !allowed ? 'The browser does not allow notifications for this page. Allow them in its site settings.' : '');
  };
  return (
    <Dialog title="Settings" onClose={onClose}>
      <div className="settings">
        {canNotify() && <Switch label="Notify me" note="When an agent needs you and this page is in the background." on={notice} onChange={(on) => void toggle(on)} />}
        <Switch label="Short summaries on cards" note="One sentence on what you asked and one on what came of it, instead of the start of both texts. A longer one stands under Details. A model writes them when you send a prompt, when the agent stops, and now and then in between. Each one uses a little of your plan." on={now.cardSummaries} busy={busy} onChange={(cardSummaries) => set({ cardSummaries })} />
        {now.cardSummaries && cardProblem && <p className="why careful">The last one could not be written: {cardProblem} It is tried again after ten minutes.</p>}
        <Switch label="Keep project and task summaries up to date" note="Writes the summary and the story of a project, and the summaries of the tasks in which something happened, again when agents finish, at most every 3 minutes. Each one uses a little of your plan." on={now.autoSummaries} busy={busy} onChange={(autoSummaries) => set({ autoSummaries })} />
        {now.planTasks !== undefined && <Switch label="Agents can plan tasks" note="Agents can read and add tasks in their project, and agents that start later. Orchestrators can do the same in the projects they direct. Planning starts nothing." on={now.planTasks} busy={busy} onChange={(planTasks) => set({ planTasks })} />}
        <Switch label="Agents can start the next one" note="An agent can start the one that you planned after it, and one of its own if you ask it to. It never gets more rights than it has." on={now.handOver} busy={busy} onChange={(handOver) => set({ handOver })} />
        <label className="switch"><span>Summaries are written by<small>It is sent the latest messages of the agent. With “Its own provider”, Claude writes about Claude and Codex about Codex.</small></span>
          <select value={now.summariesBy} disabled={busy} onChange={(e) => set({ summariesBy: e.target.value })}>
            <option value="">Its own provider</option>
            {writers.map((a) => <option key={a.id} value={a.id}>{agentName(a.id)}</option>)}
          </select>
        </label>
        {now.summaryModels && kinds.map((a, n) => <SummaryModel key={a.id} of={a} note={n === 0} alone={kinds.length === 1} value={now.summaryModels[a.provider]} busy={busy} onChange={(m) => { const { [a.provider]: _, ...others } = now.summaryModels; set({ summaryModels: { ...others, ...(m ? { [a.provider]: m } : {}) } }); }} />)}
        {!here && <div className="switch"><span>This device<small>It can come back with a new code from your Mac.</small></span><button type="button" onClick={() => void connection.leave()}>Disconnect</button></div>}
      </div>
      <Problem>{error}</Problem>
    </Dialog>
  );
}
