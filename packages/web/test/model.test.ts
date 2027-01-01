import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyEvent, newSession, type AgentEventBody, type InboxItem, type Session } from '@acc/core';
import type { Abilities, AgentBrief, Board, Brief, Link, Planned, Task, TaskRef } from '@acc/daemon/hub';
import { agentName, ago, bucket, byDay, byTask, chatOf, chatScope, chatTarget, columnOf, compose, delivery, dependencies, duration, findProjects, goal, groups, handing, inOrder, isChat, isLead, isWorker, leadsIn, matching, modelGroups, modelName, moveTo, news, onBoard, plainStep, plannedNeeds, plannedRule, plannedStatus, progress, projectFolders, projectTabs, receivers, repeats, shortName, sortInbox, status, successors, targetName, taskKey, taskTarget, typedCommand, visible, visiblePlan, workOn, type Filter } from '../src/model.ts';

const make = (over: Partial<Session> = {}): Session => ({ ...newSession('codex', 'n', 'app', 0), connection: 'live', attached: true, sinceExact: true, execution: 'idle', ...over });
const yes = { ok: true } as const, no = { ok: false, why: 'open elsewhere' } as const;
const can = (over: Partial<Abilities>): Abilities => ({ startNext: false, send: no, steer: no, respond: no, interrupt: no, attach: no, ...over });

test('models: the one in use by its name, and earlier ones apart', () => {
  const opus = { id: 'opus', name: 'Opus 5.6', reported: 'claude-opus-5-6' }, haiku = { id: 'haiku', name: 'Haiku 5.5', reported: 'claude-haiku-5-5' }, old = { id: 'claude-opus-5-5', name: 'Opus 5.5', earlier: true as const }, all = [opus, haiku, old];
  assert.deepEqual(['claude-opus-5-6', 'opus', 'claude-opus-5-5', 'something-else', ''].map((said) => modelName(all, said)), ['Opus 5.6', 'Opus 5.6', 'Opus 5.5', 'something-else', '']);
  assert.deepEqual(['claude-haiku-5-5', 'claude-haiku-5-5-20261001', 'claude-fable-5-2[1m]', 'claude-next'].map((said) => modelName([], said)), ['Haiku 5.5', 'Haiku 5.5', 'Fable 5.2, 1M', 'claude-next'], 'also while there is no list');
  assert.deepEqual(modelGroups(all), { now: [opus, haiku], earlier: [old] });
});

test('names and durations', () => {
  assert.deepEqual(['claude', 'claude-account2', 'codex', 'cursor', 'opencode', 'my-agent'].map(agentName), ['Claude', 'Claude (account2)', 'Codex', 'Cursor', 'OpenCode', 'My agent']);
  assert.deepEqual([5e3, 125e3].map(ago), ['just now', '2 min ago']);
  assert.deepEqual([5e3, 125e3, 7.3e6, 9e7, 2e8].map(duration), ['5 s', '2 min', '2 h', '1 day', '2 days']);
});

test('what happened is put under the names of its days, with the year only where it is another one', () => {
  const at = (y: number, m: number, d: number, h = 12) => ({ at: new Date(y, m - 1, d, h).getTime() }), now = new Date(2026, 0, 2, 9).getTime();
  const days = byDay([at(2026, 1, 2, 8), at(2026, 1, 2, 0), at(2026, 1, 1, 23), at(2025, 12, 31)], now);
  assert.deepEqual(days.map((d) => [d.day, d.steps.length]), [['Today', 2], ['Yesterday', 1], ['Wednesday 31 December 2025', 1]]);
  assert.deepEqual(byDay([at(2026, 3, 29)], new Date(2026, 2, 30, 1).getTime()).map((d) => d.day), ['Yesterday'], 'also when that day had 23 hours');
});

test('a state says how it is known', () => {
  const asked = status(make({ execution: 'waiting_input', evidence: 'inferred' }), 1000);
  assert.deepEqual([asked.label, asked.why], ['Waits for you: an answer', 'Guessed from its last message']);
  assert.equal(status(make({ sinceExact: false }), 65_000).time, 'for over 1 min');
  assert.equal(status(make({ connection: 'stored', execution: 'unknown' }), 1000).label, 'Not connected');
});

test('a silent agent is shown as silent, unless we only see its state', () => {
  const s = make({ execution: 'working', lastEventAt: 0 });
  assert.equal(status(s, 180_000).time, 'nothing new for 3 min');
  assert.equal(status({ ...s, attached: false }, 180_000).time, 'for 3 min');
});

test('marked as done, one that only stopped is done, also while its program is connected', () => {
  const done = (over: Partial<Session>) => make({ taskState: 'done', prompt: 'Fix it', ...over });
  const failed = done({ execution: 'failed', lastTurn: { endedAt: 5, outcome: 'failed', error: 'Usage limit reached.' } }), asked = done({ execution: 'waiting_input', evidence: 'inferred' });
  for (const s of [failed, asked]) assert.deepEqual([bucket(s), columnOf(s), visible(s, 'open', ''), visible(s, 'need', ''), visible(s, 'done', '')], ['done', 'done', false, false, true]);
  const held = done({ execution: 'waiting_permission' }), works = done({ execution: 'working' });
  for (const s of [held, works]) assert.deepEqual([bucket(s) === 'done', columnOf(s), visible(s, 'open', '')], [false, 'doing', true]);
  // Nothing runs that could be in the way of another agent.
  const to = { id: 'claude', name: 'Claude', whole: false, canAsk: true, spent: false };
  assert.deepEqual([handing({ ...failed, attached: false }, to).ok, handing(failed, to).note.includes('interrupted'), handing(works, to).note.includes('interrupted')], [true, false, true]);
});

test('filters: what needs the user, what works, what is finished', () => {
  const closedTerminal = make({ connection: 'stored', origin: 'external' }), done = make({ taskState: 'done' }), asks = make({ execution: 'waiting_input' }), failed = make({ execution: 'failed' });
  const review = make({ taskState: 'needs_review' }), works = make({ execution: 'working' }), closed = make({ connection: 'stored', taskState: 'needs_review' });
  const all = [make(), closedTerminal, done, asks, failed, review, works, closed], shown = (f: Filter) => all.flatMap((s, i) => (visible(s, f, '') ? [i] : []));
  assert.deepEqual([shown('open'), shown('need'), shown('fail'), shown('work'), shown('good'), shown('idle'), shown('done')], [[0, 3, 4, 5, 6, 7], [3], [4], [6], [5, 7], [0], [2]]);
  assert.equal(visible({ ...done, execution: 'working' }, 'open', ''), true, 'never hides one that is busy');
  assert.equal(visible(make({ name: 'Fix login', branch: 'dev' }), 'open', 'dev LOGIN'), true);
  assert.equal(visible(make({ name: 'Fix login' }), 'open', 'logout'), false);
  assert.deepEqual([status(review, 0).label, status(closed, 0).label], ['Finished', 'Finished']);
});

test('groups keep their order while agents work', () => {
  const item = (project: string, createdAt: number, lastEventAt = 0) => ({ session: make({ project, createdAt, lastEventAt, key: `${project}${createdAt}` }), can: can({}) });
  const order = (all: ReturnType<typeof item>[]) => groups(all).map((g) => `${g.project}:${g.items.map((i) => i.session.createdAt)}`);
  assert.deepEqual(order([item('b', 1), item('A', 1), item('b', 2)]), ['A:1', 'b:2,1']);
  assert.deepEqual(order([item('b', 1, 99), item('A', 1), item('b', 2)]), ['A:1', 'b:2,1']);
});

test('a project by task: in the order they were made, empty ones as long as they are open, the rest last', () => {
  const item = (task: string, over: Partial<Session> = {}) => ({ session: make({ project: 'shop', task, key: `${task}${over.createdAt ?? 0}`, ...over }), can: can({}) });
  const task = (name: string, createdAt: number, project = 'shop'): Task => ({ project, name, about: '', prefix: '', createdAt });
  const all = [item('Ship', { createdAt: 1 }), item('Ship', { createdAt: 2 }), item(''), item('Old', { taskState: 'done' }), item('Closed', { connection: 'stored', origin: 'external' }), item('Lead', { directs: 'shop' }), item('Other', { project: 'site' })];
  const tasks = [task('Later', 9), task('Ship', 1), task('Old', 2), task('Closed', 3), task('Other', 1, 'site')], open = all.filter((i) => visible(i.session, 'open', ''));
  const show = (whole: boolean, project = 'shop') => byTask(project, open, tasks, all, whole).map((g) => `${g.name}:${g.items.length}`);
  assert.deepEqual(show(true), ['Ship:2', 'Closed:0', 'Later:0', ':1'], 'a task whose agents are all done is done');
  assert.deepEqual(show(false), ['Ship:2', ':1']);
  assert.deepEqual([show(true, 'site'), show(true, 'nowhere')], [['Other:1'], []]);
});

test('tabs: projects with something open, and what matters most in each', () => {
  const item = (project: string, over: Partial<Session> = {}) => ({ session: make({ project, ...over }), can: can({}) });
  const all = [item('b', { execution: 'working' }), item('b', { execution: 'waiting_permission' }), item('A'), item('', { execution: 'working' }), item('gone', { taskState: 'done' }), item('Orchestrator', { directs: '' })];
  assert.deepEqual(projectTabs(all, [{ project: 'planned', name: 'x', about: '', prefix: 'X', createdAt: 0 }], [plan('next/p', { project: 'A', state: 'failed' }), plan('next/q', { project: 'later' })]), [
    { name: 'A', need: 1, open: 2, tone: null }, { name: 'b', need: 1, open: 2, tone: 'need' }, { name: 'later', need: 0, open: 1, tone: null }, { name: 'No project', need: 0, open: 1, tone: 'work' }, { name: 'planned', need: 0, open: 0, tone: null },
  ]);
});

test('a search for projects also finds those where nothing is open any more', () => {
  const item = (project: string, over: Partial<Session> = {}) => ({ session: make({ project, ...over }), can: can({}) });
  const all = [item('shop'), item('Old shop', { taskState: 'done' }), item('site'), item('Shop lead', { directs: 'shop' })], tabs = projectTabs(all, []);
  const found = (query: string) => findProjects(tabs, all, query).map((p) => p.name);
  assert.deepEqual(found('  '), ['shop', 'site'], 'without a search, only what is open');
  assert.deepEqual(found(' SHOP '), ['shop', 'Old shop'], 'open ones first, and no orchestrators');
  assert.deepEqual(found('nowhere'), []);
});

const plan = (key: string, over: Partial<Planned> = {}): Planned => ({ key, adapterId: 'codex', cwd: '/shop', project: 'shop', task: '', number: 1, name: key, prompt: 'Look at it', model: '', approvals: 'native', starts: 'itself', passOn: true, createdAt: 0, by: '', state: 'waiting', error: '', ...over });

test('a planned agent says what it waits for', () => {
  const at = (key: string, over: Partial<Session> = {}) => [key, { session: make({ key, name: key.toUpperCase(), project: 'shop', task: 'T', ...over }), can: can({}) }] as const;
  const sessions = new Map([at('a', { execution: 'working' }), at('b', { taskState: 'needs_review', lastTurn: { endedAt: 5, outcome: 'completed' } }), at('c', { execution: 'waiting_permission' })]);
  const line = (from: string, over: Partial<Link> = {}): Link => ({ from, to: 'next/p', kind: 'then', since: 0, ...over });
  const say = (links: Link[], over: Partial<Planned> = {}) => { const p = plan('next/p', over); return plannedStatus(p, links, { sessions, planned: new Map([[p.key, p], ['next/q', plan('next/q', { name: 'Q' })]]) }).label; };
  assert.deepEqual([say([line('a')]), say([line('a'), line('b')]), say([line('a'), line('next/q')]), say([line('a'), line('c')]), say([line('b')]), say([line('b', { since: 9 })])], ['Waits for A', 'Waits for A', 'Waits for A and G-01', 'Waits for A and C, where one waits for you', 'Starts next', 'Waits for B, to do something more']);
  assert.equal(say([line(taskKey('shop', 'T'))]), 'Waits for T, where one waits for you', 'a task stands as its agents do');
  assert.deepEqual([say([], { state: 'ready' }), say([line('b')], { state: 'ready' }), say([line('b')], { state: 'deciding', asked: { key: 'b', at: 9 } })], ['Not started', 'Waits for you: to start', 'Waits for B, which decides about it']);
  const p = plan('next/p', { state: 'ready', starts: 'agent' });
  assert.deepEqual([plannedNeeds(p, []), plannedNeeds(p, [line('b')]), plannedRule(p, [line('b')], { sessions, planned: new Map() })], [false, true, 'if B says so']);
  assert.deepEqual((['open', 'planned', 'need', 'work', 'done'] as const).map((f) => visiblePlan(p, f, 'look codex', { sessions, planned: new Map(), links: [line('b')], tasks: [], boards: new Map(), boardTasks: new Map(), adapters: [] })), [true, true, true, false, false]);
  assert.deepEqual(byTask('shop', [], [{ project: 'shop', name: 'T', about: '', prefix: 'T', createdAt: 0 }], [], false, [plan('x', { task: 'T' }), plan('y')]).map((g) => [g.name, g.planned.map((x) => x.key)]), [['T', ['x']], ['', ['y']]]);
});

test('the folder of a project is the one used last', () => {
  const item = (project: string, cwd: string, lastEventAt: number, over: Partial<Session> = {}) => ({ session: make({ project, cwd, lastEventAt, ...over }), can: can({}) });
  assert.deepEqual(projectFolders([item('a', '/a', 1), item('a', '/a/tree', 5), item('b', '/b', 9), item('c', '', 7), item('o', '/o', 10, { directs: '' })]), [{ project: 'b', cwd: '/b' }, { project: 'a', cwd: '/a/tree' }]);
});

test('the inbox puts held-up agents first, longest wait on top', () => {
  const i = (kind: InboxItem['kind'], openedAt: number) => ({ key: `${kind}${openedAt}`, sessionKey: 's', kind, title: '', detail: '', openedAt });
  const { blocking, results } = sortInbox([i('finished', 1), i('permission', 5), i('finished', 9), i('question', 2)]);
  assert.deepEqual([blocking.map((x) => x.openedAt), results.map((x) => x.openedAt)], [[2, 5], [9, 1]]);
});

test('who can go on with a conversation, and what that means', () => {
  const a = (id: string, provider: string, over = {}) => ({ id, provider, canAsk: true, adopts: provider === 'claude', health: { ok: true }, ...over });
  const all = [a('claude', 'claude'), a('codex', 'codex'), a('claude-two', 'claude'), a('gemini', 'acp', { health: { ok: false } }), a('cursor', 'acp', { canAsk: false })];
  const next = (over: Partial<Session>) => successors(make(over), all, 0);
  assert.deepEqual(next({ adapterId: 'claude' }).map((x) => [x.id, x.whole]), [['claude-two', true], ['codex', false], ['cursor', false]]);
  assert.deepEqual(next({ adapterId: 'codex' }).map((x) => x.whole), [false, false, false]);
  assert.deepEqual(successors(make(), all.map(({ adopts: _, ...x }) => x), 0), [], 'the app behind the page is older');
  const spent = { usage: { limits: [{ name: '5 hours', used: 100, resetsAt: 50 }], at: 0 } }, one = all.map((x) => (x.id === 'claude-two' ? { ...x, ...spent } : x));
  assert.deepEqual([10, 60].map((now) => successors(make({ adapterId: 'claude' }), one, now).map((x) => x.id)), [['codex', 'cursor', 'claude-two'], ['claude-two', 'codex', 'cursor']], 'one that is used up comes last, until its limit is over');
  const [two, , cursor] = next({ adapterId: 'claude' });
  assert.deepEqual(handing(make(), two!), { ok: true, note: 'It gets the whole conversation.' });
  assert.match(handing(make({ execution: 'working', approvals: 'user' }), cursor!).note, /as text.*interrupted.*Its own settings/);
  assert.equal(handing(make({ execution: 'working', attached: false }), two!).ok, false);
  assert.equal(handing(make({ execution: 'waiting_input', evidence: 'inferred', attached: false }), two!).ok, true);
});

test('what the send button does', () => {
  const mode = (s: Partial<Session>, c: Partial<Abilities>) => { const x = compose({ session: make(s), can: can(c) }); return `${x.mode}: ${x.label}`; };
  assert.equal(mode({}, { send: yes }), 'send: Send');
  assert.equal(mode({ execution: 'working' }, { send: yes }), 'send: Redirect');
  assert.equal(mode({ connection: 'stored' }, { attach: yes }), 'send: Resume and send');
  assert.equal(mode({}, { attach: yes }), 'send: Join and send');
  assert.equal(mode({ connection: 'stored' }, { attach: { ok: true, confirm: 'risk' } }), 'confirm: Resume and send');
  assert.equal(mode({ attached: false }, {}), 'copy: Send to a copy');
  assert.equal(mode({ execution: 'working' }, {}), 'wait: Send');
  assert.equal(mode({ connection: 'disconnected' }, {}), 'off: Send');
});

test('tasks on a board: what they wait for, and which agents depend on each other', () => {
  const t = (id: string, state: string, ...deps: string[]) => ({ id, title: id, state, deps });
  const boards = new Map<string, Board>(['/a', '/b'].map((path) => [path, { path, title: '', url: null, tasks: [t('A-1', 'done'), t('A-2', 'doing', 'a-1'), t('A-3', 'blocked', 'A-2', 'A-1'), t('A-4', 'todo')] }]));
  const tasks = new Map<string, TaskRef>(Object.entries({ old: 'A-2', one: 'A-1', two: 'A-2', three: 'A-3', gone: 'A-9' }).map(([k, id]) => [k, { board: '/a', id }]));
  tasks.set('other', { board: '/b', id: 'A-3' });
  assert.deepEqual(onBoard('three', boards, tasks)!.waitsFor.map((x) => x.id), ['A-2']);
  assert.deepEqual([onBoard('gone', boards, tasks), onBoard('none', boards, tasks)], [null, null]);
  const pairs = (...keys: string[]) => dependencies(new Set(keys), boards, tasks).map((d) => `${d.from} ${d.to} ${d.met}`).sort();
  assert.deepEqual(pairs('old', 'one', 'two', 'three', 'other'), ['one three true', 'one two true', 'two three false'], 'the last agent on a task counts, and boards are separate');
  assert.deepEqual(pairs('old', 'three'), ['old three false'], 'of those shown');
});

test('labels follow the shared state rules', () => {
  const s = applyEvent(make({ reported: 'working', execution: 'working' }), { kind: 'connection', connection: 'disconnected', note: 'ended', nativeId: 'n', at: 5 });
  assert.deepEqual([status(s, 10).label, status(s, 10).why], ['Not connected: connection lost', 'ended']);
});

test('what an agent is after, and the line worth reading', () => {
  const brief: Brief<AgentBrief> = { madeAt: 100, by: 'x', body: { goal: 'Fix refunds', progress: 'All tests pass.', next: '', stage: 'finished' } };
  const s = make({ prompt: 'go on', said: 'I ran the tests and', lastEventAt: 50 });
  assert.deepEqual([goal(s, null, undefined), goal(s, null, brief), goal({ ...s, task: 'Release' }, null, brief)], ['go on', 'Fix refunds', 'Fix refunds']);
  assert.deepEqual([news(s, undefined), news(s, brief), news({ ...s, lastEventAt: 200 }, brief)], ['I ran the tests and', 'All tests pass.', 'I ran the tests and'], 'an outdated summary is not news');
  assert.equal(news({ ...s, execution: 'working', activity: 'Bash: npm test', lastEventAt: 200 }, brief), 'Runs npm test');
  // One that knows what it was written from stands as long as that is what the agent was asked, whatever happens meanwhile.
  const own = { ...brief, body: { ...brief.body, of: { prompt: s.prompt, said: s.said, busy: true } } }, later = { ...s, lastEventAt: 200 };
  assert.deepEqual([goal(later, null, own), news({ ...later, execution: 'working', activity: 'Bash: npm test' }, own), news(later, own)], ['Fix refunds', 'All tests pass.', 'All tests pass.']);
  assert.deepEqual([goal({ ...later, prompt: 'And the docs' }, null, own), news({ ...later, said: 'Done.' }, own)], ['And the docs', 'Done.']);
  assert.equal(news({ ...s, requests: [{ id: 'r', kind: 'permission', title: 'Run a command', command: 'make', choices: ['allow'] }] as Session['requests'] }, brief), 'Run a command: make');
  assert.deepEqual(progress(make({ plan: [{ id: '1', text: 'a', state: 'done' }, { id: '2', text: 'b', state: 'todo' }] })), { done: 1, total: 2, now: 'b' });
  assert.equal(progress(make()), null);
});

test('steps in words', () => {
  const said = ['Bash: ls -la /Users/x/project/src/a.ts', 'Edit: /Users/x/project/a_b.ts', 'Edit a.ts, b.ts', 'Read: /a/b/c.ts', 'Grep: foo', 'TaskUpdate', 'mcp__agents__list_agents', 'npm test', 'Editor setup'].map(plainStep);
  assert.deepEqual(said, ['Runs ls -la a.ts', 'Edits a_b.ts', 'Edits a.ts, b.ts', 'Reads c.ts', 'Searches for foo', 'Updates its plan', 'Uses agents: list agents', 'npm test', 'Editor setup']);
});

test('a message to several: groups mean the workers, and everyone who cannot take it is named with a reason', () => {
  const item = (key: string, over: Partial<Session>, c: Partial<Abilities> = { send: yes }) => ({ session: make({ key, project: 'shop', ...over }), can: can(c) });
  const question = { id: 'r', kind: 'question', title: '', choices: [], questions: [{ id: 'q', text: '?', options: [] }] } as unknown as Session['requests'][0];
  const all = [item('a', {}), item('b', { project: 'site' }), item('lead', { directs: '' }), item('old', { taskState: 'done' }), item('asks', { execution: 'waiting_input', requests: [question] }), item('waits', { execution: 'waiting_permission', requests: [{ ...question, kind: 'permission' }] }), item('term', { attached: false }, {}), item('closed', { connection: 'stored' }, { attach: { ok: true, confirm: 'risk' } })];
  const names = (...t: string[]) => receivers(t, all).map((i) => i.session.key).join();
  assert.deepEqual([names('all'), names('project:site'), names('lead', 'a'), names('old')], ['a,b,asks,waits,term,closed', 'b', 'a,lead', 'old']);
  all[0]!.session.task = all[4]!.session.task = 'Ship';
  assert.deepEqual([names(taskTarget('shop', 'Ship')), targetName(taskTarget('shop', 'Ship')), targetName('project:shop'), targetName('a')], ['a,asks', 'Everyone on Ship', 'Everyone in shop', '']);
  assert.deepEqual(all.map((i) => delivery(i).how).join(), 'send,send,send,send,answer,no,no,no');
});

test('a command is one only where an agent takes it as one', () => {
  const at = (text: string) => typedCommand(text.replace('|', ''), text.indexOf('|'));
  assert.deepEqual(at('/|'), { word: '/', from: 0 });
  assert.deepEqual(at('/comp|'), { word: '/comp', from: 0 });
  assert.deepEqual(at('/comp| all'), { word: '/comp', from: 0 });
  assert.deepEqual(at('use $pd|'), { word: '$pd', from: 4 });
  for (const text of ['', '|', 'a /comp|', ' /comp|', '/Users/me|', '/compact |', '/co|mpact', 'costs 5$|', '|/compact']) assert.equal(at(text), null, text);
});

test('commands are found by their beginning, their other names, and what they are about', () => {
  const c = (name: string, about = '', also: string[] = []) => ({ name, about, ...(also.length ? { also } : {}) }), all = [c('/code-review', 'Look for bugs'), c('/compact', 'Make room'), c('/review'), c('/usage', 'Limits', ['/cost']), c('/skill:compact'), c('$compact')];
  const names = (word: string) => matching(all, word).map((x) => x.name);
  assert.deepEqual(names('/'), all.slice(0, 5).map((x) => x.name), 'as the agent orders them');
  assert.deepEqual(names('/comp'), ['/compact', '/skill:compact']);
  assert.deepEqual(names('/co'), ['/code-review', '/compact', '/usage', '/skill:compact']);
  assert.deepEqual(names('/review'), ['/review', '/code-review']);
  assert.deepEqual([names('/bugs'), names('/ma'), names('$'), names('/nothing')], [['/code-review'], [], ['$compact'], []]);
});

test('a card that has not started keeps its task in view, and both can be searched for', () => {
  const task: Task = { project: 'shop', name: 'Checkout', about: 'Guest orders', prefix: 'CH', createdAt: 1 }, card = plan('next/form', { task: 'Checkout', name: 'Delivery form', prompt: 'Address validation' });
  const finished = [{ session: make({ project: 'shop', task: task.name, taskState: 'done' }), can: can({}) }];
  const show = (items: typeof finished, plans: Planned[], query = '') => byTask('shop', [], [task], items, true, plans, query).map((group) => group.name);
  assert.deepEqual([show([], [], 'guest'), show([], [], 'shipping costs')], [['Checkout'], []]);
  assert.deepEqual([show(finished, []), show(finished, [card])], [[], ['Checkout']], 'all agents are done, but there is more to do');
  assert.deepEqual(['delivery validation', 'ch-01', 'ch-02'].map((q) => visiblePlan(card, 'open', q, { sessions: new Map(), planned: new Map(), links: [], tasks: [], boards: new Map(), boardTasks: new Map(), adapters: [] }, 'CH-01')), [true, true, false]);
  assert.deepEqual(projectTabs(finished, [task], [card]).map((p) => p.name), ['shop']);
});

test('the board: a card follows its agent, and only starting it and "done" are for the user', () => {
  const item = (key: string, over: Partial<Session>) => ({ session: make({ key, project: 'shop', task: 'Film', prompt: 'Do it', ...over }), can: can({}) });
  const items = [item('a', { number: 1, taskState: 'done' }), item('b', { number: 3, execution: 'working' }), item('c', { number: 4, taskState: 'needs_review' }), item('d', { number: 5, prompt: '' }), item('e', { number: 6, taskState: 'done', execution: 'working' }), item('old', { number: 7, origin: 'external', connection: 'stored' }), item('x', { task: 'Other' })];
  assert.deepEqual(items.slice(0, 5).map((i) => columnOf(i.session)), ['done', 'doing', 'review', 'todo', 'doing']);
  const later = [plan('next/p', { task: 'Film', number: 2 }), plan('next/q', { task: 'Other' })], work = workOn('shop', 'Film', items, later);
  assert.deepEqual([work.done, work.total, work.planned.length], [1, 6, 1], 'one that was closed elsewhere is history');
  const order = (g: object) => inOrder({ name: 'Film', items: work.items.toReversed(), planned: work.planned, ...g }).map((x) => ('session' in x ? x.session.key : x.key));
  assert.deepEqual([order({}), order({ rest: true })], [['a', 'next/p', 'b', 'c', 'd', 'e'], ['e', 'd', 'c', 'b', 'a', 'next/p']], 'a card stays where it is when its agent starts');
  assert.deepEqual([moveTo('todo', 'doing', true), moveTo('todo', 'done', true), moveTo('doing', 'done', false), moveTo('done', 'review', false), moveTo('review', 'doing', false), moveTo('todo', 'doing', false), moveTo('done', 'done', false)], ['start', null, 'done', 'reopen', null, null, null]);
});

test('what the name says already is not said again', () => {
  const said = (name: string, ...lines: string[]) => lines.map((l) => repeats(l, name));
  assert.deepEqual(said('Fix the refund rounding bug', 'Fix the refund rounding bug', 'Fix the rounding bug in refund()', 'Orders of three lines are a cent off; find out why', ''), [true, true, false, false]);
  assert.deepEqual(said('look at the picture and make the card wid', 'look at the picture and make the card wider, then the names'), [true], 'a name that is only how the prompt begins');
  assert.deepEqual(said('Refunds', 'Refunds of three lines are a cent off'), [false], 'a short one was chosen');
  assert.deepEqual(said('', 'Anything at all'), [false]);
  assert.deepEqual(said('Prüfe die Übergabe', 'Übergabe prüfe'), [true]);
});

test('an agent is called what its board calls it, else what its place gives it', () => {
  const tasks: Task[] = [{ project: 'shop', name: 'Upload to GitHub', about: '', prefix: 'UTG', createdAt: 1 }];
  const board = { path: '/b', title: '', url: '', tasks: [{ id: 'REL-1', title: 'Release', state: 'todo', deps: [] }] } as unknown as Board, at = { tasks, boards: new Map([['/b', board]]), boardTasks: new Map([['on', { board: '/b', id: 'REL-1' }], ['lost', { board: '/gone', id: 'REL-2' }]]) };
  const name = (over: Partial<Session>) => shortName(make({ project: 'shop', task: 'Upload to GitHub', number: 2, ...over }), at);
  assert.deepEqual([name({}), name({ task: '' }), name({ key: 'on' }), name({ key: 'lost' }), name({ number: 0 })], ['UTG-02', 'G-02', 'REL-1', 'UTG-02', '']);
  assert.ok(visible(make({ name: 'x' }), 'open', 'utg-02 x', 'UTG-02') && !visible(make({ name: 'x' }), 'open', 'utg-03', 'UTG-02'), 'and is found by that');
});

test('the conversation about a project counts as no agent, and only the open one is gone on with', () => {
  const chat = (key: string, directs: string, over: Partial<Session> = {}) => ({ session: make({ key, project: directs, directs, chat: true, ...over }), can: can({}) });
  const worker = { session: make({ project: 'shop' }), can: can({}) }, lead = { session: make({ key: 'lead', directs: 'shop' }), can: can({}) };
  const all = [chat('old', 'shop', { taskState: 'done', createdAt: 9 }), chat('now', 'shop', { createdAt: 5 }), chat('whole', ''), worker, lead];
  assert.deepEqual([chatOf('shop', all)?.session.key, chatOf('', all)?.session.key, chatOf('site', all)], ['now', 'whole', undefined]);
  assert.deepEqual(all.map((i) => [isWorker(i), isLead(i), isChat(i)].indexOf(true)), [2, 2, 2, 0, 1]);
  assert.deepEqual(projectTabs(all, []).map((p) => [p.name, p.open]), [['shop', 1]]);
  assert.deepEqual(receivers(['all', 'project:shop'], all), [worker]);
  assert.deepEqual([chatScope([chatTarget('shop')]), chatScope([chatTarget('')]), chatScope(['all']), chatScope([])], ['shop', '', null, null]);
  assert.equal(status(make({ chat: true, directs: 'shop', taskState: 'needs_review' }), 0).label, 'Answered');
});

test('a project has its own orchestrators, and all of them are where all projects are', () => {
  const on = (key: string, over: Partial<Session>) => ({ session: make({ key, ...over }), can: can({}) });
  const all = [on('shop', { directs: 'shop' }), on('site', { directs: 'site' }), on('whole', { directs: '' }), on('chat', { directs: 'shop', chat: true }), on('worker', { project: 'shop' })];
  const names = (scope: string) => all.filter((i) => leadsIn(i, scope)).map((i) => i.session.key);
  assert.deepEqual([names('shop'), names('other'), names('')], [['shop'], [], ['shop', 'site', 'whole']]);
});

test('the default task stands last, and is only there when something is in it', () => {
  const item = (over: Partial<Session>) => ({ session: make({ project: 'shop', ...over }), can: can({}) });
  const rest: Task = { project: 'shop', name: 'General', about: '', prefix: 'G', createdAt: 0 }, tasks: Task[] = [rest, { ...rest, name: 'Ship', prefix: 'SH', createdAt: 1 }];
  const show = (all: ReturnType<typeof item>[], given = tasks, plans: Planned[] = []) => byTask('shop', all.filter((i) => visible(i.session, 'open', '')), given, all, true, plans).map((g) => `${g.name}${g.rest ? '*' : ''}:${g.items.length + g.planned.length}`);
  assert.deepEqual(show([item({ task: 'General' }), item({ task: 'Ship' })]), ['Ship:1', 'General*:1']);
  assert.deepEqual(show([], tasks, [plan('x', { task: 'General' })]), ['Ship:0', 'General*:1']);
  const past = [item({ task: 'General', connection: 'stored', origin: 'external' })];
  assert.deepEqual([show([]), show(past)], [['Ship:0'], ['Ship:0']], 'agents that were closed elsewhere are history');
  assert.deepEqual(projectTabs(past, [rest]), [], 'and do not bring the project back');
});
