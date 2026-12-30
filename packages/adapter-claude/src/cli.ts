import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import type { AgentEventBody, HistoryItem, StoredSession } from '@acc/core';
import { nodePath } from '@acc/core/node';

const run = promisify(execFile);

export interface LiveAgent {
  sessionId: string;
  cwd: string;
  name?: string;
  pid?: number;
  status?: string;
  waitingFor?: string;
  /** Runs in a terminal window, not inside another program. */
  terminal?: boolean;
  /** The job, for a session in the background. */
  id?: string;
}

/** Everything the adapter runs outside the SDK. Replaced by a fake in tests. */
export interface ClaudeCli {
  binary(): Promise<string>;
  version(): Promise<string>;
  agents(): Promise<LiveAgent[]>;
  history(id: string, limit: number): Promise<HistoryItem[]>;
  stored(limit: number): Promise<StoredSession[]>;
  /** The permission mode that the user's own settings name for this folder, if they do. */
  ownMode(cwd: string): Promise<string | null>;
  /** After how many days Claude deletes a conversation that nobody has used. */
  keeps(): Promise<number>;
  /** Ends an idle session the way closing its window does. False if it did not end. */
  end(pid: number): Promise<boolean>;
}

/**
 * The environment for one account. Variables from an enclosing Claude session
 * confuse a new one, and a stray API key would move usage from the user's plan
 * to paid API billing.
 */
export function claudeEnv(configDir?: string): Record<string, string> {
  const drop = /^(CLAUDECODE|CLAUDE_PID|CLAUDE_EFFORT|CLAUDE_CODE_.*|CLAUDE_AGENT_SDK_.*|CLAUDE_CONFIG_DIR|ANTHROPIC_API_KEY|ANTHROPIC_AUTH_TOKEN)$/;
  const env = Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined && !drop.test(e[0])));
  // The default account must leave this unset: setting it, even to ~/.claude, selects another config file.
  return { ...env, ...(configDir ? { CLAUDE_CONFIG_DIR: configDir } : {}) };
}

/** Which of these processes have a terminal, by what `ps` says: `ttys003` on macOS, `pts/3` or `tty1` on Linux, `??` or `?` for none. */
export const inTerminal = (ps: string) => new Set([...ps.matchAll(/(\d+)[ \t]+(?:ttys?\d+|pts\/\d+)/g)].map((m) => Number(m[1])));

export function claudeCli(env: Record<string, string>): ClaudeCli {
  const options = { env, timeout: 15_000, maxBuffer: 256 * 1024 * 1024 };
  const read = async (...args: string[]) => JSON.parse((await run(nodePath(), [path.join(import.meta.dirname, 'read.ts'), ...args], options)).stdout);
  return {
    binary: async () => (await run('/bin/sh', ['-c', 'command -v claude'], options)).stdout.trim(),
    version: async () => /\d+\.\d+\.\d+/.exec((await run('claude', ['--version'], options)).stdout)?.[0] ?? 'unknown',
    agents: async () => {
      const all = (JSON.parse((await run('claude', ['agents', '--json'], options)).stdout) as Partial<LiveAgent>[]).filter((a): a is LiveAgent => !!a.sessionId && !!a.cwd);
      const pids = all.flatMap((a) => a.pid ?? []);
      // Fails if one of them has just ended; the output is still good.
      const ps = pids.length ? await run('ps', ['-o', 'pid=,tty=', '-p', pids.join()], options).catch((e) => ({ stdout: String(e.stdout ?? '') })) : { stdout: '' };
      const shown = inTerminal(ps.stdout);
      return all.map((a) => ({ ...a, terminal: shown.has(a.pid ?? 0) }));
    },
    end: async (pid) => {
      const gone = () => {
        try {
          process.kill(pid, 0);
          return false;
        } catch {
          return true;
        }
      };
      if (!gone()) process.kill(pid, 'SIGTERM');
      for (let i = 0; i < 100 && !gone(); i++) await new Promise((r) => setTimeout(r, 100));
      return gone();
    },
    history: (id, limit) => read('history', id, String(limit)),
    stored: (limit) => read('list', '', String(limit)),
    ownMode: (cwd) => read('mode', cwd),
    keeps: () => read('keeps'),
  };
}

export function toExecution(a: LiveAgent): AgentEventBody {
  switch (a.status) {
    case 'busy':
      return { kind: 'execution', execution: 'working' };
    case 'idle':
      return { kind: 'execution', execution: 'idle' };
    case 'waiting':
      return { kind: 'execution', execution: /permission|sandbox/.test(a.waitingFor ?? '') ? 'waiting_permission' : 'waiting_input' };
    default:
      return { kind: 'execution', execution: 'unknown' };
  }
}
