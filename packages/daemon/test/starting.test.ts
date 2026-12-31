import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, afterEach, test } from 'node:test';
import { FakeAdapter, FakeProvider } from '@acc/core/testing';
import type { Control } from '../src/control.ts';
import { Helper } from '../src/helper.ts';
import { Client, Hub, serve, Store } from '../src/index.ts';

const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'acc-starting-')));
const open: (() => Promise<unknown>)[] = [];
afterEach(async () => { for (const f of open.splice(0).reverse()) await f(); });
after(() => fs.rmSync(dir, { recursive: true, force: true }));

/** The usual model of the fake one has low to max, `small` only low and high, and `old` none. */
async function boot(store = new Store(':memory:'), worlds = [new FakeProvider(), new FakeProvider(), new FakeProvider()]) {
  const [one, two, codex] = [new FakeAdapter('claude', worlds[0], 'claude'), new FakeAdapter('claude-two', worlds[1], 'claude'), new FakeAdapter('codex', worlds[2], 'codex')] as const;
  const hub = new Hub(store, [one, two, codex], { info: path.join(dir, 'daemon.json'), settle: 5 });
  await hub.start();
  open.push(() => hub.stop());
  const s = (key: string) => hub.sessions.get(key)!, has = (key: string) => [s(key).model, s(key).effort];
  return { hub, one, two, codex, s, has };
}
const start = (hub: Hub, more = {}) => hub.launch('claude', { cwd: dir, prompt: 'say x', ...more });

test('a new agent without a choice gets medium, and what the user has set for its account', async () => {
  const { hub, one, has } = await boot();
  assert.equal(one.given, null);
  await start(hub);
  assert.deepEqual([one.given!.model, one.given!.effort], [undefined, 'medium'], 'the model is up to the agent');
  hub.set({ starting: { claude: { model: 'small', effort: 'high' } } });
  assert.deepEqual(has(await start(hub)), ['fake-2', 'high']);
  assert.deepEqual(has(await hub.launch('claude-two', { cwd: dir, prompt: 'say x' })), ['fake-1', 'medium'], 'another account has its own');
  // What was chosen wins, each for itself.
  assert.deepEqual(has(await start(hub, { model: 'big', effort: 'max' })), ['fake-1', 'max']);
  assert.deepEqual(has(await start(hub, { effort: 'low' })), ['fake-2', 'low']);
  assert.deepEqual(has(await start(hub, { model: 'big' })), ['fake-1', 'high']);
});

test('no effort is named where the model has no such level', async () => {
  const { hub, one } = await boot(), given = async (more: object) => { await start(hub, more); return one.given!.effort; };
  assert.deepEqual([await given({ model: 'small' }), await given({ model: 'old' })], [undefined, undefined]);
  hub.set({ starting: { claude: { effort: 'max' } } });
  assert.deepEqual([await given({}), await given({ model: 'small' })], ['max', undefined]);
  // Nobody knows this one. What it would be is passed on as a wish.
  await start(hub, { model: 'not-listed' });
  assert.deepEqual([one.given!.effort, one.given!.prefer], [undefined, { efforts: ['max', 'medium'] }]);
  one.models = () => Promise.reject(new Error('not now'));
  assert.equal(await given({}), 'max', 'what it said last');
  Object.assign(one, { setEffort: undefined, setModel: undefined });
  await start(hub);
  assert.deepEqual([one.given!.model, one.given!.effort, one.given!.prefer], [undefined, undefined, undefined]);
});

test('an agent that says only later what it offers gets it as a wish', async () => {
  const { hub, one } = await boot();
  Object.assign(one, { offersLate: true });
  hub.set({ starting: { claude: { model: 'small', effort: 'high' } } });
  await start(hub);
  assert.deepEqual([one.given!.model, one.given!.effort, one.given!.prefer], [undefined, undefined, { model: 'small', efforts: ['high', 'medium'] }]);
  await start(hub, { model: 'big', effort: 'low' });
  assert.deepEqual([one.given!.model, one.given!.effort, one.given!.prefer], ['big', 'low', undefined]);
});

test('a card takes what is set when it starts, and conversations and orchestrators start with it, too', async () => {
  const { hub, has } = await boot(), plan = (more = {}) => hub.chain.plan({ adapter: 'claude', cwd: dir, prompt: 'say x', ...more });
  const free = plan(), chosen = plan({ effort: 'low' });
  assert.equal(hub.chain.planned.get(free)!.effort, '');
  hub.set({ starting: { claude: { effort: 'high' } } });
  assert.deepEqual([has(await hub.chain.start(free))[1], has(await hub.chain.start(chosen))[1]], ['high', 'low']);
  assert.equal(has(await hub.launch('claude', { cwd: dir, prompt: 'say x', directs: '' }))[1], 'high');
  assert.equal(has(await hub.ask('', 'say x', 'claude'))[1], 'high');
});

test('agents that other agents make: what the user has set, or the effort that was named, if the model has it', async () => {
  const { hub, one, has } = await boot(), named = (name: string) => has([...hub.sessions.values()].find((s) => s.name === name)!.key);
  const self = await start(hub, { name: 'Planner', project: 'Shop', effort: 'max' }), helper = new Helper(hub, self);
  await helper.create({ prompt: 'say x', name: 'A', now: true });
  await helper.create({ prompt: 'say x', name: 'B', now: true, model: 'small', effort: 'high' });
  assert.deepEqual([named('A'), named('B')], [['fake-1', 'medium'], ['fake-2', 'high']], 'not the effort of the one that started it');
  await assert.rejects(helper.create({ prompt: 'say x', name: 'C', effort: 'huge' }), { code: 'not_possible', message: 'Big has no effort "huge", only low, medium, high, max.' });
  await assert.rejects(helper.create({ prompt: 'say x', name: 'C', model: 'old', effort: 'low' }), /Old has no levels of effort/);
  await helper.create({ prompt: 'say x', name: 'D', now: true, model: 'not-listed', effort: 'low' });
  assert.equal(named('D')[1], 'low', 'the app does not know better');

  hub.addTask('Shop', 'Film');
  await assert.rejects(helper.tasks.subtask(undefined, 'Film', { title: 'No', model: 'small', effort: 'medium' }), /only low, high/);
  const step = await helper.tasks.subtask(undefined, 'Film', { title: 'Cut', about: 'say x', effort: 'low' }), card = [...hub.chain.planned.values()].find((p) => p.name === 'Cut')!;
  assert.deepEqual([card.effort, helper.tasks.list().tasks.find((t) => t.task === 'Film')!.subtasks.map((s: any) => [s.code, s.effort])], ['low', [[step.code, 'low']]]);

  await hub.launch('claude', { cwd: dir, prompt: 'say ready', directs: '' });
  const lead = (await hub.control(one.given!.tools!.env.ACC_TICKET!)) as Control;
  await lead.start({ prompt: 'say x', name: 'E', project: 'Shop' });
  await lead.start({ prompt: 'say x', name: 'F', project: 'Shop', model: 'small', effort: 'low' });
  assert.deepEqual([named('E'), named('F')], [['fake-1', 'medium'], ['fake-2', 'low']]);
  await assert.rejects(lead.start({ prompt: 'say x', name: 'G', project: 'Shop', effort: 'huge' }), /has no effort "huge"/);
  await lead.start({ prompt: 'say x', name: 'H', project: 'Shop', model: 'small', effort: 'high', after: [hub.codeOf([...hub.sessions.values()].find((s) => s.name === 'E')!)] });
  for (let i = 0; i < 100 && ![...hub.sessions.values()].some((s) => s.name === 'H'); i++) await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(named('H'), ['fake-2', 'high'], 'also one that waits for another');
});

test('a conversation that exists keeps its effort: resumed, cleared, copied, and under another account', async () => {
  const { hub, one, two, codex, s, has } = await boot(), key = await start(hub, { effort: 'max' });
  hub.set({ starting: { claude: { model: 'small', effort: 'high' }, 'claude-two': { effort: 'low' }, codex: { model: 'small', effort: 'high' } } });
  await hub.release(key);
  await hub.send(key, 'say again', true);
  assert.deepEqual(has(key), ['fake-1', 'max']);
  const copy = await start(hub, { forkOf: s(key).nativeId });
  assert.deepEqual([one.given!.model, s(copy).effort], [undefined, 'max'], 'the copy goes on like the first one');
  await hub.clear(key, true);
  await hub.send(key, 'say new');
  assert.deepEqual(has(key), ['fake-1', 'max']);
  await hub.continueWith(key, 'claude-two', 'say there');
  assert.equal(s(key).effort, 'max');
  assert.equal(two.given!.effort, 'max');
  // One of another kind starts anew, so it starts like any other.
  await hub.continueWith(key, 'codex', 'say there');
  assert.deepEqual([codex.given!.model, codex.given!.effort], ['small', 'high']);
  await hub.continueWith(key, 'claude', 'say there', '', { effort: 'low' });
  assert.deepEqual([one.given!.model, one.given!.effort], ['small', 'low']);
});

test('what is set is kept by the app, for one agent at a time, and pages can clear it', async () => {
  const store = new Store(path.join(dir, 'kept.db')), { hub } = await boot(store), server = await serve(hub, { port: 0, token: 'secret' });
  server.ready();
  const c = await Client.connect({ port: server.port, token: 'secret' });
  await c.call('settings', { starting: { claude: { model: ' small ', effort: 'high', more: 1 } } });
  await c.call('settings', { starting: { codex: { effort: 'low' } } });
  const set = { claude: { model: 'small', effort: 'high' }, codex: { effort: 'low' } };
  assert.deepEqual((await c.call('snapshot')).settings.starting, set);
  await c.call('settings', { cardMinutes: 30 });
  assert.deepEqual(hub.settings.starting, set, 'an older page does not know it');
  await assert.rejects(c.call('settings', { starting: { nobody: { effort: 'low' } } }), /no agent provider/);
  c.close();
  await server.close();
  await open.pop()!();
  const again = await boot(new Store(path.join(dir, 'kept.db')));
  assert.deepEqual(again.hub.settings.starting, set);
  again.hub.set({ starting: { claude: {} } });
  assert.deepEqual(again.hub.settings.starting, { claude: {}, codex: { effort: 'low' } });
});
