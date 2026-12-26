// What happened in a project: what its agents came to, day by day, and the commits.
// These are records and not a model's words, so they are there at once, cost nothing
// and can be trusted. The story in the summary (briefs.ts) is written from the same.
import fs from 'node:fs';
import path from 'node:path';
import type { Commit, Log } from './git.ts';

/** The last result of an agent on one day. */
export interface Result {
  key: string;
  at: number;
  kind: 'finished' | 'failed' | 'question';
  text: string;
  /** How many turns it finished on that day. */
  turns: number;
}
export type Step = ({ of: 'agent'; code: string; name: string } & Result) | ({ of: 'commit' } & Commit);
export interface Past {
  /** Latest first. */
  steps: Step[];
  /** There are earlier ones. */
  more: boolean;
  /** Null if the project is not in a Git repository, or without a commit. */
  git: Omit<Log, 'commits'> | null;
}

/** Both lists have to be complete down to `limit`, latest first. */
export function merge(results: Step[], commits: Step[], limit: number): Pick<Past, 'steps' | 'more'> {
  const all = [...results, ...commits].sort((a, b) => b.at - a.at);
  return { steps: all.slice(0, limit), more: all.length > limit };
}

/** How a project introduces itself. Only a file of its own: a link could lead to anything on this Mac. */
export function readme(folder: string, max = 1500): string {
  try {
    const name = fs.readdirSync(folder).find((f) => /^readme(\.(md|txt|rst))?$/i.test(f)), file = path.join(folder, name ?? '');
    if (!name || !fs.lstatSync(file).isFile()) return '';
    const start = Buffer.alloc(max * 4), open = fs.openSync(file, 'r');
    try {
      return start.toString('utf8', 0, fs.readSync(open, start)).slice(0, max).trim();
    } finally {
      fs.closeSync(open);
    }
  } catch {
    return '';
  }
}
