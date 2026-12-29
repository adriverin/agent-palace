import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { defaultTask, isDefault } from '@acc/core/codes';
import type { Board, Planned } from '@acc/daemon/hub';
import { AttachButton, AttachMore, Chips, useSheetFiles } from './attach.tsx';
import { Problem, useActs, useAction, useStore, type Where } from './bits.tsx';
import { useCommands } from './commands.tsx';
import { connection } from './connection.ts';
import { AgentChoice, Dialog, seat, useAgent } from './dialogs.tsx';
import { useDraft } from './drafts.ts';
import { LongText } from './field.tsx';
import { icons } from './icons.tsx';
import { EffortField, ModelField } from './models.tsx';
import { agentName, endOf, projectFolders } from './model.ts';
import { Count, WaitsFor } from './next.tsx';

const upperFirst = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
type When = 'now' | 'after' | 'later';
const whens: [When, string][] = [['now', 'Now'], ['after', 'After others'], ['later', 'Later']];

/** Starts an agent, or writes a card for one that starts later: after others, or when the user wants it. */
export function Launch({ where, onClose }: { where?: Where; onClose: () => void }) {
  const state = useStore(), { sessions, adapters, tasks, projects, planned } = state, { open } = useActs();
  const [last, remember] = useAgent();
  const [chosen, choose] = useState<string>(), agent = chosen ?? last;
  const folders = projectFolders(sessions.values(), projects);
  const [first] = useState(() => where?.after?.map((k) => sessions.get(k)?.session.cwd ?? planned.get(k)?.cwd).find(Boolean) ?? folders.find((f) => f.project === where?.project)?.cwd ?? '');
  const [v, setV] = useState({ cwd: first, prompt: '', name: '', task: where?.task ?? '', model: '', effort: '' });
  const setAgent = (id: string) => {
    const kind = (x: string) => adapters.find((a) => a.id === x)?.provider;
    choose(id);
    remember(id);
    // Accounts of one provider have the same models. For another agent the name means nothing.
    if (kind(id) !== kind(agent) || kind(id) === 'acp') setV((v) => ({ ...v, model: '', effort: '' }));
  };
  const form = useRef<HTMLFormElement>(null), files = useSheetFiles('launch', form), [adding, setAdding] = useState(false);
  const [ask, setAsk] = useState(false);
  const [after, setAfter] = useState(where?.after ?? []);
  const [when, setWhen] = useState<When>(after.length ? 'after' : 'now');
  const [starts, setStarts] = useState<Planned['starts']>('itself');
  const [passOn, setPassOn] = useState(true);
  const [count, setCount] = useState(true);
  const [found, setFound] = useState<string[]>([]);
  const [board, setBoard] = useState<Board | null>(null);
  const [boardTask, setBoardTask] = useState('');
  const canAsk = adapters.find((a) => a.id === agent)?.canAsk ?? true;
  const { run, busy, error } = useAction();
  // Several projects can share a folder. So what was chosen counts, and the folder only says something about the project if the user writes another one.
  const [meant, mean] = useState(where && { project: where.project, cwd: first });
  /** At a desk of the campus, project and task are clear. */
  const settled = !!where?.desk;
  const project = meant && (settled || !meant.cwd || v.cwd.trim() === meant.cwd) ? meant.project : folders.find((f) => f.project && f.cwd === v.cwd.trim())?.project;
  const recent = folders.filter((f) => f.project).slice(0, 8);
  // The one that it was opened for can always be seen, and chosen again.
  if (where && !recent.some((r) => r.project === where.project)) recent.unshift({ cwd: first, project: where.project });
  const own = tasks.filter((t) => t.project === project), rest = own.find(isDefault)?.name ?? defaultTask;
  const taskName = v.task.replace(/\s+/g, ' ').trim().toLowerCase();
  const task = own.find((t) => t.name.toLowerCase() === taskName);
  const known = [...new Set([...sessions.values()].map((i) => i.session.cwd).filter(Boolean))].sort();
  const field = (name: keyof typeof v) => ({ value: v[name], onChange: (e: { target: { value: string } }) => setV({ ...v, [name]: e.target.value }) });
  useEffect(() => {
    let current = true;
    if (/^[/~]/.test(v.cwd)) void connection.call('folders', { typed: v.cwd }).then((f) => current && setFound(f), () => {});
    // Most of what is typed on the way is not a folder yet.
    const wait = setTimeout(() => void connection.call('board', { cwd: v.cwd.trim() }).then((b) => { if (current) { setBoard(b); setBoardTask(''); } }, () => {}), 250);
    return () => { current = false; clearTimeout(wait); };
  }, [v.cwd]);
  const id = useId(), box = useRef<HTMLTextAreaElement>(null), cwd = v.cwd.trim();
  const sent = useDraft(`launch ${where?.project ?? ''} ${where?.task ?? ''}`, v.prompt, (prompt) => setV((v) => ({ ...v, prompt })));
  const commands = useCommands({ of: agent && /^[/~]/.test(cwd) ? { adapter: agent, cwd } : null, text: v.prompt, setText: (prompt) => setV({ ...v, prompt }), field: box });
  const ready = board?.tasks.filter((t) => t.state === 'todo') ?? [];
  const promptFor = (id: string) => { const t = ready.find((x) => x.id === id); return t ? `Work on Kanvas task ${t.id}: ${t.title}` : ''; };
  const chooseTask = (id: string) => {
    setBoardTask(id);
    // Only replaces what this put there itself.
    if (!v.prompt.trim() || v.prompt === promptFor(boardTask)) setV({ ...v, prompt: promptFor(id) });
  };

  const ends = after.flatMap((k) => endOf(k, state) ?? []), waits = when === 'after' && after.length > 0;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      // None at all is something else than not to say which: then the daemon takes the name of the folder.
      const common = { adapter: agent, ...(project === undefined ? {} : { project }), approvals: ask && canAsk ? 'ask' : 'native', ...files.given() };
      const prompt = v.prompt.trim();
      if (when === 'now') {
        const given = Object.fromEntries(Object.entries({ ...v, prompt }).filter(([, x]) => x.trim()));
        const { key } = await connection.call('launch', { ...given, ...common, ...(boardTask ? { boardTask } : {}) });
        files.sent();
        await seat(key, where?.desk);
        sent();
        onClose();
        return open(key);
      }
      if (when === 'after' && !after.length) throw new Error('Choose what it comes after.');
      // Its place was chosen for the task it was dropped on.
      const { key } = await connection.call('plan', { ...v, prompt, ...common, after: waits ? after : [], starts: waits ? starts : 'itself', passOn, now: count, ...(where?.at && v.task === (where.task ?? '') ? { at: where.at } : {}) });
      files.sent();
      await seat(key, where?.desk);
      sent();
      onClose();
    });
  };
  // Usually the same as for the one before.
  const inherits = !!(where?.after || where?.desk) && first !== '';
  const folder = <label className="folder">Folder<input type="text" list="folders" required={!inherits} spellCheck={false} autoComplete="off" placeholder="~/Desktop/my-project" {...field('cwd')} /></label>;
  const what = (
    <>
      <div className="big"><label htmlFor={id}>What should it do?</label><LongText id={id} field={box} {...commands.props} onKeyDown={commands.onKeyDown} rows={when === 'after' ? 3 : 4} data-focus="" required={when !== 'now'} placeholder={when === 'now' ? 'Write a prompt for this agent, or leave it blank and write to it later.' : 'Write a prompt for this agent. It does not see the conversations of the others.'} {...field('prompt')} /></div>
      {commands.items}
      <Chips files={files} />
      {adding ? <AttachMore files={files} cwd={v.cwd} onClose={() => { setAdding(false); box.current?.focus(); }} /> : <AttachButton wide open={false} onOpen={setAdding} />}
    </>
  );
  const name = <label className="name"><span>Name <small>optional</small></span><input type="text" placeholder={when === 'now' ? undefined : 'What its card says. Otherwise how the prompt begins'} {...field('name')} /></label>;
  return (
    <Dialog title={where?.after ? 'What comes next' : 'New agent'} onClose={onClose}>
      <form ref={form} onSubmit={submit} {...files.props}>
        {where?.desk && <p className="task-path">{icons.frame}{[project || 'No project', v.task || rest].join(' › ')}<small>at the free desk</small></p>}
        <AgentChoice value={agent} onChange={setAgent} />
        <div className="pair">
          <ModelField key={agent} agent={agent} value={v.model} onChange={(model) => setV({ ...v, model })} />
          <EffortField agent={agent} model={v.model} value={v.effort} onChange={(effort) => setV((v) => ({ ...v, effort }))} />
        </div>
        {task?.about && (
          <section className="launch-context" aria-label="Task context">
            <div className="row">{icons.frame}<strong>{task.name}</strong><small>For reference only</small></div>
            <p>{task.about}</p>
          </section>
        )}
        {what}
        {!state.older && <fieldset className="when">
          <legend>When does it start?</legend>
          <div className="segments">{whens.map(([w, label]) => <button key={w} type="button" aria-pressed={when === w} onClick={() => setWhen(w)}>{label}</button>)}</div>
          {when === 'later' && <p className="why">Its card stands ready until you press Start on it, or an orchestrator starts it.</p>}
          {when === 'after' && (
            <WaitsFor project={project ?? where?.project} task={v.task} after={after} onAdd={(key) => setAfter([...after, key])} onRemove={(key) => setAfter(after.filter((k) => k !== key))} starts={starts} onStarts={setStarts} passOn={passOn} onPassOn={setPassOn}>
              <Count ends={ends} now={count} onNow={setCount} />
            </WaitsFor>
          )}
        </fieldset>}
        {/* Until it starts, its card is all there is of it. */}
        {when !== 'now' && name}
        <div className="place">
          {recent.length > 0 && !where?.after && !settled && (
            <fieldset className="chips">
              <legend>Project</legend>
              {recent.map((r) => <button key={r.project} type="button" aria-pressed={project === r.project} title={r.cwd} onClick={() => { mean(r); setV({ ...v, cwd: r.cwd, ...(project === r.project ? {} : { task: '' }) }); }}>{r.project || 'No project'}</button>)}
            </fieldset>
          )}
          {!inherits && folder}
        </div>
        <datalist id="folders">{[...new Set([...known, ...found])].map((f) => <option key={f} value={f} />)}</datalist>
        {!settled && <label><span>Task <small>optional, a new or an existing one</small></span><input type="text" list="tasks" autoComplete="off" placeholder={rest} {...field('task')} /></label>}
        <datalist id="tasks">{own.map((t) => <option key={t.name} value={t.name} />)}</datalist>
        {board && when === 'now' && (
          <label><span>Kanvas task <small>{ready.length ? 'optional, from this folder’s board' : 'none on this board is ready to start'}</small></span>
            <select value={boardTask} disabled={!ready.length} onChange={(e) => chooseTask(e.target.value)}>
              <option value="">None</option>
              {ready.map((t) => <option key={t.id} value={t.id}>{t.id} {t.title}</option>)}
            </select>
          </label>
        )}
        <details>
          <summary>{upperFirst([inherits && 'folder', settled && 'task', when === 'now' && 'name', 'permissions'].filter(Boolean).join(', ').replace(/, (?=\w+$)/, ' and '))}</summary>
          {inherits && folder}
          {settled && <label><span>Task <small>another one has other desks</small></span><input type="text" list="tasks" autoComplete="off" placeholder={rest} {...field('task')} /></label>}
          {when === 'now' && name}
          <fieldset className="choice">
            <legend>Permissions</legend>
            <label><input type="radio" name="ask" checked={!ask || !canAsk} onChange={() => setAsk(false)} />As in {agentName(agent)} itself</label>
            {canAsk && <label><input type="radio" name="ask" checked={ask} onChange={() => setAsk(true)} />Ask me about every step</label>}
          </fieldset>
        </details>
        {ask && canAsk && <p className="why">Steps that need permission go to your notifications instead of being approved automatically.</p>}
        <Problem>{error}</Problem>
        <div className="buttons end">
          <button type="button" onClick={onClose}>Cancel</button>
          <button className="primary" disabled={busy || !agent || files.waits}>{when === 'now' ? (busy ? 'Launching' : 'Launch') : 'Plan it'}</button>
        </div>
      </form>
    </Dialog>
  );
}
