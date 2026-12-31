import { execFile } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  addEvent, applyEvent, atWork, chosenTask, clearing, clears, codeOf, defaultPrefix, defaultTask, excerpt, fillGaps, inboxChanges, isDefault, NeedsConfirmation, newSession, NotPossible, sessionKey, startsWith, suggestPrefix, survivesRestart, wantedEfforts, withTold,
  type AdapterHealth, type AgentEvent, type Answer, type Before, type Capabilities, type Command, type Extras, type HistoryItem, type InboxItem, type LaunchOptions, type ModelChoice, type Picture, type ProviderAdapter, type Session, type Starting, type TaskState, type Usage,
} from '@acc/core';
import { nodePath } from '@acc/core/node';
import { cardIntervals, isKnown, projectSubject, question, readAnswer, schemaFor, type AgentBrief, type Background, type Brief, type Material, type ProjectBrief, type Settings } from './briefs.ts';
import type { CampusConfig, CampusExport, CampusExportOptions, CampusMap } from '@acc/campus/world';
import { Campus } from './campus.ts';
import { bringIn, check, exportCampus } from './campus-file.ts';
import { Cards, of, rhythm, type Rhythm } from './cards.ts';
import { chatInstructions, Control, instructions } from './control.ts';
import { Copies } from './copies.ts';
import { Files, suggest, type Uploaded } from './files.ts';
import { changes, fileDiff, log, type ChangedFile, type Changes, type FileDiff, type Scope } from './git.ts';
import { merge, readme, type Past, type Step } from './past.ts';
import { Boards, findBoard, readTask, taskAfter, type Board, type BoardTask, type TaskDetail, type TaskRef } from './kanvas.ts';
import { Chain, Lines, taskKey, type Plan } from './chain.ts';
import { Guidance, type GuideFile, type GuideList } from './guides.ts';
import { Helper } from './helper.ts';
import { Limits, type Ages } from './limits.ts';
import { retell } from './retell.ts';
import { turnSubtasksIntoAgents } from './from-subtasks.ts';
import { folderState, isFolder, prepareFolder, sameFolder, type FolderState, type Project } from './projects.ts';
import type { Device, Link, Planned, Position, Store, Task } from './store.ts';

export type { AgentBrief, Board, BoardTask, Brief, ProjectBrief, Settings };
export type { ChangedFile, Changes, Device, FileDiff, FolderState, Link, Past, Plan, Planned, Position, Project, Scope, Step, Task, TaskDetail, TaskRef };
/** `byAgent`: this agent edited the file with its own tools. Other changes may come from a command it ran, another agent or the user. */
export type ReviewFile = ChangedFile & { byAgent: boolean };

/** `startNext`: it has the tools to start the agent that comes after it. */
export type Abilities = Capabilities & { startNext: boolean };

const nothingSaid = 'Nothing has been said that it could forget.';
const withoutUnused = ({ unused: _, ...b }: Before): Before => b;

export type Change =
  | { type: 'session'; session: Session; can: Abilities }
  | { type: 'forgotten'; key: string }
  | { type: 'inbox_opened'; item: InboxItem }
  | { type: 'inbox_closed'; key: string; reason: string }
  | { type: 'health'; adapterId: string; health: AdapterHealth }
  | { type: 'usage'; adapterId: string; usage: Usage }
  | { type: 'adapters'; adapters: ReturnType<Hub['adapterList']> }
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
  | { type: 'projects'; projects: Project[] }
  /** Somebody or something has another place now. */
  | { type: 'campus'; campus: CampusConfig }
  | { type: 'devices'; devices: Device[] }
  /** Several that are one step. In between them nothing would be true, so a page shows them all at once. Never holds an `event`. */
  | { type: 'together'; changes: Change[] }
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

/** What a summary can be about. */
export type Subject = { key: string } | { project: string; task?: string };
/** What a number counts within. */
type Spot = Pick<Session, 'project' | 'task'>;

/** How long an agent may take to say which models it has, before it starts without that. */
const patience = 8_000;
/** Between two summaries of a project that nobody asked for. */
const pause = 3 * 60_000, day = 24 * 3_600_000;
const taskId = (project: string, name: string) => `${project}\n${name}`;
const untilde = (p: string) => p.replace(/^~(?=\/|$)/, os.homedir());

/** Joins the adapters, the store and the clients. Knows no provider. */
const ownSettings = 'This agent decides by its own settings when to ask. Change them there.';
const ownModel = 'The model of this agent can only be chosen in its own settings.';
const ownEffort = 'How much this agent reasons can only be chosen in its own settings.';
type Prompt = Awaited<ReturnType<Files['give']>>;
export type { GuideFile, GuideList, Uploaded };
/** What else holds for a prompt and what follows it. */
export interface More {
  /** It reasons this much from here on. */
  effort?: string;
  /** Paths of files that go with the prompt, from the folder of the agent if they are not full ones. */
  files?: string[];
}

export class Hub {
  readonly sessions = new Map<string, Session>();
  readonly inbox = new Map<string, InboxItem>();
  readonly health = new Map<string, AdapterHealth>();
  readonly layout = new Map<string, Position>();
  readonly links = new Lines();
  /** The Kanvas task of each session. The one that took a task last comes last. */
  readonly boardTasks = new Map<string, TaskRef>();
  /** The task that each session's own commands named last. The user may have corrected it since. */
  private named = new Map<string, string>();
  private boards: Boards;
  /** The board question last shown for a session, so that dismissing it is final. */
  private asked = new Map<string, string>();
  /** Summaries, by the key of a session, by `project:` and its name, or by the `taskKey` of a task. */
  readonly briefs = new Map<string, Brief>();
  settings!: Settings;
  /** What each agent said last about its models. */
  private offered = new Map<string, ModelChoice[]>();
  /** By project and name. */
  readonly tasks = new Map<string, Task>();
  /** Those that the user added, by name. There are others: every folder where an agent works is one. */
  readonly projects = new Map<string, Project>();
  /**
   * Agents that began as a card from a campus file, by the key of the session, with the prompt that they got from it.
   * Somebody else wrote that, so such an agent starts no others. The key stays when the card changes its agent.
   */
  readonly imported = new Map<string, string>();
  readonly devices = new Map<string, Device & { key: string }>();
  /** By the key that the tools of an agent use. The session is known once it has started. */
  private tickets = new Map<string, { directs: string | null; chat: boolean; key: Promise<string> }>();
  /** The other way round, for agents whose tools have called. */
  private equipped = new Map<string, string>();
  private controls = new Map<string, Promise<Control | Helper>>();
  readonly chain: Chain;
  /** What the user has given to agents. */
  readonly files: Files;
  readonly guidance: Guidance;
  readonly campus: Campus;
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
  private copies: Copies;
  private adapters: Map<string, ProviderAdapter>;
  readonly store: Store;
  private stopped = false;
  /** By what a provider calls a session, the card that has it or had it. Only for cards that changed their agent, because their key says who had it first. */
  private cardOf = new Map<string, string>();
  /** What cards have left behind when they changed their agent. Its provider may go on to report it, which is no news about the card. */
  private left = new Set<string>();
  /** Cards that change their agent just now. */
  private changing = new Set<string>();
  /** Conversations about a project that are being started, by the project. */
  private beginning = new Map<string, Promise<string>>();
  /** While a card waits for the session of its new agent, by adapter: what was reported about sessions that nobody knows yet. */
  private arriving = new Map<string, { cards: number; events: AgentEvent[] }>();
  /** The latest messages of running sessions. In memory only. */
  private recent = new Map<string, HistoryItem[]>();

  constructor(store: Store, adapters: ProviderAdapter[], o: { info?: string; /** How long an agent has to rest before the next one starts. */ settle?: number; /** How often cards are summarised. */ cards?: Rhythm; /** How often plans are looked at. */ limits?: Partial<Ages> } = {}) {
    this.store = store;
    this.chain = new Chain(this, store, o.settle ?? 1500);
    this.campus = new Campus(this, store);
    this.cards = new Cards(this, o.cards ?? rhythm);
    this.info = o.info;
    this.files = new Files(o.info ? path.dirname(o.info) : path.join(os.tmpdir(), 'agent-control-centre'));
    this.limits = new Limits(adapters, { tell: (adapterId, usage) => (store.saveUsage(adapterId, usage), this.tell({ type: 'usage', adapterId, usage })), watched: () => this.clients.size > 0, ...(o.limits ? { ages: o.limits } : {}) });
    this.adapters = new Map(adapters.map((a) => [a.id, a]));
    this.guidance = new Guidance(() => [...this.adapters.values()].filter((a) => this.health.get(a.id)?.ok));
    this.boards = new Boards((b) => this.boardChanged(b));
    this.copies = new Copies(store.beside('conversations'), this.adapters, () => this.sessions.values());
  }

  async start() {
    turnSubtasksIntoAgents(this.store, [...this.adapters.keys()]);
    const { sessions, attached, busy, inbox, layout, links, boardTasks, orchestrators, briefs, settings, tasks, projects, devices, planned, tickets, imported, askedOnBoard, usage } = this.store.load();
    this.settings = settings;
    for (const t of tasks) this.tasks.set(taskId(t.project, t.name), t);
    for (const p of projects) this.projects.set(p.name, p);
    for (const [key, prompt] of imported) this.imported.set(key, prompt);
    for (const d of devices) this.devices.set(d.id, d);
    for (const { subject, brief } of briefs) this.briefs.set(subject, brief);
    const leads = new Map(orchestrators.map(({ key, directs, chat }) => [key, { directs, chat }]));
    for (const { key, directs, chat, ticket } of [...orchestrators, ...tickets.map((t) => ({ ...t, directs: null, chat: false }))]) {
      this.tickets.set(ticket, { directs, chat, key: Promise.resolve(key) });
      this.equipped.set(key, ticket);
    }
    this.chain.load(planned);
    this.limits.load(usage);
    for (const { key, task, named } of boardTasks) {
      this.named.set(key, named);
      if (!task) continue;
      this.boardTasks.set(key, task);
      this.boards.get(task.board);
    }
    for (const p of layout) this.layout.set(p.key, p);
    for (const l of links) this.links.set(`${l.from} ${l.to}`, l);
    for (const s of sessions) this.sessions.set(s.key, { ...s, ...leads.get(s.key) });
    this.campus.load(this.store.campus());
    this.sortOut();
    this.giveCodes();
    for (const key of this.sessions.keys()) this.nameAfter(key);
    for (const i of inbox) {
      // Marking an agent as done did not always close these, so some can be left from then.
      const settled = i.kind !== 'finished' && this.sessions.get(i.sessionKey)?.taskState === 'done';
      if (!settled && (survivesRestart(i) || (i.key.endsWith('#board') && this.boardQuestion(i.sessionKey) === i.detail))) this.inbox.set(i.key, i);
      else this.store.closeItem(i.key, settled ? 'done' : 'restart');
    }
    // What somebody has seen on the board can still stand there, and is not news. Neither is what an agent asked there that is done.
    for (const [key, question] of askedOnBoard) this.asked.set(key, question);
    for (const s of sessions) if (s.taskState === 'done') this.asked.set(s.key, this.boardQuestion(s.key) ?? '');
    await Promise.all([...this.adapters.values()].map((a) => this.begin(a, sessions.filter((s) => s.adapterId === a.id && attached.includes(s.key)).map((s) => s.nativeId))));
    for (const key of attached) {
      const s = this.sessions.get(key);
      if (!s || s.connection === 'live') continue;
      if (!busy.includes(key)) { this.store.saveSession(s); continue; }
      const cut: Session = { ...s, lastTurn: { endedAt: s.lastEventAt, outcome: 'interrupted', stopped: true } };
      this.sessions.set(key, cut);
      this.store.saveSession(cut);
      this.open({ key: `${key}#stopped`, sessionKey: key, kind: 'attention', title: 'Interrupted when the app stopped', detail: s.activity ? `It was at: ${s.activity}` : 'It was at work.', openedAt: Date.now() });
    }
    void this.files.tidy([...this.chain.planned.values()].flatMap((p) => p.files ?? [])).catch(() => {});
    this.campus.begin();
    this.chain.begin();
    this.limits.start();
    this.cards.lookAtAll();
    // What was to be summarised when the app stopped.
    for (const s of this.sessions.values()) if (s.lastTurn && s.lastTurn.endedAt > Math.max(Date.now() - day, this.briefs.get(projectSubject(s.project))?.madeAt ?? Infinity)) this.summariseSoon(s);
    this.copies.start();
    // From before these were kept.
    for (const s of this.sessions.values()) if (!s.prompt && s.cwd && s.connection !== 'live' && s.origin === 'app') this.readLater(s.key);
  }

  private async begin(a: ProviderAdapter, follow: string[]) {
    try {
      await a.start({ event: (e) => this.receive(a, e), health: (h) => this.setHealth(a.id, h), usage: (u) => this.limits.heard(a.id, u) }, follow);
    } catch (e) {
      this.setHealth(a.id, { ok: false, note: (e as Error).message });
    }
  }
  has(adapterId: string): boolean {
    return this.adapters.has(adapterId);
  }
  /** An account that was found while the app runs. */
  async add(a: ProviderAdapter) {
    if (this.stopped || this.has(a.id)) return;
    this.adapters.set(a.id, a);
    this.limits.add(a);
    // Before its sessions, so that the pages know whose they are.
    this.tell({ type: 'adapters', adapters: this.adapterList() });
    await this.begin(a, []);
  }

  async stop() {
    this.stopped = true;
    this.campus.stop();
    this.chain.stop();
    this.limits.stop();
    this.cards.stop();
    this.copies.stop();
    for (const t of this.due.values()) clearTimeout(t);
    for (const c of this.controls.values()) void c.then((x) => x.close());
    this.boards.stop();
    await Promise.allSettled([...this.adapters.values()].map((a) => a.stop()));
  }

  // --- incoming ---------------------------------------------------------

  /** For the parts of this app. Clients cannot reach it. */
  tell(c: Change) {
    if (this.held && c.type !== 'event') this.held.push(c);
    else for (const l of this.listeners) l(c);
  }
  private held: Change[] | null = null;
  /** Tells what `f` changes as one step. `f` must not wait for anything, or what others change meanwhile would be held too. */
  together(f: () => void) {
    if (this.held) return f();
    const changes: Change[] = (this.held = []);
    try {
      f();
    } finally {
      this.held = null;
      if (changes.length) this.tell({ type: 'together', changes });
    }
  }
  /**
   * All that `f` changes is there afterwards, or nothing of it: in the database, here, and on the pages, which hear of
   * it last and at once. For tasks, projects, planned agents with their lines and places, and the campus. `f` must not
   * wait for anything.
   */
  asOne(f: () => void) {
    const maps = [this.tasks, this.projects, this.links, this.layout, this.chain.planned, this.briefs] as Map<string, unknown>[], were = maps.map((m) => [...m]), { config } = this.campus;
    const outer = this.held, changes: Change[] = (this.held = []);
    try {
      this.store.atOnce(f);
    } catch (e) {
      for (const [i, m] of maps.entries()) {
        m.clear();
        for (const [k, v] of were[i]!) m.set(k, v);
      }
      this.campus.config = config;
      throw e;
    } finally {
      this.held = outer;
    }
    if (!changes.length) return;
    const all: Change = { type: 'together', changes };
    if (outer) outer.push(all);
    // It is done now, and a page that cannot be told does not make that untrue, for the caller or for the other pages.
    else for (const l of this.listeners) try { l(all); } catch (e) { console.error(`Someone could not be told of a change: ${(e as Error).message}`); }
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
    const s = this.sessions.get(key);
    return this.equipped.has(key) && !s?.chat && (this.settings.handOver || s?.directs !== null);
  }
  /** The agents that can be started, by the names that other agents use for them. */
  agentIds(): string[] {
    return [...this.adapters.keys()].filter((id) => this.health.get(id)?.ok !== false);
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
  /** Holds back what is reported about unknown sessions until one is known to be the one that is awaited. Returns how to end that. */
  private hold(a: ProviderAdapter): () => void {
    const held = this.arriving.get(a.id) ?? { cards: 0, events: [] };
    this.arriving.set(a.id, held);
    held.cards++;
    return () => {
      if (--held.cards) return;
      this.letIn(a);
      this.arriving.delete(a.id);
    };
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
    // An answer in the project's own conversation is not something to deal with, and neither is what it asks back there.
    const talk = (i: InboxItem) => next.chat && (i.kind === 'finished' || (i.kind === 'question' && !i.request));
    if (!(e.kind === 'turn_ended' && e.old)) for (const i of changes.open) if (!talk(i)) this.open(i);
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
    if (s.directs === null) {
      // Its project follows from its folder, so before that is known there is no task for it either.
      if (!s.task && s.cwd) s = { ...s, task: this.home(s.project) };
      this.needTask(s.project, s.task);
    }
    const number = s.directs !== null || !s.cwd ? 0 : s.number || this.nextNumber(s);
    if (number !== s.number) s = { ...s, number };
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
  private boardQuestion(key: string) {
    const ref = this.boardTasks.get(key);
    return ref && this.boards.all().find((b) => b.path === ref.board)?.tasks.find((t) => t.id === ref.id)?.question;
  }
  /** An agent can ask on the board and then stop without a question in its last message. */
  private checkQuestion(key: string) {
    const ref = this.boardTasks.get(key), s = this.sessions.get(key), item = `${key}#board`;
    if (!ref || !s) return;
    const question = this.boardQuestion(key);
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
  private dropBrief(subject: string) {
    if (!this.briefs.delete(subject)) return;
    this.store.dropBrief(subject);
    this.tell({ type: 'brief', subject, brief: null });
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
  private inProject(project: string, task?: string): Session[] {
    return [...this.sessions.values()].filter((s) => s.project === project && (task === undefined || s.task === task) && s.directs === null && s.cwd && s.taskState !== 'done' && (s.connection !== 'stored' || s.origin === 'app')).sort((a, b) => b.lastEventAt - a.lastEventAt).slice(0, 12);
  }

  /**
   * Writes the summary of one agent, or of a project or a task in it, together with those of its agents that went on.
   * `along`: with a project also its tasks in which something has happened, in the same question.
   */
  summarise(what: Subject, along = false): Promise<void> {
    const subject = 'key' in what ? what.key : what.task ? taskKey(what.project, what.task) : projectSubject(what.project);
    let running = this.summarising.get(subject);
    if (!running) {
      running = this.write(what, along).finally(() => this.summarising.delete(subject));
      this.summarising.set(subject, running);
    }
    return running;
  }
  private async write(what: Subject, along: boolean) {
    const only = 'key' in what || !what.task ? undefined : this.task(what.project, what.task), all = 'key' in what ? [this.get(what.key).s] : this.inProject(what.project, only?.name), started = Date.now();
    const project = 'key' in what ? all[0]!.project : what.project, whole = !('key' in what) && !only, past = 'key' in what ? undefined : await this.background(project, only?.name);
    const tasks = (only ? [only] : along ? this.movedTasks(project) : []).map((t) => ({ t, of: this.stamp(t) }));
    const a = this.writer([...all, ...(past?.steps ?? []).flatMap((s) => (s.of === 'agent' ? this.sessions.get(s.key) ?? [] : []))]);
    const material = await Promise.all(all.map(async (session): Promise<Material> => {
      const before = this.briefs.get(session.key) as Brief<AgentBrief> | undefined, task = this.boardTasks.get(session.key);
      // What has not changed needs no second reading.
      const known = past && before && before.madeAt > session.lastEventAt;
      const items = known ? [] : await this.latest(session, before?.body);
      const about = this.tasks.get(taskId(session.project, session.task))?.about;
      // The name of the default task is no word of the user's about this one.
      const named = about ? session.task : chosenTask(session, this.tasks.values());
      return { session: named === session.task ? session : { ...session, task: named }, code: this.codeOf(session), items, ...(known || (before && items.length) ? { before: before!.body } : {}), ...(about ? { task: about } : {}), ...(task ? { kanvas: `${task.id} ${this.boards.get(task.board)?.tasks.find((t) => t.id === task.id)?.title ?? ''}` } : {}) };
    }));
    if (material.every((m) => !m.items.length && !m.before) && !past?.steps.length) throw new NotPossible(only ? 'Nothing has happened in this task yet.' : past ? 'Nothing has happened in this project yet.' : 'There is no conversation to summarise yet.');
    const model = this.settings.summaryModels[a.provider], answer = await a.oneOff!(question(project, material, past, tasks.map(({ t }) => t), whole), schemaFor(whole, tasks.length), model?.id);
    if (this.stopped) return;
    const { project: overall, tasks: told, agents } = readAnswer(answer, material.filter((m) => !isKnown(m)).length && all.length, tasks.length), by = model?.name ?? a.oneOffModel ?? a.id;
    for (const [n, body] of agents) {
      const { key } = all[n]!;
      if (!this.sessions.has(key) || !material[n]!.items.length) continue;
      this.setBrief(key, { body: { ...body, of: of(all[n]!) }, madeAt: started, by });
      this.nameAfter(key);
    }
    for (const [n, body] of told) {
      const { t, of } = tasks[n]!;
      // It can have been renamed or removed meanwhile.
      if (this.tasks.has(taskId(t.project, t.name))) this.setBrief(taskKey(t.project, t.name), { body: { ...body, of }, madeAt: started, by });
    }
    if (overall) this.setBrief(projectSubject(project), { body: { ...(past!.story.length ? { story: past!.story } : {}), ...overall }, madeAt: started, by });
  }
  /** What has come of a task so far, short enough to compare: who is on it, what each finished last, and what is still planned. */
  private stamp(t: Task): string {
    const on = this.workersOf(t).filter((s) => s.lastTurn).map((s) => `${s.key} ${s.lastTurn!.endedAt} ${s.taskState === 'done'}`).sort(), later = [...this.chain.planned.values()].filter((p) => p.project === t.project && p.task === t.name).map((p) => p.key).sort();
    return createHash('sha256').update(JSON.stringify([t.about, on, later])).digest('base64url').slice(0, 16);
  }
  /** The tasks in which something has happened since their summaries were written. Where all is in the default one, the summary of the project says it already. */
  private movedTasks(project: string): Task[] {
    const all = [...this.tasks.values()].filter((t) => t.project === project && this.workersOf(t).some((s) => s.lastTurn));
    return all.filter((t) => !(all.length === 1 && isDefault(t)) && (this.briefs.get(taskKey(project, t.name))?.body as ProjectBrief | undefined)?.of !== this.stamp(t)).slice(0, 8);
  }
  /** What the summary of a project or a task is written from, besides its open agents. */
  private async background(project: string, task?: string): Promise<Background> {
    if (task !== undefined) return { ...(await this.pastOf(project, 40, task)), readme: '', story: [] };
    const folder = this.folderOf(project), before = this.briefs.get(projectSubject(project))?.body as ProjectBrief | undefined;
    return { ...(await this.pastOf(project, 60)), readme: folder ? readme(folder) : '', story: before?.story ?? [] };
  }
  /** What happened in a project, latest first. For one task, only what its agents came to: nobody can say to which one a commit belongs. */
  async pastOf(project: string, limit = 40, task?: string): Promise<Past> {
    // One more than asked for shows whether there are any left.
    const folder = task === undefined ? this.folderOf(project) : undefined, git = folder ? await log(folder, limit + 1).catch(() => null) : null;
    const { commits = [], ...rest } = git ?? {}, latest = new Set<string>();
    const results = this.store.results(project, limit + 1, task).flatMap((r): Step[] => {
      const s = this.sessions.get(r.key), b = this.briefs.get(r.key) as Brief<AgentBrief> | undefined;
      if (!s) return [];
      // Its summary says better what it came to than how its answer began, but only what it came to last.
      const said = r.kind === 'finished' && !latest.has(r.key) && b && b.madeAt >= r.at ? b.body.progress : '';
      latest.add(r.key);
      return [{ of: 'agent', ...r, code: this.codeOf(s), name: s.name, text: said || r.text }];
    });
    return { ...merge(results, commits.map((c): Step => ({ of: 'commit', ...c })), limit), git: git && (rest as Past['git']) };
  }
  /** An agent that nobody has named is called what its summary calls it. The first title stays, so that it can be recognised. */
  private nameAfter(key: string) {
    const s = this.sessions.get(key)!, b = this.briefs.get(key)?.body as AgentBrief | undefined, name = b?.title || b?.goal;
    if (!name || s.directs !== null || !(s.standIn || !s.name)) return;
    // What it was asked last is better than how its first prompt began, but not yet a title.
    if (name !== s.name || b?.title) this.keep({ ...s, name, standIn: !b?.title });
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
      if (this.settings.autoSummaries) void this.summarise({ project }, true).catch(() => {}); // the old one stays, marked as old
    }, Math.max(15_000, last + pause - Date.now())));
  }
  /** In `starting`, only the agents that are named change. */
  set({ starting, ...rest }: Partial<Settings>) {
    const change: Partial<Settings> = rest;
    if (starting) {
      for (const id of Object.keys(starting)) this.adapter(id);
      change.starting = { ...this.settings.starting, ...starting };
    }
    if (change.summariesBy && !this.adapter(change.summariesBy).oneOff) throw new NotPossible(`${change.summariesBy} cannot write summaries.`);
    if (change.summaryModels) for (const p of Object.keys(change.summaryModels)) if (![...this.adapters.values()].some((a) => a.oneOff && a.provider === p)) throw new NotPossible(`${p} cannot write summaries.`);
    if (change.cardMinutes !== undefined && !cardIntervals.includes(change.cardMinutes)) throw new NotPossible(`Summaries while an agent works can come after ${cardIntervals.filter(Boolean).join(', ')} minutes, or not at all (0).`);
    this.settings = { ...this.settings, ...change };
    this.store.saveSettings(this.settings);
    this.tell({ type: 'settings', settings: this.settings });
    if (change.cardSummaries !== undefined || change.summariesBy !== undefined || change.summaryModels) this.cards.tryAgain();
    else if (change.cardMinutes !== undefined) this.cards.lookAtAll();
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
      return t.directs === null ? new Helper(this, key) : new Control(this, key, t.directs, t.chat);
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
  private extras(ticket: string, directs: string | null, chat: boolean): Extras {
    const args = [path.join(import.meta.dirname, 'mcp.ts'), ...(directs === null ? ['next'] : chat ? ['chat'] : [])];
    return { ...(directs === null ? {} : { instructions: (chat ? chatInstructions : instructions)(directs) }), tools: { name: 'control_centre', command: nodePath(), args, env: { ACC_INFO: this.info!, ACC_TICKET: ticket } } };
  }
  /** Where a project is: the folder that the user gave it, else the one where its agents are or were last. */
  folderOf(project: string): string | undefined {
    const at = [...this.sessions.values()].filter((s) => s.cwd && s.directs === null && s.project === project).sort((a, b) => b.lastEventAt - a.lastEventAt);
    return [this.projects.get(project)?.folder, ...at.map((s) => s.cwd), ...[...this.chain.planned.values()].filter((p) => p.project === project).map((p) => p.cwd)].find((f) => f && isFolder(f));
  }
  /** For one that directs or talks about all projects, a folder that has nothing to do with one more than with another. */
  private folderFor(directs: string): string {
    const all = [...this.sessions.values()].filter((s) => s.cwd && s.directs === null && (s.connection !== 'stored' || s.origin === 'app'));
    const found = directs ? this.folderOf(directs) : commonFolder([...all.map((s) => s.cwd), ...[...this.projects.values()].map((p) => p.folder)]);
    if (found) return found;
    const own = path.join(path.dirname(this.info!), 'orchestrator');
    fs.mkdirSync(own, { recursive: true, mode: 0o700 });
    return own;
  }

  // --- commands ---------------------------------------------------------

  adapterList() {
    return [...this.adapters.values()].map((a) => ({ id: a.id, provider: a.provider, canAsk: a.canAsk ?? true, canAutomatic: !!a.setApprovals, canModel: !!a.setModel, ...(a.setEffort ? { effortFrom: a.effortFrom ?? 'agent' as const } : {}), adopts: !!a.adopt, ...(a.oneOff ? { summaries: a.oneOffModel ?? a.id } : {}), ...(this.limits.usage.has(a.id) ? { usage: this.limits.usage.get(a.id)! } : {}), health: this.health.get(a.id) ?? { ok: false, note: 'Starting.' } }));
  }
  snapshot() {
    return {
      adapters: this.adapterList(),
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
      /** A subtask is an agent that has not started. */
      startsSubtasks: true,
      supportsChat: true,
      supportsHistory: true, supportsFiles: true, supportsGuides: true,
      tasks: [...this.tasks.values()],
      projects: [...this.projects.values()],
      devices: this.deviceList(),
      campus: this.campus.config,
    };
  }

  /** All that agents could work with, in the order in which they were set up. */
  providers(): { id: string; provider: string; ok: boolean }[] {
    return [...this.adapters.values()].map((a) => ({ id: a.id, provider: a.provider, ok: this.health.get(a.id)?.ok !== false }));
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

  /** What an agent offers, as it said last if it takes long to say. Null if that is not known. */
  private async offers(a: ProviderAdapter): Promise<ModelChoice[] | null> {
    if (!a.models) return null;
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<null>((r) => (timer = setTimeout(() => r(null), patience)));
    const asked = a.models().then((all) => (this.offered.set(a.id, all), all), () => null);
    return (await Promise.race([asked, late]).finally(() => clearTimeout(timer))) ?? this.offered.get(a.id) ?? null;
  }
  /**
   * The one place that decides with which model and effort a new agent starts, whoever starts it and from where.
   * What was chosen for it wins. Then comes what the user has set for this agent, and medium effort. A copy goes on
   * like the conversation that it was made from.
   */
  private async begins(a: ProviderAdapter, o: Pick<LaunchOptions, 'model' | 'effort' | 'forkOf'>): Promise<Pick<LaunchOptions, 'model' | 'effort' | 'prefer'>> {
    const model = o.model?.trim() ?? '', given = { ...(model ? { model } : {}), ...(o.effort ? { effort: o.effort } : {}) };
    if ((model || !a.setModel || o.forkOf) && (o.effort || !a.setEffort)) return given;
    const from = o.forkOf ? this.sessions.get(this.keyOf(a.id, o.forkOf)) : undefined, all = this.settings.starting[a.id] ?? {};
    const set: Starting = { ...(all.model && a.setModel && !o.forkOf ? { model: all.model } : {}), effort: from?.effort || all.effort || '' };
    const list = await this.offers(a), { model: named, effort, of } = startsWith(list ?? [], set, { ...given, ...(from?.model && !model ? { model: from.model } : {}) });
    const efforts = !o.effort && a.setEffort ? wantedEfforts(set) : [];
    if (a.offersLate) return { ...given, prefer: { ...(set.model && !model ? { model: set.model } : {}), ...(efforts.length ? { efforts } : {}) } };
    return { ...given, ...(named && !o.forkOf ? { model: named } : {}), ...(efforts.length ? (of ? (effort ? { effort } : {}) : { prefer: { efforts } }) : {}) };
  }
  /** For an agent that names an effort for another one: refuses a level that the model is known not to have. */
  async checkEffort(adapterId: string, { model, effort }: Starting) {
    if (!effort) return;
    const a = this.adapter(adapterId);
    if (!a.setEffort) throw new NotPossible(ownEffort);
    const { of } = startsWith((await this.offers(a)) ?? [], this.settings.starting[a.id], model ? { model } : {});
    if (!of || of.efforts?.includes(effort) || (a.offersLate && !of.efforts)) return;
    throw new NotPossible(of.efforts?.length ? `${of.name} has no effort "${effort}", only ${of.efforts.join(', ')}.` : `${of.name} has no levels of effort. Leave it out.`);
  }

  /**
   * `directs` makes it an orchestrator, for one project or, if empty, for all, and with `chat` one that is only
   * there to talk to. It can do without a folder. `startedBy`: the agent that wanted it, if it was not the user.
   * `number` and `standIn` come from the plan that it was. `imported`: its prompt, if that came with a campus file.
   */
  async launch(adapterId: string, o: LaunchOptions & { files?: string[]; task?: string; number?: number; standIn?: boolean; project?: string; boardTask?: string; directs?: string; chat?: boolean; startedBy?: string; imported?: string }): Promise<string> {
    if (o.directs !== undefined && !this.info) throw new NotPossible('Orchestrators are not available here.');
    const { task, number, standIn = false, directs = null, chat = false, project = directs === '' ? 'Orchestrator' : directs ?? undefined, name: given, boardTask, startedBy, imported, files, ...options } = { ...o, cwd: this.folder(o.cwd || (o.directs === undefined ? '' : this.folderFor(o.directs))) };
    // Before anything starts.
    if (boardTask) this.findTask(options.cwd, boardTask);
    const name = given ?? (directs === null ? undefined : chat ? directs || 'All projects' : 'Orchestrator');
    this.allowed(adapterId, options.approvals);
    if (files?.length) {
      const { text: prompt, images } = await this.files.give(options.prompt ?? '', files, options.cwd);
      Object.assign(options, { prompt, images });
    }
    const a = this.adapter(adapterId), helps = !!this.info && (directs !== null || this.settings.handOver || this.settings.planTasks);
    const { model: _, effort: __, ...plain } = options, begins = await this.begins(a, options);
    // Its tools can call before the launch is over.
    const ticket = randomBytes(24).toString('base64url'), known = Promise.withResolvers<string>();
    if (helps) this.tickets.set(ticket, { directs, chat, key: known.promise });
    // Its card is seen first when all is known about it, and never on a task or in a project that it is not in.
    const release = this.hold(a);
    let nativeId: string;
    try {
      nativeId = await a.launch({ ...plain, ...begins, reads: this.files.folder, ...(helps ? this.extras(ticket, directs, chat) : {}) });
    } catch (e) {
      release();
      this.tickets.delete(ticket);
      this.controls.delete(ticket);
      throw e;
    }
    const key = sessionKey(adapterId, nativeId);
    try {
      this.together(() => {
        if (directs !== null && !this.sessions.has(key)) this.sessions.set(key, { ...newSession(adapterId, nativeId, 'app', Date.now()), directs, chat });
        this.letIn(a, nativeId);
        if (directs !== null || startedBy) this.keep({ ...this.sessions.get(key)!, directs, chat, startedBy: startedBy ?? '' });
        if (directs !== null) {
          this.store.setOrchestrator(key, directs, ticket, chat);
          this.equipped.set(key, ticket);
        }
        known.resolve(key);
        const edit = { ...(name ? { name } : {}), ...(task ? { task } : {}), ...(project !== undefined ? { project } : {}), ...(boardTask ? { boardTask } : {}) };
        if (Object.keys(edit).length || number) this.edit(key, edit, number);
        const original = o.forkOf && this.keyOf(adapterId, o.forkOf);
        if (original && this.sessions.has(original)) this.link(original, key, 'copy');
        const s = this.sessions.get(key)!;
        if (standIn) this.keep({ ...s, renamed: false, standIn });
        // A copy knows what the first one was told.
        const foreign = imported || (original && this.imported.get(original));
        if (foreign) {
          this.store.saveSession(s);
          this.store.setImported(key, foreign);
          this.imported.set(key, foreign);
        }
        const begins = o.prompt?.trim().split('\n')[0] || (files?.[0] && path.basename(files[0]));
        if (!standIn && !s.name && begins) this.keep({ ...s, name: begins.slice(0, 80), standIn: true });
      });
    } finally {
      release();
    }
    return key;
  }

  /** The conversation of the user with a project as a whole, or with all of them (''). One marked as done is over. */
  private chatOf(project: string): Session | undefined {
    return [...this.sessions.values()].filter((s) => s.chat && s.directs === project && s.taskState !== 'done').sort((a, b) => b.createdAt - a.createdAt)[0];
  }
  /** Says something in that conversation. It begins with the first message, with this agent. With `model`, it goes on with that one from here. */
  async ask(project: string, text: string, adapterId: string, confirmed = false, model = '', more: More = {}): Promise<string> {
    if (!text.trim() && !more.files?.length) throw new NotPossible('The message is empty.');
    // Two messages in a row must not begin two conversations. So from finding that there is none to noting
    // that one begins, nothing else may run: no `await` in between, not even for something that is there already.
    let key: string | undefined;
    while (!key && this.beginning.has(project)) key = await this.beginning.get(project)!.catch(() => undefined);
    key ??= this.chatOf(project)?.key;
    if (key) {
      await this.send(key, text, confirmed, model, more);
      return key;
    }
    if (clears(text)) throw new NotPossible(nothingSaid);
    const start = this.launch(adapterId, { cwd: '', directs: project, chat: true, prompt: text, ...(model ? { model } : {}), ...more });
    this.beginning.set(project, start);
    try {
      return await start;
    } finally {
      this.beginning.delete(project);
    }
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
    if (s.earlier.at(-1)?.unused) {
      this.changing.add(key);
      return this.beginAgain(key).finally(() => this.changing.delete(key));
    }
    await a.attach(s.nativeId, { confirmed, ...this.resuming(s, a) });
  }
  /** What a process is given that goes on with a conversation. */
  private resuming(s: Session, a: ProviderAdapter) {
    return { ...(s.cwd ? { cwd: s.cwd } : {}), ...(a.setApprovals && s.approvals !== 'unknown' ? { approvals: s.approvals === 'user' ? 'ask' as const : 'automatic' as const } : {}), ...(s.effort ? { effort: s.effort } : {}), ...this.toolsOf(s) };
  }
  private toolsOf(s: Session): Extras {
    const reads = this.files.folder;
    if (!this.info || (s.directs === null && !this.settings.handOver && !this.settings.planTasks)) return { reads };
    let ticket = this.equipped.get(s.key);
    // It counts as its tools once they have called: a session that runs already does not get them.
    if (!ticket && s.directs === null) this.tickets.set((ticket = randomBytes(24).toString('base64url')), { directs: null, chat: false, key: Promise.resolve(s.key) });
    return { reads, ...(ticket ? this.extras(ticket, s.directs, s.chat) : {}) };
  }
  private settled(key: string) {
    if (this.changing.has(key)) throw new NotPossible('Its agent is being changed. Try again in a moment.');
  }
  async release(key: string) {
    const { s, a } = this.get(key);
    await a.release(s.nativeId);
  }

  /** Sends a prompt, resuming the session first if needed. With `model`, it goes on with that one from here. */
  async send(key: string, text: string, confirmed = false, model = '', more: More = {}) {
    const { cwd } = this.get(key).s, files = !!more.files?.length;
    if (!text.trim() && !files) throw new NotPossible('The prompt is empty.');
    if (clears(text) && !files) return this.clear(key, confirmed);
    // Making images smaller takes a moment, and the card can change its agent in it.
    const given = files ? await this.files.give(text, more.files, cwd) : { text, images: [] }, { s, a } = this.get(key);
    this.settled(key);
    this.settable(a, model, more);
    if (!a.capabilities(s.nativeId).send.ok) {
      // Its provider has deleted the conversation, so it goes on in a new one that is told what was said.
      if (!s.earlier.at(-1)?.unused && await this.copies.alone(a, s)) {
        this.settled(key);
        this.changing.add(key);
        return this.tellTo(key, a, a, given, model || (a.setModel ? s.model : ''), a.setEffort ? { effort: more.effort || s.effort } : {}).finally(() => this.changing.delete(key));
      }
      await this.attach(key, confirmed);
    }
    // After its context was cleared, it can have become another conversation just now.
    const { nativeId } = this.sessions.get(key)!;
    await this.choose(a, nativeId, model, more);
    // An orchestrator that waits for others should hear the user first.
    const ticket = s.directs === null ? undefined : this.equipped.get(key);
    if (ticket) void this.controls.get(ticket)?.then((c) => c instanceof Control && c.nudge());
    await a.send(nativeId, given.text, given.images);
    this.used(key);
  }

  /** Refuses what this agent has no setting for, before anything happens. */
  private settable(a: ProviderAdapter, model: string, { effort }: More) {
    if (model && !a.setModel) throw new NotPossible(ownModel);
    if (effort && !a.setEffort) throw new NotPossible(ownEffort);
  }
  /** The model comes first: which levels there are depends on it. */
  private async choose(a: ProviderAdapter, nativeId: string, model: string, { effort }: More) {
    if (model) await a.setModel?.(nativeId, model);
    if (effort) await a.setEffort?.(nativeId, effort);
  }

  // --- another agent for the same conversation ----------------------------

  /**
   * Another agent goes on with this conversation: another account of the same provider, which
   * gets all of it, or one of another kind, which is told what was said. The card stays what it
   * was, with its name, task, place and lines. If it does not work out, everything is as before.
   * Without `model`, it is the usual one of that agent.
   */
  async continueWith(key: string, adapterId: string, text: string, model = '', more: More = {}) {
    const { s, a: from } = this.get(key), to = this.adapter(adapterId), health = this.health.get(to.id);
    if (!text.trim() && !more.files?.length) throw new NotPossible('The prompt is empty.');
    if (to === from) throw new NotPossible('This agent has the conversation already.');
    if (!health?.ok) throw new NotPossible(`This agent is not available${health?.note ? `: ${health.note}` : '.'}`);
    if (!s.cwd) throw new NotPossible('The folder of this conversation is not known.');
    this.folder(s.cwd);
    if (!s.attached && atWork(s)) throw new NotPossible('It is at work in another program. Stop it there first, or wait until it has finished.');
    this.settled(key);
    this.changing.add(key);
    try {
      const prompt = await this.files.give(text.trim(), more.files, s.cwd);
      if (atWork(s)) await this.halt(s, from);
      if (to.adopt && to.provider === from.provider && !s.earlier.at(-1)?.unused) await this.moveTo(key, from, to, prompt, model, more);
      else await this.tellTo(key, from, to, prompt, model, more);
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
  /** Puts a session of another agent behind the card, or an empty one of the same. Returns how to undo it. */
  private swap(key: string, to: ProviderAdapter, nativeId: string, how: 'whole' | 'told' | 'empty'): () => void {
    const before = this.sessions.get(key)!, at = Date.now(), { adapterId, nativeId: old } = before, whole = how === 'whole', empty = how === 'empty';
    const next = applyEvent(before, { kind: 'connection', connection: 'stored', nativeId: old, at });
    const show = (s: Session) => {
      this.sessions.set(key, s);
      this.sortOut();
      this.recent.delete(key);
      this.keep(s);
    };
    // The new one would name it after its first prompt, which is not what the conversation is about.
    const left: Before = { adapterId, nativeId: old, until: at, whole, ...(empty ? { cleared: true, unused: true } : {}) };
    // In an empty one that was never used nobody said anything, so it is only exchanged.
    const last = before.earlier.at(-1), earlier = last?.unused ? [...before.earlier.slice(0, -1), empty ? last : withoutUnused(last)] : [...before.earlier, left];
    show({
      ...next, adapterId: to.id, nativeId, model: empty ? before.model : '', effort: whole || empty ? before.effort : '', earlier, ...(whole || !before.name ? {} : { renamed: true }),
      // What it came to is still so. What it planned and asked, it has forgotten.
      ...(empty ? { plan: [], question: null, lastTurn: before.lastTurn?.outcome === 'completed' ? before.lastTurn : null } : {}),
    });
    return () => show(before);
  }
  private async moveTo(key: string, from: ProviderAdapter, to: ProviderAdapter, prompt: Prompt, model: string, more: More) {
    const { nativeId, attached } = this.sessions.get(key)!, other = this.keyOf(to.id, nativeId);
    if (other !== key && this.sessions.has(other)) throw new NotPossible('This account has a card of its own for this conversation. Go on there, or remove that one from the list first.');
    if (attached) await from.release(nativeId);
    await to.adopt!(nativeId, from);
    const undo = this.swap(key, to, nativeId, 'whole');
    try {
      const s = this.sessions.get(key)!, level = s.effort || more.effort ? undefined : (await this.begins(to, { model: model || s.model })).effort;
      await to.attach(nativeId, { ...this.resuming(s, to), ...(level ? { effort: level } : {}) });
      await this.choose(to, nativeId, model, more);
      await to.send(nativeId, prompt.text, prompt.images);
    } catch (e) {
      await to.release(nativeId).catch(() => {});
      undo();
      throw e;
    }
  }
  private async tellTo(key: string, from: ProviderAdapter, to: ProviderAdapter, prompt: Prompt, model: string, more: More) {
    const items = await this.history(key, 1000, 'known'), s = this.sessions.get(key)!, since = s.earlier.slice(s.earlier.findLastIndex((b) => b.cleared) + 1), was = [...new Set([...since.map((b) => b.adapterId), s.adapterId])].join(', ');
    const release = this.hold(to);
    let nativeId = '', undo = () => {};
    try {
      // Where the user decided about every step, they still do.
      // Another agent starts like any new one. The same one goes on as it was.
      const as = { ...(model ? { model } : {}), ...(more.effort ? { effort: more.effort } : {}) };
      nativeId = await to.launch({ cwd: s.cwd, ...(from === to ? as : await this.begins(to, as)), approvals: s.approvals === 'user' && (to.canAsk ?? true) ? 'ask' : 'native', ...this.toolsOf(s) });
      if (s.attached) await from.release(s.nativeId);
      undo = this.swap(key, to, nativeId, 'told');
      this.letIn(to, nativeId);
      await to.send(nativeId, items.length ? withTold(prompt.text, was, retell(items, s.plan)) : prompt.text, prompt.images);
    } catch (e) {
      if (nativeId) await to.release(nativeId).catch(() => {});
      undo();
      throw e;
    } finally {
      release();
    }
  }

  // --- the same agent with an empty context -------------------------------

  /**
   * The agent forgets the conversation. Its card stays what it was, with its name, task, place, lines, model and
   * effort, and what was said can still be read. If it does not work out, everything is as before.
   */
  async clear(key: string, confirmed = false) {
    const { s, a } = this.get(key);
    if (!s.cwd) throw new NotPossible('The folder of this conversation is not known.');
    this.folder(s.cwd);
    if (s.earlier.at(-1)?.unused || (!s.prompt && !s.lastTurn && !atWork(s))) throw new NotPossible(nothingSaid);
    if (!s.attached && atWork(s)) throw new NotPossible('It is at work in another program. Stop it there first, or wait until it has finished.');
    this.settled(key);
    if (!confirmed) throw new NeedsConfirmation(clearing(s));
    this.changing.add(key);
    try {
      if (atWork(s)) await this.halt(s, a);
      await this.beginAgain(key);
      for (const i of [...this.inbox.values()]) if (i.sessionKey === key && i.kind !== 'finished') this.close(i.key, 'cleared');
    } finally {
      this.changing.delete(key);
    }
  }
  /** An empty conversation of the same agent takes the place of the one that it has. */
  private async beginAgain(key: string) {
    const { s, a } = this.get(key), release = this.hold(a);
    let nativeId = '', undo = () => {};
    try {
      const approvals = s.approvals === 'automatic' && a.setApprovals ? 'automatic' : s.approvals === 'user' && (a.canAsk ?? true) ? 'ask' : 'native';
      nativeId = await a.launch({ cwd: this.folder(s.cwd), ...(s.model && a.setModel ? { model: s.model } : {}), ...(s.effort && a.setEffort ? { effort: s.effort } : {}), approvals, ...this.toolsOf(s) });
      if (this.sessions.get(key)!.attached) await a.release(s.nativeId);
      undo = this.swap(key, a, nativeId, 'empty');
      this.letIn(a, nativeId);
    } catch (e) {
      if (nativeId) await a.release(nativeId).catch(() => {});
      undo();
      throw e;
    } finally {
      release();
    }
  }
  /** Something was said since its context was cleared, so from now on the provider has it. */
  private used(key: string) {
    const s = this.sessions.get(key), last = s?.earlier.at(-1);
    if (last?.unused) this.keep({ ...s!, earlier: [...s!.earlier.slice(0, -1), withoutUnused(last)] });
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
  /** Another level of reasoning without a prompt, also while it works. One that is not attached gets it with its next prompt instead. */
  async setEffort(key: string, effort: string) {
    if (!effort.trim()) throw new NotPossible('Say which effort.');
    const { s, a } = this.get(key), can = a.capabilities(s.nativeId).send;
    this.settled(key);
    this.settable(a, '', { effort });
    if (!can.ok) throw new NotPossible(can.why);
    await this.choose(a, s.nativeId, '', { effort });
  }
  /** What can be typed to an agent that is here, or to one that would start in a folder. */
  async commands(of: { key: string } | { adapter: string; cwd: string }): Promise<Command[]> {
    if ('adapter' in of) return (await this.adapter(of.adapter).commands?.({ cwd: this.folder(of.cwd) })) ?? [];
    const { s, a } = this.get(of.key);
    const own = (await a.commands?.({ cwd: this.folder(s.cwd), nativeId: s.nativeId })) ?? [];
    return [...own.filter((c) => !clears(c.name)), { name: '/clear', about: 'Forget the conversation and start again with an empty context', also: ['/new', '/reset'] }];
  }
  /** The models of an agent that is here, or of one that would start. */
  async models(of: { key: string } | { adapter: string }): Promise<ModelChoice[]> {
    if ('adapter' in of) return (await this.adapter(of.adapter).models?.()) ?? [];
    const { s, a } = this.get(of.key);
    return (await a.models?.({ nativeId: s.nativeId })) ?? [];
  }
  async interrupt(key: string) {
    const { s, a } = this.get(key);
    await a.interrupt(s.nativeId);
  }
  /** `how`: with a mark where the context was cleared, for the page, or only what the agent has not forgotten. */
  async history(key: string, limit = 100, how: 'all' | 'marked' | 'known' = 'all') {
    const { s, a } = this.get(key);
    // Read at least as much as is held here, or older items would look like gaps.
    const stored = s.earlier.at(-1)?.unused ? [] : await this.copies.read(a, s.nativeId, { limit: Math.max(limit, 100), cwd: s.cwd });
    let all = fillGaps(stored, this.recent.get(key) ?? []).slice(-limit);
    // What was said with agents before, unless the one after them has it in its own conversation.
    for (const b of s.earlier.toReversed()) {
      if (b.whole || all.length >= limit) continue;
      if (b.cleared && how === 'known') break;
      if (b.cleared && how === 'marked') all.unshift({ id: `cut:${b.nativeId}`, role: 'agent', text: '', at: b.until, cut: true });
      const before = this.adapters.get(b.adapterId), items = before && await this.copies.read(before, b.nativeId, { limit: limit - all.length, cwd: s.cwd }).catch(() => []);
      // Ids are only unique within one conversation.
      all = [...(items ?? []).map((i) => ({ ...i, id: `${b.nativeId}:${i.id}` })), ...all];
    }
    return all;
  }
  /** An image that stands in the conversation of an agent, by its item and its place there. */
  async image(key: string, item: string, n: number): Promise<Picture | null> {
    const { s, a } = this.get(key);
    // Those of agents before it have the name of their conversation in front (see `history`).
    const b = s.earlier.find((x) => item.startsWith(`${x.nativeId}:`)), from = b ? this.adapters.get(b.adapterId) : a;
    return (await from?.image?.(b?.nativeId ?? s.nativeId, { item: b ? item.slice(b.nativeId.length + 1) : item, n, cwd: s.cwd })) ?? null;
  }
  /** The files with instructions for the agents of a project, or only the user's own ones (''). */
  guides(project: string): Promise<GuideList> {
    return this.guidance.list(project && this.folderOf(project));
  }
  saveGuide(project: string, id: string, text: string, was: string): Promise<GuideList> {
    return this.guidance.save((project && this.folderOf(project)) || '', id, text, was);
  }
  /** Files of a folder that go with what was typed so far. */
  filesIn(cwd: string, typed: string): Promise<string[]> {
    return suggest(this.folder(cwd), typed);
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

  /** `number`: the one that it brings along to its new place, where it is free. */
  edit(key: string, { boardTask, at, ...e }: Edit, number?: number) {
    if (this.chain.planned.has(key)) return this.chain.replan(key, { ...(e.name === undefined ? {} : { name: e.name }), ...(e.project === undefined ? {} : { project: e.project }), ...(e.task === undefined ? {} : { task: e.task }), ...(at ? { at } : {}) });
    const { s } = this.get(key), project = e.project ?? s.project;
    // A task belongs to one project, so it stays behind when the agent leaves that.
    const named = e.task !== undefined ? this.taskNamed(project, e.task) : project === s.project ? s.task : '', task = s.directs === null && s.cwd ? this.home(project, named) : named;
    if (boardTask !== undefined) this.setBoardTask(key, boardTask.trim() ? this.findTask(s.cwd, boardTask) : null);
    const moves = project !== s.project || task !== s.task;
    const was = this.layout.get(key), left = this.tasks.get(taskId(s.project, s.task));
    if (moves && at) this.place([{ key, ...at }]); // before it moves, so that it is never seen elsewhere
    // What it is called for short says where it belongs, so it changes with that.
    this.keep({ ...s, ...e, task, number: number ?? (moves ? 0 : s.number), ...(e.name !== undefined ? { renamed: e.name !== '', standIn: false } : {}) });
    if (e.name === '') this.nameAfter(key);
    // It belongs with other cards now, so its old place no longer fits.
    if (moves && !at) this.unplace(key);
    // Nobody is left there: the task itself stays where its last agent was.
    if (moves && left && was && !this.workersOf(left).some((o) => this.layout.has(o.key))) this.saveTask({ ...left, x: was.x, y: was.y });
    if (moves && left) this.dropUnused(left);
    if (e.taskState === 'done') {
      // The user has dealt with how it ended and with what it asked then. If it is held up in its work, that still needs an answer.
      const over: InboxItem['kind'][] = atWork(this.sessions.get(key)!) ? ['finished', 'failed'] : ['finished', 'failed', 'question', 'attention'];
      for (const i of [...this.inbox.values()]) if (i.sessionKey === key && over.includes(i.kind)) this.close(i.key, 'done');
    }
  }

  unplace(key: string) {
    if (!this.layout.delete(key)) return;
    this.store.unplace(key);
    this.tell({ type: 'unplaced', key });
  }

  // --- the campus as a file ----------------------------------------------

  exportCampus(o: CampusExportOptions): Promise<CampusExport> {
    return exportCampus(this, o);
  }
  checkCampus(file: unknown) {
    return check(this, file);
  }
  importCampus(file: unknown, map: CampusMap) {
    return bringIn(this, file, map);
  }

  // --- tasks ------------------------------------------------------------

  saveTask(t: Task) {
    this.saveTasks([t]);
  }
  /** Pages are told of the whole list each time, so several go together: one by one, a thousand would be a thousand lists. */
  saveTasks(all: Task[]) {
    if (!all.length) return;
    this.store.atOnce(() => { for (const t of all) this.store.saveTask(t); });
    for (const t of all) this.tasks.set(taskId(t.project, t.name), t);
    this.tell({ type: 'tasks', tasks: [...this.tasks.values()] });
  }
  /** Makes it if there is none yet. */
  needTask(project: string, name: string) {
    if (name && !this.tasks.has(taskId(project, name))) this.saveTask({ project, name, about: '', prefix: this.prefixFor(project, name), createdAt: Date.now() });
  }
  /** The given task, or else the default one of the project, which is made when something needs it first. */
  home(project: string, given = ''): string {
    if (given) return given;
    const found = [...this.tasks.values()].find((t) => t.project === project && isDefault(t));
    if (found) return found.name;
    let name = defaultTask;
    // From before there was a default one, the user may have a task of this name.
    for (let n = 2; this.tasks.has(taskId(project, this.taskNamed(project, name))); n++) name = `${defaultTask} ${n}`;
    this.saveTask({ project, name, about: '', prefix: defaultPrefix, createdAt: Date.now() });
    return name;
  }
  /** A default task that the user did nothing with goes when its last agent does. It is made again when it is needed. */
  private dropUnused(t: Task) {
    if (isDefault(t) && t.name === defaultTask && !t.about && !this.workersOf(t).length && ![...this.chain.planned.values()].some((p) => p.project === t.project && p.task === t.name)) this.dropTask(t);
  }
  private prefixFor(project: string, name: string): string {
    const own = [...this.tasks.values()].filter((t) => t.project === project).map((t) => t.prefix);
    // Whoever asks for it by its name gets it, and no second one.
    if (name.toLowerCase() === defaultTask.toLowerCase() && !own.includes(defaultPrefix)) return defaultPrefix;
    // The codes on the Kanvas board of the project look the same.
    const boards = new Set([...this.boardTasks].filter(([key]) => this.sessions.get(key)?.project === project).map(([, t]) => t.board));
    const former = this.campus.former(project), again = former.get(name.toLowerCase());
    if (again && !own.includes(again)) return again;
    return suggestPrefix(name, [...own, ...former.values(), ...[...boards].flatMap((b) => this.boards.get(b)?.tasks.map((t) => t.id.split('-')[0]!) ?? [])]);
  }
  /** Never one that is taken. */
  nextNumber({ project, task }: Spot): number {
    const agents = [...[...this.sessions.values()].filter((s) => s.directs === null), ...this.chain.planned.values()].filter((x) => x.project === project && x.task === task);
    return Math.max(0, ...agents.map((x) => x.number)) + 1;
  }
  /** For what is here since before there were codes or default tasks, oldest first. */
  private giveCodes() {
    for (const t of [...this.tasks.values()].sort((a, b) => a.createdAt - b.createdAt)) if (!t.prefix) this.saveTask({ ...t, prefix: this.prefixFor(t.project, t.name) });
    // With their numbers, so that a code which people have seen, such as G-01, stays the same.
    for (const s of this.sessions.values()) if (s.directs === null && s.cwd && !s.task) {
      const next = { ...s, task: this.home(s.project) };
      this.sessions.set(s.key, next);
      this.store.saveSession(next);
    }
    for (const s of [...this.sessions.values()].filter((s) => s.directs === null && s.cwd && !s.number).sort((a, b) => a.createdAt - b.createdAt)) {
      const next = { ...s, number: this.nextNumber(s) };
      this.sessions.set(s.key, next);
      this.store.saveSession(next);
    }
    this.chain.giveNumbers();
  }
  /** Such as UTG-02. */
  codeOf(of: Spot & { number: number }): string {
    return codeOf(of, this.tasks.values());
  }
  /** An agent of this project, started or not, by the code that people use, or by the id that other agents see. */
  cardNamed(project: string, given: string): Session | Planned {
    const id = given.trim(), all = [...[...this.sessions.values()].filter((s) => s.directs === null), ...this.chain.planned.values()].filter((x) => x.project === project);
    const found = all.find((x) => x.key === id || this.codeOf(x) === id.toUpperCase()) ?? (id.length >= 6 ? all.find((x) => x.key.endsWith(id)) : undefined);
    if (!found) throw new NotPossible(`There is no subtask or agent "${given}" in ${project || 'this project'}. Use a code from list_tasks.`);
    return found;
  }
  private dropTask(t: Task) {
    this.tasks.delete(taskId(t.project, t.name));
    this.store.removeTask(t);
    this.dropBrief(taskKey(t.project, t.name));
    this.tell({ type: 'tasks', tasks: [...this.tasks.values()] });
  }
  task(project: string, name: string): Task {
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
    this.saveTask({ project, name: wanted, about: (o.about ?? '').trim(), prefix: this.prefixFor(project, wanted), createdAt: Date.now(), ...o.at });
    return wanted;
  }
  /** Its agents and their places stay as they are. */
  editTask(project: string, from: string, to: string, about?: string): string {
    const old = this.task(project, from), t: Task = about === undefined || about.trim() === old.about ? old : { ...old, about: about.trim(), imported: undefined }, name = to.replace(/\s+/g, ' ').trim(), same = this.taskNamed(project, name);
    if (!name) throw new NotPossible('A task needs a name.');
    if (name === from) {
      if (t.about !== old.about) this.saveTask(t);
      return name;
    }
    if (same !== from && this.tasks.has(taskId(project, same))) throw new NotPossible(`${project || 'This project'} has a task "${same}" already.`);
    const workers = this.workersOf(t);
    // One by one, a page would first see a new task without agents, find a place for it, and move the view there.
    this.together(() => {
      this.saveTask({ ...t, name });
      for (const s of workers) this.keep({ ...s, task: name });
      this.chain.taskRenamed(project, from, name);
      const brief = this.briefs.get(taskKey(project, from));
      if (brief) this.setBrief(taskKey(project, name), brief);
      this.dropTask(t);
    });
    return name;
  }
  /** The task goes, and what has not started in it. Agents that did stay in the project, in the default task. */
  removeTask(project: string, name: string) {
    const t = this.task(project, name);
    if (isDefault(t)) throw new NotPossible(`"${name}" is where agents go that have no other task, so it cannot be removed. You can rename it.`);
    for (const s of this.workersOf(t)) {
      this.unplace(s.key);
      this.keep({ ...s, task: '', number: 0 });
    }
    this.chain.taskRemoved(project, name);
    this.dropTask(t);
  }

  // --- projects ---------------------------------------------------------

  folderState(typed: string): FolderState {
    const folder = untilde(typed.trim());
    return path.isAbsolute(folder) ? folderState(path.resolve(folder)) : 'none';
  }
  /**
   * A folder that is there, or a new one, which is made. It stays on the list until the user takes it off, also
   * without agents. `git`: set that up, if there is nothing in the folder yet.
   */
  async addProject(typed: string, git = true): Promise<string> {
    const full = untilde(typed.trim()), folder = path.resolve(full), name = path.basename(folder);
    if (!path.isAbsolute(full)) throw new NotPossible(`Not a folder: ${typed}`);
    if (!name) throw new NotPossible('Choose a folder on this disk, not the disk itself.');
    // Sessions belong to a project by the name of their folder, so two of the same name could not be told apart.
    const others = [this.projects.get(name)?.folder, ...[...this.sessions.values()].filter((s) => s.directs === null && s.project === name).map((s) => s.cwd)].filter((f): f is string => !!f && isFolder(f));
    if (others.length && !others.some((f) => sameFolder(f, folder))) throw new NotPossible(`There is a project “${name}” already, in ${others[0]}. Projects are told apart by the names of their folders, so this one needs another name.`);
    await prepareFolder(folder, git);
    const p = { name, folder, createdAt: this.projects.get(name)?.createdAt ?? Date.now() };
    this.projects.set(name, p);
    this.store.saveProject(p);
    this.projectsChanged();
    return name;
  }
  /** Only takes it off the list. The folder is not touched, and while agents work there the project is still shown. */
  removeProject(name: string) {
    if (!this.projects.delete(name)) throw new NotPossible(`“${name}” is not a project that you added.`);
    this.store.removeProject(name);
    this.projectsChanged();
  }
  /** Puts projects on the list that come with a campus. Their folders are there. */
  listProjects(all: Project[]) {
    for (const p of all) {
      this.projects.set(p.name, p);
      this.store.saveProject(p);
    }
    this.projectsChanged();
  }
  private projectsChanged() {
    this.tell({ type: 'projects', projects: [...this.projects.values()] });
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
    this.saveTasks(tasks.flatMap(({ project, name, x, y }) => { const t = this.tasks.get(taskId(project, name)); return t ? [{ ...t, x: x!, y: y! }] : []; }));
    // Another page may still show a session that was just removed.
    const known = positions.filter((p) => (this.sessions.has(p.key) || this.chain.planned.has(p.key)) && !(fresh && this.layout.has(p.key)));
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
    this.copies.forget(s);
    this.sortOut();
    this.layout.delete(key);
    this.boardTasks.delete(key);
    this.named.delete(key);
    this.asked.delete(key);
    this.briefs.delete(key);
    this.imported.delete(key);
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
