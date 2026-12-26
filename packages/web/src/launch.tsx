import { useEffect, useRef, useState, type FormEvent } from 'react';
import { defaultTask, isDefault } from '@acc/core/codes';
import type { Board, Planned } from '@acc/daemon/hub';
import { IconButton, Problem, useActs, useAction, useStore, type Where } from './bits.tsx';
import { useCommands } from './commands.tsx';
import { connection } from './connection.ts';
import { AgentChoice, Dialog, Switch, useAgent } from './dialogs.tsx';
import { Avatar, icons, Kind, Sign } from './icons.tsx';
import { ModelField } from './models.tsx';
import { agentName, before, endOf, projectFolders, subtaskName, taskKey, visible, type End } from './model.ts';
import { Count } from './next.tsx';

type When = 'now' | 'after' | 'later';
const whens: [When, string][] = [['now', 'Now'], ['after', 'After others'], ['later', 'Later']];
const reached = { finished: 'has finished', held: 'needs you', open: 'not finished yet' };

/** Starts an agent, or plans one: after others, or for when the user wants it. With `planned`, it changes that one. */
export function Launch({ where, planned: was, onClose }: { where?: Where; planned?: Planned; onClose: () => void }) {
  const state = useStore(), { sessions, adapters, tasks, projects, links, planned, settings } = state, { open } = useActs();
  const [last, remember] = useAgent();
  const [chosen, choose] = useState(was?.adapterId), agent = chosen ?? last;
  const folders = projectFolders(sessions.values(), projects);
  const [first] = useState(() => was?.cwd ?? where?.after?.map((k) => sessions.get(k)?.session.cwd ?? planned.get(k)?.cwd).find(Boolean) ?? folders.find((f) => f.project === where?.project)?.cwd ?? '');
  const [v, setV] = useState({ cwd: first, prompt: was?.prompt ?? '', name: was?.name ?? '', task: was?.task ?? where?.task ?? '', model: was?.model ?? '' });
  const setAgent = (id: string) => {
    const kind = (x: string) => adapters.find((a) => a.id === x)?.provider;
    choose(id);
    if (!was) remember(id);
    // Accounts of one provider have the same models. For another agent the name means nothing.
    if (kind(id) !== kind(agent) || kind(id) === 'acp') setV((v) => ({ ...v, model: '' }));
  };
  const [ask, setAsk] = useState(was?.approvals === 'ask');
  const [after, setAfter] = useState(() => (was ? before(was.key, links).map((l) => l.from) : where?.after ?? []));
  const [when, setWhen] = useState<When>(after.length ? 'after' : was ? 'later' : 'now');
  const [starts, setStarts] = useState<Planned['starts']>(was && before(was.key, links).length ? was.starts : 'itself');
  const [passOn, setPassOn] = useState(was?.passOn ?? true);
  const [count, setCount] = useState(true);
  const [found, setFound] = useState<string[]>([]);
  const [board, setBoard] = useState<Board | null>(null);
  const [boardTask, setBoardTask] = useState('');
  const canAsk = adapters.find((a) => a.id === agent)?.canAsk ?? true;
  const { run, busy, error } = useAction();
  const recent = folders.filter((f) => f.project).slice(0, 8);
  // The folder says which project it is, unless the project has no folder yet.
  const project = was && v.cwd.trim() === was.cwd ? was.project : where?.after && v.cwd.trim() === first ? where.project : folders.find((f) => f.cwd === v.cwd.trim())?.project ?? (where && !folders.some((f) => f.project === where.project) ? where.project : undefined);
  const own = tasks.filter((t) => t.project === project), rest = own.find(isDefault)?.name ?? defaultTask;
  const taskName = v.task.replace(/\s+/g, ' ').trim().toLowerCase();
  const task = own.find((t) => t.name.toLowerCase() === taskName);
  const card = task?.subtasks?.find((c) => c.key === (where?.subtask ?? was?.subtask));
  const known = [...new Set([...sessions.values()].map((i) => i.session.cwd).filter(Boolean))].sort();
  const field = (name: keyof typeof v) => ({ value: v[name], onChange: (e: { target: { value: string } }) => setV({ ...v, [name]: e.target.value }) });
  useEffect(() => {
    let current = true;
    if (/^[/~]/.test(v.cwd)) void connection.call('folders', { typed: v.cwd }).then((f) => current && setFound(f), () => {});
    // Most of what is typed on the way is not a folder yet.
    const wait = setTimeout(() => void connection.call('board', { cwd: v.cwd.trim() }).then((b) => { if (current) { setBoard(b); setBoardTask(''); } }, () => {}), 250);
    return () => { current = false; clearTimeout(wait); };
  }, [v.cwd]);
  const box = useRef<HTMLTextAreaElement>(null), cwd = v.cwd.trim();
  const commands = useCommands({ of: agent && /^[/~]/.test(cwd) ? { adapter: agent, cwd } : null, text: v.prompt, setText: (prompt) => setV({ ...v, prompt }), field: box });
  const ready = board?.tasks.filter((t) => t.state === 'todo') ?? [];
  const promptFor = (id: string) => { const t = ready.find((x) => x.id === id); return t ? `Work on Kanvas task ${t.id}: ${t.title}` : ''; };
  const chooseTask = (id: string) => {
    setBoardTask(id);
    // Only replaces what this put there itself.
    if (!v.prompt.trim() || v.prompt === promptFor(boardTask)) setV({ ...v, prompt: promptFor(id) });
  };

  // --- what it comes after ---
  const ends = after.flatMap((k) => endOf(k, state) ?? []), fresh = was ? ends.filter((e) => !before(was.key, links).some((l) => l.from === e.key)) : ends;
  /** Those that could be told to decide. One that has yet to start gets the tools then. */
  const deciders = settings.handOver ? ends.filter((e) => planned.has(e.key) || e.sessions.some((s) => sessions.get(s.key)?.can.startNext)) : [];
  const decider = ends.length === 1 ? ends[0]!.name : 'The agent that finishes last';
  const waits = when === 'after' && after.length > 0;
  const here = project ?? where?.project, near = (p: string) => here === undefined || p === here;
  const options: [string, { key: string; name: string }[]][] = [
    ['Tasks', tasks.filter((t) => near(t.project) && !isDefault(t) && !(t.project === here && t.name === v.task.trim())).map((t) => ({ key: taskKey(t.project, t.name), name: t.name }))],
    ['Agents', [...sessions.values()].filter((i) => near(i.session.project) && visible(i.session, 'open', '')).map((i) => ({ key: i.session.key, name: i.session.name || 'Untitled' }))],
    ['Planned', [...planned.values()].filter((p) => near(p.project) && p.key !== was?.key).map((p) => ({ key: p.key, name: p.name }))],
  ];

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const common = { adapter: agent, ...(project ? { project } : {}), ...(card ? { subtask: card.key } : {}), approvals: ask && canAsk ? 'ask' : 'native' };
      if (when === 'now' && !was) {
        const given = Object.fromEntries(Object.entries(v).filter(([, x]) => x.trim()));
        const { key } = await connection.call('launch', { ...given, ...common, ...(boardTask ? { boardTask } : {}) });
        onClose();
        return open(key);
      }
      if (when === 'after' && !after.length) throw new Error('Choose what it comes after.');
      const plan = { ...v, ...common, after: waits ? after : [], starts: waits ? starts : 'ok', passOn, now: count };
      if (was) await connection.call('replan', { key: was.key, ...plan });
      // Its place was chosen for the task it was dropped on.
      else await connection.call('plan', { ...plan, ...(where?.at && v.task === (where.task ?? '') ? { at: where.at } : {}) });
      if (was && when === 'now') { const { key } = await connection.call('start_planned', { key: was.key }); onClose(); return open(key); }
      onClose();
    });
  };
  // Usually the same as for the one before.
  const inherits = !!(was || where?.after) && first !== '';
  const folder = <label className="folder">Folder<input type="text" list="folders" required={!inherits} spellCheck={false} autoComplete="off" placeholder="~/Desktop/my-project" {...field('cwd')} /></label>;
  const sign = (e: End) => (e.sessions.length === 1 ? <Avatar session={e.sessions[0]!} size={26} /> : planned.has(e.key) ? <Kind id={planned.get(e.key)!.adapterId} /> : <Sign tone={e.state === 'finished' ? 'good' : e.state === 'held' ? 'need' : 'work'} size={26} />);
  return (
    <Dialog title={was ? 'Planned agent' : where?.after ? 'What comes next' : 'New agent'} onClose={onClose}>
      <form onSubmit={submit}>
        <AgentChoice value={agent} onChange={setAgent} />
        <ModelField key={agent} agent={agent} value={v.model} onChange={(model) => setV({ ...v, model })} />
        {task && (task.about || card) && (
          <section className="launch-context" aria-label="Task context">
            <div className="row">{icons.frame}<strong>{task.name}</strong><small>For reference only</small></div>
            {task.about && <p>{task.about}</p>}
            {card && <><strong><span className="ident">{subtaskName(task, card)}</span> {card.title}</strong>{card.about && <p>{card.about}</p>}</>}
          </section>
        )}
        <label className="big">What should it do?<textarea ref={box} {...commands.props} onKeyDown={commands.onKeyDown} rows={when === 'after' ? 3 : 4} autoFocus={!was} required={when !== 'now'} placeholder={when === 'now' ? 'Write a prompt for this agent, or leave it blank and write to it later.' : 'Write a prompt for this agent. It does not see the conversations of the others.'} {...field('prompt')} /></label>
        {commands.items}
        {!state.older && <fieldset className="when">
          <legend>When does it start?</legend>
          <div className="segments">{whens.map(([w, label]) => <button key={w} type="button" aria-pressed={when === w} onClick={() => setWhen(w)}>{label}</button>)}</div>
          {when === 'later' && <p className="why">Its card stands ready until you start it. You can connect it to others on the canvas.</p>}
          {when === 'after' && (
            <div className="after">
              {ends.length > 0 && <ul aria-label="It waits for">{ends.map((e) => <li key={e.key}>{sign(e)}<span>{e.name}<small>{e.key.startsWith('task:') ? 'Task, ' : ''}{reached[e.state]}</small></span><IconButton label={`Do not wait for ${e.name}`} onClick={() => setAfter(after.filter((k) => k !== e.key))}>{icons.close}</IconButton></li>)}</ul>}
              <select aria-label="Wait for" value="" onChange={(e) => setAfter([...after, e.target.value])}>
                <option value="">{after.length ? 'And also after…' : 'Choose an agent or a task…'}</option>
                {options.map(([label, all]) => { const left = all.filter((o) => !after.includes(o.key)); return left.length > 0 && <optgroup key={label} label={label}>{left.map((o) => <option key={o.key} value={o.key}>{o.name}</option>)}</optgroup>; })}
              </select>
              {ends.length > 0 && (
                <>
                  <Count ends={fresh} now={count} onNow={setCount} />
                  <fieldset className="choice stack">
                    <legend>{ends.length === 1 ? 'When it has finished' : 'When all have finished'}</legend>
                    <label><input type="radio" name="starts" checked={starts === 'itself'} onChange={() => setStarts('itself')} />Start by itself</label>
                    <label><input type="radio" name="starts" checked={starts === 'ok'} onChange={() => setStarts('ok')} />Ask me first</label>
                    <label className={deciders.length ? '' : 'off'}><input type="radio" name="starts" disabled={!deciders.length} checked={starts === 'agent'} onChange={() => setStarts('agent')} /><span>{decider} decides<small>{deciders.length ? 'It is asked when it has finished, and can leave a note.' : !settings.handOver ? 'Switched off in the settings.' : 'Not possible: it runs in a terminal, or was started before this could be done.'}</small></span></label>
                  </fieldset>
                  <Switch label="Pass on the result" note={`It is told what ${ends.length === 1 ? ends[0]!.name : 'they'} said last.`} on={passOn} onChange={setPassOn} />
                </>
              )}
            </div>
          )}
        </fieldset>}
        <div className="place">
          {recent.length > 0 && !was && !where?.after && (
            <fieldset className="chips">
              <legend>Project</legend>
              {recent.map((r) => <button key={r.project} type="button" aria-pressed={project === r.project} title={r.cwd} onClick={() => setV({ ...v, cwd: r.cwd, ...(project === r.project ? {} : { task: '' }) })}>{r.project}</button>)}
            </fieldset>
          )}
          {!inherits && folder}
        </div>
        <datalist id="folders">{[...new Set([...known, ...found])].map((f) => <option key={f} value={f} />)}</datalist>
        <label><span>Task <small>optional, a new or an existing one</small></span><input type="text" list="tasks" autoComplete="off" placeholder={rest} {...field('task')} /></label>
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
          <summary>{inherits ? 'Folder, name and permissions' : 'Name and permissions'}</summary>
          {inherits && folder}
          <label className="name"><span>Name <small>optional</small></span><input type="text" placeholder={card?.title ?? ''} {...field('name')} /></label>
          <fieldset className="choice">
            <legend>Permissions</legend>
            <label><input type="radio" name="ask" checked={!ask || !canAsk} onChange={() => setAsk(false)} />As in {agentName(agent)} itself</label>
            {canAsk && <label><input type="radio" name="ask" checked={ask} onChange={() => setAsk(true)} />Ask me about every step</label>}
          </fieldset>
        </details>
        {ask && canAsk && <p className="why">Steps that need permission go to your notifications instead of being approved automatically.</p>}
        <Problem>{error || was?.error}</Problem>
        <div className="buttons end">
          {was && <button type="button" disabled={busy} onClick={() => void run(async () => { await connection.call('unplan', { key: was.key }); onClose(); })}>Remove</button>}
          {was && <span className="spring" />}
          <button type="button" onClick={onClose}>Cancel</button>
          <button className="primary" disabled={busy || !agent}>{when === 'now' ? (busy ? 'Launching' : was ? 'Start now' : 'Launch') : was ? 'Save' : 'Plan it'}</button>
        </div>
      </form>
    </Dialog>
  );
}
