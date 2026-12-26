import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  addEvent, applyEvent, excerpt, fillGaps, inboxChanges, newSession, NotPossible, sessionKey, survivesRestart, withTold,
  type AdapterHealth, type AgentEvent, type Answer, type Capabilities, type Command, type Extras, type HistoryItem, type InboxItem, type LaunchOptions, type ProviderAdapter, type Session, type TaskState, type Usage,
} from '@acc/core';
import { projectSubject, question, readAnswer, schemaFor, type AgentBrief, type Brief, type Material, type ProjectBrief, type Settings } from './briefs.ts';
import { Cards, of, rhythm, type Rhythm } from './cards.ts';
import { Control, instructions } from './control.ts';
import { changes, fileDiff, type ChangedFile, type Changes, type FileDiff, type Scope } from './git.ts';
import { Boards, findBoard, readTask, taskAfter, type Board, type BoardTask, type TaskDetail, type TaskRef } from './kanvas.ts';
import { atWork, Chain, taskKey, type Plan } from './chain.ts';
import { Helper } from './helper.ts';
import { Limits, type Ages } from './limits.ts';
import { retell } from './retell.ts';
import type { Device, Link, Planned, Position, Store, Subtask, Task } from './store.ts';

export type { AgentBrief, Board, BoardTask, Brief, ProjectBrief, Settings };
export type { ChangedFile, Changes, Device, FileDiff, Link, Plan, Planned, Position, Scope, Subtask, Task, TaskDetail, TaskRef };
/** `byAgent`: this agent edited the file with its own tools. Other changes may come from a command it ran, another agent or the user. */
export type ReviewFile = ChangedFile & { byAgent: boolean };

/** `startNext`: it has the tools to start the agent that comes after it. */
export type Abilities = Capabilities & { startNext: boolean };

export type Change =
  | { type: 'session'; session: Session; can: Abilities }
  | { type: 'forgotten'; key: string }
  | { type: 'inbox_opened'; item: InboxItem }
  | { type: 'inbox_closed'; key: string; reason: string }
  | { type: 'health'; adapterId: string; health: AdapterHealth }
  | { type: 'usage'; adapterId: string; usage: Usage }
  | { type: 'placed'; positions: Position[] }
  | { type: 'unplaced'; key: string }
  | { type: 'linked'; link: Link }
  | { type: 'unlinked'; from: string; to: string }
  | { type: 'planned'; planned: Planned }
  | { type: 'unplanned'; key: string }
  /** A planned agent has started. The session takes its place, and `links` are all of its lines. */
  | { type: 'became'; from: string; to: string; links: Link[]; at?: Position }
  | { type: 'board'; board: Board }
  | { type: 'board_task'; key: string; task: TaskRef | null }
  | { type: 'brief'; subject: string; brief: Brief | null }
  | { type: 'settings'; settings: Settings }
  /** Why summaries for the cards cannot be written at the moment, or empty. */
  | { type: 'card_problem'; problem: string }
  | { type: 'tasks'; tasks: Task[] }
  | { type: 'devices'; devices: Device[] }
  | { type: 'event'; key: string; event: AgentEvent };

export interface Edit {
  name?: string;
  project?: string;
  /** The name of a task of its project. It is made if there is none. Empty for none. */
  task?: string;
  taskState?: TaskState;
  /** Where its card goes when it moves to another task. */
  at?: { x: number; y: number };
  /** Id of a task on the Kanvas board of the session's folder. Empty for none. */
  boardTask?: string;
}

/** The folder that holds all of these, if it is a real workplace and not the whole home folder. */
function commonFolder(folders: string[]): string | null {
  const [first, ...rest] = folders.map((f) => f.split(path.sep));
  if (!first) return null;
  const shared = first.filter((_, i) => rest.every((r) => first.slice(0, i + 1).every((x, n) => x === r[n]))).join(path.sep);
  return shared.split(path.sep).length > 2 && !os.homedir().startsWith(shared) ? shared : null;
}

/** Between two summaries of a project that nobody asked for. */
const pause = 3 * 60_000;
const taskId = (project: string, name: string) => `${project}\n${name}`;
const untilde = (p: string) => p.replace(/^~(?=\/|$)/, os.homedir());

/** Joins the adapters, the store and the clients. Knows no provider. */
const ownSettings = 'This agent decides by its own settings when to ask. Change them there.';

export class Hub {
  readonly sessions = new Map<string, Session>();
  readonly inbox = new Map<string, InboxItem>();
  readonly health = new Map<string, AdapterHealth>();
  readonly layout = new Map<string, Position>();
  readonly links = new Map<string, Link>();
  /** The Kanvas task of each session. The one that took a task last comes last. */
  readonly boardTasks = new Map<string, TaskRef>();
  /** The task that each session's own commands named last. The user may have corrected it since. */
  private named = new Map<string, string>();
  private boards: Boards;
  /** The board question last shown for a session, so that dismissing it is final. */
  private asked = new Map<string, string>();
  /** Summaries, by the key of a session or `project:` and its name. */
  readonly briefs = new Map<string, Brief>();
  settings!: Settings;
  /** By project and name. */
  readonly tasks = new Map<string, Task>();
  readonly devices = new Map<string, Device & { key: string }>();
  /** By the key that the tools of an agent use. The session is known once it has started. */
  private tickets = new Map<string, { directs: string | null; key: Promise<string> }>();
  /** The other way round, for agents whose tools have called. */
  private equipped = new Map<string, string>();
  private controls = new Map<string, Promise<Control | Helper>>();
  readonly chain: Chain;
  private cards: Cards;
  private summarising = new Map<string, Promise<void>>();
  private due = new Map<string, NodeJS.Timeout>();
  /** Sessions whose conversation is being read for what they are about. */
  private reading = Promise.resolve();
  /** Where the tools of agents find this app. Without it, there can be none. */
  private info: string | undefined;
  readonly listeners = new Set<(c: Change) => void>();
  /** Open pages, here and on other devices. */
  readonly clients = new Set<object>();
  readonly limits: Limits;
  private adapters: Map<string, ProviderAdapter>;
  private store: Store;
  private stopped = false;
  /** By what a provider calls a session, the card that has it or had it. Only for cards that changed their agent, because their key says who had it first. */
  private cardOf = new Map<string, string>();
  /** What cards have left behind when they changed their agent. Its provider may go on to report it, which is no news about the card. */
  private left = new Set<string>();
  /** Cards that change their agent just now. */
  private changing = new Set<string>();
  /** While a card waits for the session of its new agent, by adapter: what was reported about sessions that nobody knows yet. */
  private arriving = new Map<string, { cards: number; events: AgentEvent[] }>();
  /** The latest messages of running sessions. In memory only. */
  private recent = new Map<string, HistoryItem[]>();

  constructor(store: Store, adapters: ProviderAdapter[], o: { info?: string; /** How long an agent has to rest before the next one starts. */ settle?: number; /** How often cards are summarised. */ cards?: Rhythm; /** How often plans are looked at. */ limits?: Partial<Ages> } = {}) {
    this.store = store;
    this.chain = new Chain(this, store, o.settle ?? 1500);
    this.cards = new Cards(this, o.cards ?? rhythm);
    this.info = o.info;
    this.limits = new Limits(adapters, { tell: (adapterId, usage) => this.tell({ type: 'usage', adapterId, usage }), watched: () => this.clients.size > 0, ...(o.limits ? { ages: o.limits } : {}) });
    this.adapters = new Map(adapters.map((a) => [a.id, a]));
    this.boards = new Boards((b) => this.boardChanged(b));
  }

  async start() {
    const { sessions, attached, busy, inbox, layout, links, boardTasks, orchestrators, briefs, settings, tasks, devices, planned, tickets } = this.store.load();
    this.settings = settings;
    for (const t of tasks) this.tasks.set(taskId(t.project, t.name), t);
    for (const d of devices) this.devices.set(d.id, d);
    for (const { subject, brief } of briefs) this.briefs.set(subject, brief);
    const leads = new Map(orchestrators.map((o) => [o.key, o.directs]));
    for (const { key, directs, ticket } of [...orchestrators, ...tickets.map((t) => ({ ...t, directs: null }))]) {
      this.tickets.set(ticket, { directs, key: Promise.resolve(key) });
      this.equipped.set(key, ticket);
    }
    this.chain.load(planned);
    for (const { key, task, named } of boardTasks) {
      this.named.set(key, named);
      if (!task) continue;
      this.boardTasks.set(key, task);
      this.boards.get(task.board);
    }
    for (const p of layout) this.layout.set(p.key, p);
    for (const l of links) this.links.set(`${l.from} ${l.to}`, l);
    for (const s of sessions) this.sessions.set(s.key, { ...s, directs: leads.get(s.key) ?? null });
    this.sortOut();
    for (const i of inbox) {
      // A request from before is not answerable any more. If it still stands, the adapter reports it again.
      if (survivesRestart(i.kind)) this.inbox.set(i.key, i);
      else this.store.closeItem(i.key, 'restart');
    }
    await Promise.all([...this.adapters.values()].map(async (a) => {
      const follow = sessions.filter((s) => s.adapterId === a.id && attached.includes(s.key)).map((s) => s.nativeId);
      try {
        await a.start({ event: (e) => this.receive(a, e), health: (h) => this.setHealth(a.id, h), usage: (u) => this.limits.heard(a.id, u) }, follow);
      } catch (e) {
        this.setHealth(a.id, { ok: false, note: (e as Error).message });
      }
    }));
    for (const key of attached) {
      const s = this.sessions.get(key);
      if (!s || s.connection === 'live') continue;
      if (busy.includes(key)) this.open({ key: `${key}#stopped@${Date.now()}`, sessionKey: key, kind: 'attention', title: 'Was working when the app closed', detail: 'Send a prompt to continue.', openedAt: Date.now() });
      this.store.saveSession(s);
    }
    this.chain.begin();
    this.limits.start();
    this.cards.lookAtAll();
    // From before these were kept.
    for (const s of this.sessions.values()) if (!s.prompt && s.cwd && s.connection !== 'live' && s.origin === 'app') this.readLater(s.key);
  }

  async stop() {
    this.stopped = true;
    this.chain.stop();
    this.limits.stop();
    this.cards.stop();
    for (const t of this.due.values()) clearTimeout(t);
    for (const c of this.controls.values()) void c.then((x) => x.close());
    this.boards.stop();
    await Promise.allSettled([...this.adapters.values()].map((a) => a.stop()));
  }

  // --- incoming ---------------------------------------------------------

  /** For the parts of this app. Clients cannot reach it. */
  tell(c: Change) {
    for (const l of this.listeners) l(c);
  }
  private setHealth(adapterId: string, h: AdapterHealth) {
    if (JSON.stringify(this.health.get(adapterId)) === JSON.stringify(h)) return;
    this.health.set(adapterId, h);
    this.tell({ type: 'health', adapterId, health: h });
    // What can be done with a session depends on the adapter being reachable.
    for (const s of this.sessions.values()) if (s.adapterId === adapterId) this.publish(s);
  }
  private publish(s: Session) {
    this.tell({ type: 'session', session: s, can: this.can(s) });
  }
  can(s: Session): Abilities {
    const a = this.adapters.get(s.adapterId), startNext = this.canStart(s.key);
    if (a) return { ...a.capabilities(s.nativeId), startNext };
    const no = { ok: false, why: `${s.adapterId} is not set up.` } as const;
    return { send: no, steer: no, respond: no, interrupt: no, attach: no, startNext };
  }
  /** Whether an agent has the tools to start others, and may use them. */
  canStart(key: string): boolean {
    return this.equipped.has(key) && (this.settings.handOver || this.sessions.get(key)?.directs !== null);
  }
  canAsk(adapterId: string): boolean {
    return this.adapter(adapterId).canAsk ?? true;
  }
  /** Why a prompt cannot reach it from here, if so. */
  refusal(s: Session): string {
    const { send, attach } = this.can(s);
    if (send.ok || (attach.ok && !attach.confirm)) return '';
    return attach.ok ? `Only the user can do this, because it needs a decision: ${attach.confirm}` : attach.why === 'Already attached.' ? send.why : attach.why;
  }

  /** Who has which conversation, after an agent was changed. */
  private sortOut() {
    this.cardOf.clear();
    this.left.clear();
    for (const s of this.sessions.values()) {
      const now = sessionKey(s.adapterId, s.nativeId);
      for (const b of s.earlier) {
        const then = sessionKey(b.adapterId, b.nativeId);
        this.cardOf.set(then, s.key);
        if (then !== now) this.left.add(then);
      }
      if (now !== s.key) this.cardOf.set(now, s.key);
    }
  }
  /** The key of the card for a session, also if the card had another agent at first. */
  private keyOf(adapterId: string, nativeId: string): string {
    const own = sessionKey(adapterId, nativeId);
    return this.cardOf.get(own) ?? own;
  }
  /** Passes on what was held back, about this session or, once no card waits any more, about all. */
  private letIn(a: ProviderAdapter, nativeId?: string) {
    const held = this.arriving.get(a.id);
    if (!held) return;
    const now = held.events.filter((e) => nativeId === undefined || e.nativeId === nativeId);
    held.events = held.events.filter((e) => !now.includes(e));
    for (const e of now) this.receive(a, e, true);
  }

  private receive(a: ProviderAdapter, e: AgentEvent, sure = false) {
    if (this.stopped) return; // our own shutdown is not news about the sessions
    if (this.left.has(sessionKey(a.id, e.nativeId))) return;
    const key = this.keyOf(a.id, e.nativeId);
    const known = this.sessions.get(key), held = this.arriving.get(a.id);
    if (!known && held && !sure) return void held.events.push(e);
    if (!known && e.kind === 'connection' && e.connection === 'stored') return;
    const prev = known ?? newSession(a.id, e.nativeId, 'external', e.at);
    const next = applyEvent(prev, e);
    this.keep(next);
    const changes = inboxChanges(prev, next, e.at);
    for (const c of changes.close) {
      for (const i of [...this.inbox.values()]) if (i.sessionKey === key && (i.key === c.key || c.kinds?.includes(i.kind))) this.close(i.key, c.reason);
    }
    if (!(e.kind === 'turn_ended' && e.old)) for (const i of changes.open) this.open(i);
    if (e.kind === 'message' || e.kind === 'tool') this.recent.set(key, addEvent(this.recent.get(key) ?? [], e).slice(-50));
    // Nothing more will come, and the provider has written down what there was.
    if (e.kind === 'connection' && e.connection !== 'live') this.recent.delete(key);
    this.tell({ type: 'event', key, event: e });
    if ((!prev.cwd && next.cwd) || e.kind === 'turn_ended') void this.readBranch(key);
    if (e.kind === 'tool' && e.status === 'completed') this.ranTool(key, e.toolId);
    if (next.cwd && next.connection === 'live') {
      const isNew = !prev.cwd || prev.connection !== 'live' || (next.attached && !prev.attached);
      // Not every tool of a session in a terminal is reported, but all are in its conversation.
      const paused = !next.attached && next.execution !== prev.execution && next.execution !== 'working';
      if (paused || (isNew && (!next.prompt || findBoard(next.cwd)))) this.readLater(key);
    }
    if (e.kind === 'turn_ended' && !e.old) {
      this.summariseSoon(next);
      this.limits.turnEnded(a.id, e.outcome === 'failed');
    }
    this.checkQuestion(key);
  }

  private keep(s: Session) {
    if (s.directs === null) this.needTask(s.project, s.task);
    this.sessions.set(s.key, s);
    this.store.saveSession(s);
    this.publish(s);
    this.chain.look();
    this.cards.look(s);
  }
  open(i: InboxItem) {
    this.inbox.set(i.key, i);
    this.store.openItem(i);
    this.tell({ type: 'inbox_opened', item: i });
  }
  close(key: string, reason: string) {
    if (!this.inbox.delete(key)) return;
    this.store.closeItem(key, reason);
    this.tell({ type: 'inbox_closed', key, reason });
  }

  private readBranch(key: string) {
    const cwd = this.sessions.get(key)!.cwd;
    return new Promise<void>((done) => {
      execFile('git', ['-C', cwd, 'branch', '--show-current'], { timeout: 5000 }, (error, out) => {
        const s = this.sessions.get(key);
        const branch = error ? '' : out.trim();
        if (!this.stopped && s && s.branch !== branch) this.keep({ ...s, branch });
        done();
      });
    });
  }

  // --- Kanvas -----------------------------------------------------------

  private ranTool(key: string, toolId: string) {
    const tool = this.recent.get(key)?.find((i) => i.id === toolId);
    if (!tool) return;
    const current = this.boardTasks.get(key) ?? null, task = taskAfter(current, tool.text, this.sessions.get(key)!.cwd);
    if (task && task !== current) this.sessionNamed(key, task);
  }
  /** One at a time: each may start a process, and there can be many sessions. */
  private readLater(key: string) {
    this.reading = this.reading.then(() => (this.stopped || !this.sessions.has(key) ? undefined : this.readBack(key))).catch(() => {});
  }
  /** Finds what a session is about, and its Kanvas task, in its conversation so far. */
  private async readBack(key: string) {
    const { s: { nativeId, cwd }, a } = this.get(key);
    const all = await a.history(nativeId, { limit: 1000, cwd }).catch(() => []);
    const s = this.sessions.get(key);
    if (!s || this.stopped) return;
    const last = (role: HistoryItem['role']) => excerpt(all.findLast((i) => i.role === role)?.text ?? '');
    // Events tell of an attached session as it happens, and are newer than what was read.
    const old = { prompt: last('user'), said: last('agent'), plan: all.findLast((i) => i.plan)?.plan ?? [] };
    const found = s.attached ? { prompt: s.prompt || old.prompt, said: s.said || old.said, plan: s.plan.length ? s.plan : old.plan } : { prompt: old.prompt || s.prompt, said: old.said || s.said, plan: old.plan.length ? old.plan : s.plan };
    if (JSON.stringify(found) !== JSON.stringify({ prompt: s.prompt, said: s.said, plan: s.plan })) this.keep({ ...s, ...found });
    if (!findBoard(s.cwd) && !this.boardTasks.has(key)) return;
    let task: TaskRef | null = null;
    for (const i of all) if (i.role === 'tool' && i.status === 'completed') task = taskAfter(task, i.text, s.cwd);
    // The same as last time is no news, and must not undo a correction.
    if (task && this.named.get(key) !== `${task.board} ${task.id}`) this.sessionNamed(key, task);
  }
  private sessionNamed(key: string, t: TaskRef) {
    // A command can name a task that is not there, or a board that is gone.
    if (this.stopped || !this.sessions.has(key) || !this.boards.get(t.board)?.tasks.some((x) => x.id === t.id)) return;
    this.named.set(key, `${t.board} ${t.id}`);
    this.setBoardTask(key, t);
  }
  private setBoardTask(key: string, t: TaskRef | null) {
    const board = t && this.boards.get(t.board);
    this.boardTasks.delete(key);
    if (t) this.boardTasks.set(key, t);
    this.store.setBoardTask(key, t, this.named.get(key) ?? '');
    if (!t) this.close(`${key}#board`, 'unlinked');
    if (board) this.tell({ type: 'board', board });
    this.tell({ type: 'board_task', key, task: t });
    this.checkQuestion(key);
  }
  private boardChanged(board: Board) {
    this.tell({ type: 'board', board });
    for (const [key, t] of this.boardTasks) if (t.board === board.path) this.checkQuestion(key);
  }
  /** An agent can ask on the board and then stop without a question in its last message. */
  private checkQuestion(key: string) {
    const ref = this.boardTasks.get(key), s = this.sessions.get(key), item = `${key}#board`;
    if (!ref || !s) return;
    const question = this.boards.all().find((b) => b.path === ref.board)?.tasks.find((t) => t.id === ref.id)?.question;
    if (!question) {
      this.asked.delete(key);
      return this.close(item, 'answered');
    }
    const last = [...this.boardTasks].findLast(([, t]) => t.board === ref.board && t.id === ref.id)![0] === key;
    if (!last || s.connection !== 'live' || s.execution === 'working' || s.execution.startsWith('waiting_') || this.asked.get(key) === question) return;
    this.asked.set(key, question);
    this.open({ key: item, sessionKey: key, kind: 'attention', title: `Asks about ${ref.id} on the Kanvas board`, detail: question, openedAt: Date.now() });
  }
  private findTask(cwd: string, id: string): TaskRef {
    const board = this.board(cwd), found = board?.tasks.find((t) => t.id.toUpperCase() === id.trim().toUpperCase());
    if (!found) throw new NotPossible(board ? `There is no task ${id} on this board.` : 'This folder has no Kanvas board.');
    return { board: board!.path, id: found.id };
  }
  /** The board for a folder, to choose a task from. */
  board(cwd: string): Board | null {
    const folder = untilde(cwd), file = path.isAbsolute(folder) ? findBoard(folder) : null;
    return file ? this.boards.get(file) : null;
  }
  /** The text and notes of a session's task. */
  taskDetail(key: string): TaskDetail {
    const t = this.boardTasks.get(key);
    if (!t) throw new NotPossible('This session has no Kanvas task.');
    return readTask(t);
  }

  // --- summaries --------------------------------------------------------

  setBrief(subject: string, brief: Brief) {
    this.briefs.set(subject, brief);
    this.store.setBrief(subject, brief);
    this.tell({ type: 'brief', subject, brief });
  }
  private writer(all: Session[]): ProviderAdapter {
    const able = [...this.adapters.values()].filter((a) => a.oneOff), chosen = able.find((a) => a.id === this.settings.summariesBy), well = able.filter((x) => this.health.get(x.id)?.ok);
    // If it can be done by the provider that has seen it all already, no other one gets to see it.
    const a = chosen ?? well.find((x) => all.every((s) => s.adapterId === x.id)) ?? well[0];
    if (!a) throw new NotPossible('No agent that can write summaries is available. Claude and Codex can.');
    return a;
  }
  /** Who writes the text on its card without being asked: its own provider, or the one that the user chose. */
  cardWriter(s: Session): ProviderAdapter | null {
    const a = this.adapters.get(this.settings.summariesBy || s.adapterId);
    return a?.oneOff && this.health.get(a.id)?.ok ? a : null;
  }
  /** The agents of a project that are not done, latest first. More than a dozen would not fit one summary. */
  private inProject(project: string): Session[] {
    return [...this.sessions.values()].filter((s) => s.project === project && s.directs === null && s.cwd && s.taskState !== 'done' && (s.connection !== 'stored' || s.origin === 'app')).sort((a, b) => b.lastEventAt - a.lastEventAt).slice(0, 12);
  }

  /** Writes the summary of one agent, or of all agents of a project and the project itself. */
  summarise(what: { key: string } | { project: string }): Promise<void> {
    const subject = 'key' in what ? what.key : projectSubject(what.project);
    let running = this.summarising.get(subject);
    if (!running) {
      running = this.write(what).finally(() => this.summarising.delete(subject));
      this.summarising.set(subject, running);
    }
    return running;
  }
  private async write(what: { key: string } | { project: string }) {
    const all = 'key' in what ? [this.get(what.key).s] : this.inProject(what.project);
    if (!all.length) throw new NotPossible('There is no open agent in this project.');
    const project = 'key' in what ? all[0]!.project : what.project, whole = !('key' in what) && all.length > 1, a = this.writer(all), started = Date.now();
    const material = await Promise.all(all.map(async (session): Promise<Material> => {
      const before = this.briefs.get(session.key) as Brief<AgentBrief> | undefined, task = this.boardTasks.get(session.key);
      // What has not changed needs no second reading.
      const known = whole && before && before.madeAt > session.lastEventAt;
      const items = known ? [] : await this.latest(session, before?.body);
      const about = this.tasks.get(taskId(session.project, session.task))?.about;
      return { session, items, ...(known || (before && items.length) ? { before: before!.body } : {}), ...(about ? { task: about } : {}), ...(task ? { kanvas: `${task.id} ${this.boards.get(task.board)?.tasks.find((t) => t.id === task.id)?.title ?? ''}` } : {}) };
    }));
    if (material.every((m) => !m.items.length && !m.before)) throw new NotPossible('There is no conversation to summarise yet.');
    const answer = await a.oneOff!(question(project, material, whole), schemaFor(whole));
    if (this.stopped) return;
    const { project: overall, agents } = readAnswer(answer, all.length), by = a.oneOffModel ?? a.id;
    for (const [n, body] of agents) if (this.sessions.has(all[n]!.key) && material[n]!.items.length) this.setBrief(all[n]!.key, { body: { ...body, of: of(all[n]!) }, madeAt: started, by });
    if (overall) this.setBrief(projectSubject(project), { body: overall, madeAt: started, by });
  }
  /** What was said last. To read all of a long conversation takes a while, so it comes from memory if that has enough. */
  private async latest(s: Session, before: AgentBrief | undefined): Promise<HistoryItem[]> {
    const held = s.attached ? this.recent.get(s.key) ?? [] : [];
    return held.some((i) => i.role === 'user') || (held.length > 0 && before?.of?.prompt === s.prompt) ? [...held] : this.history(s.key, 300).catch(() => []);
  }
  private summariseSoon({ project, directs }: Session) {
    if (!this.settings.autoSummaries || directs !== null) return;
    clearTimeout(this.due.get(project));
    const last = this.briefs.get(projectSubject(project))?.madeAt ?? 0;
    // Agents often finish together, and one summary covers them all.
    this.due.set(project, setTimeout(() => {
      this.due.delete(project);
      if (this.settings.autoSummaries) void this.summarise({ project }).catch(() => {}); // the old one stays, marked as old
    }, Math.max(15_000, last + pause - Date.now())));
  }
  set(change: Partial<Settings>) {
    if (change.summariesBy && !this.adapter(change.summariesBy).oneOff) throw new NotPossible(`${change.summariesBy} cannot write summaries.`);
    this.settings = { ...this.settings, ...change };
    this.store.saveSettings(this.settings);
    this.tell({ type: 'settings', settings: this.settings });
    if (change.cardSummaries !== undefined || change.summariesBy !== undefined) this.cards.lookAtAll();
    if (change.handOver !== undefined) for (const s of this.sessions.values()) this.publish(s);
  }

  // --- the tools of agents ----------------------------------------------

  /** A ticket identifies who is calling. Each tool checks its own scope and settings. */
  control(ticket: string): Promise<Control | Helper> | null {
    const t = this.tickets.get(ticket);
    if (!t) return null;
    let c = this.controls.get(ticket);
    if (!c) this.controls.set(ticket, (c = t.key.then((key) => {
      this.equip(key, ticket);
      return t.directs === null ? new Helper(this, key) : new Control(this, key, t.directs);
    })));
    return c;
  }
  /** Its tools have called, so it has them. */
  private equip(key: string, ticket: string) {
    const s = this.sessions.get(key), before = this.equipped.get(key);
    if (!s || before === ticket) return;
    if (before) this.tickets.delete(before);
    this.equipped.set(key, ticket);
    if (s.directs === null) this.store.setTicket(key, ticket);
    this.publish(s);
  }
  private extras(ticket: string, directs: string | null): Extras {
    const args = [path.join(import.meta.dirname, 'mcp.ts'), ...(directs === null ? ['next'] : [])];
    return { ...(directs === null ? {} : { instructions: instructions(directs) }), tools: { name: 'control_centre', command: process.execPath, args, env: { ACC_INFO: this.info!, ACC_TICKET: ticket } } };
  }
  /** A folder that has nothing to do with one project more than with another. */
  private folderFor(directs: string): string {
    const all = [...this.sessions.values()].filter((s) => s.cwd && s.directs === null && (s.connection !== 'stored' || s.origin === 'app')).sort((a, b) => b.lastEventAt - a.lastEventAt);
    const found = directs ? all.find((s) => s.project === directs)?.cwd : commonFolder(all.map((s) => s.cwd));
    if (found) return found;
    const own = path.join(path.dirname(this.info!), 'orchestrator');
    fs.mkdirSync(own, { recursive: true, mode: 0o700 });
    return own;
  }

  // --- commands ---------------------------------------------------------

  snapshot() {
    return {
      adapters: [...this.adapters.values()].map((a) => ({ id: a.id, provider: a.provider, canAsk: a.canAsk ?? true, canAutomatic: !!a.setApprovals, adopts: !!a.adopt, ...(a.oneOff ? { summaries: a.oneOffModel ?? a.id } : {}), ...(this.limits.usage.has(a.id) ? { usage: this.limits.usage.get(a.id)! } : {}), health: this.health.get(a.id) ?? { ok: false, note: 'Starting.' } })),
      sessions: [...this.sessions.values()].map((session) => ({ session, can: this.can(session) })),
      inbox: [...this.inbox.values()],
      layout: [...this.layout.values()],
      links: [...this.links.values()],
      planned: [...this.chain.planned.values()],
      boards: this.boards.all(),
      boardTasks: Object.fromEntries(this.boardTasks),
      briefs: Object.fromEntries(this.briefs),
      settings: this.settings,
      cardProblem: this.cards.problem,
      supportsSubtasks: true,
      tasks: [...this.tasks.values()],
      devices: this.deviceList(),
    };
  }

  private adapter(id: string): ProviderAdapter {
    const a = this.adapters.get(id);
    if (!a) throw new NotPossible(`There is no agent provider called "${id}".`);
    return a;
  }
  private get(key: string): { s: Session; a: ProviderAdapter } {
    const s = this.sessions.get(key);
    if (!s) throw new NotPossible(`Unknown session: ${key}`);
    return { s, a: this.adapter(s.adapterId) };
  }

  /** The folder, if it is one. */
  folder(typed: string): string {
    const cwd = untilde(typed.trim());
    if (!path.isAbsolute(cwd) || !fs.statSync(cwd, { throwIfNoEntry: false })?.isDirectory()) throw new NotPossible(`Not a folder: ${typed}`);
    return cwd;
  }
  /** Refuses what this provider cannot do. */
  allowed(adapterId: string, approvals?: LaunchOptions['approvals']) {
    if (approvals === 'automatic' && !this.adapter(adapterId).setApprovals) throw new NotPossible(ownSettings);
    this.adapter(adapterId);
  }

  /** `directs` makes it an orchestrator, for one project or, if empty, for all. It can do without a folder. `startedBy`: the agent that wanted it, if it was not the user. */
  async launch(adapterId: string, o: LaunchOptions & { task?: string; project?: string; boardTask?: string; directs?: string; startedBy?: string }): Promise<string> {
    if (o.directs !== undefined && !this.info) throw new NotPossible('Orchestrators are not available here.');
    const { task, directs = null, project = directs === '' ? 'Orchestrator' : directs ?? undefined, name = directs === null ? undefined : 'Orchestrator', boardTask, startedBy, ...options } = { ...o, cwd: this.folder(o.cwd || (o.directs === undefined ? '' : this.folderFor(o.directs))) };
    if (boardTask) this.findTask(options.cwd, boardTask); // before anything starts
    this.allowed(adapterId, options.approvals);
    const a = this.adapter(adapterId), helps = !!this.info && (directs !== null || this.settings.handOver || this.settings.planTasks);
    // Its tools can call before the launch is over.
    const ticket = randomBytes(24).toString('base64url'), known = Promise.withResolvers<string>();
    if (helps) this.tickets.set(ticket, { directs, key: known.promise });
    let key: string;
    try {
      const nativeId = await a.launch({ ...options, ...(helps ? this.extras(ticket, directs) : {}) });
      this.letIn(a, nativeId);
      key = sessionKey(adapterId, nativeId);
    } catch (e) {
      this.tickets.delete(ticket);
      this.controls.delete(ticket);
      throw e;
    }
    if (directs !== null || startedBy) this.keep({ ...this.sessions.get(key)!, directs, startedBy: startedBy ?? '' });
    if (directs !== null) {
      this.store.setOrchestrator(key, directs, ticket);
      this.equipped.set(key, ticket);
    }
    known.resolve(key);
    const edit = { ...(name ? { name } : {}), ...(task ? { task } : {}), ...(project ? { project } : {}), ...(boardTask ? { boardTask } : {}) };
    if (Object.keys(edit).length) this.edit(key, edit);
    const original = o.forkOf && this.keyOf(adapterId, o.forkOf);
    if (original && this.sessions.has(original)) this.link(original, key, 'copy');
    const s = this.sessions.get(key)!;
    if (!s.name && o.prompt) this.keep({ ...s, name: o.prompt.trim().split('\n')[0]!.slice(0, 80) });
    return key;
  }

  /** Adds a past conversation to the workspace, without starting anything. */
  async track(key: string) {
    if (this.sessions.get(this.cardOf.get(key) ?? key)?.cwd) return;
    const [adapterId = '', ...rest] = key.split('/');
    const a = this.adapter(adapterId), nativeId = rest.join('/');
    const found = (await a.listStored({ limit: 500 })).find((s) => s.nativeId === nativeId);
    if (!found) throw new NotPossible(`Unknown session: ${key}`);
    this.receive(a, { kind: 'info', info: found, nativeId, at: found.updatedAt ?? Date.now() });
    this.keep({ ...this.sessions.get(key)!, origin: 'app' });
  }

  /** Follows a session, or resumes a stored one, known here or not. */
  async attach(key: string, confirmed = false) {
    await this.track(key);
    const { s, a } = this.get(key);
    this.settled(key);
    await a.attach(s.nativeId, { confirmed, ...this.resuming(s, a) });
  }
  /** What a process is given that goes on with a conversation. */
  private resuming(s: Session, a: ProviderAdapter) {
    return { ...(s.cwd ? { cwd: s.cwd } : {}), ...(a.setApprovals && s.approvals !== 'unknown' ? { approvals: s.approvals === 'user' ? 'ask' as const : 'automatic' as const } : {}), ...this.toolsOf(s) };
  }
  private toolsOf(s: Session): Extras {
    if (!this.info || (s.directs === null && !this.settings.handOver && !this.settings.planTasks)) return {};
    let ticket = this.equipped.get(s.key);
    // It counts as its tools once they have called: a session that runs already does not get them.
    if (!ticket && s.directs === null) this.tickets.set((ticket = randomBytes(24).toString('base64url')), { directs: null, key: Promise.resolve(s.key) });
    return ticket ? this.extras(ticket, s.directs) : {};
  }
  private settled(key: string) {
    if (this.changing.has(key)) throw new NotPossible('Its agent is being changed. Try again in a moment.');
  }
  async release(key: string) {
    const { s, a } = this.get(key);
    await a.release(s.nativeId);
  }

  /** Sends a prompt, resuming the session first if needed. */
  async send(key: string, text: string, confirmed = false) {
    const { s, a } = this.get(key);
    if (!text.trim()) throw new NotPossible('The prompt is empty.');
    this.settled(key);
    if (!a.capabilities(s.nativeId).send.ok) await this.attach(key, confirmed);
    // An orchestrator that waits for others should hear the user first.
    const ticket = s.directs === null ? undefined : this.equipped.get(key);
    if (ticket) void this.controls.get(ticket)?.then((c) => c instanceof Control && c.nudge());
    await a.send(s.nativeId, text);
  }

  // --- another agent for the same conversation ----------------------------

  /**
   * Another agent goes on with this conversation: another account of the same provider, which
   * gets all of it, or one of another kind, which is told what was said. The card stays what it
   * was, with its name, task, place and lines. If it does not work out, everything is as before.
   */
  async continueWith(key: string, adapterId: string, text: string) {
    const { s, a: from } = this.get(key), to = this.adapter(adapterId), prompt = text.trim(), health = this.health.get(to.id);
    if (!prompt) throw new NotPossible('The prompt is empty.');
    if (to === from) throw new NotPossible('This agent has the conversation already.');
    if (!health?.ok) throw new NotPossible(`This agent is not available${health?.note ? `: ${health.note}` : '.'}`);
    if (!s.cwd) throw new NotPossible('The folder of this conversation is not known.');
    this.folder(s.cwd);
    if (!s.attached && atWork(s)) throw new NotPossible('It is at work in another program. Stop it there first, or wait until it has finished.');
    this.settled(key);
    this.changing.add(key);
    try {
      if (atWork(s)) await this.halt(s, from);
      if (to.adopt && to.provider === from.provider) await this.moveTo(key, from, to, prompt);
      else await this.tellTo(key, from, to, prompt);
    } finally {
      this.changing.delete(key);
    }
  }
  /** Only closing it would not do: a Codex thread works on when nobody follows it. */
  private async halt(s: Session, a: ProviderAdapter) {
    await a.interrupt(s.nativeId);
    for (let i = 0; i < 100; i++) {
      if (!atWork(this.sessions.get(s.key)!)) return;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new NotPossible('It did not stop within ten seconds. Close it under the folder details, then try again.');
  }
  /** Puts a session of another agent behind the card. Returns how to undo it. */
  private swap(key: string, to: ProviderAdapter, nativeId: string, whole: boolean): () => void {
    const before = this.sessions.get(key)!, at = Date.now(), { adapterId, nativeId: old } = before;
    const next = applyEvent(before, { kind: 'connection', connection: 'stored', nativeId: old, at });
    const show = (s: Session) => {
      this.sessions.set(key, s);
      this.sortOut();
      this.recent.delete(key);
      this.keep(s);
    };
    // The new one would name it after its first prompt, which is not what the conversation is about.
    show({ ...next, adapterId: to.id, nativeId, model: '', earlier: [...before.earlier, { adapterId, nativeId: old, until: at, whole }], ...(whole || !before.name ? {} : { renamed: true }) });
    return () => show(before);
  }
  private async moveTo(key: string, from: ProviderAdapter, to: ProviderAdapter, prompt: string) {
    const { nativeId, attached } = this.sessions.get(key)!, other = this.keyOf(to.id, nativeId);
    if (other !== key && this.sessions.has(other)) throw new NotPossible('This account has a card of its own for this conversation. Go on there, or remove that one from the list first.');
    if (attached) await from.release(nativeId);
    await to.adopt!(nativeId, from);
    const undo = this.swap(key, to, nativeId, true);
    try {
      await to.attach(nativeId, this.resuming(this.sessions.get(key)!, to));
      await to.send(nativeId, prompt);
    } catch (e) {
      await to.release(nativeId).catch(() => {});
      undo();
      throw e;
    }
  }
  private async tellTo(key: string, from: ProviderAdapter, to: ProviderAdapter, prompt: string) {
    const items = await this.history(key, 1000), s = this.sessions.get(key)!, was = [...new Set([...s.earlier.map((b) => b.adapterId), s.adapterId])].join(', ');
    const held = this.arriving.get(to.id) ?? { cards: 0, events: [] };
    this.arriving.set(to.id, held);
    held.cards++;
    let nativeId = '', undo = () => {};
    try {
      // Where the user decided about every step, they still do.
      nativeId = await to.launch({ cwd: s.cwd, approvals: s.approvals === 'user' && (to.canAsk ?? true) ? 'ask' : 'native', ...this.toolsOf(s) });
      if (s.attached) await from.release(s.nativeId);
      undo = this.swap(key, to, nativeId, false);
      this.letIn(to, nativeId);
      await to.send(nativeId, withTold(prompt, was, retell(items, s.plan)));
    } catch (e) {
      if (nativeId) await to.release(nativeId).catch(() => {});
      undo();
      throw e;
    } finally {
      if (!--held.cards) {
        this.letIn(to);
        this.arriving.delete(to.id);
      }
    }
  }

  /** `by`: the orchestrator that answered, if it was not the user. */
  async respond(key: string, requestId: string, answer: Answer, by = '') {
    const { s, a } = this.get(key);
    const r = s.requests.find((x) => x.id === requestId);
    if (!r) throw new NotPossible('This request is no longer open.');
    if (answer.type === 'decision' && answer.decision !== 'deny' && !r.choices.includes(answer.decision)) throw new NotPossible(`"${answer.decision}" is not offered for this request.`);
    await a.respond(s.nativeId, requestId, answer);
    this.store.logDecision(key, requestId, r.title, r.command ?? r.files?.join(', ') ?? '', answer, by);
  }

  /** Whether the user decides about each step, or the agent itself about routine ones. Never for an orchestrator to call. */
  async setApprovals(key: string, to: 'ask' | 'automatic') {
    const { s, a } = this.get(key);
    if (!a.setApprovals) throw new NotPossible(ownSettings);
    if (s.connection === 'live') return a.setApprovals(s.nativeId, to);
    this.keep({ ...s, approvals: to === 'ask' ? 'user' : 'automatic' }); // for when it is resumed
  }
  /** What can be typed to an agent that is here, or to one that would start in a folder. */
  async commands(of: { key: string } | { adapter: string; cwd: string }): Promise<Command[]> {
    if ('adapter' in of) return (await this.adapter(of.adapter).commands?.({ cwd: this.folder(of.cwd) })) ?? [];
    const { s, a } = this.get(of.key);
    return (await a.commands?.({ cwd: this.folder(s.cwd), nativeId: s.nativeId })) ?? [];
  }
  async interrupt(key: string) {
    const { s, a } = this.get(key);
    await a.interrupt(s.nativeId);
  }
  async history(key: string, limit = 100) {
    const { s, a } = this.get(key);
    // Read at least as much as is held here, or older items would look like gaps.
    const stored = await a.history(s.nativeId, { limit: Math.max(limit, 100), cwd: s.cwd });
    let all = fillGaps(stored, this.recent.get(key) ?? []).slice(-limit);
    // What was said with agents before, unless the one after them has it in its own conversation.
    for (const b of s.earlier.toReversed()) {
      if (b.whole || all.length >= limit) continue;
      const items = await this.adapters.get(b.adapterId)?.history(b.nativeId, { limit: limit - all.length, cwd: s.cwd }).catch(() => []);
      // Ids are only unique within one conversation.
      all = [...(items ?? []).map((i) => ({ ...i, id: `${b.nativeId}:${i.id}` })), ...all];
    }
    return all;
  }
  /** Folders that start with what was typed so far. */
  folders(typed: string): string[] {
    const full = untilde(typed);
    if (!path.isAbsolute(full)) return [];
    const parent = full.endsWith('/') ? full : path.dirname(full), start = full.endsWith('/') ? '' : path.basename(full).toLowerCase();
    try {
      return fs.readdirSync(parent, { withFileTypes: true })
        .filter((d) => d.isDirectory() && d.name.toLowerCase().startsWith(start) && (start.startsWith('.') || !d.name.startsWith('.')))
        .map((d) => path.join(parent, d.name)).sort((a, b) => a.localeCompare(b)).slice(0, 30);
    } catch {
      return []; // missing or not readable: nothing to suggest
    }
  }

  async stored(adapterId: string, limit?: number) {
    return (await this.adapter(adapterId).listStored(limit ? { limit } : {})).map((s) => ({ key: this.keyOf(adapterId, s.nativeId), ...s }));
  }

  edit(key: string, { boardTask, at, ...e }: Edit) {
    if (this.chain.planned.has(key)) return this.chain.replan(key, { ...(e.name === undefined ? {} : { name: e.name }), ...(e.project === undefined ? {} : { project: e.project }), ...(e.task === undefined ? {} : { task: e.task }), ...(at ? { at } : {}) });
    const { s } = this.get(key), project = e.project ?? s.project;
    // A task belongs to one project, so it stays behind when the agent leaves that.
    const task = e.task !== undefined ? this.taskNamed(project, e.task) : project === s.project ? s.task : '';
    if (boardTask !== undefined) this.setBoardTask(key, boardTask.trim() ? this.findTask(s.cwd, boardTask) : null);
    const moves = project !== s.project || task !== s.task, was = this.layout.get(key), left = this.tasks.get(taskId(s.project, s.task));
    if (moves && at) this.place([{ key, ...at }]); // before it moves, so that it is never seen elsewhere
    this.keep({ ...s, ...e, task, ...(e.name !== undefined ? { renamed: e.name !== '' } : {}) });
    // It belongs with other cards now, so its old place no longer fits.
    if (moves && !at) this.unplace(key);
    // Nobody is left there: the task itself stays where its last agent was.
    if (moves && left && was && !this.workersOf(left).some((o) => this.layout.has(o.key))) this.saveTask({ ...left, x: was.x, y: was.y });
    if (e.taskState === 'done') for (const i of [...this.inbox.values()]) if (i.sessionKey === key && i.kind === 'finished') this.close(i.key, 'done');
  }

  unplace(key: string) {
    if (!this.layout.delete(key)) return;
    this.store.unplace(key);
    this.tell({ type: 'unplaced', key });
  }

  // --- tasks ------------------------------------------------------------

  private saveTask(t: Task) {
    this.tasks.set(taskId(t.project, t.name), t);
    this.store.saveTask(t);
    this.tell({ type: 'tasks', tasks: [...this.tasks.values()] });
  }
  /** Makes it if there is none yet. */
  needTask(project: string, name: string) {
    if (name && !this.tasks.has(taskId(project, name))) this.saveTask({ project, name, about: '', createdAt: Date.now() });
  }
  private dropTask(t: Task) {
    this.tasks.delete(taskId(t.project, t.name));
    this.store.removeTask(t);
    this.tell({ type: 'tasks', tasks: [...this.tasks.values()] });
  }
  private task(project: string, name: string): Task {
    const t = this.tasks.get(taskId(project, name));
    if (!t) throw new NotPossible(`There is no task "${name}" in ${project || 'this project'}.`);
    return t;
  }
  private workersOf(t: Task): Session[] {
    return [...this.sessions.values()].filter((s) => s.directs === null && s.project === t.project && s.task === t.name);
  }
  /** The way the task is written already, if there is one that differs only in capitals. */
  taskNamed(project: string, name: string): string {
    const wanted = name.replace(/\s+/g, ' ').trim();
    return [...this.tasks.values()].find((t) => t.project === project && t.name.toLowerCase() === wanted.toLowerCase())?.name ?? wanted;
  }
  addTask(project: string, name: string, o: { about?: string; at?: { x: number; y: number } } = {}): string {
    const wanted = this.taskNamed(project, name);
    if (!wanted) throw new NotPossible('A task needs a name.');
    if (this.tasks.has(taskId(project, wanted))) throw new NotPossible(`${project || 'This project'} has a task "${wanted}" already.`);
    this.saveTask({ project, name: wanted, about: (o.about ?? '').trim(), createdAt: Date.now(), ...o.at });
    return wanted;
  }
  /** Its agents and their places stay as they are. */
  editTask(project: string, from: string, to: string, about?: string): string {
    const old = this.task(project, from), t = about === undefined ? old : { ...old, about: about.trim() }, name = to.replace(/\s+/g, ' ').trim(), same = this.taskNamed(project, name);
    if (!name) throw new NotPossible('A task needs a name.');
    if (name === from) {
      if (t.about !== old.about) this.saveTask(t);
      return name;
    }
    if (same !== from && this.tasks.has(taskId(project, same))) throw new NotPossible(`${project || 'This project'} has a task "${same}" already.`);
    const workers = this.workersOf(t);
    this.saveTask({ ...t, name });
    for (const s of workers) this.keep({ ...s, task: name });
    this.chain.taskRenamed(project, from, name);
    this.dropTask(t);
    return name;
  }
  /** Editing one card never overwrites changes to the other cards or their positions. */
  saveSubtask(project: string, name: string, change: Partial<Omit<Subtask, 'number'>>): string {
    const task = this.task(project, name), cards = task.subtasks ?? [];
    const old = cards.find((c) => c.key === change.key);
    if (change.key !== undefined && !old) throw new NotPossible('This subtask no longer exists.');
    const title = (change.title ?? old?.title ?? '').replace(/\s+/g, ' ').trim();
    if (!title) throw new NotPossible('A subtask needs a title.');
    const key = old?.key ?? `subtask:${randomBytes(12).toString('hex')}`;
    const deps = [...new Set(change.deps ?? old?.deps ?? [])];
    const byKey = new Map(cards.map((c) => [c.key, c]));
    const pending = [...deps], seen = new Set<string>();
    while (pending.length) {
      const id = pending.pop()!;
      if (id === key) throw new NotPossible('These dependencies would create a cycle.');
      if (seen.has(id)) continue;
      seen.add(id);
      const before = byKey.get(id);
      if (!before) throw new NotPossible('Choose a subtask from this task.');
      pending.push(...before.deps);
    }
    const card: Subtask = {
      key, number: old?.number ?? (cards.at(-1)?.number ?? 0) + 1, title, deps,
      about: (change.about ?? old?.about ?? '').trim(), state: change.state ?? old?.state ?? 'todo',
    };
    this.saveTask({ ...task, subtasks: old ? cards.map((c) => c === old ? card : c) : [...cards, card] });
    return key;
  }

  removeSubtask(project: string, name: string, key: string) {
    const task = this.task(project, name), cards = task.subtasks ?? [];
    if (!cards.some((c) => c.key === key)) throw new NotPossible('This subtask no longer exists.');
    const subtasks = cards.filter((c) => c.key !== key).map((c) => ({ ...c, deps: c.deps.filter((id) => id !== key) }));
    const at = this.layout.get(key);
    this.saveTask({ ...task, subtasks, ...(!subtasks.length && at ? { x: at.x, y: at.y } : {}) });
    this.unplace(key);
  }

  /** Only the task and its subtasks go. Its agents stay in the project. */
  removeTask(project: string, name: string) {
    const t = this.task(project, name);
    for (const s of this.workersOf(t)) {
      this.unplace(s.key);
      this.keep({ ...s, task: '' });
    }
    for (const c of t.subtasks ?? []) this.unplace(c.key);
    this.chain.taskRemoved(project, name);
    this.dropTask(t);
  }

  // --- devices on the network -------------------------------------------

  /** Without their keys. */
  private deviceList(): Device[] {
    return [...this.devices.values()].map(({ key: _, ...d }) => d);
  }
  private devicesChanged() {
    this.tell({ type: 'devices', devices: this.deviceList() });
  }
  addDevice(name: string, id: string, key: string) {
    const d = { id, key, name: name.replace(/\s+/g, ' ').trim().slice(0, 40) || 'Device', addedAt: Date.now(), seenAt: Date.now() };
    this.devices.set(id, d);
    this.store.saveDevice(d);
    this.devicesChanged();
  }
  deviceSeen(id: string) {
    const d = { ...this.devices.get(id)!, seenAt: Date.now() };
    this.devices.set(id, d);
    this.store.saveDevice(d);
    this.devicesChanged();
  }
  removeDevice(id: string) {
    if (!this.devices.delete(id)) return;
    this.store.removeDevice(id);
    this.devicesChanged();
  }

  /** `tasks`: those without agents, which have no cards to go by. `fresh`: only for what has no place yet, because someone else may have given it one meanwhile. */
  place(positions: Position[], tasks: Pick<Task, 'project' | 'name' | 'x' | 'y'>[] = [], fresh = false) {
    for (const { project, name, x, y } of tasks) { const t = this.tasks.get(taskId(project, name)); if (t) this.saveTask({ ...t, x: x!, y: y! }); }
    // Another page may still show a session that was just removed.
    const subtasks = new Set([...this.tasks.values()].flatMap((t) => t.subtasks?.map((c) => c.key) ?? []));
    const known = positions.filter((p) => (this.sessions.has(p.key) || this.chain.planned.has(p.key) || subtasks.has(p.key)) && !(fresh && this.layout.has(p.key)));
    for (const p of known) this.layout.set(p.key, p);
    if (!known.length) return;
    this.store.place(known);
    this.tell({ type: 'placed', positions: known });
  }
  /** A line that only says how two agents came about. For one that does something there is `then` of the chain. */
  link(from: string, to: string, kind: Link['kind'] = 'link') {
    this.get(from);
    this.get(to);
    if (from === to || this.links.has(`${from} ${to}`) || this.links.has(`${to} ${from}`)) throw new NotPossible('These two are linked already.');
    const link = { from, to, kind };
    this.links.set(`${from} ${to}`, link);
    this.store.link(link);
    this.tell({ type: 'linked', link });
  }
  unlink(from: string, to: string) {
    const l = this.links.get(`${from} ${to}`);
    if (l) this.chain.cut(l);
  }

  /** What changed in the folder of this session, whoever changed it. */
  async changes(key: string, scope: Scope): Promise<Omit<Changes, 'files'> & { files: ReviewFile[] }> {
    const { s } = this.get(key);
    const history = await this.history(key, 1000).catch(() => []);
    const real = (f: string) => {
      try {
        return fs.realpathSync(f);
      } catch {
        return f; // it is gone
      }
    };
    const edited = new Set([...history, ...(this.recent.get(key) ?? [])].filter((h) => h.status === 'completed').flatMap((h) => h.files ?? []).map((f) => {
      const full = path.resolve(s.cwd, f);
      return path.join(real(path.dirname(full)), path.basename(full));
    }));
    const folder = real(s.cwd), byAgent = (f: string) => edited.has(path.join(folder, f));
    const found = await changes(s.cwd, scope, byAgent);
    return { ...found, files: found.files.map((f) => ({ ...f, byAgent: byAgent(f.path) })) };
  }
  diff(key: string, scope: Scope, file: string, before?: string) {
    return fileDiff(this.get(key).s.cwd, scope, file, before);
  }

  /** Hides an item. A request stays open, because the agent is still waiting. */
  dismiss(itemKey: string) {
    const i = this.inbox.get(itemKey);
    if (!i) return;
    if (i.request) throw new NotPossible('The agent is waiting for this. Answer it or interrupt the agent.');
    this.close(itemKey, 'dismissed');
  }

  /** Removes our metadata. The conversation stays with the provider. */
  forget(key: string) {
    const { s } = this.get(key);
    if (s.connection === 'live') throw new NotPossible('This session is still running.');
    for (const i of [...this.inbox.values()]) if (i.sessionKey === key) this.close(i.key, 'forgotten');
    this.sessions.delete(key);
    this.sortOut();
    this.layout.delete(key);
    this.boardTasks.delete(key);
    this.named.delete(key);
    this.asked.delete(key);
    this.briefs.delete(key);
    const ticket = this.equipped.get(key);
    if (ticket) {
      this.tickets.delete(ticket);
      void this.controls.get(ticket)?.then((c) => c.close());
      this.controls.delete(ticket);
      this.equipped.delete(key);
    }
    this.chain.left(key);
    this.cards.forget(key);
    this.store.forget(key);
    this.tell({ type: 'forgotten', key });
  }
}
