// The summary of a project and its history. The bar shows one line of it, and the rest
// only opens on demand. What stands under "History" is recorded and not written by a model.
import { useEffect, useId, useRef, useState } from 'react';
import type { Session } from '@acc/core';
import type { Past, ProjectBrief, Step } from '@acc/daemon/hub';
import { Code, IconButton, Points, Problem, Summarise, useAction, useActs, useNow, useStore } from './bits.tsx';
import { connection } from './connection.ts';
import { icons, Kind } from './icons.tsx';
import { ago, byDay, longDate, outdated, projectBrief } from './model.ts';

const page = 30;
const time = (at: number) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/** What is recorded of a project or a task, as long as somebody looks. `all`: its agents. */
export function usePast(of: { project: string; task?: string }, all: Session[], open = true) {
  const { briefs, supportsHistory } = useStore(), { project, task } = of;
  const [limit, setLimit] = useState(page), [past, setPast] = useState<Past | null>(null), [error, setError] = useState('');
  // Something new to show: an agent has finished a turn, or a summary was written, which can take in new commits.
  const news = Math.max(projectBrief(project, briefs)?.madeAt ?? 0, ...all.map((s) => s.lastTurn?.endedAt ?? 0));
  useEffect(() => {
    if (!open || !supportsHistory) return;
    let gone = false;
    connection.call('project_history', { project, limit, ...(task === undefined ? {} : { task }) }).then((p: Past) => { if (!gone) { setPast(p); setError(''); } }, (e: Error) => { if (!gone) setError(e.message); });
    return () => { gone = true; };
  }, [open, project, task, limit, news, supportsHistory]);
  return { past, error, more: () => setLimit(limit + 2 * page), reset: () => setLimit(page) };
}

/** `all`: its open agents. `row`: on a line of its own instead of in the bar. */
export function Story({ project, all, row = false }: { project: string; all: Session[]; row?: boolean }) {
  const { briefs, supportsHistory } = useStore(), id = useId(), brief = projectBrief(project, briefs);
  const [open, setOpen] = useState(false), { past, error, more, reset } = usePast({ project }, all, open);
  // To write one takes up to half a minute. Nobody has to keep it open for that.
  const sheet = useRef<HTMLDivElement>(null), writing = useAction();
  if (!brief && !supportsHistory) return null;
  return (
    <div className={`gist ${row ? 'row-of-its-own' : ''}`}>
      <button type="button" popoverTarget={id} aria-busy={writing.busy} aria-label={`Summary and history of ${project}`} title="Summary and history">{icons.story}<span className="of">{writing.busy ? 'Writing the summary' : writing.error ? 'The summary could not be written' : brief?.body.headline ?? 'Summary and history'}</span>{icons.down}</button>
      {/* A popover of the browser: it stands above everything, and Escape or a press elsewhere closes it. */}
      <div ref={sheet} id={id} popover="auto" role="dialog" aria-label={`Story of ${project}`} className="story" onBeforeToggle={(e) => { const opens = e.newState === 'open'; setOpen(opens); if (!opens) reset(); }}>
        {open && <Told project={project} all={all} past={past} error={error} writing={writing} onMore={more} onClose={() => sheet.current?.hidePopover()} />}
      </div>
    </div>
  );
}

function Told({ project, all, past, error, writing, onMore, onClose }: { project: string; all: Session[]; past: Past | null; error: string; writing: ReturnType<typeof useAction>; onMore: () => void; onClose: () => void }) {
  const { briefs, supportsHistory } = useStore(), now = useNow(), brief = projectBrief(project, briefs), b = brief?.body;
  const moved = brief ? all.filter((s) => outdated(s, brief)).length : 0;
  return (
    <>
      <header><strong>{project}</strong><IconButton label="Close" onClick={onClose}>{icons.close}</IconButton></header>
      <div className="told">
        {b ? (
          <section aria-label="Summary">
            <p className="headline">{b.headline}</p>
            <p>{b.status}</p>
            <Ahead of={b} />
            {b.story && <><h3>How it got here</h3>{b.story.map((p, n) => <p key={n}>{p}</p>)}</>}
          </section>
        ) : <p className="muted">There is no summary yet. A small model can write one from the conversations of the agents, the commits and the README. That uses a little of your plan.</p>}
        {supportsHistory && <History past={past} onOpen={onClose} onMore={onMore} />}
        <Problem>{error}</Problem>
      </div>
      <footer>
        <span className="why">{brief && <>Written by {brief.by} {ago(now - brief.madeAt)}.{moved > 0 && ` ${moved} ${moved === 1 ? 'agent has' : 'agents have'} moved on since.`}</>}</span>
        <Summarise of={{ project }} again={!!brief} action={writing} />
      </footer>
    </>
  );
}

/** What to watch, and what comes next. */
export const Ahead = ({ of: { watch, next } }: { of: ProjectBrief }) => watch.length + next.length > 0 && <div className="both">
  {watch.length > 0 && <Points title="Watch" icon={icons.warn} kind="watch" points={watch} />}
  {next.length > 0 && <Points title="Next" icon={icons.next} kind="next" points={next} />}
</div>;

export function History({ past, onOpen, onMore }: { past: Past | null; onOpen: () => void; onMore: () => void }) {
  const now = useNow(), commits = past?.steps.filter((s) => s.of === 'commit') ?? [];
  // Whose commit it is only says something where several people work.
  const several = new Set(commits.map((c) => c.by)).size > 1;
  return (
    <section aria-label="History">
      <h3>History{past?.git && <span className="why">{past.git.total} {past.git.total === 1 ? 'commit' : 'commits'}{past.git.branch && ` on ${past.git.branch}`} since {longDate(past.git.since)}</span>}</h3>
      {!past ? <p className="why">Loading.</p> : !past.steps.length && <p className="why">Nothing yet. What agents finish and what is committed will stand here.</p>}
      {byDay(past?.steps ?? [], now).map(({ day, steps }) => (
        <section key={day} className="day" aria-label={day}>
          <h4>{day}</h4>
          <ol>{steps.map((s) => <li key={s.of === 'commit' ? s.id : `${s.key} ${s.at}`}><time>{time(s.at)}</time><Entry step={s} several={several} onOpen={onOpen} /></li>)}</ol>
        </section>
      ))}
      {past?.more && <button type="button" onClick={onMore}>Show earlier</button>}
    </section>
  );
}

function Entry({ step: s, several, onOpen }: { step: Step; several: boolean; onOpen: () => void }) {
  const { sessions } = useStore(), { open } = useActs();
  if (s.of === 'commit') return <div className="step"><i className="commit" /><span><span className="title">{s.title}</span><small><code>{s.id}</code>{several && ` ${s.by}`}</small></span></div>;
  const session = sessions.get(s.key)?.session;
  return (
    <button type="button" className={`step ${s.kind}`} title={`Open ${s.name}`} onClick={() => { onOpen(); open(s.key); }}>
      <Kind id={session?.adapterId ?? ''} size={15} />
      <span>
        <span className="title"><Code>{s.code}</Code>{s.name}</span>
        <span className="news">{s.kind === 'question' && 'Asked: '}{s.text}</span>
      </span>
    </button>
  );
}
