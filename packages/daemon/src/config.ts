import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { knownAgents, type AcpAgent } from '@acc/adapter-acp';

export interface Config {
  port: number;
  codex: boolean;
  claude: { id: string; configDir?: string }[];
  /** Folders of Claude accounts that were found here at some time. One that is not under `claude` was taken out by the user, and stays out. */
  claudeFound?: string[];
  /** Agents that speak the Agent Client Protocol. */
  acp?: AcpAgent[];
}

/** Where everything is kept. On Linux by the XDG convention, in which a relative path does not count. */
export function appHome(env = process.env, mac = process.platform === 'darwin'): string {
  if (env.ACC_HOME !== undefined) return env.ACC_HOME;
  if (mac) return path.join(os.homedir(), 'Library', 'Application Support', 'AgentControlCentre');
  return path.join(path.isAbsolute(env.XDG_DATA_HOME ?? '') ? env.XDG_DATA_HOME! : path.join(os.homedir(), '.local', 'share'), 'agent-control-centre');
}

/** Creates a private file once and returns its content. */
function once(file: string, content: () => string): string {
  try {
    fs.writeFileSync(file, content(), { mode: 0o600, flag: 'wx' });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
  }
  return fs.readFileSync(file, 'utf8');
}

const hasConfig = (folder: string) => fs.existsSync(path.join(folder, '.claude.json'));
/** Further Claude accounts: folders like ~/.claude-work that hold a config of their own. */
const folders = (user: string) => fs.readdirSync(user).filter((d) => d.startsWith('.claude-') && hasConfig(path.join(user, d))).sort();
const account = (user: string, folder: string) => ({ id: folder.slice(1), configDir: path.join(user, folder) });
const firstConfig = (user: string): Config => ({ port: 7420, codex: true, claude: [{ id: 'claude' }, ...folders(user).map((d) => account(user, d))], claudeFound: folders(user), acp: [] });

/** The config with the accounts that came since. Pure but for looking at the folders. */
export function withNewAccounts(config: Config, home: string, user = os.homedir()): Config {
  const now = folders(user), used = new Set(config.claude.map((a) => a.configDir && path.resolve(a.configDir)));
  // A config from before this was noted down. What was there at the first start was found then, so it was taken out since.
  const born = (f: string) => fs.statSync(f, { throwIfNoEntry: false })?.birthtimeMs ?? 0;
  const known = config.claudeFound ?? now.filter((d) => born(path.join(user, d)) <= born(path.join(home, 'token')));
  const taken = new Set(['codex', ...config.claude.map((a) => a.id), ...(config.acp ?? []).map((a) => a.id)]);
  const more = now.filter((d) => !known.includes(d) && !used.has(path.join(user, d)) && !taken.has(d.slice(1)));
  return { ...config, claude: [...config.claude, ...more.map((d) => account(user, d))], claudeFound: [...new Set([...known, ...now])] };
}

/** Where the hooks of one Claude account report to. */
export const hookSocket = (home: string, accountId: string) => path.join(home, `${accountId}.sock`);

/** The config as the app would use it now, without creating or changing anything. */
export function readConfig(home = appHome(), user = os.homedir()): Config {
  const file = path.join(home, 'config.json');
  return fs.existsSync(file) ? withNewAccounts(JSON.parse(fs.readFileSync(file, 'utf8')), home, user) : firstConfig(user);
}
/** The accounts in use, without creating anything. */
export const accounts = (home = appHome(), user = os.homedir()): Config['claude'] => readConfig(home, user).claude;

/** Changes the file as a whole, or leaves it as it is. From the file and not from what is in use: the port may come from elsewhere. */
function change(home: string, f: (c: Config) => Config): Config {
  const file = path.join(home, 'config.json'), before = JSON.parse(fs.readFileSync(file, 'utf8')) as Config, after = f(before);
  if (JSON.stringify(before) === JSON.stringify(after)) return after;
  fs.writeFileSync(`${file}.new`, JSON.stringify(after, null, 2), { mode: 0o600 });
  fs.renameSync(`${file}.new`, file);
  return after;
}

/** Adds the Claude account in a folder, wherever that is, or takes one out. Its files stay as they are. */
export function setAccount(o: { add: string } | { remove: string }, home = appHome(), user = os.homedir()): string {
  const { config } = setUp(home, user);
  if ('remove' in o) {
    if (!config.claude.some((a) => a.id === o.remove)) throw new Error(`There is no Claude account called "${o.remove}". Accounts: ${config.claude.map((a) => a.id).join(', ')}`);
    change(home, (c) => ({ ...c, claude: c.claude.filter((a) => a.id !== o.remove) }));
    return o.remove;
  }
  const folder = path.resolve(o.add), usual = folder === path.join(user, '.claude');
  if (config.claude.some((a) => (a.configDir ? path.resolve(a.configDir) : path.join(user, '.claude')) === folder)) throw new Error('This account is in use already.');
  if (!usual && !hasConfig(folder)) throw new Error(`There is no Claude account in ${folder}. Sign in there first: ${signIn(folder)}`);
  // It is part of keys and of file names.
  const id = usual ? 'claude' : path.basename(folder).replace(/^\./, '').toLowerCase().replace(/[^a-z0-9-]+/g, '-');
  if (!/^[a-z0-9]/.test(id) || id === 'codex' || [...config.claude, ...(config.acp ?? [])].some((a) => a.id === id)) throw new Error(`"${id}" cannot be used as a name, or is in use already. Give the folder another name.`);
  change(home, (c) => ({ ...c, claude: [...c.claude, { id, ...(usual ? {} : { configDir: folder }) }] }));
  return id;
}
const quoted = (s: string) => (/^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replaceAll("'", `'\\''`)}'`);
/** How to sign in to an account, in a terminal. */
export const signIn = (configDir?: string) => `${configDir ? `CLAUDE_CONFIG_DIR=${quoted(configDir)} ` : ''}claude auth login`;

/** Adds, replaces or removes an ACP agent. It takes effect when the app starts. */
export function setAgent(what: { add: AcpAgent } | { remove: string }, home = appHome()) {
  const { config } = setUp(home), id = 'add' in what ? what.add.id : what.remove, others = (config.acp ?? []).filter((a) => a.id !== id);
  if ('add' in what) {
    // It is part of keys and of file names.
    if (!/^[a-z][a-z0-9-]{0,30}$/.test(id)) throw new Error('The name must be lower-case letters, digits and "-".');
    if (id === 'codex' || config.claude.some((a) => a.id === id)) throw new Error(`"${id}" is already in use.`);
    if (!what.add.command) throw new Error(`"${id}" is not a known agent (${knownAgents.map((a) => a.id).join(', ')}). Add the command that starts it.`);
  } else if (others.length === (config.acp ?? []).length) throw new Error(`There is no agent called "${id}".`);
  change(home, (c) => ({ ...c, acp: 'add' in what ? [...others, what.add] : others }));
}

export function setUp(home = appHome(), user = os.homedir()) {
  fs.mkdirSync(home, { recursive: true, mode: 0o700 });
  const token = once(path.join(home, 'token'), () => randomBytes(32).toString('hex')).trim();
  once(path.join(home, 'config.json'), () => JSON.stringify(firstConfig(user), null, 2));
  const config = change(home, (c) => withNewAccounts(c, home, user));
  return { home, token, config: { ...config, port: Number(process.env.ACC_PORT ?? config.port) } };
}
