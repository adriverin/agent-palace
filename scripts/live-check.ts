// The phase 1 promise, checked with the real agents: killing the daemon loses
// no metadata, and what it says afterwards is true. Uses a throwaway app folder
// and small models. Takes about a minute.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { Session } from '@acc/core';
import type { Client } from '@acc/daemon';
import { liveDaemon } from './live.ts';

const root = path.resolve(import.meta.dirname, '..');
const base = path.join(root, '.sandbox', `live-${process.pid}`);
const home = path.join(base, 'home');
const folder = (n: string) => (fs.mkdirSync(path.join(base, n), { recursive: true }), path.join(base, n));

let failed = 0;
const check = (what: string, ok: boolean, seen: unknown = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : `  saw: ${JSON.stringify(seen)}`}`);
};
async function until<T>(what: string, get: () => Promise<T | undefined | false> | T | undefined | false, ms = 40_000): Promise<T> {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 150))) {
    const v = await get();
    if (v) return v;
  }
  throw new Error(`timed out waiting for ${what}`);
}

let c!: Client;
const live = liveDaemon(base);
const boot = async () => void (c = await live.boot());
const kill = live.kill;
const get = async (key: string): Promise<Session> => (await c.call('snapshot')).sessions.map((s: any) => s.session).find((s: Session) => s.key === key);
const inbox = async (key: string) => (await c.call('snapshot')).inbox.filter((i: any) => i.sessionKey === key);
const idle = (key: string) => until(`${key} to finish`, async () => { const s = await get(key); return s.lastTurn && ['idle', 'waiting_input', 'failed'].includes(s.execution) ? s : undefined; });
const allow = async (key: string) => {
  const s = await until(`a request from ${key}`, async () => { const x = await get(key); return x.requests.length ? x : undefined; });
  await c.call('respond', { key, requestId: s.requests[0]!.id, answer: { type: 'decision', decision: 'allow' } });
};
const touch = (f: string) => `Run exactly this shell command and nothing else: touch ${f}`;
const launch = async (adapter: string, name: string, prompt: string): Promise<string> =>
  (await c.call('launch', { adapter, cwd: folder(name), name, task: `task of ${name}`, prompt, approvals: 'ask', model: adapter === 'claude' ? 'haiku' : 'gpt-6-luna' })).key;

const keys: string[] = [];
const id = (key: string) => key.split('/')[1]!;
const started = Date.now();
try {
  await boot();
  const [claude, codex, busy] = await Promise.all([
    launch('claude', 'claude', 'The project is called BLUE HERON. Reply only: ok'),
    launch('codex', 'codex', 'The project is called BLUE HERON. Reply only: ok'),
    launch('codex', 'codex-busy', 'Reply only: ok'),
  ]);
  keys.push(claude!, codex!, busy!);
  await Promise.all(keys.map(idle));
  // A usage limit, for example. Nothing after this would work.
  for (const s of await Promise.all(keys.map(get))) if (s.lastTurn?.error) throw new Error(`${s.adapterId}: ${s.lastTurn.error}`);
  check('both providers launch, answer and end idle', (await Promise.all(keys.map(get))).every((s) => s.execution === 'idle' && s.taskState === 'needs_review'));

  // Escalation makes Codex ask, whatever its sandbox allows.
  await c.call('send', { key: claude, text: touch('one.txt') });
  await allow(claude!);
  await idle(claude!);
  check('an approval given here reaches the agent', fs.existsSync(path.join(base, 'claude/one.txt')));

  // Now stop the daemon at the worst moment for each session.
  const outside = (f: string) => `Run this shell command with escalated permissions, because it writes outside the sandbox: touch ${path.join(home, f)}`;
  await Promise.all([
    c.call('send', { key: claude, text: touch('two.txt') }),
    c.call('send', { key: codex, text: outside('codex.txt') }),
    c.call('send', { key: busy, text: 'Run exactly this shell command: sleep 6   Then reply only: finished while closed' }),
  ]);
  await until('both approvals', async () => (await get(claude!)).requests.length && (await get(codex!)).requests.length);
  await until('the busy session to run its command', async () => { const b = await get(busy!); return b.activity.includes('sleep') || b.lastTurn; });
  const before = new Map(await Promise.all(keys.map(async (k) => [k, await get(k)] as const)));
  check('the busy session is still working when the daemon is killed', before.get(busy!)!.execution === 'working', before.get(busy!)!.execution);
  await kill('SIGKILL');
  await new Promise((r) => setTimeout(r, 12_000));
  await boot();

  for (const k of keys) {
    const a = before.get(k)!, b = await get(k);
    const same = (['name', 'task', 'project', 'cwd', 'branch', 'model', 'origin', 'createdAt', 'approvals'] as const).filter((f) => a[f] !== b[f]);
    check(`${a.name}: metadata is intact`, same.length === 0, same);
  }
  const s1 = await get(claude!), s2 = await get(codex!), s3 = await get(busy!);
  check('Claude: stored and unknown, not "waiting"', s1.connection === 'stored' && s1.execution === 'unknown' && !s1.requests.length, s1);
  check('Claude: the inbox says it was cut off', (await inbox(claude!)).some((i: any) => i.title.includes('when the app closed')));
  check('Codex: still waiting, and answerable again', s2.connection === 'live' && s2.execution === 'waiting_permission' && s2.requests.length === 1, s2);
  check('Codex: the turn that ended meanwhile is reported', s3.execution === 'idle' && /finished while closed/i.test(s3.activity) && (await inbox(busy!)).some((i: any) => i.kind === 'finished'), s3);
  const processes = JSON.parse(execFileSync('claude', ['agents', '--json'], { encoding: 'utf8' })) as { sessionId?: string }[];
  check('Claude: no process was left behind', !processes.some((p) => p.sessionId === id(claude!)));
  check('Claude: the unanswered command did not run', !fs.existsSync(path.join(base, 'claude/two.txt')));

  await Promise.all([
    allow(codex!).then(() => idle(codex!)),
    c.call('send', { key: claude, text: 'What is the project called? Reply only with the name.' }).then(() => idle(claude!)),
  ]);
  check('Codex: the approval from before the restart still works', fs.existsSync(path.join(home, 'codex.txt')));
  check('Claude: resumes with its memory', /blue heron/i.test((await get(claude!)).activity), (await get(claude!)).activity);
  const history = await c.call('history', { key: claude });
  check('Claude: history is readable', history.some((h: any) => /BLUE HERON/.test(h.text)), history.length);

  // A copy of each conversation, then a question and an interruption in it.
  const [forkA, forkB] = await Promise.all((['claude', 'codex'] as const).map(async (a) => {
    const { key } = await c.call('launch', { adapter: a, cwd: folder(a), forkOf: id(a === 'claude' ? claude! : codex!), approvals: 'ask', model: a === 'claude' ? 'haiku' : 'gpt-6-luna', prompt: 'What is the project called? Reply only with the name.' });
    keys.push(key);
    return key as string;
  }));
  const forks = [forkA!, forkB!];
  await Promise.all(forks.map(idle));
  check('a copy continues with the memory of the original', (await Promise.all(forks.map(get))).every((s) => /blue heron/i.test(s.activity)), (await Promise.all(forks.map(get))).map((s) => s.activity));
  await c.call('send', { key: forkA, text: 'Ask me with your question tool: tabs or spaces? Then reply only with my choice.' });
  const asked = await until('the question', async () => (await get(forkA!)).requests[0]);
  const q = asked.questions![0]!;
  await c.call('respond', { key: forkA, requestId: asked.id, answer: { type: 'answers', answers: { [q.id]: [q.options.at(-1)!.label] } } });
  check('Claude: receives the answer to its question', (await idle(forkA!)).activity.toLowerCase().includes(q.options.at(-1)!.label.toLowerCase()), (await get(forkA!)).activity);
  await Promise.all(forks.map(async (key) => {
    await c.call('send', { key, text: 'Run exactly this shell command in the foreground: sleep 50' });
    await until('sleep to run', async () => { const s = await get(key); return s.execution === 'working' && s.activity.includes('sleep 50') && !s.activity.startsWith('Run exactly'); });
    await c.call('interrupt', { key });
    const s = await idle(key);
    check(`${key.split('/')[0]}: interrupting stops the turn`, s.lastTurn!.outcome === 'interrupted' && s.execution === 'idle', s.lastTurn);
  }));

  // Each edits a file with its own tool, next to one that it did not touch.
  await Promise.all(forks.map(async (key) => {
    const name = key.split('/')[0]!, dir = folder(name);
    fs.writeFileSync(path.join(dir, 'price.txt'), 'the price is one\n');
    execFileSync('git', ['init', '-q', '-b', 'main', dir]);
    for (const args of [['add', 'price.txt'], ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'first']]) execFileSync('git', args, { cwd: dir });
    fs.writeFileSync(path.join(dir, 'other.txt'), 'not by the agent\n');
    const before = (await get(key)).lastTurn!.endedAt;
    await c.call('send', { key, text: 'In price.txt, change the word one to two. Use your file editing tool, not a shell command to write. Reply only: ok' });
    await until(`${name} to edit`, async () => {
      const s = await get(key);
      if (s.requests.length) await c.call('respond', { key, requestId: s.requests[0]!.id, answer: { type: 'decision', decision: 'allow' } }).catch(() => {});
      return s.lastTurn && s.lastTurn.endedAt !== before && s; // none while it works
    });
    const found = await c.call('changes', { key, scope: 'uncommitted' }), brief = found.files.map((f: any) => [f.path, f.status, f.byAgent]);
    check(`${name}: the review tells its own edit from other changes`, JSON.stringify(brief[0]) === '["price.txt","modified",true]' && brief.some((f: any) => f[0] === 'other.txt' && !f[2]), brief);
    const { text } = await c.call('diff', { key, scope: 'uncommitted', path: 'price.txt' });
    check(`${name}: the diff shows the edit`, /-the price is one\n\+the price is two/.test(text), [text, (await get(key)).activity]);
  }));

  await kill('SIGTERM');
  check('a normal stop cleans up after itself', !fs.existsSync(path.join(home, 'daemon.json')));
} catch (e) {
  failed++;
  console.log(`FAIL ${(e as Error).message}`);
} finally {
  await live.cleanUp(keys);
}
console.log(`${failed ? `${failed} failed` : 'All passed'} in ${Math.round((Date.now() - started) / 1000)}s`);
process.exit(failed ? 1 : 0);
