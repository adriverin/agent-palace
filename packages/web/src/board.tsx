import { useEffect, useState } from 'react';
import type { TaskDetail } from '@acc/daemon/hub';
import { Problem } from './bits.tsx';
import { connection } from './connection.ts';
import { boardState, type OnBoard } from './model.ts';

/** Only while Kanvas is running. Boards are changed there, never here. */
export const KanvasLink = ({ on }: { on: OnBoard }) =>
  on.board.url && <a className="button" href={`${on.board.url}#${encodeURIComponent(on.task.id)}`} target="_blank" rel="noreferrer">Open in Kanvas</a>;

/** The Kanvas task an agent works on, as the board has it now. */
export function OnTheBoard({ sessionKey, on }: { sessionKey: string; on: OnBoard }) {
  const { task: t, waitsFor } = on;
  const [detail, setDetail] = useState<TaskDetail | null>(null);
  const [problem, setProblem] = useState('');
  useEffect(() => {
    let current = true;
    setProblem('');
    connection.call('board_task', { key: sessionKey }).then((d) => current && setDetail(d), (e: Error) => current && setProblem(e.message));
    return () => void (current = false);
    // The board object is a new one each time the board changes.
  }, [sessionKey, on.board, t.id]);
  return (
    <div className="on-board">
      <p><strong>{t.id}</strong> {t.title} <span className="chip">{boardState(t.state)}</span></p>
      {waitsFor.length > 0 && <p>Waits for {waitsFor.map((w) => `${w.id} ${w.title} (${boardState(w.state)})`).join(', ')}</p>}
      <Problem>{problem}</Problem>
      {detail?.text && <p className="plain">{detail.text}</p>}
      {detail && detail.notes.length > 0 && (
        <ul aria-label="Notes">{detail.notes.map((n, i) => <li key={i}><small>{n.by}{Date.parse(n.at) ? `, ${new Date(n.at).toLocaleString()}` : ''}</small><p className="plain">{n.text}</p></li>)}</ul>
      )}
      <KanvasLink on={on} />
    </div>
  );
}
