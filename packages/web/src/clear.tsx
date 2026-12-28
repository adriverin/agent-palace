import type { Session } from '@acc/core';
import { atWork, clearing } from '@acc/core/finished';
import { Problem, useAction } from './bits.tsx';
import { connection } from './connection.ts';

/** Whether it has a context that can be cleared. In another program that is at work it cannot. */
export const clearable = (s: Session) => !!s.cwd && !s.earlier?.at(-1)?.unused && !!(s.prompt || s.lastTurn || atWork(s)) && (s.attached || !atWork(s));

/** Asks before the context of an agent is cleared, because it cannot be undone. */
export function ClearContext({ session: s, onEnd }: { session: Session; onEnd: (cleared: boolean) => void }) {
  const { run, busy, error } = useAction();
  return (
    <div className="confirm" role="alertdialog" aria-label="Clear the context">
      <p>{clearing(s)}</p>
      <div className="buttons">
        <button type="button" autoFocus disabled={busy} onClick={() => onEnd(false)}>Cancel</button>
        <button type="button" className="primary" disabled={busy} onClick={() => void run(() => connection.call('clear', { key: s.key, confirmed: true })).then((ok) => ok && onEnd(true))}>{busy ? 'Clearing' : 'Clear context'}</button>
      </div>
      <Problem>{error}</Problem>
    </div>
  );
}
