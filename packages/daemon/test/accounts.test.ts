import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { FakeAdapter } from '@acc/core/testing';
import { accounts, readConfig, setAccount, setUp, signIn } from '../src/config.ts';
import { Hub, Store, type Change } from '../src/index.ts';

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'acc-accounts-')));
after(() => fs.rmSync(root, { recursive: true, force: true }));
let n = 0;
/** A user with these Claude accounts, and a folder for the app. */
function someone(...accounts: string[]) {
  const user = path.join(root, `user${++n}`), home = path.join(user, 'app');
  fs.mkdirSync(user);
  const account = (d: string) => {
    fs.mkdirSync(path.join(user, d, 'sessions'), { recursive: true });
    fs.writeFileSync(path.join(user, d === '.claude' ? '.claude.json' : `${d}/.claude.json`), '{}');
  };
  for (const d of accounts) account(d);
  const file = path.join(home, 'config.json'), saved = () => JSON.parse(fs.readFileSync(file, 'utf8')), save = (c: object) => fs.writeFileSync(file, JSON.stringify(c));
  return { user, home, account, saved, save, ids: () => setUp(home, user).config.claude.map((a) => a.id) };
}

test('a Claude account that is added later is found, and one that was taken out stays out', () => {
  const u = someone('.claude', '.claude-work');
  assert.deepEqual(u.ids(), ['claude', 'claude-work']);
  u.account('.claude-late');
  fs.mkdirSync(path.join(u.user, '.claude-empty'));
  assert.deepEqual(accounts(u.home, u.user).map((a) => a.id), ['claude', 'claude-work', 'claude-late']);
  assert.equal(u.saved().claude.length, 2, 'looking changes nothing');
  assert.deepEqual(u.ids(), ['claude', 'claude-work', 'claude-late']);
  // By hand, as before there was a command.
  u.save({ ...u.saved(), port: 7555, claude: u.saved().claude.filter((a: { id: string }) => a.id !== 'claude-work') });
  u.account('.claude-third');
  assert.deepEqual([u.ids(), u.ids()], [['claude', 'claude-late', 'claude-third'], ['claude', 'claude-late', 'claude-third']]);
  assert.equal(u.saved().port, 7555);
  assert.equal(fs.statSync(path.join(u.home, 'config.json')).mode & 0o777, 0o600);
});

test('a config from before: what was there at its first start was taken out, what came later is new', async () => {
  const u = someone('.claude', '.claude-out');
  setUp(u.home, u.user);
  await new Promise((r) => setTimeout(r, 30));
  u.account('.claude-late');
  const { claudeFound: _, ...old } = u.saved();
  u.save({ ...old, claude: [{ id: 'claude' }] });
  // Where the file system does not say when a folder was made, nothing comes back by mistake.
  const dated = fs.statSync(path.join(u.user, '.claude-late')).birthtimeMs > fs.statSync(path.join(u.home, 'token')).birthtimeMs;
  assert.deepEqual(u.ids(), dated ? ['claude', 'claude-late'] : ['claude']);
  assert.deepEqual(u.saved().claudeFound.sort(), ['.claude-late', '.claude-out']);
});

test('an account with a name of its own is not added twice, and a name in use is left alone', () => {
  const u = someone('.claude');
  setUp(u.home, u.user);
  u.save({ ...u.saved(), claude: [{ id: 'claude' }, { id: 'job', configDir: path.join(u.user, '.claude-work') }], acp: [{ id: 'claude-x', command: 'x', args: [] }] });
  u.account('.claude-work');
  u.account('.claude-x');
  assert.deepEqual(u.ids(), ['claude', 'job']);
});

test('accounts are added and taken out by a command', () => {
  const u = someone('.claude', '.claude-work'), other = path.join(u.user, 'My Stuff');
  assert.equal(setAccount({ remove: 'claude-work' }, u.home, u.user), 'claude-work');
  assert.deepEqual(u.ids(), ['claude']);
  assert.throws(() => setAccount({ remove: 'claude-work' }, u.home, u.user), /no Claude account called/);
  setAccount({ add: `${path.join(u.user, '.claude-work')}/` }, u.home, u.user);
  assert.throws(() => setAccount({ add: path.join(u.user, '.claude-work') }, u.home, u.user), /already/);
  assert.throws(() => setAccount({ add: path.join(u.user, '.claude') }, u.home, u.user), /already/);
  assert.throws(() => setAccount({ add: other }, u.home, u.user), /Sign in there first: CLAUDE_CONFIG_DIR='.*My Stuff' claude auth login/);
  u.account('My Stuff');
  assert.equal(setAccount({ add: other }, u.home, u.user), 'my-stuff');
  setAccount({ remove: 'claude' }, u.home, u.user);
  assert.deepEqual(u.ids(), ['claude-work', 'my-stuff']);
  assert.equal(setAccount({ add: path.join(u.user, '.claude') }, u.home, u.user), 'claude');
  assert.deepEqual(readConfig(u.home, u.user).claude.at(-1), { id: 'claude' }, 'the usual one has no folder: naming it would select another config');
  assert.equal(signIn(), 'claude auth login');
});

test('an account can join while the app runs, and the pages hear of it before its sessions', async () => {
  const hub = new Hub(new Store(':memory:'), [new FakeAdapter('one')]), late = new FakeAdapter('two'), heard: Change[] = [];
  await hub.start();
  hub.listeners.add((c) => void heard.push(c));
  late.plan = { limits: [] };
  await hub.add(late);
  await hub.add(new FakeAdapter('two'));
  assert.equal(heard.filter((c) => c.type === 'adapters').length, 1);
  const first = heard[0]!;
  assert.deepEqual(first.type === 'adapters' && first.adapters.map((a) => a.id), ['one', 'two']);
  assert.deepEqual([hub.has('two'), hub.has('three'), hub.agentIds()], [true, false, ['one', 'two']]);
  assert.ok(await hub.launch('two', { cwd: root }));
  await hub.stop();
});
