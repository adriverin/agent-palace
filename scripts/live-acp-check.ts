// Drives one real ACP agent through the daemon's hub:
//   npm run test:live-acp -- opencode acp
// It works in a new folder under .sandbox and uses a little of that agent's plan.
// `--login <method>` picks a login made earlier. The agent must ask before it runs commands.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AcpAdapter, knownAgents } from '@acc/adapter-acp';
import type { Answer } from '@acc/core';
import { Hub, Store } from '@acc/daemon';

const args = process.argv.slice(2), at = args.indexOf('--login');
const authenticate = at < 0 ? undefined : args.splice(at, 2)[1];
const known = args.length === 1 ? knownAgents.find((a) => a.id === args[0]) : undefined;
const [command, ...rest] = known ? [known.command, ...known.args] : args;
if (!command) {
  console.error('Usage: npm run test:live-acp -- <agent, or the command that starts it>');
  process.exit(2);
}
const sandbox = path.resolve(import.meta.dirname, '../.sandbox');
fs.mkdirSync(sandbox, { recursive: true });
const cwd = fs.realpathSync(fs.mkdtempSync(path.join(sandbox, 'acp-'))), data = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-acp-live-'));

async function boot() {
  const store = new Store(path.join(data, 'metadata.db')), login = authenticate ?? known?.authenticate;
  const hub = new Hub(store, [new AcpAdapter({ id: 'agent', command: command!, args: rest, ...(login ? { authenticate: login } : {}) })]);
  await hub.start();
  return { hub, stop: async () => (await hub.stop(), store.close()) };
}
async function until<T>(what: string, get: () => T | undefined | false | null, seconds = 120): Promise<T> {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await new Promise((r) => setTimeout(r, 50))) {
    const v = get();
    if (v) return v;
  }
  throw new Error(`timed out waiting for ${what}`);
}
let failed = 0, app = await boot();
const began = Date.now();
async function check(what: string, f: () => Promise<unknown>) {
  const t = Date.now();
  try {
    if ((await f()) === false) throw new Error('not as expected');
    console.log(`ok   ${what} (${((Date.now() - t) / 1000).toFixed(1)} s)`);
  } catch (e) {
    failed++;
    console.log(`FAIL ${what}\n       ${(e as Error).message}`);
  }
}
const allow: Answer = { type: 'decision', decision: 'allow' }, deny: Answer = { type: 'decision', decision: 'deny' };
let key = '';
const s = () => app.hub.sessions.get(key)!;
/** Sends a prompt and answers what it asks, until the turn is over. */
async function turn(prompt: string, answer: Answer, first = false) {
  const before = first ? undefined : s().lastTurn?.endedAt, asked: string[] = [];
  if (first) key = await app.hub.launch('agent', { cwd, prompt });
  else await app.hub.send(key, prompt);
  await until('the turn to end', () => {
    for (const r of s().requests) if (!asked.includes(r.id)) {
      asked.push(r.id);
      console.log(`       asks: ${r.title} ${r.command ?? r.files?.map((f) => path.relative(cwd, f)).join(', ') ?? ''}`);
      void app.hub.respond(key, r.id, answer);
    }
    return s().reported === 'idle' && s().lastTurn && s().lastTurn!.endedAt !== before;
  });
  if (s().lastTurn!.outcome === 'failed') throw new Error(s().lastTurn!.error);
  return asked.length;
}
const file = (f: string) => path.join(cwd, f);

try {
  await check('it starts, and says which version it is', async () => {
    const h = await until('its answer', () => app.hub.health.get('agent'), 60);
    if (!h.ok) throw new Error(h.note);
    console.log(`       version ${h.version}`);
  });
  await check('a command runs after it is allowed here', async () => (await turn('Use your shell tool to run exactly this command: touch allowed.txt', allow, true)) > 0 && fs.existsSync(file('allowed.txt')));
  await check('a rejected command does not run, and is shown as rejected', async () => {
    const asked = await turn('Use your shell tool to run exactly this command: touch rejected.txt', deny);
    return asked > 0 && !fs.existsSync(file('rejected.txt')) && (await app.hub.history(key)).some((h) => h.status === 'declined');
  });
  await check('an edit is listed with its file', async () => {
    fs.writeFileSync(file('price.txt'), 'the price is one\n');
    await turn('Read price.txt, then use the edit tool to change the word one to two in it. Then reply only: ok', allow);
    return fs.readFileSync(file('price.txt'), 'utf8') === 'the price is two\n' && (await app.hub.history(key)).some((h) => h.files?.includes(file('price.txt')));
  });
  await check('it can be interrupted', async () => {
    await app.hub.send(key, 'Count from 1 to 500 in words, one per line. Use no tools.');
    await until('it to begin', () => s().execution === 'working');
    await new Promise((r) => setTimeout(r, 1500));
    await app.hub.interrupt(key);
    await until('it to stop', () => s().execution === 'idle' && s().lastTurn?.outcome === 'interrupted', 15);
  });
  await check('after a restart the conversation is resumed', async () => {
    const before = (await app.hub.history(key)).filter((h) => h.role === 'user').map((h) => h.text);
    await app.stop();
    app = await boot();
    await turn('Reply only: back', allow);
    const after = (await app.hub.history(key)).filter((h) => h.role === 'user').map((h) => h.text);
    if (after.join('|') !== [...before, 'Reply only: back'].join('|')) throw new Error(`before: ${before.join(' | ')}\n       after:  ${after.join(' | ')}`);
    const answer = (await app.hub.history(key)).at(-1)!;
    if (answer.role !== 'agent' || !/back/i.test(answer.text)) throw new Error(`it ended with (${answer.role}) ${answer.text.slice(0, 300)}`);
  });
  await check('it is among the past conversations, if the agent lists them', async () => {
    const all = await app.hub.stored('agent', 500).catch((e: Error) => console.log(`       ${e.message}`));
    if (!all) return;
    return all.some((x) => x.key === key);
  });
} finally {
  await app.stop();
  for (const d of [cwd, data]) fs.rmSync(d, { recursive: true, force: true });
  console.log(`${failed ? `${failed} failed` : 'All passed'} in ${Math.round((Date.now() - began) / 1000)} s`);
  process.exitCode = failed ? 1 : 0;
}
