// Drives a real terminal in a private tmux server, for sessions that the app
// did not launch. Never touches the user's own tmux.
import { execFileSync } from 'node:child_process';

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class Terminal {
  private socket: string;
  constructor(name: string, cwd: string, env: Record<string, string>) {
    this.socket = `acc-check-${process.pid}-${name}`;
    const { TMUX: _, ...clean } = env;
    // A plain shell, so that it is still there when Claude has ended.
    execFileSync('tmux', ['-L', this.socket, '-f', '/dev/null', 'new-session', '-d', '-s', 'check', '-x', '150', '-y', '50', '-c', cwd, 'zsh', '-f'], { env: clean });
  }
  private tmux(...args: string[]) {
    return execFileSync('tmux', ['-L', this.socket, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  }
  screen(): string {
    try {
      return this.tmux('capture-pane', '-p', '-t', 'check');
    } catch {
      return '';
    }
  }
  key(k: string) {
    this.tmux('send-keys', '-t', 'check', k);
  }
  async type(text: string) {
    this.tmux('send-keys', '-t', 'check', '-l', text);
    await sleep(400);
    this.key('Enter');
  }
  close() {
    try {
      this.tmux('kill-server');
    } catch {
      // Already gone.
    }
  }
}
