import type { ReactNode } from 'react';
import type { Session } from '@acc/core';
import type { Planned } from '@acc/daemon/hub';
import { useStanding } from './bits.tsx';
import type { Kind as State, Standing } from './model.ts';

const Line = ({ children, size = 18 }: { children: ReactNode; size?: number }) => (
  <svg viewBox="0 0 20 20" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
);
export const icons = {
  up: <Line><path d="M10 16V4.5M5 9.2l5-5 5 5" /></Line>,
  write: <Line><path d="M3.5 5.8a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v5.7a2 2 0 0 1-2 2H9l-3.6 3v-3a2 2 0 0 1-1.9-2z" /></Line>,
  check: <Line><path d="m4.5 10.5 3.8 3.8 7.2-8.3" /></Line>,
  stop: <Line><rect x="5.5" y="5.5" width="9" height="9" rx="2" fill="currentColor" /></Line>,
  plus: <Line><path d="M10 4.5v11M4.5 10h11" /></Line>,
  close: <Line><path d="m5.5 5.5 9 9M14.5 5.5l-9 9" /></Line>,
  sparkle: <Line><path d="M8.5 3.5c.5 3.6 1.9 5 5.5 5.5-3.6.5-5 1.9-5.5 5.5C8 10.9 6.6 9.5 3 9c3.6-.5 5-1.9 5.5-5.5zM15 12.5c.25 1.7.8 2.25 2.5 2.5-1.7.25-2.25.8-2.5 2.5-.25-1.7-.8-2.25-2.5-2.5 1.7-.25 2.25-.8 2.5-2.5z" fill="currentColor" strokeWidth=".8" /></Line>,
  story: <Line><path d="M4 5h12M4 8.6h12M4 12.2h8.5M4 15.8h5" /></Line>,
  past: <Line><circle cx="10" cy="10" r="6.8" /><path d="M10 6.3V10l2.5 1.7" /></Line>,
  settings: <Line><path d="M3.5 6.5h6M14.5 6.5h2M3.5 13.5h2M10.5 13.5h6" /><circle cx="12" cy="6.5" r="2.2" /><circle cx="8" cy="13.5" r="2.2" /></Line>,
  search: <Line size={16}><circle cx="9" cy="9" r="5.3" /><path d="m13 13 3.5 3.5" /></Line>,
  down: <Line size={14}><path d="m5 7.5 5 5 5-5" /></Line>,
  warn: <Line size={16}><path d="M10 3.3 17.2 16H2.8zM10 8.3v3.2M10 13.7v.1" /></Line>,
  info: <Line><circle cx="10" cy="10" r="6.8" /><path d="M10 9.4v4M10 6.6v.1" /></Line>,
  phone: <Line><rect x="6" y="2.8" width="8" height="14.4" rx="2" /><path d="M9.2 14.7h1.6" /></Line>,
  back: <Line size={22}><path d="M12.5 4.5 7 10l5.5 5.5" /></Line>,
  more: <Line><path d="M5 10h.1M10 10h.1M15 10h.1" strokeWidth="2.6" /></Line>,
  addAgent: <Line><circle cx="7.5" cy="6.5" r="3" /><path d="M2 16a5.5 5.5 0 0 1 11 0M16 6v5m-2.5-2.5h5" /></Line>,
  tag: <Line><path d="M3.5 4.8v5l7 7 6-6-7-7h-5a1 1 0 0 0-1 1z" /><path d="M7 7.3v.1" strokeWidth="2.4" /></Line>,
  frame: <Line><rect x="3.2" y="4" width="13.6" height="12" rx="3" /><path d="M3.2 8h13.6" /></Line>,
  folder: <Line size={16}><path d="M3 6.2a1.7 1.7 0 0 1 1.7-1.7h3l1.8 2h5.8A1.7 1.7 0 0 1 17 8.2v5.6a1.7 1.7 0 0 1-1.7 1.7H4.7A1.7 1.7 0 0 1 3 13.8z" /></Line>,
  play: <Line><path d="M7 4.8v10.4l8.4-5.2z" fill="currentColor" /></Line>,
  aside: <Line><rect x="3.2" y="4" width="13.6" height="12" rx="3" /><path d="M12 4v12" /></Line>,
  side: <Line><rect x="3.2" y="4" width="13.6" height="12" rx="3" /><path d="M8 4v12" /></Line>,
  map: <Line><path d="M2.5 5 7.5 3l5 2 5-2v12l-5 2-5-2-5 2ZM7.5 3v12m5-10v12" /></Line>,
  grid: <Line size={16}><rect x="3.5" y="3.5" width="5.2" height="5.2" rx="1.6" /><rect x="11.3" y="3.5" width="5.2" height="5.2" rx="1.6" /><rect x="3.5" y="11.3" width="5.2" height="5.2" rx="1.6" /><rect x="11.3" y="11.3" width="5.2" height="5.2" rx="1.6" /></Line>,
  canvas: <Line size={16}><rect x="2.8" y="3.6" width="6" height="5" rx="1.5" /><rect x="11.2" y="11.4" width="6" height="5" rx="1.5" /><path d="M8.8 6.1h3.4a2 2 0 0 1 2 2v3.3" /></Line>,
  kanban: <Line size={16}><rect x="3" y="3.5" width="3.8" height="13" rx="1.4" /><rect x="8.1" y="3.5" width="3.8" height="8" rx="1.4" /><rect x="13.2" y="3.5" width="3.8" height="10.5" rx="1.4" /></Line>,
  list: <Line size={16}><path d="M7.5 5h9M7.5 10h9M7.5 15h9M3.6 5h.1M3.6 10h.1M3.6 15h.1" /></Line>,
  again: <Line size={16}><path d="M15.8 10a5.8 5.8 0 1 1-1.9-4.3M14.3 2.8v3.3H11" /></Line>,
  guide: <Line><path d="M4.2 5.3a1.8 1.8 0 0 1 1.8-1.8h9.3v10.6H6a1.8 1.8 0 0 0-1.8 1.8zM4.2 15.9A1.6 1.6 0 0 0 5.8 17.2h9.5v-3M7.6 6.9h4.6M7.6 9.6h3" /></Line>,
  clip: <Line><path d="m15.8 9.3-5.9 5.9a3.4 3.4 0 0 1-4.8-4.8l6.3-6.3a2.2 2.2 0 0 1 3.2 3.2l-6 6a1.1 1.1 0 0 1-1.6-1.6l5.2-5.2" /></Line>,
  file: <Line><path d="M5.2 4.3a1.5 1.5 0 0 1 1.5-1.5h4.8l3.3 3.4v9.5a1.5 1.5 0 0 1-1.5 1.5H6.7a1.5 1.5 0 0 1-1.5-1.5zM11.3 3v3.5h3.4" /></Line>,
  enlarge: <Line size={16}><path d="M11.5 3.8h4.7v4.7M8.5 16.2H3.8v-4.7M16 4l-5 5M4 16l5-5" /></Line>,
  shrink: <Line size={16}><path d="M15.9 8.8h-4.7V4.1M4.1 11.2h4.7v4.7M11.4 8.6l4.8-4.8M8.6 11.4l-4.8 4.8" /></Line>,
  erase: <Line><path d="m11.2 4.3 4.5 4.5a1.4 1.4 0 0 1 0 2L11.5 15H8L4.3 11.3a1.4 1.4 0 0 1 0-2l5-5a1.4 1.4 0 0 1 1.9 0zM7 6.8l6.3 6.3M11 16.5h5.5" /></Line>,
  slash: <Line><rect x="3.2" y="3.2" width="13.6" height="13.6" rx="3.4" /><path d="m11.6 6.6-3.2 6.8" /></Line>,
  meter: <Line><path d="M3.4 13.6a7 7 0 1 1 13.2 0M10 11.4l3-3.6" /></Line>,
  pencil: <Line size={15}><path d="m4 16 .7-3.4L13.3 4a1.7 1.7 0 0 1 2.4 0l.3.3a1.7 1.7 0 0 1 0 2.4L7.4 15.3zM11.8 5.5l2.7 2.7" /></Line>,
  hide: <Line><path d="M4.4 7.2A11.7 11.7 0 0 0 2.6 10s2.7 4.8 7.4 4.8c1 0 1.9-.2 2.7-.5M8.2 5.4A8 8 0 0 1 10 5.2c4.7 0 7.4 4.8 7.4 4.8a12 12 0 0 1-1.9 2.4M4 4l12 12" /></Line>,
  next: <Line size={16}><path d="M4 10h11.5M11 5.5l4.5 4.5-4.5 4.5" /></Line>,
};

// --- who and in what state ---------------------------------------------------

const wavy = Array.from({ length: 121 }, (_, i) => {
  const a = (i / 120) * 2 * Math.PI, r = 17.2 + 1.5 * Math.cos(8 * a);
  return `${(20 + r * Math.sin(a)).toFixed(2)} ${(20 - r * Math.cos(a)).toFixed(2)}`;
}).join('L');
const corners = Array.from({ length: 6 }, (_, i) => `${(20 + 15.2 * Math.sin((i * Math.PI) / 3)).toFixed(2)},${(20 - 15.2 * Math.cos((i * Math.PI) / 3)).toFixed(2)}`).join(' ');

/** Each kind of agent has its own outline, so it is known without reading. */
const outline = (adapterId: string): ReactNode =>
  /^claude/.test(adapterId) ? <path d={`M${wavy}Z`} />
  : adapterId === 'codex' ? <polygon points={corners} strokeWidth="6" strokeLinejoin="round" />
  : <rect x="3" y="3" width="34" height="34" rx="11" />;

const go = <path d="M16 13.2v13.6L27 20z" fill="currentColor" strokeWidth="2" />;
/** Each state has a sign of its own, so that its colour never says it alone. */
const marks: Record<State, ReactNode> = {
  need: <><path d="M20 11.5v10" /><path d="M20 27.7v.1" /></>,
  work: <g className="dots" stroke="none" fill="currentColor"><circle cx="12.8" cy="20" r="2.4" /><circle cx="20" cy="20" r="2.4" /><circle cx="27.2" cy="20" r="2.4" /></g>,
  good: <path d="m13 20.8 4.7 4.7 9.3-10.7" />,
  idle: <path d="M16.3 14.5v11M23.7 14.5v11" />,
  fail: <path d="m14.5 14.5 11 11M25.5 14.5l-11 11" />,
  // Sand that runs: only time helps.
  limit: <path d="M14.5 12h11M14.5 28h11M15.8 12.3c0 4.4 8.4 5.2 8.4 7.7s-8.4 3.3-8.4 7.7M24.2 12.3c0 4.4-8.4 5.2-8.4 7.7s8.4 3.3 8.4 7.7" strokeWidth="2.4" />,
  // One that hangs on another.
  wait: <><circle cx="13" cy="20" r="3.6" strokeWidth="2.6" /><path d="M17 20h6.2" /><circle cx="27" cy="20" r="4" fill="currentColor" stroke="none" /></>,
  planned: <path d="M16 13.2v13.6L27 20z" strokeWidth="2.6" />,
  // A plug that is out.
  off: <path d="M11 20h5.2M23.8 20H29M16.2 15.6v8.8M23.8 15.6v8.8" />,
  done: <path d="m10.5 20.8 4.2 4.2 8-9.4M20.6 24.4l.6.6 8-9.4" strokeWidth="2.6" />,
};
const signOf = ({ kind, waits }: Standing): ReactNode => (waits?.for !== 'you' ? marks[kind] : waits.to === 'answer' ? asks : waits.to === 'permission' ? marks.need : go);
const asks = <><path d="M16 16.3a4 4 0 1 1 6.1 3.4c-1.4.9-2.1 1.5-2.1 3" /><path d="M20 27.7v.1" /></>;
const hub = <><path d="M20 20 12.5 14M20 20l7.5-6M20 20v8.7" strokeWidth="2" /><g fill="currentColor" stroke="none"><circle cx="20" cy="20" r="3.7" /><circle cx="12.3" cy="13.8" r="2.7" /><circle cx="27.7" cy="13.8" r="2.7" /><circle cx="20" cy="29" r="2.7" /></g></>;

export const Hub = ({ size = 36 }: { size?: number }) => (
  <svg className="avatar lead" viewBox="0 0 40 40" width={size} height={size} aria-hidden="true"><circle className="shape" cx="20" cy="20" r="18" /><g className="mark">{hub}</g></svg>
);
/** The conversation about a project. */
export const Bubble = ({ size = 36 }: { size?: number }) => (
  <svg className="avatar talks" viewBox="0 0 40 40" width={size} height={size} aria-hidden="true"><circle className="shape" cx="20" cy="20" r="18" /><g className="mark"><path d="M11 16.2a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3v6.6a3 3 0 0 1-3 3h-6.4l-4.4 3.7v-3.7H14a3 3 0 0 1-3-3z" strokeWidth="2.4" /></g></svg>
);
/** The outline of a kind of agent, without a state. */
export const Kind = ({ id, size = 26 }: { id: string; size?: number }) => (
  <svg className="avatar kind" viewBox="0 0 40 40" width={size} height={size} aria-hidden="true"><g className="shape">{outline(id)}</g></svg>
);

/** A state without an agent, to explain it. */
export const Sign = ({ tone, size = 30 }: { tone: State; size?: number }) => (
  <svg className={`avatar ${tone}`} viewBox="0 0 40 40" width={size} height={size} aria-hidden="true"><circle className="shape" cx="20" cy="20" r="18" /><g className="mark">{marks[tone]}</g></svg>
);

/** Outline: which agent, and broken as long as there is none behind it. Colour and sign: its state. Always next to the state in words. */
export function Avatar({ session: s, size = 36 }: { session: Session | Planned; size?: number }) {
  const at = useStanding(s), sign = signOf(at), directs = 'directs' in s && s.directs !== null;
  // It moves as long as something comes from it.
  const look = `${at.kind} ${at.time.startsWith('nothing new') ? 'quiet' : ''}`;
  if (!directs) return <svg className={`avatar ${look} ${'directs' in s ? '' : 'to-come'}`} viewBox="0 0 40 40" width={size} height={size} aria-hidden="true"><g className="shape">{outline(s.adapterId)}</g><g className="mark">{sign}</g></svg>;
  return (
    <span className="with-badge">
      {s.chat ? <Bubble size={size} /> : <Hub size={size} />}
      <svg className={`avatar badge ${look}`} viewBox="0 0 40 40" width={size * 0.5} height={size * 0.5} aria-hidden="true"><circle className="shape" cx="20" cy="20" r="19" /><g className="mark">{sign}</g></svg>
    </span>
  );
}
