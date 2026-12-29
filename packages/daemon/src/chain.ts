// Agents that have not started yet, and who comes after whom. Such an agent is a card
// with a prompt. It starts when the user, an orchestrator or a line says so: when the
// agent at the beginning of a line has finished, the one at its end gets its prompt.
// That one has not started, so it does then, or it runs already. Each line takes effect once.
//
// What has finished is worked out from the state of the agents and not from single
// events, so that nothing is missed while the app is closed.
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { atWork, excerpt, finishedAt, NotPossible, sign, signApp, withPassed, type Passed, type Session } from '@acc/core';
import type { Hub } from './hub.ts';
import type { Link, Planned, Store } from './store.ts';
import { begin } from './unseen.ts';

/** For the parts of the daemon that take it from here. */
export { atWork };

export const taskKey = (project: string, name: string) => `task:${project}\n${name}`;
const readTask = (key: string) => { const m = /^task:([^\n]*)\n([\s\S]+)$/.exec(key); return m && { project: m[1]!, name: m[2]! }; };

/** What the user or an agent says about a planned agent. */
export interface Plan {
  adapter: string;
  prompt: string;
  cwd: string;
  project?: string;
  task?: string;
  name?: string;
  model?: string;
  effort?: string;
  /** Paths of files that go with the prompt. */
  files?: string[];
  approvals?: Planned['approvals'];
  starts?: Planned['starts'];
  passOn?: boolean;
  /** Sessions, planned agents and tasks that it waits for. */
  after?: string[];
  /** Those that have finished already count. Otherwise only what they finish from now on. */
  now?: boolean;
  /** Where its card goes. */
  at?: { x: number; y: number };
}

/** Kept while something is under way, so that it is what remains if the app is stopped just then. */
const cutOff = 'The app was closed while this was under way. It may or may not have happened, so look before you repeat it.';
/** An agent can take this long to say that it works on a prompt. */
const starting = 10_000;
export const firstLine = (prompt: string) => begin(prompt.split('\n')[0]!, 80);
const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max).trimEnd()}\n[shortened]` : s);

/**
 * The links that close a circle: with one of them, something would wait for itself and never start. Without them,
 * nothing does. A task has finished when the agents that are planned on it have, too.
 *
 * This walks from each card to what it waits for, and from there on (a depth-first search). What lies on the way from
 * the start to here is `open`, so a link that leads to something open closes a circle. Each link is looked at once,
 * however many there are. The way is a list and not a function that calls itself: in a line of some thousand cards
 * that would be too deep for JavaScript.
 */
export function circles<L extends Pick<Link, 'from' | 'to'>>(planned: Pick<Planned, 'key' | 'project' | 'task'>[], links: L[]): L[] {
  const cards = new Map(planned.map((p) => [p.key, p.task ? taskKey(p.project, p.task) : ''])), before = Map.groupBy(links, (l) => l.to), on = Map.groupBy(cards.keys(), (key) => cards.get(key)!);
  const looked = new Map<string, number>(), open = new Set<string>(), busy = new Map<string, number>(), closing: L[] = [], way: string[] = [];
  /** `busy`: how many of the agents on a task are open. */
  const count = (key: string, by: number) => { const task = cards.get(key); if (task) busy.set(task, (busy.get(task) ?? 0) + by); };
  const enter = (key: string) => { looked.set(key, 0); open.add(key); count(key, 1); way.push(key); };
  for (const start of cards.keys()) {
    if (!looked.has(start)) enter(start);
    while (way.length) {
      const key = way.at(-1)!, n = looked.get(key)!, link = cards.has(key) ? before.get(key)?.[n] : undefined, next = cards.has(key) ? link?.from : on.get(key)?.[n];
      looked.set(key, n + 1);
      if (next === undefined) {
        way.pop();
        open.delete(key);
        count(key, -1);
      } else if (link && (open.has(next) || busy.get(next))) closing.push(link);
      else if (!looked.has(next)) enter(next);
    }
  }
  return closing;
}
/** The lines between agents, by both of their ends. What leads to an agent is also found without going through all of them: a campus can have thousands. */
export class Lines extends Map<string, Link> {
  /** Made when somebody asks, and again after a change. */
  private byEnd: Map<string, Link[]> | null = null;
  override set(id: string, l: Link) {
    this.byEnd = null;
    return super.set(id, l);
  }
  override delete(id: string) {
    this.byEnd = null;
    return super.delete(id);
  }
  override clear() {
    this.byEnd = null;
    super.clear();
  }
  into(key: string): readonly Link[] {
    this.byEnd ??= Map.groupBy(this.values(), (l) => l.to);
    return this.byEnd.get(key) ?? [];
  }
}

/** Whether something would wait for itself. */
export const loops = (...given: Parameters<typeof circles>) => circles(...given).length > 0;

const isOpen = (l: Link) => l.kind === 'then' && !l.doneAt;

export class Chain {
  readonly planned = new Map<string, Planned>();
  private hub: Hub;
  private store: Store;
  /** An agent often goes on right after it has finished, because something was waiting for it. */
  private settle: number;
  private timer: NodeJS.Timeout | undefined;
  private due = Infinity;
  private stopped = false;
  /** Agents that were just given a prompt. */
  private given = new Map<string, number>();
  private sending = new Set<string>();

  constructor(hub: Hub, store: Store, settle: number) {
    this.hub = hub;
    this.store = store;
    this.settle = settle;
  }
  load(all: Planned[]) {
    for (const p of all) this.planned.set(p.key, p);
  }
  /** For those planned before there were codes or default tasks. */
  giveNumbers() {
    for (const p of [...this.planned.values()].sort((a, b) => a.createdAt - b.createdAt)) if (!p.number || !p.task) {
      const at = { ...p, task: this.hub.home(p.project, p.task) };
      this.keep({ ...at, number: p.number || this.hub.nextNumber(at) });
    }
  }
  private keep(p: Planned) {
    this.planned.set(p.key, p);
    this.store.savePlanned(p);
  }
  /** Once the state of the agents is known. What waits for the user is said again. */
  begin() {
    for (const p of this.planned.values()) {
      if (p.state === 'ready') this.planned.set(p.key, { ...p, state: 'waiting' });
      if (p.state === 'failed') this.announce(this.before(p.key), p.key, `“${p.name}” could not start`, p.error);
    }
    for (const l of this.open()) if (l.error) this.announce([l], l.to, `“${this.nameOf(l.to)}” did not get its prompt`, l.error);
    this.look();
  }
  stop() {
    this.stopped = true;
    clearTimeout(this.timer);
  }

  // --- what there is ----------------------------------------------------

  private open(): Link[] {
    return [...this.hub.links.values()].filter(isOpen);
  }
  before = (key: string) => this.hub.links.into(key).filter(isOpen);
  after = (key: string) => this.open().filter((l) => l.from === key);
  private get(key: string): Planned {
    const p = this.planned.get(key);
    if (!p) throw new NotPossible('This agent is not planned any more.');
    if (p.state === 'starting') throw new NotPossible(`${p.name} is starting.`);
    return p;
  }
  nameOf(key: string): string {
    const task = readTask(key);
    return task ? `the task "${task.name}"` : (this.planned.get(key) ?? this.hub.sessions.get(key))?.name || 'Untitled';
  }
  /** The agents that a line comes from. Those of a task that were closed elsewhere are history. */
  sources(key: string): Session[] {
    const task = readTask(key), s = this.hub.sessions.get(key);
    return task ? [...this.hub.sessions.values()].filter((x) => x.directs === null && x.project === task.project && x.task === task.name && (x.connection !== 'stored' || x.origin === 'app')) : s ? [s] : [];
  }

  /** When the first end of a line finished, or null if it has not since the line was drawn. */
  private endOf(l: Link): number | null {
    const task = readTask(l.from);
    // Someone on the task has yet to begin.
    if (task && [...this.planned.values()].some((p) => p.project === task.project && p.task === task.name)) return null;
    const ends = this.sources(l.from).map((s) => {
      // The user said so.
      if (s.taskState === 'done' && !atWork(s)) return Math.max(l.since ?? 0, s.lastTurn?.endedAt ?? 0) + 1;
      return this.hub.inbox.has(`${s.key}#board`) ? null : finishedAt(s, l.released);
    });
    const last = ends.length && !ends.includes(null) ? Math.max(...ends as number[]) : null;
    return last !== null && last > (l.since ?? 0) ? last : null;
  }

  /** Whether all of these have finished what they were asked. */
  finished = (keys: string[]) => keys.every((from) => this.endOf({ from, to: '', kind: 'then', since: 0 }) !== null);

  // --- moving on --------------------------------------------------------

  /** Looks soon whether something can go on. Cheap to call often. */
  look(after = this.settle) {
    if (this.stopped || (!this.planned.size && !this.open().length)) return;
    const at = Date.now() + after;
    if (at >= this.due) return;
    clearTimeout(this.timer);
    this.due = at;
    this.timer = setTimeout(() => {
      this.due = Infinity;
      this.goOn();
    }, after);
  }
  private goOn() {
    const now = Date.now();
    let again = Infinity;
    /** When the last of them finished, if all have, and stayed so for a moment. */
    const finished = (links: Link[]): number | null => {
      const ends = links.map((l) => this.endOf(l));
      if (ends.includes(null)) return null;
      const last = Math.max(...ends as number[]), wait = Math.min(last, now) + this.settle - now;
      if (wait <= 0) return last;
      again = Math.min(again, wait);
      return null;
    };
    for (const p of [...this.planned.values()]) {
      if (p.state === 'starting' || p.state === 'failed') continue;
      const links = this.before(p.key);
      if (!links.length) {
        if (p.state !== 'declined') this.set(p, { state: 'ready' });
        continue;
      }
      const last = finished(links);
      if (last === null) {
        if (p.state === 'ready') this.set(p, { state: 'waiting' });
      } else if (p.starts === 'itself') void this.start(p.key).catch(() => {}); // it says so itself
      else if (p.starts === 'ok') this.set(p, { state: 'ready' });
      else if (p.state === 'waiting') void this.ask(p, links);
      else if (p.state === 'deciding' && last > (p.asked?.at ?? 0)) this.set(p, { state: 'declined' });
    }
    for (const l of this.open()) {
      const to = this.hub.sessions.get(l.to);
      if (!to || l.error || this.sending.has(l.to) || finished([l]) === null) continue;
      const wait = (this.given.get(to.key) ?? 0) + starting - now;
      if (wait > 0 && !(to.lastTurn && to.lastTurn.endedAt > this.given.get(to.key)!)) again = Math.min(again, wait);
      // It would take the prompt as the answer to its question.
      else if (!atWork(to) && !to.requests.length && !to.question && to.connection !== 'disconnected') void this.deliver(l);
    }
    if (again < Infinity) this.look(again + 5);
  }

  private set(p: Planned, change: Partial<Planned>) {
    const next: Planned = { ...p, error: '', ...change };
    next.number ||= this.hub.nextNumber(next);
    if (JSON.stringify(next) === JSON.stringify(p)) return;
    this.planned.set(p.key, next);
    this.store.savePlanned(next.state === 'starting' ? { ...next, state: 'failed', error: cutOff } : next);
    this.hub.tell({ type: 'planned', planned: next });
    const { state } = next;
    if (state === p.state && state !== 'failed') return;
    this.settled(p.key, state);
    if (state === 'ready') this.announce(this.before(p.key), p.key, `“${p.name}” can start`, excerpt(p.prompt, 300));
    if (state === 'failed') this.announce(this.before(p.key), p.key, `“${p.name}” could not start`, next.error);
  }
  /** Tells the user, next to the agent that came before. What has nothing before it, nobody is waiting for. */
  private announce(links: Link[], to: string, title: string, detail: string) {
    const from = this.lastSource(links);
    if (from) this.hub.open({ key: `${from.key}#next ${to}`, sessionKey: from.key, kind: 'next', title, detail, openedAt: Date.now() });
  }
  /** Closes what the inbox says about something that comes next. */
  private settled(key: string, reason: string) {
    for (const i of [...this.hub.inbox.values()]) if (i.kind === 'next' && i.key.endsWith(` ${key}`)) this.hub.close(i.key, reason);
  }
  private lastSource(links: Link[]): Session | undefined {
    return links.flatMap((l) => this.sources(l.from)).sort((a, b) => (b.lastTurn?.endedAt ?? 0) - (a.lastTurn?.endedAt ?? 0))[0];
  }

  /** Leaves it to the agent before it, if that one can start others. */
  private async ask(p: Planned, links: Link[]) {
    const s = this.lastSource(links.filter((l) => this.sources(l.from).some((x) => this.hub.canStart(x.key))));
    if (!s || !this.hub.canStart(s.key)) return this.set(p, { state: 'ready' });
    this.set(p, { state: 'deciding', asked: { key: s.key, at: Date.now() } });
    this.given.set(s.key, Date.now());
    const text = `You have finished, and the agent "${p.name}" is planned to come after you. The user leaves it to you whether it starts.\n\nIts prompt is:\n${clip(p.prompt, 1500)}\n\nThe user planned it, so it may do what its prompt says, also where you were told not to do that yourself. It cannot see your conversation. Start it, unless what you found means that there is nothing for it to do, or that it should not go on yet: call start_next with the id "${shortId(p.key)}" and a short note with what you did and what it has to know. It starts when you have finished your answer.\nOtherwise do not call anything, and say in a sentence or two why.`;
    await this.hub.send(s.key, signApp(text)).catch(() => { const now = this.planned.get(p.key); if (now?.state === 'deciding') this.set(now, { state: 'ready' }); });
  }

  /** What those before it leave to the next one. */
  private async passed(links: Link[], passOn: boolean): Promise<Passed[]> {
    const all: Passed[] = [];
    for (const l of links) {
      if (l.note) { all.push({ from: this.nameOf(l.from).replaceAll('"', ''), text: clip(l.note, 8000) }); continue; }
      const from = passOn ? this.sources(l.from).filter((s) => finishedAt(s, true) !== null) : [];
      for (const s of from) {
        const said = (await this.hub.history(s.key, 200).catch(() => [])).findLast((i) => i.role === 'agent')?.text || s.said;
        if (said) all.push({ from: s.name || 'Untitled', text: clip(said, from.length > 1 ? 3000 : 8000) });
      }
    }
    return all;
  }

  /**
   * Starts a planned agent, whether or not those before it have finished. `sent`: the prompt as the user saw and
   * sent it. It is theirs then, whoever wrote the card. For one from a campus file this is the only way.
   */
  async start(key: string, sent?: string, files?: string[]): Promise<string> {
    const was = this.get(key), links = this.before(key);
    if (sent !== undefined && !sent.trim()) throw new NotPossible('The prompt is empty.');
    if (sent === undefined && !was.prompt.trim()) throw new NotPossible('This card came without a prompt. Write one first.');
    if (sent === undefined && was.imported) throw new NotPossible('This card came with a campus file, so somebody else may have written its prompt. Open the card, read the prompt, and send it from there.');
    const p = sent === undefined ? was : { ...was, prompt: sent.trim(), ...(files ? { files } : {}), by: '', ...(was.standIn ? { name: firstLine(sent.trim()) } : {}) };
    this.set(p, { state: 'starting' });
    let session: string;
    try {
      // Before it starts: without them it could not do what it is asked.
      if (p.files?.length) await this.hub.files.check(p.files, p.cwd);
      session = await this.hub.launch(p.adapterId, {
        cwd: p.cwd, name: p.name, project: p.project, approvals: p.approvals, startedBy: p.by, ...(p.model ? { model: p.model } : {}), ...(p.effort ? { effort: p.effort } : {}), ...(p.task ? { task: p.task } : {}), number: p.number, ...(p.standIn ? { standIn: true } : {}),
        // In other words than those of the file, it is the user's.
        ...(was.imported && p.prompt === was.prompt ? { imported: p.prompt } : {}),
      });
    } catch (e) {
      this.set(this.planned.get(key)!, { state: 'failed', error: (e as Error).message });
      throw e;
    }
    const by = this.hub.sessions.get(p.by), prompt = withPassed(by ? sign(by.name || 'Untitled', p.prompt, by.directs === null ? 'agent' : 'orchestrator') : p.prompt, await this.passed(links, p.passOn));
    this.became(p, session);
    if (by && by.directs !== null && !this.hub.links.has(`${by.key} ${session}`)) this.hub.link(by.key, session, 'lead');
    this.given.set(session, Date.now());
    await this.hub.send(session, prompt, false, '', p.files ? { files: p.files } : {}).catch((e: Error) => this.hub.open({ key: `${session}#unsent`, sessionKey: session, kind: 'attention', title: 'Started, but did not get its prompt', detail: `${e.message}\n\n${p.prompt}`, openedAt: Date.now() }));
    return session;
  }
  /** The session takes the place of the plan: on the canvas, and in every line. */
  private became(p: Planned, to: string) {
    const links: Link[] = [], now = Date.now(), at = this.hub.layout.get(p.key);
    this.settled(p.key, 'started');
    for (const [id, l] of [...this.hub.links]) {
      if (l.from !== p.key && l.to !== p.key) continue;
      this.hub.links.delete(id);
      this.store.unlink(l.from, l.to);
      const next: Link = l.to === p.key ? { from: l.from, to, kind: 'then', since: l.since ?? 0, doneAt: now } : { ...l, from: to, since: 0 };
      this.hub.links.set(`${next.from} ${next.to}`, next);
      this.store.link(next);
      links.push(next);
    }
    this.planned.delete(p.key);
    this.store.removePlanned(p.key);
    this.hub.layout.delete(p.key);
    if (at) {
      this.hub.layout.set(to, { ...at, key: to });
      this.store.place([{ ...at, key: to }]);
    }
    this.hub.tell({ type: 'became', from: p.key, to, links, ...(at ? { at: { ...at, key: to } } : {}) });
  }

  private put(l: Link) {
    this.hub.links.set(`${l.from} ${l.to}`, l);
    this.store.link(l);
    this.hub.tell({ type: 'linked', link: l });
  }
  /** Gives an agent that runs already its prompt. */
  private async deliver(l: Link) {
    const { error: _, ...open } = l, id = `${l.from} ${l.to}`;
    this.sending.add(l.to);
    this.store.link({ ...l, error: cutOff });
    try {
      const text = withPassed(l.prompt ?? '', await this.passed([l], l.passOn ?? false));
      this.given.set(l.to, Date.now());
      await this.hub.send(l.to, text);
      if (this.hub.links.has(id)) this.put({ from: l.from, to: l.to, kind: 'then', since: l.since ?? 0, doneAt: Date.now() });
      this.settled(l.to, 'sent');
      this.look();
    } catch (e) {
      this.given.delete(l.to);
      if (!this.hub.links.has(id)) return;
      this.put({ ...open, error: (e as Error).message });
      this.announce([l], l.to, `“${this.nameOf(l.to)}” did not get its prompt`, (e as Error).message);
    } finally {
      this.sending.delete(l.to);
    }
  }

  // --- planning ---------------------------------------------------------

  private exists(key: string) {
    const task = readTask(key);
    if (task ? !this.hub.tasks.has(`${task.project}\n${task.name}`) : !this.planned.has(key) && !this.hub.sessions.has(key)) throw new NotPossible('One of the two is not there any more.');
  }
  /** Refuses what would never start. */
  private check(planned: Iterable<Pick<Planned, 'key' | 'project' | 'task'>>, links: Pick<Link, 'from' | 'to'>[]) {
    if (loops([...planned], links)) throw new NotPossible('These would wait for each other, so neither could start.');
  }

  /** `by`: the agent that wants it, if it is not the user. */
  plan(o: Plan, by = ''): string {
    const cwd = this.hub.folder(o.cwd), prompt = o.prompt.trim();
    if (!prompt) throw new NotPossible('An agent that starts later needs its prompt now.');
    this.hub.allowed(o.adapter, o.approvals);
    const project = o.project ?? path.basename(cwd), key = `next/${randomUUID()}`, after = [...new Set(o.after ?? [])];
    for (const a of after) this.exists(a);
    // What an agent plans that began as a card from a campus file is treated like that card, or a file could start agents in two steps.
    const task = this.hub.home(project, this.hub.taskNamed(project, o.task ?? '')), name = o.name?.trim(), foreign = this.hub.imported.has(by);
    const p: Planned = {
      key, adapterId: o.adapter, cwd, project, task, number: 0, name: name ?? firstLine(prompt), ...(name ? {} : { standIn: true }), prompt, ...(o.files?.length ? { files: o.files } : {}), model: o.model?.trim() ?? '', effort: o.effort ?? '', approvals: o.approvals ?? 'native',
      starts: foreign ? 'ok' : o.starts ?? 'itself', ...(foreign ? { imported: true } : {}), passOn: o.passOn ?? true, createdAt: Date.now(), by, state: 'waiting', error: '',
    };
    const links = after.map((from): Link => ({ from, to: key, kind: 'then', since: o.now ? 0 : Date.now() }));
    this.check([...this.planned.values(), p], [...this.open(), ...links]);
    this.hub.needTask(project, p.task);
    p.number = this.hub.nextNumber(p);
    this.keep(p);
    // Its place and its lines first: a page that shows it without them would look for a place itself, and keep that.
    if (o.at) this.hub.place([{ key, ...o.at }]);
    for (const l of links) this.put(l);
    this.hub.tell({ type: 'planned', planned: p });
    this.look(0);
    return key;
  }
  /** Only what is given changes. It is looked at again if what it waits for changes, or what is to happen then. Other words alone start nothing. */
  replan(key: string, { adapter, after, now, at, ...o }: Partial<Plan>) {
    const p = this.get(key), project = o.project ?? p.project, task = this.hub.home(project, o.task !== undefined ? this.hub.taskNamed(project, o.task) : project === p.project ? p.task : ''), moves = project !== p.project || task !== p.task;
    const next: Planned = {
      ...p, ...Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'string' ? v.trim() : v])), adapterId: adapter ?? p.adapterId, project, task, number: moves ? 0 : p.number,
      ...(o.cwd !== undefined ? { cwd: this.hub.folder(o.cwd) } : {}),
    };
    // One from an imported blueprint has none yet, and can still be renamed or moved.
    if (!next.prompt && (p.prompt || o.prompt !== undefined)) throw new NotPossible('An agent that starts later needs its prompt now.');
    // A name that was only how the prompt began follows the prompt.
    next.standIn = !next.name || (!!p.standIn && next.name === p.name);
    if (next.standIn && next.prompt) next.name = firstLine(next.prompt);
    if (adapter !== undefined || o.approvals !== undefined) this.hub.allowed(next.adapterId, next.approvals);
    // The user has said themselves what it is to do or when, so from now on it is theirs.
    if (next.starts !== p.starts || next.prompt !== p.prompt) next.imported = undefined;
    const links = this.before(key), gone = after ? links.filter((l) => !after.includes(l.from)) : [], fresh = (after ?? []).filter((a, i) => after!.indexOf(a) === i && !links.some((l) => l.from === a));
    for (const a of fresh) this.exists(a);
    const added = fresh.map((from): Link => ({ from, to: key, kind: 'then', since: now ? 0 : Date.now() }));
    this.check([...[...this.planned.values()].filter((x) => x.key !== key), next], [...this.open().filter((l) => !gone.includes(l)), ...added]);
    this.hub.needTask(project, next.task);
    if (moves && at) this.hub.place([{ key, ...at }]); // before it moves, so that it is never seen elsewhere
    const again = next.starts !== p.starts || gone.length + added.length > 0;
    this.set(p, again ? { ...next, asked: undefined, state: 'waiting' } : { ...next, error: p.error });
    if (moves && !at) this.hub.unplace(key);
    for (const l of gone) this.drop(l);
    for (const l of added) this.put(l);
    this.look(0);
  }
  /** Cards from somewhere else, with what they wait for. Nothing of it starts: that they are asked first is up to the one who made them. */
  arrive(cards: Planned[], links: Link[]) {
    const waits = new Set(links.map((l) => l.to));
    // What waits for nothing is for the user from the start, so that pages need not be told of each one again.
    for (const p of cards.map((p): Planned => ({ ...p, state: waits.has(p.key) ? 'waiting' : 'ready' }))) {
      this.keep(p);
      this.hub.tell({ type: 'planned', planned: p });
    }
    for (const l of links) this.put(l);
    this.look(0);
  }
  unplan(key: string) {
    this.get(key);
    this.planned.delete(key);
    this.left(key);
    this.settled(key, 'removed');
    this.store.removePlanned(key);
    this.hub.layout.delete(key);
    this.hub.tell({ type: 'unplanned', key });
  }

  /** When `from` has finished, `to` goes on: a planned agent with its own prompt, another one with this one. */
  then(from: string, to: string, o: { prompt?: string; passOn?: boolean; now?: boolean } = {}) {
    this.exists(from);
    this.exists(to);
    if (readTask(to)) throw new NotPossible('A task does not start by itself. Plan an agent on it.');
    const was = this.hub.links.get(`${from} ${to}`), again = was?.kind === 'then' && !was.doneAt ? was : undefined, since = o.now ? 0 : again?.since ?? Date.now();
    if (this.planned.has(to)) {
      const p = this.get(to);
      if (again) throw new NotPossible(`${p.name} waits for this already.`);
      this.check(this.planned.values(), [...this.open(), { from, to }]);
      this.put({ from, to, kind: 'then', since });
      // A line alone starts nothing at once: if there is nothing left to wait for, that is for the user to do.
      const now = p.starts !== 'ok' && this.before(to).every((l) => this.endOf(l) !== null);
      if (p.state !== 'failed') this.set(p, { state: 'waiting', ...(now ? { starts: 'ok' } : {}) });
    } else {
      const s = this.hub.sessions.get(to)!, prompt = o.prompt?.trim() || again?.prompt || '';
      if (from === to || this.sources(from).some((x) => x.key === to)) throw new NotPossible('An agent cannot come after itself.');
      if (!prompt) throw new NotPossible(`Say what ${s.name || 'the agent'} is to do then.`);
      const refusal = this.hub.refusal(s);
      if (refusal) throw new NotPossible(refusal);
      this.settled(to, 'changed');
      this.put({ from, to, kind: 'then', since, prompt, passOn: o.passOn ?? again?.passOn ?? true });
    }
    this.look(0);
  }

  /** An agent gives the word for what comes after it. That still waits for the others, and for the user if they want to decide. */
  release(l: Link, note: string) {
    const p = this.get(l.to);
    this.put({ ...l, released: true, ...(note ? { note } : {}) });
    if (p.starts === 'agent') this.set(p, { starts: 'itself', state: 'waiting' });
    this.look();
  }

  // --- what goes away ---------------------------------------------------

  private drop(l: Link) {
    if (!this.hub.links.delete(`${l.from} ${l.to}`)) return;
    this.store.unlink(l.from, l.to);
    this.hub.tell({ type: 'unlinked', from: l.from, to: l.to });
    if (l.kind === 'then') this.settled(l.to, 'removed');
  }
  /** Takes a line away. If nothing else holds up what comes after it, that is for the user to start: they may have meant to stop it. */
  cut(l: Link) {
    const held = !l.doneAt && this.endOf(l) === null, p = this.planned.get(l.to);
    this.drop(l);
    if (!held || !p || p.state === 'starting') return;
    if (this.before(p.key).every((x) => this.endOf(x) !== null)) this.set(p, { starts: 'ok', state: 'ready' });
    this.look(0);
  }
  /** A session, a planned agent or a task is gone, and with it its lines. */
  left(key: string) {
    for (const l of [...this.hub.links.values()]) if (l.from === key || l.to === key) this.cut(l);
  }
  taskRenamed(project: string, from: string, to: string) {
    for (const l of [...this.hub.links.values()]) if (l.from === taskKey(project, from)) { this.drop(l); this.put({ ...l, from: taskKey(project, to) }); }
    for (const p of [...this.planned.values()]) if (p.project === project && p.task === from) this.set(p, { task: to, error: p.error });
  }
  taskRemoved(project: string, name: string) {
    this.left(taskKey(project, name));
    // What has not started was only there for this task. One that is starting just now is an agent already.
    for (const p of [...this.planned.values()]) if (p.project === project && p.task === name) {
      if (p.state !== 'starting') { this.unplan(p.key); continue; }
      this.hub.unplace(p.key);
      this.set(p, { task: this.hub.home(project), number: 0, error: p.error });
    }
  }
}

/** Long enough to be the only one, short enough for an agent to repeat. */
export const shortId = (key: string) => key.slice(-8);
