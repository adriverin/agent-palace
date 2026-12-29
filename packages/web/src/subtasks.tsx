// The work on one task as a board. Each card is an agent, whether it has started or not, so its
// column follows from that: only "done" is for the user to say.
import { useState } from 'react';
import type { Planned } from '@acc/daemon/hub';
import type { Stage } from '@acc/core/finished';
import { Problem, useAction, useActs, useCode, useStore } from './bits.tsx';
import { Card } from './card.tsx';
import { connection } from './connection.ts';
import { icons } from './icons.tsx';
import { bucket, columnOf, inOrder, moveTo, storedProject, visible, workOn, type Item, type TaskGroup } from './model.ts';
import { PlannedCard } from './planned.tsx';

const stages: Stage[] = ['todo', 'doing', 'review', 'done'];
const labels = { todo: 'To do', doing: 'In progress', review: 'In review', done: 'Done' };

export function TaskProgress({ done, total }: { done: number; total: number }) {
  const label = `${done} of ${total} done`;
  return <span className="task-progress" title={label}><progress aria-label={label} max={total} value={done} />{done}/{total}</span>;
}

/** The one way to give a task an agent. That it starts now, after others or later is chosen there. */
export function AddAgent({ project, name }: { project: string; name: string }) {
  const { launch } = useActs();
  return <button className="add-agent nodrag" aria-label={`New agent on ${name}`} title={`New agent on ${name}: now, after others or later`} onClick={() => launch({ project: storedProject(project), task: name })}>{icons.plus}<span>New agent</span></button>;
}

/** Of what is done, only the latest. The rest is under the filter "Done". */
const most = 12;

/** A swimlane on the project board. */
export function Columns({ project, group, selected, query }: { project: string; group: TaskGroup; selected: string | null; query: string }) {
  const { sessions, planned } = useStore(), { open } = useActs(), code = useCode();
  const [over, setOver] = useState<Stage | null>(null), [drag, setDrag] = useState<{ key: string; from: Stage; plan: boolean } | null>(null);
  const { run, error } = useAction();
  const done = workOn(storedProject(project), group.name, sessions.values(), planned.values()).items.filter((i) => bucket(i.session) === 'done' && visible(i.session, 'done', query, code(i.session)))
    .sort((a, b) => b.session.lastEventAt - a.session.lastEventAt);
  const cards = inOrder({ ...group, items: [...group.items, ...done.slice(0, most)] }).map((x) => ({ x, key: 'session' in x ? x.session.key : x.key, at: 'session' in x ? columnOf(x.session) : 'todo' as Stage }));
  const move = drag && ((to: Stage) => moveTo(drag.from, to, drag.plan));
  const drop = (to: Stage) => {
    const what = move?.(to), key = drag?.key;
    setOver(null);
    setDrag(null);
    // Somebody else may have written its prompt, so that is read first.
    if (what === 'start' && planned.get(key!)?.imported) return open(key!);
    if (what) void run(() => (what === 'start' ? connection.call('start_planned', { key }) : connection.call('edit', { key, taskState: what === 'done' ? 'done' : 'needs_review' })));
  };
  return (
    <>
      <div className="task-columns">
        {stages.map((stage) => {
          const here = cards.filter((c) => c.at === stage), can = move?.(stage);
          return (
            <section key={stage} className={`task-column ${stage} ${can ? 'can' : ''} ${over === stage ? 'over' : ''}`} aria-label={labels[stage]}
              onDragOver={(e) => { if (can) { e.preventDefault(); setOver(stage); } }}
              onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(null); }}
              onDrop={(e) => { e.preventDefault(); drop(stage); }}>
              <h5><i />{can === 'start' && over === stage ? (planned.get(drag!.key)?.imported ? 'Read it first' : 'Start it') : labels[stage]}<span>{stage === 'done' ? done.length : here.length}</span></h5>
              {here.map(({ x, key }) => (
                <div key={key} draggable onDragStart={(e) => { e.dataTransfer.setData('text/plain', key); setDrag({ key, from: stage, plan: !('session' in x) }); }} onDragEnd={() => { setOver(null); setDrag(null); }}>
                  <WorkCard of={x} selected={selected} />
                </div>
              ))}
              {stage === 'done' && done.length > most && <p className="why">And {done.length - most} more, in the list under “Done”.</p>}
            </section>
          );
        })}
      </div>
      <Problem>{error}</Problem>
    </>
  );
}

/** One piece of work, whether its agent has started or not. */
export const WorkCard = ({ of, selected }: { of: Item | Planned; selected: string | null }) => ('session' in of ? <Card item={of} selected={of.session.key === selected} /> : <PlannedCard planned={of} selected={of.key === selected} />);
