import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { Recorder } from '@acc/core/testing';
import type { Usage } from '@acc/core';
import type { Msg, Transport } from '@acc/core/rpc';
import { CodexAdapter } from '../src/index.ts';
import { plainCommand, toHistory } from '../src/translate.ts';

type Line = { kind: 'message'; message: Msg } | { kind: 'answer'; how: string; id: number; result: unknown } | { kind: 'interrupt' } | { kind: 'items'; items: any };
const fixture = (name: string): Line[] =>
  fs.readFileSync(path.join(import.meta.dirname, '../../../fixtures', `${name}.jsonl`), 'utf8').trim().split('\n').map((l) => JSON.parse(l));

/** The server side, in memory. Threads survive a dropped connection. */
class FakeServer {
  loaded = new Set<string>();
  threads = new Map<string, any>();
  turns = new Map<string, any>();
  sent: Msg[] = [];
  /** Replies for methods this fake does not handle itself. */
  on: Record<string, (p: any) => unknown> = {};
  up = true;
  private t: Transport | null = null;

  thread(id: string, status: any = { type: 'idle' }) {
    this.loaded.add(id);
    this.threads.set(id, { id, name: null, preview: `thread ${id}`, cwd: '/work/project', model: 'm', updatedAt: 1, status, gitInfo: null });
  }
  connect = async (): Promise<Transport> => {
    if (!this.up) throw new Error('not running');
    const t: Transport = { onMessage: () => {}, onClose: () => {}, close: () => t.onClose(), send: (m) => this.receive(t, m) };
    return (this.t = t);
  };
  push(m: Msg) {
    this.t!.onMessage(m);
  }
  drop() {
    this.t!.onClose();
  }
  private receive(t: Transport, m: Msg) {
    this.sent.push(m);
    if (!m.method || m.id === undefined) return;
    queueMicrotask(() => {
      try {
        t.onMessage({ id: m.id!, result: this.reply(m.method!, m.params) });
      } catch (e) {
        t.onMessage({ id: m.id!, error: { code: -1, message: (e as Error).message } });
      }
    });
  }
  private reply(method: string, p: any): unknown {
    if (this.on[method]) return this.on[method](p);
    const opened = () => ({ thread: this.threads.get(p.threadId), model: 'm', approvalsReviewer: 'user', approvalPolicy: 'on-request' });
    switch (method) {
      case 'initialize': return { userAgent: 'codex/0.179.0 (test)' };
      case 'thread/loaded/list': return { data: [...this.loaded] };
      case 'thread/read': return { thread: this.threads.get(p.threadId) };
      case 'thread/start': this.thread('new'); return { ...opened(), thread: this.threads.get('new') };
      case 'thread/resume': this.loaded.add(p.threadId); return opened();
      case 'thread/turns/list': return { data: this.turns.has(p.threadId) ? [this.turns.get(p.threadId)] : [] };
      case 'turn/start': return { turn: { id: 'turn-x', status: 'inProgress' } };
      default: return {};
    }
  }
  calls = (method: string) => this.sent.filter((m) => m.method === method);
}

async function setup(follow: string[] = [], prepare: (s: FakeServer) => void = () => {}) {
  const server = new FakeServer(), rec = new Recorder();
  prepare(server);
  const adapter = new CodexAdapter({ connect: server.connect, pollMs: 15, patience: 40 });
  await adapter.start(rec, follow);
  return { server, rec, adapter };
}

/** Plays a recorded session through the adapter, answering as it was answered then. */
async function replay(name: string) {
  const lines = fixture(name);
  const id = (lines[0] as any).message.params.threadId as string;
  const { server, rec, adapter } = await setup();
  server.on['thread/start'] = () => {
    server.thread(id);
    return { thread: server.threads.get(id), model: 'm', approvalsReviewer: 'user', approvalPolicy: 'untrusted' };
  };
  await adapter.launch({ cwd: '/work/project' });
  const s = () => rec.sessions.get(id)!;
  const requests: any[] = [];
  for (const l of lines) {
    if (l.kind === 'message') server.push(l.message);
    if (l.kind !== 'answer') continue;
    const [r] = s().requests;
    requests.push(r);
    await adapter.respond(id, r!.id, { type: 'decision', decision: l.how === 'deny' ? 'deny' : 'allow' });
    assert.deepEqual(server.sent.at(-1), { id: l.id, result: l.result }, 'same reply as recorded');
    await assert.rejects(adapter.respond(id, r!.id, { type: 'decision', decision: 'allow' }), /already answered/);
  }
  await adapter.stop();
  return { rec, s: s(), requests, lines };
}

test('replay: approve, reject and edit a file', async () => {
  const { rec, s, requests, lines } = await replay('codex-approvals');
  assert.deepEqual(rec.states, ['idle', 'working', 'waiting_permission', 'working', 'idle', 'working', 'waiting_permission', 'working', 'idle', 'working', 'waiting_permission', 'working', 'idle']);
  assert.deepEqual(requests.map((r) => r.command ?? r.files), ['touch approved.txt', 'touch rejected.txt', ['/work/project/notes.txt']]);
  assert.match(requests[2].detail, /hello/, 'the change itself is shown');
  assert.deepEqual(rec.opened.map((i) => i.kind), ['permission', 'finished', 'permission', 'finished', 'permission', 'finished']);
  assert.ok(rec.events.some((e) => e.kind === 'tool' && e.status === 'declined'));
  assert.equal(s.requests.length, 0);
  const history = toHistory((lines.at(-1) as any).items.data);
  assert.deepEqual(history.map((h) => h.role).join(' '), 'user tool agent user tool agent user agent tool agent');
  assert.deepEqual(history.filter((h) => h.role === 'tool').map((h) => h.status), ['completed', 'declined', 'completed']);
});

test('replay: a question in a message is waiting for input, inferred', async () => {
  const { rec, s } = await replay('codex-question');
  assert.equal(s.execution, 'waiting_input');
  assert.equal(s.evidence, 'inferred');
  assert.deepEqual(s.question?.options.map((o) => o.label), ['Tabs', 'Spaces']);
  assert.deepEqual(rec.opened.map((i) => i.kind), ['question']);
});

test('replay: an interrupted turn ends idle with nothing to do', async () => {
  const { rec, s } = await replay('codex-interrupt');
  assert.equal(s.execution, 'idle');
  assert.equal(s.lastTurn?.outcome, 'interrupted');
  assert.deepEqual(rec.opened.map((i) => i.kind), ['permission']);
});

const approval = (id: number, itemId: string): Msg => ({ id, method: 'item/commandExecution/requestApproval', params: { threadId: 'a', turnId: 't', itemId, command: 'ls', cwd: '/' } });

test('an old answer cannot reach a new request with the same number', async () => {
  const { server, rec, adapter } = await setup([], (s) => s.thread('a'));
  await adapter.attach('a');
  server.push(approval(5, 'first'));
  const old = rec.sessions.get('a')!.requests[0]!.id;
  server.push({ method: 'serverRequest/resolved', params: { threadId: 'a', requestId: 5 } });
  server.push(approval(5, 'second'));
  await assert.rejects(adapter.respond('a', old, { type: 'decision', decision: 'allow' }), /already answered/);
  assert.equal(rec.sessions.get('a')!.requests.length, 1);
  await adapter.stop();
});

test('lost connection: state is unknown, then sessions and approvals come back', async () => {
  const { server, rec, adapter } = await setup([], (s) => s.thread('a', { type: 'active', activeFlags: ['waitingOnApproval'] }));
  await adapter.attach('a');
  server.push(approval(5, 'x'));
  assert.equal(rec.sessions.get('a')!.execution, 'waiting_permission');
  server.up = false;
  server.drop();
  assert.equal(rec.sessions.get('a')!.connection, 'disconnected');
  assert.equal(rec.sessions.get('a')!.execution, 'unknown');
  assert.equal(adapter.capabilities('a').send.ok, false);
  // Codex sends the approval again, before it answers the resume call.
  server.on['thread/resume'] = () => {
    server.push(approval(5, 'x'));
    return { thread: server.threads.get('a'), model: 'm', approvalsReviewer: 'user', approvalPolicy: 'on-request' };
  };
  server.up = true;
  const s = await rec.until('reconnect', () => rec.sessions.get('a')!.connection === 'live' && rec.sessions.get('a')!);
  assert.equal(s.execution, 'waiting_permission');
  assert.equal(s.requests.length, 1);
  await adapter.stop();
});

test('after a restart: follows loaded threads, reports turns that ended meanwhile, leaves the rest stored', async () => {
  const { server, rec, adapter } = await setup(['a', 'gone'], (s) => {
    s.thread('a');
    s.turns.set('a', { id: 't9', status: 'completed', error: null, completedAt: 1000, items: [{ type: 'agentMessage', id: 'm', text: 'All done.' }] });
  });
  const a = rec.sessions.get('a')!;
  assert.equal(a.execution, 'idle');
  assert.equal(a.lastTurn?.endedAt, 1_000_000);
  assert.deepEqual(rec.opened.map((i) => [i.kind, i.detail]), [['finished', 'All done.']]);
  assert.equal(rec.sessions.get('gone')!.connection, 'stored');
  assert.deepEqual(server.calls('thread/resume').map((m) => m.params.threadId), ['a']);
  await adapter.stop();
});

test('attaching for the first time shows the last turn as context, not as news', async () => {
  const { rec, adapter } = await setup([], (s) => {
    s.thread('a');
    s.turns.set('a', { id: 't9', status: 'completed', error: null, completedAt: 1000, items: [{ type: 'agentMessage', id: 'm', text: 'Tabs or spaces?' }] });
  });
  await adapter.attach('a');
  assert.equal(rec.sessions.get('a')!.execution, 'waiting_input');
  assert.deepEqual(rec.opened, []);
  await adapter.stop();
});

test('a thread the server has not loaded needs confirmation', async () => {
  const { server, adapter } = await setup([], (s) => {
    s.thread('b');
    s.loaded.delete('b');
  });
  await assert.rejects(adapter.attach('b'), { code: 'needs_confirmation' });
  assert.equal(server.calls('thread/resume').length, 0);
  await adapter.attach('b', { confirmed: true });
  assert.equal(adapter.capabilities('b').send.ok, true);
  await adapter.stop();
});

test('threads of other clients are observed without joining them', async () => {
  const { server, rec, adapter } = await setup([], (s) => s.thread('t', { type: 'active', activeFlags: [] }));
  const s = () => rec.sessions.get('t')!;
  assert.equal(s().execution, 'working');
  assert.equal(s().attached, false);
  server.threads.get('t').status = { type: 'idle' };
  await rec.until('idle', () => s().execution === 'idle');
  assert.deepEqual(rec.opened.map((i) => i.kind), ['finished']);
  server.loaded.delete('t');
  await rec.until('stored', () => s().connection === 'stored');
  assert.equal(server.calls('thread/resume').length, 0);
  await adapter.stop();
});

test('a prompt steers a running turn, and starts a new one if that turn just ended', async () => {
  const { server, adapter } = await setup([], (s) => s.thread('a'));
  await adapter.attach('a');
  await adapter.send('a', 'one');
  await adapter.send('a', 'two');
  assert.equal(server.calls('turn/start').length, 1);
  assert.equal(server.calls('turn/steer')[0]!.params.expectedTurnId, 'turn-x');
  server.on['turn/steer'] = () => {
    throw new Error('no active turn');
  };
  await adapter.send('a', 'three');
  assert.equal(server.calls('turn/start').length, 2);
  await adapter.stop();
});

test('unknown messages are passed on, unknown requests are not presented as answerable', async () => {
  const { server, rec, adapter } = await setup([], (s) => s.thread('a'));
  await adapter.attach('a');
  server.push({ method: 'thread/somethingNew', params: { threadId: 'a' } });
  server.push({ id: 9, method: 'thread/askSomethingNew', params: { threadId: 'a' } });
  server.push({ id: 10, method: 'mcpServer/elicitation/request', params: { threadId: 'a', message: 'Log in' } });
  assert.deepEqual(rec.events.filter((e) => e.kind === 'native').length, 2);
  const [r] = rec.sessions.get('a')!.requests;
  assert.deepEqual([r!.kind, r!.choices], ['unsupported', ['deny']]);
  await adapter.stop();
});

test('lists that come in pages are read up to the limit', async () => {
  const { server, adapter } = await setup();
  server.on['thread/list'] = ({ cursor, limit }) => {
    const from = Number(cursor ?? 0), size = Math.min(limit, 2);
    return { data: [0, 1, 2, 3, 4].slice(from, from + size).map((n) => ({ id: `t${n}`, name: null, preview: '', cwd: '/', updatedAt: n })), nextCursor: from + size < 5 ? String(from + size) : null };
  };
  assert.equal((await adapter.listStored({ limit: 50 })).length, 5);
  assert.deepEqual((await adapter.listStored({ limit: 3 })).map((t) => t.nativeId), ['t0', 't1', 't2']);
  await adapter.stop();
});

test('history puts a command where it started, not where it ended', () => {
  const text = (t: string) => ({ type: 'userMessage', id: t, content: [{ type: 'text', text: t }] });
  const h = toHistory([{ item: text('go'), startedAtMs: 1, completedAtMs: 1 }, { item: text('redirect'), startedAtMs: 5, completedAtMs: 5 }, { item: { type: 'commandExecution', id: 'c', command: 'sleep 8', status: 'completed' }, startedAtMs: 2, completedAtMs: 9 }]);
  assert.deepEqual(h.map((x) => x.text), ['go', 'sleep 8', 'redirect']);
});

test('only simple shell wrappers are removed from a command', () => {
  assert.equal(plainCommand("/bin/zsh -lc 'touch x'"), 'touch x');
  const tricky = `/bin/zsh -lc 'echo '"'"'a'"'"' && rm b'`;
  assert.equal(plainCommand(tricky), tricky);
});

test('its plan, and extra tools that need no approval of their own', async () => {
  const { server, rec, adapter } = await setup();
  const extras = { instructions: 'Lead.', tools: { name: 'agents', command: 'node', args: ['x'], env: { KEY: '1' } } };
  const id = await adapter.launch({ cwd: '/work/project', ...extras });
  const given = { developerInstructions: 'Lead.', config: { 'tools.update_plan.enabled': true, mcp_servers: { agents: { command: 'node', args: ['x'], env: { KEY: '1' }, default_tools_approval_mode: 'approve', tool_timeout_sec: 1800 } } } };
  assert.deepEqual(server.calls('thread/start')[0]!.params, { cwd: '/work/project', ...given });
  server.push({ method: 'turn/plan/updated', params: { threadId: id, turnId: 't', explanation: null, plan: [{ step: 'Read', status: 'completed' }, { step: 'Write', status: 'inProgress' }, { step: 'Test', status: 'pending' }] } });
  assert.deepEqual(rec.sessions.get(id)!.plan.map((p) => p.state), ['done', 'doing', 'todo']);
  // Where it still runs, it still has them, and giving them again would make a copy.
  await adapter.release(id);
  await adapter.attach(id, extras);
  assert.deepEqual(server.calls('thread/resume')[0]!.params, { threadId: id, excludeTurns: true });
  await adapter.release(id);
  server.loaded.delete(id);
  await adapter.attach(id, { ...extras, confirmed: true });
  assert.deepEqual(server.calls('thread/resume')[1]!.params, { threadId: id, excludeTurns: true, ...given });
  await adapter.stop();
});

test('the first prompt waits for its tools, but not forever', async () => {
  const { server, adapter } = await setup(), tools = { name: 'agents', command: 'node', args: ['x'], env: {} }, pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
  server.on['turn/start'] = () => ({ turn: { id: 't', status: 'completed' } });
  const say = (name: string, status: string) => server.push({ method: 'mcpServer/startupStatus/updated', params: { threadId: 'new', name, status, error: null } });
  let begun = adapter.launch({ cwd: '/work/project', prompt: 'go', tools });
  await pause(5);
  say('agents', 'starting');
  say('of-the-user', 'ready');
  await pause(80); // longer than it waits for a first word
  assert.equal(server.calls('turn/start').length, 0);
  say('agents', 'ready');
  await begun;
  assert.equal(server.calls('turn/start').length, 1);
  // Prompts after that go out at once, and one without tools of ours waits for nothing.
  await adapter.send('new', 'and on');
  await adapter.release('new');
  await adapter.launch({ cwd: '/work/project', prompt: 'go' });
  // A server that says nothing about it, and one whose tools do not start.
  await adapter.release('new');
  await adapter.launch({ cwd: '/work/project', prompt: 'go', tools });
  await adapter.release('new');
  begun = adapter.launch({ cwd: '/work/project', prompt: 'go', tools });
  await pause(5);
  say('agents', 'failed');
  await begun;
  assert.equal(server.calls('turn/start').length, 5);
  await adapter.stop();
});

test('a single question goes to the smallest model that Codex offers, the newest of them', async () => {
  const model = (id: string, hidden = false) => ({ id, displayName: id.toUpperCase(), hidden });
  for (const [data, name] of [[[model('gpt-9-astra'), model('gpt-9-luna', true), model('gpt-8-luna'), model('gpt-7-luna')], 'gpt-8-luna'], [[model('gpt-9-astra')], undefined]] as const) {
    const { server, adapter } = await setup([], (s) => { s.on['model/list'] = () => ({ data }); });
    server.on['turn/start'] = (p) => { setTimeout(() => { server.push({ method: 'item/completed', params: { threadId: p.threadId, turnId: 't', item: { type: 'agentMessage', id: 'm', text: '{}' } } }); server.push({ method: 'turn/completed', params: { threadId: p.threadId, turn: { id: 't', status: 'completed' } } }); }, 5); return { turn: { id: 't', status: 'inProgress' } }; };
    await adapter.oneOff('?', {});
    assert.deepEqual([server.calls('thread/start')[0]!.params.model, adapter.oneOffModel], [name, name?.toUpperCase() ?? 'Codex']);
    await adapter.oneOff('?', {}, 'gpt-9-astra');
    assert.deepEqual([server.calls('thread/start')[1]!.params.model, server.calls('turn/start').map((c) => c.params.effort)], ['gpt-9-astra', ['low', 'low']]);
    await adapter.stop();
  }
});

test('a single question is a thread of its own that nobody sees', async () => {
  const { server, rec, adapter } = await setup();
  const answers: [string, object?][] = [['{"ok":1}'], ['', { message: 'Usage limit' }]];
  server.on['turn/start'] = (p) => {
    const [text, error] = answers.shift()!;
    setTimeout(() => {
      server.push({ method: 'item/completed', params: { threadId: p.threadId, turnId: 't', item: { type: 'agentMessage', id: 'm', text } } });
      server.push({ method: 'turn/completed', params: { threadId: p.threadId, turn: { id: 't', status: error ? 'failed' : 'completed', ...(error ? { error } : {}) } } });
    }, 40); // long enough for the list to be read in between
    return { turn: { id: 't', status: 'inProgress' } };
  };
  assert.deepEqual(await adapter.oneOff('?', { type: 'object' }), { ok: 1 });
  const { params } = server.calls('thread/start')[0]!;
  assert.deepEqual([params.ephemeral, params.sandbox, params.approvalPolicy], [true, 'read-only', 'never']);
  server.loaded.clear();
  await assert.rejects(adapter.oneOff('?', {}), /Usage limit/);
  server.loaded.clear();
  assert.equal(rec.sessions.size, 0);
  await adapter.stop();
});

const model = (id: string, o: object = {}) => ({ id, model: id, displayName: id.toUpperCase(), hidden: false, supportedReasoningEfforts: ['low', 'high'].map((reasoningEffort) => ({ reasoningEffort })), defaultReasoningEffort: 'low', serviceTiers: [], ...o });
/** A thread that is followed, with what was said in it. */
async function commanded() {
  const t = await setup(), id = await t.adapter.launch({ cwd: '/work/project' });
  t.server.on['model/list'] = () => ({ data: [model('m', { hidden: true, serviceTiers: [{ id: 'priority', name: 'Fast', description: 'Quicker answers' }] }), model('gpt-big'), model('gpt-small', { supportedReasoningEfforts: [{ reasoningEffort: 'low' }] })] });
  const set = (o: object) => t.server.push({ method: 'thread/settings/updated', params: { threadId: id, threadSettings: { model: 'm', effort: 'high', serviceTier: null, collaborationMode: { mode: 'default' }, ...o } } });
  const said = () => t.rec.events.flatMap((e) => (e.kind === 'message' ? [[e.role, e.text, !!e.aside]] : []));
  return { ...t, id, set, said, params: (method: string) => t.server.calls(method).at(-1)?.params };
}

test('commands: Codex only gets text, so this app does what its terminal would', async () => {
  const { server, rec, adapter, id, set, said, params } = await commanded(), s = () => rec.sessions.get(id)!;
  set({});
  await adapter.send(id, '/model gpt-small');
  assert.deepEqual(params('thread/settings/update'), { threadId: id, model: 'gpt-small', effort: 'low' }, 'it has no high reasoning');
  await adapter.send(id, '/model high');
  assert.deepEqual(params('thread/settings/update'), { threadId: id, effort: 'high' });
  await assert.rejects(adapter.send(id, '/model gpt-small high'), /gpt-small offers low/);
  await assert.rejects(adapter.send(id, '/model gpt-huge'), /no model or reasoning level "gpt-huge"/);
  await adapter.send(id, '/fast');
  assert.equal(params('thread/settings/update').serviceTier, 'priority');
  set({ serviceTier: 'priority' });
  await adapter.send(id, '/fast');
  assert.equal(params('thread/settings/update').serviceTier, null);
  await adapter.send(id, '/plan');
  assert.equal(params('thread/settings/update').collaborationMode.mode, 'plan');
  await adapter.send(id, '/rename Refunds');
  assert.deepEqual(params('thread/name/set'), { threadId: id, name: 'Refunds' });
  assert.equal(server.calls('turn/start').length, 0);
  assert.ok(said().length === 12 && said().every(([, , aside]) => aside), 'each is shown with its answer');
  assert.deepEqual([s().prompt, s().lastTurn], ['', null]);
  // With a prompt, it is work.
  await adapter.send(id, '/plan the refunds');
  assert.deepEqual(params('turn/start').input, [{ type: 'text', text: 'the refunds', text_elements: [] }]);
  await assert.rejects(adapter.send(id, '/compact'), /when its turn is over/);
  await assert.rejects(adapter.send(id, '/theme'), /only in its own terminal/);
  await assert.rejects(adapter.send(id, '/diff'), /under "Changes"/);
  await adapter.stop();
});

test('commands: a path or an unknown word stays a prompt, and /review and /goal begin a turn', async () => {
  const { server, adapter, id, said, params } = await commanded(), end = () => server.push({ method: 'turn/completed', params: { threadId: id, turn: { id: 't', status: 'completed' } } });
  for (const text of ['/work/project/a.ts is broken', '/nonsense', 'Compact it with /compact']) {
    server.on['turn/start'] = () => ({ turn: { id: 't', status: 'completed' } });
    await adapter.send(id, text);
    assert.equal(params('turn/start').input[0].text, text);
  }
  await adapter.send(id, '/review');
  assert.deepEqual(params('review/start').target, { type: 'uncommittedChanges' });
  await adapter.send(id, '/review branch main');
  assert.deepEqual(params('review/start').target, { type: 'baseBranch', branch: 'main' });
  await adapter.send(id, '/review only the tests');
  assert.deepEqual(params('review/start').target, { type: 'custom', instructions: 'only the tests' });
  assert.deepEqual(said(), [], 'the server writes these down itself');
  server.on['thread/goal/get'] = () => ({ goal: null });
  await adapter.send(id, '/goal all tests pass');
  assert.deepEqual(params('thread/goal/set'), { threadId: id, origin: 'user', objective: 'all tests pass', status: 'active' });
  assert.deepEqual(said(), [['user', '/goal all tests pass', false]]);
  end();
  await adapter.stop();
});

test('commands: shortening the conversation is a turn for the server, but no work', async () => {
  const { server, rec, adapter, id, said } = await commanded(), s = () => rec.sessions.get(id)!, turn = { id: 't', status: 'completed' };
  const run = (status: object) => {
    server.push({ method: 'thread/status/changed', params: { threadId: id, status: { type: 'active', activeFlags: [] } } });
    server.push({ method: 'turn/started', params: { threadId: id, turn: { id: 't', status: 'inProgress' } } });
    for (const what of ['started', 'completed']) server.push({ method: `item/${what}`, params: { threadId: id, turnId: 't', item: { type: 'contextCompaction', id: 'c' } } });
    server.push({ method: 'thread/status/changed', params: { threadId: id, status: { type: 'idle' } } });
    server.push({ method: 'turn/completed', params: { threadId: id, turn: status } });
  };
  run({ id: 't', status: 'failed', error: { message: 'Usage limit' } });
  assert.equal(s().execution, 'failed');
  server.on['thread/compact/start'] = () => (run(turn), {});
  await adapter.send(id, '/compact');
  assert.deepEqual([s().execution, s().lastTurn?.error, said()], ['failed', 'Usage limit', [['user', '/compact', true]]]);
  assert.deepEqual(rec.events.flatMap((e) => (e.kind === 'tool' ? [e.status] : [])), ['started', 'completed', 'started', 'completed']);
  server.on['thread/compact/start'] = () => { throw new Error('nothing to compact'); };
  await assert.rejects(adapter.send(id, '/compact'), /nothing to compact/);
  run(turn);
  assert.equal(s().lastTurn?.outcome, 'completed', 'the next turn counts again');
  await adapter.stop();
});

test('models: those that Codex shows, and another one for a thread', async () => {
  const { server, rec, adapter, id, set, params } = await commanded();
  assert.deepEqual((await adapter.models()).map((m) => m.id), ['gpt-big', 'gpt-small'], 'not the hidden one');
  set({});
  await adapter.setModel(id, 'gpt-small');
  assert.deepEqual(params('thread/settings/update'), { threadId: id, model: 'gpt-small', effort: 'low' }, 'it has no high reasoning');
  set({ model: 'gpt-small', effort: 'low' });
  assert.equal(rec.sessions.get(id)!.model, 'gpt-small');
  await adapter.setModel(id, 'gpt-big');
  assert.deepEqual(params('thread/settings/update'), { threadId: id, model: 'gpt-big' });
  await adapter.setModel(id, 'of-another-maker');
  assert.deepEqual(params('thread/settings/update'), { threadId: id, model: 'of-another-maker' });
  assert.equal(server.calls('turn/start').length, 0);
  server.on['thread/settings/update'] = () => { throw new Error('unknown model'); };
  await assert.rejects(adapter.setModel(id, 'gpt-big'), /unknown model/);
  await adapter.stop();
});

test('effort: the levels of each model, with what the user has set, and another one for a thread', async () => {
  const { server, rec, adapter, id, set, params } = await commanded(), levels = async () => (await adapter.models()).map((m) => [m.id, m.usual, m.efforts, m.effort]);
  server.on['config/read'] = () => ({ config: { model: 'gpt-big', model_reasoning_effort: 'high' } });
  assert.deepEqual(await levels(), [['gpt-big', true, ['low', 'high'], 'high'], ['gpt-small', undefined, ['low'], 'low']], 'the setting counts where the model has that level');
  server.on['config/read'] = () => { throw new Error('unknown method'); };
  assert.deepEqual(await levels(), [['gpt-big', undefined, ['low', 'high'], 'low'], ['gpt-small', undefined, ['low'], 'low']]);
  await adapter.setEffort(id, 'high');
  assert.deepEqual(params('thread/settings/update'), { threadId: id, effort: 'high' });
  set({ effort: 'high' });
  assert.equal(rec.sessions.get(id)!.effort, 'high');
  await adapter.launch({ cwd: '/work/project', effort: 'low' });
  assert.equal(params('thread/start').config.model_reasoning_effort, 'low');
  await adapter.stop();
});

test('skills are listed with $, and go along when they are named', async () => {
  const { server, adapter, id, params } = await commanded(), skill = (name: string, enabled = true) => ({ name, description: `Long text about ${name}`, interface: { shortDescription: `About ${name}` }, path: `/skills/${name}/SKILL.md`, scope: 'user', enabled });
  server.on['skills/list'] = (p) => ({ data: [{ cwd: p.cwds[0], skills: [skill('pdf'), skill('off', false)] }] });
  const all = await adapter.commands({ cwd: '/work/project' });
  assert.deepEqual(all.filter((c) => c.name.startsWith('$')), [{ name: '$pdf', about: 'About pdf' }]);
  assert.ok(['/compact', '/review', '/model', '/plan', '/goal'].every((n) => all.some((c) => c.name === n)));
  await adapter.send(id, 'Read it with $pdf, and spare my $HOME and $off');
  assert.deepEqual(params('turn/start').input.slice(1), [{ type: 'skill', name: 'pdf', path: '/skills/pdf/SKILL.md' }]);
  await adapter.stop();
});

test('limits: read, and kept up to date by what the server mentions', async () => {
  const { server, rec, adapter, id } = await commanded(), said: Usage[] = [];
  Object.assign(rec, { usage: (u: Usage) => void said.push(u) });
  const main = { limitId: 'codex', limitName: null, planType: 'plus', primary: { usedPercent: 10, windowDurationMins: 300, resetsAt: 1000 }, secondary: { usedPercent: 40, windowDurationMins: 10_080, resetsAt: 2000 } };
  server.on['account/rateLimits/read'] = () => ({ rateLimits: main, rateLimitsByLimitId: { codex: main, spark: { ...main, limitId: 'spark', limitName: 'Spark', secondary: null } } });
  const u = await adapter.usage();
  assert.deepEqual([u.plan, u.limits], ['plus', [{ name: '5 hours', used: 10, resetsAt: 1_000_000 }, { name: 'Week', used: 40, resetsAt: 2_000_000 }, { name: 'Spark, 5 hours', used: 10, resetsAt: 1_000_000 }]]);
  // An update leaves out what has not changed.
  server.push({ method: 'account/rateLimits/updated', params: { rateLimits: { ...main, planType: null, primary: { ...main.primary, usedPercent: 12 }, secondary: null } } });
  assert.deepEqual([said[0]!.plan, said[0]!.limits.map((l) => l.used)], ['plus', [12, 40, 10]]);
  server.push({ method: 'thread/tokenUsage/updated', params: { threadId: id, tokenUsage: { last: { totalTokens: 21_300 }, modelContextWindow: 272_000 } } });
  await adapter.send(id, '/status');
  const answer = rec.events.findLast((e) => e.kind === 'message');
  assert.match((answer as { text: string }).text, /Context: 21k of 272k tokens\n- Plan: 5 hours /);
  await adapter.stop();
});

test('images: the prompt brings them, and those of its steps can be shown', async () => {
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-codex-')), file = path.join(dir, 'a.png'), notes = path.join(dir, 'notes.png');
  fs.writeFileSync(file, Buffer.from(png, 'base64'));
  fs.writeFileSync(notes, 'secret text');
  const huge = path.join(dir, 'huge.png');
  fs.copyFileSync(file, huge);
  fs.truncateSync(huge, 21 * 1024 * 1024);
  const { server, adapter, rec } = await setup(), id = await adapter.launch({ cwd: '/work/project', prompt: 'look', images: [{ path: file, type: 'image/png' }] });
  assert.deepEqual(server.calls('turn/start')[0]!.params.input, [{ type: 'text', text: 'look', text_elements: [] }, { type: 'localImage', path: file }]);
  const items = [
    { type: 'userMessage', id: 'u', content: [{ type: 'text', text: 'look' }, { type: 'localImage', path: file }, { type: 'image', url: 'https://example.com/x.png' }] },
    { type: 'imageView', id: 'v', path: file },
    { type: 'imageView', id: 'fake', path: notes }, { type: 'imageView', id: 'huge', path: huge }, { type: 'imageView', id: 'endless', path: '/dev/zero' },
    { type: 'mcpToolCall', id: 'm', server: 'browser', tool: 'screenshot', arguments: {}, status: 'completed', result: { content: [{ type: 'text', text: 'ok' }, { type: 'image', data: png, mimeType: 'image/png' }] } },
    { type: 'dynamicToolCall', id: 'd', tool: 'shot', status: 'completed', contentItems: [{ type: 'inputImage', imageUrl: `data:image/png;base64,${png}` }] },
    { type: 'imageGeneration', id: 'g', status: 'completed', result: png },
  ];
  // Two pages, the latest first.
  server.on['thread/items/list'] = (p) => { const all = items.toReversed().map((item) => ({ item })), at = Number(p.cursor ?? 0); return { data: all.slice(at, at + 4), nextCursor: at + 4 < all.length ? String(at + 4) : null }; };
  const all = await adapter.history(id);
  assert.deepEqual(all.map((i) => [i.id, i.text, i.images]), [['u', 'look\n[image]', 1], ['v', `View ${file}`, 1], ['fake', `View ${notes}`, 1], ['huge', `View ${huge}`, 1], ['endless', 'View /dev/zero', 1], ['m', 'browser: screenshot', 1], ['d', 'shot', 1], ['g', 'Make an image', 1]]);
  const shown = async (item: string, n = 0) => (await adapter.image(id, { item, n }))?.data === png;
  assert.deepEqual(await Promise.all(['u', 'v', 'm', 'd', 'g'].map((i) => shown(i))), [true, true, true, true, true]);
  assert.deepEqual(await Promise.all([adapter.image(id, { item: 'fake', n: 0 }), adapter.image(id, { item: 'huge', n: 0 }), adapter.image(id, { item: 'endless', n: 0 }), adapter.image(id, { item: 'u', n: 1 }), adapter.image(id, { item: file, n: 0 })]), [null, null, null, null, null], 'only images, and only those of an item');
  server.push({ method: 'item/completed', params: { threadId: id, item: items[1] } });
  await rec.until('the step', () => rec.events.some((e) => e.kind === 'tool' && e.images === 1 && e.name === 'view_image'));
  fs.rmSync(dir, { recursive: true, force: true });
});
