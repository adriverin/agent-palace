import { memo, useEffect, useState } from 'react';
import type { Session } from '@acc/core';
import type { Changes as Found, FileDiff, ReviewFile, Scope } from '@acc/daemon/hub';
import { Problem } from './bits.tsx';
import { connection } from './connection.ts';
import { parseDiff } from './diff.ts';

type Review = Omit<Found, 'files'> & { files: ReviewFile[] };
const words: Record<ReviewFile['status'], string> = { added: 'new', modified: '', deleted: 'deleted', renamed: 'renamed', untracked: 'new', conflict: 'conflict', repository: 'another repository' };

/** What changed in the agent's folder, for review. `onMention` puts a place in the code into the prompt. */
export function Changes({ session: s, online, onMention }: { session: Session; online: boolean; onMention: (place: string) => void }) {
  const [scope, setScope] = useState<Scope>('uncommitted');
  const [found, setFound] = useState<Review | null>(null);
  const [error, setError] = useState('');
  /** Counts the refreshes, so that open files are read again as well. */
  const [round, setRound] = useState(0);
  const [asked, ask] = useState(0);
  const working = s.connection === 'live' && s.execution === 'working';
  useEffect(() => {
    if (!online) return;
    let current = true;
    const load = () => connection.call('changes', { key: s.key, scope }).then((c: Review) => {
      if (!current) return;
      setFound(c);
      setRound((r) => r + 1);
      setError('');
    }, (e: Error) => current && (setFound(null), setError(e.message)));
    void load();
    const timer = working ? setInterval(() => document.hidden || void load(), 10_000) : undefined;
    return () => {
      current = false;
      clearInterval(timer);
    };
  }, [s.key, scope, online, asked, working, s.lastTurn?.endedAt]);

  const files = found?.files ?? [], mine = files.filter((f) => f.byAgent), rest = files.filter((f) => !f.byAgent);
  const sum = (some: ReviewFile[], k: 'added' | 'removed') => some.reduce((n, f) => n + (f[k] ?? 0), 0);
  const list = (title: string, some: ReviewFile[], note = '') => some.length > 0 && (
    <section>
      <h3>{title} <span className="count quiet">{some.length}</span> <span className="sums"><span className="add">+{sum(some, 'added')}</span> <span className="del">−{sum(some, 'removed')}</span></span></h3>
      {note && <p className="why">{note}</p>}
      <ul>{some.map((f) => <File key={f.path} session={s.key} scope={scope} file={f} round={round} first={files.length <= 3} onMention={onMention} />)}</ul>
    </section>
  );
  return (
    <div className="changes" role="region" aria-label="Changes" tabIndex={0}>
      <div className="row">
        {found?.base && found.base.commits > 0 ? (
          <div className="segments" role="group" aria-label="Compare with">
            <button aria-pressed={scope === 'uncommitted'} onClick={() => setScope('uncommitted')}>Not committed</button>
            <button aria-pressed={scope === 'branch'} onClick={() => setScope('branch')}>Since {found.base.name} ({found.base.commits} {found.base.commits === 1 ? 'commit' : 'commits'})</button>
          </div>
        ) : found && <span>Not committed</span>}
        <span className="spring" />
        <button onClick={() => ask((n) => n + 1)}>Refresh</button>
      </div>
      <Problem>{error}</Problem>
      {!found && !error && <p className="empty">Reading the changes.</p>}
      {found && !files.length && <p className="empty">Nothing has changed in {s.cwd}.</p>}
      {list('Edited by this agent', mine)}
      {list(mine.length ? 'Also changed in this folder' : 'Changed in this folder', rest, 'By a command the agent ran, by another agent or by you.')}
      {found && found.more > 0 && <p className="why">{found.more} more files are not shown.</p>}
    </div>
  );
}

function File({ session, scope, file: f, round, first, onMention }: { session: string; scope: Scope; file: ReviewFile; round: number; first: boolean; onMention: (place: string) => void }) {
  const [open, setOpen] = useState(first && f.status !== 'repository');
  const [diff, setDiff] = useState<FileDiff | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!open) return;
    let current = true;
    connection.call('diff', { key: session, scope, path: f.path, ...(f.from ? { from: f.from } : {}) }).then((d: FileDiff) => current && (setDiff(d), setError('')), (e: Error) => current && setError(e.message));
    return () => void (current = false);
  }, [open, round, scope, session, f.path, f.from]);
  return (
    <li>
      <details className="file" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary>
          <span className="path">{f.from ? `${f.from} → ` : ''}{f.path}</span>
          {words[f.status] && <span className={`kind ${f.status}`}>{words[f.status]}</span>}
          <span className="sums">{f.added === null ? '' : <><span className="add">+{f.added}</span> <span className="del">−{f.removed}</span></>}</span>
        </summary>
        <Problem>{error}</Problem>
        {!diff && !error && <p className="why">Reading the file.</p>}
        {diff && <DiffLines diff={diff} path={f.path} onMention={onMention} />}
      </details>
    </li>
  );
}

const signs = { add: '+', del: '−', same: ' ', note: '' } as const;

const DiffLines = memo(function DiffLines({ diff, path, onMention }: { diff: FileDiff; path: string; onMention: (place: string) => void }) {
  const hunks = parseDiff(diff.text);
  if (!hunks.length) return <p className="why">{/^Binary/m.test(diff.text) ? 'Not a text file.' : diff.text ? 'Only its name or mode changed.' : 'No changes any more.'}</p>;
  return (
    <div className="diff">
      {hunks.map((h, n) => (
        <div key={n} className="hunk">
          {(n > 0 || h.where) && <p className="hunk-head">{h.where || '…'}</p>}
          {h.lines.map((l, i) => (
            <div key={i} className={`line ${l.kind}`}>
              {l.now ? <button tabIndex={-1} title="Mention this line in your prompt" aria-label={`Mention line ${l.now}`} onClick={() => onMention(`${path}:${l.now}`)}>{l.now}</button> : <span className="number">{l.old}</span>}
              <span className="sign">{signs[l.kind]}</span><code>{l.text}</code>
            </div>
          ))}
        </div>
      ))}
      {diff.clipped && <p className="why">The rest is too long to show here.</p>}
    </div>
  );
});
