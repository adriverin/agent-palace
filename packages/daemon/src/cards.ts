// The two sentences on each card: what the agent was asked, and what it has done or
// is doing. A small model writes them when a prompt comes in, when the agent stops
// and, less and less often, while it works. Until then, and if the user turned this
// off, a card shows the start of the texts themselves.
import { NotPossible, type Session } from '@acc/core';
import type { AgentBrief, Brief } from './briefs.ts';
import type { Hub } from './hub.ts';

/** This much of a prompt and of an answer can be read on a card as it is. */
const fits = { prompt: 70, said: 100 };
/** Nobody waits for a summary of what lies longer than this. */
const fresh = 3 * 24 * 3_600_000;
const atOnce = 2;

export interface Rhythm {
  /** Events come in bursts. */
  delay: number;
  /** While it works: the first time after this, then after as long as it has been at it, but at least every `most`. */
  first: number;
  most: number;
  /** After a failure, such as a plan that is used up. */
  pause: number;
}
export const rhythm: Rhythm = { delay: 1500, first: 45_000, most: 5 * 60_000, pause: 10 * 60_000 };

const isBusy = (s: Session) => s.connection === 'live' && s.execution !== 'idle' && s.execution !== 'unknown' && s.execution !== 'failed';

export class Cards {
  /** Why the last one could not be written. */
  problem = '';
  private hub: Hub;
  private rhythm: Rhythm;
  private due = new Map<string, { at: number; timer: NodeJS.Timeout }>();
  private writing = new Set<string>();
  /** What the last one was written from. */
  private last = new Map<string, NonNullable<AgentBrief['of']> & { activity: string; at: number }>();
  private began = new Map<string, { prompt: string; at: number }>();
  /** By the adapter that writes. */
  private paused = new Map<string, number>();

  constructor(hub: Hub, r: Rhythm) {
    this.hub = hub;
    this.rhythm = r;
  }
  stop() {
    for (const key of [...this.due.keys()]) this.drop(key);
  }
  /** Somebody else writes them now, or with another model, so what went wrong before says nothing any more. */
  tryAgain() {
    this.paused.clear();
    this.lookAtAll();
  }
  lookAtAll() {
    for (const s of this.hub.sessions.values()) this.look(s);
  }

  /** Called whenever anything about a session changes, so it only compares. */
  look(s: Session) {
    const at = this.when(s);
    if (at === null) return this.drop(s.key);
    const next = Math.max(at, Date.now() + this.rhythm.delay), planned = this.due.get(s.key);
    if (planned && planned.at <= next) return;
    this.drop(s.key);
    this.due.set(s.key, { at: next, timer: setTimeout(() => void this.write(s.key), next - Date.now()).unref() });
  }
  private drop(key: string) {
    clearTimeout(this.due.get(key)?.timer);
    this.due.delete(key);
  }

  /** When its card needs a new text, or null if it does not. */
  private when(s: Session): number | null {
    const now = Date.now(), { settings, briefs } = this.hub;
    if (!settings.cardSummaries || s.chat || !s.prompt || !s.cwd || s.taskState === 'done' || (s.connection !== 'live' && s.origin !== 'app') || now - s.lastEventAt > fresh) return null;
    const writer = this.hub.cardWriter(s);
    if (!writer) return null;
    const not = this.paused.get(writer.id) ?? 0, brief = briefs.get(s.key) as Brief<AgentBrief> | undefined, last = this.last.get(s.key);
    // The user can have asked for one meanwhile.
    const of = last && last.at >= (brief?.madeAt ?? 0) ? last : brief?.body.of;
    // A short prompt after others, such as "yes", means nothing by itself.
    const long = !!brief || s.prompt.length > fits.prompt;
    if (isBusy(s)) {
      if (this.began.get(s.key)?.prompt !== s.prompt) this.began.set(s.key, { prompt: s.prompt, at: now });
      if (long && of?.prompt !== s.prompt) return not;
      if (last && last.prompt === s.prompt && last.activity === s.activity && last.said === s.said) return null;
      const { at } = this.began.get(s.key)!, latest = last?.prompt === s.prompt ? Math.max(at, last.at) : at;
      return Math.max(not, latest + Math.min(this.rhythm.most, Math.max(this.rhythm.first, latest - at)));
    }
    if (!long && s.said.length <= fits.said) return null;
    return of && of.prompt === s.prompt && of.said === s.said && !of.busy ? null : not;
  }

  private async write(key: string) {
    this.due.delete(key);
    const s = this.hub.sessions.get(key), at = s ? this.when(s) : null;
    if (!s || at === null || this.writing.has(key)) return; // it looks again when that one is done
    if (at > Date.now() || this.writing.size >= atOnce) return this.look(s);
    const writer = this.hub.cardWriter(s)!;
    this.writing.add(key);
    try {
      await this.hub.summarise({ key });
      this.done(s);
      this.tell('');
    } catch (e) {
      // Nothing to write about. Anything else can be over in a while.
      if (e instanceof NotPossible) this.done(s);
      else {
        this.paused.set(writer.id, Date.now() + this.rhythm.pause);
        this.tell((e as Error).message);
      }
    } finally {
      this.writing.delete(key);
      const now = this.hub.sessions.get(key);
      if (now) this.look(now);
    }
  }
  private done(s: Session) {
    const written = this.hub.briefs.get(s.key)?.body as AgentBrief | undefined;
    this.last.set(s.key, { ...(written?.of ?? of(s)), activity: s.activity, at: Date.now() });
  }
  private tell(problem: string) {
    if (problem === this.problem) return;
    this.problem = problem;
    if (problem) console.error(`Summaries for the cards: ${problem}`);
    this.hub.tell({ type: 'card_problem', problem });
  }
  forget(key: string) {
    this.drop(key);
    for (const m of [this.last, this.began]) m.delete(key);
  }
}

/** What a summary was written from, to see whether it still says how things are. */
export const of = (s: Session): NonNullable<AgentBrief['of']> => ({ prompt: s.prompt, said: s.said, busy: isBusy(s) });
