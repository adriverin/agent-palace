import type { ProviderAdapter, Usage } from '@acc/core';

/** How old, in ms, the numbers may get: while someone looks at them, when a page opens, after a turn, and after a failed try. */
export interface Ages { watched: number; opened: number; turn: number; retry: number }
const ages: Ages = { watched: 5 * 60_000, opened: 2 * 60_000, turn: 60_000, retry: 15_000 };

/**
 * What is left of each plan. Some of it comes by itself: Claude and Codex mention their limits
 * with an answer. But a plan is also used in terminals and on other devices, so this asks as
 * well, only as often as someone can see it.
 */
export class Limits {
  readonly usage = new Map<string, Usage>();
  private adapters: ProviderAdapter[];
  private tell: (adapterId: string, usage: Usage) => void;
  private watched: () => boolean;
  private ages: Ages;
  private asking = new Map<string, Promise<void>>();
  private askedAt = new Map<string, number>();
  private timer: NodeJS.Timeout | undefined;
  private stopped = false;

  constructor(adapters: ProviderAdapter[], o: { tell: (adapterId: string, usage: Usage) => void; watched: () => boolean; ages?: Partial<Ages> }) {
    this.adapters = adapters.filter((a) => a.usage);
    this.tell = o.tell;
    this.watched = o.watched;
    this.ages = { ...ages, ...o.ages };
  }
  /** An account that was found while the app runs. */
  add(a: ProviderAdapter) {
    if (a.usage) this.adapters.push(a);
  }
  /** What was known when the app stopped. It has its age with it, and is asked for again as soon as someone looks. */
  load(all: [string, Usage][]) {
    for (const [id, u] of all) if (this.adapters.some((a) => a.id === id)) this.usage.set(id, u);
  }
  start() {
    this.timer = setInterval(() => {
      if (!this.watched()) return;
      const now = Date.now();
      for (const a of this.adapters) {
        // One is full again by now, so the numbers of before say nothing.
        const over = this.usage.get(a.id)?.limits.some((l) => l.resetsAt && l.resetsAt < now && l.resetsAt > (this.askedAt.get(a.id) ?? 0));
        void this.ask(a, over ? 0 : this.ages.watched);
      }
    }, Math.min(30_000, this.ages.watched));
    this.timer.unref();
  }
  stop() {
    this.stopped = true;
    clearInterval(this.timer);
  }

  /** The provider said it by itself. */
  heard(adapterId: string, u: Usage) {
    if (this.stopped) return;
    const { problem: _, at: _at, ...before } = this.usage.get(adapterId) ?? { limits: [], at: 0 };
    this.usage.set(adapterId, u);
    const { at: _now, ...now } = u;
    // It is said with every answer, and mostly the same as before.
    if (JSON.stringify(before) !== JSON.stringify(now)) this.tell(adapterId, u);
  }
  /** Somebody opens the page. They need not wait for it: news follow. */
  opened() {
    for (const a of this.adapters) void this.ask(a, this.ages.opened);
  }
  /** A failure may mean that the plan is used up. */
  turnEnded(adapterId: string, failed: boolean) {
    const a = this.adapters.find((x) => x.id === adapterId);
    if (a) void this.ask(a, failed ? this.ages.retry : this.ages.turn);
  }
  /** The user wants to know now. */
  async refresh() {
    await Promise.all(this.adapters.map((a) => this.ask(a, 0)));
  }

  private ask(a: ProviderAdapter, age: number): Promise<void> {
    const running = this.asking.get(a.id), before = this.usage.get(a.id), since = Date.now() - (this.askedAt.get(a.id) ?? 0);
    if (running) return running;
    // What did not work is tried again sooner.
    if (this.stopped || since < (before?.problem ? Math.min(age, this.ages.retry * 4) : age)) return Promise.resolve();
    this.askedAt.set(a.id, Date.now());
    const now = a.usage!().then(
      (u) => { this.usage.set(a.id, u); },
      // What was known is still the best there is, with its age.
      (e: Error) => { this.usage.set(a.id, { limits: [], at: 0, ...before, problem: e.message.split('\n')[0] || 'It did not say.' }); },
    ).finally(() => {
      this.asking.delete(a.id);
      if (!this.stopped) this.tell(a.id, this.usage.get(a.id)!);
    });
    this.asking.set(a.id, now);
    return now;
  }
}
