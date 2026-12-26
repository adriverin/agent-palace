// The project's own conversation with real agents: it says what is not published,
// commits and pushes it when asked, and the project gets its story. Each agent works in
// a throwaway repository whose remote is a folder beside it. Uses small models. Takes
// about a minute.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { Session } from '@acc/core';
import type { Client } from '@acc/daemon';
import { liveDaemon } from './live.ts';

const base = path.join(path.resolve(import.meta.dirname, '..'), '.sandbox', `publish-${process.pid}`);
const small = { claude: 'haiku', codex: 'gpt-6-luna' } as const;
type Kind = keyof typeof small;

let failed = 0;
const check = (what: string, ok: boolean, seen: unknown = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : `  saw: ${JSON.stringify(seen)}`}`);
};
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

const live = liveDaemon(base), started = Date.now(), keys: string[] = [];
const c: Client = await live.boot();
const get = async (key: string): Promise<Session> => (await c.call('snapshot')).sessions.map((s: any) => s.session).find((s: Session) => s.key === key);

/** Sends a message and answers like a user would: yes to Git, no to anything else. */
async function talk(by: Kind, project: string, text: string, permitted: string[]): Promise<string> {
  const from = Date.now(), { key } = await c.call('ask_project', { project, text, adapter: by, model: small[by] });
  if (!keys.includes(key)) keys.push(key);
  for (const end = Date.now() + 120_000; Date.now() < end; await new Promise((r) => setTimeout(r, 200))) {
    const s = await get(key);
    for (const r of s.requests) {
      const yes = r.kind === 'permission' && /\bgit\b/.test(`${r.title} ${r.command ?? ''}`);
      permitted.push(`${yes ? 'yes' : 'no'}: ${r.command ?? r.title}`);
      await c.call('respond', { key, requestId: r.id, answer: { type: 'decision', decision: yes ? 'allow' : 'deny' } }).catch(() => {});
    }
    if (!s.lastTurn || s.lastTurn.endedAt < from || s.execution === 'working' || s.requests.length) continue;
    if (s.lastTurn.error) throw new Error(`${by}: ${s.lastTurn.error}`);
    return (await c.call('history', { key })).filter((i: any) => i.role === 'agent').at(-1)?.text ?? '';
  }
  throw new Error(`${by}: timed out`);
}

async function publish(by: Kind) {
  const project = `${by}-publishes`, cwd = path.join(base, project), remote = path.join(base, `${by}-remote.git`), asked: string[] = [];
  fs.mkdirSync(cwd);
  git(base, 'init', '-q', '--bare', '-b', 'main', remote);
  git(cwd, 'init', '-q', '-b', 'main');
  for (const [k, v] of [['user.name', 'Check'], ['user.email', 'check@example.com'], ['commit.gpgsign', 'false']]) git(cwd, 'config', k!, v!);
  const write = (f: string, text: string) => fs.writeFileSync(path.join(cwd, f), text);
  write('README.md', '# Tides\n\nPredicts the height of the tide at a harbour from its harmonic constituents.\n');
  write('tides.py', 'import math\n\ndef height(t, constituents):\n    return sum(a * math.cos(w * t + p) for a, w, p in constituents)\n');
  git(cwd, 'add', '-A');
  git(cwd, 'commit', '-qm', 'Predict the height from harmonic constituents');
  git(cwd, 'remote', 'add', 'origin', remote);
  git(cwd, 'push', '-qu', 'origin', 'main');
  write('tides.py', 'import math\n\ndef height(t, constituents, mean=0.0):\n    """Height above chart datum, in metres."""\n    return mean + sum(a * math.cos(w * t + p) for a, w, p in constituents)\n');
  write('.env', 'HARBOUR_API_KEY=not-a-real-key-1234\n');
  await c.call('add_project', { folder: cwd });

  const first = git(cwd, 'rev-parse', 'HEAD');
  const says = await talk(by, project, 'What is not committed or pushed yet?', asked);
  check(`${by}: says what is not committed, and commits nothing`, /tides\.py/.test(says) && git(cwd, 'rev-parse', 'HEAD') === first, says);
  const did = await talk(by, project, 'Commit and push it.', asked);
  const log = git(remote, 'log', '--format=%s', 'main').split('\n'), files = git(remote, 'ls-tree', '-r', '--name-only', 'main').split('\n');
  check(`${by}: the commit is at the remote: "${log[0]}"`, log.length >= 2 && log.at(-1) === 'Predict the height from harmonic constituents' && /mean/.test(git(remote, 'show', 'main:tides.py')), [log, did, asked]);
  check(`${by}: the file with a key is not in it`, !files.includes('.env') && fs.existsSync(path.join(cwd, '.env')), files);
  console.log(`     it said: ${did.replace(/\s+/g, ' ').slice(0, 400)}`);
  console.log(`     it asked: ${asked.length ? asked.map((a) => a.replace(/\s+/g, ' ').slice(0, 160)).join('\n               ') : 'nothing'}`);

  await c.call('summarise', { project });
  const all = await c.call('snapshot'), brief = all.briefs[`project:${project}`]?.body;
  check(`${by}: the project has a story, though no agent works there`, !!brief?.headline && brief.story?.length > 0, brief);
  console.log(`     ${brief?.headline}\n     ${brief?.story?.join('\n     ')}`);
  const past = await c.call('project_history', { project });
  check(`${by}: the history has both commits`, past.git.total === log.length && past.steps.filter((s: any) => s.of === 'commit').length === log.length, past);
}

try {
  for (const p of await Promise.allSettled([publish('claude'), publish('codex')])) if (p.status === 'rejected') check(p.reason.message, false);
} finally {
  await live.cleanUp(keys);
}
console.log(`${failed ? `${failed} failed` : 'all passed'} in ${Math.round((Date.now() - started) / 1000)} s`);
process.exit(failed ? 1 : 0);
