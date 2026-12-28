// The campus as the daemon keeps it: where each project, task and agent has its place. The daemon decides
// that and not a page, because two pages can be open and would give the same desk away twice.
import { randomUUID } from 'node:crypto';
import { allocate, became, edit, emptyConfig, townId, type CampusConfig, type CampusEdit, type CampusRecord, type Entities } from '@acc/campus/world';
import { isDefault, NotPossible, type Session } from '@acc/core';
import { atWork } from './chain.ts';
import type { Change, Hub } from './hub.ts';
import type { Planned, Store } from './store.ts';

/** Several things often change together, such as a task and its first agent. */
const pause = 40;
/** Has a card on the dashboard. A terminal that was closed elsewhere has none. */
const present = (s: Session) => s.connection !== 'stored' || s.origin === 'app';
const isDone = (s: Session) => s.taskState === 'done' && !atWork(s);

const busy = (s: Session) => atWork(s) || !!s.requests.length || !!s.question || s.execution === 'failed';
const ready = (p: Planned) => p.state === 'failed' || p.state === 'starting' || p.state === 'ready';

export class Campus {
  config: CampusConfig = emptyConfig('');
  private hub: Hub;
  private store: Store;
  private timer: NodeJS.Timeout | undefined;
  private stopped = false;
  /** What matters here about each agent when it was last looked at. An agent that works tells of itself all the time. */
  private seen = new Map<string, string>();

  constructor(hub: Hub, store: Store) {
    this.hub = hub;
    this.store = store;
  }
  load(saved: CampusConfig | null) {
    // The only thing about a campus that is really left to chance.
    this.config = saved ?? emptyConfig(randomUUID().slice(0, 8));
  }
  /** Once it is known which agents there are. */
  begin() {
    this.safely(() => this.look());
    this.hub.listeners.add(this.heard);
  }
  stop() {
    this.stopped = true;
    clearTimeout(this.timer);
    this.hub.listeners.delete(this.heard);
  }

  /** A mistake in the picture must not stop the agents. What did not work is tried again with the next change. */
  private safely(f: () => void) {
    try {
      f();
    } catch (e) {
      console.error(`The campus could not be brought up to date: ${(e as Error).message}`);
    }
  }

  private heard = (c: Change): void => this.safely(() => this.hear(c));
  private hear(c: Change): void {
    switch (c.type) {
      case 'together': return c.changes.forEach(this.heard);
      case 'session': return this.changed(c.session.key, [c.session.project, c.session.task, c.session.directs, present(c.session), isDone(c.session), busy(c.session), !!c.session.cwd]);
      case 'planned': return this.changed(c.planned.key, [c.planned.project, c.planned.task, c.planned.state === 'starting', ready(c.planned)]);
      case 'became':
        this.store.moveRecord(c.from, c.to);
        this.set(became(this.config, c.from, c.to));
        return this.later();
      case 'forgotten': case 'unplanned':
        this.seen.delete(c.key);
        this.store.dropRecord(c.key);
        return this.later();
      case 'tasks': case 'projects': return this.later();
    }
  }
  private changed(key: string, what: unknown[]) {
    const now = JSON.stringify(what);
    if (this.seen.get(key) === now) return;
    this.seen.set(key, now);
    this.later();
  }
  private later() {
    if (this.stopped) return;
    this.timer ??= setTimeout(() => this.safely(() => this.look()), pause);
  }
  /** Finds a place for what has none. */
  look() {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (!this.stopped) this.set(allocate(this.config, this.entities()));
  }
  set(next: CampusConfig) {
    if (next === this.config || JSON.stringify(next) === JSON.stringify(this.config)) return;
    this.store.saveCampus(next);
    this.config = next;
    this.hub.tell({ type: 'campus', campus: next });
  }

  /** What there is, as the dashboard sees it: a project counts as long as that lists it. */
  entities(): Entities {
    const { sessions, tasks, projects, chain } = this.hub, all: Entities = { projects: [], tasks: [], agents: [] }, open = new Map<string, number>();
    const lists = (project: string, at: number) => void open.set(project, Math.min(at, open.get(project) ?? Infinity));
    const spot = (x: Session | Planned) => `${x.project}\n${x.task}\n${x.number}`, starting = new Set([...chain.planned.values()].filter((p) => p.state === 'starting').map(spot));
    const byTask = new Map<string, { here: number; open: number }>(), prefix = (x: Session | Planned) => tasks.get(`${x.project}\n${x.task}`)?.prefix ?? '';
    const on = (x: Session | Planned, isOpen: boolean) => { const id = `${x.project}\n${x.task}`, n = byTask.get(id) ?? { here: 0, open: 0 }; byTask.set(id, { here: n.here + 1, open: n.open + Number(isOpen) }); };
    for (const p of projects.values()) lists(p.name, p.createdAt);
    for (const s of sessions.values()) {
      if (!s.cwd) continue; // nothing is known about it yet
      const done = isDone(s), here = present(s), { key, createdAt } = s;
      if (s.directs !== null) {
        if (here && !done) all.agents.push({ key, project: s.directs || null, prefix: '', createdAt, busy: busy(s), role: s.chat ? 'guide' : 'manager' });
        // A director alone does not put a project in the dashboard sidebar.
        continue;
      }
      // The planned agent that it was is still there for a moment, and has its desk.
      if (!prefix(s) || starting.has(spot(s))) continue;
      if (!here) continue;
      on(s, !done);
      if (!done) {
        all.agents.push({ key, project: s.project, prefix: prefix(s), createdAt, busy: busy(s) });
        lists(s.project, createdAt);
      }
    }
    for (const p of chain.planned.values()) if (prefix(p)) {
      all.agents.push({ key: p.key, project: p.project, prefix: prefix(p), createdAt: p.createdAt, busy: ready(p) });
      on(p, true);
      lists(p.project, p.createdAt);
    }
    for (const t of tasks.values()) if (t.prefix) {
      const n = byTask.get(`${t.project}\n${t.name}`) ?? { here: 0, open: 0 };
      // Nobody made the default one on purpose, so without agents it is nothing to show.
      if (!n.open && (n.here || isDefault(t))) continue;
      all.tasks.push({ project: t.project, prefix: t.prefix, name: t.name, createdAt: t.createdAt });
      if (!isDefault(t)) lists(t.project, t.createdAt);
    }
    all.projects = [...open].map(([name, createdAt]) => ({ name, createdAt }));
    all.agents = all.agents.filter((a) => a.project === null || open.has(a.project));
    return all;
  }

  /** All edits, or none. */
  edit(edits: CampusEdit[]) {
    // A launch followed immediately by a click may beat the delayed update.
    const all = this.entities(), current = allocate(this.config, all);
    this.set(allocate(edit(current, edits), all));
  }
  /** What a snapshot brought along about this agent. To read: it is given to nobody. */
  record(key: string): CampusRecord | null {
    return this.store.record(key);
  }
  /**
   * Codes that people have seen, such as UTG-02, go on meaning the same: the prefix of a task that was removed is
   * only given to one of the same name, which then also gets the old building.
   */
  former(project: string): Map<string, string> {
    return new Map(this.config.buildings.filter((r) => r.prefix && r.town === townId(project)).map((r) => [r.name.toLowerCase(), r.prefix]));
  }
}

/** What the page sends, checked. The edits themselves say whether they are possible. */
export function readEdits(all: unknown): CampusEdit[] {
  if (!Array.isArray(all) || !all.length || all.length > 500) throw new NotPossible('"edits" must be a list of changes.');
  return all.map((e): CampusEdit => {
    const has = (names: string[], kind: string) => names.every((n) => typeof e?.[n] === kind), whole = (v: unknown) => Number.isSafeInteger(v);
    const ok = ({
      rename: () => has(['id', 'name'], 'string'), recolour: () => has(['id'], 'string') && whole(e.hue), style: () => has(['id', 'style'], 'string'), landmark: () => has(['id', 'landmark'], 'string'), motif: () => has(['id', 'motif'], 'string'),
      move: () => has(['id'], 'string') && whole(e.plot?.col) && whole(e.plot?.row), swap: () => has(['id', 'with'], 'string'), scenery: () => has(['id', 'scenery'], 'string'), seat: () => has(['agent', 'desk'], 'string'),
      hide: () => has(['id'], 'string'), show: () => has(['id'], 'string'), reseed: () => e.seed === undefined || has(['seed'], 'string'),
    } satisfies Record<CampusEdit['type'], () => boolean>);
    if (typeof e?.type !== 'string' || !Object.hasOwn(ok, e.type) || !ok[e.type as CampusEdit['type']]()) throw new NotPossible('One of the changes is not valid.');
    return e;
  });
}
