import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { gunzipSync, gzip } from 'node:zlib';
import type { HistoryItem, ProviderAdapter, Session } from '@acc/core';

const zip = promisify(gzip), day = 24 * 3_600_000;
/** One conversation, as its provider calls it. */
interface Of { adapterId: string; nativeId: string; cwd: string; /** When somebody used it last. */ at: number }

/**
 * Conversations stay with their provider, and mostly for as long as they are wanted. But Claude deletes those that nobody
 * has used for some time, 30 days if the user has not set another. So those of the cards here are copied before that, once
 * half of the time is over. A copy is read only where the provider has nothing any more.
 */
export class Copies {
  /** Null for a database that is not a file. */
  private folder: string | null;
  private adapters: Map<string, ProviderAdapter>;
  private sessions: () => Iterable<Session>;
  private timer: NodeJS.Timeout | undefined;
  private stopped = false;

  constructor(folder: string | null, adapters: Map<string, ProviderAdapter>, sessions: () => Iterable<Session>) {
    this.folder = folder;
    this.adapters = adapters;
    this.sessions = sessions;
  }
  /** Not at once: there is enough to do when the app starts. */
  start() {
    if (this.folder === null || ![...this.adapters.values()].some((a) => a.keepsFor)) return;
    const again = (ms: number) => {
      this.timer = setTimeout(() => void this.look().catch(() => {}).finally(() => { if (!this.stopped) again(6 * 3_600_000); }), ms);
      this.timer.unref();
    };
    again(60_000);
  }
  stop() {
    this.stopped = true;
    clearTimeout(this.timer);
  }
  private file(adapterId: string, nativeId: string) {
    return path.join(this.folder!, `${encodeURIComponent(`${adapterId} ${nativeId}`)}.json.gz`);
  }
  private *all(): Generator<Of> {
    for (const s of this.sessions()) {
      if (s.connection !== 'live') yield { adapterId: s.adapterId, nativeId: s.nativeId, cwd: s.cwd, at: s.lastEventAt };
      // Those of agents that had the card before, unless the next one took all of it along.
      for (const b of s.earlier) if (!b.whole) yield { adapterId: b.adapterId, nativeId: b.nativeId, cwd: s.cwd, at: b.until };
    }
  }

  /** Copies what is due, one after the other, because each may start a process. */
  async look(now = Date.now()) {
    if (this.folder === null) return;
    const days = new Map<string, number>();
    for (const [id, a] of this.adapters) if (a.keepsFor) days.set(id, await a.keepsFor().catch(() => 30));
    for (const c of [...this.all()]) {
      if (this.stopped) return;
      const keeps = days.get(c.adapterId), file = this.file(c.adapterId, c.nativeId);
      if (keeps === undefined || now - c.at < keeps * day / 2 || (fs.statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0) > c.at) continue;
      const items = await this.adapters.get(c.adapterId)!.history(c.nativeId, { limit: 5000, ...(c.cwd ? { cwd: c.cwd } : {}) }).catch(() => []);
      if (!items.length) continue;
      const packed = await zip(JSON.stringify(items));
      fs.mkdirSync(this.folder, { recursive: true, mode: 0o700 });
      // Under another name until it is whole.
      fs.writeFileSync(`${file}.part`, packed, { mode: 0o600, flush: true });
      fs.renameSync(`${file}.part`, file);
    }
  }
  private copy(adapterId: string, nativeId: string): HistoryItem[] {
    if (this.folder === null) return [];
    try {
      return JSON.parse(gunzipSync(fs.readFileSync(this.file(adapterId, nativeId))).toString());
    } catch {
      return []; // there is none, mostly
    }
  }
  /** What the provider has of a conversation, or else the copy. */
  async read(a: ProviderAdapter, nativeId: string, o: { limit: number; cwd: string }): Promise<HistoryItem[]> {
    try {
      const items = await a.history(nativeId, o);
      return items.length ? items : this.copy(a.id, nativeId).slice(-o.limit);
    } catch (e) {
      const items = this.copy(a.id, nativeId).slice(-o.limit);
      if (items.length) return items;
      throw e;
    }
  }
  /** Whether only the copy is left, so that the provider cannot go on with the conversation. */
  async alone(a: ProviderAdapter, { nativeId, cwd }: Session): Promise<boolean> {
    if (!a.keepsFor || !this.copy(a.id, nativeId).length) return false;
    return !(await a.history(nativeId, { limit: 1, cwd }).catch(() => [])).length;
  }
  /** Its card is removed. */
  forget(s: Session) {
    if (this.folder !== null) for (const { adapterId, nativeId } of [s, ...s.earlier]) fs.rmSync(this.file(adapterId, nativeId), { force: true });
  }
}
