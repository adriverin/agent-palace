import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, afterEach, test } from 'node:test';
import WebSocket from 'ws';
import { FakeAdapter, FakeProvider } from '@acc/core/testing';
import { Client, Hub, serve, Store, type Change } from '../src/index.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-test-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
let n = 0;

/** A database and a provider that both outlive the daemon, as in real life. */
function world() {
  const file = path.join(dir, `${++n}.db`), provider = new FakeProvider();
  return async () => {
    const store = new Store(file), adapter = new FakeAdapter('fake', provider), hub = new Hub(store, [adapter]);
    await hub.start();
    return { store, adapter, hub, kinds: () => [...hub.inbox.values()].map((i) => i.kind), stop: async () => (await hub.stop(), store.close()) };
  };
}

test('restart: metadata is kept, and state is reported again rather than remembered', async () => {
  const boot = world();
  const a = await boot();
  const key = await a.hub.launch('fake', { cwd: dir, prompt: 'run make deploy', task: 'Ship it', project: 'Site' });
  a.hub.edit(key, { name: 'Deployer' });
  const before = a.hub.sessions.get(key)!;
  assert.equal(before.execution, 'waiting_permission');
  await a.stop();

  const b = await boot();
  const now = b.hub.sessions.get(key)!;
  for (const f of ['name', 'task', 'project', 'cwd', 'origin', 'createdAt', 'model'] as const) assert.equal(now[f], before[f], f);
  assert.equal(now.execution, 'waiting_permission', 'the provider still has it');
  assert.deepEqual(b.kinds(), ['permission']);
  await b.hub.respond(key, now.requests[0]!.id, { type: 'decision', decision: 'allow' });
  assert.equal(b.store.decisions()[0].detail, 'make deploy');
  await b.stop();
});

test('restart: a session that ended with the app is unknown, not "working"', async () => {
  const boot = world();
  const a = await boot();
  const key = await a.hub.launch('fake', { cwd: dir, prompt: 'hang' });
  assert.equal(a.hub.sessions.get(key)!.execution, 'working');
  const id = a.hub.sessions.get(key)!.nativeId;
  a.store.close(); // as when the process is killed: no goodbye
  const b = await (async () => {
    const world2 = new FakeProvider(); // the agent process died too
    world2.sessions.set(id, { cwd: dir, history: [], running: false, pending: null });
    const store = new Store(path.join(dir, `${n}.db`)), hub = new Hub(store, [new FakeAdapter('fake', world2)]);
    await hub.start();
    return { hub, store };
  })();
  const s = b.hub.sessions.get(key)!;
  assert.deepEqual([s.connection, s.execution], ['stored', 'unknown']);
  assert.deepEqual([...b.hub.inbox.values()].map((i) => i.title), ['Interrupted when the app stopped']);
  await assert.rejects(b.hub.send(key, 'continue'), { code: 'needs_confirmation' });
  await b.hub.send(key, 'continue', true);
  assert.equal(b.hub.sessions.get(key)!.execution, 'idle');
  assert.ok(![...b.hub.inbox.values()].some((i) => i.kind === 'attention'), 'continuing clears the notice');
  b.store.close();
});

test('restart: an agent that decided about routine steps itself still does', async () => {
  const boot = world(), a = await boot();
  const key = await a.hub.launch('fake', { cwd: dir, prompt: 'run one' }), id = key.split('/')[1]!;
  assert.equal(a.hub.sessions.get(key)!.requests.length, 1);
  await a.hub.setApprovals(key, 'automatic');
  assert.equal(a.hub.sessions.get(key)!.requests.length, 1, 'what it asked already still waits');
  await a.hub.respond(key, a.hub.sessions.get(key)!.requests[0]!.id, { type: 'decision', decision: 'allow' });
  await a.hub.send(key, 'run two');
  assert.deepEqual([a.hub.sessions.get(key)!.requests.length, a.hub.sessions.get(key)!.execution], [0, 'idle']);
  await a.adapter.release(id);
  await a.stop();

  const b = await boot();
  await b.adapter.release(id);
  await b.hub.send(key, 'run three');
  assert.equal(b.adapter.given!.approvals, 'automatic');
  assert.equal(b.hub.sessions.get(key)!.requests.length, 0);
  await b.adapter.release(id);
  await b.hub.setApprovals(key, 'ask'); // while it does not run
  await b.hub.attach(key);
  assert.equal(b.adapter.given!.approvals, 'ask');
  await b.stop();

  const codex = new FakeAdapter('codex', new FakeProvider(), 'codex'), hub = new Hub(new Store(':memory:'), [codex]);
  await hub.start();
  await assert.rejects(hub.launch('codex', { cwd: dir, approvals: 'automatic' }), /by its own settings/);
  await assert.rejects(hub.setApprovals(await hub.launch('codex', { cwd: dir }), 'automatic'), /by its own settings/);
  await hub.stop();
});

test('restart: unread results survive, answered and dismissed ones do not return', async () => {
  const boot = world();
  const a = await boot();
  const one = await a.hub.launch('fake', { cwd: dir, prompt: 'hello' });
  const two = await a.hub.launch('fake', { cwd: dir, prompt: 'ask' });
  assert.deepEqual(a.kinds(), ['finished', 'question']);
  a.hub.dismiss([...a.hub.inbox.keys()][0]!);
  await a.stop();
  const b = await boot();
  assert.deepEqual(b.kinds(), ['question']);
  await b.hub.send(two, 'tabs');
  assert.deepEqual(b.kinds(), ['finished']);
  assert.equal(b.hub.sessions.get(one)!.taskState, 'needs_review');
  await b.stop();
});

test('marked as done: what the last turn left open is closed and stays closed, and what still waits for an answer stays', async () => {
  const boot = world(), a = await boot(), open = (d: typeof a) => [...d.hub.inbox.values()].map((i) => `${d.hub.sessions.get(i.sessionKey)!.prompt || 'terminal'}: ${i.kind}`);
  const [failed, ...others] = [await a.hub.launch('fake', { cwd: dir, prompt: 'fail' }), await a.hub.launch('fake', { cwd: dir, prompt: 'ask' }), await a.hub.launch('fake', { cwd: dir, prompt: 'run make' }), await a.hub.launch('fake', { cwd: dir, prompt: 'choose' })] as [string, ...string[]];
  // One that is held up in a terminal: it has no request to answer here, but it does wait.
  a.adapter.emit('t', { kind: 'info', info: { cwd: dir } });
  a.adapter.emit('t', { kind: 'connection', connection: 'live' });
  a.adapter.emit('t', { kind: 'execution', execution: 'waiting_permission' });
  assert.deepEqual(open(a), ['fail: failed', 'ask: question', 'run make: permission', 'choose: question', 'terminal: attention']);
  const left = [...a.hub.inbox.values()][0]!;
  for (const key of [failed, ...others, 'fake/t']) a.hub.edit(key, { taskState: 'done' });
  assert.deepEqual(open(a), ['run make: permission', 'choose: question', 'terminal: attention']);
  assert.throws(() => a.hub.dismiss([...a.hub.inbox.keys()][0]!), /waiting for this/);
  // As Codex does it: the turn has a name, and is reported again when the app is back.
  const id = a.hub.sessions.get(others[0]!)!.nativeId, turn = { kind: 'turn_ended', outcome: 'failed', error: 'Usage limit reached.', turnId: 't1' } as const;
  a.adapter.emit(id, { kind: 'execution', execution: 'working' });
  a.adapter.emit(id, turn);
  a.adapter.emit(id, { kind: 'execution', execution: 'idle' });
  assert.ok(open(a).includes('ask: failed'));
  a.hub.edit(others[0]!, { taskState: 'done' });
  assert.ok(!open(a).includes('ask: failed'));
  // Marked as done by an earlier version, which left it open.
  a.store.openItem(left);
  await a.stop();

  const b = await boot();
  b.adapter.emit(id, turn);
  assert.deepEqual([failed, others[0]!].map((k) => { const s = b.hub.sessions.get(k)!; return [s.connection, s.execution, s.taskState]; }), [['live', 'failed', 'done'], ['live', 'failed', 'done']]);
  assert.deepEqual(open(b).toSorted(), ['choose: question', 'run make: permission']);
  // Asked again, it is at work again, and what comes of that is news.
  await b.hub.send(failed, 'hang');
  assert.deepEqual([b.hub.sessions.get(failed)!.execution, b.hub.sessions.get(failed)!.taskState], ['working', 'active']);
  await b.hub.interrupt(failed);
  await b.hub.send(failed, 'fail');
  assert.ok(open(b).includes('fail: failed'));
  await b.stop();
});

test('commands refuse what makes no sense', async () => {
  const a = await world()();
  await assert.rejects(a.hub.launch('fake', { cwd: '/does/not/exist' }), /Not a folder/);
  await assert.rejects(a.hub.launch('nope', { cwd: dir }), /no agent provider/);
  const key = await a.hub.launch('fake', { cwd: dir, prompt: 'run x' });
  const item = [...a.hub.inbox.values()][0]!;
  assert.throws(() => a.hub.dismiss(item.key), /waiting for this/);
  assert.throws(() => a.hub.forget(key), /still running/);
  await assert.rejects(a.hub.respond(key, 'other', { type: 'decision', decision: 'allow' }), /no longer open/);
  await a.hub.release(key);
  a.hub.forget(key);
  assert.equal(a.hub.sessions.size + a.hub.inbox.size, 0);
  assert.equal(a.store.load().sessions.length, 0);
  await a.stop();
});

test('a prompt that the provider has not stored yet is part of the conversation', async () => {
  const a = await world()();
  const key = await a.hub.launch('fake', { cwd: dir, prompt: 'hang' });
  a.adapter.history = async () => [];
  assert.deepEqual((await a.hub.history(key)).map((h) => h.text), ['hang', 'npm test']);
  assert.deepEqual((await a.hub.history(key, 1)).map((h) => h.text), ['npm test']);
  await a.stop();
});

test('one adapter failing to start leaves the others working', async () => {
  const broken = new FakeAdapter('broken');
  broken.start = async () => {
    throw new Error('not installed');
  };
  const hub = new Hub(new Store(':memory:'), [broken, new FakeAdapter('fake')]);
  await hub.start();
  assert.equal(hub.health.get('broken')!.ok, false);
  await hub.launch('fake', { cwd: dir, prompt: 'hello' });
});

test('the database is private to the user', () => {
  assert.equal(fs.statSync(path.join(dir, '1.db')).mode & 0o777, 0o600);
});

const servers: { close: () => Promise<unknown> }[] = [];
// Also after a failed test: an open server would keep the run from ending.
afterEach(async () => void (await Promise.all(servers.splice(0).map((s) => s.close()))));
async function served(web?: string) {
  const hub = new Hub(new Store(':memory:'), [new FakeAdapter('fake')]);
  const server = await serve(hub, { port: 0, token: 'secret', ...(web ? { web } : {}) });
  servers.push(server);
  await hub.start();
  server.ready();
  return { hub, server };
}

test('server: refuses a missing or wrong token, foreign pages and foreign host names', async () => {
  const { server } = await served();
  const status = (headers: Record<string, string>) =>
    new Promise<number>((res) => {
      const ws = new WebSocket(`ws://127.0.0.1:${server.port}/ws`, { headers });
      ws.on('open', () => (ws.close(), res(101)));
      ws.on('unexpected-response', (_req: http.ClientRequest, r: http.IncomingMessage) => res(r.statusCode!));
      ws.on('error', () => {});
    });
  const authorization = 'Bearer secret';
  assert.equal(await status({ authorization }), 101);
  assert.equal(await status({}), 401);
  assert.equal(await status({ authorization: 'Bearer secreT' }), 401);
  assert.equal(await status({ authorization, origin: 'https://evil.example' }), 401);
  assert.equal(await status({ authorization, host: `evil.example:${server.port}` }), 401);
});

test('server: launch, watch, approve and see it finish', async () => {
  const { server } = await served();
  const c = await Client.connect({ port: server.port, token: 'secret' });
  const changes: Change[] = [];
  c.onChange = (x) => changes.push(x);
  const { key } = await c.call('launch', { adapter: 'fake', cwd: dir });
  await c.call('watch', { key });
  await c.call('send', { key, text: 'run make' });
  const { inbox } = await c.call('snapshot');
  assert.equal(inbox[0].request.command, 'make');
  await c.call('respond', { key, requestId: inbox[0].request.id, answer: { type: 'decision', decision: 'allow' } });
  assert.ok(changes.some((x) => x.type === 'inbox_closed' && x.reason === 'resolved'));
  assert.ok(changes.some((x) => x.type === 'event' && x.event.kind === 'message' && x.event.text === 'done'));
  assert.deepEqual((await c.call('history', { key })).map((h: any) => h.text), ['run make', 'make', 'done']);
  await assert.rejects(c.call('nothing'), { code: 'bad_request' });
  await assert.rejects(c.call('constructor'), { code: 'bad_request' });
  await assert.rejects(c.call('respond', { key, requestId: 'x', answer: { type: 'decision', decision: 'always' } }), { code: 'bad_request' });
});

test('server: a browser signs in with a code that works once, and only from our own page', async () => {
  const web = fs.mkdtempSync(path.join(dir, 'web-'));
  fs.writeFileSync(path.join(web, 'index.html'), '<p>hi');
  const { server } = await served(web);
  const at = `http://127.0.0.1:${server.port}`;
  const c = await Client.connect({ port: server.port, token: 'secret' });
  const code = async () => new URL((await c.call('login_link')).url).hash.slice('#login='.length);
  const login = (body: object, origin: string) => fetch(`${at}/login`, { method: 'POST', body: JSON.stringify(body), headers: { origin } });
  const one = await code();
  assert.equal((await login({ code: one }, 'https://evil.example')).status, 403);
  assert.deepEqual(await (await login({ code: one }, at)).json(), { token: 'secret' });
  assert.equal((await login({ code: one }, at)).status, 401, 'used up');
  assert.equal((await login({ code: 'guess' }, at)).status, 401);
  assert.equal((await login({}, at)).status, 401);
  const ws = new WebSocket(`ws://127.0.0.1:${server.port}/ws`, ['acc', 'secret'], { origin: at });
  await new Promise((r, j) => ws.once('open', r).once('error', j));
  assert.equal(ws.protocol, 'acc', 'the token is not echoed');
  ws.close();
  const home = await fetch(at);
  assert.equal(await home.text(), '<p>hi');
  assert.match(home.headers.get('content-security-policy')!, /default-src 'none'/);
  for (const p of ['/../package.json', '/%2e%2e/package.json', '/index.html', '/app.js']) assert.notEqual((await fetch(at + p)).status, 200, p);
});

test('folder suggestions', async () => {
  const a = await world()();
  for (const f of ['Alpha', 'alps', 'beta', '.hidden']) fs.mkdirSync(path.join(dir, 'pick', f), { recursive: true });
  const names = (typed: string) => a.hub.folders(path.join(dir, 'pick') + typed).map((p) => path.basename(p));
  assert.deepEqual(names('/'), ['Alpha', 'alps', 'beta']);
  assert.deepEqual(names('/al'), ['Alpha', 'alps']);
  assert.deepEqual(names('/.h'), ['.hidden']);
  assert.deepEqual([names('/none/x'), a.hub.folders('relative')], [[], []]);
  await a.stop();
});
