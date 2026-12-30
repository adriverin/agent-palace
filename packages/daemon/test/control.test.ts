import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, afterEach, test } from 'node:test';
import { Client as Mcp } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { FakeAdapter, FakeProvider } from '@acc/core/testing';
import type { Control } from '../src/control.ts';
import { Client, Hub, serve, Store } from '../src/index.ts';

const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'acc-control-')));
const shop = path.join(dir, 'shop'), site = path.join(dir, 'site'), info = path.join(dir, 'daemon.json');
for (const d of [shop, site]) fs.mkdirSync(d);
const open: (() => Promise<unknown>)[] = [];
afterEach(async () => { for (const f of open.splice(0).reverse()) await f(); });
after(() => fs.rmSync(dir, { recursive: true, force: true }));

async function boot(o: { store?: Store; world?: FakeProvider } = {}) {
  const adapter = new FakeAdapter('fake', o.world), store = o.store ?? new Store(':memory:'), hub = new Hub(store, [adapter], { info });
  const server = await serve(hub, { port: 0, token: 'secret' });
  fs.writeFileSync(info, JSON.stringify({ port: server.port }));
  await hub.start();
  server.ready();
  const stop = async () => (await hub.stop(), await server.close());
  open.push(stop);
  return { hub, adapter, store, server, stop };
}
/** The key and the control of an orchestrator that was launched. */
async function lead(hub: Hub, adapter: FakeAdapter, directs = '', prompt?: string) {
  const key = await hub.launch('fake', { cwd: '', directs, ...(prompt ? { prompt } : {}) }), { env } = adapter.given!.tools!;
  return { key, ticket: env.ACC_TICKET!, env, control: (await hub.control(env.ACC_TICKET!)) as Control };
}
const settle = () => new Promise((r) => setTimeout(r, 30));

test('an orchestrator gets its tools, its instructions and a folder that fits', async () => {
  const { hub, adapter } = await boot();
  await hub.launch('fake', { cwd: shop, prompt: 'hello' });
  await hub.launch('fake', { cwd: site, prompt: 'hello' });
  const all = await lead(hub, adapter);
  assert.deepEqual([adapter.given!.cwd, hub.sessions.get(all.key)!.project, hub.sessions.get(all.key)!.name], [dir, 'Orchestrator', 'Orchestrator'], 'the folder that holds both projects');
  assert.match(adapter.given!.instructions!, /in all projects/);
  await lead(hub, adapter, 'shop');
  assert.equal(adapter.given!.cwd, shop);
  assert.match(adapter.given!.instructions!, /project "shop"/);
  await assert.rejects(new Hub(new Store(':memory:'), [new FakeAdapter()]).launch('fake', { cwd: '', directs: '' }), /not available/);
});

test('it sees the agents it directs, and never itself or another orchestrator', async () => {
  const { hub, adapter } = await boot();
  const a = await hub.launch('fake', { cwd: shop, prompt: 'plan *Look | Fix it | Test', name: 'Fixer', task: 'Fix refunds' });
  await hub.launch('fake', { cwd: site, prompt: 'choose', name: 'Chooser' });
  await hub.launch('fake', { cwd: site, prompt: 'run make', name: 'Runner' });
  const { control, key } = await lead(hub, adapter), other = await lead(hub, adapter, 'shop');
  const { agents } = control.list();
  assert.deepEqual(agents.map((x) => x.name).sort(), ['Chooser', 'Fixer', 'Runner']);
  const fixer = agents.find((x) => x.name === 'Fixer')!;
  assert.deepEqual([fixer.state, fixer.plan, fixer.task, fixer.project], ['working', '1 of 3 steps done, now: Fix it', 'Fix refunds', 'shop']);
  assert.deepEqual(agents.find((x) => x.name === 'Chooser')!.questions, [{ text: 'Which database should I use?', options: ['SQLite: One file, no server', 'Postgres: Needs a server'] }]);
  assert.match(agents.find((x) => x.name === 'Runner')!.waits_for_permission!, /Run a command: make/);
  assert.deepEqual(other.control.list().agents.map((x) => x.name), ['Fixer'], 'only its project');
  assert.equal(control.list().tasks_without_agents, undefined);
  hub.addTask('elsewhere', 'Write the guide');
  assert.deepEqual(control.list().tasks_without_agents, [{ project: 'elsewhere', task: 'Write the guide' }]);
  assert.equal(other.control.list().tasks_without_agents, undefined, 'that one belongs to another project');
  for (const k of [key, other.key]) await assert.rejects(control.prompt(k, 'hi'), /no agent/);
  await assert.rejects(other.control.prompt(agents.find((x) => x.name === 'Runner')!.id, 'hi'), /no agent/);
  assert.equal((await control.read(hub.sessions.get(a)!.nativeId.slice(-8))).messages[0]!.text, 'plan *Look | Fix it | Test');
});

test('its prompts are signed, and drawn as a line', async () => {
  const { hub, adapter } = await boot();
  const a = await hub.launch('fake', { cwd: shop, prompt: 'say ready' }), { control, key } = await lead(hub, adapter);
  const { id } = control.list().agents[0]!;
  await control.prompt(id, 'say fixed');
  assert.deepEqual((await hub.history(a)).slice(-2).map((h) => h.text), ['[From the orchestrator "Orchestrator"]\n\nsay fixed', 'fixed']);
  assert.equal(hub.sessions.get(a)!.prompt, 'say fixed', 'shown without the signature');
  assert.deepEqual((await control.read(id)).messages.slice(-2), [{ who: 'orchestrator Orchestrator', text: 'say fixed' }, { who: 'agent', text: 'fixed' }]);
  assert.deepEqual([...hub.links.values()], [{ from: key, to: a, kind: 'lead' }]);
});

test('it answers questions, but can never give a permission or accept a risk for the user', async () => {
  const { hub, adapter, store } = await boot();
  const asks = await hub.launch('fake', { cwd: shop, prompt: 'choose', name: 'Chooser' }), runs = await hub.launch('fake', { cwd: shop, prompt: 'run make deploy', name: 'Runner' });
  const plain = await hub.launch('fake', { cwd: shop, prompt: 'ask', name: 'Asker' }), closed = await hub.launch('fake', { cwd: shop, prompt: 'hello', name: 'Closed' });
  await adapter.release(hub.sessions.get(closed)!.nativeId);
  (adapter as any).world.sessions.get(hub.sessions.get(closed)!.nativeId).running = false;
  const { control } = await lead(hub, adapter), id = (name: string) => control.list().agents.find((x) => x.name === name)!.id;
  await assert.rejects(control.answer(id('Chooser'), []), /1 question/);
  await control.answer(id('Chooser'), ['Postgres']);
  assert.equal(hub.sessions.get(asks)!.said, 'You chose Postgres.');
  assert.deepEqual([store.decisions()[0].decided_by, store.decisions()[0].title], ['Orchestrator', 'Which database should I use?']);
  await control.answer(id('Asker'), ['say Tabs']);
  assert.equal(hub.sessions.get(plain)!.said, 'Tabs');
  await assert.rejects(control.answer(id('Runner'), ['yes']), /Only the user can give that/);
  assert.equal(hub.sessions.get(runs)!.requests.length, 1, 'still open');
  await assert.rejects(control.prompt(id('Closed'), 'go on'), /Only the user can do this/);
  assert.match(control.list().agents.find((x) => x.name === 'Closed')!.cannot_prompt!, /open somewhere else/);
});

test('it starts agents only where the user has some, and not too many', async () => {
  const { hub, adapter } = await boot();
  await hub.launch('fake', { cwd: shop, prompt: 'hello' });
  const { control } = await lead(hub, adapter, 'shop'), outside = path.join(dir, 'elsewhere');
  fs.mkdirSync(outside, { recursive: true });
  await assert.rejects(control.start({ prompt: 'x', folder: outside }), /only start agents in folders/);
  await assert.rejects(control.start({ prompt: 'x', folder: path.join(shop, '../elsewhere') }), /only start agents in folders/);
  await assert.rejects(control.start({ prompt: 'x', folder: '/nope' }), /Not a folder/);
  for (let i = 0; i < 5; i++) await control.start({ prompt: 'hang', name: `Worker ${i}`, project: 'ignored' });
  await assert.rejects(control.start({ prompt: 'hang' }), /5 agents already work for you/);
  const worker = [...hub.sessions.values()].find((s) => s.name === 'Worker 0')!;
  assert.deepEqual([worker.cwd, worker.project, worker.directs], [shop, 'shop', null], 'a worker is no orchestrator');
  assert.deepEqual([adapter.given!.tools!.args.at(-1), adapter.given!.instructions], ['next', undefined], 'only the tools of any other agent');
});

test('waiting ends when an agent stops, asks or fails, when nobody works, and when the user writes', async () => {
  const { hub, adapter } = await boot();
  const a = await hub.launch('fake', { cwd: shop, prompt: 'hang', name: 'A' }), b = await hub.launch('fake', { cwd: shop, prompt: 'hang', name: 'B' });
  const { control, key } = await lead(hub, adapter), native = (k: string) => hub.sessions.get(k)!.nativeId;
  const first = control.wait(undefined, 1);
  await settle();
  await adapter.interrupt(native(a));
  const one = await first;
  assert.deepEqual([one.changed.map((x) => x.name), one.still_working.map((x) => x.name)], [['A'], ['B']]);
  const second = control.wait(undefined, 1);
  await hub.send(key, 'how is it going?');
  assert.equal((await second).stopped, 'The user has written to you.');
  assert.equal((await control.wait(undefined, 0)).stopped, 'Nothing has changed so far.');
  const third = control.wait([native(b).slice(-8)], 1);
  await hub.send(b, 'run make');
  assert.match((await third).changed[0]!.waits_for_permission!, /make/);
  const now = await control.wait();
  assert.deepEqual([now.stopped, now.changed], ['None of them is working.', []], 'told once');
  // Between two calls, too.
  await hub.send(a, 'fail');
  assert.equal((await control.wait()).changed[0]!.error, 'Usage limit reached. It resets at 18:00.');
});

test('after a restart it is still an orchestrator, and gets the same key when it is resumed', async () => {
  const store = new Store(path.join(dir, 'a.db')), world = new FakeProvider(), first = await boot({ store, world });
  await first.hub.launch('fake', { cwd: shop, prompt: 'hello' });
  const { key, ticket } = await lead(first.hub, first.adapter, 'shop');
  await open.pop()!();
  world.sessions.get(first.hub.sessions.get(key)!.nativeId)!.running = false;
  const { hub, adapter } = await boot({ store, world });
  assert.equal(hub.sessions.get(key)!.directs, 'shop');
  assert.equal(((await hub.control(ticket)) as Control).list().agents.length, 1);
  await hub.send(key, 'say hi', true);
  assert.equal(adapter.given!.tools!.env.ACC_TICKET, ticket);
  await hub.release(key);
  hub.forget(key);
  await settle();
  assert.equal(hub.control(ticket), null, 'its key is worth nothing any more');
});

test('server: the key of an orchestrator opens only its own tools', async () => {
  const { hub, adapter, server } = await boot();
  await hub.launch('fake', { cwd: shop, prompt: 'run make', name: 'Runner' });
  const { ticket } = await lead(hub, adapter), c = await Client.connect({ port: server.port, token: ticket });
  let told = 0;
  c.onChange = () => told++;
  assert.equal((await c.call('list_agents')).agents[0].name, 'Runner');
  const [item] = [...hub.inbox.values()];
  for (const [method, params] of [['approvals', { key: item!.sessionKey, to: 'automatic' }], ['respond', { key: item!.sessionKey, requestId: item!.request!.id, answer: { type: 'decision', decision: 'allow' } }], ['snapshot', {}], ['login_link', {}], ['launch', {}], ['watch', {}], ['constructor', {}]] as const) await assert.rejects(c.call(method, params), { code: 'bad_request' }, method);
  assert.equal(hub.sessions.get(item!.sessionKey)!.requests.length, 1);
  assert.equal(hub.sessions.get(item!.sessionKey)!.approvals, 'user', 'it can never loosen what needs permission');
  await hub.launch('fake', { cwd: shop, prompt: 'hello' });
  await settle();
  assert.equal(told, 0);
  await assert.rejects(Client.connect({ port: server.port, token: `${ticket}x` }));
  c.close();
});

test('an all-projects orchestrator chooses an existing project for each addition', async () => {
  const { hub, adapter, server } = await boot();
  await hub.launch('fake', { cwd: shop });
  hub.addTask('site', 'Deploy'), hub.addTask('nowhere', 'Dream');
  const { ticket } = await lead(hub, adapter), c = await Client.connect({ port: server.port, token: ticket });
  open.push(async () => c.close());
  assert.deepEqual((await c.call('list_tasks')).projects.sort(), ['nowhere', 'shop', 'site']);
  await assert.rejects(c.call('create_subtask', { project: 'nowhere', task: 'Dream', title: 'Fly' }), /no folder yet/);
  await hub.addProject(site, false);
  await assert.rejects(c.call('create_task', { task: 'Deploy' }), /Choose a project/);
  await assert.rejects(c.call('create_task', { project: 'typo', task: 'Deploy' }), /Choose a project/);
  await c.call('create_task', { project: 'shop', task: 'Deploy' });
  await c.call('create_subtask', { project: 'site', task: 'Deploy', title: 'Check DNS', description: 'say the DNS is right' });
  assert.deepEqual((await c.call('list_tasks', { project: 'shop' })).tasks, [{ project: 'shop', task: 'Deploy', prefix: 'DP', description: '', subtasks: [] }]);
  const step = async () => { const [s] = (await c.call('list_tasks', { project: 'site' })).tasks[0].subtasks; return [s.code, s.title, s.status]; };
  assert.deepEqual(await step(), ['DP-01', 'Check DNS', 'todo']);
  await c.call('start_next', { id: 'DP-01' });
  await settle();
  assert.deepEqual(await step(), ['DP-01', 'Check DNS', 'review'], 'an orchestrator starts it by its code, and the same card goes on');
  assert.equal([...hub.sessions.values()].find((s) => s.name === 'Check DNS')!.said, 'the DNS is right');
  hub.set({ planTasks: false });
  await assert.rejects(c.call('create_task', { project: 'site', task: 'Release' }), /switched off dashboard/);
});

test('mcp: the tools work through the program that the agent starts, also after the app was restarted', async () => {
  const store = new Store(path.join(dir, 'b.db')), world = new FakeProvider(), first = await boot({ store, world });
  await first.hub.launch('fake', { cwd: shop, prompt: 'hello', name: 'Worker' });
  await lead(first.hub, first.adapter, 'shop');
  const { command, args, env } = first.adapter.given!.tools!;
  const mcp = new Mcp({ name: 'test', version: '1' });
  await mcp.connect(new StdioClientTransport({ command, args, env }));
  open.push(() => mcp.close());
  assert.deepEqual((await mcp.listTools()).tools.map((t) => t.name), ['list_agents', 'read_agent', 'send_prompt', 'answer_question', 'interrupt_agent', 'start_agent', 'start_next', 'wait_for_agents', 'report_project', 'list_tasks', 'create_task', 'create_subtask']);
  const call = async (name: string, a: object = {}) => { const r = await mcp.callTool({ name, arguments: a as any }); const { text } = (r.content as any)[0]; return { failed: !!r.isError, text: text as string }; };
  const { agents } = JSON.parse((await call('list_agents')).text);
  assert.equal(agents[0].name, 'Worker');
  assert.equal((await call('create_task', { project: 'site', task: 'Release' })).failed, true);
  await call('create_task', { task: 'Release' });
  const { id } = JSON.parse((await call('create_subtask', { task: 'Release', title: 'Test' })).text);
  await call('send_prompt', { id: agents[0].id, text: 'say done' });
  assert.equal(JSON.parse((await call('read_agent', { id: agents[0].id, messages: 1 })).text).messages[0].text, 'done');
  assert.deepEqual(await call('send_prompt', { id: 'nobody', text: 'x' }), { failed: true, text: 'There is no agent "nobody". Use an id from list_agents.' });
  assert.equal((await call('send_prompt', { id: agents[0].id })).failed, true);
  first.hub.setBrief('project:shop', { body: { headline: 'x', status: 'x', watch: [], next: [], story: ['It began.'] }, madeAt: 1, by: 'x' });
  await call('report_project', { headline: 'All done', status: 'The worker is done.' });
  assert.deepEqual(first.hub.briefs.get('project:shop')!.body, { headline: 'All done', status: 'The worker is done.', watch: [], next: [], story: ['It began.'] }, 'a report does not rewrite the past');
  await first.hub.send(first.hub.sessions.keys().next().value!, 'hang');
  const wait = call('wait_for_agents', { minutes: 0.05 });
  await settle();
  await first.stop();
  open.splice(open.indexOf(first.stop), 1);
  assert.match((await call('list_agents')).text, /not running, so its agents cannot be reached/);
  await boot({ store, world });
  // The scripted agent stops with the app, and that is what the wait reports.
  assert.deepEqual([(await wait).failed, JSON.parse((await wait).text).stopped], [false, 'None of them is working.'], 'a wait survives a restart of the app');
  assert.equal(JSON.parse((await call('list_agents')).text).agents[0].name, 'Worker');
  assert.equal(JSON.parse((await call('list_tasks')).text).tasks[0].subtasks[0].id, id);
});

test('mcp: an agent that starts after an upgrade deleted the Node of the app gets one that is there', async (t) => {
  const own = process.execPath, { hub, adapter } = await boot();
  t.after(() => { process.execPath = own; });
  await lead(hub, adapter);
  assert.equal(adapter.given!.tools!.command, own);
  process.execPath = '/nowhere/Cellar/node/1.0.0/bin/node';
  await lead(hub, adapter);
  assert.equal(adapter.given!.tools!.command, 'node');
});
