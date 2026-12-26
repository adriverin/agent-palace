// Real Claude and Codex: a new agent asks what it would ask in its own app, so not
// for a routine step. Real Claude: switching a running agent to auto mode ends the questions about
// routine steps, and it stays that way after the app was restarted. Half a minute.
import fs from 'node:fs';
import path from 'node:path';
import type { Session } from '@acc/core';
import type { Client } from '@acc/daemon';
import { liveDaemon } from './live.ts';

const base = path.resolve(import.meta.dirname, '../.sandbox', `live-permissions-${process.pid}`), live = liveDaemon(base), cwd = path.join(base, 'work');
fs.mkdirSync(cwd);
let failed = 0, c: Client = await live.boot(), asked = 0;
const keys: string[] = [], began = Date.now();
const check = (what: string, ok: boolean, seen: unknown = '') => { if (!ok) failed++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : `  saw: ${JSON.stringify(seen)}`}`); };
const get = async (key: string): Promise<Session> => (await c.call('snapshot')).sessions.map((s: any) => s.session).find((s: Session) => s.key === key);
/** Has it make a file, allows what it asks, and says whether it asked. */
async function touch(key: string, file: string): Promise<boolean> {
  const before = (await get(key)).lastTurn?.endedAt, was = asked;
  await c.call('send', { key, text: `Run exactly this shell command and nothing else: touch ${file}` });
  for (const end = Date.now() + 40_000; ; await new Promise((r) => setTimeout(r, 100))) {
    const s = await get(key);
    for (const r of s.requests) { asked++; await c.call('respond', { key, requestId: r.id, answer: { type: 'decision', decision: 'allow' } }).catch(() => {}); }
    if (s.lastTurn && s.lastTurn.endedAt !== before && s.execution !== 'working') { if (s.lastTurn.error) throw new Error(s.lastTurn.error); break; }
    if (Date.now() > end) throw new Error(`no end: ${s.execution}, ${s.activity}`);
  }
  if (!fs.existsSync(path.join(cwd, file))) throw new Error(`${file} was not made`);
  return asked > was;
}
try {
  // Nothing chosen, as with "New agent". Both at once.
  await Promise.all([['claude', 'haiku'], ['codex', 'gpt-6-luna']].map(async ([adapter, model]) => {
    const { key } = await c.call('launch', { adapter, cwd, model });
    keys.push(key);
    const before = asked, did = await touch(key, `${adapter}.txt`).catch((e: Error) => { check(`${adapter}: ${e.message}`, false); return true; });
    check(`${adapter}: a new agent does not ask for a routine step`, !did && asked === before, (await get(key)).approvals);
  }));
  let key = '';
  for (const model of ['haiku', 'sonnet']) {
    keys.push((key = (await c.call('launch', { adapter: 'claude', cwd, model, approvals: 'ask' })).key));
    check(`${model}: it asks at first`, await touch(key, `${model}-1.txt`));
    const refused = await c.call('approvals', { key, to: 'automatic' }).then(() => '', (e: Error) => e.message);
    console.log(`     ${model}: ${refused || 'switched to automatic'}`);
    if (!refused) break;
    check(`${model}: a refusal leaves it asking`, (await get(key)).approvals === 'user');
  }
  check('it is shown as automatic', (await get(key)).approvals === 'automatic', (await get(key)).approvals);
  check('then it no longer asks for a routine step', !(await touch(key, 'two.txt')));
  await live.kill('SIGTERM');
  c = await live.boot();
  check('after a restart it still does not ask', !(await touch(key, 'three.txt')) && (await get(key)).approvals === 'automatic', (await get(key)).approvals);
  await c.call('approvals', { key, to: 'ask' });
  check('and it can be told to ask again', await touch(key, 'four.txt'));
} catch (e) {
  failed++;
  console.log(`FAIL ${(e as Error).message}`);
} finally {
  await live.cleanUp(keys);
}
console.log(`${failed ? `${failed} failed` : 'All passed'} in ${Math.round((Date.now() - began) / 1000)} s`);
process.exit(failed ? 1 : 0);
