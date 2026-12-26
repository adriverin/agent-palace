// Real Claude and Codex: each lists its models, starts with the one that was chosen, and goes
// on with another one that was chosen for a prompt, also after a restart of the app. Uses the
// smallest models and a few short turns. About a minute.
import fs from 'node:fs';
import path from 'node:path';
import type { ModelChoice, Session } from '@acc/core';
import { liveDaemon } from './live.ts';

const base = path.resolve(import.meta.dirname, '../.sandbox', `live-models-${process.pid}`), live = liveDaemon(base), began = Date.now(), keys: string[] = [];
let failed = 0, c = await live.boot();
const check = (what: string, ok: boolean, seen: unknown = '') => { if (!ok) failed++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : `  saw: ${JSON.stringify(seen)}`}`); };
const card = async (key: string): Promise<Session> => (await c.call('snapshot')).sessions.map((s: any) => s.session).find((s: Session) => s.key === key);
/** Sends it and waits for the end of the turn. */
async function say(key: string, text: string, model?: string): Promise<Session> {
  const since = Date.now();
  await c.call('send', { key, text, confirmed: true, ...(model ? { model } : {}) });
  return end(key, since);
}
async function end(key: string, since: number): Promise<Session> {
  for (const late = Date.now() + 60_000; Date.now() < late; await new Promise((r) => setTimeout(r, 150))) {
    const s = await card(key);
    if (s?.lastTurn && s.lastTurn.endedAt > since && s.execution !== 'working') return s;
  }
  throw new Error(`no end: ${JSON.stringify(await card(key))}`);
}
const used = (all: ModelChoice[], id: string) => all.find((m) => m.id === id)?.reported ?? id;
/** What it runs with after a restart, if nobody chooses again. */
const after: Record<string, () => Promise<void>> = {};

async function drive(adapter: string, first: RegExp, then: RegExp) {
  const cwd = path.join(base, adapter), all: ModelChoice[] = await c.call('models', { adapter });
  fs.mkdirSync(cwd);
  const [a, b] = [all.find((m) => first.test(m.id)), all.find((m) => then.test(m.id))];
  check(`${adapter}: lists its models, ${all.length} of them`, !!a && !!b, all.map((m) => m.id));
  if (!a || !b) return;
  const since = Date.now(), { key } = await c.call('launch', { adapter, cwd, model: a.id, name: `Models of ${adapter}`, prompt: 'Reply only with OK.' });
  keys.push(key);
  let s = await end(key, since);
  check(`${adapter}: starts with ${a.name}`, s.model === used(all, a.id) && s.lastTurn!.outcome === 'completed', [s.model, s.lastTurn]);
  s = await say(key, 'Reply only with OK again.', b.id);
  check(`${adapter}: goes on with ${b.name}`, s.model === used(all, b.id) && s.lastTurn!.outcome === 'completed', [s.model, s.lastTurn]);
  s = await say(key, 'And once more.');
  check(`${adapter}: and stays with it`, s.model === used(all, b.id), s.model);
  after[adapter] = async () => {
    const s = await say(key, 'And a last time.');
    check(`${adapter}: also after a restart of the app`, s.model === used(all, b.id) && s.lastTurn!.outcome === 'completed', [s.model, s.lastTurn]);
  };
}
const guarded = (all: Promise<void>[]) => Promise.all(all.map((p) => p.catch((e: Error) => check(e.message, false))));
try {
  await guarded([drive('claude', /^haiku$/, /^claude-haiku-4-5/), drive('codex', /^gpt-6-luna$/, /^gpt-5\.6-luna$/)]);
  await live.kill('SIGTERM');
  c = await live.boot();
  await guarded(Object.values(after).map((f) => f()));
} finally {
  await live.cleanUp(keys);
}
console.log(`${failed ? `${failed} failed` : 'All passed'} in ${Math.round((Date.now() - began) / 1000)} s`);
process.exit(failed ? 1 : 0);
