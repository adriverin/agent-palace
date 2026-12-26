import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, afterEach, test } from 'node:test';
import { Client as Mcp } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { FakeAdapter, FakeProvider } from '@acc/core/testing';
import { Client, Hub, serve, Store, type Change } from '../src/index.ts';

const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'acc-chat-')));
const shop = path.join(dir, 'shop'), site = path.join(dir, 'site'), info = path.join(dir, 'daemon.json');
for (const d of [shop, site]) fs.mkdirSync(d);
const open: (() => Promise<unknown>)[] = [];
afterEach(async () => { for (const f of open.splice(0).reverse()) await f(); });
after(() => fs.rmSync(dir, { recursive: true, force: true }));

async function boot(o: { store?: Store; world?: FakeProvider; more?: FakeAdapter[] } = {}) {
  const adapter = new FakeAdapter('fake', o.world), hub = new Hub(o.store ?? new Store(':memory:'), [adapter, ...(o.more ?? [])], { info }), changes: Change[] = [];
  const server = await serve(hub, { port: 0, token: 'secret' });
  fs.writeFileSync(info, JSON.stringify({ port: server.port }));
  hub.listeners.add((c) => changes.push(...(c.type === 'together' ? c.changes : [c])));
  await hub.start();
  server.ready();
  const stop = async () => (await hub.stop(), await server.close());
  open.push(stop);
  return { hub, adapter, server, changes, stop, user: await Client.connect({ port: server.port, token: 'secret' }) };
}

test('a project has one conversation of its own, which begins with the first message', async () => {
  const { hub, adapter, changes, user } = await boot();
  await hub.launch('fake', { cwd: shop, prompt: 'hang', name: 'Worker' });
  await hub.launch('fake', { cwd: site, prompt: 'hang', name: 'Elsewhere' });
  const before = changes.length, ask = (project: string, text: string) => user.call('ask_project', { project, text, adapter: 'fake' }).then((r) => r.key as string);
  await assert.rejects(ask('shop', '  '), /empty/);
  const [a, b] = await Promise.all([ask('shop', 'say all quiet'), ask('shop', 'say still quiet')]);
  assert.equal(a, b, 'two messages in a row do not begin two');
  const s = hub.sessions.get(a)!;
  assert.deepEqual([s.chat, s.directs, s.name, s.cwd, s.number, s.said], [true, 'shop', 'shop', shop, 0, 'still quiet']);
  assert.match(adapter.given!.instructions!, /project "shop" as a whole/);
  const seen = changes.slice(before).flatMap((c) => (c.type === 'session' && c.session.key === a ? [c.session] : []));
  assert.ok(seen.length > 0 && seen.every((x) => x.chat && x.directs === 'shop'), 'never seen as an agent at work, not even at first');
  const all = await ask('', 'say hi');
  assert.deepEqual([hub.sessions.get(all)!.cwd, hub.sessions.get(all)!.name], [dir, 'All projects']);
  assert.notEqual(all, a);
  hub.edit(a, { taskState: 'done' });
  assert.notEqual(await ask('shop', 'say new'), a, 'one that is done is over');
});

test('its model can be chosen for the first message and for a later one, and another agent can go on with it', async () => {
  const other = new FakeAdapter('other', undefined, 'other'), { hub, adapter, user } = await boot({ more: [other] });
  await hub.launch('fake', { cwd: shop });
  const ask = (text: string, model?: string) => user.call('ask_project', { project: 'shop', text, adapter: 'fake', ...(model ? { model } : {}) }).then((r) => r.key as string);
  const key = await ask('say one', 'small'), s = () => hub.sessions.get(key)!;
  assert.deepEqual([adapter.given!.model, s().model], ['small', 'fake-2']);
  await ask('say two', 'big');
  assert.deepEqual([s().model, s().said], ['fake-1', 'two']);
  await ask('say three');
  assert.equal(s().model, 'fake-1', 'it stays until another one is chosen');
  await user.call('continue_with', { key, adapter: 'other', text: 'say four', model: 'small' });
  assert.deepEqual([s().adapterId, s().chat, s().directs, s().said, s().name], ['other', true, 'shop', 'four', 'shop']);
  assert.match(other.given!.instructions!, /project "shop" as a whole/, 'it is told what it is there for');
  assert.equal(other.given!.tools!.args.at(-1), 'chat', 'and may do no more than the one before');
  assert.equal(await ask('say five'), key, 'the conversation is the same one');
});

test('its answers are no notifications, but what holds it up is', async () => {
  const { hub } = await boot(), kinds = () => [...hub.inbox.values()].map((i) => i.kind);
  await hub.launch('fake', { cwd: shop });
  const key = await hub.ask('shop', 'say done', 'fake');
  await hub.ask('shop', 'ask', 'fake'); // it asks back in plain text
  assert.deepEqual(kinds(), []);
  await hub.ask('shop', 'edit report.md', 'fake');
  assert.deepEqual(kinds(), ['permission']);
  await hub.respond(key, hub.sessions.get(key)!.requests[0]!.id, { type: 'decision', decision: 'allow' });
  assert.deepEqual(kinds(), []);
  await hub.ask('shop', 'fail', 'fake');
  assert.deepEqual(kinds(), ['failed']);
});

test('it sees what every agent does, also those that are done, and can change nothing about them', async () => {
  const store = new Store(path.join(dir, 'chat.db')), world = new FakeProvider(), first = await boot({ store, world }), { hub, adapter, server } = first;
  hub.addTask('shop', 'Ship it');
  const works = await hub.launch('fake', { cwd: shop, prompt: 'hang', name: 'Worker', task: 'Ship it' }), done = await hub.launch('fake', { cwd: shop, prompt: 'say It was the cache.', name: 'Finder' });
  hub.edit(done, { taskState: 'done' });
  await hub.launch('fake', { cwd: site, prompt: 'hello', name: 'Elsewhere' });
  await hub.summarise({ key: works });
  // Events go on while it works.
  adapter.emit(hub.sessions.get(works)!.nativeId, { kind: 'tool', toolId: 't', name: 'shell', summary: 'make', status: 'started' });
  const key = await hub.ask('shop', 'say hi', 'fake'), { command, args, env } = adapter.given!.tools!;
  assert.equal(args.at(-1), 'chat');
  const c = await Client.connect({ port: server.port, token: env.ACC_TICKET! }), list = await c.call('list_agents');
  assert.deepEqual([list.about, list.agents.map((a: any) => [a.code, a.name, a.state, a.summary?.goal])], ['shop', [['SI-01', 'Worker', 'working', 'Finish Worker']]]);
  assert.deepEqual(list.marked_as_done.map((a: any) => [a.code, a.name, a.said_last]), [['G-01', 'Finder', 'It was the cache.']]);
  assert.equal((await c.call('read_agent', { id: 'G-01' })).messages.at(-1).text, 'It was the cache.');
  await assert.rejects(c.call('read_agent', { id: 'G-07' }), /no agent/);
  const [{ id }] = list.agents;
  for (const [method, params] of [['send_prompt', { id, text: 'stop' }], ['interrupt_agent', { id }], ['answer_question', { id, answers: ['x'] }], ['start_agent', { prompt: 'x', name: 'x' }], ['start_next', { id }], ['report_project', { headline: 'x', status: 'x' }], ['ask_project', { project: 'shop', text: 'x', adapter: 'fake' }], ['snapshot', {}]] as const) await assert.rejects(c.call(method, params), { code: 'bad_request' }, method);
  assert.equal((await c.call('create_subtask', { task: 'Ship it', title: 'Test' })).code, 'SI-02');
  c.close();
  const mcp = new Mcp({ name: 'test', version: '1' });
  await mcp.connect(new StdioClientTransport({ command, args, env }));
  open.push(() => mcp.close());
  assert.deepEqual((await mcp.listTools()).tools.map((t) => t.name), ['list_agents', 'read_agent', 'list_tasks', 'create_task', 'create_subtask']);
  assert.equal(hub.can(hub.sessions.get(key)!).startNext, false);
  // The same after a restart of the app.
  await first.stop();
  open.splice(open.indexOf(first.stop), 1);
  world.sessions.get(hub.sessions.get(key)!.nativeId)!.running = false;
  const two = await boot({ store, world });
  assert.deepEqual([two.hub.sessions.get(key)!.chat, two.hub.sessions.get(key)!.directs], [true, 'shop']);
  await assert.rejects(two.hub.ask('shop', 'say back', 'fake'), { code: 'needs_confirmation' });
  assert.equal(await two.hub.ask('shop', 'say back', 'fake', true), key);
  assert.deepEqual([two.hub.sessions.get(key)!.said, two.adapter.given!.tools!.args.at(-1)], ['back', 'chat']);
});
