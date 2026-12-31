import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, afterEach, test } from 'node:test';
import { Client as Mcp } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { readPassed, readSigned } from '@acc/core';
import { FakeAdapter, FakeProvider } from '@acc/core/testing';
import { circles, loops, shortId, taskKey } from '../src/chain.ts';
import type { Control } from '../src/control.ts';
import { Helper } from '../src/helper.ts';
import { Client, Hub, serve, Store, type Change } from '../src/index.ts';
import { migrations, type Planned } from '../src/store.ts';
import { maxWritten } from '../src/task-tools.ts';

const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'acc-chain-')));
const shop = path.join(dir, 'shop'), info = path.join(dir, 'daemon.json');
fs.mkdirSync(shop);
const open: (() => Promise<unknown>)[] = [];
afterEach(async () => { for (const f of open.splice(0).reverse()) await f(); });
after(() => fs.rmSync(dir, { recursive: true, force: true }));

async function boot(o: { store?: Store; world?: FakeProvider } = {}) {
  const adapter = new FakeAdapter('fake', o.world), codex = new FakeAdapter('codex', undefined, 'codex'), hub = new Hub(o.store ?? new Store(':memory:'), [adapter, codex], { info, settle: 10 }), changes: Change[] = [];
  hub.listeners.add((c) => changes.push(c));
  await hub.start();
  open.push(() => hub.stop());
  const start = (name: string, prompt: string, more = {}) => hub.launch('fake', { cwd: shop, name, prompt, ...more });
  const plan = (name: string, after: string[], more = {}) => hub.chain.plan({ adapter: 'fake', cwd: shop, prompt: `say ${name} done`, name, after, ...more });
  const session = (name: string) => [...hub.sessions.values()].find((s) => s.name === name), planned = (key: string) => hub.chain.planned.get(key);
  /** Ends the turn of one that hangs. */
  const finish = (key: string, text = 'All done') => {
    const id = hub.sessions.get(key)!.nativeId;
    adapter.emit(id, { kind: 'message', role: 'agent', text });
    adapter.emit(id, { kind: 'execution', execution: 'idle' });
    adapter.emit(id, { kind: 'turn_ended', outcome: 'completed' });
  };
  const said = async (key: string, role: 'user' | 'agent' = 'user') => (await hub.history(key)).filter((i) => i.role === role).map((i) => i.text);
  /** One whose tools have called, and what it can do with them. */
  const equipped = async (name: string, prompt: string, more = {}) => {
    const key = await start(name, prompt, more);
    return { key, helper: (await hub.control(adapter.given!.tools!.env.ACC_TICKET!)) as Helper };
  };
  return { hub, adapter, codex, changes, start, plan, session, planned, finish, said, equipped };
}
const settle = (ms = 60) => new Promise((r) => setTimeout(r, ms));
const items = (hub: Hub) => [...hub.inbox.values()].filter((i) => i.kind === 'next').map((i) => i.title);

test('a planned agent starts by itself when the one before has finished, once, and is told what it said', async () => {
  const { hub, start, plan, session, planned, finish, said, changes } = await boot();
  const a = await start('Build', 'hang', { task: 'Release' });
  const b = plan('Review', [a], { task: 'Release', prompt: 'say looks good', at: { x: 640, y: 32 } }), c = plan('Ship', [b]);
  await settle();
  assert.deepEqual([planned(b)!.state, session('Review')], ['waiting', undefined], 'not before that');
  finish(a, 'The API has **three** routes.');
  await settle();
  const review = session('Review')!;
  assert.deepEqual([review.task, review.project, review.prompt, review.startedBy, planned(b)], ['Release', 'shop', 'say looks good', '', undefined]);
  assert.deepEqual(readPassed((await said(review.key))[0]!), { text: 'say looks good', passed: [{ from: 'Build', text: 'The API has **three** routes.' }] });
  assert.deepEqual(hub.layout.get(review.key), { key: review.key, x: 640, y: 32 }, 'where its card was');
  await settle();
  const ship = session('Ship')!;
  assert.equal(readPassed((await said(ship.key))[0]!).passed[0]!.from, 'Review', 'and so on');
  assert.deepEqual([...hub.links.values()].map((l) => [l.from, l.to, l.kind, !!l.doneAt]), [[a, review.key, 'then', true], [review.key, ship.key, 'then', true]]);
  assert.deepEqual(changes.filter((x) => x.type === 'became').map((x) => [x.from, x.to]), [[b, review.key], [c, ship.key]]);
  await hub.send(a, 'say more');
  await settle();
  assert.equal(hub.sessions.size, 3, 'never twice');
});

test('a question, an error or an interruption does not count as finished', async () => {
  const { hub, adapter, start, plan, session, finish } = await boot();
  const a = await start('Build', 'hang');
  plan('Review', [a]);
  finish(a, 'Shall I go on?');
  await settle();
  assert.equal(session('Review'), undefined, 'it asked something');
  await hub.send(a, 'fail');
  await settle();
  assert.equal(session('Review'), undefined, 'it failed');
  await hub.send(a, 'hang');
  await adapter.interrupt(hub.sessions.get(a)!.nativeId);
  await settle();
  assert.equal(session('Review'), undefined, 'it was stopped');
  await hub.send(a, 'run make');
  await settle();
  assert.equal(session('Review'), undefined, 'it needs a permission');
  await hub.respond(a, hub.sessions.get(a)!.requests[0]!.id, { type: 'decision', decision: 'allow' });
  await settle();
  assert.ok(session('Review'));
});

test('it waits for all that come before, and what was finished earlier counts only if wanted', async () => {
  const { hub, start, plan, session, planned, finish } = await boot();
  const a = await start('A', 'say ok'), b = await start('B', 'hang');
  await settle(); // until A has finished
  const both = plan('Both', [a, b], { now: true }), later = plan('Later', [a]);
  await settle();
  assert.deepEqual([planned(both)!.state, planned(later)!.state], ['waiting', 'waiting']);
  finish(b);
  await settle();
  assert.ok(session('Both'), 'the first had finished already');
  assert.equal(session('Later'), undefined);
  await hub.send(a, 'say again');
  await settle();
  assert.ok(session('Later'));
  plan('At once', [a], { now: true });
  await settle();
  assert.ok(session('At once'));
});

test('marking an agent as done counts, even if its last words were a question', async () => {
  const { hub, start, plan, session } = await boot();
  const a = await start('A', 'ask');
  plan('Next', [a]);
  await settle();
  assert.equal(session('Next'), undefined);
  hub.edit(a, { taskState: 'done' });
  await settle();
  assert.ok(session('Next'));
});

test('the user can keep the last word', async () => {
  const { hub, start, plan, session, planned, finish } = await boot();
  const a = await start('Build', 'hang'), b = plan('Ship', [a], { starts: 'ok' });
  finish(a);
  await settle();
  assert.deepEqual([planned(b)!.state, session('Ship'), items(hub)], ['ready', undefined, ['“Ship” can start']]);
  await hub.send(a, 'hang');
  await settle();
  assert.deepEqual([planned(b)!.state, items(hub)], ['waiting', []], 'the first one is at it again');
  finish(a);
  await settle();
  await hub.chain.start(b);
  assert.deepEqual([!!session('Ship'), items(hub)], [true, []]);
  // Without anything before it, it stands ready, and nobody is told.
  const later = plan('Some day', []);
  await settle();
  assert.deepEqual([planned(later)!.state, items(hub)], ['ready', []]);
});

test('the agent before it can decide: it is asked once, and starts it with a note', async () => {
  const { hub, plan, session, planned, finish, said, equipped } = await boot();
  const { key: a, helper } = await equipped('Build', 'hang'), b = plan('Fix', [a], { starts: 'agent' });
  assert.deepEqual(helper.list().after_you.map((x) => [x.id, x.name, x.starts]), [[shortId(b), 'Fix', 'if you start it, once Build has finished']]);
  // The prompt of the app hangs nowhere: the fake agent answers it at once, and does not start anything.
  finish(a);
  await settle();
  const asked = readSigned((await said(a)).at(-1)!);
  assert.deepEqual([asked.as, planned(b)!.state, planned(b)!.asked!.key], ['app', 'declined', a]);
  assert.match(asked.text, new RegExp(`"Fix" is planned to come after you[\\s\\S]*say Fix done[\\s\\S]*start_next with the id "${shortId(b)}"`));
  await hub.send(a, 'say something else');
  await settle();
  assert.deepEqual([planned(b)!.state, (await said(a)).length], ['declined', 3], 'not asked again');
  await hub.send(a, 'hang');
  assert.match((await helper.start({ note: 'Two tests fail in cart.ts' })).starts, /as soon as you have finished your answer/);
  await settle();
  assert.equal(session('Fix'), undefined, 'the first one still writes its answer');
  finish(a, 'Started it. Anything else?');
  await settle();
  assert.deepEqual(readPassed((await said(session('Fix')!.key))[0]!).passed, [{ from: 'Build', text: 'Two tests fail in cart.ts' }], 'the note, and the question at the end does not matter');
});

test('an agent that cannot start others leaves the decision to the user', async () => {
  const { hub, start, plan, planned, finish } = await boot();
  const a = await start('Build', 'hang'), b = plan('Fix', [a], { starts: 'agent' });
  finish(a);
  await settle();
  assert.deepEqual([planned(b)!.state, items(hub)], ['ready', ['“Fix” can start']]);
});

test('an agent plans one of its own: after its answer, in its folder, with no more rights', async () => {
  const { hub, codex, session, finish, said, equipped, adapter } = await boot();
  const { key: a, helper } = await equipped('Build', 'hang', { task: 'Release', approvals: 'ask' });
  assert.equal(hub.can(hub.sessions.get(a)!).startNext, true);
  const made = await helper.create({ prompt: 'say reviewed', name: 'Review', agent: 'codex', note: 'See api.ts' });
  assert.match(made.starts!, /as soon as you have finished/);
  await settle();
  assert.equal(session('Review'), undefined);
  finish(a, 'Done. Shall I do more?');
  await settle();
  const b = session('Review')!, prompt = (await said(b.key))[0]!, signed = readSigned(prompt);
  assert.deepEqual([b.adapterId, b.cwd, b.task, b.startedBy, codex.given!.approvals], ['codex', shop, 'Release', a, 'ask']);
  assert.deepEqual([signed.by, signed.as, readPassed(signed.text)], ['Build', 'agent', { text: 'say reviewed', passed: [{ from: 'Build', text: 'See api.ts' }] }]);
  // What was started like that can only propose the next one.
  const theirs = (await hub.control(codex.given!.tools!.env.ACC_TICKET!)) as Helper;
  codex.emit(b.nativeId, { kind: 'execution', execution: 'working' });
  assert.match((await theirs.create({ prompt: 'say more', name: 'More' })).starts!, /when the user agrees/);
  codex.emit(b.nativeId, { kind: 'execution', execution: 'idle' });
  codex.emit(b.nativeId, { kind: 'turn_ended', outcome: 'completed' });
  await settle();
  assert.deepEqual([session('More'), items(hub)], [undefined, ['“More” can start']]);
  // At once, and not too many.
  await hub.send(a, 'hang');
  assert.equal((await helper.create({ prompt: 'hang', name: 'Side', now: true })).started, true);
  assert.equal(adapter.given!.cwd, shop);
  await helper.create({ prompt: 'hang', name: 'Side 2' });
  await helper.create({ prompt: 'hang', name: 'Side 3' });
  await assert.rejects(helper.create({ prompt: 'hang' }), /3 agents already work or wait because of you/);
});

test('an agent cannot start what the user wants to decide, or what is not after it', async () => {
  const { hub, plan, planned, finish, session, equipped } = await boot();
  const { key: a, helper } = await equipped('Build', 'hang'), other = await equipped('Other', 'hang');
  await assert.rejects(helper.start({}), /Nothing is planned after you/);
  const b = plan('Ship', [a], { starts: 'ok' });
  await assert.rejects(other.helper.start({ id: shortId(b) }), /user wants to decide/);
  assert.match((await helper.start({ note: 'v2 is built' })).starts, /when the user agrees/);
  finish(a);
  await settle();
  assert.deepEqual([planned(b)!.state, session('Ship')], ['ready', undefined]);
  plan('Tell', [a]);
  await assert.rejects(helper.start({}), /Say which one: "Ship" \(\w+\), "Tell"/);
  hub.set({ handOver: false });
  assert.throws(() => helper.list(), /switched this off/);
  assert.equal(hub.can(hub.sessions.get(a)!).startNext, false);
});

test('an agent that runs already gets a prompt when another has finished, but not while it is busy', async () => {
  const { hub, start, finish, said } = await boot();
  const a = await start('Build', 'hang'), b = await start('Review', 'hang');
  hub.chain.then(a, b, { prompt: 'say checked' });
  finish(a, 'Built');
  await settle();
  assert.equal((await said(b)).length, 1, 'it is at work');
  finish(b);
  await settle();
  assert.deepEqual(readPassed((await said(b)).at(-1)!), { text: 'say checked', passed: [{ from: 'Build', text: 'Built' }] });
  const l = hub.links.get(`${a} ${b}`)!;
  assert.deepEqual([!!l.doneAt, l.prompt], [true, undefined]);
  await hub.send(a, 'say more');
  await settle();
  assert.equal((await said(b)).length, 2, 'once');
  // And back, which is no loop: each line works once.
  hub.chain.then(b, a, { prompt: 'say fixed', passOn: false });
  await hub.send(b, 'say two bugs');
  await settle();
  assert.equal((await said(a)).at(-1), 'say fixed');
});

test('a prompt that cannot be given stays, and says why', async () => {
  const { hub, adapter, start, finish, said } = await boot();
  const a = await start('Build', 'hang'), b = await start('Review', 'say hi');
  hub.chain.then(a, b, { prompt: 'say checked' });
  const { send } = adapter;
  adapter.send = async () => { throw new Error('No connection.'); };
  finish(a);
  await settle();
  assert.deepEqual([hub.links.get(`${a} ${b}`)!.error, hub.links.get(`${a} ${b}`)!.prompt, items(hub)], ['No connection.', 'say checked', ['“Review” did not get its prompt']]);
  adapter.send = send;
  hub.chain.then(a, b, { now: true });
  await settle();
  assert.deepEqual([(await said(b)).length, items(hub)], [2, []], 'tried again with the same prompt');
});

test('a task has finished when all of its agents have, also those that are only planned', async () => {
  const { hub, start, plan, session, finish, said } = await boot();
  const a = await start('A', 'hang', { task: 'Build' }), b = await start('B', 'hang', { task: 'Build' });
  plan('C', [a], { task: 'Build' });
  const ship = plan('Ship', [taskKey('shop', 'Build')], { task: 'Release' });
  let c: string | undefined;
  hub.listeners.add((x) => { if (x.type === 'planned' && x.planned.key === ship && x.planned.state === 'starting') c = session('C')?.lastTurn?.outcome ?? 'not finished'; });
  finish(a, 'A is ready');
  finish(b, 'B is ready');
  for (let i = 0; i < 100 && !session('Ship')?.lastTurn; i++) await settle(20);
  assert.equal(c, 'completed', 'C came before it');
  assert.deepEqual(readPassed((await said(session('Ship')!.key))[0]!).passed.map((p) => p.from), ['A', 'B', 'C']);
  hub.editTask('shop', 'Build', 'Construction');
  assert.ok([...hub.links.values()].some((l) => l.from === taskKey('shop', 'Construction')));
  const late = plan('Late', [taskKey('shop', 'Construction')], { task: 'Construction 2' });
  hub.removeTask('shop', 'Construction');
  assert.deepEqual([hub.chain.before(late), hub.chain.planned.get(late)!.state], [[], 'ready'], 'it does not start because something went away');
});

test('what would wait for itself is refused', async () => {
  const { hub, start, plan } = await boot();
  const a = await start('A', 'hang', { task: 'T' }), b = plan('B', [a]), c = plan('C', [b]);
  assert.throws(() => hub.chain.then(c, b), /wait for each other/);
  assert.throws(() => hub.chain.then(b, b), /wait for each other/);
  assert.throws(() => hub.chain.replan(b, { after: [c] }), /wait for each other/);
  assert.throws(() => hub.chain.then(a, a, { prompt: 'x' }), /cannot come after itself/);
  hub.chain.then(a, c); // twice over is no loop
  assert.equal(hub.chain.before(c).length, 2);
});

test('taking a line away never starts anything by itself', async () => {
  const { hub, start, plan, planned, session } = await boot();
  const a = await start('A', 'say ok'), b = await start('B', 'hang'), c = plan('C', [a, b], { now: true });
  hub.unlink(b, c);
  await settle();
  assert.deepEqual([planned(c)!.state, planned(c)!.starts, session('C')], ['ready', 'ok', undefined]);
  const d = plan('D', [c]);
  hub.chain.unplan(c);
  assert.deepEqual([planned(d)!.state, hub.links.size, items(hub)], ['ready', 0, []]);
});

test('a line to one that stands ready: it starts after the other, but never at once', async () => {
  const { hub, start, plan, planned, session, finish } = await boot();
  const a = await start('A', 'hang'), b = await start('B', 'say ok'), c = plan('C', []), d = plan('D', []), e = plan('E', [], { starts: 'ok' });
  await settle();
  assert.deepEqual([planned(c)!.state, hub.sessions.size], ['ready', 2], 'with nothing before it, it stands there until someone starts it');
  hub.chain.then(a, c, { now: true });
  hub.chain.then(b, d, { now: true });
  hub.chain.then(a, e, { now: true });
  await settle();
  assert.deepEqual([planned(c)!.starts, planned(d)!.starts, planned(d)!.state], ['itself', 'ok', 'ready'], 'B had finished already');
  finish(a);
  await settle();
  assert.deepEqual([!!session('C'), !!session('D'), planned(e)!.starts, planned(e)!.state], [true, false, 'ok', 'ready'], 'what the user chose stays');
});

test('a plan can be changed, and one that could not start can be started again', async () => {
  const { hub, adapter, start, plan, planned, session, finish } = await boot();
  const a = await start('A', 'hang'), b = await start('B', 'hang'), c = plan('C', [a]);
  hub.chain.replan(c, { prompt: 'say new', name: 'C2', after: [b], task: 'Later', starts: 'ok' });
  assert.deepEqual([planned(c)!.prompt, planned(c)!.name, hub.chain.before(c).map((l) => l.from), hub.tasks.has('shop\nLater')], ['say new', 'C2', [b], true]);
  assert.throws(() => hub.chain.replan(c, { prompt: ' ' }), /needs its prompt/);
  assert.throws(() => hub.chain.replan(c, { cwd: '/nope' }), /Not a folder/);
  hub.edit(c, { task: 'Now', at: { x: 16, y: 16 } }); // as when its card is dragged
  assert.deepEqual([planned(c)!.task, hub.layout.get(c)!.x], ['Now', 16]);
  hub.chain.replan(c, { starts: 'itself' });
  const { launch } = adapter;
  adapter.launch = async () => { throw new Error('Not logged in.'); };
  finish(b);
  await settle();
  assert.deepEqual([planned(c)!.state, planned(c)!.error, items(hub)], ['failed', 'Not logged in.', ['“C2” could not start']]);
  adapter.launch = launch;
  hub.chain.replan(c, { prompt: 'say newer', model: 'big', effort: 'max' });
  await settle();
  assert.deepEqual([planned(c)!.state, planned(c)!.error, planned(c)!.prompt], ['failed', 'Not logged in.', 'say newer'], 'other words do not start it');
  await hub.chain.start(c);
  assert.deepEqual([!!session('C2'), items(hub), session('C2')!.effort], [true, [], 'max']);
});

test('restart: plans survive, what finished meanwhile counts, and nothing starts twice', async () => {
  const file = path.join(dir, 'a.db'), store = new Store(file), world = new FakeProvider(), first = await boot({ store, world });
  const a = await first.start('A', 'hang'), b = first.plan('B', [a], { at: { x: 320, y: 0 } }), c = first.plan('C', [a], { starts: 'ok' });
  first.finish(a, 'Ready');
  await open.pop()!();
  // As if the app had been closed just while one was starting.
  const db = new DatabaseSync(file), row = db.prepare('SELECT body FROM planned WHERE key = ?').get(b) as { body: string };
  db.prepare('UPDATE planned SET body = ? WHERE key = ?').run(JSON.stringify({ ...JSON.parse(row.body), state: 'failed', error: 'closed' }), b);
  db.close();
  const { hub, planned, session } = await boot({ store, world });
  await settle();
  assert.deepEqual([planned(b)!.state, planned(b)!.error, planned(c)!.state, session('B')], ['failed', 'closed', 'ready', undefined]);
  assert.deepEqual(items(hub).sort(), ['“B” could not start', '“C” can start']);
  assert.deepEqual([hub.layout.get(b)!.x, hub.chain.before(b).length], [320, 1]);
});

test('an orchestrator plans agents after others', async () => {
  const { hub, adapter, start, session, finish } = await boot();
  const a = await start('A', 'hang');
  const lead = await hub.launch('fake', { cwd: '', directs: 'shop' }), control = (await hub.control(adapter.given!.tools!.env.ACC_TICKET!)) as Control;
  const { id } = await control.start({ prompt: 'say b', name: 'B', after: [a] });
  await control.start({ prompt: 'say c', name: 'C', after: [id] });
  assert.deepEqual(control.list().planned!.map((p) => [p.name, p.after, p.starts]), [['B', ['A'], 'by itself, once A has finished'], ['C', ['B'], 'by itself, once B has finished']]);
  finish(a);
  await settle(120);
  assert.deepEqual([session('B')!.startedBy, session('C')!.startedBy], [lead, lead]);
  assert.ok([...hub.links.values()].some((l) => l.kind === 'lead' && l.from === lead && l.to === session('C')!.key));
  const d = await control.start({ prompt: 'say d', name: 'D', after: [a] });
  await control.startPlanned(d.id);
  assert.ok(session('D'));
});

test('a subtask runs with its description as the prompt, and what comes after it follows as it was set', async () => {
  const { hub, start, session, said } = await boot(), planner = await start('Planner', 'say planned'), { tasks } = new Helper(hub, planner);
  hub.addTask('shop', 'Film');
  const add = (title: string, o: object = {}) => tasks.subtask(undefined, 'Film', { title, about: `say ${title} is done`, ...o });
  await add('Research'), await add('Story', { after: ['FL-01'] }), await add('Sound', { after: ['FL-02'], starts: 'ok' }), await add('Cut', { after: ['FL-02'], starts: 'agent' });
  await settle(60);
  assert.equal(hub.sessions.size, 1, 'nobody has begun it');
  const key = hub.cardNamed('shop', 'FL-01').key;
  await hub.chain.start(key);
  await settle(200);
  assert.deepEqual(['Research', 'Story', 'Sound'].map((n) => session(n)?.said), ['Research is done', 'Story is done', undefined]);
  assert.deepEqual(readSigned((await said(session('Research')!.key))[0]!), { as: 'agent', by: 'Planner', text: 'say Research is done' }, 'an agent wrote it, and it says so');
  const sound = hub.cardNamed('shop', 'FL-03'), cut = hub.cardNamed('shop', 'FL-04');
  assert.deepEqual([(sound as any).state, (cut as any).starts], ['ready', 'agent'], 'one asks the user, the other leaves it to the agent before it');
  // What the user has seen, changed and sent is theirs.
  await hub.chain.start(sound.key, ' say My own words. ');
  await settle(40);
  assert.deepEqual([readPassed((await said(session('Sound')!.key))[0]!).text, session('Sound')!.startedBy, hub.codeOf(session('Sound')!)], ['say My own words.', '', 'FL-03']);
  await assert.rejects(hub.chain.start(cut.key, '  '), /prompt is empty/);
});

test('writing a subtask never starts one, and only who may start agents can let it follow on something under way', async () => {
  const { hub, start, finish } = await boot(), a = await start('A', 'hang'), worker = await start('Planner', 'say x'), helper = new Helper(hub, worker), planned = (code: string) => hub.cardNamed('shop', code) as Planned;
  hub.addTask('shop', 'Film');
  const add = (o: object) => helper.tasks.subtask(undefined, 'Film', { title: 'T', about: 'say t', ...o });
  await add({ after: [a] });
  hub.set({ handOver: false });
  await add({ after: [a] });
  hub.set({ handOver: true });
  await add({ after: [worker] });
  assert.deepEqual(['FL-01', 'FL-02', 'FL-03'].map((c) => planned(c).starts), ['itself', 'ok', 'ok'], 'it may; it may not; and that one has finished already, so it would run at once');
  await settle(60);
  assert.equal(hub.sessions.size, 2);
  finish(a);
  await settle(100);
  assert.deepEqual([hub.sessions.size, planned('FL-02').state], [3, 'ready']);
  // Another subtask starts when the user asks an agent for it, but not one that the user wants to decide about.
  await add({ title: 'Free' });
  assert.match((await helper.start({ id: 'fl-04' })).starts, /^now/);
  await assert.rejects(helper.start({ id: 'FL-02' }), /user wants to decide/);
  await assert.rejects(helper.start({ id: 'FL-04' }), /has started already/);
  for (let i = 0; i < maxWritten - 2; i++) await add({});
  await assert.rejects(add({}), /have not started yet/);
});

test('mcp: the tools of an ordinary agent, and its key opens nothing else', async () => {
  const { hub, adapter, start, plan } = await boot(), server = await serve(hub, { port: 0, token: 'secret' });
  open.push(() => server.close());
  server.ready();
  fs.writeFileSync(info, JSON.stringify({ port: server.port }));
  const a = await start('Build', 'hang'), { command, args, env } = adapter.given!.tools!;
  assert.equal(hub.can(hub.sessions.get(a)!).startNext, false, 'not known yet');
  const mcp = new Mcp({ name: 'test', version: '1' });
  await mcp.connect(new StdioClientTransport({ command, args, env: { ...process.env, ...env } as Record<string, string> }));
  open.push(() => mcp.close());
  assert.deepEqual((await mcp.listTools()).tools.map((t) => t.name), ['next_agents', 'start_next', 'start_agent', 'list_tasks', 'create_task', 'create_subtask']);
  for (let i = 0; i < 50 && !hub.canStart(a); i++) await settle(20);
  assert.equal(hub.can(hub.sessions.get(a)!).startNext, true, 'it said hello');
  plan('Review', [a]);
  const call = async (name: string, args = {}) => { const r = await mcp.callTool({ name, arguments: args }) as any; return r.isError ? r.content[0].text : JSON.parse(r.content[0].text); };
  assert.equal((await call('next_agents')).after_you[0].name, 'Review');
  assert.equal((await call('start_agent', { prompt: 'say x', name: 'X' })).planned, true);
  assert.match(await call('start_agent', { prompt: '', name: 'X' }), /needs its prompt/);
  const c = await Client.connect({ port: server.port, token: env.ACC_TICKET! });
  for (const m of ['snapshot', 'launch', 'respond', 'approvals', 'plan', 'start_planned', 'list_agents', 'send_prompt', 'login_link', 'add_task', 'rename_task', 'remove_task', 'save_subtask', 'remove_subtask']) await assert.rejects(c.call(m, {}), { code: 'bad_request' }, m);
  c.close();
});

test('mcp: an agent can structure its current project without starting anyone', async () => {
  const { hub, adapter, start, changes } = await boot(), server = await serve(hub, { port: 0, token: 'secret' });
  open.push(() => server.close());
  server.ready();
  fs.writeFileSync(info, JSON.stringify({ port: server.port }));
  hub.set({ handOver: false });
  hub.addTask('shop', 'Research', { about: 'Background for the release' });
  const a = await start('Planner', 'hang', { task: 'Research' });
  assert.equal(adapter.given!.prompt, 'hang');
  const mcp = new Mcp({ name: 'test', version: '1' });
  await mcp.connect(new StdioClientTransport(adapter.given!.tools!));
  open.push(() => mcp.close());
  const call = async (name: string, args = {}) => {
    const r = await mcp.callTool({ name, arguments: args }) as any;
    if (r.isError) throw new Error(r.content[0].text);
    return JSON.parse(r.content[0].text);
  };
  hub.addTask('site', 'Release');
  hub.chain.plan({ adapter: 'fake', cwd: dir, project: 'site', task: 'Release', name: 'Private', prompt: 'x' });
  const known = await call('list_tasks');
  assert.deepEqual([known.projects, known.current_task, known.your_code, known.agents_to_choose_from], [['shop'], 'Research', 'RS-01', ['fake', 'codex']]);
  assert.deepEqual(known.tasks.map((t: any) => [t.task, t.prefix, t.description, t.subtasks.map((c: any) => [c.code, c.status])]), [['Research', 'RS', 'Background for the release', [['RS-01', 'doing']]]]);
  for (const method of ['list_tasks', 'create_task', 'create_subtask']) {
    await assert.rejects(call(method, { project: 'site', task: 'Release', title: 'Wrong project' }), /Choose a project/);
  }
  assert.deepEqual(await call('create_task', { task: '  Release ', description: ' Ship v2 ' }), { project: 'shop', task: 'Release' });
  await assert.rejects(call('create_task', { task: 'release' }), /already/);
  const add = (args = {}) => call('create_subtask', { task: 'release', title: 'Test', description: 'say tested', ...args });
  await assert.rejects(add({ task: 'Unknown' }), /no task/);
  await assert.rejects(add({ title: '  ' }), /needs a title/);
  await assert.rejects(add({ blocked_by: ['RL-07'] }), /There is no subtask or agent "RL-07"/);
  await assert.rejects(add({ blocked_by: 'bad' }), /list of texts/);
  await assert.rejects(add({ starts: 'soon' }), /must be one of/);
  await assert.rejects(add({ agent: 'nobody' }), /no agent provider/);
  const build = await add({ title: 'Build', description: 'say built' }), check = await add({ blocked_by: ['rl-01'], starts: 'ask_user' });
  assert.deepEqual([build.code, build.starts, check.starts], ['RL-01', 'when the user presses Start on its card, or an orchestrator starts it', 'when the user agrees, once Build has finished']);
  assert.deepEqual((await call('list_tasks')).tasks[1].subtasks, [
    { id: build.id, code: 'RL-01', title: 'Build', status: 'todo', agent: 'fake', description: 'say built', blocked_by: [], starts: build.starts },
    { id: check.id, code: 'RL-02', title: 'Test', status: 'todo', agent: 'fake', description: 'say tested', blocked_by: ['RL-01'], starts: 'when the user agrees, once Build has finished' },
  ]);
  assert.ok(changes.some((c) => c.type === 'planned' && c.planned.name === 'Test'));
  await settle(40);
  assert.deepEqual([hub.sessions.size, hub.chain.planned.size, hub.sessions.get(a)!.task], [1, 3, 'Research'], 'nothing has started');
  hub.edit(a, { project: 'site' });
  const moved = await call('list_tasks');
  assert.deepEqual(moved.projects, ['site']);
  assert.equal(moved.current_task, undefined);
  await assert.rejects(add({ project: 'shop' }), /Choose a project/);
  await assert.rejects(call('start_agent', { prompt: 'say hi', name: 'Worker' }), /switched this off/);
  hub.set({ planTasks: false });
  await assert.rejects(call('list_tasks'), /switched off dashboard/);
  await assert.rejects(add(), /switched off dashboard/);
  await start('Without tools', 'hang');
  assert.equal(adapter.given!.tools, undefined);
});

test('loops are found through tasks, too', () => {
  const p = (key: string, task = '') => ({ key, project: 'p', task });
  const l = (from: string, to: string) => ({ from, to });
  assert.equal(loops([p('a', 'T'), p('b')], [l('task:p\nT', 'b')]), false);
  assert.equal(loops([p('a', 'T'), p('b')], [l('task:p\nT', 'b'), l('b', 'a')]), true, 'the task waits for a, a for b, b for the task');
  assert.equal(loops([p('a', 'T')], [l('task:p\nT', 'a')]), true);
  assert.equal(loops([p('a'), p('b'), p('c'), p('d')], [l('a', 'b'), l('a', 'c'), l('b', 'd'), l('c', 'd')]), false, 'a diamond');
});

test('of links that go round in circles, those that close one are found, and no others', () => {
  /** The same question asked the slow way: can one get from here back to here? */
  const round = (planned: { key: string; task: string }[], links: { from: string; to: string }[]) => {
    const to = (key: string) => (key.startsWith('task:') ? planned.filter((p) => key === `task:p\n${p.task}`).map((p) => p.key) : links.filter((l) => l.to === key).map((l) => l.from));
    return planned.some(({ key }) => { const seen = new Set<string>(), next = to(key); for (let k = next.pop(); k; k = next.pop()) if (k === key) return true; else if (!seen.has(k)) { seen.add(k); next.push(...to(k)); } return false; });
  };
  let n = 1, some = 0;
  const roll = (max: number) => (n = (n * 48271) % 2147483647) % max;
  for (let i = 0; i < 400; i++) {
    const planned = Array.from({ length: 2 + roll(9) }, (_, k) => ({ key: `k${k}`, project: 'p', task: ['', 'T', 'U'][roll(3)]! })), any = () => planned[roll(planned.length)]!.key;
    const links = Array.from({ length: 1 + roll(14) }, () => ({ from: roll(4) ? any() : `task:p\n${roll(2) ? 'T' : 'U'}`, to: any() })), closing = circles(planned, links), rest = links.filter((l) => !closing.includes(l));
    assert.equal(closing.length > 0, round(planned, links), JSON.stringify({ planned, links }));
    assert.equal(round(planned, rest), false, 'without them there is none');
    for (const l of closing) assert.ok(round(planned, [...rest, l]), 'and none of them is taken for nothing');
    some += Number(closing.length > 0);
  }
  assert.ok(some > 100 && some < 390, `${some}`);
  const line = Array.from({ length: 50_000 }, (_, k) => ({ key: `k${k}`, project: 'p', task: '' })), links = line.slice(1).map((p, k) => ({ from: `k${k}`, to: p.key }));
  assert.deepEqual([circles(line, links), circles(line, [...links, { from: 'k49999', to: 'k0' }]).length], [[], 1], 'and a long line is no problem');
});

test('upgrade: links and places are kept', () => {
  const file = path.join(dir, 'old.db'), db = new DatabaseSync(file);
  for (const m of migrations.slice(0, 5)) db.exec(m);
  db.exec('PRAGMA user_version = 5');
  const row = db.prepare(`INSERT INTO sessions (key, adapter_id, native_id, origin, name, renamed, project, cwd, branch, task, task_state, model, approvals, activity, last_turn, question, attached, busy, created_at, last_event_at)
    VALUES (?, 'claude', ?, 'app', '', 0, 'p', '/p', '', '', 'active', '', 'user', '', 'null', 'null', 0, 0, 1, 1)`);
  for (const k of ['a', 'b']) row.run(k, k);
  db.exec("INSERT INTO layout VALUES ('a', 304, 208); INSERT INTO links VALUES ('a', 'b', 'copy'); INSERT INTO tasks VALUES ('p', 'T', 1, 608, 0)");
  db.close();
  const store = new Store(file), { layout, links, tasks, planned } = store.load();
  assert.deepEqual([layout, links, tasks[0]!.x, planned], [[{ key: 'a', x: 384, y: 192 }], [{ from: 'a', to: 'b', kind: 'copy' }], 768, []]);
  store.forget('b');
  assert.deepEqual(store.load().links, []);
  store.close();
});
