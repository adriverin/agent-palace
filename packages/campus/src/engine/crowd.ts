// Everybody but the user: who sits at which desk, how it looks, what it does and what is above its head.
import type { AgentView, Mood, Scene } from '../scene/types.ts';
import type { Desk, Point } from '../world/types.ts';
import { doings } from './art/props.ts';
import { hashOf } from './art/pixels.ts';
import { looks, nameOf, type Dress, type Kind, type Pose, type View } from './art/people.ts';
import type { Atlas, Sprite } from './atlas.ts';
import { Batch, clear, plain, shines, tint } from './gl.ts';
import { T, type House, type WorldMap } from './map.ts';

export interface Seat {
  desk: Desk;
  key: string | null;
  house: House;
  view: AgentView | undefined;
  /** The beginning of the names of its drawings. */
  kind: Kind;
  dress: Dress;
  look: number;
  hash: number;
  /** When its mood changed last, in ms. */
  since: number;
  /** Somebody who had not started sat here before, and has now. */
  woke: boolean;
  /** Where the middle of its head is, in pixels of the art. */
  head: Point;
}

/** The colours of the states, as light. */
export const lights: Record<Mood, number> = { need: 0xf08a1d, work: 0x4a8bff, waits: 0x5fb0d0, limit: 0xd64fa6, good: 0x25bf92, fail: 0xe0404a, idle: 0x9a9aa2, off: 0x55555c, planned: 0x9a7bff };
/** From the harness, which can also be one that nobody knew when this was written. */
export function kindOf(harness: string): Exclude<Kind, 'hero'> {
  const h = harness.toLowerCase();
  return h.includes('claude') ? 'claude' : h.includes('codex') || h.includes('openai') ? 'codex' : h.includes('gemini') ? 'gemini' : 'other';
}
/**
 * Which of the looks it has. The same agent always has the same, and others of one unknown harness have caps of one colour.
 * It goes by the code, because that stays when an agent starts, and the key does not.
 */
export function lookOf(a: Pick<AgentView, 'key' | 'code' | 'harness' | 'role'>): { kind: Exclude<Kind, 'hero'>; dress: Dress; look: number } {
  const kind = kindOf(a.harness), dress: Dress = a.role === 'manager' ? 'manager' : a.role === 'guide' ? 'guide' : 'worker', n = looks[dress][kind], h = hashOf(a.code || a.key);
  return { kind, dress, look: kind === 'other' && dress === 'worker' ? (hashOf(a.harness) % 6) * 2 + (h % 2) : h % n };
}

export class Crowd {
  readonly seats: Seat[] = [];
  readonly byKey = new Map<string, Seat>();
  /** Those who have started since the last picture, at the desk where they sat already. */
  woken: Seat[] = [];
  /** For each house, who has something in which row. */
  private rows: Map<number, { desks: Seat[]; people: Seat[] }>[] = [];
  readonly byHouse: Seat[][] = [];
  private readonly atlas: Atlas;
  private readonly known = new Map<string, Sprite>();

  constructor(atlas: Atlas) { this.atlas = atlas; }
  private get(name: string): Sprite {
    let s = this.known.get(name);
    if (!s) this.known.set(name, (s = this.atlas.get(name)));
    return s;
  }
  setMap(map: WorldMap, scene: Scene) {
    const was = new Map(this.byKey), before = new Map(this.seats.map((s) => [s.desk.id, s]));
    this.seats.length = this.byHouse.length = 0;
    this.byKey.clear();
    this.rows = map.houses.map(() => new Map());
    for (const h of map.houses) this.byHouse[h.index] = [];
    map.houses.forEach((house) => {
      for (const desk of house.place.desks) {
        const s: Seat = { desk, key: desk.agent, house, view: undefined, kind: 'other', dress: 'worker', look: 0, hash: hashOf(desk.agent ?? desk.id), since: (desk.agent && was.get(desk.agent)?.since) || -1e9, woke: !!desk.agent && !was.has(desk.agent) && before.get(desk.id)?.view?.mood === 'planned', head: { x: desk.seat.x * T + 8, y: desk.facing === 'up' ? desk.seat.y * T - 1 : desk.seat.y * T + 3 } };
        this.seats.push(s);
        this.byHouse[house.index]!.push(s);
        if (desk.agent) this.byKey.set(desk.agent, s);
        const row = (y: number) => { let r = this.rows[house.index]!.get(y); if (!r) this.rows[house.index]!.set(y, (r = { desks: [], people: [] })); return r; };
        row(desk.at.y).desks.push(s);
        row(desk.seat.y).people.push(s);
      }
    });
    for (const s of this.seats) { const own = was.get(s.key ?? '')?.view; if (own) this.dress(s, own); }
    this.woken = this.seats.filter((s) => s.woke);
    this.setScene(scene, -1e9);
  }
  private dress(s: Seat, a: AgentView) {
    s.view = a;
    Object.assign(s, lookOf(a));
  }
  /** Only those whose view is another object have changed. Gives them. */
  setScene(scene: Scene, now: number): Seat[] {
    const changed: Seat[] = [];
    for (const s of this.seats) {
      const a = s.key ? scene.agents.get(s.key) : undefined;
      if (a === s.view) continue;
      if (a?.mood !== s.view?.mood) s.since = now;
      if (s.view?.mood === 'planned' && a && a.mood !== 'planned') { s.woke = true; this.woken.push(s); }
      if (a) this.dress(s, a); else s.view = undefined;
      changed.push(s);
    }
    return changed;
  }
  /** Whether its picture changes by itself. */
  static moves(s: Seat): boolean { const m = s.view?.mood; return m === 'work' || m === 'need' || m === 'fail'; }

  /** What stands in one row of a house: desks, and those who sit there. `far`: nobody could be made out, so only the desks. */
  drawRow(to: Batch, house: House, row: number, o: { x0: number; x1: number; beat: number; now: number; still: boolean; near: string | null; away: ReadonlySet<string>; far: boolean }) {
    const r = this.rows[house.index]!.get(row);
    if (!r) return;
    for (const s of r.desks) if ((s.desk.at.x + 2) * T > o.x0 && s.desk.at.x * T < o.x1) this.desk(to, s, o.beat, o.still, o.far);
    if (!o.far) for (const s of r.people) if ((s.desk.seat.x + 1) * T + 8 > o.x0 && s.desk.seat.x * T - 8 < o.x1) this.person(to, s, o);
  }

  private desk(to: Batch, s: Seat, beat: number, still: boolean, far: boolean) {
    const { at, seat, facing } = s.desk, x = at.x * T, foot = (at.y + 1) * T, a = s.view, mood = a?.mood, col = seat.x * T + 8, other = (seat.x === at.x ? at.x + 1 : at.x) * T + 8, lit = 0.62;
    to.stand(this.get('desk'), x + 16, foot, clear, lit);
    if (far) return;
    if (a) to.rect(this.get('white'), x + 3, foot - 11, 26, 2, tint(lights[mood!]), 1);
    const f = still ? 0 : (beat + (s.hash & 7)) >> 1 & 1;
    if (facing === 'up') {
      to.stand(this.get('monitor'), col, foot - 12, clear, lit);
      const screen = mood === 'work' ? `doing-${a!.doing && (doings as readonly string[]).includes(a!.doing) ? a!.doing : 'typing'}${f}` : mood === 'need' ? 'screen-need' : mood === 'good' ? 'screen-good' : mood === 'fail' ? 'screen-fail' : mood === 'waits' ? 'screen-waits' : mood === 'limit' ? 'screen-limit' : mood === 'idle' ? 'screen-idle' : '';
      if (screen) {
        const p = this.get(screen);
        to.rect(p, col - 7, foot - 12 - 18 + 3, p.w, p.h, clear, 1);
        to.rect(this.get('glow'), col - 26, foot - 46, 52, 46, tint(lights[mood!], 0.5), 1, shines);
      }
    } else {
      to.stand(this.get('laptop'), col, foot - 12, clear, lit);
      if (a && mood !== 'off' && mood !== 'planned') to.rect(this.get('white'), col - 2, foot - 20, 4, 3, tint(lights[mood!]), 1);
    }
    if (mood === 'planned') to.stand(this.get('plan-card'), other, foot - 10, clear, 0.8);
    else if (a) to.stand(this.get(`small${s.hash % 5}`), other + ((s.hash >> 4) % 5) - 2, foot - 11 + ((s.hash >> 7) % 3), clear, lit);
  }

  static pose(s: Seat, beat: number, now: number, still: boolean): Pose {
    const a = s.view!, f = still ? 0 : (beat + (s.hash & 3)) & 1, slow = still ? 0 : (beat >> 1) + (s.hash & 1) & 1;
    if (a.mood === 'need') return slow ? 'wave1' : 'wave2';
    if (a.mood === 'good') return !still && now - s.since < 2600 && beat & 2 ? 'cheer' : 'sit';
    if (a.mood === 'fail' || a.mood === 'off' || a.mood === 'limit') return 'slump';
    if (a.mood === 'waits') return 'think';
    if (a.mood !== 'work') return 'sit';
    switch (a.doing) {
      case 'reading': case 'running': case 'testing': return (beat + s.hash) % 24 < 3 && !still ? 'think' : 'sit';
      case 'thinking': return 'think';
      case 'planning': case 'searching': return slow ? 'type1' : 'type2';
      default: return f ? 'type1' : 'type2';
    }
  }
  private person(to: Batch, s: Seat, o: { beat: number; now: number; still: boolean; near: string | null; away: ReadonlySet<string> }) {
    const a = s.view, { seat, facing } = s.desk, x = seat.x * T + 8, foot = (seat.y + 1) * T - 1 + (facing === 'down' ? 5 : 0);
    if (!s.key) { to.stand(this.get(facing === 'up' ? 'chair-up' : 'chair-down'), x, foot, clear, 0.6); return; }
    if (!a) return;
    if (o.away.has(s.key)) return void to.stand(this.get(facing === 'up' ? 'chair-up' : 'chair-down'), x, foot, clear, 0.6);
    // Who has not started sits there already, but like a shadow, and does not get up.
    if (a.mood === 'planned') {
      to.stand(this.get(facing === 'up' ? 'chair-up' : 'chair-down'), x, foot, clear, 0.6);
      return void to.stand(this.get(nameOf(s.kind, s.dress, s.look, facing, 'sit')), x, foot, tint(0xc4c8dc, 0.55), 0.6);
    }
    // Who is spoken to gets up and turns around.
    if (o.near === s.key && a.mood !== 'off') {
      to.stand(this.get('shadow'), x - 3, foot - 1);
      return void to.stand(this.get(nameOf(s.kind, s.dress, s.look, 'side', 'stand')), x - 3, foot, clear, 0.75);
    }
    to.stand(this.get(nameOf(s.kind, s.dress, s.look, facing, Crowd.pose(s, o.beat, o.now, o.still))), x, foot, a.mood === 'off' ? tint(0xa9acc0) : clear, 0.75);
    if (a.mood === 'fail' && !o.still) for (let i = 0; i < 2; i++) { const t = ((o.beat + i * 4 + (s.hash & 7)) % 8) / 8; to.stand(this.get('smoke'), x + 9 + Math.sin(t * 6 + i) * 3, s.head.y - 4 - t * 16, tint(0xffffff, 0.75 * (1 - t)), 0.7); }
  }

  /** Which sign it has, and whether it is one that calls the user. */
  static signOf(a: AgentView): { name: string; calls: boolean } | null {
    const calls = (name: string) => ({ name, calls: true }), says = (name: string) => ({ name, calls: false });
    if (a.needs === 'permission') return calls('sign-permission');
    if (a.needs === 'question') return calls('sign-question');
    if (a.needs === 'error' || a.mood === 'fail') return calls('sign-error');
    if (a.needs === 'start') return calls('sign-start');
    if (a.mood === 'need') return calls('sign-permission');
    return a.mood === 'good' ? says('sign-good') : a.mood === 'waits' ? says('sign-waits') : a.mood === 'limit' ? says('sign-limit') : a.mood === 'planned' ? says(a.held ? 'state-waits' : 'state-planned') : null;
  }
  /**
   * What it does, on the floor where it sits, for when nobody can be made out. Each state has another outline. As large as
   * the desks are apart, up to 17 pixels of the screen.
   */
  drawState(to: Batch, s: Seat, zoom: number, beat: number, still: boolean) {
    const a = s.view;
    if (!a) return;
    const { at, seat } = s.desk, calls = a.needs || a.mood === 'need' || a.mood === 'fail', up = calls && !still ? ((beat >> 1) + s.hash) & 1 : 0;
    const p = this.get(a.mood === 'fail' || a.needs === 'error' ? 'state-fail' : a.needs ? 'state-need' : a.mood === 'work' ? `state-work${still ? 0 : (beat + s.hash) & 1}` : `state-${a.held ? 'waits' : a.mood}`);
    const size = Math.min(60 * zoom, 17) * (calls ? 1.25 : 1) / (20 * zoom), x = at.x * T + 16, y = (Math.min(at.y, seat.y) + 1) * T - (up * 2) / zoom;
    if (calls) to.rect(this.get('glow'), x - 40, y - 40, 80, 80, tint(lights[a.mood], 0.55), 1, shines);
    to.rect(p, x - p.ax * size, y - p.ay * size, p.w * size, p.h * size, clear, 1);
  }
  /**
   * Above the head, over everything else, and larger when one is further away. `all`: no name stands beside them that says what they do, so
   * everybody has a sign. Who calls the user has it above the head, and the others on the free half of the desk, so that one still sees them and their screens.
   */
  drawSign(to: Batch, s: Seat, zoom: number, beat: number, now: number, still: boolean, all: boolean, over = false) {
    const a = s.view;
    if (!a) return;
    const age = (now - s.since) / 1000, sign = Crowd.signOf(a), pale = over ? tint(0xffffff, 0.5) : clear;
    if (all && !sign?.calls) {
      const { at, seat } = s.desk, p = this.get(a.mood === 'work' ? `state-work${still ? 0 : (beat + s.hash) & 1}` : `state-${a.held ? 'waits' : a.mood}`), size = Math.max(0.55, 14 / (20 * zoom));
      return to.rect(p, (seat.x === at.x ? at.x + 1 : at.x) * T + 8 - p.ax * size, (at.y + 1) * T - 13 - p.ay * size, p.w * size, p.h * size, pale, 1, plain);
    }
    const x = s.head.x, y = s.head.y - 13 - (s.dress === 'manager' ? 4 : 0);
    if (sign) {
      // Not smaller than 26 pixels of the screen if it calls somebody, and it lands with a little bounce.
      const p = this.get(sign.name), later = a.mood === 'planned' && !sign.calls, up = sign.calls && !still ? ((beat >> 1) + s.hash) & 1 : 0;
      const size = (later ? 0.75 : Math.max(1, (sign.calls ? 26 : 17) / (20 * zoom)) * (sign.name === 'sign-good' ? 0.8 : 1)) * (still || age > 0.45 ? 1 : 0.6 + Math.min(1.25, age * 4) * 0.4 - (age > 0.32 ? (age - 0.32) * 0.75 : 0));
      if (sign.calls) to.rect(this.get('glow'), x - 40, y - 50, 80, 80, tint(lights[a.mood], 0.55), 1, shines);
      // Who has not started has it before the dark screen, so that one still sees who that will be.
      to.rect(p, x - p.ax * size, y - up - p.ay * size + (later ? -2 : 0), p.w * size, p.h * size, pale, 1, plain);
    } else if (a.mood === 'work' && a.doing === 'thinking') to.stand(this.get(`dots${still ? 0 : ((beat >> 1) + s.hash) % 3}`), x + 6, y + 2, clear, 1);
    else if (a.mood === 'off') to.stand(this.get(still ? 'sleep0' : 'sleep1'), x + 9, y + 6, tint(0xffffff, 0.8), 0.8);
  }
  walker(to: Batch, s: Seat, view: View, pose: Pose, x: number, y: number, mirrored: boolean) {
    to.stand(this.get('shadow'), x, y - 1);
    to.stand(this.get(nameOf(s.kind, s.dress, s.look, view, pose)), x, y, clear, 0.5, plain, mirrored);
  }
}
