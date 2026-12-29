// How an agent stands, or one that has not started: one of ten states, always in the same
// words, with the one that it waits for. The cards, the list, the canvas, the phone and the
// campus all ask here, so that they never say different things. No React and no network.
import type { Session, Usage } from '@acc/core';
import { atWork } from '@acc/core/finished';
import { clock, planStop } from '@acc/core/limits';
import type { Board, Link, Planned, TaskRef } from '@acc/daemon/hub';
import { agentName, ago, before, bucket, duration, endOf, met, shortName, type End, type Ends } from './model.ts';

/** From what needs a person first to what can wait. */
export const kinds = ['fail', 'need', 'limit', 'work', 'wait', 'good', 'idle', 'planned', 'off', 'done'] as const;
/**
 * `fail`: it stopped with an error. `need`: it waits for the user. `limit`: its plan is used up. `work`: it is at it.
 * `wait`: for another agent. `good`: finished, and nobody has looked at it yet. `planned`: it has not started. `off`: no
 * program has it open.
 */
export type Kind = (typeof kinds)[number];

/** Who an agent waits for. */
export type Waits =
  | { for: 'you'; to: 'permission' | 'answer' | 'start' | 'go on' }
  /** The keys of agents, planned ones or tasks. */
  | { for: 'agent'; keys: string[] }
  /** Its plan. When that is full again, if anybody knows. */
  | { for: 'limit'; until: number | null };

export interface Standing {
  kind: Kind;
  /** The state: `Working`, `Waits for you`, `Waits for UTG-02`. */
  word: string;
  /** What belongs to it, in a few words: `permission`, `until 15:00`, the reason of a failure. Can be empty. */
  more: string;
  /** For how long, or since when. Can be empty. */
  time: string;
  /** How we know, or all there is to say. */
  why: string;
  waits: Waits | null;
}

/** What it takes to say it. The state of the page has all of this. */
export interface World extends Ends {
  links: Link[];
  boards: Map<string, Board>;
  boardTasks: Map<string, TaskRef>;
  adapters: { id: string; usage?: Usage }[];
}

/** An attached agent sends events all the time while it works. Silence is worth showing. */
const quietAfter = 60_000;
const list = (names: string[]) => (names.length > 3 ? `${names.slice(0, 2).join(', ')} and ${names.length - 2} others` : names.join(', ').replace(/, ([^,]+)$/, ' and $1'));

/** What to call one end of a line: its code, else its name. */
function called(e: End, w: World): string {
  if (e.key.startsWith('task:')) { const prefix = w.tasks.find((t) => t.project === e.project && t.name === e.name)?.prefix; return prefix ? `task ${prefix}` : e.name; }
  const of = w.planned.get(e.key) ?? w.sessions.get(e.key)?.session;
  return (of && shortName(of, w)) || e.name;
}
/** Those that something with these lines still waits for. */
const open = (lines: Link[], w: World) => lines.flatMap((l) => { const e = endOf(l.from, w); return e && !met(l, e) ? [e] : []; });
/** Why that can take a while. */
function held(ends: End[], w: World): string {
  const all = ends.flatMap((e): string[] => {
    const p = w.planned.get(e.key);
    return p ? [p.state === 'failed' ? 'fail' : p.state === 'ready' && before(p.key, w.links).length ? 'need' : ''] : e.sessions.map(bucket);
  });
  const it = ends.length === 1 && !ends[0]!.key.startsWith('task:') ? 'which' : 'where one';
  return all.includes('fail') ? `${it} failed` : all.includes('need') ? `${it} waits for you` : all.includes('limit') ? `${it} is at its plan limit` : '';
}

/** With `now`, because some of it is over at some time. */
export function standing(of: Session | Planned, w: World, now: number): Standing {
  return 'state' in of ? later(of, w) : running(of, w, now);
}

function later(p: Planned, w: World): Standing {
  const lines = before(p.key, w.links), say = (kind: Kind, word: string, more = '', waits: Waits | null = null, why = 'It has not started'): Standing => ({ kind, word, more, time: '', why, waits });
  const asked = p.asked && endOf(p.asked.key, w), who = asked ? called(asked, w) : 'the agent before it';
  switch (p.state) {
    case 'starting': return say('work', 'Working', 'starting', null, 'It is starting');
    case 'failed': return say('fail', 'Failed', 'could not start', null, p.error);
    case 'deciding': return say('wait', `Waits for ${who}`, 'which decides about it', { for: 'agent', keys: p.asked ? [p.asked.key] : [] });
    case 'declined': return say('planned', 'Not started', `${who} decided against it`);
    case 'ready': if (lines.length) return say('need', 'Waits for you', 'to start', { for: 'you', to: 'start' }, 'Those before it have finished');
  }
  if (!lines.length) return say('planned', 'Not started');
  const ends = open(lines, w);
  if (!ends.length) return say('wait', 'Starts next', '', { for: 'agent', keys: lines.map((l) => l.from) }, 'Those before it have just finished');
  return say('wait', `Waits for ${list(ends.map((e) => called(e, w)))}`, held(ends, w) || (ends.every((e) => e.state === 'finished') ? 'to do something more' : ''), { for: 'agent', keys: ends.map((e) => e.key) }, `It has not started. Before it: ${ends.map((e) => e.name).join(', ')}`);
}

function running(s: Session, w: World, now: number): Standing {
  const live = s.connection === 'live', name = agentName(s.adapterId), by = `Reported by ${name}`, why = s.sinceExact || !live ? by : `${by}. It was already like this when first seen`;
  const long = live ? `for ${s.sinceExact ? '' : 'over '}${duration(now - s.since)}` : '', since = ago(now - (s.lastTurn?.endedAt ?? s.lastEventAt));
  const say = (kind: Kind, word: string, more: string, time: string, because = why, waits: Waits | null = null): Standing => ({ kind, word, more, time, why: because, waits });
  const you = (to: Extract<Waits, { for: 'you' }>['to'], more: string, because = why, time = long || since) => say('need', 'Waits for you', more, time, because, { for: 'you', to });

  if (s.taskState === 'done' && !atWork(s)) return say('done', 'Done', '', '', 'You marked it as done');
  if (s.connection === 'disconnected') return say('off', 'Not connected', 'connection lost', '', s.connectionNote);
  if (live && s.execution === 'waiting_permission') return you('permission', 'permission');
  const guessed = 'Worked out from its last message, not reported';
  if (live && s.execution === 'waiting_input') return you('answer', 'an answer', s.evidence === 'inferred' ? guessed : why);
  if (live && s.execution === 'working') {
    // An orchestrator that has nothing to do until one of its agents is through.
    const team = /wait_for_agents/.test(s.activity) ? w.links.flatMap((l) => { const e = l.kind === 'lead' && l.from === s.key ? endOf(l.to, w) : null; return e?.sessions.some(atWork) ? [e] : []; }) : [];
    if (team.length) return say('wait', `Waits for ${list(team.map((e) => called(e, w)))}`, '', long, why, { for: 'agent', keys: team.map((e) => e.key) });
    const quiet = now - s.lastEventAt;
    return say('work', 'Working', '', s.attached && quiet > quietAfter ? `nothing new for ${duration(quiet)}` : long);
  }
  if (s.lastTurn?.stopped) return you('go on', 'interrupted', 'It was at work when the app or this Mac stopped', since);
  if (s.lastTurn?.outcome === 'failed' || (live && s.execution === 'failed')) {
    const stop = planStop(s.lastTurn, w.adapters.find((a) => a.id === s.adapterId)?.usage, now), error = s.lastTurn?.error ?? why;
    if (!stop) return say('fail', 'Failed', s.lastTurn?.error?.split('\n')[0] ?? '', since, error);
    if (stop.until === null || stop.until > now) return say('limit', 'Plan used up', stop.until ? `until ${clock(stop.until, now)}` : '', since, error, { for: 'limit', until: stop.until });
    return you('go on', 'the plan is full again', `${error}\nThat is over, so it can go on`, since);
  }
  if (s.question && s.lastTurn?.outcome === 'completed') return you('answer', 'an answer', guessed);
  const after = open(before(s.key, w.links), w), next = after.length ? `Waits for ${list(after.map((e) => called(e, w)))}` : '', waits: Waits | null = after.length ? { for: 'agent', keys: after.map((e) => e.key) } : null;
  // Its result is worth a look now, whatever comes after.
  if (s.taskState === 'needs_review') return say('good', s.chat ? 'Answered' : 'Finished', next && next.replace('Waits for', 'goes on after'), since, s.chat ? why : 'You have not marked its result as done', waits);
  if (waits) return say('wait', next, held(after, w), '', 'It gets its next prompt then', waits);
  if (!live) return say('off', 'Not connected', '', `last active ${ago(now - s.lastEventAt)}`, 'No program has this conversation open. It opens again with your next prompt');
  return s.execution === 'unknown' ? say('off', 'Not connected', 'state unknown', '', `${name} did not report a state`) : say('idle', 'Idle', '', long);
}

/** The state in one line, such as `Waits for you: permission` or `Plan used up until 15:00`. */
export const inWords = ({ kind, word, more }: Pick<Standing, 'kind' | 'word' | 'more'>): string => (!more ? word : kind === 'limit' ? `${word} ${more}` : kind === 'wait' ? `${word}, ${more}` : `${word}: ${more}`);

/** Who it waits for: the user, another agent, or its plan. Null if it waits for nobody. */
export function waitsFor(of: Session | Planned, w: World, now: number): (Waits & { text: string }) | null {
  const at = standing(of, w, now);
  if (!at.waits) return null;
  return { ...at.waits, text: at.kind === 'good' ? `${at.more[0]!.toUpperCase()}${at.more.slice(1)}` : inWords(at) };
}

const counted: Record<Kind, string> = { fail: 'failed', need: 'wait for you', limit: 'at the plan limit', work: 'working', wait: 'wait for others', good: 'finished', idle: 'idle', planned: 'not started', off: 'not connected', done: 'done' };
/** Such as `1 waits for you`. */
export const countOf = (kind: Kind, n: number): string => `${n} ${n === 1 ? counted[kind].replace(/^wait\b/, 'waits') : counted[kind]}`;
/** How many are in each state, most urgent first and without the empty ones. */
export function tallyOf(all: (Session | Planned)[], w: World, now: number): { kind: Kind; n: number }[] {
  const by = Map.groupBy(all, (x) => standing(x, w, now).kind);
  return kinds.flatMap((kind) => { const n = by.get(kind)?.length ?? 0; return n ? [{ kind, n }] : []; });
}
