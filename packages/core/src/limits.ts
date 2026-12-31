// What is left of a plan. Also for the browser, so without anything of Node.
import type { Limit, Usage } from './types.ts';

/** In percent. Full again once its time is over, also if nobody has said so yet. */
export const left = (l: Limit, now: number) => (l.resetsAt !== undefined && l.resetsAt <= now ? 100 : Math.max(0, 100 - l.used));

/** The limit that leaves the least, or null if none is known. */
export const tightest = (u: Usage | undefined, now: number): Limit | null => u?.limits.reduce<Limit | null>((a, l) => (a && left(a, now) <= left(l, now) ? a : l), null) ?? null;

/** When a plan that is used up can be used again: every limit that is reached has to pass. Null if there is something left. */
export function usedUp(u: Usage | undefined, now: number): { until: number | null } | null {
  const over = u?.limits.filter((l) => left(l, now) <= 0) ?? [];
  if (!over.length) return null;
  return { until: over.some((l) => l.resetsAt === undefined) ? null : Math.max(...over.map((l) => l.resetsAt!)) };
}

/** `15:00`, or `Tue 15:00` if that is not within a day. */
export function clock(at: number, now: number): string {
  const d = new Date(at), time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return at - now < 20 * 3_600_000 ? time : `${d.toLocaleDateString([], { weekday: 'short' })} ${time}`;
}
/** `86% left, full again at 15:00`. */
export function leftText(l: Limit, now: number): string {
  const n = left(l, now), again = l.resetsAt !== undefined && l.resetsAt > now ? clock(l.resetsAt, now) : '';
  return n <= 0 ? `used up${again ? ` until ${again}` : ''}` : `${Math.floor(n)}% left${again && n < 100 ? `, full again at ${again}` : ''}`;
}
/** The time a limit is for. */
export const span = (minutes: number): string => {
  const [n, unit] = minutes % 10_080 === 0 ? [minutes / 10_080, 'week'] : minutes % 1440 === 0 ? [minutes / 1440, 'day'] : minutes % 60 === 0 ? [minutes / 60, 'hour'] : [minutes, 'minute'];
  return n === 1 ? unit[0]!.toUpperCase() + unit.slice(1) : `${n} ${unit}s`;
};

/** How the providers say it: "You've hit your 5-hour limit · resets 2:30am (Europe/Zurich)", "You’ve hit your usage limit. … try again at 3:27 PM.", or "… at Dec 31st, 2026 3:27 PM." A model that wrote too many tokens has reached a limit as well, but not that of the plan. */
const says = /\b(?:usage|session|weekly|monthly|daily|spending|opus|sonnet|fable|\d+[- ]hours?) (?:limit|quota)\b|\bhit your (?:\S+ ){0,3}limit\b|\bout of (?:extra )?(?:usage|credits)\b|\bquota\b.*\b(?:exceeded|exhausted|used up)\b/i;
const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
/** The time that such a text names, as the next one after it was written. In the time of this device, which is what providers use. */
function named(text: string, after: number): number | null {
  const [, month, day, hour, minute = '0', half] = /\b(?:resets?|try again)(?: at| on)? (?:([a-z]{3})[a-z]* (\d{1,2})(?:st|nd|rd|th)?(?:, \d{4})?(?:,? at|,)? )?(\d{1,2})(?::(\d\d))?\s?(am|pm)?\b/i.exec(text) ?? [];
  if (!hour || (!half && !/:\d\d/.test(text))) return null;
  const at = new Date(after), h = half ? (Number(hour) % 12) + (half.toLowerCase() === 'pm' ? 12 : 0) : Number(hour), m = month ? months.indexOf(month.toLowerCase()) : -1;
  if (m >= 0) at.setMonth(m, Number(day));
  at.setHours(h, Number(minute), 0, 0);
  if (at.getTime() <= after) m >= 0 ? at.setFullYear(at.getFullYear() + 1) : at.setDate(at.getDate() + 1);
  return at.getTime();
}
/** In percent. With less, a plan may still be the one that has just been used up. */
const plenty = 10;
/**
 * Whether an agent stopped because its plan was used up, and until when that is so: null if nobody says. That
 * time can be over. What the plan says now counts for more than what it said then, because others use it as well.
 */
export function planStop(turn: { endedAt: number; error?: string } | null, u: Usage | undefined, now: number): { until: number | null } | null {
  if (!turn?.error || !says.test(turn.error)) return null;
  const over = usedUp(u, now);
  if (over?.until) return over;
  const said = named(turn.error, turn.endedAt), known = u?.limits.filter((l) => l.used >= 100 && l.resetsAt && l.resetsAt > turn.endedAt).map((l) => l.resetsAt!) ?? [];
  if (said !== null || known.length) return { until: said ?? Math.max(...known) };
  // Once the plan is full again, a new reading no longer has the time that has passed. That there is plenty left says the same.
  // Just after the stop a reading can lag behind and show a little left, which says nothing.
  const full = !!u?.limits.length && u.at > turn.endedAt && u.limits.every((l) => left(l, now) >= plenty);
  return { until: full ? Math.min(u.at, now) : null };
}
