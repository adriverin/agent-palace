import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, test } from 'node:test';
import { FakeAdapter } from '@acc/core/testing';
import { Hub, Store } from '../src/index.ts';
import { migrations } from '../src/store.ts';

const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'acc-codes-')));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
async function boot(file = ':memory:') {
  const store = new Store(file), hub = new Hub(store, [new FakeAdapter('fake')], { info: path.join(dir, 'daemon.json'), settle: 5 });
  await hub.start();
  const start = (o: object = {}) => hub.launch('fake', { cwd: dir, project: 'p', prompt: 'say x', ...o });
  const plan = (o: object = {}) => hub.chain.plan({ adapter: 'fake', cwd: dir, project: 'p', prompt: 'say y', starts: 'ok', ...o });
  const code = (key: string) => hub.codeOf(hub.sessions.get(key) ?? hub.chain.planned.get(key)!), cards = (task: string) => hub.tasks.get(`p\n${task}`)!.subtasks ?? [];
  return { store, hub, start, plan, code, cards, stop: async () => (await hub.stop(), store.close()) };
}

test('subtasks and agents of a task share its numbers, and an agent on a subtask has the code of that', async () => {
  const { hub, start, plan, code, cards, stop } = await boot();
  hub.addTask('p', 'Upload to GitHub');
  const readme = hub.saveSubtask('p', 'Upload to GitHub', { title: 'Write the readme' });
  const alone = await start({ task: 'Upload to GitHub' }), later = plan({ task: 'upload to github' });
  hub.saveSubtask('p', 'Upload to GitHub', { title: 'Tag the release' });
  const on = await start({ task: 'Upload to GitHub', subtask: readme }), second = await start({ task: 'Upload to GitHub', subtask: 'utg-01' }), loose = await start(), other = await start({ project: 'q' });
  assert.deepEqual([alone, later, on, second, loose, other].map(code), ['UTG-02', 'UTG-03', 'UTG-01', 'UTG-01.2', 'G-01', 'G-01']);
  assert.deepEqual(cards('Upload to GitHub').map((c) => c.number), [1, 4]);
  assert.deepEqual([hub.sessions.get(on)!.name, hub.sessions.get(alone)!.name], ['Write the readme', 'say x'], 'named after its subtask');
  await assert.rejects(start({ task: 'Upload to GitHub', subtask: 'UTG-09' }), /There is no subtask "UTG-09"/);
  await assert.rejects(start({ subtask: readme }), /Say which task/);
  assert.equal(hub.sessions.size, 5, 'nothing was started for those');
  await stop();
});

test('a code stays as long as the agent stays where it is, and says where it belongs once it moves', async () => {
  const file = path.join(dir, 'moves.db'), one = await boot(file), { hub, start, code } = one;
  hub.addTask('p', 'Places');
  const map = hub.saveSubtask('p', 'Places', { title: 'Draw the map' }), a = await start({ task: 'Places' }), b = await start({ task: 'Places' });
  hub.editTask('p', 'Places', 'Cities');
  hub.edit(a, { name: 'Renamed', taskState: 'done' });
  assert.deepEqual([a, b].map(code), ['PL-02', 'PL-03'], 'also when the task has another name now');
  hub.edit(b, { subtask: map });
  assert.equal(code(b), 'PL-01');
  await one.stop();
  const two = await boot(file);
  assert.deepEqual([a, b].map(two.code), ['PL-02', 'PL-01']);
  two.hub.removeSubtask('p', 'Cities', map);
  assert.deepEqual([two.code(b), two.hub.sessions.get(b)!.subtask], ['PL-01', ''], 'the number is free, so it can keep it');
  two.hub.edit(b, { task: '' });
  assert.equal(two.code(b), 'G-01');
  two.hub.edit(a, { project: 'q' });
  assert.equal(two.code(a), 'G-01');
  two.hub.removeTask('p', 'Cities');
  await two.stop();
});

test('a planned agent has its code from the beginning, and keeps it when it starts', async () => {
  const { hub, start, plan, code, stop } = await boot();
  hub.addTask('p', 'Release');
  const check = hub.saveSubtask('p', 'Release', { title: 'Check it' }), a = plan({ task: 'Release' }), b = plan({ task: 'Release', subtask: check }), c = plan();
  await start({ task: 'Release' });
  assert.deepEqual([a, b, c].map(code), ['RL-02', 'RL-01', 'G-01']);
  assert.deepEqual([a, b].map((k) => hub.chain.planned.get(k)!.name), ['say y', 'Check it']);
  const [x, y, z] = [await hub.chain.start(a), await hub.chain.start(b), await hub.chain.start(c)];
  assert.deepEqual([x, y, z].map(code), ['RL-02', 'RL-01', 'G-01']);
  assert.deepEqual([x, y].map((k) => [hub.sessions.get(k)!.name, hub.sessions.get(k)!.standIn]), [['say y', true], ['Check it', false]], 'a name that was only the prompt can still be replaced');
  const d = plan({ task: 'Release' });
  hub.chain.replan(d, { prompt: 'say z' });
  assert.deepEqual([hub.chain.planned.get(d)!.name, code(d)], ['say z', 'RL-04']);
  hub.chain.replan(d, { name: 'Last' });
  hub.chain.replan(d, { prompt: 'say zz', task: '' });
  assert.deepEqual([hub.chain.planned.get(d)!.name, code(d)], ['Last', 'G-02']);
  await stop();
});

test('upgrade: what is there already gets its codes in the order it came about', async () => {
  const file = path.join(dir, 'old.db'), db = new DatabaseSync(file);
  for (const m of migrations.slice(0, 9)) db.exec(m);
  db.exec('PRAGMA user_version = 9');
  const row = db.prepare(`INSERT INTO sessions (key, adapter_id, native_id, origin, name, renamed, project, cwd, branch, task, task_state, model, approvals, activity, prompt, last_turn, question, attached, busy, created_at, last_event_at)
    VALUES (?, 'fake', ?, 'app', ?, ?, 'p', ?, '', ?, 'active', '', 'user', '', ?, 'null', 'null', 0, 0, ?, 1)`);
  row.run('fake/late', 'late', 'push it to github', 0, dir, 'Ship it', 'push it to github, with a good message', 9);
  row.run('fake/early', 'early', 'push', 1, dir, 'Ship it', 'push', 2);
  row.run('fake/loose', 'loose', 'A title', 0, dir, '', 'something else', 1);
  const long = 'In case we are not, we should be able to use the slash commands of the agents that we have here';
  row.run('fake/planned', 'planned', long.slice(0, 80), 1, '', '', long, 1);
  row.run('fake/path', 'path', '/var/folders/x/Screenshot.png', 0, '', '', 'something else', 1);
  row.run('fake/lead', 'lead', 'Lead', 1, dir, '', '', 1);
  db.exec("INSERT INTO orchestrators VALUES ('fake/lead', 'p', 't')");
  db.prepare("INSERT INTO tasks (project, name, created_at, subtasks) VALUES ('p', 'Ship it', 1, ?)").run(JSON.stringify([{ key: 'subtask:1', number: 3, title: 'Test', about: '', state: 'todo', deps: [] }]));
  db.close();
  const { hub, code, stop } = await boot(file);
  assert.deepEqual(['fake/early', 'fake/late', 'fake/loose', 'fake/lead'].map(code), ['SI-04', 'SI-05', 'G-01', ''], 'subtasks keep the numbers that people have seen');
  assert.deepEqual(['late', 'early', 'loose', 'planned', 'path'].map((k) => hub.sessions.get(`fake/${k}`)!.standIn), [true, false, false, true, true], 'only a name that is how a prompt begins');
  assert.deepEqual([hub.sessions.get('fake/lead')!.directs, hub.sessions.get('fake/lead')!.chat], ['p', false]);
  await stop();
});

test('work that was given no task goes to the default one of its project, which the user can rename but not remove', async () => {
  const { hub, start, plan, code, stop } = await boot(), of = (key: string) => (hub.sessions.get(key) ?? hub.chain.planned.get(key)!).task, names = () => [...hub.tasks.values()].filter((t) => t.project === 'p').map((t) => t.name);
  hub.addTask('p', 'Release');
  assert.deepEqual(names(), ['Release'], 'it is only made when something needs it');
  const a = await start(), b = plan(), c = await start({ task: 'Release' }), lead = await hub.launch('fake', { cwd: dir, directs: 'p' });
  assert.deepEqual([a, b, c, lead].map(of), ['General', 'General', 'Release', '']);
  assert.throws(() => hub.removeTask('p', 'General'), /cannot be removed/);
  hub.editTask('p', 'General', 'Odds and ends');
  assert.deepEqual([a, b].map((k) => [of(k), code(k)]), [['Odds and ends', 'G-01'], ['Odds and ends', 'G-02']]);
  hub.edit(a, { task: '' });
  assert.equal(code(a), 'G-01', 'it is there already');
  const d = plan({ task: 'Release' });
  hub.removeTask('p', 'Release');
  assert.deepEqual([c, d].map((k) => [of(k), code(k)]), [['Odds and ends', 'G-03'], ['Odds and ends', 'G-04']]);
  hub.edit(a, { project: 'q' });
  assert.deepEqual([of(a), code(a), names()], ['General', 'G-01', ['Odds and ends']]);
  hub.addTask('r', 'general');
  assert.equal(of(await start({ project: 'r' })), 'general', 'a task of this name is the default one');
  await stop();
});

test('upgrade: agents without a task keep their codes in the default one, also where the user has a task of that name', async () => {
  const file = path.join(dir, 'loose.db'), one = await boot(file), a = await one.start(), b = await one.start({ project: 'q' }), c = one.plan();
  one.hub.addTask('p', 'Later');
  await one.stop();
  const db = new DatabaseSync(file);
  db.exec("UPDATE sessions SET task = ''; UPDATE planned SET body = json_set(body, '$.task', ''); DELETE FROM tasks WHERE name = 'General'");
  db.exec("INSERT INTO tasks (project, name, created_at, prefix) VALUES ('p', 'General', 1, 'GN')");
  db.close();
  const { hub, code, stop } = await boot(file);
  assert.deepEqual([a, b, c].map((k) => [(hub.sessions.get(k) ?? hub.chain.planned.get(k)!).task, code(k)]), [['General 2', 'G-01'], ['General', 'G-01'], ['General 2', 'G-02']]);
  await stop();
});
