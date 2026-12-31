// Real Claude and Codex: the effort of an agent is changed while it works, without a prompt. Says from
// when on it holds, which is what the page tells the user. A few short turns, under a minute.
// Only one of them with its name as an argument.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ModelChoice, Session } from '@acc/core';
import { liveDaemon } from './live.ts';

const base = path.resolve(import.meta.dirname, '../.sandbox', `live-effort-${process.pid}`), live = liveDaemon(base), keys: string[] = [];
let failed = 0;
const c = await live.boot();
const check = (what: string, ok: boolean, seen: unknown = '') => { if (!ok) failed++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : `  saw: ${JSON.stringify(seen)}`}`); };
const card = async (key: string): Promise<Session> => (await c.call('snapshot')).sessions.map((s: any) => s.session).find((s: Session) => s.key === key);
async function until(what: string, f: () => unknown) {
  for (const late = Date.now() + 75_000; Date.now() < late; await new Promise((r) => setTimeout(r, 100))) if (await f()) return;
  throw new Error(`waited for: ${what}`);
}

async function drive(adapter: string, wanted: RegExp) {
  const cwd = path.join(base, adapter), m = ((await c.call('models', { adapter })) as ModelChoice[]).find((x) => wanted.test(x.id) && x.efforts?.includes('low') && x.efforts.includes('high'));
  fs.mkdirSync(cwd);
  if (!m) return check(`${adapter}: a small model with levels`, false);
  // Claude tells its commands the level of the step that they belong to.
  const step = (file: string) => `sh -c 'echo "level=$CLAUDE_EFFORT" > ${file}; sleep 8'`;
  const { key } = await c.call('launch', { adapter, cwd, model: m.id, effort: 'low', ...(adapter === 'claude' ? { approvals: 'automatic' } : {}), name: `Effort of ${adapter}`, prompt: `Run these two commands with your shell tool, in the foreground, the second only after the first has ended. Then reply only with OK.\n1. ${step('one')}\n2. ${step('two')}` });
  keys.push(key);
  const said = (file: string) => { try { return fs.readFileSync(path.join(cwd, file), 'utf8').trim(); } catch { return ''; } };
  await until(`${adapter}: its first command`, () => said('one'));
  await c.call('set_effort', { key, effort: 'high' });
  await until(`${adapter}: the new level on the card`, async () => (await card(key)).effort === 'high');
  const s = await card(key);
  check(`${adapter}: changed while it works, and it works on`, s.execution === 'working' && !said('two'), [s.execution, said('two')]);
  await until(`${adapter}: its end`, async () => (await card(key)).lastTurn);
  const end = await card(key);
  check(`${adapter}: the turn is finished as usual`, end.lastTurn!.outcome === 'completed' && !!said('two'), end.lastTurn);
  if (adapter === 'claude') check('claude: it holds from the next step on', said('one') === 'level=low' && said('two') === 'level=high', [said('one'), said('two')]);
  check(`${adapter}: and stays`, end.effort === 'high', end.effort);
  if (adapter !== 'codex') return;
  // Codex notes down for each turn what it began with, and again if that changes.
  const levels = () => {
    const home = path.join(process.env.CODEX_HOME ?? path.join(os.homedir(), '.codex'), 'sessions'), file = fs.readdirSync(home, { recursive: true, encoding: 'utf8' }).find((f) => f.includes(key.split('/')[1]!));
    return !file ? [] : fs.readFileSync(path.join(home, file), 'utf8').split('\n').filter(Boolean).map((x) => JSON.parse(x)).filter((x) => x.type === 'turn_context').map((x) => x.payload.effort);
  };
  const first = levels();
  check('codex: the turn that ran kept its level', first.length > 0 && first.every((x) => x === 'low'), first);
  await c.call('send', { key, text: 'Reply only with OK.', confirmed: true });
  await until('codex: its second end', async () => ((await card(key)).lastTurn?.endedAt ?? 0) > end.lastTurn!.endedAt);
  check('codex: the next one has the new level', levels().at(-1) === 'high', levels());
}
try {
  const all = { claude: /sonnet/, codex: /luna/ }, only = process.argv[2];
  await Promise.all(Object.entries(all).filter(([a]) => !only || a === only).map(([a, m]) => drive(a, m)).map((p) => p.catch((e: Error) => check(e.message, false))));
} finally {
  await live.cleanUp(keys);
}
console.log(failed ? `${failed} failed` : 'All passed');
process.exit(failed ? 1 : 0);
