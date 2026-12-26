// Orchestrators and summaries with the real agents: Claude directs a Codex
// agent and Codex directs a Claude agent, each in a throwaway folder. Uses
// small models. Takes about a minute.
import fs from 'node:fs';
import path from 'node:path';
import type { Session } from '@acc/core';
import type { Client } from '@acc/daemon';
import { liveDaemon } from './live.ts';

const base = path.join(path.resolve(import.meta.dirname, '..'), '.sandbox', `lead-${process.pid}`);
const folder = (n: string) => (fs.mkdirSync(path.join(base, n), { recursive: true }), path.join(base, n));
const small = { claude: 'haiku', codex: 'gpt-6-luna' } as const;
type Kind = keyof typeof small;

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

const live = liveDaemon(base), started = Date.now();
const c: Client = await live.boot();
const snapshot = () => c.call('snapshot');
const get = async (key: string): Promise<Session> => (await snapshot()).sessions.map((s: any) => s.session).find((s: Session) => s.key === key);
const idle = (key: string) => until(`${key} to finish`, async () => { const s = await get(key); return s.lastTurn && s.execution !== 'working' && !s.requests.length ? s : undefined; });
const said = async (key: string, role: string): Promise<string[]> => (await c.call('history', { key })).filter((i: any) => i.role === role).map((i: any) => i.text as string);

async function direct(lead: Kind, worker: Kind) {
  const project = `${lead}-leads`, cwd = folder(project);
  const w = (await c.call('launch', { adapter: worker, cwd, project, name: 'Worker', prompt: 'The code word is HERON. Reply only: ok', approvals: 'ask', model: small[worker] })).key as string;
  keys.push(w);
  const first = await idle(w);
  if (first.lastTurn?.error) throw new Error(`${worker}: ${first.lastTurn.error}`);
  const o = (await c.call('launch', { adapter: lead, cwd: '', directs: project, approvals: 'ask', model: small[lead], prompt: 'Ask the agent called Worker for the code word it was given. Wait until it has answered, read its answer, then call report_project with the code word in the headline. Then reply with the code word only.' })).key as string;
  keys.push(o);
  const end = await idle(o);
  if (end.lastTurn?.error) throw new Error(`${lead}: ${end.lastTurn.error}`);
  check(`${lead} directs ${worker}: it passes a prompt on, signed`, (await said(w, 'user')).some((t) => t.startsWith('[From the orchestrator "Orchestrator"]')), await said(w, 'user'));
  check(`${lead} directs ${worker}: it reads the answer`, /HERON/.test((await said(o, 'agent')).at(-1) ?? ''), await said(o, 'agent'));
  const all = await snapshot();
  check(`${lead} directs ${worker}: its report is shown`, /HERON/i.test(all.briefs[`project:${project}`]?.body.headline ?? ''), all.briefs);
  check(`${lead} directs ${worker}: its tools needed no approval`, !all.inbox.some((i: any) => i.sessionKey === o && i.request), all.inbox);
  check(`${lead} directs ${worker}: the line is drawn`, all.links.some((l: any) => l.kind === 'lead' && l.from === o && l.to === w), all.links);
}

/** A plan, if the agent makes one, and a summary written by either provider. */
async function summary(by: Kind) {
  const project = `${by}-sums`, cwd = folder(project);
  const key = (await c.call('launch', { adapter: by, cwd, project, name: 'Planner', approvals: 'native', model: small[by], prompt: `Use your ${by === 'claude' ? 'task list tools (TaskCreate, TaskUpdate)' : 'plan tool (update_plan)'} to plan three steps: write a.txt containing "a", write b.txt containing "b", say done. Do them, and mark each step as completed when it is.` })).key as string;
  keys.push(key);
  await until('the plan or the end', async () => { const s = await get(key); for (const r of s.requests) if (r.kind === 'permission') await c.call('respond', { key, requestId: r.id, answer: { type: 'decision', decision: 'allow' } }).catch(() => {}); return s.lastTurn && s.execution !== 'working' && !s.requests.length; });
  const s = await get(key);
  check(`${by}: its plan arrives and is ticked off`, s.plan.length >= 3 && s.plan.every((p) => p.state === 'done'), [s.plan, s.lastTurn?.error]);
  return { project, key };
}

const keys: string[] = [];
try {
  // All of them end before anything is deleted, also when one fails.
  const parts = await Promise.allSettled([summary('claude'), summary('codex'), direct('claude', 'codex'), direct('codex', 'claude')] as const);
  for (const p of parts) if (p.status === 'rejected') check(p.reason.message, false);
  const [a, b] = parts.map((p) => (p.status === 'fulfilled' ? p.value : undefined));
  for (const by of ['claude', 'codex'] as const) {
    const about = by === 'claude' ? b : a;
    if (!about) continue;
    const { key } = about, before = new Set((await snapshot()).sessions.map((x: any) => x.session.key));
    await c.call('settings', { summariesBy: by });
    const from = Date.now();
    await c.call('summarise', { key });
    const { briefs, sessions } = await snapshot();
    check(`${by} writes a summary (${((Date.now() - from) / 1000).toFixed(1)} s): "${briefs[key]?.body.goal}" / "${briefs[key]?.body.progress}" / ${briefs[key]?.body.stage}`, !!briefs[key]?.body.goal && !!briefs[key].body.progress);
    // Other agents of the user, or of another check, may start at the same moment. They have a project folder.
    const fresh = sessions.map((x: any) => x.session).filter((x: Session) => !before.has(x.key) && !(x.cwd.includes('/.sandbox/live-')));
    check(`${by}: the question does not show up as a session`, !fresh.length, fresh.map((x: Session) => [x.key, x.cwd, x.prompt.slice(0, 60)]));
  }
} catch (e) {
  failed++;
  console.log(`FAIL ${(e as Error).message}`);
} finally {
  await live.cleanUp(keys);
}
console.log(`${failed ? `${failed} failed` : 'all passed'} in ${Math.round((Date.now() - started) / 1000)} s`);
process.exit(failed ? 1 : 0);
