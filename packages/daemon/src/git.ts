// What changed in an agent's folder, read from Git. Never writes to the
// repository, and never runs a diff program that the repository asks for.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { NotPossible } from '@acc/core';

export type Scope = 'uncommitted' | 'branch';
export interface ChangedFile {
  /** From the agent's folder. */
  path: string;
  /** Its name before, if it was renamed. */
  from?: string;
  status: 'added' | 'modified' | 'deleted' | 'renamed' | 'untracked' | 'conflict' | 'repository';
  /** Lines. Null for binary and very large files. */
  added: number | null;
  removed: number | null;
}
export interface Changes {
  branch: string;
  /** What the branch started from, and how many commits it has since. Null if there is nothing to compare with. */
  base: { name: string; commits: number } | null;
  files: ChangedFile[];
  /** Files left out because there are too many. */
  more: number;
}
export interface FileDiff {
  text: string;
  clipped: boolean;
}

/** One commit of the history. `by` is its author. */
export interface Commit {
  id: string;
  at: number;
  title: string;
  by: string;
}
export interface Log {
  branch: string;
  /** Latest first. */
  commits: Commit[];
  /** How many there are in all, and when the first one was made. */
  total: number;
  since: number;
}

const maxFiles = 500, maxDiff = 400_000, maxCount = 1_000_000;

/** `ok` lists exit codes that are results rather than errors. */
function git(cwd: string, args: string[], ok = [0]): Promise<string> {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')));
  return new Promise((res, rej) => {
    // No optional locks: a refresh here must not get in the way of the agent's own Git commands.
    execFile('git', ['--no-optional-locks', '--literal-pathspecs', '-c', 'core.fsmonitor=false', '-c', 'core.quotePath=false', ...args], { cwd, env: { ...env, LC_ALL: 'C' }, timeout: 20_000, maxBuffer: 64 * 1024 * 1024 }, (e, out, err) => {
      if (!e || ok.includes(e.code as number)) return res(out);
      rej(new NotPossible(e.killed ? 'Git took too long to answer.' : `Git: ${err.trim().split('\n')[0] || e.message}`));
    });
  });
}
/** What Git knows below a folder, and what is new there. Null outside of a repository. */
export const filesIn = (cwd: string): Promise<string[] | null> => git(cwd, ['ls-files', '-co', '--exclude-standard', '-z']).then((s) => s.split('\0').filter(Boolean), () => null);
const maybe = (cwd: string, args: string[]) => git(cwd, args).then((s) => s.trim(), () => '');
const show = ['diff', '--no-ext-diff', '--no-textconv', '--no-color', '--find-renames', '--relative'];

/** The first commit-ish of these that exists: what this branch was most likely started from. */
async function findBase(cwd: string, branch: string): Promise<{ name: string; at: string; commits: number } | null> {
  const main = maybe(cwd, ['symbolic-ref', '--short', '-q', 'refs/remotes/origin/HEAD']);
  const found = await Promise.all([main, 'origin/main', 'origin/master', 'main', 'master'].map(async (n) => {
    const name = await n;
    return { name, at: name && name !== branch ? await maybe(cwd, ['merge-base', name, 'HEAD']) : '' };
  }));
  const first = found.find((f) => f.at);
  return first ? { ...first, commits: Number(await maybe(cwd, ['rev-list', '--count', `${first.at}..HEAD`])) } : null;
}

async function start(cwd: string, scope: Scope, needBase = true) {
  if (!fs.existsSync(cwd)) throw new NotPossible(`The folder is gone: ${cwd}`);
  if ((await maybe(cwd, ['rev-parse', '--is-inside-work-tree'])) !== 'true') throw new NotPossible('This folder is not in a Git repository.');
  const [commit, branch] = await Promise.all([maybe(cwd, ['rev-parse', '--verify', '-q', 'HEAD']), maybe(cwd, ['branch', '--show-current'])]);
  // Before the first commit, everything is new.
  const head = commit || (await git(cwd, ['hash-object', '-t', 'tree', '/dev/null'])).trim();
  const base = needBase ? await findBase(cwd, branch) : null;
  return { branch, base, from: scope === 'branch' && base ? base.at : head };
}

/** The latest commits of what is checked out, or null if there are none. In a part of a larger repository, only those that touch it. */
export async function log(cwd: string, limit: number): Promise<Log | null> {
  if (!(await maybe(cwd, ['rev-parse', '--verify', '-q', 'HEAD']))) return null;
  const inside = (await maybe(cwd, ['rev-parse', '--show-prefix'])) ? ['--', '.'] : [];
  const [branch, latest, times] = await Promise.all([
    maybe(cwd, ['branch', '--show-current']),
    // When it was committed and not when it was written, which a rebase keeps: only that is in the order of the list.
    git(cwd, ['log', '--no-show-signature', `--max-count=${limit}`, '-z', '--format=%h%x1f%ct%x1f%an%x1f%s', ...inside]),
    git(cwd, ['log', '--no-show-signature', '--format=%ct', ...inside]),
  ]);
  const all = times.split('\n').filter(Boolean).map(Number);
  if (!all.length) return null;
  const commits = latest.split('\0').filter(Boolean).map((c): Commit => {
    const [id = '', at, by = '', title = ''] = c.split('\x1f');
    return { id, at: Number(at) * 1000, by, title };
  });
  return { branch, commits, total: all.length, since: all.reduce((a, b) => Math.min(a, b)) * 1000 };
}

const kinds: Record<string, ChangedFile['status']> = { A: 'added', M: 'modified', T: 'modified', D: 'deleted', R: 'renamed', C: 'added', U: 'conflict' };

/** Joins the two lists that Git gives, both separated by zero bytes. Pure. */
export function parseLists(names: string, numbers: string): ChangedFile[] {
  const lines = new Map<string, [number | null, number | null]>();
  const n = numbers.split('\0');
  for (let i = 0; i < n.length - 1; i++) {
    const [added = '', removed = '', file = ''] = n[i]!.split('\t');
    const count = (s: string) => (s === '-' ? null : Number(s));
    // A renamed file has an empty name here, and both names after it.
    lines.set(file || n[(i += 2)]!, [count(added), count(removed)]);
  }
  const out: ChangedFile[] = [];
  const t = names.split('\0');
  for (let i = 0; i < t.length - 1; ) {
    const kind = t[i++]![0]!, first = t[i++]!, renamed = kind === 'R' || kind === 'C', file = renamed ? t[i++]! : first;
    const [added, removed] = lines.get(file) ?? [null, null];
    // An unmerged file is listed twice.
    if (out.at(-1)?.path === file) continue;
    out.push({ path: file, ...(kind === 'R' ? { from: first } : {}), status: kinds[kind] ?? 'modified', added, removed });
  }
  return out;
}

async function untracked(cwd: string, file: string): Promise<ChangedFile> {
  const f: ChangedFile = { path: file, status: 'untracked', added: null, removed: 0 };
  if (file.endsWith('/')) return { ...f, status: 'repository' };
  try {
    const at = path.join(cwd, file), info = await fs.promises.lstat(at);
    if (info.isSymbolicLink()) return { ...f, added: 1 };
    if (!info.isFile() || info.size > maxCount) return f;
    const text = await fs.promises.readFile(at, 'utf8');
    return text.includes('\0') ? f : { ...f, added: text === '' ? 0 : text.split('\n').length - (text.endsWith('\n') ? 1 : 0) };
  } catch {
    return f; // just deleted, or not readable
  }
}

/** `first` picks files that are listed first, so that they are never among those left out. */
export async function changes(cwd: string, scope: Scope, first: (file: string) => boolean = () => false): Promise<Changes> {
  const { branch, base, from } = await start(cwd, scope);
  const [names, numbers, others] = await Promise.all([git(cwd, [...show, '--name-status', '-z', from]), git(cwd, [...show, '--numstat', '-z', from]), git(cwd, ['ls-files', '-z', '--others', '--exclude-standard'])]);
  const all = [...parseLists(names, numbers), ...others.split('\0').filter(Boolean)];
  const name = (f: ChangedFile | string) => (typeof f === 'string' ? f : f.path);
  const kept = [...all.filter((f) => first(name(f))), ...all.filter((f) => !first(name(f)))].slice(0, maxFiles);
  const files = await Promise.all(kept.map((f) => (typeof f === 'string' ? untracked(cwd, f) : f)));
  return { branch, base: base && { name: base.name, commits: base.commits }, files, more: all.length - files.length };
}

export async function fileDiff(cwd: string, scope: Scope, file: string, before?: string): Promise<FileDiff> {
  // Git itself decides whether this is a new file of this folder; any other path gives an empty diff.
  const [{ from }, fresh] = await Promise.all([start(cwd, scope, scope === 'branch'), git(cwd, ['ls-files', '-z', '--others', '--exclude-standard', '--', file]).catch(() => '')]);
  const isNew = fresh === `${file}\0`;
  const text = isNew ? await git(cwd, ['diff', '--no-index', '--no-ext-diff', '--no-textconv', '--no-color', '--', '/dev/null', file], [0, 1]) : await git(cwd, [...show, from, '--', file, ...(before ? [before] : [])]);
  return text.length > maxDiff ? { text: text.slice(0, text.lastIndexOf('\n', maxDiff)), clipped: true } : { text, clipped: false };
}
