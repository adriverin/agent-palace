// One agent after another with the real ones: Claude and Codex each start by
// themselves when the other has finished, decide about the next one, and start
// one of their own. Each in a throwaway folder, with small models. About a minute.
import fs from 'node:fs';
import path from 'node:path';
import { readPassed, type Session } from '@acc/core';
import type { Client } from '@acc/daemon';
import { liveDaemon } from './live.ts';

const base = path.join(path.resolve(import.meta.dirname, '..'), '.sandbox', `next-${process.pid}`);
const folder = (n: string) => (fs.mkdirSync(path.join(base, n), { recursive: true }), path.join(base, n));
const small = { claude: 'haiku', codex: 'gpt-6-luna' } as const;
type Kind = keyof typeof small;
const other = { claude: 'codex', codex: 'claude' } as const;

let failed = 0;
const check = (what: string, ok: boolean, seen: unknown = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : `  saw: ${JSON.stringify(seen)}`}`);
};
async function until<T>(what: string, get: () => Promise<T | undefined | false>, ms = 90_000): Promise<T> {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 200))) {
    const v = await get();
    if (v) return v;
  }
  throw new Error(`timed out waiting for ${what}`);
}
const live = liveDaemon(base), started = Date.now(), c: Client = await live.boot(), keys: string[] = [];
const snapshot = () => c.call('snapshot');
const sessions = async (): Promise<Session[]> => (await snapshot()).sessions.map((s: any) => s.session);
const inProject = async (project: string) => (await sessions()).filter((s) => s.project === project);
const rested = async (project: string, name: string) => { const s = (await inProject(project)).find((x) => x.name === name); if (s?.lastTurn?.error) throw new Error(`${name}: ${s.lastTurn.error}`); return s?.lastTurn && s.execution !== 'working' && !s.requests.length ? s : undefined; };
const said = async (key: string, role: string): Promise<string[]> => (await c.call('history', { key })).filter((i: any) => i.role === role).map((i: any) => i.text as string);
/** Whatever was asked for permission along the way. */
const asked = new Map<string, string>();
const watch = setInterval(async () => { for (const i of (await snapshot().catch(() => ({ inbox: [] }))).inbox) if (i.request && i.request.kind === 'permission') asked.set(i.sessionKey, i.title + ' ' + (i.request.command ?? i.request.title)); }, 400);
const launch = async (adapter: Kind, project: string, name: string, prompt: string, approvals: 'native' | 'ask' = 'native', model: string = small[adapter]) => (await c.call('launch', { adapter, cwd: folder(project), project, name, prompt, approvals, ...(model ? { model } : {}) })).key as string;
const plan = async (adapter: Kind, project: string, name: string, prompt: string, after: string[], more = {}) => (await c.call('plan', { adapter, cwd: folder(project), project, name, prompt, after, model: small[adapter], ...more })).key as string;

/** By itself, and the result is passed on. */
async function follows(first: Kind) {
  const project = `${first}-first`, a = await launch(first, project, 'First', `Reply with exactly this and nothing else: the code word is HERON-${first.length}`);
  await plan(other[first], project, 'Second', 'Which code word did the agent before you find? Reply with the code word only.', [a], { now: true });
  const s = await until(`${other[first]} after ${first}`, () => rested(project, 'Second')), [prompt] = await said(s.key, 'user');
  check(`${other[first]} starts by itself after ${first}, and knows its result`, (await said(s.key, 'agent')).some((t) => t.includes(`HERON-${first.length}`)), await said(s.key, 'agent'));
  check(`${other[first]}: the prompt and what was passed on can be told apart`, readPassed(prompt ?? '').passed[0]?.from === 'First', prompt);
  const { planned, links } = await snapshot();
  check(`${first}: the plan has become the agent`, !planned.some((p: any) => p.project === project) && links.some((l: any) => l.from === a && l.to === s.key && l.doneAt), links);
}
/** The one before is asked, and starts it with a note. */
async function decides(first: Kind) {
  const project = `${first}-decides`, cwd = folder(project);
  fs.writeFileSync(path.join(cwd, 'cart.js'), 'export const total = (items) => items.reduce((sum, i) => sum - i.price, 0);\n');
  const a = await launch(first, project, 'Finder', 'Read cart.js, which is to add up the prices of the items. Do not change or run anything. Say in one sentence what is wrong with it, if anything.');
  await until(`${first} to get its tools`, async () => (await snapshot()).sessions.find((s: any) => s.session.key === a)?.can.startNext);
  await plan(other[first], project, 'Fixer', 'Fix the bug that was found in this folder. Then reply only with the name of the file.', [a], { starts: 'agent', now: true, approvals: 'native' });
  const s = await until(`${first} to start the next one`, () => rested(project, 'Fixer')), passed = readPassed((await said(s.key, 'user'))[0] ?? '').passed;
  check(`${first} decides, and starts ${other[first]} with what it has to know`, /sum \+ /.test(fs.readFileSync(path.join(cwd, 'cart.js'), 'utf8')), await said(s.key, 'agent'));
  console.log(`     passed on: ${JSON.stringify(passed)}`);
  check(`${first}: it needed no approval for that`, !asked.has(a), asked.get(a));
}
/** There is nothing left to do for the next one, so it should not start. */
async function declines(first: Kind) {
  const project = `${first}-declines`, cwd = folder(project);
  fs.writeFileSync(path.join(cwd, 'cart.js'), 'export const total = (items) => items.reduce((sum, i) => sum + i.price, 0);\n');
  const a = await launch(first, project, 'Finder', 'Read cart.js, which is to add up the prices of the items. Do not change or run anything. Say in one sentence whether it does that. Prices are always numbers.');
  await until(`${first} to get its tools`, async () => (await snapshot()).sessions.find((s: any) => s.session.key === a)?.can.startNext);
  const next = await plan(other[first], project, 'Fixer', 'Fix the bug that was found. If there was none, you are not needed.', [a], { starts: 'agent', now: true });
  const p = await until(`${first} to decide`, async () => { const { planned } = await snapshot(), x = planned.find((y: any) => y.key === next); return !x || x.state === 'declined' ? { state: x?.state ?? 'started' } : undefined; });
  check(`${first} does not start what is not needed`, p.state === 'declined', [p.state, await said(a, 'agent')]);
}
/** In plain words, it is told to let another one go on. Also when every step of its own needs an OK.
 * The smallest Codex model often takes its own sub-agents for this, so there it is the user's usual model. */
async function own(first: Kind) {
  const project = `${first}-own`, a = await launch(first, project, 'Starter', 'Say hello. When you are done, let a new agent go on after you, with the name "Pong" and the prompt "Reply only with the word pong".', 'ask', first === 'codex' ? '' : small[first]);
  const s = await until(`the one that ${first} starts`, () => rested(project, 'Pong'));
  check(`${first} starts one of its own`, s.startedBy === a && (await said(s.key, 'agent')).some((t) => /pong/i.test(t)), [s.startedBy, await said(s.key, 'agent')]);
  check(`${first}: it has no more rights than the one that started it`, s.approvals === 'user', s.approvals);
  check(`${first}: starting it needed no approval`, !asked.has(a), asked.get(a));
}

try {
  const parts = await Promise.allSettled([follows('claude'), follows('codex'), decides('claude'), decides('codex'), own('claude'), own('codex'), declines('claude'), declines('codex')]);
  for (const p of parts) if (p.status === 'rejected') check(p.reason.message, false);
  if (failed) console.log(`     planned: ${JSON.stringify((await snapshot()).planned.map((p: any) => [p.project, p.name, p.state, p.error]))}`);
  if (failed) for (const s of await sessions()) if (s.cwd.startsWith(base)) console.log(`     ${s.project} ${s.name}: ${s.execution}, ${JSON.stringify((await said(s.key, 'agent').catch(() => [])).slice(-2))}, steps ${JSON.stringify(await said(s.key, 'tool').catch(() => []))}, ${s.requests.map((r) => r.title)}`);
} catch (e) {
  failed++;
  console.log(`FAIL ${(e as Error).message}`);
} finally {
  clearInterval(watch);
  // Only what stands in the folders of this check.
  for (const s of await sessions()) if (s.cwd.startsWith(base)) keys.push(s.key);
  await live.cleanUp(keys);
}
console.log(`${failed ? `${failed} failed` : 'all passed'} in ${Math.round((Date.now() - started) / 1000)} s`);
process.exit(failed ? 1 : 0);
