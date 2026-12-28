import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, test } from 'node:test';
import { FakeAdapter } from '@acc/core/testing';
import { Hub, Store } from '../src/index.ts';
import { meantAgent } from '../src/from-subtasks.ts';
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

/** A database as it was when subtasks were notes, with two tasks in it. */
function withNotes(name: string, notes: Record<string, object[]>, fill: (db: DatabaseSync, session: (key: string, o?: { subtask?: string; number?: number; prompt?: string }) => void) => void = () => {}) {
  const file = path.join(dir, name), db = new DatabaseSync(file);
  for (const m of migrations) db.exec(m);
  db.exec(`PRAGMA user_version = ${migrations.length}`);
  for (const [i, [task, subtasks]] of Object.entries(notes).entries()) db.prepare("INSERT INTO tasks (project, name, about, prefix, created_at, subtasks) VALUES ('p', ?, 'The goal', ?, ?, ?)").run(task, task.slice(0, 2).toUpperCase(), i + 1, JSON.stringify(subtasks));
  db.prepare("INSERT INTO projects VALUES ('p', ?, 1)").run(dir);
  const add = db.prepare(`INSERT INTO sessions (key, adapter_id, native_id, origin, name, renamed, project, cwd, branch, task, subtask, number, task_state, model, approvals, activity, prompt, last_turn, question, attached, busy, created_at, last_event_at)
    VALUES (?, 'fake', ?, 'app', ?, 1, 'p', ?, '', 'Video', ?, ?, 'active', '', 'user', '', ?, 'null', 'null', 0, 0, 1, 1)`);
  fill(db, (key, { subtask = '', number = 1, prompt = '' } = {}) => void add.run(`fake/${key}`, key, key, dir, subtask, number, prompt));
  db.close();
  return file;
}
const note = (key: string, number: number, over: object = {}) => ({ key: `subtask:${key}`, number, title: `Step ${key}`, about: `Do ${key}.`, state: 'todo', deps: [], ...over });

test('upgrade: a subtask becomes an agent that has not started, with its description as the prompt', async () => {
  const file = withNotes('notes.db', { Video: [
    note('a', 1, { about: 'Role: researcher. Agent: Claude Code, Opus 5.6, Claude account 2. Find out.' }), note('b', 2, { about: '', deps: ['subtask:a'] }), note('c', 3, { about: 'Agent: Codex, high effort.', deps: ['subtask:b', 'subtask:gone'] }),
  ] }, (db, session) => {
    session('empty', { subtask: 'subtask:a' }); // it was opened from the subtask, and never asked anything
    db.exec("INSERT INTO layout VALUES ('subtask:a', 16, 32), ('fake/empty', 640, 0)");
  });
  const agents = ['fake', 'claude', 'claude-account2', 'codex'].map((id) => new FakeAdapter(id)), store = new Store(file), hub = new Hub(store, agents, { settle: 1 });
  await hub.start();
  const all = [...hub.chain.planned.values()], [a, b, c] = all;
  assert.deepEqual(all.map((p) => [hub.codeOf(p), p.name, p.adapterId, p.prompt, p.cwd]), [
    ['VI-01', 'Step a', 'claude-account2', 'Role: researcher. Agent: Claude Code, Opus 5.6, Claude account 2. Find out.', dir],
    ['VI-02', 'Step b', 'fake', 'Step b', dir], ['VI-03', 'Step c', 'codex', 'Agent: Codex, high effort.', dir],
  ]);
  assert.deepEqual([...hub.links.values()].map((l) => [l.from, l.to, l.kind, l.doneAt]), [[a!.key, b!.key, 'then', undefined], [b!.key, c!.key, 'then', undefined]]);
  assert.deepEqual([hub.sessions.size, hub.layout.get(a!.key)?.x, hub.layout.size], [0, 16, 1], 'the empty agent went, and its card stands where the subtask was');
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual([hub.sessions.size, all.map((p) => p.starts)], [0, ['ok', 'ok', 'ok']], 'nothing starts because of the upgrade');
  await hub.stop();
  store.close();
  assert.ok(fs.existsSync(path.join(dir, 'backups', 'before-subtasks-became-agents.db')), 'the old database is kept');
  const again = new Store(file);
  assert.deepEqual([again.load().planned.length, again.oldSubtasks().subtasks.length], [3, 0], 'it happens once');
  again.close();
});

test('upgrade: an agent that works on a subtask already is its card, and what is done does not come back', async () => {
  const file = withNotes('worked.db', { Video: [note('a', 1), note('b', 2, { state: 'done' }), note('c', 5, { deps: ['subtask:a', 'subtask:b'] })] }, (_, session) => {
    session('first', { subtask: 'subtask:a', number: 1, prompt: 'go' });
    session('second', { subtask: 'subtask:a', number: 2, prompt: 'check' });
    session('own', { number: 3, prompt: 'else' });
  });
  const { hub, get, stop } = await boot(file), [c, ...more] = [...hub.chain.planned.values()];
  assert.deepEqual([['first', 'second', 'own'].map((k) => hub.codeOf(get(`fake/${k}`))), hub.codeOf(c!), more.length], [['VI-01', 'VI-06', 'VI-03'], 'VI-05', 0], 'codes that people have seen stay');
  assert.deepEqual([...hub.links.values()].map((l) => [l.from, l.to]), [['fake/first', c!.key]]);
  await stop();
});

test('who is to do it, from what an agent wrote down', () => {
  const known = ['claude', 'claude-account2', 'codex'], who = (about: string) => meantAgent(about, known, 'none');
  assert.deepEqual(['Agent: Claude account 1, Opus 5.6.\nGo', 'Agent: Claude Code, Opus 5.6, Claude account 2. Read it with Codex', 'agent: codex', 'The agent of the film', '', 'Agent: Gemini'].map(who), ['claude', 'claude-account2', 'codex', 'none', 'none', 'none']);
  assert.equal(meantAgent('Agent: Codex', ['claude'], 'claude'), 'claude', 'one that is not here cannot do it');
});

test('a task goes with what has not started in it, and its agents stay', async () => {
  const { hub, start, get, stop } = await boot(), plan = (o: object) => hub.chain.plan({ adapter: 'fake', cwd: dir, project: 'p', task: 'Video', prompt: 'say y', ...o });
  const a = await start({ task: 'Video' }), b = plan({ after: [a] }), c = plan({ project: 'q' });
  hub.place([{ key: b, x: 16, y: 16 }]);
  hub.removeTask('p', 'Video');
  assert.deepEqual([get(a).task, [...hub.chain.planned.keys()], hub.links.size, hub.layout.has(b)], ['General', [c], 0, false]);
  await stop();
});
