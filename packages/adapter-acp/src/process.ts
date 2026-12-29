import { spawn } from 'node:child_process';
import readline from 'node:readline';
import type { Msg, Transport } from '@acc/core/rpc';
import type { AcpAgent } from './agents.ts';

export interface AgentProcess extends Transport {
  /** The last thing it wrote to its error output, to explain an unexpected end. */
  lastWords(): string;
  ended: Promise<void>;
}

/**
 * Waits until its input closes, which also happens when this app is killed, and
 * then ends the agent with everything it started. Not every agent ends by itself.
 * `-s` is for the shell of Debian and Ubuntu, which takes no `--` after `-TERM`.
 */
const undertaker = `read -r _
kill -s TERM -- "-$1" 2>/dev/null || exit 0
for _ in 1 2 3 4 5 6; do sleep 0.5; kill -s 0 -- "-$1" 2>/dev/null || exit 0; done
kill -s KILL -- "-$1"`;

/** Starts the agent with its messages on standard input and output, one JSON object per line. */
export async function startAgent(a: AcpAgent, cwd: string): Promise<AgentProcess> {
  // A group of its own, so that closing it also ends commands it started, and Ctrl+C in our terminal does not reach it.
  const p = spawn(a.command, a.args, { cwd, env: { ...process.env, ...a.env }, stdio: ['pipe', 'pipe', 'pipe'], detached: true });
  await new Promise<void>((res, rej) => {
    p.once('spawn', res);
    p.once('error', (e: NodeJS.ErrnoException) => rej(e.code === 'ENOENT' ? new Error(`"${a.command}" is not installed, or not on your PATH.`) : e));
  });
  const watcher = spawn('/bin/sh', ['-c', undertaker, 'sh', String(p.pid)], { stdio: ['pipe', 'ignore', 'ignore'], detached: true });
  watcher.on('error', () => p.kill());
  watcher.stdin.on('error', () => {});
  watcher.unref();
  let words = '';
  p.stderr.on('data', (d) => (words = (words + d).slice(-4000)));
  p.stdin.on('error', () => {}); // it ended while we were writing; `exit` follows
  const ended = new Promise<void>((r) => p.once('close', () => r()));
  const t: AgentProcess = {
    onMessage: () => {}, onClose: () => {}, ended,
    lastWords: () => words.trim().split('\n').at(-1)?.trim().slice(0, 300) ?? '',
    send: (m) => void p.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`),
    close() {
      p.stdin.end();
      watcher.stdin.end();
    },
  };
  readline.createInterface({ input: p.stdout }).on('line', (line) => {
    let m: Msg;
    try {
      m = JSON.parse(line);
    } catch {
      return; // some agents print notes there, too
    }
    if (m && typeof m === 'object') t.onMessage(m);
  });
  void ended.then(() => {
    watcher.stdin.end(); // whatever it left running
    t.onClose();
  });
  return t;
}
