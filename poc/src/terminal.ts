// Drives a real terminal UI in a private tmux server, for testing sessions
// that the app did not launch. Never touches the user's own tmux.
import { execFileSync } from 'node:child_process';
import { agentEnv, sleep } from './util.ts';

export class Terminal {
  private socket: string;
  constructor(name: string, cwd: string, command: string[], env: Record<string, string> = {}) {
    this.socket = `acc-poc-${process.pid}-${name}`;
    const full = agentEnv(env);
    delete full.TMUX;
    execFileSync('tmux', ['-L', this.socket, '-f', '/dev/null', 'new-session', '-d', '-s', 'poc', '-x', '150', '-y', '50', '-c', cwd, ...command], { env: full });
  }
  private tmux(...args: string[]) {
    return execFileSync('tmux', ['-L', this.socket, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  }
  screen(): string {
    try {
      return this.tmux('capture-pane', '-p', '-t', 'poc');
    } catch {
      return '';
    }
  }
  /** Last non-empty lines, for a readable log. */
  tail(n = 14): string {
    return this.screen().split('\n').filter((l) => l.trim()).slice(-n).map((l) => `        | ${l.slice(0, 130)}`).join('\n');
  }
  key(k: string) {
    this.tmux('send-keys', '-t', 'poc', k);
  }
  async type(text: string) {
    this.tmux('send-keys', '-t', 'poc', '-l', text);
    await sleep(400);
    this.key('Enter');
  }
  close() {
    try {
      this.tmux('kill-server');
    } catch {}
  }
}
