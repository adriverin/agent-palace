// The files with instructions that agents read: those in the folder of a project, and the user's own for each account.
// Only these can be read and written here. A page names one by its place in the list and never by a path.
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { NotPossible, type ProviderAdapter } from '@acc/core';

export const guideNames = ['CLAUDE.md', 'CLAUDE.local.md', 'AGENTS.md'];
const largest = 1024 * 1024;

export interface GuideFile {
  id: string;
  name: string;
  path: string;
  /** For the agents of the project, or for all of this account. */
  of: 'project' | 'own';
  /** Where it lies, if the path is only a link. */
  target?: string;
  exists: boolean;
  text: string;
  /** Changes with every change of the file. Empty as long as there is none. */
  version: string;
  /** By adapter: whether its agents read it, and what to know about that. */
  readers: { id: string; read: boolean; note?: string }[];
  /** What a new one begins with. */
  begin?: string;
  /** Why it cannot be changed here. */
  locked?: string;
}
/** Somebody else was faster. Nothing has been written. */
export class Changed extends Error {
  readonly code = 'changed';
}

type State = Pick<GuideFile, 'exists' | 'text' | 'version' | 'target' | 'locked'> & { /** Lines end as on Windows. */ crlf?: boolean };
const versionOf = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const only = `Only files called ${guideNames.slice(0, -1).join(', ')} or ${guideNames.at(-1)} are changed from here.`;

async function look(file: string): Promise<State> {
  const none = { exists: false, text: '', version: '' }, link = (await fs.lstat(file).catch(() => null))?.isSymbolicLink(), real = await fs.realpath(file).catch(() => null);
  if (!real) return link ? { ...none, target: await fs.readlink(file), locked: 'It is a link to a file that is not there.' } : none;
  const target = link ? { target: real } : {}, s = await fs.stat(real);
  if (!s.isFile()) return { ...none, ...target, exists: true, locked: 'It is not a file.' };
  if (s.size > largest) return { ...none, ...target, exists: true, locked: 'It has more than 1 MB, which is too much for this field.' };
  const bytes = await fs.readFile(real);
  try {
    // Its first character can be a mark that says how it is written. It stays.
    const raw = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes), ends = raw.split('\n').length - 1, crlf = ends > 0 && raw.split('\r\n').length - 1 > ends / 2;
    // What it says is nobody's business here.
    if (link && !guideNames.includes(path.basename(real))) return { ...none, ...target, exists: true, locked: `It is a link to a file with another name. ${only}` };
    return { exists: true, text: raw.replaceAll('\r\n', '\n'), version: versionOf(bytes), ...target, crlf };
  } catch {
    return { ...none, ...target, exists: true, locked: 'It is not written as UTF-8, so it cannot be shown.' };
  }
}

/** In one step, so that no agent ever reads half of it. A link stays a link: only what it leads to is written. */
async function write(file: string, text: string, was: string) {
  const { crlf, version } = await look(file), now = 'It was changed elsewhere in the meantime. Nothing has been overwritten.', bytes = Buffer.from(crlf ? text.replaceAll('\n', '\r\n') : text);
  if (version !== was) throw new Changed(now);
  if (bytes.length > largest) throw new NotPossible('It would have more than 1 MB.');
  const real = was ? await fs.realpath(file) : file, part = `${real}.${randomUUID().slice(0, 8)}.part`, mode = was ? (await fs.stat(real)).mode & 0o777 : 0o644;
  try {
    await fs.writeFile(part, bytes, { mode, flag: 'wx' });
    await fs.chmod(part, mode);
    // Fails if there is one by now.
    if (!was) return await fs.link(part, real).catch((e) => { throw e.code === 'EEXIST' ? new Changed(now) : e; });
    if ((await look(file)).version !== was) throw new Changed(now);
    await fs.rename(part, real);
  } finally {
    await fs.rm(part, { force: true });
  }
}

export interface GuideList {
  /** The folder of the project. Empty if none is known, or for no project. */
  folder: string;
  files: GuideFile[];
}
export class Guidance {
  private adapters: () => ProviderAdapter[];
  /** One after the other, or two pages could both find that nothing has changed. */
  private last: Promise<unknown> = Promise.resolve();
  /** `adapters`: those that are there. */
  constructor(adapters: () => ProviderAdapter[]) {
    this.adapters = adapters;
  }

  async list(folder = ''): Promise<GuideList> {
    const files = new Map<string, GuideFile>();
    for (const a of this.adapters()) {
      const all = await a.guides?.(folder || undefined);
      if (!all) continue;
      for (const [of, id, g] of [...all.here.map((g) => ['project', `project:${path.basename(g.path)}`, g] as const), ['own', `own:${a.id}`, all.own] as const]) {
        const name = path.basename(g.path);
        if (!guideNames.includes(name)) continue;
        const { crlf: _, ...state } = await look(g.path), f = files.get(id) ?? { id, name, path: g.path, of, ...state, readers: [] };
        files.set(id, { ...f, ...(g.begin ? { begin: g.begin } : {}), readers: [...f.readers, { id: a.id, read: g.read, ...(g.note ? { note: g.note } : {}) }] });
      }
    }
    const rank = (f: GuideFile) => (f.of === 'project' ? guideNames.indexOf(f.name) : guideNames.length);
    return { folder, files: [...files.values()].sort((a, b) => rank(a) - rank(b)) };
  }

  /** `was`: the version that the text was made from. Empty for a new file. */
  save(folder: string, id: string, text: string, was: string): Promise<GuideList> {
    const next = this.last.catch(() => {}).then(async () => {
      const f = (await this.list(folder)).files.find((x) => x.id === id);
      if (!f) throw new NotPossible('There is no such file with instructions.');
      if (f.locked) throw new NotPossible(f.locked);
      await write(f.path, text, was);
      return this.list(folder);
    });
    this.last = next;
    return next;
  }
}
