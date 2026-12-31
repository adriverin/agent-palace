import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { readPassed, type HistoryItem } from '@acc/core';
import { FakeAdapter, FakeProvider } from '@acc/core/testing';
import { Hub, Store, type Change } from '../src/index.ts';
import { retell } from '../src/retell.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-switch-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
let n = 0;

/** Two Claude accounts and Codex. All of them, and the database, outlive the daemon. */
function world() {
  const file = path.join(dir, `${++n}.db`), worlds = [new FakeProvider(), new FakeProvider(), new FakeProvider()];
  return async () => {
    const store = new Store(file), [one, two, codex] = [new FakeAdapter('claude', worlds[0], 'claude'), new FakeAdapter('claude-two', worlds[1], 'claude'), new FakeAdapter('codex', worlds[2], 'codex')] as const;
    const hub = new Hub(store, [one, two, codex], { info: path.join(dir, 'daemon.json'), settle: 5 }), changes: Change[] = [];
    await hub.start();
    hub.listeners.add((c) => changes.push(c));
    return { store, hub, one, two, codex, changes, s: (key: string) => hub.sessions.get(key)!, texts: async (key: string) => (await hub.history(key)).map((i) => `${i.role}: ${readPassed(i.text).text}`), stop: async () => (await hub.stop(), store.close()) };
  };
}
const kinds = (hub: Hub) => [...hub.inbox.values()].map((i) => i.kind);

test('the plan of one account is used up: another account goes on, on the same card', async () => {
  const boot = world(), w = await boot();
  const key = await w.hub.launch('claude-two', { cwd: dir, prompt: 'say first', name: 'Refunds', task: 'Ship it', project: 'Shop' });
  const other = await w.hub.launch('codex', { cwd: dir, prompt: 'say x' });
  w.hub.place([{ key, x: 10, y: 20 }]);
  w.hub.chain.then(key, other, { prompt: 'say after' });
  await w.hub.send(key, 'fail');
  assert.deepEqual([w.s(key).execution, kinds(w.hub).includes('failed')], ['failed', true]);

  await w.hub.continueWith(key, 'claude', 'say second');
  const s = w.s(key);
  assert.deepEqual([s.adapterId, s.connection, s.attached, s.name, s.task, s.project, s.said], ['claude', 'live', true, 'Refunds', 'Ship it', 'Shop', 'second']);
  assert.deepEqual(s.earlier.map((b) => [b.adapterId, b.whole]), [['claude-two', true]]);
  assert.deepEqual(w.hub.layout.get(key), { key, x: 10, y: 20 });
  assert.ok(!kinds(w.hub).includes('failed'), 'the error is dealt with');
  assert.equal(w.hub.sessions.size, 2, 'no second card');
  assert.deepEqual(await w.texts(key), ['user: say first', 'agent: first', 'user: fail', 'user: say second', 'agent: second']);
  assert.equal(w.one.given?.tools?.name, 'control_centre', 'it can still start the next one');

  // What comes after it now waits for the new agent.
  for (let i = 0; i < 100 && w.s(other).said !== 'after'; i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal(w.s(other).said, 'after');
  await w.stop();

  const b = await boot();
  assert.deepEqual([b.s(key).adapterId, b.s(key).connection, b.s(key).earlier.length, b.hub.sessions.size], ['claude', 'live', 1, 2]);
  await b.hub.send(key, 'say third');
  assert.equal(b.s(key).said, 'third');
  // And back, when the first account may work again.
  await b.hub.continueWith(key, 'claude-two', 'say fourth');
  assert.deepEqual([b.s(key).adapterId, b.s(key).said, b.s(key).earlier.map((x) => x.adapterId)], ['claude-two', 'fourth', ['claude-two', 'claude']]);
  assert.equal((await b.texts(key)).length, 9);
  await b.stop();
});

test('an agent of another kind is told what was said, and the page shows one conversation', async () => {
  const w = await world()();
  const key = await w.hub.launch('claude', { cwd: dir, prompt: 'run make', name: 'Build', approvals: 'ask' });
  await w.hub.respond(key, w.s(key).requests[0]!.id, { type: 'decision', decision: 'allow' });
  await w.hub.continueWith(key, 'codex', 'say mine now');
  assert.deepEqual([w.s(key).adapterId, w.s(key).name, w.s(key).prompt, w.s(key).said, w.hub.sessions.size], ['codex', 'Build', 'say mine now', 'mine now', 1]);
  assert.equal(w.codex.given?.approvals, 'ask', 'the user still decides about every step');
  assert.deepEqual(await w.texts(key), ['user: run make', 'tool: make', 'agent: done', 'user: say mine now', 'agent: mine now']);
  const told = readPassed((await w.hub.history(key)).findLast((i) => i.role === 'user')!.text).passed;
  assert.deepEqual([told.length, told[0]!.told, told[0]!.from], [1, true, 'claude']);
  assert.match(told[0]!.text, /USER: run make\n- make\nAGENT: done/);

  // A third one hears of both, and nothing twice.
  await w.hub.continueWith(key, 'claude-two', 'say and me');
  const last = readPassed((await w.hub.history(key)).findLast((i) => i.role === 'user')!.text).passed[0]!;
  assert.equal(last.from, 'claude, codex');
  assert.deepEqual([last.text.match(/USER: run make/g)?.length, /USER: say mine now\nAGENT: mine now/.test(last.text)], [1, true]);
  assert.equal(new Set((await w.hub.history(key)).map((i) => i.id)).size, 7, 'ids stay unique');
  await w.stop();
});

test('another model: for the next prompt of a conversation, also a stored one, and for the agent that goes on', async () => {
  const boot = world(), w = await boot(), key = await w.hub.launch('claude', { cwd: dir, prompt: 'say one', model: 'small' });
  assert.equal(w.s(key).model, 'fake-2');
  assert.deepEqual((await w.hub.models({ key })).map((m) => m.id), ['big', 'small', 'old']);
  assert.deepEqual((await w.hub.models({ adapter: 'codex' })).map((m) => m.id), ['big', 'small', 'old']);
  await w.hub.send(key, 'say two');
  assert.deepEqual([w.s(key).model, w.one.calls], ['fake-2', []], 'nobody chose, so nothing is set');
  await w.hub.release(key);
  await w.hub.send(key, 'say three', false, 'old');
  assert.deepEqual([w.s(key).attached, w.s(key).model, w.s(key).said], [true, 'old', 'three']);

  // The same conversation under another account, and an agent of another kind.
  await w.hub.continueWith(key, 'claude-two', 'say four', 'small');
  assert.deepEqual([w.s(key).adapterId, w.s(key).model, w.two.calls.at(-1)], ['claude-two', 'fake-2', 'model small']);
  await w.hub.continueWith(key, 'codex', 'say five', 'old');
  assert.deepEqual([w.s(key).adapterId, w.s(key).model, w.codex.given?.model], ['codex', 'old', 'old']);
  await w.hub.continueWith(key, 'claude', 'say six');
  assert.ok(!('model' in w.one.given!), 'without a choice it is the usual one');

  // One that cannot do it is not sent the prompt either.
  const other = await w.hub.launch('codex', { cwd: dir, prompt: 'say x' });
  Object.assign(w.codex, { setModel: undefined });
  assert.equal(w.hub.snapshot().adapters.find((a) => a.id === 'codex')!.canModel, false);
  await assert.rejects(w.hub.send(other, 'say y', false, 'old'), /only be chosen in its own settings/);
  assert.equal(w.s(other).said, 'x');
  await w.stop();
});

test('what the agent before still reports is no news, and past conversations lead to the card', async () => {
  const w = await world()();
  const key = await w.hub.launch('codex', { cwd: dir, prompt: 'say one' }), old = w.s(key).nativeId;
  await w.hub.continueWith(key, 'claude', 'say two');
  w.codex.emit(old, { kind: 'info', info: { cwd: '/elsewhere' } });
  w.codex.emit(old, { kind: 'connection', connection: 'live' });
  w.codex.emit(old, { kind: 'execution', execution: 'working' });
  assert.deepEqual([w.s(key).cwd, w.s(key).execution, w.hub.sessions.size], [dir, 'idle', 1]);
  assert.deepEqual([(await w.hub.stored('codex')).map((p) => p.key), (await w.hub.stored('claude')).map((p) => p.key)], [[key], [key]]);
  await w.hub.track(`claude/${w.s(key).nativeId}`);
  assert.equal(w.hub.sessions.size, 1);
  await w.hub.release(key);
  w.hub.forget(key);
  await w.hub.track(`codex/${old}`);
  assert.equal(w.hub.sessions.size, 1, 'once the card is gone, it can be opened by itself');
  await w.stop();
});

test('one at work is interrupted first. One at work elsewhere is left alone', async () => {
  const w = await world()();
  const key = await w.hub.launch('codex', { cwd: dir, prompt: 'hang' });
  await w.hub.continueWith(key, 'claude', 'say go');
  assert.deepEqual([w.s(key).said, w.s(key).adapterId], ['go', 'claude']);
  const id = 'in-terminal';
  w.one.emit(id, { kind: 'info', info: { cwd: dir } });
  w.one.emit(id, { kind: 'connection', connection: 'live' });
  w.one.emit(id, { kind: 'execution', execution: 'working' });
  await assert.rejects(w.hub.continueWith(`claude/${id}`, 'codex', 'x'), /at work in another program/);
  await w.stop();
});

test('if the new agent cannot take it, everything is as before', async () => {
  const w = await world()();
  const key = await w.hub.launch('claude', { cwd: dir, prompt: 'say one', name: 'A' });
  await assert.rejects(w.hub.continueWith(key, 'claude', 'x'), /already/);
  await assert.rejects(w.hub.continueWith(key, 'nobody', 'x'), /no agent provider/);
  for (const [to, how] of [[w.codex, 'launch'], [w.codex, 'send'], [w.two, 'adopt'], [w.two, 'attach'], [w.two, 'send']] as const) {
    const real = (to as any)[how];
    (to as any)[how] = async () => { throw new Error('no luck'); };
    await assert.rejects(w.hub.continueWith(key, to.id, 'say x'), /no luck/, `${to.id} ${how}`);
    (to as any)[how] = real;
    assert.deepEqual([w.s(key).adapterId, w.s(key).earlier.length, w.s(key).name, w.hub.sessions.size], ['claude', 0, 'A', 1], `${to.id} ${how}`);
    await w.hub.send(key, `say still ${how}`);
    assert.equal(w.s(key).said, `still ${how}`);
  }
  await w.stop();
});

test('while one changes, prompts wait, and other agents that start at the same time get their own card', async () => {
  const w = await world()();
  const [a, b] = [await w.hub.launch('claude', { cwd: dir, prompt: 'say a', name: 'A' }), await w.hub.launch('claude', { cwd: dir, prompt: 'say b', name: 'B' })];
  const launch = w.codex.launch.bind(w.codex);
  w.codex.launch = async (o) => { const id = await launch(o); await new Promise((r) => setTimeout(r, 20)); return id; };
  const both = [w.hub.continueWith(a, 'codex', 'say a2'), w.hub.continueWith(b, 'codex', 'say b2')], third = w.hub.launch('codex', { cwd: dir, prompt: 'say c', name: 'C' });
  await assert.rejects(w.hub.send(a, 'say no'), /being changed/);
  await assert.rejects(w.hub.continueWith(a, 'claude-two', 'x'), /being changed/);
  await Promise.all(both);
  const c = await third;
  assert.deepEqual([a, b, c].map((k) => [w.s(k).name, w.s(k).said, w.s(k).adapterId]), [['A', 'a2', 'codex'], ['B', 'b2', 'codex'], ['C', 'c', 'codex']]);
  assert.equal(w.hub.sessions.size, 3);
  await w.stop();
});

test('a long conversation keeps its beginning, its end and its plan', () => {
  const items: HistoryItem[] = [{ id: '0', role: 'user', text: 'Build the shop' }, ...Array.from({ length: 200 }, (_, i): HistoryItem => ({ id: `${i + 1}`, role: 'agent', text: `answer ${i} ${'x'.repeat(100)}` })), { id: 't', role: 'tool', text: 'Bash: npm test', status: 'failed' }];
  const text = retell(items, [{ id: '1', text: 'Write it', state: 'done' }, { id: '2', text: 'Test it', state: 'doing' }], 3000);
  assert.ok(text.length < 4000);
  assert.match(text, /USER: Build the shop\n\[1\d\d earlier messages and steps left out\]\nAGENT: answer/);
  assert.match(text, /answer 199 x+\n- Bash: npm test \(failed\)\n\nIts plan, with what is done marked x:\n\[x\] Write it\n\[>\] Test it$/);
  assert.ok(!retell(items.slice(0, 3), []).includes('left out'));
});

test('effort: chosen with a prompt, kept with the conversation, and given again after a restart', async () => {
  const boot = world(), w = await boot(), key = await w.hub.launch('claude', { cwd: dir, prompt: 'say one', effort: 'max' });
  assert.deepEqual([w.one.given?.effort, w.s(key).effort], ['max', 'max']);
  await w.hub.send(key, 'say two');
  assert.deepEqual(w.one.calls, [], 'nobody chose, so nothing is set');
  await w.hub.send(key, 'say three', false, 'small', { effort: 'high' });
  assert.deepEqual([w.one.calls, w.s(key).effort, w.s(key).said], [['model small', 'effort high'], 'high', 'three'], 'the model first, because it has levels of its own');
  await w.stop();
  const b = await boot();
  assert.deepEqual([b.s(key).effort, b.s(key).attached], ['high', true]);
  // The same conversation under another account keeps it. Another agent has levels of its own.
  await b.hub.continueWith(key, 'claude-two', 'say four');
  assert.equal(b.s(key).effort, 'high');
  await b.hub.continueWith(key, 'codex', 'say five', '', { effort: 'low' });
  assert.deepEqual([b.codex.given?.effort, b.s(key).effort], ['low', 'low']);
  // One that has no such setting is not sent the prompt.
  Object.assign(b.codex, { setEffort: undefined });
  await assert.rejects(b.hub.send(key, 'say six', false, '', { effort: 'high' }), { code: 'not_possible' });
  assert.equal(b.s(key).said, 'five');
  await b.stop();
});

test('effort: changed at once while it works, without a prompt', async () => {
  const w = await world()(), key = await w.hub.launch('claude', { cwd: dir, prompt: 'hang', effort: 'low' });
  await w.hub.setEffort(key, 'high');
  const s = w.s(key);
  assert.deepEqual([w.one.calls, s.effort, s.execution, s.prompt], [['effort high'], 'high', 'working', 'hang'], 'nothing is sent and nothing stops');
  await assert.rejects(w.hub.setEffort(key, ' '), { code: 'not_possible' });
  await w.hub.release(key);
  await assert.rejects(w.hub.setEffort(key, 'low'), { code: 'not_possible' });
  assert.equal(w.s(key).effort, 'high');
  Object.assign(w.codex, { setEffort: undefined });
  const other = await w.hub.launch('codex', { cwd: dir, prompt: 'hang' });
  await assert.rejects(w.hub.setEffort(other, 'low'), { code: 'not_possible', message: /its own settings/ });
  assert.deepEqual(w.hub.snapshot().adapters.map((a) => a.effortFrom), ['agent', 'agent', undefined]);
  await w.stop();
});

test('a cleared context: the same card with an empty conversation, and what was said can still be read', async () => {
  const boot = world(), w = await boot(), key = await w.hub.launch('claude', { cwd: dir, prompt: 'say one', name: 'Refunds', task: 'Ship it', project: 'Shop', model: 'small', effort: 'high', approvals: 'ask' });
  const other = await w.hub.launch('codex', { cwd: dir, prompt: 'say x' }), old = w.s(key).nativeId, code = w.hub.codeOf(w.s(key));
  w.hub.place([{ key, x: 10, y: 20 }]);
  w.hub.link(key, other);
  await assert.rejects(w.hub.send(key, '/clear'), { code: 'needs_confirmation', message: /forgets everything.*cannot be undone/ });
  assert.equal(w.s(key).nativeId, old, 'not without asking');
  assert.ok((await w.hub.commands({ key })).some((c) => c.name === '/clear'));
  await w.hub.send(key, ' /clear ', true);
  const s = w.s(key);
  assert.deepEqual([s.name, s.task, s.project, s.adapterId, s.model, s.effort, s.attached, s.execution, s.prompt], ['Refunds', 'Ship it', 'Shop', 'claude', 'fake-2', 'high', true, 'idle', 'say one']);
  assert.notEqual(s.nativeId, old);
  assert.deepEqual([w.one.given?.model, w.one.given?.effort, w.one.given?.approvals, w.one.given?.tools?.name, w.one.given?.prompt], ['fake-2', 'high', 'ask', 'control_centre', undefined]);
  assert.deepEqual([w.hub.layout.get(key), w.hub.links.size, w.hub.sessions.size, w.hub.codeOf(s)], [{ key, x: 10, y: 20 }, 1, 2, code]);
  const marked = async (h = w.hub) => (await h.history(key, 100, 'marked')).map((i) => (i.cut ? '---' : i.text));
  assert.deepEqual([await marked(), await w.texts(key)], [['say one', 'one', '---'], ['user: say one', 'agent: one']]);
  await assert.rejects(w.hub.clear(key, true), /Nothing has been said/);

  // An empty conversation cannot be resumed, so after a restart there is another one.
  const empty = s.nativeId;
  await w.stop();
  const b = await boot();
  await b.hub.release(key).catch(() => {});
  await b.hub.send(key, 'say two');
  assert.notEqual(b.s(key).nativeId, empty);
  assert.deepEqual([b.s(key).said, b.s(key).earlier, b.hub.sessions.size], ['two', [{ adapterId: 'claude', nativeId: old, until: b.s(key).earlier[0]!.until, whole: false, cleared: true }], 2]);
  assert.deepEqual(await marked(b.hub), ['say one', 'one', '---', 'say two', 'two']);

  // Who goes on hears only what came after that.
  await b.hub.continueWith(key, 'codex', 'say three');
  const told = readPassed((await b.hub.history(key)).findLast((i) => i.role === 'user')!.text).passed[0]!;
  assert.ok(told.from === 'claude' && /USER: say two/.test(told.text) && !/say one/.test(told.text));
  await b.hub.clear(key, true);
  await b.hub.continueWith(key, 'claude', 'say four');
  assert.deepEqual([readPassed((await b.hub.history(key)).findLast((i) => i.role === 'user')!.text).passed, b.s(key).adapterId, b.s(key).earlier.map((e) => [!!e.cleared, !!e.unused])], [[], 'claude', [[true, false], [false, false], [true, false]]], 'nothing at all if nothing did');
  await b.stop();
});

test('a context is cleared while the agent is at work, or stays as it is if that does not work', async () => {
  const w = await world()(), key = await w.hub.launch('claude', { cwd: dir, prompt: 'hang', name: 'A' });
  await assert.rejects(w.hub.clear(key), { code: 'needs_confirmation', message: /at work, and this interrupts it/ });
  const { launch } = w.one, before = w.s(key);
  w.one.launch = async () => { throw new Error('Not logged in.'); };
  await assert.rejects(w.hub.clear(key, true), /Not logged in/);
  assert.deepEqual([w.s(key).nativeId, w.s(key).earlier, w.s(key).attached], [before.nativeId, [], true]);
  w.one.launch = launch;
  await w.hub.send(key, 'hang');
  await w.hub.clear(key, true);
  assert.deepEqual([w.s(key).execution, w.s(key).earlier.length, w.s(key).lastTurn, kinds(w.hub)], ['idle', 1, null, []]);
  await assert.rejects(w.hub.ask('', '/clear', 'claude'), /Nothing has been said/);
  await w.stop();
});
