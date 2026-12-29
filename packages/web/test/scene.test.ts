import assert from 'node:assert/strict';
import { test } from 'node:test';
import { newSession, type InboxItem, type InboxKind, type Session } from '@acc/core';
import { allocate, emptyConfig, buildingId, sizes, townId, townHallId, edit } from '@acc/campus/world';
import type { Abilities, Planned } from '@acc/daemon/hub';
import type { Doing } from '@acc/campus/scene';
import { doing, sample } from '../src/scene.ts';

const work = (key: string, more: Partial<Session> = {}) => ({ session: {
  ...newSession('claude-second', key, 'app', 0), key, project: 'shop', task: 'Orders', number: 2,
  connection: 'live' as const, execution: 'working' as const, activity: 'Bash: npm test', model: 'claude-opus-5-6', ...more,
}, can: {} as Abilities });
const shop = townId('shop'), orders = buildingId('shop', 'OR'), office = townHallId('shop');
const campus = allocate(emptyConfig('scene'), {
  projects: [{ name: 'shop', createdAt: 0 }, { name: 'site', createdAt: 1 }],
  tasks: [{ project: 'shop', name: 'Orders', prefix: 'OR', createdAt: 0 }],
  agents: ['a', 'next/b', 'boss'].map((key) => ({ key, project: 'shop', prefix: key === 'boss' ? '' : 'OR', busy: false, createdAt: 0 })),
});
const state = (): Parameters<typeof sample>[0] => ({
  campus, sessions: new Map([['a', work('a')], ['boss', work('boss', { directs: 'shop' })], ['gone', work('gone', { origin: 'external', connection: 'stored' })]]),
  planned: new Map([['next/b', { key: 'next/b', name: 'Later', project: 'shop', task: 'Orders', number: 3, adapterId: 'codex', state: 'ready', prompt: 'Ship', error: '', model: '' } as Planned]]),
  adapters: [], links: [], tasks: [{ project: 'shop', name: 'Orders', prefix: 'OR', about: 'Round once', createdAt: 0 }],
  boards: new Map(), boardTasks: new Map(), briefs: new Map(), inbox: new Map(),
});
const inbox = (...of: [key: string, kind: InboxKind][]) => new Map(of.map(([key, kind]): [string, InboxItem] => [key, { key, kind, sessionKey: key.split('#')[0]!, title: '', detail: '', openedAt: 0 }]));

test('the same code, progress, news and state as the cards, including plans and closed terminals', () => {
  const s = state();
  s.sessions.set('a', work('a', { plan: [{ id: 'a', state: 'done', text: 'Check' }, { id: 'b', state: 'doing', text: 'Fix' }] }));
  const f = sample(s), a = f.scene.agents.get('a')!;
  assert.deepEqual([a.code, a.progress, a.line, a.model, a.harness, a.doing], ['OR-02', { done: 1, total: 2 }, 'Runs npm test', 'Opus 5.6', 'claude', 'testing']);
  assert.equal(f.scene.agents.has('gone'), false);
  assert.equal(f.scene.agents.get('boss')!.role, 'manager');
  assert.equal(f.scene.places.get(orders)!.objective, 'Round once');
  // An orchestrator directs the work and is not part of it.
  assert.deepEqual([f.scene.places.get(shop)!.counts, f.scene.places.get(shop)!.progress], [{ work: 1, planned: 1 }, { done: 0, total: 2 }]);
  assert.deepEqual([f.scene.places.get(office)!.counts, f.scene.places.get(office)!.progress], [{ work: 1 }, null]);
  assert.deepEqual(f.scene.places.get(orders)!.active, ['Untitled']);
  assert.deepEqual(f.signals, []);
  assert.equal(sample(structuredClone(s), f).scene, f.scene);
});

test('a new request and a delegation change only their buildings and are signalled once', () => {
  const s = state(), first = sample(s);
  const next = sample({ ...s, sessions: new Map(s.sessions).set('a', work('a', { execution: 'waiting_permission' })),
    links: [{ from: 'boss', to: 'a', kind: 'lead' }, { from: 'a', to: 'next/b', kind: 'then' }], inbox: inbox(['a#1', 'permission'], ['a#next next/b', 'next']) }, first);
  assert.equal(next.scene.places.get(office), first.scene.places.get(office));
  assert.equal(next.scene.agents.get('boss'), first.scene.agents.get('boss'));
  assert.deepEqual(next.scene.places.get(shop)!.issues.map((i) => i.agent), ['a', 'next/b']);
  assert.equal(next.scene.agents.get('a')!.needs, 'permission');
  assert.equal(next.scene.agents.get('next/b')!.needs, 'start');
  assert.deepEqual(next.signals.map((s) => s.kind), ['asked', 'asked', 'delegate']);
  assert.deepEqual(sample(structuredClone(next.state), next).signals, []);
  const done = sample({ ...next.state, inbox: new Map(), sessions: new Map(s.sessions).set('a', work('a', { execution: 'idle', taskState: 'done' })) }, next);
  assert.deepEqual(done.scene.places.get(orders)!.progress, { done: 1, total: 2 });
});

test('only an open notification needs the user, and what was dismissed only still looks failed', () => {
  const s = state(), failed = { ...s, sessions: new Map(s.sessions).set('a', work('a', { execution: 'failed' })) };
  const see = (f: ReturnType<typeof sample>) => { const a = f.scene.agents.get('a')!, p = f.scene.places.get(orders)!; return [a.mood, a.needs, p.counts.fail, p.issues.length]; };
  const before = sample({ ...failed, inbox: inbox(['a#turn', 'failed']) }), after = sample(failed, before);
  assert.deepEqual(see(before), ['fail', 'error', 1, 1]);
  assert.deepEqual(see(after), ['fail', null, 1, 0]);
  // A result needs nobody, and what an agent asks on a board does, although it has finished.
  assert.equal(sample({ ...s, inbox: inbox(['a#turn', 'finished']) }).scene.agents.get('a')!.needs, null);
  assert.equal(sample({ ...s, inbox: inbox(['a#board', 'attention'], ['a#turn', 'finished']) }).scene.agents.get('a')!.needs, 'question');
  // The notification may be reported a moment after the agent itself.
  const asks = { ...s, sessions: new Map(s.sessions).set('a', work('a', { execution: 'waiting_permission' })) }, soon = sample(asks, sample(s));
  assert.deepEqual([soon.signals, sample({ ...asks, inbox: inbox(['a#1', 'permission']) }, soon).signals], [[], [{ kind: 'asked', agent: 'a', town: shop }]]);
});

test('one whose plan is used up needs time, and the user only once it is full again', () => {
  const s = state(), now = new Date(2026, 0, 5, 12, 0).getTime(), of = (f: ReturnType<typeof sample>) => { const a = f.scene.agents.get('a')!; return [a.mood, a.needs, f.scene.places.get(orders)!.issues.length]; };
  const spent = { ...s, inbox: inbox(['a#turn', 'failed']), sessions: new Map(s.sessions).set('a', work('a', { execution: 'failed', lastTurn: { startedAt: now - 9000, endedAt: now - 5000, outcome: 'failed', error: 'You\'ve hit your 5-hour limit · resets 2:30pm' } as Session['lastTurn'] })) };
  const f = sample(spent, undefined, now), later = sample(spent, f, f.until! + 1000);
  assert.deepEqual(of(f), ['limit', null, 0]);
  assert.equal(f.until, new Date(2026, 0, 5, 14, 30).getTime());
  assert.deepEqual([of(later), later.until], [['need', 'error', 1], null]);
});

test('one that failed and was marked as done is nobody with an error, although its program is still connected', () => {
  const s = state(), as = (taskState: Session['taskState']) => ({ ...s, sessions: new Map(s.sessions).set('a', work('a', { execution: 'failed', taskState })) });
  const before = sample({ ...as('active'), inbox: inbox(['a#turn', 'failed']) }), f = sample(as('done'), before), a = f.scene.agents.get('a')!, p = f.scene.places.get(orders)!;
  assert.deepEqual([a, p.counts, p.issues, p.progress, f.signals], [undefined, { planned: 1 }, [], { done: 1, total: 2 }, []]);
  assert.deepEqual(f.scene.places.get(shop)?.progress, p.progress);
  assert.equal(sample({ ...s, sessions: new Map(s.sessions).set('a', work('a', { taskState: 'done' })) }).scene.agents.get('a')?.mood, 'work');
});

test('a card from a campus file says that it was imported', () => {
  const s = state(), of = (id: string, more: Partial<Planned>) => new Map([[id, { ...s.planned.get('next/b')!, ...more }]]);
  assert.equal(sample(s).scene.agents.get('next/b')!.status, 'Not started');
  assert.equal(sample({ ...s, planned: of('next/b', { imported: true }) }).scene.agents.get('next/b')!.status, 'Not started, imported');
});

test('what an agent does follows from its latest step, whichever program it is', () => {
  const at = (activity: string, prompt = 'Fix the refunds', said = '') => doing({ activity, prompt, said });
  const say = (kind: Doing, ...all: string[]) => { for (const step of all) assert.equal(at(step), kind, step); };
  say('testing', 'npm test', 'Bash: cd web && npm run test:ui', 'Shell: cargo test --all', 'python -m pytest -q', 'CI=1 npx vitest run', 'Bash: node --test');
  say('reading', 'Read: test/pytest.md', 'WebFetch: https://example.com', 'cat package.json', 'Bash: git diff main');
  say('searching', 'Grep: npm test', 'Glob: **/*.ts', 'Search refunds', 'rg refund src', 'Bash: ls -la');
  say('typing', 'Edit: src/test.ts', 'Write: notes.md', 'Edit src/a.ts, src/b.ts');
  say('planning', 'TodoWrite', 'TaskUpdate');
  say('running', 'Bash: npm run build', 'cargo build', 'github: create_issue');
  // Nothing done yet since the last message, whatever that is about.
  assert.deepEqual([at(''), at('Please run npm test', 'Please run npm test\nand fix it'), at('Read the file first.', '', 'Read the file first. Then I edit.')], ['thinking', 'thinking', 'thinking']);
});

test('a hidden town still has its issues and every building, including those without workers', () => {
  const s = state(), before = sample(s);
  const shut = edit(campus, [{ type: 'hide', id: shop }]);
  // Only in the largest building there are more agents than desks. Anywhere else, one without a desk gets it in a moment.
  const hidden = { ...shut, buildings: shut.buildings.map((b) => (b.id === orders ? { ...b, size: sizes.length - 1 } : b)) };
  const f = sample({ ...s, campus: { ...hidden, desks: hidden.desks.filter((d) => d.agent !== 'a') }, inbox: inbox(['a#1', 'permission']) }, before);
  assert.equal(f.scene.places.size, campus.towns.length + campus.buildings.length);
  assert.equal(f.scene.places.get(townId('site')), before.scene.places.get(townId('site')));
  for (const id of [shop, orders]) {
    assert.equal(f.scene.places.get(id)?.standing, 1);
    assert.equal(f.scene.places.get(id)?.issues[0]?.agent, 'a');
  }
  assert.equal(f.home.get('a'), orders);
  assert.equal(f.home.get('boss'), office);
  const small = { ...campus, desks: campus.desks.filter((d) => d.agent !== 'a') };
  for (const next of [campus, small]) assert.equal(sample({ ...f.state, campus: next }, f).scene.places.get(orders)?.standing, 0);
});
