import type { ReactNode } from 'react';
import type { Session } from '@acc/core';
import { useNow } from './bits.tsx';
import { status, type Tone } from './model.ts';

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
  frame: <Line><rect x="3.2" y="4" width="13.6" height="12" rx="3" /><path d="M3.2 8h13.6" /></Line>,
  play: <Line><path d="M7 4.8v10.4l8.4-5.2z" fill="currentColor" /></Line>,
  side: <Line><rect x="3.2" y="4" width="13.6" height="12" rx="3" /><path d="M8 4v12" /></Line>,
  grid: <Line size={16}><rect x="3.5" y="3.5" width="5.2" height="5.2" rx="1.6" /><rect x="11.3" y="3.5" width="5.2" height="5.2" rx="1.6" /><rect x="3.5" y="11.3" width="5.2" height="5.2" rx="1.6" /><rect x="11.3" y="11.3" width="5.2" height="5.2" rx="1.6" /></Line>,
  again: <Line size={16}><path d="M15.8 10a5.8 5.8 0 1 1-1.9-4.3M14.3 2.8v3.3H11" /></Line>,
  slash: <Line><rect x="3.2" y="3.2" width="13.6" height="13.6" rx="3.4" /><path d="m11.6 6.6-3.2 6.8" /></Line>,
  meter: <Line><path d="M3.4 13.6a7 7 0 1 1 13.2 0M10 11.4l3-3.6" /></Line>,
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

const marks: Record<Tone, ReactNode> = {
  need: <><path d="M20 11.5v10" /><path d="M20 27.7v.1" /></>,
  work: <g className="dots" stroke="none" fill="currentColor"><circle cx="12.8" cy="20" r="2.4" /><circle cx="20" cy="20" r="2.4" /><circle cx="27.2" cy="20" r="2.4" /></g>,
  good: <path d="m13 20.8 4.7 4.7 9.3-10.7" />,
  idle: <path d="M16.3 14.5v11M23.7 14.5v11" />,
  fail: <path d="m14.5 14.5 11 11M25.5 14.5l-11 11" />,
  off: <path d="M25.8 22.7A7 7 0 0 1 17.3 14.2a7 7 0 1 0 8.5 8.5z" fill="currentColor" strokeWidth="1.5" />,
};
const asks = <><path d="M16 16.3a4 4 0 1 1 6.1 3.4c-1.4.9-2.1 1.5-2.1 3" /><path d="M20 27.7v.1" /></>;
const hub = <><path d="M20 20 12.5 14M20 20l7.5-6M20 20v8.7" strokeWidth="2" /><g fill="currentColor" stroke="none"><circle cx="20" cy="20" r="3.7" /><circle cx="12.3" cy="13.8" r="2.7" /><circle cx="27.7" cy="13.8" r="2.7" /><circle cx="20" cy="29" r="2.7" /></g></>;

export const Hub = ({ size = 36 }: { size?: number }) => (
  <svg className="avatar lead" viewBox="0 0 40 40" width={size} height={size} aria-hidden="true"><circle className="shape" cx="20" cy="20" r="18" /><g className="mark">{hub}</g></svg>
);
/** The outline of a kind of agent, without a state. */
export const Kind = ({ id, size = 26 }: { id: string; size?: number }) => (
  <svg className="avatar kind" viewBox="0 0 40 40" width={size} height={size} aria-hidden="true"><g className="shape">{outline(id)}</g></svg>
);

/** A state without an agent, to explain it. */
export const Sign = ({ tone, size = 30 }: { tone: Tone; size?: number }) => (
  <svg className={`avatar ${tone}`} viewBox="0 0 40 40" width={size} height={size} aria-hidden="true"><circle className="shape" cx="20" cy="20" r="18" /><g className="mark">{marks[tone]}</g></svg>
);

/** Outline: which agent. Colour and sign: its state. Always next to the state in words. */
export function Avatar({ session: s, size = 36 }: { session: Session; size?: number }) {
  const { tone } = status(s, useNow()), mark = tone === 'need' && s.execution === 'waiting_input' ? asks : marks[tone];
  if (s.directs === null) return <svg className={`avatar ${tone}`} viewBox="0 0 40 40" width={size} height={size} aria-hidden="true"><g className="shape">{outline(s.adapterId)}</g><g className="mark">{mark}</g></svg>;
  return (
    <span className="with-badge">
      <Hub size={size} />
      <svg className={`avatar badge ${tone}`} viewBox="0 0 40 40" width={size * 0.5} height={size * 0.5} aria-hidden="true"><circle className="shape" cx="20" cy="20" r="19" /><g className="mark">{mark}</g></svg>
    </span>
  );
}
