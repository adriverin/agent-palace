import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { knownAgents, type AcpAgent } from '@acc/adapter-acp';

export interface Config {
  port: number;
  codex: boolean;
  claude: { id: string; configDir?: string }[];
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

/** Further Claude accounts: folders like ~/.claude-work that hold a config of their own. */
function claudeAccounts(home = os.homedir()): Config['claude'] {
  const more = fs.readdirSync(home).filter((d) => d.startsWith('.claude-') && fs.existsSync(path.join(home, d, '.claude.json')));
  return [{ id: 'claude' }, ...more.map((d) => ({ id: d.slice(1), configDir: path.join(home, d) }))];
}

/** Where the hooks of one Claude account report to. */
export const hookSocket = (home: string, accountId: string) => path.join(home, `${accountId}.sock`);

/** The accounts in use, without creating anything. */
export function accounts(home = appHome()): Config['claude'] {
  const file = path.join(home, 'config.json');
  return fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, 'utf8')) as Config).claude : claudeAccounts();
}

/** Adds, replaces or removes an ACP agent. It takes effect when the app starts. */
export function setAgent(change: { add: AcpAgent } | { remove: string }, home = appHome()) {
  const { config } = setUp(home), id = 'add' in change ? change.add.id : change.remove, others = (config.acp ?? []).filter((a) => a.id !== id);
  if ('add' in change) {
    // It is part of keys and of file names.
    if (!/^[a-z][a-z0-9-]{0,30}$/.test(id)) throw new Error('The name must be lower-case letters, digits and "-".');
    if (id === 'codex' || config.claude.some((a) => a.id === id)) throw new Error(`"${id}" is already in use.`);
    if (!change.add.command) throw new Error(`"${id}" is not a known agent (${knownAgents.map((a) => a.id).join(', ')}). Add the command that starts it.`);
  } else if (others.length === (config.acp ?? []).length) throw new Error(`There is no agent called "${id}".`);
  const file = path.join(home, 'config.json'), acp = 'add' in change ? [...others, change.add] : others;
  // From the file again: the port in use may come from elsewhere.
  fs.writeFileSync(`${file}.new`, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), acp }, null, 2), { mode: 0o600 });
  fs.renameSync(`${file}.new`, file);
}

export function setUp(home = appHome()) {
  fs.mkdirSync(home, { recursive: true, mode: 0o700 });
  const token = once(path.join(home, 'token'), () => randomBytes(32).toString('hex')).trim();
  const config = JSON.parse(once(path.join(home, 'config.json'), () => JSON.stringify({ port: 7420, codex: true, claude: claudeAccounts(), acp: [] } satisfies Config, null, 2))) as Config;
  return { home, token, config: { ...config, port: Number(process.env.ACC_PORT ?? config.port) } };
}
