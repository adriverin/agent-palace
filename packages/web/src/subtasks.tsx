import { useState, type FormEvent } from 'react';
import type { Subtask } from '@acc/daemon/hub';
import { IconButton, Problem, useAction, useActs, useStore } from './bits.tsx';
import { connection } from './connection.ts';
import { Dialog } from './dialogs.tsx';
import { icons } from './icons.tsx';
import { storedProject, subtaskName, type TaskGroup } from './model.ts';

type State = Subtask['state'];
const states: State[] = ['todo', 'doing', 'review', 'done'];
const labels = { todo: 'To do', doing: 'In progress', review: 'In review', done: 'Done' };
const options = states.map((s) => <option key={s} value={s}>{labels[s]}</option>);

export function SubtaskSheet({ project, name, id, onClose }: { project: string; name: string; id?: string; onClose: () => void }) {
  const { tasks } = useStore(), { run, busy, error } = useAction();
  const task = tasks.find((t) => t.project === project && t.name === name), cards = task?.subtasks ?? [];
  const [old] = useState(() => cards.find((c) => c.key === id));
  const [title, setTitle] = useState(old?.title ?? ''), [about, setAbout] = useState(old?.about ?? '');
  const [state, setState] = useState<State>(old?.state ?? 'todo'), [deps, setDeps] = useState(old?.deps ?? []);
  const others = cards.filter((c) => c.key !== id), called = (c: Subtask) => `${subtaskName(task!, c)} ${c.title}`;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      await connection.call('save_subtask', {
        project, name, key: id, title, about, deps, ...(state !== old?.state ? { state } : {}),
      });
      onClose();
    });
  };
  return (
    <Dialog title={old ? `Subtask ${subtaskName(task!, old)}` : 'New subtask'} onClose={onClose}>
      <form className="task-form" onSubmit={submit}>
        <p className="task-path">{icons.frame}{name}</p>
        <label>Subtask title<input type="text" required autoFocus placeholder="What’s one part of this task?" value={title} onChange={(e) => setTitle(e.target.value)} /></label>
        <label><span>Description <small>optional</small></span><textarea rows={3} placeholder="What needs to happen for this part to be done?" value={about} onChange={(e) => setAbout(e.target.value)} /></label>
        <div className="subtask-fields">
          <label>Status<select value={state} onChange={(e) => setState(e.target.value as State)}>{options}</select></label>
          {others.length > 0 && <label>Blocked by
            <select value="" onChange={(e) => setDeps([...deps, e.target.value])}>
              <option value="" disabled>{deps.length ? 'Add dependency…' : 'Choose a subtask…'}</option>
              {others.filter((c) => !deps.includes(c.key)).map((c) => <option key={c.key} value={c.key}>{called(c)}</option>)}
            </select>
          </label>}
        </div>
        {deps.length > 0 && <ul className="dependencies">{deps.map((key) => {
          const card = others.find((c) => c.key === key);
          return <li key={key} className="row"><span>{card ? called(card) : 'Removed subtask'}</span><IconButton label="Remove dependency" onClick={() => setDeps(deps.filter((d) => d !== key))}>{icons.close}</IconButton></li>;
        })}</ul>}
        <Problem>{error}</Problem>
        <div className="buttons end">
          {id && <button type="button" className="remove" disabled={busy} onClick={() => void run(async () => { await connection.call('remove_subtask', { project, name, key: id }); onClose(); })}>Remove subtask</button>}
          <span className="spring" />
          <button type="button" onClick={onClose}>Cancel</button>
          <button className="primary" disabled={busy || !title.trim()}>{id ? 'Save' : 'Add subtask'}</button>
        </div>
      </form>
    </Dialog>
  );
}

interface Lane {
  project: string;
  group: TaskGroup;
}

export function TaskProgress({ cards }: { cards: Subtask[] }) {
  const done = cards.filter((c) => c.state === 'done').length, label = `${done} of ${cards.length} subtasks done`;
  return <span className="task-progress" title={label}><progress aria-label={label} max={cards.length} value={done} />{done}/{cards.length}</span>;
}

export function AddSubtask({ project, name }: { project: string; name: string }) {
  const { subtask } = useActs(), { supportsSubtasks } = useStore();
  return supportsSubtasks ? <button className="add-subtask nodrag" aria-label={`Add subtask to ${name}`} title={`Add subtask to ${name}`} onClick={() => subtask({ project: storedProject(project), name })}>{icons.plus}<span>Add subtask</span></button> : null;
}

export function SubtaskCard({ project, group, card }: Lane & { card: Subtask }) {
  const { subtask, launch } = useActs(), { run, busy, error } = useAction();
  const parent = { project: storedProject(project), name: group.name };
  const waiting = group.subtasks.filter((c) => card.deps.includes(c.key) && c.state !== 'done');
  const blocked = card.state === 'todo' && waiting.length > 0;
  return (
    <article className={`subtask-card ${blocked ? 'blocked' : card.state}`} aria-label={card.title}>
      <header>
        <span className="ident">{subtaskName(group, card)}</span>
        <label className="card-state nodrag">
          <i />{blocked ? 'Blocked' : labels[card.state]}{icons.down}
          <select aria-label={`Status of ${card.title}`} value={card.state} disabled={busy} onChange={(e) => {
            const state = e.target.value;
            void run(() => connection.call('save_subtask', { ...parent, key: card.key, state }));
          }}>{options}</select>
        </label>
      </header>
      <button className="subtask-body" aria-label={`Edit subtask ${card.title}`} onClick={() => subtask({ ...parent, id: card.key })}>
        <strong>{card.title}</strong>
        {card.about && <span>{card.about}</span>}
      </button>
      <Problem>{error}</Problem>
      <footer>
        {blocked ? <span className="blockers" title={waiting.map((c) => c.title).join('\n')}>Waits for {waiting.map((c) => subtaskName(group, c)).join(', ')}</span> : <span className="spring" />}
        {card.state !== 'done' && <button className="nodrag" aria-label={`New agent for ${card.title}`} onClick={() => launch({ project: parent.project, task: group.name, subtask: card.key })}>{icons.addAgent}New agent</button>}
      </footer>
    </article>
  );
}

/** A swimlane on the project board. A drop only changes the status within this task. */
export function Columns({ project, group }: Lane) {
  const [over, setOver] = useState<State | null>(null);
  const [drag, setDrag] = useState<Subtask | null>(null);
  const { run, error } = useAction();
  return (
    <>
      <div className="task-columns">
        {states.map((state) => {
          const cards = group.subtasks.filter((c) => c.state === state);
          return (
            <section key={state} className={`task-column ${state} ${over === state ? 'over' : ''}`} aria-label={labels[state]}
              onDragOver={(e) => { if (drag) { e.preventDefault(); setOver(state); } }}
              onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(null); }}
              onDrop={(e) => {
                e.preventDefault();
                if (drag && drag.state !== state) void run(() => connection.call('save_subtask', { project: storedProject(project), name: group.name, key: drag.key, state }));
                setOver(null);
                setDrag(null);
              }}>
              <h5><i />{labels[state]}<span>{cards.length}</span></h5>
              {cards.map((c) => (
                <div key={c.key} draggable onDragStart={(e) => { e.dataTransfer.setData('text/plain', c.title); setDrag(c); }} onDragEnd={() => { setOver(null); setDrag(null); }}>
                  <SubtaskCard project={project} group={group} card={c} />
                </div>
              ))}
            </section>
          );
        })}
      </div>
      <Problem>{error}</Problem>
    </>
  );
}
