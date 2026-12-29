// What is here after the app was stopped as hard as it gets: killed, without a word to anybody.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { after, test } from 'node:test';
import type { Session } from '@acc/core';
import { FakeAdapter, FakeProvider } from '@acc/core/testing';
import { Hub, Store } from '../src/index.ts';

const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'acc-restart-')));
const kills: (() => void)[] = [];
after(() => { for (const k of kills) k(); fs.rmSync(dir, { recursive: true, force: true }); });
let n = 0;
const folder = () => { const f = path.join(dir, `${++n}`); fs.mkdirSync(f); return f; };

/** Everything as in the file, with agents that only have their conversations left, as after a restart of the Mac. */
async function boot(home: string, sessions: Iterable<Session>, more: Partial<FakeAdapter> = {}) {
  const world = new FakeProvider(), store = new Store(path.join(home, 'metadata.db'));
  for (const s of sessions) world.sessions.set(s.nativeId, { cwd: s.cwd, history: [{ id: '1', role: 'user', text: s.prompt }], running: false, pending: null });
  const adapters = ['claude', 'codex'].map((id) => Object.assign(new FakeAdapter(id, world, id), more)), hub = new Hub(store, adapters, { info: path.join(home, 'daemon.json'), settle: 60_000 });
  await hub.start();
  // As when it is killed: nothing is told, and nothing is tidied up.
  let running = true;
  const kill = () => {
    if (!running) return;
    running = false;
    const inside = hub as unknown as { stopped: boolean; due: Map<string, NodeJS.Timeout>; boards: { stop(): void } };
    inside.stopped = true;
    for (const t of inside.due.values()) clearTimeout(t);
    inside.boards.stop(), hub.chain.stop(), hub.limits.stop(), hub.campus.stop(), store.close();
  };
  kills.push(kill);
  return { hub, store, world, kill };
}
const kept = ({ connection: _1, connectionNote: _2, attached: _3, execution: _4, evidence: _5, reported: _6, since: _7, sinceExact: _8, requests: _9, lastTurn: _10, lastEventAt: _11, ...s }: Session) => s;

test('killed at work, and started again: everything is there, and who was at work can go on', async () => {
  const home = folder(), child = spawn(process.execPath, [path.join(import.meta.dirname, 'restart-child.ts'), home], { stdio: ['ignore', 'pipe', 'inherit'] });
  const [line] = await once(createInterface(child.stdout), 'line');
  child.kill('SIGKILL');
  await once(child, 'close');
  // Nobody has said whether it passes on what was said, which is the same as not to.
  const { snapshot: was, keys } = JSON.parse(String(line)) as { snapshot: ReturnType<Hub['snapshot']>; keys: Record<'done' | 'busy' | 'asks' | 'next', string> };
  const a = await boot(home, was.sessions.map((s) => s.session)), now = JSON.parse(JSON.stringify(a.hub.snapshot())) as typeof was;

  for (const l of was.links) if (l.kind === 'then') l.passOn ??= false;
  for (const what of ['tasks', 'projects', 'layout', 'links', 'planned', 'briefs', 'settings', 'devices', 'campus', 'boardTasks'] as const) assert.deepEqual(now[what], was[what], what);
  assert.ok(now.tasks.length && now.projects.length && now.layout.length && now.links.length > 1 && now.planned.length && Object.keys(now.briefs).length && now.campus, 'there was something to lose');
  assert.deepEqual(now.sessions.map((s) => kept(s.session)), was.sessions.map((s) => kept(s.session)));
  assert.equal(now.sessions.find((s) => s.session.key === keys.busy)!.session.plan.length, 2);
  assert.deepEqual(now.adapters.map((x) => x.usage), was.adapters.map((x) => x.usage), 'what is left of the plans, with its age');
  // Those that rested are as before. The others say that they were cut off, also the one that waited for a permission.
  const turn = (name: string) => now.sessions.find((s) => s.session.name === name)!.session.lastTurn;
  assert.deepEqual(['Check the codes', 'Write the form', 'Draw the form', 'Run the tests', 'Release it', 'Lead'].map((x) => [turn(x)!.outcome, !!turn(x)!.stopped]), [['completed', false], ['completed', false], ['failed', false], ['interrupted', true], ['interrupted', true], ['interrupted', true]]);
  assert.deepEqual(now.inbox.map((i) => i.title).sort(), ['Interrupted when the app stopped', 'Interrupted when the app stopped', 'Interrupted when the app stopped', 'Its plan is used up', 'Tabs or spaces?'].sort());
  a.kill();

  // And once more, before anybody has looked.
  const b = await boot(home, was.sessions.map((s) => s.session)), stopped = () => [...b.hub.inbox.values()].filter((i) => i.key.endsWith('#stopped')).map((i) => i.sessionKey);
  assert.deepEqual([stopped().length, b.hub.sessions.get(keys.busy)!.lastTurn!.stopped], [3, true]);
  await b.hub.send(keys.busy, 'say Went on.', true);
  assert.deepEqual([stopped().length, b.hub.sessions.get(keys.busy)!.lastTurn!.stopped, b.hub.sessions.get(keys.busy)!.said], [2, undefined, 'Went on.']);
  const lead = [...b.hub.sessions.values()].find((s) => s.name === 'Lead')!.key;
  b.hub.dismiss(`${lead}#stopped`);
  b.kill();
  const c = await boot(home, was.sessions.map((s) => s.session));
  assert.deepEqual([...c.hub.inbox.keys()].filter((k) => k.endsWith('#stopped')).length, 1, 'what was put away stays away');
  assert.equal(c.hub.sessions.get(lead)!.lastTurn!.stopped, true, 'but its card still says so');
  c.kill();
});

test('a prompt that did not arrive, a question on the board that was put away, and a summary that was due are not forgotten', async () => {
  const home = folder(), a = await boot(home, []);
  const board = { title: 'Shop', tasks: [{ id: 'A-1', title: 'One', state: 'doing', deps: [], notes: [{ by: 'claude', at: '2026-01-05T09:00:00Z', text: 'Question: Which of the two?' }] }, { id: 'A-2', title: 'Two', state: 'doing', deps: [], notes: [{ by: 'claude', at: '2026-01-05T09:00:00Z', text: 'Question: And here?' }] }] };
  fs.writeFileSync(path.join(home, 'kanvas.json'), JSON.stringify(board));
  a.hub.set({ autoSummaries: true, cardSummaries: false });
  const [x, y] = [await a.hub.launch('claude', { cwd: home, project: 'Shop', prompt: 'say One.', boardTask: 'A-1' }), await a.hub.launch('claude', { cwd: home, project: 'Shop', prompt: 'say Two.', boardTask: 'A-2' })] as [string, string];
  assert.deepEqual([x, y].map((k) => a.hub.inbox.get(`${k}#board`)?.detail), ['Which of the two?', 'And here?']);
  a.hub.dismiss(`${x}#board`);
  a.hub.open({ key: `${x}#unsent`, sessionKey: x, kind: 'attention', title: 'Started, but did not get its prompt', detail: 'No network\n\nWrite it all down.', openedAt: 1 });
  a.store.setBrief('project:Shop', { body: { headline: '', status: '', watch: [], next: [] }, madeAt: 1, by: 'Haiku' });
  const sessions = [...a.hub.sessions.values()];
  a.kill();
  const b = await boot(home, sessions);
  assert.deepEqual([b.hub.inbox.has(`${x}#board`), b.hub.inbox.get(`${y}#board`)?.detail, b.hub.inbox.get(`${x}#unsent`)?.detail], [false, 'And here?', 'No network\n\nWrite it all down.']);
  assert.ok((b.hub as unknown as { due: Map<string, unknown> }).due.has('Shop'), 'the project has moved on since its summary');
  b.kill();
});

test('a conversation that its provider deletes after some time is copied before, can be read, and goes on with what was said', async () => {
  const home = folder(), day = 24 * 3_600_000, a = await boot(home, [], { keepsFor: async () => 30 });
  const old = await a.hub.launch('claude', { cwd: home, prompt: 'say The code is 4711.', name: 'Old' }), copies = (a.hub as unknown as { copies: { look(now?: number): Promise<void> } }).copies, files = () => (fs.existsSync(path.join(home, 'conversations')) ? fs.readdirSync(path.join(home, 'conversations')) : []);
  await a.hub.release(old);
  await copies.look();
  assert.deepEqual(files(), [], 'it has time');
  await copies.look(Date.now() + 16 * day);
  assert.equal(files().length, 1);
  assert.equal(fs.statSync(path.join(home, 'conversations', files()[0]!)).mode & 0o777, 0o600);
  const { nativeId } = a.hub.sessions.get(old)!, before = await a.hub.history(old);
  assert.deepEqual(before.map((i) => i.text), ['say The code is 4711.', 'The code is 4711.']);

  a.world.sessions.get(nativeId)!.history = [];
  assert.deepEqual(await a.hub.history(old), before, 'read from the copy');
  await a.hub.send(old, 'say Yes.', true);
  const s = a.hub.sessions.get(old)!;
  assert.notEqual(s.nativeId, nativeId, 'a new conversation behind the same card');
  assert.match(a.world.sessions.get(s.nativeId)!.history[0]!.text, /The code is 4711\./);
  assert.ok((await a.hub.history(old)).some((i) => i.text === 'The code is 4711.'), 'the old part is still shown');
  await a.hub.release(old);
  a.hub.forget(old);
  assert.deepEqual(files(), [], 'its card is removed, and so is the copy');
  a.kill();
});
