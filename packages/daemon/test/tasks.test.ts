import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, test } from 'node:test';
import { FakeAdapter } from '@acc/core/testing';
import { Hub, Store, type Change } from '../src/index.ts';
import { migrations } from '../src/store.ts';

const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'acc-tasks-')));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
async function boot(file = ':memory:') {
  const store = new Store(file), hub = new Hub(store, [new FakeAdapter('fake')], { info: path.join(dir, 'daemon.json') });
  await hub.start();
  const names = (project = 'p') => [...hub.tasks.values()].filter((t) => t.project === project).map((t) => t.name);
  const start = (o: object) => hub.launch('fake', { cwd: dir, project: 'p', prompt: 'say x', ...o });
  return { store, hub, names, start, get: (key: string) => hub.sessions.get(key)!, stop: async () => (await hub.stop(), store.close()) };
}

test('agents share a task by its name, whoever gives it to them', async () => {
  const { hub, names, start, get, stop } = await boot();
  assert.equal(hub.addTask('p', '  Ship   it '), 'Ship it');
  assert.throws(() => hub.addTask('p', 'ship IT'), /has a task "Ship it" already/);
  assert.throws(() => hub.addTask('p', ' '), /needs a name/);
  hub.addTask('q', 'Ship it'); // another project
  const a = await start({ task: 'ship it' }), b = await start({ task: 'Write the guide' });
  assert.equal(get(a).task, 'Ship it', 'the same one, however it is written');
  assert.deepEqual(names(), ['Ship it', 'Write the guide'], 'made when an agent brings it along');
  hub.edit(b, { task: 'Ship it' });
  hub.edit(b, { name: 'B' });
  assert.equal(get(b).task, 'Ship it');
  hub.edit(b, { project: 'q' });
  assert.equal(get(b).task, 'General', 'a task belongs to its project');
  const lead = await start({ directs: 'p', task: 'Everything' });
  assert.equal(get(lead).task, 'Everything');
  assert.ok(!names().includes('Everything'), 'an orchestrator stands above the tasks');
  await stop();
});

test('renaming keeps agents and places; removing keeps the agents', async () => {
  const { hub, names, start, get, stop } = await boot();
  const a = await start({ task: 'One' }), b = await start({ task: 'One' }), c = await start({ task: 'Two' });
  hub.place([{ key: a, x: 16, y: 32 }]);
  assert.throws(() => hub.editTask('p', 'One', 'two'), /has a task "Two" already/);
  assert.throws(() => hub.editTask('p', 'Three', 'x'), /There is no task/);
  hub.editTask('p', 'One', 'one');
  assert.deepEqual([names(), get(a).task, get(b).task, hub.layout.get(a)], [['Two', 'one'], 'one', 'one', { key: a, x: 16, y: 32 }]);
  hub.removeTask('p', 'one');
  assert.deepEqual([names(), get(a).task, get(c).task, hub.layout.has(a)], [['Two', 'General'], 'General', 'Two', false]);
  await stop();
});

test('a card goes where it was dropped, and a task stays where its last agent left it', async () => {
  const file = path.join(dir, 'places.db'), one = await boot(file);
  const a = await one.start({ task: 'One' });
  one.hub.addTask('p', 'Zwei', { about: ' Later ', at: { x: 800, y: 0 } });
  one.hub.editTask('p', 'Zwei', 'Zwei', 'It has to work\nby Friday ');
  one.hub.editTask('p', 'Zwei', 'Two'); // keeps what was written about it
  one.hub.place([{ key: a, x: 160, y: 48 }], [{ project: 'p', name: 'Two', x: 640, y: 16 }, { project: 'p', name: 'gone', x: 1, y: 1 }]);
  const told: string[] = [];
  one.hub.listeners.add((c) => told.push(c.type));
  one.hub.edit(a, { task: 'Two', at: { x: 640, y: 16 } });
  assert.ok(told.indexOf('placed') < told.indexOf('session'), 'it is never seen in the wrong place');
  assert.ok(!told.includes('unplaced'));
  await one.stop();
  const { hub, get, stop } = await boot(file);
  assert.deepEqual([...hub.tasks.values()].map(({ createdAt: _, ...t }) => t), [{ project: 'p', name: 'One', about: '', prefix: 'ON', x: 160, y: 48 }, { project: 'p', name: 'Two', about: 'It has to work\nby Friday', prefix: 'ZW', x: 640, y: 16 }]);
  assert.deepEqual([get(a).task, hub.layout.get(a)], ['Two', { key: a, x: 640, y: 16 }]);
  await stop();
});

test('upgrade: tasks of agents become tasks, and nobody is asked because no mode was named', () => {
  const file = path.join(dir, 'old.db');
  const db = new DatabaseSync(file);
  for (const m of migrations.slice(0, 4)) db.exec(m);
  db.exec('PRAGMA user_version = 4');
  const row = db.prepare(`INSERT INTO sessions (key, adapter_id, native_id, origin, name, renamed, project, cwd, branch, task, task_state, model, approvals, activity, last_turn, question, attached, busy, created_at, last_event_at)
    VALUES (?, ?, ?, 'app', '', 0, 'p', '/p', '', ?, 'active', '', ?, '', 'null', 'null', 0, 0, ?, 1)`);
  row.run('claude/a', 'claude', 'a', 'Ship', 'user', 5);
  row.run('claude-x/b', 'claude-x', 'b', 'Ship', 'automatic', 3);
  row.run('codex/c', 'codex', 'c', '', 'user', 4);
  row.run('claude/lead', 'claude', 'lead', 'Lead', 'unknown', 1);
  db.exec("INSERT INTO orchestrators VALUES ('claude/lead', '', 't')");
  db.close();
  const store = new Store(file), { tasks, sessions, devices } = store.load();
  assert.deepEqual([tasks, devices], [[{ project: 'p', name: 'Ship', about: '', prefix: '', createdAt: 3 }], []]);
  assert.deepEqual(sessions.map((s) => s.approvals), ['unknown', 'automatic', 'user', 'unknown']);
  store.close();
});

test('subtasks and their dependencies belong to the main task, independent of agents', async () => {
  const file = path.join(dir, 'subtasks.db'), first = await boot(file);
  first.hub.addTask('p', 'Release');
  first.hub.addTask('q', 'Release');
  const save = first.hub.saveSubtask.bind(first.hub, 'p', 'Release');
  assert.throws(() => save({ title: '  ' }), /needs a title/);
  const api = save({ title: ' Update  API ', about: '  Keep v1. ' });
  const ui = save({ title: 'Build UI', deps: [api, api] });
  const test = save({ title: 'Test', deps: [ui] });
  assert.throws(() => save({ key: api, deps: [test] }), /cycle/);
  assert.throws(() => first.hub.saveSubtask('q', 'Release', { title: 'Other', deps: [api] }), /from this task/);
  save({ key: api, state: 'done' });
  first.hub.place([{ key: api, x: 16, y: 16 }, { key: ui, x: 352, y: 16 }]);
  const told: Change[] = [], listen = (c: Change) => void told.push(c);
  first.hub.listeners.add(listen);
  first.hub.editTask('p', 'Release', 'Launch', 'Go live');
  first.hub.listeners.delete(listen);
  assert.deepEqual(told.map((c) => c.type), ['together'], 'nobody sees a task that is half renamed');
  await first.stop();
  const { hub, stop } = await boot(file);
  const cards = () => hub.tasks.get('p\nLaunch')!.subtasks!;
  assert.equal(hub.sessions.size, 0);
  assert.deepEqual(cards()[0], { key: api, number: 1, title: 'Update API', about: 'Keep v1.', state: 'done', deps: [] });
  assert.deepEqual(cards()[1]!.deps, [api]);
  assert.equal(hub.layout.get(api)?.x, 16);
  hub.removeSubtask('p', 'Launch', api);
  assert.deepEqual(cards()[0]!.deps, []);
  assert.equal(hub.layout.has(api), false);
  assert.throws(() => hub.saveSubtask('p', 'Launch', { key: api, title: 'Gone' }), /no longer exists/);
  hub.removeTask('p', 'Launch');
  assert.equal(hub.layout.has(ui), false);
  assert.equal(hub.tasks.get('q\nRelease')?.subtasks, undefined);
  await stop();
});
