import { createContext, memo, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { HistoryItem, Session } from '@acc/core';
import { addEvent } from '@acc/core/conversation';
import { atWork } from '@acc/core/finished';
import { readPassed, readSigned } from '@acc/core/signature';
import { Diff, Problem } from './bits.tsx';
import { connection } from './connection.ts';
import { agentName, plainStep } from './model.ts';

const page = 100;

/** The stored conversation, kept current by live events or, for sessions we only observe, by reading it again. */
function useConversation(s: Session, online: boolean) {
  const [items, setItems] = useState<HistoryItem[] | null>(null);
  const [limit, setLimit] = useState(page);
  const [error, setError] = useState('');
  // Observed sessions do not send everything, so a change of state is the cue to look.
  const cue = s.attached ? '' : `${s.execution}${s.since}`;
  const poll = !s.attached && s.execution === 'working';

  useEffect(() => {
    if (!online) return;
    let current = true;
    // The answer to `history` includes every event sent before it, so it can simply replace them.
    const stop = connection.watch(s.key, (e) => setItems((x) => x && addEvent(x, e)));
    const load = () => connection.call('history', { key: s.key, limit }).then((h: HistoryItem[]) => {
      if (!current) return;
      setItems(h);
      setError('');
    }, (e: Error) => current && setError(e.message));
    void load();
    const timer = poll ? setInterval(() => document.hidden || void load(), 10_000) : undefined;
    return () => {
      current = false;
      clearInterval(timer);
      stop();
    };
  }, [s.key, s.nativeId, s.attached, online, limit, cue, poll]);
  return { items, error, more: items && items.length >= limit ? () => setLimit((l) => Math.min(l * 3, 1000)) : null };
}

export function Conversation({ session, online }: { session: Session; online: boolean }) {
  const { items, error, more } = useConversation(session, online);
  const box = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  useLayoutEffect(() => {
    if (atEnd.current && box.current) box.current.scrollTop = box.current.scrollHeight;
  });
  return (
    <div className="conversation" ref={box} tabIndex={0} role="log" aria-label="Messages" onScroll={(e) => { const b = e.currentTarget; atEnd.current = b.scrollHeight - b.scrollTop - b.clientHeight < 40; }}>
      <Problem>{error}</Problem>
      {more && <button className="link" onClick={() => { atEnd.current = false; more(); }}>Show earlier messages</button>}
      {!items && !error && <p className="empty">Loading the conversation.</p>}
      {items?.length === 0 && <p className="empty">No messages yet.</p>}
      <Over value={!atWork(session)}>{items && inRuns(items).map((r) => (r.length > 4 ? <Run key={r[0]!.id} items={r} /> : r.map((i) => <Entry key={i.id} item={i} />)))}</Over>
    </div>
  );
}

/** Steps that follow each other are one run; a message is a run of its own. */
function inRuns(items: HistoryItem[]): HistoryItem[][] {
  const all: HistoryItem[][] = [];
  for (const i of items) {
    const last = all.at(-1);
    if (i.role === 'tool' && last?.[0]!.role === 'tool') last.push(i);
    else all.push([i]);
  }
  return all;
}

/** Many steps in a row, folded. Those that run now or did not work stay in sight. */
function Run({ items }: { items: HistoryItem[] }) {
  const failed = items.filter((i) => i.status === 'failed' || i.status === 'declined').length, last = items.at(-1)!;
  return (
    <div className="run">
      <details>
        <summary>{items.length} steps{failed > 0 && <span className="end failed">{failed} did not work</span>}{last.status !== 'started' && <span className="last">{plainStep(last.text)}</span>}</summary>
        {items.map((i) => <Tool key={i.id} item={i} />)}
      </details>
      {last.status === 'started' && <Tool item={last} />}
    </div>
  );
}

const Entry = memo(function Entry({ item: i }: { item: HistoryItem }) {
  if (i.role === 'tool') return <Tool item={i} />;
  const { by, text: whole } = i.role === 'user' ? readSigned(i.text) : { by: undefined, text: i.text }, { text, passed } = i.role === 'user' ? readPassed(whole) : { text: whole, passed: [] };
  return (
    <article className={`message ${i.role} ${by ? 'relayed' : ''}`}>
      <h4 className={by ? 'by' : 'hidden'}>{by ?? (i.role === 'user' ? 'You' : 'Agent')}</h4>
      {i.role === 'user' ? <><p className="plain">{text}</p>{passed.map((p, n) => <details key={n} className="passed"><summary>{p.told ? `What it was told of the conversation with ${p.from.split(', ').map(agentName).join(' and ')}` : `Passed on from ${p.from}`}</summary><p className="plain">{p.text}</p></details>)}</> : (
        <Markdown remarkPlugins={[remarkGfm]} components={{
          a: ({ href, children }) => (/^https?:/.test(href ?? '') ? <a href={href} target="_blank" rel="noreferrer">{children}</a> : <span className="path" title={href}>{children}</span>),
          img: ({ alt, src }) => <span className="path">[image: {alt || String(src)}]</span>,
        }}>{i.text}</Markdown>
      )}
    </article>
  );
});

/** Nothing runs any more, so a step without an end was cut off. */
const Over = createContext(false);
const ends = { started: 'running', completed: '', failed: 'failed', declined: 'rejected' } as const;

function Tool({ item: i }: { item: HistoryItem }) {
  const over = useContext(Over), end = over && i.status === 'started' ? 'not finished' : ends[i.status ?? 'completed'];
  const head = <><span className="summary">{i.text}</span>{end && <span className={`end ${i.status}`}>{end}</span>}</>;
  if (!i.detail && !i.output) return <div className="tool">{head}</div>;
  return (
    <details className="tool">
      <summary>{head}</summary>
      {i.detail && (i.files ? <Diff text={i.detail} /> : <pre className="code">{i.detail}</pre>)}
      {i.output && <pre className="code output">{i.output}</pre>}
    </details>
  );
}
