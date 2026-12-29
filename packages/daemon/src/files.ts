// Files that the user gives to agents. An agent gets their paths, and images also as images. What a
// browser sends (it does not say where a file lies) is kept in a folder of this app, each file in a
// folder of its own whose name cannot be guessed. Nothing else is ever written or shown from here.
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { NotPossible, pictureSides, pictureType, withFiles, type GivenFile, type Picture, type PromptImage } from '@acc/core';
import { filesIn } from './git.ts';

const run = promisify(execFile);
const MB = 1024 * 1024;
/** `one`: a file. `all`: everything that is kept. */
export const limits = { one: 50 * MB, all: 2048 * MB, perPrompt: 20, atOnce: 20, shown: 20 * MB };
/** What a model takes of an image, in bytes and in pixels along its longer side. Larger ones are made smaller first. */
const forModels = { bytes: 3.5 * MB, side: 2000 };
/** A file that was never sent is removed after this long, and an upload that stopped halfway after an hour. */
const unsent = 7 * 24 * 3_600_000, halfway = 3_600_000;
const size = (bytes: number) => (bytes < MB ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${Math.round(bytes / MB)} MB`);

/** As a file in a folder of its own, and in a line of a prompt. Linux counts the length of a name in bytes, and takes 255. */
function cleanName(name: string): string {
  const plain = name.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/[/\\:]/g, '-').replace(/^[.\s]+/, '').trim() || 'File', ext = path.extname(plain).slice(0, 12);
  let short = '';
  for (const c of plain.slice(0, -ext.length || undefined)) if (short.length + c.length + ext.length <= 120 && Buffer.byteLength(short + c + ext) <= 240) short += c; else return short.trimEnd() + ext;
  return plain;
}
async function head(file: string): Promise<Buffer> {
  const f = await fs.open(file, 'r');
  try {
    const { buffer, bytesRead } = await f.read(Buffer.alloc(32), 0, 32, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await f.close();
  }
}
/** As an iPhone takes them. No model reads these. */
const isHeic = (b: Buffer) => b.toString('latin1', 4, 8) === 'ftyp' && /^(heic|heix|mif1|msf1|heim|heis|hevc)$/.test(b.toString('latin1', 8, 12));

interface Upload {
  file: string;
  size: number;
  at: number;
  touched: number;
}
export type Uploaded = { id: string; at: number } | { path: string; name: string; size: number; image: boolean };

export class Files {
  /** Where they are kept. */
  readonly folder: string;
  private open = new Map<string, Upload>();
  /** Bytes in the folder, once somebody has asked. */
  private used: Promise<number> | null = null;

  constructor(home: string) {
    this.folder = path.join(home, 'files');
  }

  /** Whether this app keeps it. Links are followed, so that none leads elsewhere. */
  private async mine(file: string): Promise<boolean> {
    const [real, folder] = await Promise.all([file, this.folder].map((f) => fs.realpath(f).catch(() => '')));
    return !!real && !!folder && real!.startsWith(`${folder}/`);
  }

  // --- from a browser ---------------------------------------------------

  /** One piece of a file. The first one names it and gets an id for the others. The last one gets the path. */
  async put(o: { id?: string; name?: string; size?: number; at: number; data: string }): Promise<Uploaded> {
    const now = Date.now(), piece = Buffer.from(o.data, 'base64');
    for (const [id, u] of this.open) if (now - u.touched > halfway) await this.drop(id);
    let id = o.id ?? '';
    if (!id) {
      const total = o.size;
      if (!Number.isInteger(total) || total! < 0 || o.at !== 0) throw new NotPossible('This is not the beginning of a file.');
      if (total! > limits.one) throw new NotPossible(`${cleanName(o.name ?? '')} has ${size(total!)}. A file can have ${size(limits.one)}. If it lies on this computer, give its path instead.`);
      if (this.open.size >= limits.atOnce) throw new NotPossible('Too many files at once. Wait until some of them are there.');
      if ((await this.kept()) + total! > limits.all) throw new NotPossible(`The files that were added take ${size(limits.all)}, and that is the limit. Delete what you no longer need in ${this.folder}`);
      id = randomBytes(12).toString('hex');
      const file = path.join(this.folder, id, cleanName(o.name ?? ''));
      this.open.set(id, { file, size: total!, at: 0, touched: now });
      await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
    }
    const u = this.open.get(id);
    if (!u || u.at !== o.at || u.at + piece.length > u.size) throw new NotPossible('The file did not arrive as a whole. Add it again.');
    u.at += piece.length;
    u.touched = now;
    await fs.appendFile(`${u.file}.part`, piece, { mode: 0o600 });
    if (u.at < u.size) {
      if (!piece.length) throw new NotPossible('The file did not arrive as a whole. Add it again.');
      return { id, at: u.at };
    }
    this.open.delete(id);
    await fs.rename(`${u.file}.part`, u.file);
    this.used = this.kept().then((n) => n + u.size);
    const start = await head(u.file);
    return { path: u.file, name: path.basename(u.file), size: u.size, image: !!pictureType(start) || isHeic(start) };
  }
  private async drop(id: string) {
    this.open.delete(id);
    await fs.rm(path.join(this.folder, id), { recursive: true, force: true });
  }
  /** Takes one back that was not sent. Everything else stays. */
  async remove(file: string) {
    const folder = path.dirname(file);
    if (path.dirname(folder) !== this.folder || !(await this.mine(file)) || (await this.wasSent(folder))) return;
    await fs.rm(folder, { recursive: true, force: true });
    this.used = null;
  }
  private kept(): Promise<number> {
    return (this.used ??= (async () => {
      const all = await fs.readdir(this.folder, { recursive: true, withFileTypes: true }).catch(() => []);
      return (await Promise.all(all.filter((f) => f.isFile()).map((f) => fs.stat(path.join(f.parentPath, f.name)).then((s) => s.size, () => 0)))).reduce((a, b) => a + b, 0);
    })());
  }

  // --- to an agent ------------------------------------------------------

  private sentMark = (folder: string) => path.join(folder, '.sent');
  private wasSent = (folder: string) => fs.access(this.sentMark(folder)).then(() => true, () => false);
  /** From now on it belongs to a conversation or to a card, so it is not removed by itself. */
  private async keep(file: string) {
    if (await this.mine(file)) await fs.writeFile(this.sentMark(path.dirname(file)), '').catch(() => {});
  }

  /** The files by their full paths. Refuses what is not there. `cwd`: where a relative one starts. */
  async check(all: string[], cwd: string): Promise<string[]> {
    const files = [...new Set(all.map((f) => path.resolve(cwd, f.replace(/^~(?=\/)/, os.homedir()))))];
    if (files.length > limits.perPrompt) throw new NotPossible(`These are ${files.length} files. A prompt can have ${limits.perPrompt}. Give the agent their folder instead.`);
    for (const f of files) {
      if (/[\r\n]/.test(f)) throw new NotPossible('A file has a line break in its name. Rename it first.');
      const s = await fs.stat(f).catch(() => null);
      if (!s) throw new NotPossible(`This file is not there: ${f}`);
      if (!s.isFile()) throw new NotPossible(`This is not a file: ${f}`);
      await this.keep(f);
    }
    return files;
  }
  /** What an agent gets: the prompt, which names the files, and the images among them. */
  async give(prompt: string, all: string[] | undefined, cwd: string): Promise<{ text: string; images: PromptImage[] }> {
    const given: GivenFile[] = [], images: PromptImage[] = [];
    for (const file of all?.length ? await this.check(all, cwd) : []) {
      const image = await this.forModel(file).catch(() => null);
      if (image) images.push(image);
      given.push({ path: file, ...(image ? { seen: true as const } : {}) });
    }
    return { text: withFiles(prompt, given), images };
  }
  /** The image itself, or a smaller copy that a model takes. Null if it is none or cannot be made into one. */
  private async forModel(file: string): Promise<PromptImage | null> {
    const start = await head(file), type = pictureType(start), heic = isHeic(start), { size: bytes } = await fs.stat(file);
    if (!type && !heic) return null;
    const asIs = type && bytes <= forModels.bytes ? { path: file, type } : null;
    // Linux has no program for it that is always there. The agent has the path, and its own tool makes a large one smaller.
    if (process.platform !== 'darwin') return asIs && Math.max(...(pictureSides(await fs.readFile(file)) ?? [0])) <= forModels.side ? asIs : null;
    const sides = asIs ? [...(await run('sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', file], { timeout: 15_000 }).catch(() => ({ stdout: '' }))).stdout.matchAll(/pixel(?:Width|Height): (\d+)/g)].map((m) => Number(m[1])) : [];
    if (asIs && Math.max(0, ...sides) <= forModels.side) return asIs;
    // A screenshot stays sharp as a PNG. If that is still too much, it becomes a JPEG.
    const folder = path.join(this.folder, randomBytes(12).toString('hex')), name = path.basename(file, path.extname(file));
    await fs.mkdir(folder, { recursive: true, mode: 0o700 });
    for (const [format, ext] of type === 'image/png' ? [['png', 'png'], ['jpeg', 'jpg']] as const : [['jpeg', 'jpg']] as const) {
      const copy = path.join(folder, `${name}.${ext}`);
      await run('sips', ['-s', 'format', format, ...(format === 'jpeg' ? ['-s', 'formatOptions', '85'] : []), '-Z', String(forModels.side), file, '--out', copy], { timeout: 30_000 });
      const made = pictureType(await head(copy));
      if (made && (await fs.stat(copy)).size <= forModels.bytes) {
        await this.keep(copy);
        this.used = null;
        return { path: copy, type: made };
      }
    }
    await fs.rm(folder, { recursive: true, force: true });
    return asIs;
  }

  /** To show one that was added but not sent yet. Only from the folder of this app. */
  async preview(file: string): Promise<Picture | null> {
    if (!(await this.mine(file)) || (await fs.stat(file)).size > limits.shown) return null;
    const data = await fs.readFile(file), type = pictureType(data);
    return type ? { type, data: data.toString('base64') } : null;
  }

  /** At the start: what was added and never sent goes after some days. `needed`: files on cards that have not started. */
  async tidy(needed: Iterable<string> = []) {
    const keep = new Set([...needed].map((f) => path.dirname(f)));
    for (const d of await fs.readdir(this.folder).catch(() => [])) {
      const folder = path.join(this.folder, d), s = await fs.stat(folder).catch(() => null);
      if (!/^[0-9a-f]{24}$/.test(d) || !s?.isDirectory() || keep.has(folder) || this.open.has(d)) continue;
      if (Date.now() - s.mtimeMs > unsent && !(await this.wasSent(folder))) await fs.rm(folder, { recursive: true, force: true });
    }
  }
}

/** Files and folders below this one that go with what was typed: a part of a path, or of a name. */
export async function suggest(cwd: string, typed: string, max = 30): Promise<string[]> {
  const inside = await filesIn(cwd) ?? await walk(cwd), words = typed.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const rank = (f: string) => { const low = f.toLowerCase(), name = low.slice(low.lastIndexOf('/') + 1); return !words.every((w) => low.includes(w)) ? -1 : words.length && name.startsWith(words[0]!) ? 0 : words.length && name.includes(words[0]!) ? 1 : 2; };
  return inside.map((f) => ({ f, r: rank(f) })).filter((x) => x.r >= 0).sort((a, b) => a.r - b.r || a.f.length - b.f.length || a.f.localeCompare(b.f)).slice(0, max).map((x) => x.f);
}
async function walk(cwd: string, max = 5000): Promise<string[]> {
  const out: string[] = [], next = [''];
  while (next.length && out.length < max) {
    const at = next.shift()!;
    for (const d of await fs.readdir(path.join(cwd, at), { withFileTypes: true }).catch(() => [])) {
      if (d.name.startsWith('.') || d.name === 'node_modules') continue;
      if (d.isDirectory()) next.push(path.join(at, d.name));
      else if (d.isFile()) out.push(path.join(at, d.name));
    }
  }
  return out;
}
