import fs from 'node:fs';
import path from 'node:path';

/** Throwaway working folder, one per script. Gitignored. */
export function sandbox(name: string): string {
  const dir = path.join(sandboxRoot, name);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/**
 * Environment for launched agents. Drops variables inherited from a parent
 * Claude session, and API keys, which would override the subscription.
 */
export function agentEnv(extra: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v === undefined || k === 'CLAUDECODE' || k === 'CLAUDE_PID' || k === 'CLAUDE_EFFORT') continue;
    if (k.startsWith('CLAUDE_CODE_') || k === 'ANTHROPIC_API_KEY' || k === 'ANTHROPIC_AUTH_TOKEN' || k === 'OPENAI_API_KEY') continue;
    env[k] = v;
  }
  return { ...env, ...extra };
}

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Polls until `fn` returns something truthy, or throws after `ms`. */
export async function until<T>(what: string, fn: () => T | Promise<T>, ms = 60_000): Promise<NonNullable<T>> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v as NonNullable<T>;
    await sleep(100);
  }
  throw new Error(`timed out after ${ms / 1000}s waiting for: ${what}`);
}

/** Rejects if `work` takes longer than `ms`, so that cleanup still runs. */
export function within<T>(ms: number, work: Promise<T>): Promise<T> {
  return Promise.race([
    work,
    new Promise<never>((_, rej) => setTimeout(() => rej(new Error(`case took longer than ${ms / 1000}s`)), ms).unref()),
  ]);
}

export const sandboxRoot = path.resolve(import.meta.dirname, '..', '.sandbox');

export class Report {
  private results: { name: string; ok: boolean }[] = [];
  private title: string;
  private t0 = Date.now();
  constructor(title: string) {
    this.title = title;
    console.log(`\n# ${title}`);
  }
  log(msg: string) {
    console.log(`  ${((Date.now() - this.t0) / 1000).toFixed(1).padStart(5)}s  ${msg}`);
  }
  check(name: string, ok: boolean, detail = '') {
    this.results.push({ name, ok });
    this.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
  }
  /** Records something learned that has no right or wrong answer. */
  finding(name: string, value: string) {
    this.log(`NOTE  ${name}: ${value}`);
  }
  /**
   * Runs independent cases at the same time; a crash fails only its own case.
   * Name cases on the command line to run only those.
   */
  async cases(cases: Record<string, () => Promise<void>>) {
    const only = process.argv.slice(2);
    await Promise.all(
      Object.entries(cases)
        .filter(([name]) => !only.length || only.includes(name))
        .map(([name, run]) => run().catch((e) => this.check(`${name}: ran to the end`, false, String(e)))),
    );
  }
  finish(): number {
    const failed = this.results.filter((r) => !r.ok);
    console.log(`\n${this.title}: ${this.results.length - failed.length}/${this.results.length} passed`);
    for (const f of failed) console.log(`  failed: ${f.name}`);
    return failed.length ? 1 : 0;
  }
}
