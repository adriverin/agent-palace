import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { FakeAdapter } from '@acc/core/testing';
import type { Rhythm } from '../src/cards.ts';
import { Hub, Store, type AgentBrief, type Change } from '../src/index.ts';

// Each summary costs the user something, so most of this is about when there is none.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-cards-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (what: string, f: () => boolean) => { for (let i = 0; i < 400; i++) { if (f()) return; await pause(5); } throw new Error(`waited for: ${what}`); };
const quick: Rhythm = { delay: 5, minute: 60_000, pause: 60_000 };
/** Long enough for anything that should not happen to happen. */
const quiet = () => pause(60);

async function boot(o: { file?: string; cards?: Partial<Rhythm>; adapters?: FakeAdapter[] } = {}) {
  const adapters = o.adapters ?? [new FakeAdapter()], hub = new Hub(new Store(o.file ?? ':memory:'), adapters, { cards: { ...quick, ...o.cards } }), problems: string[] = [];
  hub.listeners.add((c: Change) => { if (c.type === 'card_problem') problems.push(c.problem); });
  await hub.start();
  return { hub, adapter: adapters[0]!, problems, asked: () => adapters.flatMap((a) => a.calls.filter((c) => c.startsWith('oneOff'))), brief: (key: string) => hub.briefs.get(key)?.body as AgentBrief | undefined };
}
const long = 'say The refund was off by a cent because every line was rounded by itself. It is rounded once now, at the end, and all of the tests pass.';
/** It stays at work after this. */
const working = `plan Look at how refunds are added up | ${'Correct it and test it '.repeat(4)}`;

test('a card gets its summary once the agent has stopped, and only one, also after a restart', async () => {
  const file = path.join(dir, 'once.db'), one = await boot({ file }), key = await one.hub.launch('fake', { cwd: dir, prompt: long, name: 'Fixer' });
  await until('the summary', () => !!one.brief(key));
  const { prompt, said } = one.hub.sessions.get(key)!;
  assert.deepEqual([one.brief(key)!.goal, one.brief(key)!.of], ['Finish Fixer', { prompt, said, busy: false }]);
  await quiet();
  assert.equal(one.asked().length, 1);
  await one.hub.stop();
  const two = await boot({ file });
  await quiet();
  assert.equal(two.asked().length, 0, 'nothing has changed meanwhile');
  await two.hub.stop();
});

test('what fits on a card needs no summary, but a short prompt after others does', async () => {
  const { hub, asked } = await boot(), key = await hub.launch('fake', { cwd: dir, prompt: 'say hello' });
  await quiet();
  assert.equal(asked().length, 0);
  await hub.send(key, long);
  await until('the first', () => asked().length === 1);
  await until('it is written', () => hub.briefs.has(key));
  await hub.send(key, 'say yes');
  await until('the second', () => asked().length === 2);
  assert.match(asked()[1]!, /before what follows: goal "Finish say hello"/, 'it knows what "yes" is an answer to');
  await hub.stop();
});

test('switched off, nothing is asked, and switching it on catches up', async () => {
  const { hub, asked } = await boot();
  hub.set({ cardSummaries: false });
  const key = await hub.launch('fake', { cwd: dir, prompt: long });
  await quiet();
  assert.equal(asked().length, 0);
  hub.set({ cardSummaries: true });
  await until('the summary', () => hub.briefs.has(key));
  hub.set({ cardSummaries: false });
  await hub.send(key, `${long} Again.`);
  await quiet();
  assert.equal(asked().length, 1);
  await hub.stop();
});

test('while it works: nothing for the prompt, then as often as chosen, and only if something happened', async () => {
  const { hub, adapter, asked } = await boot({ cards: { minute: 10 } }), step = (i: number) => adapter.emit(id, { kind: 'tool', toolId: `t${i}`, name: 'shell', summary: `Bash: step ${i}`, status: 'started' }); // 15 minutes are 150 ms
  const key = await hub.launch('fake', { cwd: dir, prompt: working }), id = key.split('/')[1]!;
  await quiet();
  assert.equal(asked().length, 0, 'none for the prompt');
  await until('the first', () => asked().length === 1);
  await pause(250);
  assert.equal(asked().length, 1, 'nothing has happened since');
  for (let i = 0; i < 20; i++) step(i);
  await until('the one for the steps', () => asked().length === 2);
  for (let i = 20; i < 40; i++) step(i);
  await quiet();
  assert.equal(asked().length, 2, 'the next has to wait');
  await hub.stop();
});

test('while it works: only once it has stopped, if the user wants that, and another choice counts at once', async () => {
  const { hub, adapter, asked } = await boot({ cards: { minute: 10 } });
  hub.set({ cardMinutes: 0 });
  const key = await hub.launch('fake', { cwd: dir, prompt: working }), id = key.split('/')[1]!;
  await pause(250);
  assert.equal(asked().length, 0);
  hub.set({ cardMinutes: 5 });
  await until('it is late already', () => asked().length === 1);
  hub.set({ cardMinutes: 0 });
  adapter.emit(id, { kind: 'tool', toolId: 't', name: 'shell', summary: 'Bash: a step', status: 'started' });
  await pause(250);
  assert.equal(asked().length, 1);
  await hub.interrupt(key);
  await until('it has stopped', () => asked().length === 2);
  await hub.stop();
});

test('with another model it is tried at once, because what was wrong with the last one says nothing about it', async () => {
  const adapter = new FakeAdapter(), real = adapter.oneOff.bind(adapter);
  adapter.oneOff = async (q, schema, model) => { if (model !== 'small') throw new Error('Usage limit reached.'); return real(q, schema, model); };
  const { hub, problems, brief } = await boot({ adapters: [adapter], cards: { pause: 3_600_000 } }), a = await hub.launch('fake', { cwd: dir, prompt: long });
  await until('the reason', () => problems.length === 1);
  hub.set({ summaryModels: { fake: { id: 'small', name: 'Small' } } });
  await until('the text', () => !!brief(a));
  assert.deepEqual([problems, hub.briefs.get(a)!.by], [['Usage limit reached.', ''], 'Small']);
  await hub.stop();
});

test('if it cannot be written, it says why and leaves the provider alone for a while', async () => {
  const adapter = new FakeAdapter(), real = adapter.oneOff.bind(adapter);
  let tries = 0;
  adapter.oneOff = async () => { tries++; throw new Error('Usage limit reached.'); };
  const { hub, problems, brief } = await boot({ adapters: [adapter], cards: { pause: 200 } });
  const [a, b] = [await hub.launch('fake', { cwd: dir, prompt: long }), await hub.launch('fake', { cwd: dir, prompt: `${long} Too.` })];
  await until('the reason', () => problems.length === 1);
  await quiet();
  assert.ok(tries <= 2, 'no more than were on their way');
  assert.deepEqual([problems, hub.snapshot().cardProblem], [['Usage limit reached.'], 'Usage limit reached.']);
  adapter.oneOff = real;
  await until('both', () => !!brief(a) && !!brief(b));
  assert.deepEqual(problems, ['Usage limit reached.', '']);
  await hub.stop();
});

test('no provider gets to see what another one was told, unless the user chose it', async () => {
  const one = new FakeAdapter('one'), two = new FakeAdapter('two');
  (one as { oneOff?: unknown }).oneOff = undefined;
  const { hub, brief } = await boot({ adapters: [one, two] }), a = await hub.launch('one', { cwd: dir, prompt: long }), b = await hub.launch('two', { cwd: dir, prompt: long });
  await until('its own', () => !!brief(b));
  await quiet();
  assert.equal(brief(a), undefined);
  hub.set({ summariesBy: 'two' });
  await until('the other', () => !!brief(a));
  await hub.stop();
});
