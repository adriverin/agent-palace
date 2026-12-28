// What an imported snapshot told about an agent: how far it was where it came from, and what was said there.
// Only to read. It never goes to a provider.
import { useEffect, useState } from 'react';
import type { CampusRecord } from '@acc/campus/world';
import { useStore } from './bits.tsx';
import { connection } from './connection.ts';
import { Part } from './details.tsx';
import { icons } from './icons.tsx';

export function Brought({ of }: { of: string }) {
  const { campus } = useStore(), known = !!campus, [record, set] = useState<CampusRecord | null>(null);
  useEffect(() => {
    let current = true;
    set(null);
    if (known) void connection.call('campus_record', { key: of }).then((r) => current && set(r), () => {});
    return () => void (current = false);
  }, [of, known]);
  if (!record) return null;
  const { summary, progress = [], conversation = [], state } = record;
  return (
    <Part title="Where it came from">
      <p className="why">It was “{record.id}” in an imported campus{state && state !== 'planned' ? ` and ${{ working: 'was working', waiting: 'was waiting for an answer', finished: 'had finished', failed: 'had failed', idle: 'was idle', done: 'was done' }[state]}` : ''}. This is only to read: the agent here knows nothing of it.</p>
      {summary && <><p className="headline">{summary.goal}</p><p>{summary.progress}</p>{summary.next && <p className="then">{icons.next}{summary.next}</p>}</>}
      {progress.length > 0 && <ol className="plan">{progress.map((x, i) => <li key={i} className={x.state === 'open' ? 'todo' : x.state}><i>{x.state === 'done' && icons.check}</i>{x.text}</li>)}</ol>}
      {conversation.length > 0 && <details><summary>What was said there</summary><div className="brought">{conversation.map((m, i) => <p key={i} className={m.role}><b>{{ user: 'User', agent: 'Agent', tool: 'Step' }[m.role]}</b> {m.text}</p>)}</div></details>}
    </Part>
  );
}
