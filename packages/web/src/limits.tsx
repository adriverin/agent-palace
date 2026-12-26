import { useState } from 'react';
import type { Limit, Usage } from '@acc/core';
import { clock, left, leftText, tightest, usedUp } from '@acc/core/limits';
import { IconButton, Problem, useAction, useNow, useStore } from './bits.tsx';
import { connection, type Adapter } from './connection.ts';
import { icons, Kind } from './icons.tsx';
import { agentName, ago } from './model.ts';

/** So little that one should know. */
const little = 10;
const percent = (n: number) => `${n > 0 ? Math.max(1, Math.floor(n)) : 0}% left`;

/** How much is left, as a bar that empties. Always beside the number. */
export const Meter = ({ value }: { value: number }) => <span className={`meter ${value <= little ? 'low' : ''}`} aria-hidden="true"><i style={{ width: `${value}%` }} /></span>;

/**
 * In a few words, for where an agent is chosen: `Week: 89% left`. The limit has its name, because
 * another one can take its place at any time, for example when the 5 hours are full again. Empty if nothing is known.
 */
export function shortly(u: Usage | undefined, now: number): string {
  const l = tightest(u, now), over = usedUp(u, now);
  if (over) return over.until ? `used up until ${clock(over.until, now)}` : 'used up';
  return l ? `${l.name}: ${percent(left(l, now))}` : '';
}
/** The same as a number for a bar, or null if nothing is known. */
export function least(u: Usage | undefined, now: number): number | null {
  const l = tightest(u, now);
  return l && left(l, now);
}

function Line({ of: l, now }: { of: Limit; now: number }) {
  const n = left(l, now), again = l.resetsAt && l.resetsAt > now && n < 100 ? clock(l.resetsAt, now) : '';
  return (
    <li>
      <span>{l.name}</span><span className="much"><b>{n > 0 ? percent(n) : 'Used up'}</b>{again && `, resets ${again}`}</span>
      <Meter value={n} />
    </li>
  );
}

function Account({ of: a, whole }: { of: Adapter; whole: boolean }) {
  const now = useNow(), u = a.usage!, l = tightest(u, now), n = l ? left(l, now) : 0;
  const name = <><Kind id={a.id} size={18} /><span className="of">{agentName(a.id)}</span></>;
  if (!whole) return (
    <li className="account" title={u.limits.map((x) => `${x.name}: ${leftText(x, now)}`).join('\n') || u.problem}>
      {name}<span className={l && n <= 0 ? 'much none' : 'much'}>{l && n > 0 ? <>{l.name} <b>{percent(n)}</b></> : l ? shortly(u, now) : 'not known'}</span>
      {l && <Meter value={n} />}
    </li>
  );
  return (
    <li className="account whole">
      <p>{name}{u.plan && <span className="much">{u.plan.charAt(0).toUpperCase() + u.plan.slice(1).replaceAll('_', ' ')}</span>}</p>
      {u.limits.length > 0 && <ul>{u.limits.map((x) => <Line key={x.name} of={x} now={now} />)}</ul>}
      {u.problem ? <p className="why">{u.limits.length ? `As of ${ago(now - u.at)}. ` : ''}Could not be read now: {u.problem}</p> : now - u.at > 60_000 && <p className="why">As of {ago(now - u.at)}</p>}
    </li>
  );
}

/** What is left of the plan of each account. Closed, it names the limit of each that ends first. */
export function Limits() {
  const { adapters } = useStore(), [open, setOpen] = useState(() => localStorage.getItem('acc-limits') === 'open'), { run, busy, error } = useAction();
  // Some are billed in another way, or cannot say.
  const all = adapters.filter((a) => a.usage && (a.usage.limits.length || a.usage.problem) && a.health.ok);
  if (!all.length) return null;
  const toggle = () => { localStorage.setItem('acc-limits', open ? 'closed' : 'open'); setOpen(!open); };
  return (
    <section className={`limits ${open ? 'open' : ''}`} aria-label="Limits">
      <h2>
        <button className="plain-button" aria-expanded={open} title={open ? 'Show less' : 'Show every limit'} onClick={toggle}>Limits{icons.down}</button>
        <IconButton label="Check the limits now" disabled={busy} aria-busy={busy} onClick={() => void run(() => connection.call('limits'))}>{icons.again}</IconButton>
      </h2>
      <ul>{all.map((a) => <Account key={a.id} of={a} whole={open} />)}</ul>
      <Problem>{error}</Problem>
    </section>
  );
}
