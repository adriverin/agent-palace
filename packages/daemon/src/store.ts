import fs from 'node:fs';
import path from 'node:path';
import { defaults, type Brief, type Settings } from './briefs.ts';
import type { TaskRef } from './kanvas.ts';
import type { Result } from './past.ts';
import type { Project } from './projects.ts';
import { DatabaseSync } from 'node:sqlite';
import { configFormat, type CampusConfig, type CampusRecord } from '@acc/campus/world';
import { fromFirstCampus } from './from-campus.ts';
import { newSession, type Answer, type InboxItem, type Session, type Usage } from '@acc/core';

// Metadata only. Conversations stay with the provider; what is kept of them is
// one line of recent activity and the last open question.
export const migrations = [
  `CREATE TABLE sessions (
     key TEXT PRIMARY KEY, adapter_id TEXT NOT NULL, native_id TEXT NOT NULL, origin TEXT NOT NULL,
     name TEXT NOT NULL, renamed INTEGER NOT NULL, project TEXT NOT NULL, cwd TEXT NOT NULL, branch TEXT NOT NULL,
     task TEXT NOT NULL, task_state TEXT NOT NULL, model TEXT NOT NULL, approvals TEXT NOT NULL,
     activity TEXT NOT NULL, last_turn TEXT NOT NULL, question TEXT NOT NULL,
     attached INTEGER NOT NULL, busy INTEGER NOT NULL, created_at INTEGER NOT NULL, last_event_at INTEGER NOT NULL
   ) STRICT;
   CREATE TABLE inbox_items (
     key TEXT PRIMARY KEY, session_key TEXT NOT NULL REFERENCES sessions(key) ON DELETE CASCADE, kind TEXT NOT NULL,
     title TEXT NOT NULL, detail TEXT NOT NULL, opened_at INTEGER NOT NULL, closed_at INTEGER, closed_reason TEXT
   ) STRICT;
   CREATE INDEX open_items ON inbox_items(session_key) WHERE closed_at IS NULL;
   CREATE TABLE decisions (
     id INTEGER PRIMARY KEY, at INTEGER NOT NULL, session_key TEXT NOT NULL, request_id TEXT NOT NULL,
     title TEXT NOT NULL, detail TEXT NOT NULL, answer TEXT NOT NULL
   ) STRICT;`,
  `CREATE TABLE layout (session_key TEXT PRIMARY KEY REFERENCES sessions(key) ON DELETE CASCADE, x REAL NOT NULL, y REAL NOT NULL) STRICT;
   CREATE TABLE links (
     from_key TEXT NOT NULL REFERENCES sessions(key) ON DELETE CASCADE, to_key TEXT NOT NULL REFERENCES sessions(key) ON DELETE CASCADE,
     kind TEXT NOT NULL, PRIMARY KEY (from_key, to_key)
   ) STRICT;`,
  // The Kanvas task a session works on (empty: none), and the one its own commands named last.
  `CREATE TABLE board_tasks (
     session_key TEXT PRIMARY KEY REFERENCES sessions(key) ON DELETE CASCADE,
     board TEXT NOT NULL, task_id TEXT NOT NULL, named TEXT NOT NULL
   ) STRICT;`,
  // Cards became larger, so everything on the canvas moves apart by as much.
  `ALTER TABLE sessions ADD COLUMN prompt TEXT NOT NULL DEFAULT '';
   ALTER TABLE sessions ADD COLUMN said TEXT NOT NULL DEFAULT '';
   ALTER TABLE sessions ADD COLUMN plan TEXT NOT NULL DEFAULT '[]';
   ALTER TABLE decisions ADD COLUMN decided_by TEXT NOT NULL DEFAULT '';
   CREATE TABLE orchestrators (session_key TEXT PRIMARY KEY REFERENCES sessions(key) ON DELETE CASCADE, directs TEXT NOT NULL, ticket TEXT NOT NULL) STRICT;
   CREATE TABLE briefs (subject TEXT PRIMARY KEY, body TEXT NOT NULL, made_at INTEGER NOT NULL, made_by TEXT NOT NULL) STRICT;
   CREATE TABLE settings (name TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
   UPDATE layout SET x = round(x * 304 / 272 / 16) * 16, y = round(y * 208 / 160 / 16) * 16;`,
  // The task of a session becomes the name of a task of its project, which several can share.
  // Until now Claude was started without a mode and asked about everything, which nobody had chosen.
  `CREATE TABLE tasks (project TEXT NOT NULL, name TEXT NOT NULL, created_at INTEGER NOT NULL, x REAL, y REAL, PRIMARY KEY (project, name)) STRICT;
   INSERT INTO tasks (project, name, created_at) SELECT project, task, min(created_at) FROM sessions WHERE task != '' AND key NOT IN (SELECT session_key FROM orchestrators) GROUP BY project, task;
   CREATE TABLE devices (id TEXT PRIMARY KEY, key TEXT NOT NULL, name TEXT NOT NULL, added_at INTEGER NOT NULL, seen_at INTEGER NOT NULL) STRICT;
   UPDATE sessions SET approvals = 'unknown' WHERE approvals = 'user' AND adapter_id LIKE 'claude%';`,
  // Agents can be planned, and a link can start one. Places and links therefore also belong to
  // things that are not sessions. Cards move apart, so that a line between two can be seen.
  `CREATE TABLE places (key TEXT PRIMARY KEY, x REAL NOT NULL, y REAL NOT NULL) STRICT;
   INSERT INTO places SELECT session_key, round(x * 336 / 304 / 16) * 16, y FROM layout;
   DROP TABLE layout;
   ALTER TABLE places RENAME TO layout;
   UPDATE tasks SET x = round(x * 336 / 304 / 16) * 16;
   CREATE TABLE lines (
     from_key TEXT NOT NULL, to_key TEXT NOT NULL, kind TEXT NOT NULL, since INTEGER NOT NULL DEFAULT 0, done_at INTEGER NOT NULL DEFAULT 0,
     prompt TEXT NOT NULL DEFAULT '', pass_on INTEGER NOT NULL DEFAULT 0, released INTEGER NOT NULL DEFAULT 0, note TEXT NOT NULL DEFAULT '', error TEXT NOT NULL DEFAULT '',
     PRIMARY KEY (from_key, to_key)
   ) STRICT;
   INSERT INTO lines (from_key, to_key, kind) SELECT from_key, to_key, kind FROM links;
   DROP TABLE links;
   ALTER TABLE lines RENAME TO links;
   CREATE TABLE planned (key TEXT PRIMARY KEY, body TEXT NOT NULL) STRICT;
   CREATE TABLE tickets (session_key TEXT PRIMARY KEY REFERENCES sessions(key) ON DELETE CASCADE, ticket TEXT NOT NULL) STRICT;
   ALTER TABLE sessions ADD COLUMN started_by TEXT NOT NULL DEFAULT '';`,
  // A task can say what it is about. Cards became higher, to hold two short sentences.
  `ALTER TABLE tasks ADD COLUMN about TEXT NOT NULL DEFAULT '';
   UPDATE layout SET y = round(y * 240 / 208 / 16) * 16;
   UPDATE tasks SET y = round(y * 240 / 208 / 16) * 16;`,
  // A conversation can go on with another agent. Its key stays, so the key no longer says who has it.
  `ALTER TABLE sessions ADD COLUMN earlier TEXT NOT NULL DEFAULT '[]';`,
  // A task may have work planned before any sessions exist.
  `ALTER TABLE tasks ADD COLUMN subtasks TEXT NOT NULL DEFAULT '[]';`,
  // Work gets short names, such as UTG-02: a prefix for each task, and a number for each agent.
  // The hub gives them to what is here already. Names that are just the start of a prompt, which
  // for planned agents counted as chosen, are marked, so that they can be replaced. An orchestrator can be there only to talk to.
  // Cards became wider and lower, so what is on the canvas moves with them.
  `ALTER TABLE tasks ADD COLUMN prefix TEXT NOT NULL DEFAULT '';
   ALTER TABLE sessions ADD COLUMN subtask TEXT NOT NULL DEFAULT '';
   ALTER TABLE sessions ADD COLUMN number INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE sessions ADD COLUMN stand_in INTEGER NOT NULL DEFAULT 0;
   UPDATE sessions SET stand_in = 1, renamed = 0 WHERE origin = 'app' AND name != '' AND ((renamed = 0 AND (length(name) >= 79 OR name LIKE '/%/%' OR substr(prompt, 1, length(name)) = name)) OR (length(name) = 80 AND substr(prompt, 1, 80) = name));
   ALTER TABLE orchestrators ADD COLUMN chat INTEGER NOT NULL DEFAULT 0;
   UPDATE layout SET x = round(x * 384 / 336 / 16) * 16, y = round(y * 192 / 240 / 16) * 16;
   UPDATE tasks SET x = round(x * 384 / 336 / 16) * 16, y = round(y * 192 / 240 / 16) * 16;`,
  // A project can be there before any agent is.
  `CREATE TABLE projects (name TEXT PRIMARY KEY, folder TEXT NOT NULL, created_at INTEGER NOT NULL) STRICT;`,
  // Not used. The database has it since 28 December 2026, and an app that did not know of it would refuse to open that.
  `ALTER TABLE sessions ADD COLUMN closed INTEGER NOT NULL DEFAULT 0;`,
  // The campus: which place each project, task and agent was given. One row, because it is read and written as
  // a whole, and says itself in which format it is. The records are what an imported snapshot says about an agent.
  // What somebody else wrote stays known as that: of an agent, the prompt from a campus file with which it began, and
  // of a task, whether its name and description are from one.
  `CREATE TABLE campus (id INTEGER PRIMARY KEY CHECK (id = 1), config TEXT NOT NULL) STRICT;
   CREATE TABLE campus_records (key TEXT PRIMARY KEY, body TEXT NOT NULL) STRICT;
   ALTER TABLE sessions ADD COLUMN imported TEXT NOT NULL DEFAULT '';
   ALTER TABLE tasks ADD COLUMN imported INTEGER NOT NULL DEFAULT 0;`,
  // Keep the first campus intact. Only the new row will be written from now on.
  `CREATE TABLE campus_v2 (id INTEGER PRIMARY KEY CHECK (id = 1), config TEXT NOT NULL) STRICT;`,
  // What was left of each plan when somebody last knew.
  `CREATE TABLE usage (adapter_id TEXT PRIMARY KEY, body TEXT NOT NULL) STRICT;`,
  // How much the agent of a conversation reasons, for a provider that forgets it.
  `ALTER TABLE sessions ADD COLUMN effort TEXT NOT NULL DEFAULT '';`,
];

/** An app from before one of these steps cannot open the database any more, so a copy is made first, which is named after it. */
const landmarks = ([['before-campus', 'CREATE TABLE campus '], ['before-campus-v2', 'CREATE TABLE campus_v2 '], ['before-usage-and-effort', 'ADD COLUMN effort ']] as const)
  .map(([name, sql]) => ({ name, step: migrations.findIndex((m) => m.includes(sql)) }));

/** What subtasks were until 28 December 2026: notes in a task that nothing could start. See from-subtasks.ts. */
export interface OldSubtask {
  project: string;
  task: string;
  key: string;
  number: number;
  title: string;
  about: string;
  state: 'todo' | 'doing' | 'review' | 'done';
  /** Keys of others in the same task. */
  deps: string[];
}

/** Something to get done in a project. Sessions belong to it by its name. */
export interface Task {
  project: string;
  name: string;
  /** What it is about, in the words of the user. Can be empty. */
  about: string;
  createdAt: number;
  /** What the codes of its work begin with. It stays when the task is renamed, because people have used it. */
  prefix: string;
  /** Where an empty task is on the canvas. */
  x?: number;
  y?: number;
  /** It came with a campus file, so somebody else wrote what it is about. Until the user does. */
  imported?: true;
}
/** A phone or another computer that may connect over the network. */
export interface Device {
  id: string;
  name: string;
  addedAt: number;
  seenAt: number;
}

/** Where the user put a card on the canvas. */
export interface Position {
  key: string;
  x: number;
  y: number;
}
/**
 * `copy`: the second session continues from a copy of the first. `lead`: the first one
 * is an orchestrator that directed the second. `link`: drawn by the user before links
 * did anything. `then`: when the first has finished, the second gets its prompt.
 */
export interface Link {
  /** A session, a planned agent or, for `then`, a whole task. */
  from: string;
  /** A session or a planned agent. */
  to: string;
  kind: 'copy' | 'link' | 'lead' | 'then';
  /** The rest is for `then`. What finished before this does not count. */
  since?: number;
  /** When it took effect. That happens once. */
  doneAt?: number;
  /** What an agent that runs already is told. A planned one has its own prompt. */
  prompt?: string;
  /** Tell it what the first one said last. */
  passOn?: boolean;
  /** The first agent itself gave the word, so a question in its last answer does not hold up the next. */
  released?: boolean;
  /** What the first agent wants the second one to know. */
  note?: string;
  /** Why it did not take effect, though it was time. */
  error?: string;
}

/** An agent that has not been started. There is no process and no conversation yet. */
/**
 * An agent that has not started: a card that waits with its prompt. This is what a subtask is. When it starts,
 * a session takes its place, with the same code, name, task and lines.
 */
export interface Planned {
  key: string;
  adapterId: string;
  cwd: string;
  project: string;
  task: string;
  /** As in a session. It keeps it when it starts. */
  number: number;
  name: string;
  /** The name is only how the prompt begins. */
  standIn?: boolean;
  prompt: string;
  /** Paths of files that go with it. */
  files?: string[];
  model: string;
  /** Missing or empty: the usual one. */
  effort?: string;
  approvals: 'native' | 'ask' | 'automatic';
  /** When those before it have finished: by itself, after the user agreed, or if the agent before it says so. */
  starts: 'itself' | 'ok' | 'agent';
  /** Tell it what those before it said last. */
  passOn: boolean;
  createdAt: number;
  /** The agent that wrote it. Empty for the user. */
  by: string;
  /**
   * It came with a campus from somewhere else, or an agent planned it that began as such a card. So only the user can
   * start it, with its prompt before them, also where an orchestrator could start others.
   */
  imported?: true | undefined;
  /**
   * `waiting`: for others. `ready`: for the user. `deciding`: the agent before it was
   * asked. `declined`: that one did not start it. `failed`: see `error`.
   */
  state: 'waiting' | 'ready' | 'deciding' | 'declined' | 'starting' | 'failed';
  error: string;
  /** For `deciding`: who was asked, and when. */
  asked?: { key: string; at: number };
}

const isBusy = (s: Session) => s.connection === 'live' && s.attached && (s.execution === 'working' || s.requests.length > 0);

function toRow(s: Session) {
  return {
    key: s.key, adapter_id: s.adapterId, native_id: s.nativeId, origin: s.origin, name: s.name, renamed: Number(s.renamed), stand_in: Number(s.standIn), project: s.project, cwd: s.cwd,
    branch: s.branch, task: s.task, number: s.number, task_state: s.taskState, model: s.model, effort: s.effort, approvals: s.approvals, activity: s.activity, prompt: s.prompt, said: s.said, plan: JSON.stringify(s.plan),
    last_turn: JSON.stringify(s.lastTurn), question: JSON.stringify(s.question), attached: Number(s.attached), busy: Number(isBusy(s)),
    created_at: s.createdAt, last_event_at: s.lastEventAt, started_by: s.startedBy, earlier: JSON.stringify(s.earlier),
  };
}

/** Nothing is known about the state of a session until an adapter reports it. */
function fromRow(r: any): Session {
  return {
    ...newSession(r.adapter_id, r.native_id, r.origin, r.created_at), key: r.key, earlier: JSON.parse(r.earlier),
    name: r.name, renamed: !!r.renamed, standIn: !!r.stand_in, project: r.project, cwd: r.cwd, branch: r.branch, task: r.task, number: r.number, taskState: r.task_state, model: r.model, effort: r.effort,
    approvals: r.approvals, activity: r.activity, prompt: r.prompt, said: r.said, plan: JSON.parse(r.plan), lastTurn: JSON.parse(r.last_turn), question: JSON.parse(r.question), since: r.last_event_at, lastEventAt: r.last_event_at, startedBy: r.started_by,
  };
}

export class Store {
  private db: DatabaseSync;
  private file: string;
  /** Last saved row per session, to skip writes that change nothing. */
  private saved = new Map<string, string>();

  constructor(file: string) {
    this.file = file;
    this.db = new DatabaseSync(file);
    try {
      if (file !== ':memory:') fs.chmodSync(file, 0o600);
      // What was written is there after a power cut, too. That takes about 4 ms each time, and there are a few a second at most.
      this.db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA fullfsync = ON; PRAGMA foreign_keys = ON;');
      const version = (this.db.prepare('PRAGMA user_version').get() as any).user_version as number;
      if (version > migrations.length) throw new Error(`${file} was written by a newer version of this app.`);
      // Before the first step, so that the copy is what the app before this one can open. A new database has nothing to keep.
      const next = landmarks.find((l) => version <= l.step);
      if (version > 0 && next) this.keepOld(next.name);
      for (let v = version; v < migrations.length; v++) this.db.exec(`BEGIN; ${migrations[v]} PRAGMA user_version = ${v + 1}; COMMIT;`);
    } catch (e) {
      this.db.close(); // which also takes back a step that was not finished
      throw e;
    }
  }
  private keepOld(name: string) {
    try {
      this.backUp(name);
    } catch (e) {
      throw new Error(`The app did not start, and your data was left as it is. It needs a new form, and the copy that is made first could not be written to ${path.join(path.dirname(this.file), 'backups')}: ${(e as Error).message}. Is the disk full, or is something in the way there?`);
    }
  }

  load() {
    const rows = this.db.prepare('SELECT * FROM sessions').all() as any[];
    const items = this.db.prepare('SELECT * FROM inbox_items WHERE closed_at IS NULL ORDER BY opened_at').all() as any[];
    return {
      sessions: rows.map(fromRow),
      /** Sessions that were being followed, and those that were mid-task. */
      attached: rows.filter((r) => r.attached).map((r) => r.key as string),
      busy: rows.filter((r) => r.busy).map((r) => r.key as string),
      /** By session: the prompt from a campus file with which it began. */
      imported: new Map(rows.filter((r) => r.imported).map((r) => [r.key as string, r.imported as string])),
      layout: this.db.prepare('SELECT * FROM layout').all().map((r: any): Position => ({ key: r.key, x: r.x, y: r.y })),
      links: this.db.prepare('SELECT * FROM links').all().map((r: any): Link => ({ from: r.from_key, to: r.to_key, kind: r.kind, ...(r.kind === 'then' ? { since: r.since, passOn: !!r.pass_on, ...(r.done_at ? { doneAt: r.done_at } : {}), ...(r.prompt ? { prompt: r.prompt } : {}), ...(r.released ? { released: true } : {}), ...(r.note ? { note: r.note } : {}), ...(r.error ? { error: r.error } : {}) } : {}) })),
      planned: this.db.prepare('SELECT * FROM planned').all().map((r: any): Planned => ({ number: 0, ...JSON.parse(r.body), key: r.key })),
      tickets: this.db.prepare('SELECT * FROM tickets').all().map((r: any) => ({ key: r.session_key as string, ticket: r.ticket as string })),
      boardTasks: this.db.prepare('SELECT * FROM board_tasks ORDER BY rowid').all().map((r: any) => ({ key: r.session_key as string, task: r.task_id ? { board: r.board, id: r.task_id } as TaskRef : null, named: r.named as string })),
      orchestrators: this.db.prepare('SELECT * FROM orchestrators').all().map((r: any) => ({ key: r.session_key as string, directs: r.directs as string, chat: !!r.chat, ticket: r.ticket as string })),
      briefs: this.db.prepare('SELECT * FROM briefs').all().map((r: any) => ({ subject: r.subject as string, brief: { body: JSON.parse(r.body), madeAt: r.made_at, by: r.made_by } as Brief })),
      tasks: this.db.prepare('SELECT * FROM tasks').all().map((r: any): Task => ({ project: r.project, name: r.name, about: r.about, prefix: r.prefix, createdAt: r.created_at, ...(r.x === null || r.y === null ? {} : { x: r.x, y: r.y }), ...(r.imported ? { imported: true as const } : {}) })),
      projects: this.db.prepare('SELECT * FROM projects ORDER BY created_at').all().map((r: any): Project => ({ name: r.name, folder: r.folder, createdAt: r.created_at })),
      devices: this.db.prepare('SELECT * FROM devices ORDER BY added_at').all().map((r: any): Device & { key: string } => ({ id: r.id, key: r.key, name: r.name, addedAt: r.added_at, seenAt: r.seen_at })),
      settings: { ...defaults, ...Object.fromEntries(this.db.prepare('SELECT * FROM settings').all().map((r: any) => [r.name, JSON.parse(r.value)])) } as Settings,
      usage: this.db.prepare('SELECT * FROM usage').all().map((r: any): [string, Usage] => [r.adapter_id, JSON.parse(r.body)]),
      /** By session: the question on its board that the user has seen and put away. */
      askedOnBoard: this.db.prepare("SELECT session_key, detail FROM inbox_items WHERE key LIKE '%#board' AND closed_reason IS 'dismissed'").all().map((r: any): [string, string] => [r.session_key, r.detail]),
      inbox: items.map((r): InboxItem => ({ key: r.key, sessionKey: r.session_key, kind: r.kind, title: r.title, detail: r.detail, openedAt: r.opened_at })),
    };
  }

  /** Subtasks from before they were agents, with the sessions and the planned agents that were on them. */
  oldSubtasks(): { subtasks: OldSubtask[]; on: Map<string, string> } {
    const all = this.db.prepare("SELECT project, name, subtasks FROM tasks WHERE subtasks != '[]' ORDER BY created_at").all() as any[];
    const on = this.db.prepare("SELECT key, subtask FROM sessions WHERE subtask != '' UNION ALL SELECT key, json_extract(body, '$.subtask') FROM planned WHERE json_extract(body, '$.subtask') != ''").all() as any[];
    return { subtasks: all.flatMap((t) => JSON.parse(t.subtasks).map((c: any): OldSubtask => ({ ...c, project: t.project, task: t.name }))), on: new Map(on.map((r) => [r.key, r.subtask])) };
  }
  dropOldSubtasks() {
    this.db.exec("UPDATE tasks SET subtasks = '[]'; UPDATE sessions SET subtask = ''; UPDATE planned SET body = json_remove(body, '$.subtask');");
  }
  /** Without touching whether it was being followed, which a session that was just read does not know. */
  renumber(key: string, number: number) {
    this.db.prepare('UPDATE sessions SET number = ? WHERE key = ?').run(number, key);
  }
  /** All that `f` writes is there afterwards, or nothing of it. */
  atOnce(f: () => void) {
    if (this.db.isTransaction) return f(); // part of a larger one
    this.db.exec('BEGIN');
    try {
      f();
      this.db.exec('COMMIT');
    } catch (e) {
      // With a full disk, for example, SQLite has done so itself already.
      if (this.db.isTransaction) this.db.exec('ROLLBACK');
      throw e;
    }
  }
  /** A folder for something that belongs to this database, if that is a file. */
  beside(name: string): string | null {
    return this.file === ':memory:' ? null : path.join(path.dirname(this.file), name);
  }
  /** A copy beside the database, as it is now. */
  backUp(name: string) {
    if (this.file === ':memory:') return;
    const folder = path.join(path.dirname(this.file), 'backups'), part = path.join(folder, `${name}.part`);
    fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
    // Under another name until it is whole: if the app is stopped meanwhile, half a copy must not pass for one. SQLite
    // fills an empty file, so nobody else can read it at any moment, and it takes along what is still in the WAL.
    fs.rmSync(part, { force: true });
    fs.writeFileSync(part, '', { mode: 0o600, flag: 'wx' });
    try {
      this.db.prepare('VACUUM INTO ?').run(part);
      const copy = fs.openSync(part, 'r+');
      fs.fsyncSync(copy); // SQLite leaves that to us
      fs.closeSync(copy);
      // One that is there is never replaced: whoever went back to it and upgrades again gets a second one. Only the very
      // same is not kept twice, or an upgrade that fails at each start would fill the disk.
      let to = path.join(folder, `${name}.db`);
      for (let n = 2; fs.existsSync(to); n++) {
        if (fs.readFileSync(to).equals(fs.readFileSync(part))) return;
        to = path.join(folder, `${name}-${n}.db`);
      }
      fs.renameSync(part, to);
    } finally {
      fs.rmSync(part, { force: true });
    }
  }

  saveSession(s: Session) {
    const row = toRow(s);
    const { last_event_at: _, ...matters } = row;
    const now = JSON.stringify(matters);
    if (this.saved.get(s.key) === now) return;
    const cols = Object.keys(row);
    this.db.prepare(`INSERT INTO sessions (${cols}) VALUES (${cols.map((c) => ':' + c)}) ON CONFLICT(key) DO UPDATE SET ${cols.map((c) => `${c} = excluded.${c}`)}`).run(row);
    this.saved.set(s.key, now);
  }
  /** The session is saved already. */
  setImported(key: string, prompt: string) {
    this.db.prepare('UPDATE sessions SET imported = ? WHERE key = ?').run(prompt, key);
  }
  openItem(i: InboxItem) {
    this.db.prepare(`INSERT INTO inbox_items VALUES (?, ?, ?, ?, ?, ?, NULL, NULL)
      ON CONFLICT(key) DO UPDATE SET title = excluded.title, detail = excluded.detail, opened_at = excluded.opened_at, closed_at = NULL, closed_reason = NULL`)
      .run(i.key, i.sessionKey, i.kind, i.title, i.detail, i.openedAt);
  }
  closeItem(key: string, reason: string) {
    this.db.prepare('UPDATE inbox_items SET closed_at = ?, closed_reason = ? WHERE key = ?').run(Date.now(), reason, key);
  }
  /** What the agents of a project, or of one task in it, came to, latest first: for each agent and day the last result. The day is that of this Mac. */
  results(project: string, limit: number, task?: string): Result[] {
    // Without numbers for the parameters: the first Node 24 cannot fill in one that stands twice. With max(), SQLite takes the other columns from the row that has the maximum.
    return this.db.prepare(`SELECT session_key, max(opened_at) AS at, kind, title, detail, count(*) AS turns FROM inbox_items
      WHERE kind IN ('finished', 'failed', 'question') AND session_key IN (SELECT key FROM sessions WHERE project = ? AND (? IS NULL OR task = ?)) AND session_key NOT IN (SELECT session_key FROM orchestrators)
      GROUP BY session_key, date(opened_at / 1000, 'unixepoch', 'localtime') ORDER BY at DESC LIMIT ?`).all(project, task ?? null, task ?? null, limit)
      .map((r: any): Result => ({ key: r.session_key, at: r.at, kind: r.kind, text: r.kind === 'question' ? r.title : r.detail || r.title, turns: r.turns }));
  }
  logDecision(sessionKey: string, requestId: string, title: string, detail: string, answer: Answer, by = '') {
    this.db.prepare('INSERT INTO decisions (at, session_key, request_id, title, detail, answer, decided_by) VALUES (?, ?, ?, ?, ?, ?, ?)').run(Date.now(), sessionKey, requestId, title, detail, JSON.stringify(answer), by);
  }
  decisions(limit = 50) {
    return this.db.prepare('SELECT * FROM decisions ORDER BY id DESC LIMIT ?').all(limit) as any[];
  }
  place(all: Position[]) {
    const save = this.db.prepare('INSERT INTO layout VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET x = excluded.x, y = excluded.y');
    this.atOnce(() => { for (const p of all) save.run(p.key, p.x, p.y); });
  }
  unplace(key: string) {
    this.db.prepare('DELETE FROM layout WHERE key = ?').run(key);
  }
  link(l: Link) {
    this.db.prepare('INSERT OR REPLACE INTO links (from_key, to_key, kind, since, done_at, prompt, pass_on, released, note, error) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(l.from, l.to, l.kind, l.since ?? 0, l.doneAt ?? 0, l.prompt ?? '', Number(l.passOn ?? false), Number(l.released ?? false), l.note ?? '', l.error ?? '');
  }
  unlink(from: string, to: string) {
    this.db.prepare('DELETE FROM links WHERE from_key = ? AND to_key = ?').run(from, to);
  }
  setBoardTask(key: string, t: TaskRef | null, named: string) {
    this.db.prepare('DELETE FROM board_tasks WHERE session_key = ?').run(key);
    if (t || named) this.db.prepare('INSERT INTO board_tasks VALUES (?, ?, ?, ?)').run(key, t?.board ?? '', t?.id ?? '', named);
  }
  setOrchestrator(key: string, directs: string, ticket: string, chat: boolean) {
    this.db.prepare('INSERT INTO orchestrators (session_key, directs, ticket, chat) VALUES (?, ?, ?, ?)').run(key, directs, ticket, Number(chat));
  }
  savePlanned({ key, ...body }: Planned) {
    this.db.prepare('INSERT INTO planned VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET body = excluded.body').run(key, JSON.stringify(body));
  }
  removePlanned(key: string) {
    this.db.prepare('DELETE FROM planned WHERE key = ?').run(key);
    this.unplace(key);
  }
  setTicket(key: string, ticket: string) {
    this.db.prepare('INSERT INTO tickets VALUES (?, ?) ON CONFLICT(session_key) DO UPDATE SET ticket = excluded.ticket').run(key, ticket);
  }
  saveTask(t: Task) {
    this.db.prepare('INSERT INTO tasks (project, name, about, prefix, created_at, x, y, imported) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(project, name) DO UPDATE SET about = excluded.about, prefix = excluded.prefix, x = excluded.x, y = excluded.y, imported = excluded.imported').run(t.project, t.name, t.about, t.prefix, t.createdAt, t.x ?? null, t.y ?? null, Number(t.imported ?? false));
  }
  removeTask(t: Task) {
    this.db.prepare('DELETE FROM tasks WHERE project = ? AND name = ?').run(t.project, t.name);
  }
  saveProject(p: Project) {
    this.db.prepare('INSERT INTO projects VALUES (?, ?, ?) ON CONFLICT(name) DO UPDATE SET folder = excluded.folder').run(p.name, p.folder, p.createdAt);
  }
  removeProject(name: string) {
    this.db.prepare('DELETE FROM projects WHERE name = ?').run(name);
  }
  saveDevice(d: Device & { key: string }) {
    this.db.prepare('INSERT INTO devices VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name, seen_at = excluded.seen_at').run(d.id, d.key, d.name, d.addedAt, d.seenAt);
  }
  removeDevice(id: string) {
    this.db.prepare('DELETE FROM devices WHERE id = ?').run(id);
  }
  campus(): CampusConfig | null {
    const row = this.db.prepare('SELECT config FROM campus_v2').get();
    try {
      if (row) {
        const c = JSON.parse(String(row.config));
        return c?.format === configFormat && [c.towns, c.buildings, c.desks].every(Array.isArray) ? c : null;
      }
      const old = this.db.prepare('SELECT config FROM campus').get();
      if (!old) return null;
      const converted = fromFirstCampus(JSON.parse(String(old.config)));
      if (converted) this.saveCampus(converted);
      return converted;
    } catch {
      // Bad data in the optional view cannot prevent the dashboard from opening.
      return null;
    }
  }
  saveCampus(c: CampusConfig) {
    this.db.prepare('INSERT INTO campus_v2 VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET config = excluded.config').run(JSON.stringify(c));
  }
  record(key: string): CampusRecord | null {
    const row = this.db.prepare('SELECT body FROM campus_records WHERE key = ?').get(key) as { body: string } | undefined;
    return row ? JSON.parse(row.body) : null;
  }
  saveRecord(key: string, r: CampusRecord) {
    this.db.prepare('INSERT OR REPLACE INTO campus_records VALUES (?, ?)').run(key, JSON.stringify(r));
  }
  /** The planned agent has started, and is a session now. */
  moveRecord(from: string, to: string) {
    this.db.prepare('UPDATE OR REPLACE campus_records SET key = ? WHERE key = ?').run(to, from);
  }
  dropRecord(key: string) {
    this.db.prepare('DELETE FROM campus_records WHERE key = ?').run(key);
  }
  saveUsage(adapterId: string, u: Usage) {
    this.db.prepare('INSERT INTO usage VALUES (?, ?) ON CONFLICT(adapter_id) DO UPDATE SET body = excluded.body').run(adapterId, JSON.stringify(u));
  }
  dropBrief(subject: string) {
    this.db.prepare('DELETE FROM briefs WHERE subject = ?').run(subject);
  }
  setBrief(subject: string, b: Brief) {
    this.db.prepare('INSERT INTO briefs VALUES (?, ?, ?, ?) ON CONFLICT(subject) DO UPDATE SET body = excluded.body, made_at = excluded.made_at, made_by = excluded.made_by').run(subject, JSON.stringify(b.body), b.madeAt, b.by);
  }
  saveSettings(s: Settings) {
    for (const [name, value] of Object.entries(s)) this.db.prepare('INSERT INTO settings VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value').run(name, JSON.stringify(value));
  }
  forget(key: string) {
    this.db.prepare('DELETE FROM briefs WHERE subject = ?').run(key);
    this.db.prepare('DELETE FROM sessions WHERE key = ?').run(key);
    this.db.prepare('DELETE FROM links WHERE from_key = ? OR to_key = ?').run(key, key);
    this.unplace(key);
    this.saved.delete(key);
  }
  close() {
    this.db.close();
  }
}
