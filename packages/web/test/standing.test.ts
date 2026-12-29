import assert from 'node:assert/strict';
import { test } from 'node:test';
import { newSession, type Session, type Usage } from '@acc/core';
import type { Abilities, Brief, Link, Planned, Task } from '@acc/daemon/hub';
import { bucket, inWords, standing, tallyOf, countOf, taskBrief, taskKey, waitsFor, type World } from '../src/model.ts';

const now = new Date(2026, 11, 29, 14, 0).getTime(), hour = 3_600_000, at = (h: number, m = 0) => new Date(2026, 11, 29, h, m).getTime();
const make = (key: string, over: Partial<Session> = {}): Session => ({ ...newSession('codex', key, 'app', 0), key, name: key.toUpperCase(), project: 'shop', task: 'Upload', number: 1, connection: 'live', attached: true, sinceExact: true, since: now - 120_000, lastEventAt: now, execution: 'idle', ...over });
const plan = (key: string, over: Partial<Planned> = {}): Planned => ({ key: `next/${key}`, adapterId: 'codex', cwd: '/shop', project: 'shop', task: 'Upload', number: 9, name: key, prompt: 'Look at it', model: '', approvals: 'native', starts: 'itself', passOn: true, createdAt: 0, by: '', state: 'waiting', error: '', ...over });
const task = (name: string, prefix: string): Task => ({ project: 'shop', name, prefix, about: '', createdAt: 0 });
const can = {} as Abilities;
const world = (sessions: Session[], links: Link[] = [], planned: Planned[] = [], usage?: Usage): World => ({
  sessions: new Map(sessions.map((s) => [s.key, { session: s, can }])), planned: new Map(planned.map((p) => [p.key, p])), links, tasks: [task('Upload', 'UTG'), task('Report', 'RP')], boards: new Map(), boardTasks: new Map(), adapters: [{ id: 'codex', ...(usage ? { usage } : {}) }],
});
const then = (from: string, to: string, over: Partial<Link> = {}): Link => ({ from, to, kind: 'then', since: 0, ...over });
const say = (of: Session | Planned, w: World = world([]), when = now) => { const s = standing(of, w, when); return [s.kind, inWords(s)]; };
const ended = (over: Partial<NonNullable<Session['lastTurn']>> = {}) => ({ endedAt: now - 60_000, outcome: 'completed' as const, ...over });

test('each state has its own word, and says what belongs to it', () => {
  const request = { id: 'r', kind: 'permission' as const, title: 'Run', choices: [] };
  assert.deepEqual([
    say(make('a', { execution: 'working' })), say(make('a', { execution: 'waiting_permission', requests: [request] })), say(make('a', { execution: 'waiting_input' })), say(make('a')),
    say(make('a', { taskState: 'needs_review', lastTurn: ended() })), say(make('a', { taskState: 'done' })), say(make('a', { connection: 'stored', execution: 'unknown' })),
    say(make('a', { connection: 'disconnected', execution: 'unknown' })), say(make('a', { execution: 'failed', lastTurn: ended({ outcome: 'failed', error: 'No such file\nat x' }) })),
  ], [['work', 'Working'], ['need', 'Waits for you: permission'], ['need', 'Waits for you: an answer'], ['idle', 'Idle'], ['good', 'Finished'], ['done', 'Done'], ['off', 'Not connected'], ['off', 'Not connected: connection lost'], ['fail', 'Failed: No such file']]);
});

test('what a closed program left behind is still told: a failure, a question, a result', () => {
  const closed = (over: Partial<Session>) => make('a', { connection: 'stored', attached: false, execution: 'unknown', ...over });
  const failed = closed({ lastTurn: ended({ outcome: 'failed', error: 'Broken' }) }), asked = closed({ taskState: 'needs_review', lastTurn: ended(), question: { id: 'q', text: 'Tabs?', options: [] } });
  assert.deepEqual([failed, asked, closed({ taskState: 'needs_review', lastTurn: ended() })].map((s) => [say(s)[1], bucket(s)]), [['Failed: Broken', 'fail'], ['Waits for you: an answer', 'need'], ['Finished', 'review']]);
});

test('a plan that is used up is no failure: until when, and then it is for the user to go on', () => {
  const s = make('a', { execution: 'failed', lastTurn: { endedAt: now, outcome: 'failed', error: "You've hit your 5-hour limit · resets 3pm (Europe/Zurich)" } }), w = world([s]);
  const [kind, words] = say(s, w);
  assert.equal(kind, 'limit');
  assert.match(words!, /^Plan used up until (15:00|03:00.PM)$/);
  assert.equal(bucket({ ...s, lastTurn: { ...s.lastTurn!, error: 'Usage limit reached.' } }), 'limit');
  assert.deepEqual(waitsFor(s, w, now), { for: 'limit', until: at(15), text: words });
  assert.deepEqual(waitsFor(s, w, now + 2 * hour), { for: 'you', to: 'go on', text: 'Waits for you: the plan is full again' });
  const weekly = world([s], [], [], { at: now, limits: [{ name: 'Week', used: 100, resetsAt: at(23) }] });
  assert.deepEqual(waitsFor(s, weekly, at(16))?.for, 'limit', 'another limit of the same plan is reached meanwhile');
});

test('one that has not started waits for others by their codes, for the user, or for nobody', () => {
  const a = make('a', { execution: 'working', number: 2 }), b = make('b', { number: 3, execution: 'waiting_permission' }), c = make('c', { number: 4, execution: 'failed', lastTurn: ended({ outcome: 'failed', error: 'x' }) }), done = make('d', { number: 5, taskState: 'needs_review', lastTurn: ended() });
  const p = plan('p'), q = plan('q', { number: 7 }), see = (links: Link[], over: Partial<Planned> = {}) => say({ ...p, ...over }, world([a, b, c, done], links, [{ ...p, ...over }, q]));
  assert.deepEqual([see([]), see([then('a', p.key)]), see([then('a', p.key), then(q.key, p.key)]), see([then('b', p.key)]), see([then('c', p.key)]), see([then('d', p.key)]), see([then('d', p.key, { since: now })])], [
    ['planned', 'Not started'], ['wait', 'Waits for UTG-02'], ['wait', 'Waits for UTG-02 and UTG-07'], ['wait', 'Waits for UTG-03, which waits for you'], ['wait', 'Waits for UTG-04, which failed'], ['wait', 'Starts next'], ['wait', 'Waits for UTG-05, to do something more'],
  ]);
  assert.deepEqual([see([then('d', p.key)], { state: 'ready' }), see([], { state: 'ready' }), see([], { state: 'failed', error: 'No folder' }), see([then('d', p.key)], { state: 'deciding', asked: { key: 'd', at: 1 } }), see([then('d', p.key)], { state: 'declined', asked: { key: 'd', at: 1 } })], [
    ['need', 'Waits for you: to start'], ['planned', 'Not started'], ['fail', 'Failed: could not start'], ['wait', 'Waits for UTG-05, which decides about it'], ['planned', 'Not started: UTG-05 decided against it'],
  ]);
  assert.deepEqual(see([then(taskKey('shop', 'Upload'), p.key)], { task: 'Report' }), ['wait', 'Waits for task UTG, where one failed']);
  assert.deepEqual(waitsFor(p, world([a], [then('a', p.key)], [p]), now), { for: 'agent', keys: ['a'], text: 'Waits for UTG-02' });
  assert.equal(waitsFor(p, world([], [], [p]), now), null);
});

test('an agent that runs waits for others, too: for its next prompt, or as an orchestrator', () => {
  const a = make('a', { execution: 'working', number: 2 }), idle = make('b'), links = [then('a', 'b', { prompt: 'Go on' })];
  assert.deepEqual(say(idle, world([a, idle], links)), ['wait', 'Waits for UTG-02']);
  const finished = { ...idle, taskState: 'needs_review' as const, lastTurn: ended() };
  assert.deepEqual(say(finished, world([a, finished], links)), ['good', 'Finished: goes on after UTG-02'], 'its result is worth a look now');
  const lead = make('o', { directs: 'shop', number: 0, execution: 'working', activity: 'mcp__control_centre__wait_for_agents' }), team: Link[] = [{ from: 'o', to: 'a', kind: 'lead' }, { from: 'o', to: 'b', kind: 'lead' }];
  assert.deepEqual([say(lead, world([a, idle, lead], team)), say({ ...lead, activity: 'Bash: ls' }, world([a, idle, lead], team))], [['wait', 'Waits for UTG-02'], ['work', 'Working']]);
});

test('counts say who is in which state, most urgent first', () => {
  const p = plan('p'), all = [make('a', { execution: 'working' }), make('b', { execution: 'working' }), make('c', { execution: 'waiting_input' }), make('d', { execution: 'failed', lastTurn: ended({ outcome: 'failed', error: 'x' }) }), p];
  assert.equal(tallyOf(all, world(all.slice(0, 4) as Session[], [then('a', p.key)], [p]), now).map((t) => countOf(t.kind, t.n)).join(' · '), '1 failed · 1 waits for you · 2 working · 1 waits for others');
  assert.equal(countOf('need', 2), '2 wait for you');
});

test('the summary of a task is its own, and there may be none', () => {
  const brief = { body: { headline: 'Half done', status: '', watch: [], next: [] }, madeAt: 1, by: 'x' } as Brief, state = { briefs: new Map([[taskKey('shop', 'Upload'), brief]]) };
  assert.equal(taskBrief(state, 'shop', 'Upload'), brief);
  assert.equal(taskBrief(state, 'shop', 'Report'), null);
});
