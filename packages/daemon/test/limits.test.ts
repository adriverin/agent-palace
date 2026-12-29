import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { FakeAdapter } from '@acc/core/testing';
import { Client, Hub, serve, Store, type Change } from '../src/index.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-limits-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
let n = 0;
async function setup(limits: object = {}) {
  const store = new Store(path.join(dir, `${++n}.db`)), one = new FakeAdapter('claude', undefined, 'claude'), two = new FakeAdapter('codex', undefined, 'codex'), hub = new Hub(store, [one, two], { limits }), changes: Change[] = [];
  one.plan = { plan: 'pro', limits: [{ name: '5 hours', used: 20 }] };
  two.plan = 'Not signed in\nstack';
  await hub.start();
  hub.listeners.add((c) => changes.push(c));
  const asked = (a: FakeAdapter) => a.asked.filter((c) => c === 'usage').length, said = () => changes.flatMap((c) => (c.type === 'usage' ? [c] : []));
  return { hub, one, two, asked, said, usage: (id: string) => hub.snapshot().adapters.find((a) => a.id === id)!.usage, stop: async () => (await hub.stop(), store.close()) };
}
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

test('limits are read when a page opens, not each time, and what failed keeps the last numbers', async () => {
  const t = await setup({ opened: 1000 });
  assert.equal(t.asked(t.one), 0, 'nobody looks yet');
  t.hub.limits.opened();
  t.hub.limits.opened();
  await pause(5);
  t.hub.limits.opened();
  assert.deepEqual([t.asked(t.one), t.usage('claude')!.plan, t.usage('codex')!.problem], [1, 'pro', 'Not signed in']);
  t.one.plan = 'No network';
  await t.hub.limits.refresh();
  assert.deepEqual([t.usage('claude')!.limits[0]!.used, t.usage('claude')!.problem], [20, 'No network']);
  assert.equal(t.said().length, 4);
  // An answer mentions them, so they work again. The same again is no news.
  t.hub.limits.heard('claude', { plan: 'pro', limits: [{ name: '5 hours', used: 25 }], at: 5 });
  t.hub.limits.heard('claude', { plan: 'pro', limits: [{ name: '5 hours', used: 25 }], at: 6 });
  assert.deepEqual([t.usage('claude'), t.said().length], [{ plan: 'pro', limits: [{ name: '5 hours', used: 25 }], at: 6 }, 5]);
  await t.stop();
});

test('limits are read again after turns, and while a page is open', async () => {
  const t = await setup({ turn: 0, retry: 0, watched: 20 });
  await pause(60);
  assert.equal(t.asked(t.one), 0, 'no page is open');
  const key = await t.hub.launch('claude', { cwd: dir, prompt: 'say hello' });
  await pause(5);
  assert.deepEqual([t.asked(t.one), t.asked(t.two)], [1, 0]);
  // Looking at the limits is no turn, or it would never end.
  await t.hub.send(key, '/usage');
  await pause(5);
  assert.equal(t.asked(t.one), 1);
  const server = await serve(t.hub, { port: 0, token: 'x' });
  server.ready();
  const c = await Client.connect({ port: server.port, token: 'x' });
  await pause(80);
  assert.ok(t.asked(t.one) > 2 && t.asked(t.two) > 0);
  assert.deepEqual((await c.call('commands', { key })).map((x: any) => x.name), ['/compact', '/usage', '/review', '/clear'], 'the last one is of this app');
  assert.equal((await c.call('commands', { adapter: 'codex', cwd: dir })).length, 3);
  await assert.rejects(c.call('commands', { adapter: 'codex', cwd: '/nowhere' }), /Not a folder/);
  assert.deepEqual([(await c.call('models', { key })).length, (await c.call('models', { adapter: 'codex' }))[1].id], [3, 'small']);
  await assert.rejects(c.call('models', {}), /"adapter" must be text/);
  await c.call('send', { key, text: 'say on', model: 'small' });
  assert.equal(t.hub.sessions.get(key)!.model, 'fake-2');
  await assert.rejects(c.call('send', { key, text: 'say on', model: 1 }), /"model" must be text/);
  c.close();
  await pause(30);
  assert.equal(t.hub.clients.size, 0);
  await server.close();
  await t.stop();
});
