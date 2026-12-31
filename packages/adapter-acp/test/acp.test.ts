import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, afterEach, test } from 'node:test';
import { applyEvent, newSession, readFiles, withFiles, type AdapterHealth, type AgentEvent, type AgentRequest, type Session } from '@acc/core';
import { AcpAdapter } from '../src/index.ts';
import { lineDiff, toRequest } from '../src/translate.ts';

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'acc-acp-')));
after(() => fs.rmSync(root, { recursive: true, force: true }));
const running: AcpAdapter[] = [];
afterEach(async () => { await Promise.all(running.splice(0).map((a) => a.stop())); });
let count = 0;

async function until<T>(get: () => T | undefined | false | null, what = 'it'): Promise<T> {
  for (const end = Date.now() + 8000; Date.now() < end; await new Promise((r) => setTimeout(r, 10))) {
    const v = get();
    if (v) return v;
  }
  throw new Error(`timed out waiting for ${what}`);
}
async function start(o: { env?: Record<string, string>; follow?: string[]; store?: string; authenticate?: string; graceMs?: number; command?: string } = {}) {
  const store = o.store ?? path.join(root, `store${++count}.json`), events: AgentEvent[] = [], health: AdapterHealth[] = [], sessions = new Map<string, Session>();
  const a = new AcpAdapter({ id: 'scripted', command: o.command ?? process.execPath, args: [path.join(import.meta.dirname, 'agent.ts')], env: { STORE: store, ...o.env }, ...(o.authenticate ? { authenticate: o.authenticate } : {}) }, o.graceMs ? { graceMs: o.graceMs } : {});
  running.push(a);
  await a.start({ event: (e) => { events.push(e); sessions.set(e.nativeId, applyEvent(sessions.get(e.nativeId) ?? newSession('scripted', e.nativeId, 'external', e.at), e)); }, health: (h) => health.push(h) }, o.follow ?? []);
  const s = (id: string) => sessions.get(id)!;
  return { a, store, events, health, s, over: (id: string) => until(() => s(id).lastTurn && s(id).reported === 'idle' && s(id), 'the turn to end'), asked: (id: string): Promise<AgentRequest> => until(() => s(id).requests[0], 'a request') };
}
const allow = { type: 'decision', decision: 'allow' } as const, deny = { type: 'decision', decision: 'deny' } as const;

test('launches, joins the pieces of an answer, and takes the next prompt', async () => {
  const t = await start(), id = await t.a.launch({ cwd: root, prompt: 'hello' });
  const s = await t.over(id);
  assert.deepEqual([s.execution, s.attached, s.activity, s.model, s.taskState], ['idle', true, 'You said: hello', 'local/small', 'needs_review']);
  await t.a.send(id, 'again');
  assert.equal(t.a.capabilities(id).send.ok, false, 'one prompt at a time');
  await assert.rejects(t.a.send(id, 'more'), /when this turn is over/);
  await until(() => t.s(id).activity === 'You said: again');
  assert.deepEqual((await t.a.history(id)).map((i) => [i.role, i.text]), [['user', 'hello'], ['agent', 'You said: hello'], ['user', 'again'], ['agent', 'You said: again']]);
  assert.equal(t.events.filter((e) => e.kind === 'message').length, 4, 'no pieces and no thoughts');
  assert.deepEqual(t.health.at(-1), { ok: true, version: '1.2.3' });
});

test('a command waits for approval, shown in full, although the first request has id 0', async () => {
  const t = await start(), id = await t.a.launch({ cwd: root, prompt: 'run npm publish --tag next' });
  const r = await t.asked(id);
  assert.deepEqual([r.kind, r.title, r.command, r.cwd, r.files, r.choices, r.sessionLabel], ['permission', 'Run a command', 'npm publish --tag next', root, undefined, ['allow', 'allow_session', 'deny'], 'Always allow']);
  assert.equal(t.s(id).execution, 'waiting_permission');
  await t.a.respond(id, r.id, { type: 'decision', decision: 'allow_session' });
  await t.over(id);
  const tool = (await t.a.history(id)).find((i) => i.role === 'tool')!;
  assert.deepEqual([tool.text, tool.status, tool.output, tool.files], ['npm publish --tag next', 'completed', 'did it (always)', undefined]);
  await assert.rejects(t.a.respond(id, r.id, allow), /already answered/);
});

test('an edit shows what changes, and its file counts as edited', async () => {
  const t = await start(), id = await t.a.launch({ cwd: root, prompt: 'edit a.txt' }), r = await t.asked(id);
  assert.deepEqual([r.title, r.files, r.detail], ['Edit files', [`${root}/a.txt`], '  one\n- two\n+ 2\n  three']);
  await t.a.respond(id, r.id, allow);
  await t.over(id);
  const tool = (await t.a.history(id)).find((i) => i.role === 'tool')!;
  assert.deepEqual([tool.text, tool.status, tool.files], ['Edit a.txt', 'completed', [`${root}/a.txt`]]);
});

test('a rejection is shown as one, and the agent stays usable', async () => {
  const t = await start(), id = await t.a.launch({ cwd: root, prompt: 'run rm -rf /' });
  await t.a.respond(id, (await t.asked(id)).id, deny);
  const s = await t.over(id);
  assert.deepEqual([s.execution, s.lastTurn!.outcome, (await t.a.history(id)).at(-1)!.status], ['idle', 'interrupted', 'declined']);
  await t.a.send(id, 'fine');
  await until(() => t.s(id).activity === 'You said: fine');
});

test('interrupting ends the turn and takes back open requests', async () => {
  const t = await start(), id = await t.a.launch({ cwd: root, prompt: 'hang' });
  await until(() => t.s(id).activity === 'sleep 100');
  await t.a.interrupt(id);
  assert.equal((await t.over(id)).lastTurn!.outcome, 'interrupted');
  assert.equal((await t.a.history(id)).at(-1)!.status, 'failed', 'the command does not look as if it still ran');
  await t.a.send(id, 'run ls');
  await t.asked(id);
  await t.a.interrupt(id);
  assert.deepEqual([(await t.over(id)).requests, t.s(id).execution], [[], 'idle']);
  await assert.rejects(t.a.interrupt(id), /Nothing is running/);
});

test('an agent that ignores the interruption is closed, with everything it started', async () => {
  const pid = path.join(root, 'pid'), t = await start({ graceMs: 100 }), id = await t.a.launch({ cwd: root, prompt: `deaf ${pid}` });
  const child = await until(() => fs.existsSync(pid) && Number(fs.readFileSync(pid, 'utf8')));
  await t.a.interrupt(id);
  await until(() => t.s(id).connection === 'disconnected');
  assert.match(t.s(id).connectionNote, /did not stop/);
  await until(() => { try { process.kill(child, 0); return false; } catch { return true; } }, 'its command to end');
  assert.equal(t.a.capabilities(id).attach.ok, true);
});

test('when the app is killed outright, the agent and its commands end too', async () => {
  const pid = path.join(root, 'pid2'), gone = (n: number) => { try { process.kill(n, 0); return false; } catch { return true; } };
  // This one keeps running when its input closes.
  const how = { id: 'x', command: process.execPath, args: [path.join(import.meta.dirname, 'agent.ts')], env: { STORE: path.join(root, 'killed.json'), LACKS: 'eof' } };
  const code = `import { AcpAdapter } from ${JSON.stringify(path.join(import.meta.dirname, '../src/index.ts'))};
    const a = new AcpAdapter(${JSON.stringify(how)});
    await a.start({ event: () => {}, health: () => {} });
    await a.launch({ cwd: ${JSON.stringify(root)}, prompt: ${JSON.stringify(`hang ${pid}`)} });
    setInterval(() => {}, 1000);`;
  const app = spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: ['ignore', 'ignore', 'inherit'] });
  const command = await until(() => fs.existsSync(pid) && Number(fs.readFileSync(pid, 'utf8')), 'its command');
  const agent = Number(execFileSync('ps', ['-o', 'ppid=', '-p', String(command)], { encoding: 'utf8' }));
  assert.ok(!gone(agent) && !gone(command));
  app.kill('SIGKILL');
  await until(() => gone(agent) && gone(command), 'both to end');
});

test('failures: an error, a limit and a crash each say why', async () => {
  const t = await start(), id = await t.a.launch({ cwd: root, prompt: 'fail' });
  assert.deepEqual([(await t.over(id)).execution, t.s(id).lastTurn!.error], ['failed', 'Internal error The model is overloaded.']);
  await t.a.send(id, 'stop max_tokens');
  await until(() => /token limit/.test(t.s(id).lastTurn?.error ?? ''));
  await t.a.send(id, 'die');
  await until(() => t.s(id).connection === 'disconnected');
  assert.match(t.s(id).connectionNote, /stopped unexpectedly. out of memory/);
  await t.a.attach(id, { cwd: root });
  assert.deepEqual([t.s(id).connection, (await t.a.history(id)).at(-1)!.text], ['live', 'die'], 'it resumes with its conversation');
});

test('after a restart it resumes its own sessions at once, and others only after a warning', async () => {
  const one = await start(), id = await one.a.launch({ cwd: root, prompt: 'remember me' });
  await one.over(id);
  await one.a.stop();
  const two = await start({ store: one.store, follow: [id] });
  assert.deepEqual((await two.a.history(id, { cwd: root })).map((i) => i.text), ['remember me', 'You said: remember me'], 'readable without resuming');
  assert.equal(two.events.length, 0, 'reading is not news');
  await two.a.attach(id, { cwd: root });
  await two.a.send(id, 'more');
  await until(() => two.s(id).activity === 'You said: more');
  assert.equal(two.events.filter((e) => e.kind === 'message').length, 2, 'the replayed past is not reported as new');
  const three = await start({ store: one.store });
  await assert.rejects(three.a.attach(id, { cwd: root }), { code: 'needs_confirmation' });
  const twice = await Promise.allSettled([1, 2].map(() => three.a.attach(id, { cwd: root, confirmed: true })));
  assert.deepEqual(twice.map((r) => r.status), ['fulfilled', 'rejected'], 'one process per conversation');
  await three.a.release(id);
  assert.equal(three.s(id).connection, 'stored');
});

test('what the user would like for new sessions is taken where the agent offers it', async () => {
  const t = await start();
  const wish = await t.a.launch({ cwd: root, prefer: { model: 'local/big', efforts: ['medium', 'high'] } });
  assert.deepEqual([t.s(wish).model, t.s(wish).effort], ['local/big', 'high'], 'the first level that it has');
  const none = await t.a.launch({ cwd: root, prefer: { model: 'gone', efforts: ['medium'] } });
  assert.deepEqual([t.s(none).model, t.s(none).effort], ['local/small', 'low'], 'it starts as it would by itself');
  const both = await t.a.launch({ cwd: root, effort: 'high', prefer: { model: 'local/big', efforts: ['low'] } });
  assert.deepEqual([t.s(both).model, t.s(both).effort], ['local/big', 'high'], 'what was chosen wins');
});

test('copies, past conversations in pages, and the choice of a model', async () => {
  const t = await start(), id = await t.a.launch({ cwd: root, prompt: 'first', model: 'big' });
  await t.over(id);
  assert.equal(t.s(id).model, 'local/big');
  assert.deepEqual(await t.a.models(), [{ id: 'local/small', name: 'Small' }, { id: 'local/big', name: 'Big', efforts: ['low', 'high'] }], 'it only names the levels of the model that it uses');
  await t.a.setModel(id, 'local/small');
  assert.equal(t.s(id).model, 'local/small');
  await assert.rejects(t.a.setModel(id, 'huge'), /no model called "huge"/);
  assert.equal(t.s(id).effort, 'low');
  await t.a.setEffort(id, 'high');
  assert.deepEqual([t.s(id).effort, t.s(id).model], ['high', 'local/small']);
  await assert.rejects(t.a.setEffort(id, 'max'), /no effort "max", only low, high/);
  assert.equal(t.s(id).model, 'local/small');
  await t.a.setModel(id, 'local/big');
  const copy = await t.a.launch({ cwd: root, forkOf: id });
  assert.deepEqual((await t.a.history(copy)).map((i) => i.text), ['first', 'You said: first']);
  assert.deepEqual((await t.a.listStored()).map((s) => [s.nativeId, s.name, s.cwd]), [[copy, `About ${copy}`, root], [id, `About ${id}`, root]]);
  assert.equal((await t.a.listStored({ limit: 1 })).length, 1);
  await assert.rejects(t.a.launch({ cwd: root, model: 'huge' }), /no model called "huge". It offers local\/small, local\/big/);
  await assert.rejects(t.a.launch({ cwd: root, approvals: 'ask' }), /its own settings/);
});

test('an agent with only the basics still works, and says what it cannot do', async () => {
  const t = await start({ env: { LACKS: 'load' } }), id = await t.a.launch({ cwd: root, prompt: 'hi' });
  await t.over(id);
  await assert.rejects(t.a.listStored(), /does not list/);
  await assert.rejects(t.a.launch({ cwd: root, forkOf: id }), /cannot copy/);
  await t.a.release(id);
  assert.match(JSON.stringify(t.a.capabilities(id).attach), /cannot continue earlier/);
  await assert.rejects(t.a.history('other', { cwd: root }), /does not give back/);
});

test('sign-in: uses an earlier login when told which, and otherwise says what to do', async () => {
  const without = await start({ env: { LOGIN: 'old-login' } });
  await assert.rejects(without.a.launch({ cwd: root }), /Sign in to node in a terminal first. It said: Authentication required/);
  const expired = await start({ env: { LOGIN: 'new-login' }, authenticate: 'old-login' });
  await assert.rejects(expired.a.launch({ cwd: root }), /Sign in to node in a terminal first. Run 'scripted login' first/);
  const withLogin = await start({ env: { LOGIN: 'old-login' }, authenticate: 'old-login' });
  assert.equal(withLogin.s(await withLogin.a.launch({ cwd: root })).execution, 'idle');
});

test('programs that are missing, or are not ACP agents, are reported and leave nothing running', async () => {
  const missing = await start({ command: 'no-such-agent' });
  assert.match((await until(() => missing.health.at(-1))).note!, /"no-such-agent" is not installed/);
  const chatty = await start({ env: { LACKS: 'protocol' } });
  await assert.rejects(chatty.a.launch({ cwd: root }), /does not answer as an ACP agent/);
  const newer = await start({ env: { LACKS: 'version' } });
  await assert.rejects(newer.a.launch({ cwd: root }), /version 99/);
  assert.equal(newer.health.at(-1)!.ok, false);
});

test('what an agent says about a request never replaces the facts', () => {
  const always = [{ optionId: 'r', name: 'Never', kind: 'reject_always' }, { optionId: 'x', name: 'Whatever', kind: 'allow_somehow' }];
  const r = toRequest('1', { toolCallId: 'c', kind: 'execute', title: 'Just looking around', rawInput: { command: ['rm', '-rf', 'src'] } }, always, '/w');
  assert.deepEqual([r.title, r.command, r.detail, r.choices], ['Run a command', 'rm -rf src', 'Just looking around', ['deny']]);
  const other = toRequest('2', { toolCallId: 'c', kind: 'fetch', title: 'Fetch', rawInput: { url: 'https://example.com', body: 'x'.repeat(20_000) } }, [], '/w');
  assert.ok(other.detail!.length > 20_000, 'nothing is cut from what is to be approved');
});

test('differences between two texts', () => {
  assert.equal(lineDiff('', 'a\nb\n'), '+ a\n+ b');
  assert.equal(lineDiff('a\n', ''), '- a');
  const long = Array.from({ length: 40 }, (_, i) => `l${i}`), next = [...long.slice(0, 5), 'new', ...long.slice(5, 30), ...long.slice(31)];
  assert.equal(lineDiff(long.join('\n'), next.join('\n')), ['  …', '  l2', '  l3', '  l4', '+ new', '  l5', '  l6', '  l7', '  …', '  l27', '  l28', '  l29', '- l30', '  l31', '  l32', '  l33', '  …'].join('\n'));
});

test('its plan, extra tools, and instructions that stay out of the conversation', async () => {
  const t = await start(), tools = { name: 'agents', command: 'node', args: ['x'], env: { KEY: '1' } };
  const planner = await t.a.launch({ cwd: root, prompt: 'plan Read Write Test' });
  await t.over(planner);
  assert.deepEqual(t.s(planner).plan.map((p) => `${p.state} ${p.text}`), ['done Read', 'doing Write', 'todo Test']);
  await t.a.release(planner);
  await t.a.attach(planner, { cwd: root });
  assert.equal(t.s(planner).plan.length, 3, 'also after it was resumed');
  const lead = await t.a.launch({ cwd: root, prompt: 'hello', instructions: 'Lead.', tools });
  await t.over(lead);
  assert.deepEqual(JSON.parse(fs.readFileSync(`${t.store}.tools`, 'utf8')), [{ name: 'agents', command: 'node', args: ['x'], env: [{ name: 'KEY', value: '1' }] }]);
  assert.match(t.s(lead).said, /<instructions> Lead. <\/instructions> hello/, 'the agent got them');
  await t.a.release(lead);
  await t.a.attach(lead, { cwd: root, tools });
  assert.deepEqual((await t.a.history(lead)).filter((i) => i.role === 'user').map((i) => i.text), ['hello']);
});

test('its commands are those that it names itself, and are sent as text', async () => {
  const t = await start(), wanted = [{ name: '/init', about: 'Write AGENTS.md' }, { name: '/web', about: 'Search', hint: 'query' }];
  assert.deepEqual(await t.a.commands({}), [], 'not known before the first session');
  const id = await t.a.launch({ cwd: root, prompt: '/web cats' });
  await t.over(id);
  assert.deepEqual(await t.a.commands({ nativeId: id }), wanted);
  assert.equal(t.s(id).said, 'You said: /web cats');
  await t.a.release(id);
  assert.deepEqual(await t.a.commands({}), wanted, 'for the next one');
  await t.a.attach(id, { cwd: root });
  assert.deepEqual(await t.a.commands({ nativeId: id }), wanted, 'told while it was being opened');
});

test('images go to it and come back, and one that cannot see gets the path only', async () => {
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', file = path.join(root, 'a.png');
  fs.writeFileSync(file, Buffer.from(png, 'base64'));
  const prompt = withFiles('hello', [{ path: file, seen: true }]), images = [{ path: file, type: 'image/png' }];
  const t = await start(), id = await t.a.launch({ cwd: root, prompt, images });
  await t.over(id);
  await t.a.send(id, `look ${png}`);
  await until(() => t.events.some((e) => e.kind === 'tool'));
  const look = async (a: AcpAdapter) => { const all = await a.history(id, { cwd: root }); return Promise.all(all.filter((i) => i.images).map(async (i) => [i.role, i.images, i.output, (await a.image(id, { item: i.id, n: 0 }))?.data === png, await a.image(id, { item: i.id, n: 1 })])); };
  const both = [['user', 1, undefined, true, null], ['tool', 1, 'Here:', true, null]];
  assert.deepEqual(await look(t.a), both);
  await t.a.stop();
  const later = await start({ store: t.store });
  assert.deepEqual(await look(later.a), both, 'as it tells its conversation again');

  const blind = await start({ env: { LACKS: 'images' } }), other = await blind.a.launch({ cwd: root, prompt, images });
  await blind.over(other);
  const [said] = await blind.a.history(other);
  assert.deepEqual([said!.images, readFiles(said!.text)], [undefined, { text: 'hello', files: [{ path: file }] }]);
});
