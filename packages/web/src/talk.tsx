// The conversation about a project as a whole. It belongs to the message bar and stands
// above that. It is no card, because it is not one of the agents that do the work.
import type { ReactNode } from 'react';
import { IconButton, Problem, StatusLine, useActs, useAction, useStore } from './bits.tsx';
import { connection } from './connection.ts';
import { Conversation } from './conversation.tsx';
import { Avatar, Bubble, icons } from './icons.tsx';
import { agentName, busy as atWork, type Item } from './model.ts';
import { Request } from './request.tsx';

export const talkName = (project: string) => project || 'All projects';

/** What one could ask, for a conversation that has not begun. */
const starters = (project: string) => [
  'What is happening right now?', 'What needs me, and what should I look at first?', project ? 'What was finished lately, and what is left?' : 'Which projects moved lately, and which are stuck?',
  // Asks and does not act, because one press sends it. To commit and push is the natural answer to what it says.
  project ? 'What is not committed or pushed yet?' : 'Which projects have changes that are not committed or pushed?',
  project ? 'Write a status report to a file in the project.' : 'Write a status report of all projects to a file.',
];

export function Talk({ project, item, asked, agent, onAsk, onClose }: {
  project: string;
  item: Item | undefined;
  /** The first message, while its agent is being started. */
  asked: string;
  agent: string;
  onAsk: (text: string) => void;
  onClose: () => void;
}) {
  const { link } = useStore(), { open } = useActs(), { run, busy, error } = useAction();
  const s = item?.session, title = talkName(project);
  const running = !!s && s.connection === 'live' && atWork(s) && s.evidence === 'observed';
  const head = (sign: ReactNode, state: ReactNode, tools: ReactNode) => (
    <header>
      {sign}<span className="who"><strong>{title}</strong>{state}</span>
      {tools}<IconButton label="Hide the conversation" title="Hide (Esc)" onClick={onClose}>{icons.down}</IconButton>
    </header>
  );
  /** The old one is over, so its program can end. It stays among the past conversations. */
  const renew = () => run(async () => {
    await connection.call('edit', { key: s!.key, taskState: 'done' });
    if (s!.attached && s!.connection === 'live') await connection.call('release', { key: s!.key });
  });
  if (!s) return (
    <section className="talk" aria-label={`About ${title}`}>
      {head(<Bubble size={32} />, <span className="why">{asked ? `Starting ${agentName(agent)}` : `About ${project ? 'the project' : 'your projects'} as a whole`}</span>, null)}
      {asked ? <div className="conversation"><article className="message user"><p className="plain">{asked}</p></article></div> : (
        <div className="starters">
          <p>Ask what your agents are doing, or what they found. It reads their summaries, and their conversations if it has to. It can also plan tasks, write files, and commit and push, but it does not direct agents.</p>
          <ul>{starters(project).map((q) => <li key={q}><button type="button" onClick={() => onAsk(q)}>{q}</button></li>)}</ul>
        </div>
      )}
    </section>
  );
  return (
    <section className="talk" aria-label={`About ${title}`}>
      {head(<Avatar session={s} size={32} />, <span className="state"><StatusLine session={s} /><span className="by">{agentName(s.adapterId)}</span></span>, (
        <>
          {running && item.can.interrupt.ok && <IconButton label="Interrupt" disabled={busy} onClick={() => void run(() => connection.call('interrupt', { key: s.key }))}>{icons.stop}</IconButton>}
          <IconButton label="New conversation" disabled={busy || running} onClick={() => void renew()}>{icons.plus}</IconButton>
          <IconButton label="Open at the side" title="Open at the side, with changes and details" onClick={() => open(s.key, 'conversation', true)}>{icons.aside}</IconButton>
        </>
      ))}
      <Problem>{error}</Problem>
      <Conversation key={s.key} session={s} online={link === 'online'} />
      {s.requests.map((r) => (
        <section key={r.id} className="pinned" aria-label="Request">
          {r.kind !== 'question' && <p className="what">{r.title}</p>}
          <Request sessionKey={s.key} request={r} />
        </section>
      ))}
    </section>
  );
}
