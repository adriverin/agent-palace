// Reads Kanvas task boards (https://github.com/XMihura/Kanvas). Never writes
// to one: agents change it through its own command, people in its own page.
import fs from 'node:fs';
import path from 'node:path';

export interface BoardTask {
  id: string;
  title: string;
  /** As Kanvas shows it: a task in `todo` that waits for another one is `blocked`. */
  state: string;
  deps: string[];
  /** What its agent asked the user, until someone answers on the board. */
  question?: string;
}
export interface Board {
  path: string;
  title: string;
  /** Its page, while Kanvas is running. */
  url: string | null;
  tasks: BoardTask[];
}
export interface TaskDetail {
  text: string;
  notes: { by: string; at: string; text: string }[];
}
export interface TaskRef {
  board: string;
  id: string;
}

const fileName = 'kanvas.json', maxSize = 32 * 1024 * 1024;
const isFile = (f: string) => fs.statSync(f, { throwIfNoEntry: false })?.isFile() ?? false;

/** The main checkout, if `dir` is the top of a linked Git worktree. */
function mainCheckout(dir: string): string | null {
  try {
    const [, gitDir] = /^gitdir: (.+)$/m.exec(fs.readFileSync(path.join(dir, '.git'), 'utf8')) ?? [];
    const [, main] = /^(.+)\/\.git\/worktrees\/[^/]+\/?$/.exec(gitDir ? path.resolve(dir, gitDir) : '') ?? [];
    return main ?? null;
  } catch {
    return null; // an ordinary folder or checkout
  }
}

/**
 * The board of a folder: the nearest one above it, as in Kanvas. A worktree
 * without its own uses the main checkout's, because boards are often not versioned.
 */
export function findBoard(cwd: string): string | null {
  for (let dir = path.resolve(cwd); ; dir = path.dirname(dir)) {
    for (const d of [dir, mainCheckout(dir)]) if (d && isFile(path.join(d, fileName))) return path.join(d, fileName);
    if (dir === path.dirname(dir)) return null;
  }
}

const list = (v: unknown): any[] => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []);
const text = (v: unknown) => (typeof v === 'string' ? v : '');

function read(file: string): any {
  if (fs.statSync(file).size > maxSize) throw new Error('The board is too large.');
  const board = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  if (!board || typeof board !== 'object') throw new Error('Not a Kanvas board.');
  return board;
}

/** The rules for `blocked` and for open questions follow Kanvas 0.5. */
export function parseBoard(file: string, json: any): Omit<Board, 'url'> {
  const all = list(json.tasks).filter((t) => typeof t.id === 'string');
  const state = new Map(all.map((t) => [t.id.toUpperCase(), text(t.state) || 'todo']));
  const tasks = all.map((t): BoardTask => {
    const deps = (Array.isArray(t.deps) ? t.deps : []).map(String), own = state.get(t.id.toUpperCase())!;
    const last = list(t.notes).at(-1);
    const asked = own === 'doing' && last && last.by !== 'human' && text(last.text).startsWith('Question:') ? last.text.slice(9).trim() : '';
    return { id: t.id, title: text(t.title), state: own === 'todo' && deps.some((d: string) => state.get(d.toUpperCase()) !== 'done') ? 'blocked' : own, deps, ...(asked ? { question: asked } : {}) };
  });
  return { path: file, title: text(json.title) || path.basename(path.dirname(file)), tasks };
}

export function readTask({ board, id }: TaskRef): TaskDetail {
  const t = list(read(board).tasks).find((x) => x.id === id);
  if (!t) throw new Error(`${id} is no longer on the board.`);
  return { text: text(t.desc), notes: list(t.notes).map((n) => ({ by: text(n.by), at: text(n.at), text: text(n.text) })) };
}

/** Splits shell text into its simple commands, each a list of words without quotes. */
function commands(shell: string): string[][] {
  // What goes to a command as input is not a command.
  const plain = shell.replace(/<<-?\s*(['"]?)(\w+)\1([^\n]*)\n[\s\S]*?\n[ \t]*\2(?=\s|$)/g, '$3');
  const out: string[][] = [[]];
  for (const [word] of plain.matchAll(/[\n;|&()]+|(?:\\[\s\S]|'[^']*'|"(?:[^"\\]|\\[\s\S])*"|[^\s;|&()'"\\])+/g)) {
    if (/^[\n;|&()]/.test(word)) out.push([]);
    else out.at(-1)!.push(word.replace(/\\\n/g, '').replace(/'([^']*)'|"((?:[^"\\]|\\[\s\S])*)"|\\([\s\S])/g, (_, a, b, c) => a ?? b ?? c));
  }
  return out.filter((c) => c.length);
}

const kanvas = /(^|[\/\s])kanvas(\.py)?$/;

/** The tasks that a shell command works on through Kanvas, and where. Looking at a task does not count. */
export function boardCommands(shell: string): { verb: string; id: string; cd: string; board?: string }[] {
  if (!/kanvas/i.test(shell)) return [];
  const found: ReturnType<typeof boardCommands> = [], names = new Set<string>();
  let cd = '.';
  for (const words of commands(shell)) {
    for (const w of words) {
      const [, name, value] = /^(\w+)=([\s\S]*)$/.exec(w) ?? [];
      if (name && kanvas.test(value!)) names.add(name);
    }
    if (words[0] === 'cd' && words[1]) cd = path.resolve('/', words[1]) === words[1] ? words[1] : path.join(cd, words[1]);
    let i = words.findIndex((w) => kanvas.test(w) && !w.includes('=')) ;
    if (i < 0) i = words.findIndex((w) => names.has(/^\$\{?(\w+)\}?$/.exec(w)?.[1] ?? ''));
    if (i < 0) continue;
    let board: string | undefined;
    for (i++; words[i]?.startsWith('-'); i++) {
      const [, flag, value] = /^(-b|--board|--as)(?:=([\s\S]*))?$/.exec(words[i]!) ?? [];
      const given = flag ? (value ?? words[++i]) : undefined;
      if (flag && flag !== '--as' && given) board = given;
    }
    const verb = words[i] ?? '', id = words.slice(i + 1).find((w) => /^[A-Za-z][A-Za-z0-9]*-\d+$/.test(w));
    if (id && /^(start|finish|pause|ask|note|attach)$/.test(verb)) found.push({ verb, id: id.toUpperCase(), cd, ...(board ? { board } : {}) });
  }
  return found;
}

/** The task a session works on after running these commands. Starting or ending one says more than a note. */
export function taskAfter(current: TaskRef | null, shell: string, cwd: string): TaskRef | null {
  for (const c of boardCommands(shell)) {
    if (current && (c.verb === 'note' || c.verb === 'attach')) continue;
    const from = path.resolve(cwd, c.cd), board = c.board ? path.resolve(from, c.board) : findBoard(from) ?? findBoard(cwd);
    if (board) current = { board, id: c.id };
  }
  return current;
}

/** Kanvas's default address. It shows all its boards there. */
const address = () => process.env.ACC_KANVAS ?? 'http://127.0.0.1:8765';

async function openBoards(): Promise<Map<string, string>> {
  const at = address();
  try {
    const r = await fetch(`${at}/api/boards`, { signal: AbortSignal.timeout(1000), redirect: 'error' });
    const { boards } = (await r.json()) as { boards: { name: string; path?: string }[] };
    return new Map(boards.flatMap((b) => (b.path ? [[b.path, `${at}/${encodeURIComponent(b.name)}/`] as const] : [])));
  } catch {
    return new Map(); // Kanvas is not running
  }
}

/** Keeps the boards in use up to date. */
export class Boards {
  private known = new Map<string, { board: Board; stamp: string }>();
  private urls = new Map<string, string>();
  private asked = 0;
  private timer: NodeJS.Timeout;
  private changed: (b: Board) => void;

  constructor(changed: (b: Board) => void, everyMs = 2000) {
    this.changed = changed;
    this.timer = setInterval(() => void this.refresh(), everyMs);
    this.timer.unref();
  }
  stop() {
    clearInterval(this.timer);
  }
  /** Reads it now, and keeps watching it from here on. */
  get(file: string): Board | null {
    this.update(file);
    return this.known.get(file)?.board ?? null;
  }
  all(): Board[] {
    return [...this.known.values()].map((k) => k.board);
  }
  async refresh() {
    if (this.known.size && Date.now() - this.asked > 15_000) {
      this.asked = Date.now();
      this.urls = await openBoards();
    }
    for (const file of this.known.keys()) if (this.update(file)) this.changed(this.known.get(file)!.board);
  }
  private update(file: string): boolean {
    const old = this.known.get(file), url = this.urls.get(file) ?? null;
    try {
      // Kanvas replaces the whole file, so a new version always has a new number.
      const { ino, mtimeMs, size } = fs.statSync(file), stamp = `${ino} ${mtimeMs} ${size}`;
      if (old?.stamp === stamp && old.board.url === url) return false;
      this.known.set(file, { stamp, board: { ...(old?.stamp === stamp ? old.board : parseBoard(file, read(file))), url } });
      return true;
    } catch {
      return false; // moved, or not readable: keep what we last knew
    }
  }
}
