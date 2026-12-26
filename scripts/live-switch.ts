// Real agents: one conversation goes from Claude to Codex and back and, if there is a
// second Claude account, to that and back. Each has to know what was said before. An
// account that is used up is a good test, too: the next one has to go on after its error.
import fs from 'node:fs';
import path from 'node:path';
import type { Session } from '@acc/core';
import { accounts } from '../packages/daemon/src/config.ts';
import { removeEmptyTranscriptFolder } from './cleanup.ts';
import { liveDaemon } from './live.ts';

const base = path.resolve(import.meta.dirname, '../.sandbox', `live-switch-${process.pid}`), second = accounts().find((a) => a.configDir);
const live = liveDaemon(base, second ? [second] : []), cwd = path.join(base, 'work'), began = Date.now();
fs.mkdirSync(cwd);
let failed = 0, c = await live.boot(), key = '';
const check = (what: string, ok: boolean, seen: unknown = '') => { if (!ok) failed++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : `  saw: ${JSON.stringify(seen)}`}`); };
const mine = async (): Promise<Session[]> => (await c.call('snapshot')).sessions.map((s: any) => s.session).filter((s: Session) => s.cwd === cwd);
const card = async () => (await mine()).find((s) => s.key === key)!;
/** The end of the turn that started after `since`. */
async function end(since: number): Promise<Session> {
  for (const late = Date.now() + 90_000; Date.now() < late; await new Promise((r) => setTimeout(r, 150))) {
    const s = await card();
    if (s.lastTurn && s.lastTurn.endedAt > since && s.execution !== 'working') return s;
  }
  throw new Error(`no end: ${JSON.stringify(await card())}`);
}
async function goOn(adapter: string, text: string) {
  const since = Date.now();
  await c.call('continue_with', { key, adapter, text });
  const s = await end(since);
  check(`${adapter}: it is the same card, and the only one`, s.adapterId === adapter && (await mine()).length === 1, (await mine()).map((x) => [x.key, x.adapterId]));
  return s;
}
const ask = 'Without using any tool: which two words did I ask you to remember so far? Reply with only those words. If there is just one, reply with only that.';
try {
  const since = Date.now();
  key = (await c.call('launch', { adapter: 'claude', cwd, model: 'haiku', name: 'Two words', prompt: 'Remember the word PAPAYA. Reply only with OK.' })).key;
  await end(since);
  let s = await goOn('codex', ask);
  check('Codex knows what was said with Claude', /papaya/i.test(s.said), s);
  const told = Date.now();
  await c.call('send', { key, text: 'Remember also the word WALRUS. Reply only with OK.' });
  await end(told);
  s = await goOn('claude', ask);
  check('Claude knows what was said with both', /papaya/i.test(s.said) && /walrus/i.test(s.said), s.said || s.lastTurn);
  check('the name stayed', s.name === 'Two words', s.name);
  const prompts = (await c.call('history', { key })).filter((i: any) => i.role === 'user').length;
  check('the page shows one conversation', prompts === 4, prompts);
  if (second) {
    s = await goOn(second.id, ask);
    if (s.lastTurn!.outcome === 'failed') console.log(`     ${second.id} answered: ${s.lastTurn!.error}`);
    else check(`${second.id}: it has the whole conversation`, /papaya/i.test(s.said) && /walrus/i.test(s.said), s.said);
    await live.kill('SIGTERM');
    c = await live.boot();
    check('after a restart the card still has its agent', (await card()).adapterId === second.id, await card());
    s = await goOn('claude', ask);
    check('and back again, with the whole conversation', s.lastTurn!.outcome === 'completed' && /papaya/i.test(s.said) && /walrus/i.test(s.said), s.said || s.lastTurn);
  }
} catch (e) {
  failed++;
  console.log(`FAIL ${(e as Error).message}`);
} finally {
  const s = key ? await card().catch(() => undefined) : undefined, all = s ? [...s.earlier, s].map((x) => `${x.adapterId}/${x.nativeId}`) : [];
  // The second account keeps its conversations elsewhere. This one was made here.
  for (const k of all) if (second && k.startsWith(`${second.id}/`)) {
    const folder = path.join(second.configDir!, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-')), id = k.split('/')[1]!;
    for (const f of [`${id}.jsonl`, id]) fs.rmSync(path.join(folder, f), { recursive: true, force: true });
    if (fs.existsSync(folder) && !fs.readdirSync(folder).length) fs.rmdirSync(folder);
  }
  await live.cleanUp([...new Set(all.filter((k) => !second || !k.startsWith(`${second.id}/`)))]);
  removeEmptyTranscriptFolder(cwd);
}
console.log(`${failed ? `${failed} failed` : 'All passed'} in ${Math.round((Date.now() - began) / 1000)} s`);
process.exit(failed ? 1 : 0);
