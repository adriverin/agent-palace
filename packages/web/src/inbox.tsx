import type { InboxItem } from '@acc/core';
import { chosenTask } from '@acc/core/codes';
import { GoOn, IconButton, Problem, useActs, useAction, useCode, useNow, useStore } from './bits.tsx';
import { connection } from './connection.ts';
import { Avatar, icons } from './icons.tsx';
import { ago, agentName, compose, goOn, handing, inWords, onBoard, sortInbox, standing, successors } from './model.ts';
import { KanvasLink } from './board.tsx';
import { NextButtons } from './next.tsx';
import { meant, Questions, Request } from './request.tsx';

/** What waits for the user, then who has stopped, and below it what has been finished. */
export function Inbox() {
  const state = useStore(), now = useNow(), { inbox, sessions } = state;
  const { blocking, results } = sortInbox([...inbox.values()]);
  // One that failed or whose plan is used up waits for nobody. It is counted apart, as everywhere else.
  const stopped = blocking.filter((i) => { const s = sessions.get(i.sessionKey)?.session; return !!s && i.kind === 'failed' && ['fail', 'limit'].includes(standing(s, state, now).kind); }), waits = blocking.filter((i) => !stopped.includes(i));
  const { run, busy } = useAction();
  return (
    <section className="inbox" aria-label="Notifications">
      {!blocking.length && !results.length && <p className="empty">Nothing waits for you. Questions, permissions and results appear here.</p>}
      {waits.length > 0 && <h2>Waits for you <span className="count">{waits.length}</span></h2>}
      <ul aria-live="polite">{waits.map((i) => <Entry key={i.key} item={i} />)}</ul>
      {stopped.length > 0 && <><h2>Stopped <span className="count quiet">{stopped.length}</span></h2><ul aria-live="polite">{stopped.map((i) => <Entry key={i.key} item={i} />)}</ul></>}
      {results.length > 0 && (
        <>
          <h2>Finished <span className="count quiet">{results.length}</span><button className="link" disabled={busy} onClick={() => void run(() => Promise.all(results.map((i) => connection.call('dismiss', { item: i.key }))))}>Clear all</button></h2>
          <ul>{results.map((i) => <Entry key={i.key} item={i} />)}</ul>
        </>
      )}
    </section>
  );
}

/** `bare`: without saying whose it is, for where that stands above it already. */
export function Entry({ item: i, bare = false }: { item: InboxItem; bare?: boolean }) {
  const state = useStore(), { sessions, boards, boardTasks, adapters, tasks } = state, { open } = useActs(), code = useCode();
  const agent = sessions.get(i.sessionKey), session = agent?.session;
  const on = i.key.endsWith('#board') ? onBoard(i.sessionKey, boards, boardTasks) : null;
  const { run, busy, error } = useAction();
  const now = useNow();
  if (!session) return null;
  const question = i.kind === 'question' && !i.request ? session.question : null;
  // Asked in plain text, so the answer is a prompt, and not every agent takes prompts from here.
  const answerable = compose(agent!).mode === 'send';
  const asking = question ?? (i.request?.kind === 'question' ? i.request : null);
  // Often the plan of this account is used up, and another one could go on at once.
  const others = i.kind === 'failed' && session.cwd ? successors(session, adapters, now).filter((o) => !o.spent && handing(session, o).ok).slice(0, 3) : [];
  // A plan that is used up is no error, and passes.
  const at = standing(session, state, now), spent = i.kind === 'failed' && (at.kind === 'limit' || at.kind === 'need');
  return (
    <li className={`entry ${spent && at.kind === 'limit' ? 'limit' : spent ? 'attention' : i.kind}`} {...meant}>
      {!bare && <div className="row">
        <button className="from" onClick={() => open(i.sessionKey)} title="Open the conversation">
          <Avatar session={session} size={32} />
          <span className="who"><strong>{session.name || 'Untitled'}</strong><span>{[code(session), session.project, chosenTask(session, tasks), agentName(session.adapterId), ago(now - i.openedAt)].filter(Boolean).join(' · ')}</span></span>
        </button>
        {!i.request && <IconButton label="Dismiss" disabled={busy} onClick={() => void run(() => connection.call('dismiss', { item: i.key }))}>{icons.close}</IconButton>}
      </div>}
      {!asking && i.kind !== 'finished' && <p className="what">{spent ? inWords(at) : i.title}</p>}
      {i.request ? <Request sessionKey={i.sessionKey} request={i.request} />
        : question && !answerable ? <><p className="detail">{question.text}</p><p className="why">Answer it in its terminal, or open the conversation to continue here.</p></>
        : question ? <Questions questions={[question]} busy={busy} error={error} onAnswer={(a) => run(() => connection.call('send', { key: i.sessionKey, text: a[question.id]!.join(', ') }))} />
        : i.detail && <p className="detail">{i.detail}</p>}
      {i.kind === 'next' && <NextButtons target={i.key.slice(i.key.indexOf('#next ') + 6)} from={i.sessionKey} />}
      {(others.length > 0 || (at.waits?.for === 'you' && at.waits.to === 'go on')) && (
        <div className="buttons small">
          <GoOn item={agent!} />
          {others.map((o) => <button key={o.id} disabled={busy} title={handing(session, o).note} onClick={() => void run(() => connection.call('continue_with', { key: i.sessionKey, adapter: o.id, text: goOn }))}>Continue with {o.name}</button>)}
        </div>
      )}
      {on && <p className="why">Answer it on the board, or in the conversation.</p>}
      {(i.kind === 'finished' || on) && (
        <div className="buttons small">
          {i.kind === 'finished' && <button disabled={busy} onClick={() => void run(() => connection.call('edit', { key: i.sessionKey, taskState: 'done' }))}>Mark as done</button>}
          {i.kind === 'finished' && <button onClick={() => open(i.sessionKey, 'changes')}>See changes</button>}
          {on && <KanvasLink on={on} />}
        </div>
      )}
      {!question && <Problem>{error}</Problem>}
    </li>
  );
}
