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

/** Why this cannot be the name of a new folder, if it cannot. */
export function badName(name: string): string {
  if (!name) return 'A project needs a name.';
  if (name.startsWith('.')) return 'A name that begins with a dot would hide the folder.';
  if (/[/\\:\0]/.test(name)) return 'The name of a folder cannot contain / \\ or a colon.';
  return Buffer.byteLength(name) > 200 ? 'This name is too long.' : '';
}

/** `new`: it can be made, because the folder above it is there. `empty`: just made, perhaps in the window of macOS. `used`: something is in it. `none`: neither there nor possible. */
export type FolderState = 'new' | 'empty' | 'used' | 'none';
export function folderState(folder: string): FolderState {
  if (!fs.existsSync(folder)) return isFolder(path.dirname(folder)) ? 'new' : 'none';
  if (!isFolder(folder)) return 'none';
  try {
    return fs.readdirSync(folder).some((f) => f !== '.DS_Store') ? 'used' : 'empty';
  } catch {
    return 'used'; // it may not be read, so nothing should be done to it
  }
}

/** Gets the folder of a project ready: makes it if it is new, and sets up Git if wanted. One with something in it is not touched. */
export async function prepareFolder(folder: string, git: boolean): Promise<void> {
  const state = folderState(folder), problem = state === 'new' ? badName(path.basename(folder)) : '';
  if (problem) throw new NotPossible(problem);
  if (state === 'none') throw new NotPossible(`Not a folder: ${isFolder(path.dirname(folder)) ? folder : path.dirname(folder)}`);
  if (state === 'used') return;
  try {
    if (state === 'new') fs.mkdirSync(folder);
  } catch (e) {
    throw new NotPossible(`The folder could not be made: ${(e as Error).message}`);
  }
  if (git) await new Promise<void>((done, fail) => execFile('git', ['init', '--quiet'], { cwd: folder, timeout: 20_000 }, (error, _, said) => (error ? fail(new NotPossible(`The folder is there now, but Git could not be set up in it: ${said.trim().split('\n')[0] || error.message}`)) : done())));
}
