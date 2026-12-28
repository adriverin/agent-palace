import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { FakeAdapter, FakeProvider } from '@acc/core/testing';
import { Hub, Store } from '../src/index.ts';
import { setAgent, setUp } from '../src/config.ts';
import { boardCommands, Boards, findBoard, parseBoard, taskAfter } from '../src/kanvas.ts';

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'acc-kanvas-')));
after(() => fs.rmSync(root, { recursive: true, force: true }));
const folder = (name: string) => { const d = path.join(root, name); fs.mkdirSync(d, { recursive: true }); return d; };

const tasks = () => [
  { id: 'DB-1', title: 'Create the tables', state: 'done', deps: [] },
  { id: 'API-1', title: 'Write the endpoint', state: 'doing', deps: ['DB-1'], desc: 'With paging.', notes: [{ by: 'claude', at: '2026-10-20T10:00:00Z', text: 'Started.' }] as object[] },
  { id: 'UI-1', title: 'Show the list', state: 'todo', deps: ['api-1'] },
  { id: 'UI-2', title: 'Choose the colours', state: 'todo' },
];
/** Replaced as a whole, as Kanvas does. */
function save(dir: string, all: object[]) {
  fs.writeFileSync(path.join(dir, 'kanvas.new'), JSON.stringify({ title: 'Shop', tasks: all }));
  fs.renameSync(path.join(dir, 'kanvas.new'), path.join(dir, 'kanvas.json'));
}

test('a board is found from a subfolder and from a linked worktree', () => {
  const main = folder('repo'), sub = folder('repo/src/deep'), tree = path.join(root, 'tree');
  save(main, tasks());
  const git = (...a: string[]) => execFileSync('git', ['-C', main, '-c', 'user.name=T', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...a], { stdio: 'pipe' });
  git('init', '-q');
  git('commit', '-q', '--allow-empty', '-m', 'Start');
  git('worktree', 'add', '-q', tree);
  const board = path.join(main, 'kanvas.json');
  assert.deepEqual([findBoard(sub), findBoard(tree), findBoard(folder('elsewhere'))], [board, board, null]);
  fs.writeFileSync(path.join(tree, 'kanvas.json'), '{}');
  assert.equal(findBoard(tree), path.join(tree, 'kanvas.json'), 'its own comes first');
});

test('states and open questions follow the rules of Kanvas', () => {
  const all = tasks();
  assert.deepEqual(parseBoard('/x/kanvas.json', { tasks: all }).tasks.map((t) => [t.id, t.state]), [['DB-1', 'done'], ['API-1', 'doing'], ['UI-1', 'blocked'], ['UI-2', 'todo']]);
  const asked = (notes: object[]) => parseBoard('/x/kanvas.json', { tasks: [{ ...all[1], notes }] }).tasks[0]!.question;
  assert.equal(asked([{ by: 'claude', text: 'Question: Which one?' }]), 'Which one?');
  assert.equal(asked([{ by: 'claude', text: 'Question: Which one?' }, { by: 'human', text: 'The first.' }]), undefined);
  assert.deepEqual(parseBoard('/x/kanvas.json', { tasks: [null, 3, { title: 'no id' }] }).tasks, [], 'odd content is skipped');
});

test('commands: which task a shell command works on', () => {
  const ids = (shell: string) => boardCommands(shell).map((c) => `${c.verb} ${c.id}`);
  assert.deepEqual(ids('kanvas start API-1 --as claude'), ['start API-1']);
  assert.deepEqual(ids('cd /w && python3 tools/kanvas.py --as claude finish api-1 && git status'), ['finish API-1']);
  assert.deepEqual(ids('K="python3 kanvas.py"\n$K note UI-1 "done; kanvas start UI-2"; ${K} ask UI-1 "Which?"'), ['note UI-1', 'ask UI-1']);
  assert.deepEqual(ids("Bash: kanvas note UI-1 - <<'EOF'\nthen run\nkanvas start UI-2\nEOF\nkanvas finish UI-1"), ['note UI-1', 'finish UI-1']);
  for (const other of ['kanvas show API-1', 'kanvas list', 'echo kanvas start API-1x', 'grep -r "kanvas start API-1" docs', 'cat kanvas.json']) assert.deepEqual(ids(other), [], other);
  const at = folder('a'), other = folder('b');
  for (const d of [at, other]) save(d, tasks());
  const board = path.join(at, 'kanvas.json');
  assert.deepEqual(taskAfter(null, 'kanvas start UI-2', at), { board, id: 'UI-2' });
  assert.deepEqual(taskAfter({ board, id: 'UI-2' }, 'kanvas note API-1 "see UI-2"', at), { board, id: 'UI-2' }, 'a note elsewhere does not change it');
  assert.deepEqual(taskAfter(null, `cd ${other} && kanvas start UI-2`, at)!.board, path.join(other, 'kanvas.json'));
  assert.deepEqual(taskAfter(null, 'kanvas -b ../b/kanvas.json start UI-2', at)!.board, path.join(other, 'kanvas.json'));
});

test('boards are read again when they change, and survive a broken file', async () => {
  const dir = folder('watched'), file = path.join(dir, 'kanvas.json'), told: string[] = [];
  save(dir, tasks());
  const boards = new Boards((b) => told.push(b.tasks[1]!.state), 20);
  assert.equal(boards.get(file)!.tasks.length, 4);
  save(dir, tasks().with(1, { ...tasks()[1]!, state: 'review' }));
  for (const end = Date.now() + 3000; !told.length && Date.now() < end; ) await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(told, ['review']);
  fs.writeFileSync(file, '{ "tasks": [');
  assert.equal(boards.get(file)!.tasks[1]!.state, 'review');
  assert.equal(boards.get(path.join(dir, 'none.json')), null);
  boards.stop();
});

/** A hub over a folder with a board. Restarting keeps the database and the provider. */
async function workspace(name: string) {
  const dir = folder(name), file = path.join(root, `${name}.db`), provider = new FakeProvider(), board = path.join(dir, 'kanvas.json');
  save(dir, tasks());
  const boot = async () => {
    const store = new Store(file), adapter = new FakeAdapter('fake', provider), hub = new Hub(store, [adapter]);
    await hub.start();
    const run = async (key: string, command: string, send = true) => {
      if (send) await hub.send(key, `run ${command}`);
      await hub.respond(key, hub.sessions.get(key)!.requests[0]!.id, { type: 'decision', decision: 'allow' });
    };
    return { hub, adapter, run, task: (key: string) => hub.boardTasks.get(key)?.id, stop: async () => (await hub.stop(), store.close()) };
  };
  return { dir, board, provider, boot };
}

test('a session is linked to the task it starts, for as long as nobody corrects it', async () => {
  const w = await workspace('linked'), a = await w.boot();
  const key = await a.hub.launch('fake', { cwd: w.dir, prompt: 'run kanvas start NO-9' });
  await a.run(key, '', false);
  assert.equal(a.task(key), undefined, 'not on the board');
  await a.run(key, 'kanvas start API-1 --as claude');
  assert.equal(a.task(key), 'API-1');
  assert.deepEqual([a.hub.snapshot().boardTasks, a.hub.snapshot().boards.map((b) => b.title)], [{ [key]: { board: w.board, id: 'API-1' } }, ['Shop']]);
  assert.deepEqual([a.hub.taskDetail(key).text, a.hub.taskDetail(key).notes.length], ['With paging.', 1]);
  a.hub.edit(key, { boardTask: 'ui-2' });
  assert.equal(a.task(key), 'UI-2');
  assert.throws(() => a.hub.edit(key, { boardTask: 'NO-9' }), /no task NO-9/);
  await a.stop();

  const b = await w.boot();
  await b.hub.attach(key, true).catch(() => {});
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(b.task(key), 'UI-2', 'the same old command does not undo the correction');
  await b.run(key, 'kanvas start UI-1');
  assert.equal(b.task(key), 'UI-1', 'a new one counts');
  b.hub.edit(key, { boardTask: '' });
  assert.equal(b.task(key), undefined);
  await b.hub.release(key);
  b.hub.forget(key);
  assert.deepEqual(b.hub.snapshot().boardTasks, {});
  await b.stop();
});

test('a session in a terminal is linked through its conversation', async () => {
  const w = await workspace('terminal'), a = await w.boot();
  w.provider.sessions.set('t', { cwd: w.dir, history: [{ id: '1', role: 'tool', text: 'Bash: kanvas start API-1', status: 'completed' }, { id: '2', role: 'tool', text: 'Bash: kanvas start UI-2', status: 'failed' }], running: true, pending: null });
  a.adapter.elsewhere.add('t');
  a.adapter.emit('t', { kind: 'info', info: { cwd: w.dir } });
  a.adapter.emit('t', { kind: 'connection', connection: 'live' });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(a.task('fake/t'), 'API-1');
  await a.stop();
});

test('a new agent can start with a task, but not with one that is not there', async () => {
  const w = await workspace('launch'), a = await w.boot();
  await assert.rejects(a.hub.launch('fake', { cwd: w.dir, prompt: 'hello', boardTask: 'NO-9' }), /no task NO-9/);
  await assert.rejects(a.hub.launch('fake', { cwd: folder('no-board'), boardTask: 'UI-2' }), /no Kanvas board/);
  assert.equal(a.hub.sessions.size, 0, 'nothing was started');
  assert.equal(a.task(await a.hub.launch('fake', { cwd: w.dir, prompt: 'hello', boardTask: 'UI-2' })), 'UI-2');
  assert.deepEqual([a.hub.board(w.dir)!.tasks.length, a.hub.board('/'), a.hub.board('nonsense')], [4, null, null]);
  await a.stop();
});

test('a question on the board needs the user once, until it is answered there', async () => {
  const w = await workspace('asks'), a = await w.boot();
  const key = await a.hub.launch('fake', { cwd: w.dir, prompt: 'hello', boardTask: 'API-1' });
  const open = () => [...a.hub.inbox.values()].filter((i) => i.kind === 'attention').map((i) => i.detail);
  const note = (by: string, text: string) => { const all = tasks(); all[1]!.notes!.push({ by, at: '', text }); save(w.dir, all); };
  const refresh = () => (a.hub as unknown as { boards: Boards }).boards.refresh();
  note('claude', 'Question: Which page size?');
  await refresh();
  assert.deepEqual(open(), ['Which page size?']);
  a.hub.dismiss([...a.hub.inbox.values()].find((i) => i.kind === 'attention')!.key);
  await a.hub.send(key, 'hello');
  await refresh();
  assert.deepEqual(open(), [], 'dismissed for good');
  note('claude', 'Question: And the order?');
  await refresh();
  assert.deepEqual(open(), ['And the order?']);
  note('human', 'By date.');
  await refresh();
  assert.deepEqual(open(), []);
  await a.stop();
});

test('a question on the board of an agent that was marked as done does not come back after a restart', async () => {
  const w = await workspace('done'), a = await w.boot(), key = await a.hub.launch('fake', { cwd: w.dir, prompt: 'hello', boardTask: 'API-1' });
  const open = (d: typeof a) => [...d.hub.inbox.values()].map((i) => i.kind), refresh = (d: typeof a) => (d.hub as unknown as { boards: Boards }).boards.refresh();
  const ask = (text: string) => { const all = tasks(); all[1]!.notes!.push({ by: 'claude', at: '', text: `Question: ${text}` }); save(w.dir, all); };
  ask('Which page size?');
  await refresh(a);
  assert.deepEqual(open(a), ['finished', 'attention']);
  a.hub.edit(key, { taskState: 'done' });
  assert.deepEqual(open(a), []);
  await a.stop();
  const b = await w.boot();
  b.adapter.emit(b.hub.sessions.get(key)!.nativeId, { kind: 'info', info: { model: 'other' } });
  assert.deepEqual([b.hub.sessions.get(key)!.connection, open(b)], ['live', []]);
  ask('And the order?');
  await refresh(b);
  assert.deepEqual(open(b), ['attention'], 'a new one counts');
  await b.stop();
});

test('agents are added to and removed from the configuration', () => {
  const home = path.join(root, 'home');
  setUp(home);
  const before = setUp(home).config;
  setAgent({ add: { id: 'mine', command: 'my-agent', args: ['--acp'] } }, home);
  setAgent({ add: { id: 'mine', command: 'my-agent', args: ['acp'] } }, home);
  assert.deepEqual(setUp(home).config, { ...before, acp: [{ id: 'mine', command: 'my-agent', args: ['acp'] }] });
  assert.equal(fs.statSync(path.join(home, 'config.json')).mode & 0o777, 0o600);
  assert.throws(() => setAgent({ add: { id: 'codex', command: 'x', args: [] } }, home), /already in use/);
  assert.throws(() => setAgent({ add: { id: '../x', command: 'x', args: [] } }, home), /lower-case/);
  assert.throws(() => setAgent({ add: { id: 'other', command: '', args: [] } }, home), /not a known agent/);
  setAgent({ remove: 'mine' }, home);
  assert.deepEqual(setUp(home).config.acp, []);
  assert.throws(() => setAgent({ remove: 'mine' }, home), /no agent called/);
});
