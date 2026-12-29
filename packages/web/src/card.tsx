import { Code, GoOn, IconButton, Stage, StatusLine, Steps, useActs, useAction, useCode, useStanding, useStore } from './bits.tsx';
import { connection } from './connection.ts';
import { Avatar, icons } from './icons.tsx';
import { agentName, begins, briefOf, delivery, describes, goal, news, onBoard, plainStep, progress, repeats, type Item } from './model.ts';

/** One agent at a glance: which, in what state, what for, how far, and what is new. */
export function Card({ item, selected }: { item: Item; selected: boolean }) {
  const { session: s, can } = item, name = s.name || 'Untitled';
  const { boards, boardTasks, briefs } = useStore(), code = useCode()(s);
  const { open, write } = useActs();
  const { run, busy, error } = useAction();
  const brief = briefOf(s, briefs), aim = goal(s, onBoard(s.key, boards, boardTasks), brief), steps = progress(s), line = error || news(s, brief), { kind } = useStanding(s), at = kind === 'good' ? 'review' : kind;
  // One that directs others is violet whatever its state, which its sign and words still say.
  const directs = s.directs !== null;
  const working = s.connection === 'live' && s.execution === 'working', step = working ? plainStep(s.activity) : '';
  const stage = !steps && working && brief && describes(s, brief) ? brief.body.stage : null;
  // Where a summary stands, the text itself is one glance away, and it says who wrote it.
  const short = !!brief && describes(s, brief) && (aim === brief.body.goal || line === brief.body.progress);
  const source = (shown: string, what: string, text: string) => (brief && [brief.body.goal, brief.body.progress].includes(shown) ? `${what}:\n${text}` : shown);
  // Often the name says it already. Then the name and the news have the room.
  const told = !aim || repeats(aim, name);
  return (
    <article className={`tile ${at} ${directs ? 'lead' : ''}`} aria-label={name}>
      <button className={`card ${told ? 'brief' : ''}`} aria-pressed={selected} onClick={() => open(s.key)}>
        <span className="head">
          <Avatar session={s} />
          <span className="who"><span className="state"><Code>{code}</Code><StatusLine session={s} /></span><span className="name" title={told ? source(aim, 'You wrote', s.prompt) || name : name}>{begins(aim, name) ? aim : name}</span></span>
        </span>
        {!told && <span className="goal" title={source(aim, 'You wrote', s.prompt)}>{aim}</span>}
        {steps ? <Steps of={steps} working={working} /> : stage && <Stage stage={stage} working now={step} />}
        {line && line !== aim && !(stage && line === step) && <span className={error ? 'news problem' : 'news'} title={source(line, 'It wrote', s.said)}>{line}</span>}
        <span className="meta"><span>{agentName(s.adapterId)}</span>{directs && <span>Directs {s.directs || 'all projects'}</span>}{s.branch && <span className="branch">{s.branch}</span>}{short && <span className="short" title={`Summarised by ${brief.by}. Point at a text to see the original.`}>{icons.sparkle}</span>}</span>
      </button>
      <span className="acts">
        <GoOn item={item} small />
        {at === 'review' && <IconButton label={`Mark ${name} as done`} disabled={busy} onClick={() => void run(() => connection.call('edit', { key: s.key, taskState: 'done' }))}>{icons.check}</IconButton>}
        {working && can.interrupt.ok && <IconButton label={`Interrupt ${name}`} disabled={busy} onClick={() => void run(() => connection.call('interrupt', { key: s.key }))}>{icons.stop}</IconButton>}
        {at !== 'done' && delivery(item).how !== 'no' && <IconButton label={`Write to ${name}`} onClick={() => write([s.key])}>{icons.write}</IconButton>}
      </span>
    </article>
  );
}
