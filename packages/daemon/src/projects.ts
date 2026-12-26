// Projects that the user added. Most need no entry: a project is the name of a folder, so it is
// there as soon as an agent works in that folder. An entry keeps one that has no agents (yet).
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { NotPossible } from '@acc/core';

export interface Project {
  /** The name of its folder, as for the sessions that start there. */
  name: string;
  folder: string;
  createdAt: number;
}

export const isFolder = (at: string) => !!fs.statSync(at, { throwIfNoEntry: false })?.isDirectory();
/** The same folder can be reached by several paths, such as /tmp and /private/tmp. */
export const sameFolder = (a: string, b: string) => {
  const real = (f: string) => { try { return fs.realpathSync(f); } catch { return path.resolve(f); } };
  return real(a) === real(b);
};

/** Why this cannot be the name of a new folder, if it cannot. It must be a single name, so that it never leads out of `parent`. */
export function badName(name: string): string {
  if (!name) return 'A project needs a name.';
  if (name.startsWith('.')) return 'A name that begins with a dot would hide the folder.';
  if (/[/\\:\0]/.test(name)) return 'The name of a folder cannot contain / \\ or a colon.';
  return Buffer.byteLength(name) > 200 ? 'This name is too long.' : '';
}

/** Makes the folder of a new project, with a Git repository in it if wanted. One that is there and empty will do. */
export async function makeFolder(parent: string, name: string, git: boolean): Promise<string> {
  const problem = badName(name), folder = path.join(parent, name);
  if (problem) throw new NotPossible(problem);
  if (fs.existsSync(folder) && (!isFolder(folder) || fs.readdirSync(folder).some((f) => f !== '.DS_Store'))) throw new NotPossible(`There is something called “${name}” in this place already. To work in that folder, choose “Use a folder”.`);
  try {
    fs.mkdirSync(folder, { recursive: true });
  } catch (e) {
    throw new NotPossible(`The folder could not be made: ${(e as Error).message}`);
  }
  if (git) await new Promise<void>((done, fail) => execFile('git', ['init', '--quiet'], { cwd: folder, timeout: 20_000 }, (error, _, said) => (error ? fail(new NotPossible(`The folder is there now, but Git could not be set up in it: ${said.trim().split('\n')[0] || error.message}`)) : done())));
  return folder;
}
