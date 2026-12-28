// What to show and in which order. No React and no network, so it can be tested.
import type { Command, InboxItem, ModelChoice, Session, Usage } from '@acc/core';
import { codeOf, isDefault } from '@acc/core/codes';
import { finishedAt, stageOf, type Stage } from '@acc/core/finished';
import { usedUp } from '@acc/core/limits';
import type { Abilities, AgentBrief, Board, BoardTask, Brief, Link, Planned, Project, ProjectBrief, Task, TaskRef } from '@acc/daemon/hub';

export type Briefs = Map<string, Brief>;

export interface Item {
  session: Session;
  can: Abilities;
}
/** `good`: finished, and the user has not looked at it yet. */
export type Tone = 'need' | 'work' | 'good' | 'idle' | 'fail' | 'off';
export interface Status {
  tone: Tone;
  label: string;
  time: string;
  /** How we know. */
  why: string;
}

const spelled: Record<string, string> = { opencode: 'OpenCode', gemini: 'Gemini CLI' };
/** `claude-account2` -> `Claude (account2)`. Only Claude has several accounts. */
export function agentName(adapterId: string): string {
  const account = /^claude-(.+)$/.exec(adapterId)?.[1];
  if (account) return `Claude (${account})`;
  return spelled[adapterId] ?? adapterId.charAt(0).toUpperCase() + adapterId.slice(1).replaceAll('-', ' ');
}

export function duration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min`;
  if (s < 86400) return `${Math.floor(s / 3600)} h`;
  const days = Math.floor(s / 86400);
  return `${days} day${days === 1 ? '' : 's'}`;
}

/** How long ago, for a person. */
export const ago = (ms: number) => (ms < 10_000 ? 'just now' : `${duration(ms)} ago`);

export const longDate = (at: number) => new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
/** What happened, latest first, under the names of its days. */
export function byDay<T extends { at: number }>(steps: T[], now: number): { day: string; steps: T[] }[] {
  const days = Map.groupBy(steps, (s) => new Date(s.at).setHours(0, 0, 0, 0)), today = new Date(now).setHours(0, 0, 0, 0), yesterday = new Date(today - 1).setHours(0, 0, 0, 0);
  const year = (at: number) => new Date(at).getFullYear();
  return [...days].map(([at, of]) => ({ day: at === today ? 'Today' : at === yesterday ? 'Yesterday' : new Date(at).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', ...(year(at) === year(now) ? {} : { year: 'numeric' }) }).replace(',', ''), steps: of }));
}

/** An attached agent sends events all the time while it works. Silence is worth showing. */
const quietAfter = 60_000;

export function status(s: Session, now: number): Status {
  const by = `Reported by ${agentName(s.adapterId)}`;
  if (s.connection === 'stored' && s.taskState === 'needs_review') return { tone: 'good', label: s.chat ? 'Answered' : 'Finished', time: ago(now - s.lastEventAt), why: 'It finished its last turn and is not running now' };
  if (s.connection === 'stored') return { tone: 'off', label: 'Not running', time: `last active ${duration(now - s.lastEventAt)} ago`, why: 'No running agent has this conversation open' };
  if (s.connection === 'disconnected') return { tone: 'fail', label: 'Connection lost', time: '', why: s.connectionNote };
  const time = `for ${s.sinceExact ? '' : 'over '}${duration(now - s.since)}`;
  const why = s.sinceExact ? by : `${by}. It was already like this when first seen`;
  switch (s.execution) {
    case 'working': {
      const quiet = now - s.lastEventAt;
      return { tone: 'work', label: 'Working', time: s.attached && quiet > quietAfter ? `nothing new for ${duration(quiet)}` : time, why };
    }
    case 'waiting_permission':
      return { tone: 'need', label: 'Needs permission', time, why };
    case 'waiting_input':
      return s.evidence === 'inferred' ? { tone: 'need', label: 'Asked a question', time, why: 'Worked out from its last message, not reported' } : { tone: 'need', label: 'Needs an answer', time, why };
    case 'idle':
      return s.taskState === 'needs_review' ? { tone: 'good', label: s.chat ? 'Answered' : 'Finished', time: s.sinceExact ? ago(now - s.since) : '', why: s.chat ? why : `${why}. You have not marked its result as done` } : { tone: 'idle', label: 'Idle', time, why };
    case 'failed':
      return { tone: 'fail', label: 'Failed', time, why: s.lastTurn?.error ?? why };
    case 'unknown':
      return { tone: 'off', label: 'State unknown', time: '', why: `${agentName(s.adapterId)} did not report a state` };
  }
}

/** Where an agent belongs, from what needs a person first to what can wait. */
export type Bucket = 'fail' | 'need' | 'work' | 'review' | 'idle' | 'done';
export const buckets: Bucket[] = ['fail', 'need', 'work', 'review', 'idle', 'done'];
export const bucketNames: Record<Bucket, string> = { fail: 'failed', need: 'need you', work: 'working', review: 'finished', idle: 'idle', done: 'done' };
export const bucketTone: Record<Bucket, Tone> = { fail: 'fail', need: 'need', work: 'work', review: 'good', idle: 'idle', done: 'off' };

/** At work, or held up in it. */
export const busy = (s: Session) => s.connection === 'live' && s.execution !== 'idle' && s.execution !== 'unknown';
export function bucket(s: Session): Bucket {
  if (s.taskState === 'done' && !busy(s)) return 'done';
  const { tone } = status(s, 0);
  return tone === 'good' ? 'review' : tone === 'off' ? 'idle' : tone;
}
export const bucketLabel = (b: Bucket, n: number) => `${n} ${b === 'need' && n === 1 ? 'needs you' : bucketNames[b]}`;

const matches = (query: string, ...of: string[]) => { const text = of.join(' ').toLowerCase(); return query.toLowerCase().split(/\s+/).every((w) => text.includes(w)); };
/** `open`: all that is not done. `next`: planned, so there is no agent yet. */
export type Filter = 'open' | 'next' | Exclude<Bucket, 'fail'>;
export function visible(s: Session, filter: Filter, query: string, code = ''): boolean {
  // Without a query everything matches, and this is asked for every session at each change.
  if (filter === 'next' || (query.trim() && !matches(query, code, s.name, s.task, s.project, s.branch, s.prompt, s.activity, agentName(s.adapterId), s.key))) return false;
  const b = bucket(s);
  if (filter === 'done') return b === 'done';
  // Terminals that were closed elsewhere are history, not open work.
  if (b === 'done' || (s.connection === 'stored' && s.origin !== 'app')) return false;
  return filter === 'open' || b === filter || (filter === 'need' && b === 'fail');
}

const noProject = 'No project';
/** A project as it is shown, and as it is stored. */
export const projectOf = (s: { project: string }) => s.project || noProject;
export const storedProject = (shown: string) => (shown === noProject ? '' : shown);
/** It works on something and has a card. The others are there for a project as a whole: */
export const isWorker = (i: Item) => i.session.directs === null;
/** one that directs agents, */
export const isLead = (i: Item) => i.session.directs !== null && !i.session.chat;
/** or one that the user talks to in the message bar. */
export const isChat = (i: Item) => !!i.session.chat;

/** What an agent or a planned one is called for short: the task on its Kanvas board, or the code that the daemon counted out. */
export const shortName = (of: Session | Planned, { tasks, boards, boardTasks }: { tasks: Task[]; boards: Map<string, Board>; boardTasks: Map<string, TaskRef> }): string => onBoard(of.key, boards, boardTasks)?.task.id ?? codeOf(of, tasks);

/** By project, in an order that does not move while agents work. */
export function groups(items: Item[]): { project: string; items: Item[] }[] {
  const by = Map.groupBy(items, (i) => projectOf(i.session));
  return [...by].map(([project, all]) => ({ project, items: all.sort((a, b) => b.session.createdAt - a.session.createdAt || a.session.key.localeCompare(b.session.key)) }))
    .sort((a, b) => a.project.localeCompare(b.project, undefined, { sensitivity: 'base' }));
}

export interface TaskGroup {
  /** Empty for agents whose task is not known here (yet). */
  name: string;
  /** The one for agents that were given no other task. */
  rest?: boolean;
  /** What the codes in it begin with. */
  prefix: string;
  /** What the user wrote about it. */
  about: string;
  items: Item[];
  /** Those that have not started. */
  planned: Planned[];
}
/** Terminals that were closed elsewhere are history, not part of a task's work. */
export const counts = (s: Session) => s.connection !== 'stored' || s.origin === 'app';
/** The work on one task: every agent and every card that has not started, whatever is filtered. `project` as it is stored. */
export function workOn(project: string, name: string, sessions: Iterable<Item>, planned: Iterable<Planned>): { items: Item[]; planned: Planned[]; done: number; total: number } {
  const items = [...sessions].filter((i) => isWorker(i) && i.session.project === project && i.session.task === name && counts(i.session)), later = [...planned].filter((p) => p.project === project && p.task === name);
  return { items, planned: later, done: items.filter((i) => bucket(i.session) === 'done').length, total: items.length + later.length };
}
/** The column of an agent. One that was marked as done but is at work again is not done yet. */
export const columnOf = (s: Session): Stage => { const at = stageOf(s); return at === 'done' && busy(s) ? 'doing' : at; };
/** What dropping a card on another column does, or null if that is not for the user to say: apart from "done", the column follows from the agent. */
export function moveTo(from: Stage, to: Stage, isPlan: boolean): 'start' | 'done' | 'reopen' | null {
  if (from === to) return null;
  if (isPlan) return to === 'doing' ? 'start' : null;
  return to === 'done' ? 'done' : from === 'done' && to === 'review' ? 'reopen' : null;
}
/** Cards in the order of their numbers, so that each stays where it is when its agent starts. In the default task, which only grows, the newest come first. */
export function inOrder(g: Pick<TaskGroup, 'items' | 'planned' | 'rest' | 'name'>): (Item | Planned)[] {
  const all: (Item | Planned)[] = [...g.items, ...g.planned], number = (x: Item | Planned) => ('session' in x ? x.session : x).number;
  return g.rest || !g.name ? all : all.map((x, i) => ({ x, i })).sort((a, b) => number(a.x) - number(b.x) || a.i - b.i).map(({ x }) => x);
}
/** The agents of a project by task, oldest task first and the default one last. `all`: also tasks that nobody works on, unless they are done. */
export function byTask(project: string, items: Item[], tasks: Task[], sessions: Iterable<Item>, all: boolean, plans: Planned[] = [], query = ''): TaskGroup[] {
  const later = plans.filter((p) => projectOf(p) === project).sort((a, b) => a.createdAt - b.createdAt);
  const own = items.filter((i) => isWorker(i) && projectOf(i.session) === project), everyone = [...sessions].filter((i) => isWorker(i) && projectOf(i.session) === project);
  const open = (name: string) => { const on = everyone.filter((i) => i.session.task === name); return !on.length || on.some((i) => i.session.taskState !== 'done'); };
  const named = tasks.filter((t) => projectOf(t) === project).sort((a, b) => Number(isDefault(a)) - Number(isDefault(b)) || a.createdAt - b.createdAt || a.name.localeCompare(b.name)).map((t) => ({ name: t.name, ...(isDefault(t) ? { rest: true } : {}), prefix: t.prefix ?? '', about: t.about ?? '', items: own.filter((i) => i.session.task === t.name), planned: later.filter((p) => p.task === t.name) }));
  const known = new Set(named.map((g) => g.name)), loose = { name: '', prefix: '', about: '', items: own.filter((i) => !known.has(i.session.task)), planned: later.filter((p) => !known.has(p.task)) };
  // Nobody made the default one on purpose, so by itself it is nothing to show.
  const showTask = (g: TaskGroup) => !g.rest && open(g.name) && (!query || matches(query, g.name, g.about));
  return [...named.filter((g) => g.items.length || g.planned.length || (all && showTask(g))), ...(loose.items.length || loose.planned.length ? [loose] : [])]
    .map((g) => ({ ...g, items: g.items.sort((a, b) => b.session.createdAt - a.session.createdAt || a.session.key.localeCompare(b.session.key)) }));
}

export interface ProjectTab {
  name: string;
  /** Agents that are held up, and planned ones that wait for the user. */
  need: number;
  /** Open agents, with the planned ones. */
  open: number;
  /** What matters most there, if it is worth a sign. */
  tone: Tone | null;
}
/** Projects with something open and those that the user added, in an order that does not change by itself. */
export function projectTabs(sessions: Iterable<Item>, tasks: Task[], plans: Planned[] = [], links: Link[] = [], added: Project[] = []): ProjectTab[] {
  const all = [...sessions], open = Map.groupBy(all.filter((i) => isWorker(i) && visible(i.session, 'open', '')), (i) => projectOf(i.session));
  const names = new Set([...added.map((p) => p.name), ...open.keys(), ...plans.map(projectOf)]);
  // Only for the others it takes a closer look whether a task is open there.
  for (const p of new Set(tasks.map(projectOf))) if (!names.has(p) && byTask(p, [], tasks, all, true).length) names.add(p);
  return [...names].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' })).map((name) => {
    const at = (open.get(name) ?? []).map((i) => bucket(i.session)), first = buckets.find((b) => at.includes(b));
    const later = plans.filter((p) => projectOf(p) === name);
    return { name, open: at.length + later.length, need: at.filter((b) => b === 'need' || b === 'fail').length + later.filter((p) => plannedNeeds(p, links)).length, tone: first && first !== 'idle' && first !== 'done' ? bucketTone[first] : null };
  });
}

/** The projects whose name has these words in it: the ones listed already, then those where nothing is open any more. */
export function findProjects(listed: ProjectTab[], sessions: Iterable<Item>, query: string): ProjectTab[] {
  const q = query.trim().toLowerCase();
  if (!q) return listed;
  const others = new Set([...sessions].filter(isWorker).map((i) => projectOf(i.session)).filter((name) => !listed.some((p) => p.name === name)));
  return [...listed, ...[...others].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' })).map((name): ProjectTab => ({ name, need: 0, open: 0, tone: null }))].filter((p) => p.name.toLowerCase().includes(q));
}

/** One folder for each project: the one that the user gave it, or where an agent worked last. Those used last come first. */
export function projectFolders(sessions: Iterable<Item>, added: Project[] = []): { cwd: string; project: string }[] {
  const by = new Map(added.map((p) => [p.name, { cwd: p.folder, project: p.name, at: p.createdAt }]));
  for (const { session: s } of [...sessions].filter(isWorker).sort((x, y) => y.session.lastEventAt - x.session.lastEventAt)) {
    const known = by.get(s.project);
    if (known) known.at = Math.max(known.at, s.lastEventAt);
    else if (s.cwd) by.set(s.project, { cwd: s.cwd, project: s.project, at: s.lastEventAt });
  }
  return [...by.values()].sort((a, b) => b.at - a.at).map(({ cwd, project }) => ({ cwd, project }));
}
/** The folder that holds most of the projects, so a new one probably goes there, too. */
export function usualPlace(folders: { cwd: string }[]): string {
  const by = Map.groupBy(folders.map((f) => f.cwd.slice(0, Math.max(0, f.cwd.lastIndexOf('/')))).filter(Boolean), (p) => p);
  return [...by].sort((a, b) => b[1].length - a[1].length)[0]?.[0] ?? '';
}

/** Agents that are held up come first, longest wait on top. Results follow, newest first. */
export function sortInbox(items: InboxItem[]): { blocking: InboxItem[]; results: InboxItem[] } {
  const isResult = (i: InboxItem) => i.kind === 'finished';
  return {
    blocking: items.filter((i) => !isResult(i)).sort((a, b) => a.openedAt - b.openedAt),
    results: items.filter(isResult).sort((a, b) => b.openedAt - a.openedAt),
  };
}

export interface OnBoard {
  board: Board;
  task: BoardTask;
  /** Tasks it still waits for. */
  waitsFor: BoardTask[];
}
export function onBoard(key: string, boards: Map<string, Board>, boardTasks: Map<string, TaskRef>): OnBoard | null {
  const ref = boardTasks.get(key), board = ref && boards.get(ref.board), task = board?.tasks.find((t) => t.id === ref!.id);
  return board && task ? { board, task, waitsFor: board.tasks.filter((t) => t.state !== 'done' && dependsOn(task, t)) } : null;
}
const dependsOn = (t: BoardTask, other: BoardTask) => t.deps.some((d) => d.toUpperCase() === other.id.toUpperCase());

/** Pairs of agents whose tasks depend directly on each other. Of several on one task, the last one counts. */
export function dependencies(keys: Set<string>, boards: Map<string, Board>, boardTasks: Map<string, TaskRef>): { from: string; to: string; met: boolean }[] {
  const by = new Map<string, { key: string; on: OnBoard }>();
  for (const key of boardTasks.keys()) {
    const on = keys.has(key) ? onBoard(key, boards, boardTasks) : null;
    if (on) by.set(`${on.board.path} ${on.task.id}`, { key, on });
  }
  const all = [...by.values()];
  return all.flatMap((a) => all.filter((b) => a !== b && a.on.board.path === b.on.board.path && dependsOn(b.on.task, a.on.task)).map((b) => ({ from: a.key, to: b.key, met: a.on.task.state === 'done' })));
}

const stateNames: Record<string, string> = { proposed: 'proposed', todo: 'to do', blocked: 'blocked', doing: 'in progress', review: 'in review', done: 'done' };
export const boardState = (state: string) => stateNames[state] ?? state;

export type Compose =
  | { mode: 'send'; label: string; note: string }
  /** Possible after the user accepts `note` by pressing `yes`. */
  | { mode: 'confirm'; label: string; note: string; yes: string }
  | { mode: 'copy'; label: string; note: string }
  /** Not at the moment. A prompt can be written meanwhile. */
  | { mode: 'wait'; label: string; note: string }
  | { mode: 'off'; label: string; note: string };

export function compose({ session: s, can }: Item): Compose {
  if (can.send.ok) {
    return s.execution === 'working' ? { mode: 'send', label: 'Redirect', note: 'It reads this at its next step.' } : { mode: 'send', label: 'Send', note: '' };
  }
  const live = s.connection === 'live';
  if (live && s.attached && !can.attach.ok) return { mode: 'wait', label: 'Send', note: can.send.why };
  if (can.attach.ok && can.attach.confirm) {
    const note = can.attach.confirm;
    return live ? { mode: 'confirm', label: 'Take over and send', note, yes: 'Close it there and send' } : { mode: 'confirm', label: 'Resume and send', note, yes: 'It is closed, resume it' };
  }
  if (can.attach.ok) return { mode: 'send', label: live ? 'Join and send' : 'Resume and send', note: '' };
  return live ? { mode: 'copy', label: 'Send to a copy', note: can.attach.why } : { mode: 'off', label: 'Send', note: can.attach.why };
}

/** The command that is being typed where the cursor stands: `/` only at the very beginning, `$` at the start of any word. */
export function typedCommand(text: string, caret: number): { word: string; from: number } | null {
  const [, space = '', word] = /(^|\s)([/$][^\s/$]*)$/.exec(text.slice(0, caret)) ?? [];
  if (!word) return null;
  const from = caret - word.length;
  // The cursor stands within a longer word, such as a path.
  if (/^\S/.test(text.slice(caret)) || (word[0] === '/' && (from || space))) return null;
  return { word, from };
}
/** Those that begin with it come first, then those with it inside, then those that are about it. */
export function matching(all: Command[], word: string): Command[] {
  const sign = word[0]!, w = word.slice(1).toLowerCase();
  const rank = (c: Command) => {
    const names = [c.name, ...(c.also ?? [])].map((n) => n.slice(1).toLowerCase());
    return names[0] === w ? 0 : names[0]!.startsWith(w) ? 1 : names.some((n) => n.startsWith(w)) ? 2 : names.some((n) => n.includes(w)) ? 3 : w.length > 2 && c.about.toLowerCase().includes(w) ? 4 : 5;
  };
  return all.filter((c) => c.name[0] === sign).map((c) => ({ c, r: rank(c) })).filter((x) => x.r < 5).sort((a, b) => a.r - b.r).map((x) => x.c);
}

// --- models ----------------------------------------------------------------

/** Whether a session that reports this model uses the one from the list. */
export const isModel = (m: ModelChoice, said: string) => m.id === said || m.reported === said;
/** `claude-opus-5-6[1m]` -> `Opus 5.6, 1M`. For while the list is not there. Others are left as they are. */
function plainModel(said: string): string {
  const [, family, major, minor, long] = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?(\[1m\])?$/.exec(said) ?? [];
  return family ? `${family[0]!.toUpperCase()}${family.slice(1)} ${major}${minor ? `.${minor}` : ''}${long ? ', 1M' : ''}` : said;
}
/** What to call the model that a session reports. */
export const modelName = (all: ModelChoice[], said: string) => all.find((m) => isModel(m, said))?.name ?? plainModel(said);
/** The models in the order of the provider, with its earlier ones apart. Without the one in use, if that is named. */
export function modelGroups(all: ModelChoice[], inUse = ''): { now: ModelChoice[]; earlier: ModelChoice[] } {
  const left = all.filter((m) => !inUse || !isModel(m, inUse));
  return { now: left.filter((m) => !m.earlier), earlier: left.filter((m) => m.earlier) };
}

/** An agent that can go on with a conversation in place of the one that has it. */
export interface Successor {
  id: string;
  name: string;
  /** It gets the conversation itself. Otherwise it is told what was said. */
  whole: boolean;
  /** It can be made to ask about every step. */
  canAsk: boolean;
  /** Its own plan is used up, too. */
  spent: boolean;
}
/** Those that are there: first the ones that could start now, and among them other accounts of the same kind, because they lose nothing. */
export function successors(s: Session, adapters: { id: string; provider: string; canAsk: boolean; adopts?: boolean; health: { ok: boolean }; usage?: Usage }[], now: number): Successor[] {
  const own = adapters.find((a) => a.id === s.adapterId);
  return adapters.filter((a) => a !== own && a.health.ok && a.adopts !== undefined)
    .map((a) => ({ id: a.id, name: agentName(a.id), whole: !!a.adopts && a.provider === own?.provider, canAsk: a.canAsk, spent: !!usedUp(a.usage, now) }))
    .sort((a, b) => Number(a.spent) - Number(b.spent) || Number(b.whole) - Number(a.whole));
}
/** What is sent if the user writes nothing. */
export const goOn = 'Go on where this stopped.';
/** What it means to go on with this one, or why that is not possible now. */
export function handing(s: Session, to: Successor): { ok: boolean; note: string } {
  if (s.connection === 'live' && !s.attached && busy(s) && s.evidence === 'observed') return { ok: false, note: 'It is at work in another program. Stop it there first.' };
  return { ok: true, note: [
    to.whole ? 'It gets the whole conversation.' : 'It is told what was said and done so far, as text. Long conversations are shortened.',
    s.attached && busy(s) && s.evidence === 'observed' ? 'What runs now is interrupted.' : '',
    s.approvals === 'user' && !to.canAsk ? 'Its own settings decide when it asks you.' : '',
  ].filter(Boolean).join(' ') };
}

// --- what an agent is about ------------------------------------------------

export const briefOf = (s: Session, briefs: Briefs) => briefs.get(s.key) as Brief<AgentBrief> | undefined;
export const projectBrief = (project: string, briefs: Briefs) => briefs.get(`project:${project}`) as Brief<ProjectBrief> | undefined;
/** Whether the agent went on after its summary was written. */
export const outdated = (s: Session, b: Brief) => s.lastEventAt > b.madeAt;
/** Whether a summary is about the last prompt, so that it can stand on the card in its place. */
export const describes = (s: Session, b: Brief<AgentBrief>) => (b.body.of ? b.body.of.prompt === s.prompt : !outdated(s, b));
/** And about the last answer. */
const covers = (s: Session, b: Brief<AgentBrief>) => describes(s, b) && (!b.body.of || b.body.of.said === s.said);

/** What it is after, in the best words there are: the board's, a summary, or the last prompt. Its task is not among them, because it stands above the cards that share it. */
export function goal(s: Session, on: OnBoard | null, brief: Brief<AgentBrief> | undefined): string {
  return on?.task.title || (brief && describes(s, brief) && brief.body.goal) || s.prompt;
}

const wordsOf = (text: string) => new Set(text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []);
/** Where nobody named the agent, its name is how the prompt begins. Then the prompt itself is the better name. A short one was rather chosen. */
export const begins = (line: string, name: string) => name.length > 30 && line.trim().toLowerCase().startsWith(name.toLowerCase().replace(/(…|\.{3})$/, '').trim());
/** Whether a line says no more than the name above it, so that its room can go to something else. */
export function repeats(line: string, name: string): boolean {
  if (begins(line, name)) return true;
  const said = wordsOf(name), all = [...wordsOf(line)];
  return all.length > 0 && all.filter((w) => said.has(w)).length / all.length > 0.75;
}

const verbs: [RegExp, string][] = [
  [/^(?:Bash|Shell|execute|shell): (.+)/i, 'Runs $1'], [/^(?:Edit|MultiEdit|NotebookEdit|Update)(?::|\b) ?(.+)/, 'Edits $1'], [/^Write: (.+)/, 'Writes $1'], [/^Read(?: file)?: (.+)/i, 'Reads $1'],
  [/^(?:Grep|Glob|WebSearch|Search):? (.+)/, 'Searches for $1'], [/^WebFetch: (.+)/, 'Reads $1'], [/^(?:Task|Agent): (.+)/, 'A helper: $1'], [/^(?:TodoWrite|TaskCreate|TaskUpdate|TaskList)\b.*/, 'Updates its plan'],
  [/^mcp__([^_]+(?:_[^_]+)*)__(\w+).*/, 'Uses $1: $2'],
];
/** A step in words, and with the file instead of its whole path. */
export function plainStep(text: string): string {
  const hit = verbs.find(([re]) => re.test(text));
  return (hit ? text.replace(hit[0], hit[1]) : text).replace(/(^|\s)(?:\/[^\s/]+){2,}\/([^\s/]+)/g, '$1$2').replaceAll('_', (c, at: number, all: string) => (/^Uses /.test(all) ? ' ' : c));
}

/** The one line worth reading now. */
export function news(s: Session, brief: Brief<AgentBrief> | undefined): string {
  const [r] = s.requests;
  if (r) return r.kind === 'question' ? r.questions?.[0]?.text ?? r.title : [r.title, r.command ?? r.files?.join(', ')].filter(Boolean).join(': ');
  if (s.connection === 'disconnected') return s.connectionNote;
  if (s.connection === 'live' && s.execution === 'working') return (brief && describes(s, brief) && brief.body.progress) || plainStep(s.activity);
  if (s.question) return s.question.text;
  if (s.lastTurn?.error) return s.lastTurn.error;
  return (brief && covers(s, brief) && brief.body.progress) || s.said || s.activity;
}

export interface Progress {
  done: number;
  total: number;
  /** The step it is at, if it says so. */
  now: string;
}
export function progress(s: Session): Progress | null {
  if (!s.plan.length) return null;
  const done = s.plan.filter((p) => p.state === 'done').length;
  return { done, total: s.plan.length, now: (s.plan.find((p) => p.state === 'doing') ?? s.plan.find((p) => p.state === 'todo'))?.text ?? '' };
}

/** Counts per bucket, without the empty ones. */
export const split = (all: Session[]): { bucket: Bucket; n: number }[] =>
  buckets.map((b) => ({ bucket: b, n: all.filter((s) => bucket(s) === b).length })).filter((x) => x.n);

// --- writing to several agents ---------------------------------------------

/** A session's key, `project:` and a name, `task:` with a project and a name, `all`, or `chat:` and a project. */
export type Target = string;
export const taskTarget = (project: string, name: string): Target => `task:${project}\n${name}`;
/** The conversation about a project, by its stored name. '' is about all of them. It stands alone, never beside other receivers. */
export const chatTarget = (project: string): Target => `chat:${project}`;
export const chatScope = (to: Target[]): string | null => (to.length === 1 && to[0]!.startsWith('chat:') ? to[0]!.slice(5) : null);
/** The one that is going on. One that was marked as done is over. */
export const chatOf = (project: string, items: Iterable<Item>): Item | undefined =>
  [...items].filter((i) => isChat(i) && i.session.directs === project && i.session.taskState !== 'done').sort((a, b) => b.session.createdAt - a.session.createdAt)[0];
/** Whom a target means, if it is a group. */
export const targetName = (t: Target): string => (t === 'all' ? 'Everyone' : t.startsWith('project:') ? `Everyone in ${t.slice(8)}` : t.startsWith('task:') ? `Everyone on ${t.slice(t.indexOf('\n') + 1)}` : '');
export function receivers(targets: Target[], items: Item[]): Item[] {
  const chosen = new Set(targets);
  // Groups are meant for the workers. An orchestrator is addressed by name.
  return items.filter((i) => chosen.has(i.session.key) || (i.session.directs === null && (chosen.has('all') || chosen.has(`project:${projectOf(i.session)}`) || chosen.has(taskTarget(projectOf(i.session), i.session.task))) && visible(i.session, 'open', '')));
}
export type Delivery = { how: 'send' | 'answer' } | { how: 'no'; why: string; /** The user can still do it from its own panel. */ ask?: true };
/** What happens to a text for this agent. */
export function delivery(item: Item): Delivery {
  const [r] = item.session.requests;
  if (r?.kind === 'question' && r.questions?.length === 1) return { how: 'answer' };
  if (r) return { how: 'no', why: r.kind === 'question' ? 'asks several things at once' : 'waits for your permission' };
  const c = compose(item);
  return c.mode === 'send' ? { how: 'send' } : c.mode === 'confirm' ? { how: 'no', why: 'needs a decision from you first', ask: true } : c.mode === 'copy' ? { how: 'no', why: 'is open in a terminal', ask: true } : { how: 'no', why: c.note.replace(/\.$/, '') };
}

// --- what comes after what ---------------------------------------------------

export const isPlanned = (key: string) => key.startsWith('next/');
/** As in the daemon, so with the stored name of the project. */
export const taskKey = (project: string, name: string) => `task:${project}\n${name}`;
/** The lines that have not taken effect yet. */
export const before = (key: string, links: Link[]) => links.filter((l) => l.kind === 'then' && !l.doneAt && l.to === key);

export interface Ends {
  sessions: Map<string, Item>;
  planned: Map<string, Planned>;
  tasks: Task[];
}
/** One end of a line. */
export interface End {
  key: string;
  name: string;
  /** `finished` as in the daemon. `held`: it needs the user, or failed. */
  state: 'finished' | 'held' | 'open';
  /** The project and the task that something after it belongs to by default. */
  project: string;
  task: string;
  /** Its sessions. A task has several, a planned agent none. */
  sessions: Session[];
}
/** Whether it has finished since the line was drawn. */
const met = (l: Link, e: End) => e.state === 'finished' && (e.sessions.every((s) => s.taskState === 'done') || Math.max(...e.sessions.map((s) => s.lastTurn?.endedAt ?? 0)) > (l.since ?? 0));
export function endOf(key: string, { sessions, planned }: Pick<Ends, 'sessions' | 'planned'>): End | null {
  const of = (all: Session[]): End['state'] => (all.length && all.every((s) => s.taskState === 'done' || finishedAt(s) !== null) ? 'finished' : all.some((s) => ['need', 'fail'].includes(bucket(s))) ? 'held' : 'open');
  if (key.startsWith('task:')) {
    const [project = '', name = ''] = key.slice(5).split('\n'), on = [...sessions.values()].map((i) => i.session).filter((s) => s.directs === null && s.project === project && s.task === name && (s.connection !== 'stored' || s.origin === 'app'));
    const later = [...planned.values()].some((p) => p.project === project && p.task === name);
    return { key, name, state: later && of(on) === 'finished' ? 'open' : of(on), project, task: '', sessions: on };
  }
  const p = planned.get(key), s = sessions.get(key)?.session;
  return p ? { key, name: p.name, state: p.state === 'failed' ? 'held' : 'open', project: p.project, task: p.task, sessions: [] } : s ? { key, name: s.name || 'Untitled', state: of([s]), project: s.project, task: s.task, sessions: [s] } : null;
}

/** It waits for a word from the user. One that has nothing before it just stands there until it is wanted. */
export const plannedNeeds = (p: Planned, links: Link[]) => p.state === 'failed' || (p.state === 'ready' && before(p.key, links).length > 0);

const both = (names: string[]) => (names.length > 2 ? `${names.length} others` : names.join(' and '));
/** Its state in words, and what is to happen. */
export function plannedStatus(p: Planned, links: Link[], ends: Pick<Ends, 'sessions' | 'planned'>): { tone: Tone; label: string } {
  const asked = p.asked && (ends.sessions.get(p.asked.key)?.session.name || 'The agent before it');
  switch (p.state) {
    case 'starting': return { tone: 'work', label: 'Starting' };
    case 'failed': return { tone: 'fail', label: 'Could not start' };
    case 'deciding': return { tone: 'idle', label: `${asked} decides` };
    case 'declined': return { tone: 'idle', label: `${asked} did not start it` };
    case 'ready': if (before(p.key, links).length) return { tone: 'need', label: 'Can start' };
  }
  if (!before(p.key, links).length) return { tone: 'idle', label: 'Not started' };
  const open = before(p.key, links).flatMap((l) => { const e = endOf(l.from, ends); return e && !met(l, e) ? [e] : []; }), held = open.filter((e) => e.state === 'held'), rests = open.length > 0 && open.every((e) => e.state === 'finished');
  return { tone: 'idle', label: held.length ? `Held up by ${both(held.map((e) => e.name))}` : rests ? `Waits for more from ${both(open.map((e) => e.name))}` : open.length ? `Waits for ${both(open.map((e) => e.name))}` : 'Starts next' };
}
/** What happens once those before it have finished. */
export function plannedRule(p: Planned, links: Link[], ends: Pick<Ends, 'sessions' | 'planned'>): string {
  if (p.starts === 'ok') return 'after your OK';
  if (p.starts === 'itself') return 'by itself';
  const from = before(p.key, links).flatMap((l) => endOf(l.from, ends) ?? []);
  return from.length === 1 ? `if ${from[0]!.name} says so` : 'if the agent before it says so';
}
export function visiblePlan(p: Planned, filter: Filter, query: string, links: Link[], code = ''): boolean {
  return (filter === 'open' || filter === 'next' || (filter === 'need' && plannedNeeds(p, links))) && matches(query, code, p.name, p.task, p.project, p.prompt, agentName(p.adapterId));
}
