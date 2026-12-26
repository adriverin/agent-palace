// Real agents: slash commands do in the app what they do in Claude Code and in Codex, and
// each account says what is left of its plan. Uses the smallest model and a few short turns.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { AgentEvent, Command, HistoryItem, Session } from '@acc/core';
import { accounts } from '../packages/daemon/src/config.ts';
import { removeEmptyTranscriptFolder } from './cleanup.ts';
import { liveDaemon } from './live.ts';

const base = path.resolve(import.meta.dirname, '../.sandbox', `live-commands-${process.pid}`), second = accounts().find((a) => a.configDir);
const live = liveDaemon(base, second ? [second] : []), cwd = path.join(base, 'work'), began = Date.now();
// A command of the project, as a user would write one.
fs.mkdirSync(path.join(cwd, '.claude/commands'), { recursive: true });
fs.writeFileSync(path.join(cwd, '.claude/commands/shout.md'), '---\ndescription: Say it with a number\nargument-hint: <word>\n---\nUse no tool. Reply only with this: $ARGUMENTS-417\n');
execFileSync('git', ['init', '-q', cwd]);
const c = await live.boot(), keys: string[] = [], events: { key: string; event: AgentEvent }[] = [];
let failed = 0;
const check = (what: string, ok: boolean, seen: unknown = '') => { if (!ok) failed++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : `  saw: ${JSON.stringify(seen)?.slice(0, 600)}`}`); };
const get = async (key: string): Promise<Session> => (await c.call('snapshot')).sessions.map((s: any) => s.session).find((s: Session) => s.key === key);
async function until<T>(what: string, look: () => Promise<T | undefined | false | null> | T | undefined | false | null): Promise<T> {
  for (const late = Date.now() + 60_000; Date.now() < late; await new Promise((r) => setTimeout(r, 100))) { const v = await look(); if (v) return v; }
  throw new Error(`timed out: ${what}`);
}
c.onChange = (x: any) => { if (x.type === 'event') events.push(x); };
const said = (key: string, since: number) => events.filter((e) => e.key === key && e.event.at >= since).map((e) => e.event);
async function launch(adapter: string, more: object = {}) {
  const { key } = await c.call('launch', { adapter, cwd, name: 'Commands', ...more });
  keys.push(key);
  await c.call('watch', { key });
  return key as string;
}
/** Sends it and returns the answer that is shown but does not count. */
async function aside(key: string, text: string): Promise<string> {
  const since = Date.now(), before = await get(key);
  await c.call('send', { key, text });
  const answer = await until(`an answer to ${text}`, () => said(key, since).flatMap((e) => (e.kind === 'message' && e.role === 'agent' && e.aside ? [e.text] : [])).at(-1));
  const after = await get(key);
  check(`${key.split('/')[0]} ${text}: answered, and no news about the work`, after.lastTurn?.endedAt === before.lastTurn?.endedAt && after.said === before.said && after.prompt === before.prompt, [before.lastTurn, after.lastTurn, after.said]);
  return answer;
}
async function turn(key: string, text: string): Promise<Session> {
  const since = Date.now();
  await c.call('send', { key, text });
  return until(`the end of ${text}`, async () => { const s = await get(key); return (s.lastTurn?.endedAt ?? 0) > since && s.execution !== 'working' && s; });
}
async function compact(key: string) {
  const since = Date.now(), before = await get(key);
  await c.call('send', { key, text: '/compact' });
  const steps = await until('the shortened conversation', () => { const t = said(key, since).flatMap((e) => (e.kind === 'tool' ? [e] : [])); return t.some((e) => e.status !== 'started') && t; });
  await new Promise((r) => setTimeout(r, 1500)); // for whatever follows
  const after = await get(key);
  check(`${key.split('/')[0]} /compact: one step, and no news about the work`, steps.map((s) => s.status).join() === 'started,completed' && after.lastTurn?.endedAt === before.lastTurn?.endedAt && after.execution === 'idle', [steps, after]);
}
const names = (all: Command[]) => all.map((x) => x.name);

async function claude() {
  const listed: Command[] = await c.call('commands', { adapter: 'claude', cwd });
  check('Claude lists its commands before it is started, and those of the folder', ['/compact', '/usage', '/code-review'].every((n) => names(listed).includes(n)) && listed.find((x) => x.name === '/shout')?.hint === '<word>' && !names(listed).includes('/clear'), names(listed));
  const key = await launch('claude', { model: 'haiku' });
  check('and when it runs', names(await c.call('commands', { key })).includes('/shout'));
  const s = await turn(key, '/shout papaya');
  check('a command of the folder is carried out', /papaya-417/i.test(s.said), s.said || s.lastTurn);
  check('/usage shows the plan', /session|week|%/i.test(await aside(key, '/usage ')));
  await aside(key, '/rename Loud words');
  await compact(key);
  const items: HistoryItem[] = await c.call('history', { key });
  check('the conversation shows the command once, and the summary as Claude\'s', items.filter((i) => i.role === 'user').map((i) => i.text).join() === '/shout papaya,/usage ,/rename Loud words,/compact' && items.some((i) => i.role === 'agent' && i.text.startsWith('*Claude shortened')), items.map((i) => [i.id, i.role, i.text.slice(0, 80)]));
  await c.call('release', { key });
  const stored: HistoryItem[] = await until('the stored conversation', async () => { const h: HistoryItem[] = await c.call('history', { key }); return !h.some((i) => i.text.startsWith('/usage')) && h; });
  check('stored: only what was work, also from before the summary', stored.map((i) => i.role).join() === 'user,agent,agent' && stored[0]!.text === '/shout papaya', stored.map((i) => [i.id, i.role, i.text.slice(0, 80)]));
}
async function codex() {
  const listed: Command[] = await c.call('commands', { adapter: 'codex', cwd });
  check('Codex lists commands and skills', ['/compact', '/review', '/status'].every((n) => names(listed).includes(n)) && names(listed).some((n) => n.startsWith('$')), names(listed));
  const key = await launch('codex');
  check('/model low', /low reasoning/.test(await aside(key, '/model low')));
  const s = await turn(key, 'Use no tool. Reply only with OK.');
  check('it answers', /ok/i.test(s.said), s.said || s.lastTurn);
  const status = await aside(key, '/status');
  check('/status shows the settings, the context and the plan', /low reasoning/.test(status) && /k of \d+k tokens/.test(status) && /5 hours .*(left|used up)/.test(status), status);
  await aside(key, '/rename Quiet words');
  await compact(key);
}
async function limits() {
  await c.call('limits');
  for (const a of (await c.call('snapshot')).adapters) check(`${a.id}: ${a.usage?.plan}, ${a.usage?.limits.map((l: any) => `${l.name} ${l.used}% used`).join(', ')}`, !a.usage?.problem && a.usage?.limits.some((l: any) => l.name === '5 hours' && l.resetsAt) && a.usage.limits.some((l: any) => l.name === 'Week'), a.usage);
}
for (const r of await Promise.allSettled([claude(), codex(), limits()])) if (r.status === 'rejected') check(String(r.reason.message), false);
await live.cleanUp(keys);
removeEmptyTranscriptFolder(cwd);
console.log(`${failed ? `${failed} failed` : 'All passed'} in ${Math.round((Date.now() - began) / 1000)} s`);
process.exit(failed ? 1 : 0);
