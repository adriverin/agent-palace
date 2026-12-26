import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { FakeAdapter } from '@acc/core/testing';
import { chooseOnMac } from '../src/ask.ts';
import { Client, Hub, serve, Store, type Change } from '../src/index.ts';
import { badName } from '../src/projects.ts';

const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'acc-projects-')));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const at = (...p: string[]) => path.join(dir, ...p), make = (...p: string[]) => (fs.mkdirSync(at(...p), { recursive: true }), at(...p));
async function boot(file = ':memory:') {
  const store = new Store(file), hub = new Hub(store, [new FakeAdapter('fake')], { info: at('daemon.json') });
  await hub.start();
  const told: Change[] = [];
  hub.listeners.add((c) => told.push(c));
  return { store, hub, told, names: () => hub.snapshot().projects.map((p) => p.name), stop: async () => (await hub.stop(), store.close()) };
}

test('a project can be a folder that is there or a new one, and stays on the list without agents', async () => {
  const file = at('p.db'), one = await boot(file), there = make('work', 'shop');
  assert.equal(await one.hub.addProject({ folder: `${there}/` }), 'shop');
  assert.equal(await one.hub.addProject({ parent: at('work'), name: ' Side project ' }), 'Side project');
  assert.ok(fs.existsSync(at('work', 'Side project', '.git')), 'with Git, unless it is not wanted');
  assert.equal(await one.hub.addProject({ parent: at('work'), name: 'notes', git: false }), 'notes');
  assert.deepEqual(fs.readdirSync(at('work', 'notes')), []);
  assert.deepEqual(one.told.at(-1), { type: 'projects', projects: one.hub.snapshot().projects });
  assert.equal(await one.hub.addProject({ folder: there }), 'shop', 'adding it again changes nothing');
  await one.stop();
  const { hub, names, stop } = await boot(file);
  assert.deepEqual(names(), ['shop', 'Side project', 'notes']);
  hub.removeProject('notes');
  assert.deepEqual([names(), fs.existsSync(at('work', 'notes'))], [['shop', 'Side project'], true], 'its folder is not touched');
  assert.throws(() => hub.removeProject('notes'), /not a project that you added/);
  await stop();
});

test('what would make a mess is refused: names that lead elsewhere, folders in use, and two projects of one name', async () => {
  const { hub, names, stop } = await boot();
  make('a', 'site');
  make('b', 'site');
  fs.writeFileSync(at('a', 'site', 'index.html'), 'x');
  for (const name of ['', '../b', 'x/y', '.hidden', 'a:b']) await assert.rejects(hub.addProject({ parent: at('a'), name }), name ? /cannot contain|begins with a dot/ : /needs a name/);
  await assert.rejects(hub.addProject({ parent: at('a'), name: 'site' }), /already/);
  await assert.rejects(hub.addProject({ parent: at('nowhere'), name: 'x' }), /Not a folder/);
  await assert.rejects(hub.addProject({ folder: '/' }), /not the disk itself/);
  assert.deepEqual([names(), fs.existsSync(at('b', 'x'))], [[], false]);
  await hub.launch('fake', { cwd: at('a', 'site'), prompt: 'say x' });
  await assert.rejects(hub.addProject({ folder: at('b', 'site') }), /project “site” already, in .*\/a\/site/);
  fs.symlinkSync(at('a', 'site'), make('links') + '/site');
  assert.equal(await hub.addProject({ folder: at('links', 'site') }), 'site', 'the same folder by another path');
  assert.equal(badName('x'.repeat(300)), 'This name is too long.');
  await stop();
});

test('one can talk about a project without agents, and an orchestrator can start the first one there', async () => {
  const { hub, stop } = await boot(), folder = make('fresh');
  await hub.addProject({ folder });
  const chat = await hub.ask('fresh', 'say hello', 'fake');
  assert.deepEqual([hub.sessions.get(chat)!.cwd, hub.sessions.get(chat)!.chat], [folder, true]);
  assert.equal(hub.folderOf('fresh'), folder);
  assert.equal(hub.folderOf('unknown'), undefined);
  await stop();
});

test('the window to choose a folder opens only for a page on this Mac, and one at a time', async () => {
  const { hub, stop } = await boot(), asked: string[] = [], done: ((f: string | null) => void)[] = [];
  const choose = (start: string, gone: AbortSignal) => new Promise<string | null>((r) => { asked.push(start); done.push(r); gone.addEventListener('abort', () => r(null)); });
  const server = await serve(hub, { port: 0, token: 'secret', choose }), without = await serve(hub, { port: 0, token: 'secret' });
  server.ready();
  without.ready();
  const c = await Client.connect({ port: server.port, token: 'secret' }), other = await Client.connect({ port: without.port, token: 'secret' });
  const first = c.call('choose_folder', { start: dir }), second = c.call('choose_folder', { start: '/not/there' });
  assert.deepEqual(await first, { folder: null });
  done[1]!(dir);
  assert.deepEqual([await second, asked], [{ folder: dir }, [dir, '']]);
  await assert.rejects(other.call('choose_folder', {}), /Type its path/);
  assert.deepEqual(await c.call('add_project', { parent: dir, name: 'by-call', git: false }), { name: 'by-call' });
  assert.ok(fs.existsSync(at('by-call')));
  for (const x of [c, other]) x.close();
  await Promise.all([server.close(), without.close()]);
  await stop();
});

test('closing the window is an answer and no error', { skip: process.platform !== 'darwin' }, async () => {
  const gone = AbortSignal.abort();
  assert.equal(await chooseOnMac('', gone), null);
});
