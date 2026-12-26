// Real Claude terminals and the real app: follow, answer, take over, and what
// happens when the app is killed. The hooks are installed by the real installer,
// but into settings of a throwaway project, never into the user's. About a minute.
import fs from 'node:fs';
import path from 'node:path';
import type { AgentRequest, Session } from '@acc/core';
import { apply, plan } from '@acc/adapter-claude';
import type { Client } from '@acc/daemon';
import { claudeEnv } from '../packages/adapter-claude/src/cli.ts';
import { liveDaemon } from './live.ts';
import { sleep, Terminal } from './terminal.ts';

const base = path.resolve(import.meta.dirname, '..', '.sandbox', `lt-${process.pid}`);
const live = liveDaemon(base);
let failed = 0;
const check = (what: string, ok: boolean, seen: unknown = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : `  saw: ${JSON.stringify(seen)}`}`);
};
async function until<T>(what: string, get: () => Promise<T | undefined | false> | T | undefined | false, ms = 30_000): Promise<T> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) {
    const v = await get();
    if (v) return v;
  }
  throw new Error(`timed out waiting for ${what}`);
}

const keys: string[] = [], terminals: Terminal[] = [];
let c: Client = await live.boot();
const all = async (): Promise<{ session: Session; can: any }[]> => (await c.call('snapshot')).sessions;

/** Claude in a terminal, started before the hooks exist, as the user's are now. */
async function open(name: string) {
  const cwd = path.join(base, name), settings = path.join(cwd, '.claude', 'settings.local.json');
  fs.mkdirSync(path.dirname(settings), { recursive: true });
  fs.writeFileSync(settings, '{}\n');
  const t = new Terminal(name, cwd, claudeEnv(process.env.CLAUDE_CONFIG_DIR));
  terminals.push(t);
  await t.type('claude --model haiku --permission-mode manual');
  const { session } = await until(`${name} to be found`, async () => (await all()).find((x) => x.session.cwd === cwd && x.session.execution === 'idle'));
  keys.push(session.key);
  const p = plan(settings, path.join(base, 'home', 'claude.sock'));
  apply(p, p.installed, path.join(base, 'home', 'backups'));
  await sleep(1500); // Claude watches the file
  const get = async () => (await all()).find((x) => x.session.key === session.key)!;
  const s = async () => (await get()).session;
  return {
    t, cwd, key: session.key, get, s,
    request: () => until(`a request from ${name}`, async () => (await s()).requests[0]),
    ended: () => until(`${name} to finish`, async () => { const x = await s(); return x.lastTurn && !x.requests.length && x.execution !== 'working' ? x : undefined; }),
    respond: (r: AgentRequest, answer: object) => c.call('respond', { key: session.key, requestId: r.id, answer }),
    has: (f: string) => fs.existsSync(path.join(cwd, f)),
    prompted: () => until(`${name} to show its prompt`, () => /❯ 1\. Yes/.test(t.screen())),
  };
}
const allow = { type: 'decision', decision: 'allow' };
const command = (cmd: string) => `Run exactly this Bash command once and nothing else: ${cmd}   If it is refused, just say so and stop.`;

async function answering() {
  const a = await open('answer');
  await a.t.type(command('touch one.txt'));
  let r = await a.request();
  check('hooks work in a terminal that was already open', r.command === 'touch one.txt', r);
  await a.prompted();
  await a.respond(r, allow);
  let s = await a.ended();
  check('a permission given here reaches the terminal', a.has('one.txt'));
  const inbox = (await c.call('snapshot')).inbox.filter((i: any) => i.sessionKey === a.key).map((i: any) => i.kind);
  check('the end of the turn is reported once, with its answer', s.execution === 'idle' && inbox.join() === 'finished' && !!s.activity, { inbox, activity: s.activity });

  await a.t.type(command('touch two.txt'));
  r = await a.request();
  await a.respond(r, { type: 'decision', decision: 'deny' });
  await a.ended();
  check('a rejection given here is respected', !a.has('two.txt'));

  await a.t.type(command('sleep 7; touch three.txt'));
  await a.request();
  await a.prompted();
  a.t.key('Enter');
  await until('the request to disappear', async () => !(await a.s()).requests.length, 12_000);
  check('a request answered in the terminal disappears here while the command still runs', !a.has('three.txt') && (await a.s()).execution === 'working', await a.s());
  await a.ended();

  await a.t.type(command('touch four.txt'));
  await a.request();
  await a.prompted();
  a.t.key('Escape');
  await until('the request to disappear', async () => !(await a.s()).requests.length, 5000);
  s = await a.ended();
  check('refusing in the terminal ends the turn here too', s.lastTurn?.outcome === 'interrupted' && s.execution === 'idle', s);

  await a.t.type('Ask me with your question tool: tabs or spaces? Then reply only with my choice.');
  r = await a.request();
  const q = r.questions![0]!, choice = q.options.at(-1)!.label;
  await a.respond(r, { type: 'answers', answers: { [q.id]: [choice] } });
  s = await a.ended();
  check('a question is answered from here', s.activity.toLowerCase().includes(choice.toLowerCase()), s.activity);
  await sleep(1500);
  const h: { role: string; text: string }[] = await c.call('history', { key: a.key });
  const prompts = h.filter((i) => i.role === 'user').map((i) => i.text);
  check('the conversation shows every prompt once', prompts.length === new Set(prompts).size && prompts.length === 5, prompts);
}

async function takingOver() {
  const b = await open('take');
  await b.t.type('The project is called BLUE HERON. Reply only: ok');
  await b.ended();
  await b.t.type(command('sleep 3; touch busy.txt'));
  const r = await b.request();
  const refused = await c.call('send', { key: b.key, text: 'hi', confirmed: true }).then(() => '', (e) => e.code);
  check('a session in the middle of something is not taken over', refused === 'not_possible', refused);
  await b.respond(r, allow);
  await b.ended();
  await until('it to be available', async () => (await b.get()).can.attach.ok, 12_000);
  const before = (await b.s()).lastTurn!.endedAt;
  const asked = await c.call('send', { key: b.key, text: 'hi' }).then(() => '', (e) => e.code);
  check('taking over asks first', asked === 'needs_confirmation' && !(await b.s()).attached, asked);
  await c.call('send', { key: b.key, text: 'What is the project called? Reply only with the name.', confirmed: true });
  const s = await until('the answer', async () => { const x = await b.s(); return x.attached && x.lastTurn && x.lastTurn.endedAt > before && x.execution === 'idle' ? x : undefined; });
  check('the conversation continues here with its memory', /blue heron/i.test(s.activity), s.activity);
  await b.t.type('echo shell-$((40+2))');
  await sleep(500);
  check('the terminal is back at its shell', b.t.screen().includes('shell-42'), b.t.screen().slice(-300));
  await c.call('send', { key: b.key, text: command('touch five.txt') });
  await b.request().then((x) => b.respond(x, allow));
  await until('the file', () => b.has('five.txt'));
  check('it still asks before running a command', (await b.s()).requests.length === 0);
}

async function appKilled(k: Awaited<ReturnType<typeof open>>) {
  await k.t.type(command('touch six.txt'));
  await k.request();
  await k.prompted();
  await live.kill('SIGKILL');
  await sleep(1000);
  check('when the app is killed, the prompt stays in the terminal', /❯ 1\. Yes/.test(k.t.screen()));
  k.t.key('Enter');
  await until('the file', () => k.has('six.txt'));
  await k.t.type(command('touch seven.txt'));
  await k.prompted();
  check('without the app, the terminal works and shows no error', !/hook|curl/i.test(k.t.screen()), k.t.screen().slice(-600));
  c = await live.boot();
  const s = await k.s();
  check('after a restart, the waiting terminal is listed', s.connection === 'live' && s.execution === 'waiting_permission', s);
  k.t.key('Enter');
  await until('the end of the turn', async () => (await k.s()).execution === 'idle', 15_000);
  check('and hooks report again', (await k.s()).lastTurn?.outcome === 'completed');
}

const started = Date.now();
try {
  const third = open('killed');
  await Promise.all([answering(), takingOver(), third]);
  await appKilled(await third);
} catch (e) {
  check((e as Error).message, false, { sessions: (await all().catch(() => [])).filter((x) => keys.includes(x.session.key)).map((x) => [x.session.project, x.session.execution, x.session.activity]), screens: terminals.map((t) => t.screen().trim().slice(-500)) });
} finally {
  for (const t of terminals) t.close();
  await sleep(1000);
  await live.cleanUp(keys);
}
console.log(`${failed ? `${failed} failed` : 'All passed'} in ${Math.round((Date.now() - started) / 1000)}s`);
process.exit(failed ? 1 : 0);
