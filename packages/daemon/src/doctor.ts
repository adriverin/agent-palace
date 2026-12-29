// Says why an agent on this computer may be missing here. It works while the app is stopped, and changes nothing: it
// reads files, asks `claude` and `codex` what they would tell anyone, and looks at the list of running programs.
// It never prints how a program was called or what a session is named, because both can hold what somebody wrote.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { knownAgents } from '@acc/adapter-acp';
import { claudeCli, claudeEnv, type LiveAgent } from '@acc/adapter-claude';
import { codexHome, connectSocket } from '@acc/adapter-codex';
import { notShown } from '@acc/core';
import { Rpc } from '@acc/core/rpc';
import { appHome, readConfig, signIn, type Config } from './config.ts';

/** `todo` is there for every problem. */
export type Finding = { is: 'fine' | 'note'; says: string } | { is: 'problem'; says: string; todo: string };
export interface Part { title: string; findings: Finding[] }
const fine = (says: string): Finding => ({ is: 'fine', says }), note = (says: string): Finding => ({ is: 'note', says });
const problem = (says: string, todo: string): Finding => ({ is: 'problem', says, todo });
const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

// --- running programs -----------------------------------------------------

export interface Program { pid: number; parent: number; seconds: number; /** Empty without a terminal. */ tty: string; args: string[] }
/** Reads `ps -o uid=,pid=,ppid=,etime=,tty=,args=`, which macOS and Linux print alike. Only the programs of this user. */
export function programsIn(ps: string, user: number): Program[] {
  return ps.split('\n').flatMap((l) => {
    const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)\s+(\S+)\s+(.+)$/.exec(l);
    if (!m || Number(m[1]) !== user) return [];
    const [, , pid, parent, d, h, min, s, tty] = m.map((x) => x ?? '0');
    return [{ pid: Number(pid), parent: Number(parent), seconds: ((Number(d) * 24 + Number(h)) * 60 + Number(min)) * 60 + Number(s), tty: /^\?+$|^-$/.test(tty!) ? '' : tty!, args: m[9]!.trim().split(/\s+/) }];
  });
}
const name = (p: Program) => path.basename(p.args[0]!);
/** What it is, also if it is a script that something else runs. */
const script = (p: Program) => (/^(node|bun|deno|python[\d.]*)$/.test(name(p)) ? path.basename(p.args.slice(1).find((a) => !a.startsWith('-')) ?? '').replace(/\.[cm]?js$/, '') : name(p));
const age = (s: number) => (s < 60 ? 'less than a minute' : s < 3600 ? many(Math.floor(s / 60), 'minute') : s < 86_400 ? many(Math.floor(s / 3600), 'hour') : many(Math.floor(s / 86_400), 'day'));
/** Programs that have just begun may only answer a question, also one of this app. */
const settled = (p: Program) => p.seconds >= 20;

// --- Claude ---------------------------------------------------------------

/** What Claude notes down about each process, in `sessions` of the folder of its account. This is not documented. */
export interface Note { pid: number; sessionId?: string; cwd?: string; kind?: string; jobId?: string; /** The job in the background that the conversation of this terminal went on in. */ parkedJobId?: string }
export function notesIn(folder: string): Note[] {
  try {
    return fs.readdirSync(path.join(folder, 'sessions')).filter((f) => /^\d+\.json$/.test(f)).flatMap((f) => {
      try {
        const n = JSON.parse(fs.readFileSync(path.join(folder, 'sessions', f), 'utf8'));
        return typeof n?.pid === 'number' ? [n as Note] : [];
      } catch {
        return []; // being written
      }
    });
  } catch {
    return [];
  }
}

export type Missing = { note: Note; program: Program; why: 'parked' | 'left' | 'unknown' };
/**
 * Sessions that run and that `claude agents --json` leaves out. Seen with Claude Code 2.1.356 to 2.1.358: with ← a
 * terminal hands its conversation to a job in the background and shows Claude's list of agents from then on. The job is
 * in the list, the terminal is not: `parked`. Once the job was stopped, neither is: `left`.
 */
export function missing(notes: Note[], listed: Pick<LiveAgent, 'pid' | 'id'>[], programs: Program[]): Missing[] {
  const pids = new Set(listed.map((a) => a.pid)), jobs = new Set(listed.map((a) => a.id));
  return notes.flatMap((n): Missing[] => {
    // Another program can have the number of one that has ended.
    const program = programs.find((p) => p.pid === n.pid && p.args.some((a) => /claude/i.test(a)));
    if (!program || pids.has(n.pid)) return [];
    if (n.parkedJobId) return [{ note: n, program, why: jobs.has(n.parkedJobId) ? 'parked' : 'left' }];
    // Claude keeps one ready for the next job. It has no conversation yet.
    if (n.kind === 'bg' && program.args.includes('bg-spare')) return [];
    return settled(program) ? [{ note: n, program, why: 'unknown' }] : [];
  });
}
const claudeHelpers = new Set(['daemon', 'bg-pty-host', 'bg-spare', 'agents', 'attach', 'logs', 'stop', 'rm', 'auth', 'mcp', 'plugin', 'plugins', 'update', 'upgrade', 'doctor', 'install', 'setup-token', '--version', '-v', '--help', '-h']);
/** Claude processes that none of these accounts knows of. */
export const strangers = (programs: Program[], known: Set<number>) =>
  programs.filter((p) => name(p) === 'claude' && settled(p) && !known.has(p.pid) && !claudeHelpers.has(p.args[1] ?? ''));

// --- Codex ----------------------------------------------------------------

const codexHelpers = new Set(['login', 'logout', 'doctor', 'mcp', 'completion', 'update', 'features', 'remote-control', 'migrate-nfs-db', '--version', '-V', '--help', '-h']);
const isServer = (p: Program) => p.args[1] === 'app-server' && (p.args[2] === 'daemon' || p.args.some((a) => a.startsWith('unix:')));
/** Codex processes that work on conversations of their own, and those that serve them all. */
export function codexIn(programs: Program[]) {
  const all = programs.filter((p) => name(p) === 'codex'), servers = all.filter(isServer), ids = new Set(servers.map((p) => p.pid));
  return { servers, clients: all.filter((p) => !isServer(p) && !ids.has(p.parent) && settled(p) && !codexHelpers.has(p.args[1] ?? '')) };
}
/** The ends of the sockets of each process, and what they lead to. */
export type Sockets = Map<number, { own: Set<string>; to: Set<string> }>;
const ends = (all: Sockets, pid: number) => all.get(pid) ?? all.set(pid, { own: new Set(), to: new Set() }).get(pid)!;
/** From `lsof -U -F pdn`, on macOS. */
export function socketsInLsof(out: string): Sockets {
  const all: Sockets = new Map();
  let pid = 0;
  for (const l of out.split('\n')) {
    if (l[0] === 'p') pid = Number(l.slice(1));
    else if (l[0] === 'd') ends(all, pid).own.add(l.slice(1));
    else if (l.startsWith('n->')) ends(all, pid).to.add(l.slice(3));
  }
  return all;
}
/** From `ss -xpnH`, on Linux. */
export function socketsInSs(out: string): Sockets {
  const all: Sockets = new Map();
  for (const l of out.split('\n')) {
    const m = /\s(\d+)\s+\S+\s+(\d+)\s+users:\((.*)\)/.exec(l);
    for (const [, pid] of m?.[3]!.matchAll(/pid=(\d+)/g) ?? []) {
      ends(all, Number(pid)).own.add(m![1]!);
      if (m![2] !== '0') ends(all, Number(pid)).to.add(m![2]!);
    }
  }
  return all;
}
/** Whether a process is connected to one of the servers. */
export const isConnected = (pid: number, servers: number[], sockets: Sockets) => {
  const to = sockets.get(pid)?.to;
  return !!to && servers.some((s) => [...(sockets.get(s)?.own ?? [])].some((end) => to.has(end)));
};

// --- the computer ---------------------------------------------------------

/** What doctor asks the computer. Tests answer in its place. */
export interface Computer {
  /** The folder of the user, and that of the app. */
  user: string;
  home: string;
  node: string;
  /** What a command says, or null if it is not there or fails. */
  said(command: string, args: string[], env?: Record<string, string>): Promise<string | null>;
  programs(): Promise<Program[]>;
  /** The live sessions of a Claude account. */
  agents(configDir?: string): Promise<LiveAgent[]>;
  /** How many conversations the shared Codex server has open. It fails if that does not answer. */
  codexServer(): Promise<{ open: number }>;
  /** Null if this computer cannot say. */
  sockets(pids: number[]): Promise<Sockets | null>;
  folderOf(pid: number): Promise<string>;
  /** Who answers on a port of this computer. */
  port(port: number): Promise<'free' | 'app' | 'other'>;
  env: NodeJS.ProcessEnv;
}

const mac = process.platform === 'darwin';
export function thisComputer(home = appHome()): Computer {
  const said = (command: string, args: string[], env: Record<string, string> = process.env as Record<string, string>) =>
    new Promise<string | null>((r) => void execFile(command, args, { env, timeout: 15_000, maxBuffer: 64 * 1024 * 1024 }, (e, out) => r(e ? null : out.trim())));
  return {
    user: os.homedir(), home, node: process.versions.node, env: process.env, said,
    // Not `said`: the output is good even if one program ended meanwhile.
    programs: async () => programsIn((await said('ps', ['-ww', '-axo', 'uid=,pid=,ppid=,etime=,tty=,args='], { ...process.env, LC_ALL: 'C' } as Record<string, string>)) ?? '', process.getuid!()),
    agents: (configDir) => claudeCli(claudeEnv(configDir)).agents(),
    async codexServer() {
      const rpc = new Rpc(await connectSocket(), 'the Codex server');
      try {
        const answers = (async () => {
          await rpc.call('initialize', { clientInfo: { name: 'agent_control_centre', title: 'Agent Control Centre', version: '0.1.0' }, capabilities: { experimentalApi: true, requestAttestation: false } });
          rpc.notify('initialized');
          return { open: (await rpc.call('thread/loaded/list')).data.length as number };
        })();
        return await Promise.race([answers, new Promise<never>((_, no) => setTimeout(() => no(new Error('The Codex server does not answer.')), 10_000).unref())]);
      } finally {
        rpc.close();
      }
    },
    async sockets(pids) {
      // lsof says that it failed if one of them has none.
      const out = await new Promise<string>((r) => void execFile(mac ? 'lsof' : 'ss', mac ? ['-nP', '-a', '-U', '-F', 'pdn', '-p', pids.join()] : ['-xpnH'], { timeout: 15_000, maxBuffer: 64 * 1024 * 1024 }, (_, o) => r(o ?? '')));
      return out.trim() ? (mac ? socketsInLsof : socketsInSs)(out) : null;
    },
    folderOf: async (pid) => (mac ? /^n(.*)$/m.exec((await said('lsof', ['-a', '-d', 'cwd', '-p', String(pid), '-F', 'n'])) ?? '')?.[1] ?? '' : await fs.promises.readlink(`/proc/${pid}/cwd`).catch(() => '')),
    async port(port) {
      const free = await new Promise<boolean>((r) => {
        const s = net.createServer().once('error', () => r(false)).once('listening', () => s.close(() => r(true)));
        s.listen(port, '127.0.0.1');
      });
      if (free) return 'free';
      const other = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(2000) }).then((r) => r.json() as Promise<{ app?: string }>).catch(() => null);
      return other?.app === 'agent-control-centre' ? 'app' : 'other';
    },
  };
}

// --- the examination ------------------------------------------------------

export async function examine(c: Computer): Promise<Part[]> {
  const short = (folder: string) => (folder === c.user || folder.startsWith(`${c.user}/`) ? `~${folder.slice(c.user.length)}` : folder);
  const where = (p: Program, folder?: string) => `process ${p.pid}${p.tty ? ` in terminal ${p.tty}` : ''}${folder ? `, folder ${short(folder)}` : ''}, for ${age(p.seconds)}`;
  const file = path.join(c.home, 'config.json');

  const app: Finding[] = [fine(`Node ${c.node}.`)];
  let config: Config | null = null, inFile: Config | null = null;
  try {
    config = readConfig(c.home, c.user);
    if (fs.existsSync(file)) inFile = JSON.parse(fs.readFileSync(file, 'utf8'));
    app.push(inFile ? fine(`Its settings are in ${short(file)}.`) : note('The app was not started here yet. Its first start writes its settings.'));
  } catch (e) {
    app.push(problem(`The app cannot read ${short(file)}: ${(e as Error).message}`, 'Correct that file, or move it away: the app then writes a new one.'));
  }

  const [claude, codex, programs] = await Promise.all([c.said('claude', ['--version']), c.said('codex', ['--version']), c.programs()]);
  const version = (s: string) => /\d+\.\d+\.\d+/.exec(s)?.[0] ?? 'of an unknown version';

  // The port, or who has it.
  const port = Number(c.env.ACC_PORT ?? config?.port ?? 7420), at = Number.isInteger(port) && port > 0 && port < 65_536 ? await c.port(port) : null;
  app.push(at === null ? problem(`"${c.env.ACC_PORT ?? config?.port}" is not a port.`, `Set "port" in ${short(file)} to a number such as 7420.`)
    : at === 'app' ? fine(`The app is running on port ${port}.`)
    : at === 'free' ? fine(`The app is not running. Its port, ${port}, is free.`)
    : problem(`Another program uses port ${port}, so the app cannot start.`, `End that program, or set "port" in ${short(file)} to another number.`));

  // Claude and its accounts.
  const accounts: Finding[] = [], usual = path.join(c.user, '.claude');
  /** The config of the usual account is beside its folder, not in it. */
  const used = (dir: string) => fs.existsSync(dir === usual ? path.join(c.user, '.claude.json') : path.join(dir, '.claude.json'));
  const folderOf = (a: Config['claude'][number]) => (a.configDir ? path.resolve(a.configDir) : usual);
  const inUse = new Map((config?.claude ?? []).map((a) => [folderOf(a), a.id]));
  const before = new Set((inFile?.claude ?? []).map(folderOf));
  const found = [...new Set([usual, ...fs.readdirSync(c.user).filter((d) => d.startsWith('.claude')).map((d) => path.join(c.user, d)).filter((d) => d !== usual && fs.statSync(d, { throwIfNoEntry: false })?.isDirectory() && used(d)), ...inUse.keys()])];
  const running: Finding[] = [], listed = new Map<string, number>(), known = new Set<number>();
  if (claude === null) {
    accounts.push(problem('`claude` is not installed, or not on your PATH.', 'If you want to use Claude, install Claude Code (https://claude.com/claude-code) and open a new terminal.'));
    for (const [dir, id] of inUse) accounts.push(note(`${id}, in ${short(dir)}: cannot be checked without \`claude\`.`));
  } else {
    accounts.push(fine(`Claude Code ${version(claude)} is installed.`));
    // Each by itself, because they come in the order in which Claude answers.
    const each = await Promise.all(found.map(async (dir) => {
      const accounts: Finding[] = [], running: Finding[] = [], all = { accounts, running };
      const id = inUse.get(dir), configDir = dir === usual ? undefined : dir, sign = signIn(configDir);
      const add = `To use it here: npm run -s acc -- accounts add ${short(dir)}`;
      // Asked about a folder without an account, Claude would create one.
      if (!used(dir)) {
        if (id) accounts.push(problem(fs.existsSync(dir) ? `${id}, in ${short(dir)}: nobody has signed in there.` : `${id}: its folder ${short(dir)} is gone.`, `Sign in with: ${sign}\nOr take it out of the app: npm run -s acc -- accounts remove ${id}`));
        return all;
      }
      const [status, agents] = await Promise.all([c.said('claude', ['auth', 'status'], claudeEnv(configDir)), c.agents(configDir).catch((e: Error) => e)]);
      const isIn = status === null ? false : /"loggedIn":\s*true/.test(status), notes = notesIn(dir), alive = Array.isArray(agents) ? agents : [];
      for (const n of [...notes, ...alive]) if (n.pid) known.add(n.pid);
      if (id) {
        accounts.push(isIn ? fine(`${id}, in ${short(dir)}: signed in${inFile && !before.has(dir) ? '. It is new, and the app adds it by itself' : ''}.`) : problem(`${id}, in ${short(dir)}: not signed in.`, `Sign in with: ${sign}`));
        listed.set(id, alive.length);
      } else if (alive.length) accounts.push(problem(`${short(dir)} is not used by the app, so ${many(alive.length, 'session')} there ${alive.length === 1 ? 'is' : 'are'} not shown.`, add));
      else accounts.push(note(`${short(dir)} is not used by the app${isIn ? ` (${config?.claudeFound?.includes(path.basename(dir)) ? 'it was taken out' : 'its name does not begin with .claude-'}). ${add}` : ', and nobody is signed in there.'}`));
      if (!Array.isArray(agents)) running.push(problem(`Claude does not list the sessions of ${id ?? short(dir)}: ${agents.message.split('\n')[0]}`, 'Run `claude agents --json` in a terminal to see why. Updating Claude Code may help.'));
      if (!Array.isArray(agents) || !id) return all;
      for (const m of missing(notes, alive, programs)) {
        const at = where(m.program, m.note.cwd);
        running.push(m.why === 'parked' ? note(`A Claude terminal shows only Claude's own list of agents (${at}). Its conversation went on in the background, and is shown as an agent of its own.`)
          : m.why === 'left' ? problem(`A Claude terminal shows only Claude's own list of agents (${at}). Its conversation went on in the background and was ended there, so no agent is shown for it.`, 'Close that terminal, or start something new in it. If the conversation has a card here, you can go on with it there.')
          : problem(`A Claude session runs, but Claude does not list it (${at}).`, m.note.sessionId ? `Close it there, then continue in the same folder with: ${configDir ? `CLAUDE_CONFIG_DIR=${short(dir)} ` : ''}claude --resume ${m.note.sessionId}` : 'Close it there and start Claude again.'));
      }
      return all;
    }));
    accounts.push(...each.flatMap((x) => x.accounts));
    running.push(...each.flatMap((x) => x.running));
    const unknown = config ? strangers(programs, known) : [];
    if (unknown.length) running.push(problem(`${unknown.length === 1 ? 'A Claude process belongs' : `${unknown.length} Claude processes belong`} to none of the accounts above:${(await Promise.all(unknown.map(async (p) => `\n      ${where(p, await c.folderOf(p.pid))}`))).join('')}`, 'If it was started with another CLAUDE_CONFIG_DIR, add that folder: npm run -s acc -- accounts add <folder>. If not, close it and start it again.'));
    if (listed.size) running.unshift(fine(`Claude lists ${[...inUse.values()].filter((id) => listed.has(id)).map((id) => `${many(listed.get(id)!, 'session')} of ${id}`).join(', ')}.`));
  }

  // Codex and its server.
  const server: Finding[] = [], { servers, clients } = codexIn(programs);
  if (codex === null) server.push((clients.length || (config?.codex && claude === null) ? problem('`codex` is not installed, or not on your PATH.', 'If you want to use Codex, install it (https://developers.openai.com/codex) and open a new terminal.') : note('`codex` is not installed, or not on your PATH. You need it only for agents of Codex.')));
  else {
    server.push(fine(`Codex ${version(codex)} is installed.`));
    server.push((await c.said('codex', ['login', 'status'])) === null ? problem('Codex is not signed in.', 'Sign in with: codex login') : fine('Codex is signed in.'));
  }
  if (config && !config.codex) server.push(note(`Codex is switched off in ${short(file)}, so none of its sessions are shown.`));
  else if (codex !== null || clients.length) {
    const open = await c.codexServer().catch((e: Error) => e), reached = !(open instanceof Error);
    server.push(reached ? fine('The shared Codex server runs.') : problem(open.message.startsWith('The Codex') ? open.message.split('. ')[0]!.replace(/\.?$/, '.') : `The shared Codex server cannot be reached: ${open.message}`, 'Open `codex` once in a terminal. That starts it.'));
    if (reached) running.push(fine(`The Codex server has ${many(open.open, 'conversation')} open.`));
    const sockets = clients.length && reached ? await c.sockets([...servers, ...clients].map((p) => p.pid)) : null;
    if (clients.length && reached && !sockets) running.push(note(`${many(clients.length, 'Codex process runs', 'Codex processes run')}. This computer does not say whether they use the shared server.`));
    else for (const p of clients) {
      if (sockets && isConnected(p.pid, servers.map((s) => s.pid), sockets)) continue;
      running.push(problem(`A Codex ${p.tty ? 'terminal' : 'process'} does not use the shared server, so it is not shown (${where(p, await c.folderOf(p.pid))}).`, p.tty ? 'Close it, and go on with: codex resume. Leave out --no-daemon and --remote.' : 'Another program started it, such as an editor. Start the agent here or in a terminal instead.'));
    }
  }

  // Terminals of others. One that this app started talks ACP and is shown.
  for (const a of knownAgents) {
    const own = programs.filter((p) => p.tty && settled(p) && script(p) === path.basename(a.command) && !p.args.some((x) => /^(--)?acp$/.test(x))), pids = new Set(own.map((p) => p.pid)), first = own.filter((p) => !pids.has(p.parent));
    if (first.length) running.push(problem(`${many(first.length, 'terminal')} of ${a.command} cannot be shown.`, `To see such an agent here, start it here${config?.acp?.some((x) => x.id === a.id) ? '' : `. First add it: npm run -s acc -- agents add ${a.id}`}.`));
  }
  if (!running.length) running.push(note('No agents were found.'));

  return [{ title: 'The app', findings: app }, { title: 'Claude', findings: accounts }, { title: 'Codex', findings: server }, { title: 'Running agents', findings: running }];
}

export function report(parts: Part[]): string {
  const signs = { fine: '✓', note: '·', problem: '!' }, problems = parts.flatMap((p) => p.findings).filter((f) => f.is === 'problem').length;
  const lines = (f: Finding) => [`  ${signs[f.is]} ${f.says}`, ...('todo' in f ? f.todo.split('\n').map((l) => `      ${l}`) : [])];
  return [
    ...parts.flatMap((p) => [p.title, ...p.findings.flatMap(lines), '']),
    'Not shown', ...notShown.map((n) => `  · ${n.what} ${n.why}`), '',
    problems ? `${many(problems, 'thing')} to look at, marked with “!”. Nothing was changed.` : 'No problems found. Nothing was changed.',
  ].join('\n');
}
