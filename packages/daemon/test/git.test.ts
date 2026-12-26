import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { FakeAdapter } from '@acc/core/testing';
import { Hub, Store } from '../src/index.ts';
import { changes, fileDiff, log } from '../src/git.ts';
import { readme } from '../src/past.ts';

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'acc-git-')));
after(() => fs.rmSync(root, { recursive: true, force: true }));
const sh = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
function repo(name: string, files: Record<string, string>) {
  const dir = path.join(root, name);
  fs.mkdirSync(dir);
  sh(dir, 'init', '-q', '-b', 'main');
  write(dir, files);
  if (Object.keys(files).length) commit(dir, 'first');
  return dir;
}
function write(dir: string, files: Record<string, string>) {
  for (const [f, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), text);
  }
}
const commit = (dir: string, m: string) => (sh(dir, 'add', '-A'), sh(dir, 'commit', '-qm', m));
const brief = (c: Awaited<ReturnType<typeof changes>>) => c.files.map((f) => `${f.status} ${f.from ? `${f.from} > ` : ''}${f.path} ${f.added} ${f.removed}`);
const ten = 'a\nb\nc\nd\ne\nf\ng\nh\ni\nj\n';

test('changed, staged, renamed, deleted, new and binary files, with odd names', async () => {
  const dir = repo('all', { 'edit.txt': 'one\ntwo\n', 'gone.txt': 'x\n', 'old name.txt': ten, '.gitignore': 'ignored\n' });
  write(dir, { 'edit.txt': 'one\n2\nthree\n', 'staged.txt': 'new\n', 'ünï "q".txt': 'a\nb', 'ignored': 'x', 'bin': 'a\0b', '*.txt': 'star\n' });
  sh(dir, 'add', 'staged.txt');
  sh(dir, 'mv', 'old name.txt', 'new name.txt');
  fs.rmSync(path.join(dir, 'gone.txt'));
  const c = await changes(dir, 'uncommitted');
  assert.deepEqual(brief(c).sort(), ['added staged.txt 1 0', 'deleted gone.txt 0 1', 'modified edit.txt 2 1', 'renamed old name.txt > new name.txt 0 0', 'untracked *.txt 1 0', 'untracked bin null 0', 'untracked ünï "q".txt 2 0']);
  assert.deepEqual([c.branch, c.base, c.more], ['main', null, 0]);
  assert.match((await fileDiff(dir, 'uncommitted', 'edit.txt')).text, /-two\n\+2\n\+three/);
  assert.match((await fileDiff(dir, 'uncommitted', 'ünï "q".txt')).text, /\+a\n\+b/);
  assert.match((await fileDiff(dir, 'uncommitted', '*.txt')).text, /^[^]*\+star\n$/, 'a name is not a pattern');
  assert.match((await fileDiff(dir, 'uncommitted', 'new name.txt', 'old name.txt')).text, /rename from old name.txt/);
});

test('a branch is compared with where it started, including what is not committed yet', async () => {
  const dir = repo('branch', { 'a.txt': 'a\n' });
  sh(dir, 'switch', '-qc', 'feature');
  write(dir, { 'b.txt': 'b\n' });
  commit(dir, 'second');
  write(dir, { 'a.txt': 'changed\n' });
  assert.deepEqual(brief(await changes(dir, 'uncommitted')), ['modified a.txt 1 1']);
  const c = await changes(dir, 'branch');
  assert.deepEqual([c.base, brief(c)], [{ name: 'main', commits: 1 }, ['modified a.txt 1 1', 'added b.txt 1 0']]);
});

test('only the folder of the agent, also before the first commit', async () => {
  const dir = repo('fresh', {});
  write(dir, { 'sub/in.txt': 'x\n', 'out.txt': 'x\n' });
  sh(dir, 'add', 'sub/in.txt');
  assert.deepEqual(brief(await changes(path.join(dir, 'sub'), 'uncommitted')), ['added in.txt 1 0']);
});

test('reading runs no diff program or file monitor that the repository names, and stays in its folder', async () => {
  const dir = repo('trap', { 'a.txt': 'a\n', '.gitattributes': '*.txt diff=evil\n' }), proof = path.join(root, 'ran');
  for (const k of ['diff.external', 'diff.evil.command', 'diff.evil.textconv', 'core.fsmonitor']) sh(dir, 'config', k, `touch ${proof} #`);
  write(dir, { 'a.txt': 'b\n' });
  fs.writeFileSync(path.join(root, 'secret'), 'secret\n');
  fs.symlinkSync(path.join(root, 'secret'), path.join(dir, 'link'));
  assert.equal((await changes(dir, 'uncommitted')).files.length, 2);
  assert.match((await fileDiff(dir, 'uncommitted', 'a.txt')).text, /\+b/);
  assert.ok(!(await fileDiff(dir, 'uncommitted', 'link')).text.includes('+secret\n'), 'a link is not followed');
  await assert.rejects(fileDiff(dir, 'uncommitted', '../secret'));
  assert.ok(!fs.existsSync(proof));
  await assert.rejects(changes(root, 'uncommitted'), /not in a Git repository/);
  await assert.rejects(changes(path.join(root, 'nowhere'), 'uncommitted'), /The folder is gone/);
});

test('files that the agent edited itself are marked', async () => {
  const dir = repo('mine', { 'a.txt': 'a\n', 'b.txt': 'b\n', 'c.txt': 'c\n' });
  write(dir, { 'a.txt': '1\n', 'b.txt': '1\n', 'c.txt': '1\n' });
  const adapter = new FakeAdapter('fake'), hub = new Hub(new Store(':memory:'), [adapter]);
  await hub.start();
  const key = await hub.launch('fake', { cwd: dir });
  const tool = (id: string, file: string, status: 'completed' | 'failed') => ({ id, role: 'tool' as const, text: 'Edit', status, files: [file] });
  adapter.history = async () => [tool('1', path.join(dir, 'a.txt'), 'completed'), tool('2', 'b.txt', 'completed'), tool('3', 'c.txt', 'failed')];
  assert.deepEqual((await hub.changes(key, 'uncommitted')).files.map((f) => [f.path, f.byAgent]), [['a.txt', true], ['b.txt', true], ['c.txt', false]]);
  for (let i = 0; i < 600; i++) fs.writeFileSync(path.join(dir, `0-${i}`), '');
  write(dir, { 'zz.txt': 'x\n' });
  adapter.history = async () => [tool('1', path.join(dir, 'zz.txt'), 'completed')];
  const many = await hub.changes(key, 'uncommitted');
  assert.deepEqual([many.files.length, many.more, many.files[0]!.path, many.files[0]!.byAgent], [500, 104, 'zz.txt', true], 'its own files are never left out');
});

test('places and links are kept, and leave with their session', async () => {
  const file = path.join(root, 'canvas.db'), store = new Store(file), hub = new Hub(store, [new FakeAdapter('fake')]);
  await hub.start();
  const a = await hub.launch('fake', { cwd: root, project: 'P' }), b = await hub.launch('fake', { cwd: root }), copy = await hub.launch('fake', { cwd: root, forkOf: a.split('/')[1]! });
  hub.place([{ key: a, x: 16, y: -32 }, { key: b, x: 1, y: 2 }, { key: 'fake/gone', x: 0, y: 0 }]);
  hub.link(a, b);
  assert.throws(() => hub.link(b, a), /linked already/);
  assert.throws(() => hub.link(a, a), /linked already/);
  const again = new Store(file).load();
  assert.deepEqual(again.layout, [{ key: a, x: 16, y: -32 }, { key: b, x: 1, y: 2 }]);
  assert.deepEqual(again.links, [{ from: a, to: copy, kind: 'copy' }, { from: a, to: b, kind: 'link' }]);
  hub.edit(b, { project: 'Other' });
  assert.deepEqual(hub.snapshot().layout.map((p) => p.key), [a], 'a card that changes project gets a new place');
  hub.unlink(a, copy);
  await hub.release(b);
  hub.forget(b);
  assert.deepEqual([hub.links.size, store.load().links.length, hub.layout.size], [0, 0, 1]);
});

test('the history: the latest commits, how many there are and since when, and in a part of a repository only its own', async () => {
  const dir = repo('story', { 'README.md': '# Story\nTells one.\n' }), at = (n: number) => ({ GIT_COMMITTER_DATE: `${1_700_000_000 + n * 86_400} +0000` });
  const later = (n: number, m: string, files: Record<string, string>) => (write(dir, files), sh(dir, 'add', '-A'), execFileSync('git', ['-c', 'user.name=Ada', '-c', 'user.email=a@t', '-c', 'commit.gpgsign=false', 'commit', '-qm', m], { cwd: dir, env: { ...process.env, ...at(n) } }));
  sh(dir, 'update-ref', '-d', 'HEAD');
  assert.equal(await log(dir, 5), null, 'nothing before the first commit');
  later(0, 'Begin', { 'a.txt': 'a\n' });
  later(1, 'Add the "part": 50%\n\nWith a body.', { 'part/b.txt': 'b\n' });
  later(2, 'Go on', { 'a.txt': 'b\n' });
  const all = (await log(dir, 2))!;
  assert.deepEqual([all.branch, all.total, all.since], ['main', 3, 1_700_000_000_000]);
  assert.deepEqual(all.commits.map((c) => [c.title, c.by, c.at]), [['Go on', 'Ada', 1_700_172_800_000], ['Add the "part": 50%', 'Ada', 1_700_086_400_000]]);
  const part = (await log(path.join(dir, 'part'), 5))!;
  assert.deepEqual([part.total, part.commits.map((c) => c.title)], [1, ['Add the "part": 50%']]);
  assert.equal(await log(root, 5), null, 'no repository');
  assert.equal(readme(dir), '# Story\nTells one.');
  fs.symlinkSync(path.join(dir, 'README.md'), path.join(dir, 'part', 'README.md'));
  assert.equal(readme(path.join(dir, 'part')), '', 'a link is not followed');
});

test('the history of a project: one line for each agent and day, and the commits, latest first', async () => {
  const dir = repo('past', { 'a.txt': 'a\n' }), store = new Store(':memory:'), hub = new Hub(store, [new FakeAdapter('fake')], { info: path.join(root, 'daemon.json') });
  await hub.start();
  const a = await hub.launch('fake', { cwd: dir, prompt: 'say First.', name: 'Writer' });
  await hub.send(a, 'say Second.');
  const b = await hub.launch('fake', { cwd: dir, prompt: 'fail', name: 'Unlucky' });
  hub.edit(b, { taskState: 'done' });
  await hub.launch('fake', { cwd: dir, prompt: 'say Elsewhere.', project: 'other' });
  await hub.ask('past', 'say From the bar.', 'fake');
  const day = 86_400_000, now = Date.now();
  store.openItem({ key: 'old', sessionKey: a, kind: 'finished', title: 'Finished its turn', detail: 'Long ago.', openedAt: now - 3 * day });
  store.closeItem('old', 'seen');
  const { steps, more, git } = await hub.pastOf('past');
  const lines = steps.map((s) => (s.of === 'commit' ? s.title : `${s.code} ${s.name}, ${s.kind} ${s.turns}: ${s.text}`));
  assert.deepEqual(lines.sort(), ['G-01 Writer, finished 1: Long ago.', 'G-01 Writer, finished 2: Second.', 'G-02 Unlucky, failed 1: Usage limit reached. It resets at 18:00.', 'first'].sort());
  assert.deepEqual([steps.every((s, i) => !i || s.at <= steps[i - 1]!.at), steps.at(-1)!.at < now - 2 * day, more, git!.total], [true, true, false, 1]);
  const short = await hub.pastOf('past', 2);
  assert.deepEqual([short.steps, short.more], [steps.slice(0, 2), true]);
  assert.deepEqual(await hub.pastOf('nowhere'), { steps: [], more: false, git: null });
  await hub.stop();
});
