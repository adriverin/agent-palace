import type { ReactNode } from 'react';
import type { Session } from '@acc/core';
import { Editable, Problem, StepsBar, Summarise, useAction, useCode, useNow, useStore } from './bits.tsx';
import { OnTheBoard } from './board.tsx';
import { connection } from './connection.ts';
import { icons } from './icons.tsx';
import { ago, agentName, briefOf, onBoard, outdated, progress, subtaskName } from './model.ts';
import { Follow } from './next.tsx';

/**
 * All there is to know and to set about one agent. It is a tab of its own, so that
 * the conversation has the panel to itself and nothing scrolls inside something else.
 */
export function Details({ session: s, onGone }: { session: Session; /** It was removed from the list. */ onGone: () => void }) {
  const { boards, boardTasks, briefs, adapters, tasks } = useStore(), now = useNow();
  const { run, busy, error } = useAction();
  const call = (method: string, params: object = {}) => () => void run(() => connection.call(method, { key: s.key, ...params }));
  const edit = (field: string) => (value: string) => connection.call('edit', { key: s.key, [field]: value });
  const on = onBoard(s.key, boards, boardTasks), b = briefOf(s, briefs), p = progress(s), working = s.connection === 'live' && s.execution === 'working';
  const switchable = adapters.find((a) => a.id === s.adapterId)?.canAutomatic && (s.attached || s.connection !== 'live');
  const code = useCode()(s), task = tasks.find((t) => t.project === s.project && t.name === s.task);
  const live = s.connection === 'live', askable = s.cwd && s.prompt;
  return (
    <div className="details" tabIndex={0} role="group" aria-label="Details">
      {(b || askable) && (
        <Part title="Summary" act={askable && <Summarise of={{ key: s.key }} again={briefs.has(s.key)} />}>
          {b ? (
            <>
              {b.body.goal && <p className="headline">{b.body.goal}</p>}
              <p>{b.body.progress}</p>
              {b.body.next && <p className="then">{icons.next}{b.body.next}</p>}
              <p className="why">Written by {b.by} {ago(now - b.madeAt)}.{outdated(s, b) && ' It has moved on since.'}</p>
            </>
          ) : <p className="why">Not written yet.</p>}
        </Part>
      )}
      {p && (
        <Part title="Plan" act={<small>{p.done} of {p.total}</small>}>
          <StepsBar of={p} working={working} />
          <ol className={`plan ${working ? 'working' : ''}`}>{s.plan.map((x) => <li key={x.id} className={x.state}><i>{x.state === 'done' && icons.check}</i>{x.text}<span className="hidden">{x.state === 'done' ? ', done' : x.state === 'doing' ? ', in progress' : ''}</span></li>)}</ol>
        </Part>
      )}
      <Part title="Before and after"><Follow of={s.key} /></Part>
      {on && <Part title="On the Kanvas board"><OnTheBoard key={s.key} sessionKey={s.key} on={on} /></Part>}
      <Part title="This agent">
        <dl>
          {code && <><dt>Code</dt><dd title="Says where it belongs, so it changes when the agent gets another task">{code}</dd></>}
          {s.directs === null
            ? <><dt>Task</dt><dd><Editable label="Task" value={s.task} placeholder="General" choices={tasks.filter((t) => t.project === s.project).map((t) => t.name)} onSave={edit('task')} /></dd>
              {!!task?.subtasks?.length && s.subtask !== undefined && <><dt>Subtask</dt><dd><select aria-label="Subtask" value={s.subtask} disabled={busy} onChange={(e) => void run(() => edit('subtask')(e.target.value))}>
                <option value="">None in particular</option>{task.subtasks.map((c) => <option key={c.key} value={c.key}>{subtaskName(task, c)} {c.title}</option>)}
              </select></dd></>}</>
            : <><dt>{s.chat ? 'About' : 'Directs'}</dt><dd>{s.directs || 'All projects'}</dd></>}
          <dt>Project</dt><dd><Editable label="Project" value={s.project} placeholder="No project" onSave={edit('project')} /></dd>
          {boards.size > 0 && <><dt>Kanvas task</dt><dd><Editable label="Kanvas task" value={on?.task.id ?? ''} placeholder="None" onSave={edit('boardTask')} /></dd></>}
          <dt>Permissions</dt><dd>{switchable ? (
            <span className="decides">
              <span className="segments" role="group" aria-label="Permissions">
                <button aria-pressed={s.approvals === 'user'} disabled={busy} onClick={call('approvals', { to: 'ask' })}>Ask me</button>
                <button aria-pressed={s.approvals === 'automatic'} disabled={busy} onClick={call('approvals', { to: 'automatic' })}>Automatic</button>
              </span>
              <span className="why">{s.approvals === 'automatic' ? 'Claude checks each step itself and holds back risky ones.' : 'Steps that need permission wait for you.'}</span>
            </span>
          ) : s.approvals === 'user' ? 'You decide' : s.approvals === 'automatic' ? `Decided automatically by your ${agentName(s.adapterId)} settings, so requests do not appear here` : 'Not reported'}</dd>
          <dt>Agent</dt><dd>{agentName(s.adapterId)}</dd>
          <dt>Model</dt><dd>{s.model || 'Not reported'}</dd>
          <dt>Folder</dt><dd>{s.cwd}</dd>
          {s.branch && <><dt>Branch</dt><dd>{s.branch}</dd></>}
          <dt>Session</dt><dd>{s.nativeId}</dd>
          {s.earlier?.length > 0 && <><dt>Before</dt><dd>{s.earlier.map((e) => `${agentName(e.adapterId)}, until ${ago(now - e.until)}`).join('; ')}</dd></>}
        </dl>
        <div className="buttons small">
          {s.attached && live && <button disabled={busy} onClick={call('release')} title="The conversation is kept and can be resumed">{s.adapterId === 'codex' ? 'Stop following' : 'Close this agent'}</button>}
          {!live && <button disabled={busy} onClick={() => void run(async () => { await connection.call('forget', { key: s.key }); onGone(); })} title="The conversation itself is not deleted">Remove from this list</button>}
        </div>
        <Problem>{error}</Problem>
      </Part>
    </div>
  );
}

const Part = ({ title, act, children }: { title: string; act?: ReactNode; children: ReactNode }) => (
  <section aria-label={title}>
    <div className="row"><h3>{title}</h3><span className="spring" />{act}</div>
    {children}
  </section>
);
