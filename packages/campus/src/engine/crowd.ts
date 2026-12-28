// Everybody but the user: who sits at which desk, how it looks, what it does and what is above its head.
import type { AgentView, Counts, Mood, Scene } from '../scene/types.ts';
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
  /** Its index in `rooms` of the map. */
  room: number;
  roomId: string;
  view: AgentView | undefined;
  /** The beginning of the names of its drawings. */
  kind: Kind;
  dress: Dress;
  look: number;
  hash: number;
  /** When its mood changed last, in ms. */
  since: number;
  /** Where the middle of its head is, in pixels of the art. */
  head: Point;
}

/** The colours of the states, as light. */
export const lights: Record<Mood, number> = { need: 0xf08a1d, work: 0x4a8bff, good: 0x25bf92, fail: 0xe0404a, idle: 0x9a9aa2, off: 0x55555c, planned: 0x9a7bff, done: 0x55555c };
/** From the harness, which can also be one that nobody knew when this was written. */
export function kindOf(harness: string): Exclude<Kind, 'hero'> {
  const h = harness.toLowerCase();
  return h.includes('claude') ? 'claude' : h.includes('codex') || h.includes('openai') ? 'codex' : h.includes('gemini') ? 'gemini' : 'other';
}
/** Which of the looks it has. The same agent always has the same, and others of one unknown harness have caps of one colour. */
export function lookOf(a: Pick<AgentView, 'key' | 'harness' | 'role'>): { kind: Exclude<Kind, 'hero'>; dress: Dress; look: number } {
  const kind = kindOf(a.harness), dress: Dress = a.role === 'manager' ? 'manager' : a.role === 'guide' ? 'guide' : 'worker', n = looks[dress][kind], h = hashOf(a.key);
  return { kind, dress, look: kind === 'other' && dress === 'worker' ? (hashOf(a.harness) % 6) * 2 + (h % 2) : h % n };
}

export class Crowd {
  readonly seats: Seat[] = [];
  readonly byKey = new Map<string, Seat>();
  /** For each house, who has something in which row. */
  private rows: Map<number, { desks: Seat[]; people: Seat[] }>[] = [];
  readonly byHouse: Seat[][] = [];
  /** Whether anybody is at work in it, so that its windows are lit. */
  readonly busy: boolean[] = [];
  private readonly atlas: Atlas;
  private readonly known = new Map<string, Sprite>();

  constructor(atlas: Atlas) { this.atlas = atlas; }
  private get(name: string): Sprite {
    let s = this.known.get(name);
    if (!s) this.known.set(name, (s = this.atlas.get(name)));
    return s;
  }
  /** How many sit in one building or room, by mood. */
  count(id: string): Counts {
    const out: Counts = {};
    for (const s of this.seats) if (s.view && (s.house.place.id === id || s.roomId === id)) out[s.view.mood] = (out[s.view.mood] ?? 0) + 1;
    return out;
  }
  setMap(map: WorldMap, scene: Scene) {
    const was = new Map(this.byKey);
    this.seats.length = this.byHouse.length = this.busy.length = 0;
    this.byKey.clear();
    this.rows = map.houses.map(() => new Map());
    for (const h of map.houses) this.byHouse[h.index] = [];
    map.rooms.forEach(({ room, house }, i) => {
      for (const desk of room.desks) {
        const s: Seat = { desk, key: desk.agent, house, room: i, roomId: room.id, view: undefined, kind: 'other', dress: 'worker', look: 0, hash: hashOf(desk.agent ?? desk.id), since: (desk.agent && was.get(desk.agent)?.since) || -1e9, head: { x: desk.seat.x * T + 8, y: desk.facing === 'up' ? desk.seat.y * T - 1 : desk.seat.y * T + 3 } };
        this.seats.push(s);
        this.byHouse[house.index]!.push(s);
        if (desk.agent) this.byKey.set(desk.agent, s);
        const row = (y: number) => { let r = this.rows[house.index]!.get(y); if (!r) this.rows[house.index]!.set(y, (r = { desks: [], people: [] })); return r; };
        row(desk.at.y).desks.push(s);
        row(desk.seat.y).people.push(s);
      }
    });
    for (const s of this.seats) { const own = was.get(s.key ?? '')?.view; if (own) this.dress(s, own); }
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
      if (a) this.dress(s, a); else s.view = undefined;
      changed.push(s);
    }
    if (changed.length || now < 0) for (const [i, l] of this.byHouse.entries()) this.busy[i] = l.some((s) => s.view && (s.view.mood === 'work' || s.view.mood === 'need' || s.view.mood === 'good'));
    return changed;
  }
  /** Whether its picture changes by itself. */
  static moves(s: Seat): boolean { const m = s.view?.mood; return m === 'work' || m === 'need' || m === 'fail'; }

  /** What stands in one row of a house: desks, and those who sit there. */
  drawRow(to: Batch, house: House, row: number, o: { x0: number; x1: number; beat: number; now: number; still: boolean; near: string | null; away: ReadonlySet<string>; alpha: number }) {
    const r = this.rows[house.index]!.get(row);
    if (!r) return;
    for (const s of r.desks) if ((s.desk.at.x + 2) * T > o.x0 && s.desk.at.x * T < o.x1) this.desk(to, s, o.beat, o.still);
    for (const s of r.people) if ((s.desk.seat.x + 1) * T + 8 > o.x0 && s.desk.seat.x * T - 8 < o.x1) this.person(to, s, o);
  }

  private desk(to: Batch, s: Seat, beat: number, still: boolean) {
    const { at, seat, facing } = s.desk, x = at.x * T, foot = (at.y + 1) * T, a = s.view, mood = a?.mood, col = seat.x * T + 8, other = (seat.x === at.x ? at.x + 1 : at.x) * T + 8, lit = 0.62;
    to.stand(this.get('desk'), x + 16, foot, clear, lit);
    if (a) to.rect(this.get('white'), x + 3, foot - 11, 26, 2, tint(lights[mood!]), 1);
    const f = still ? 0 : (beat + (s.hash & 7)) >> 1 & 1;
    if (facing === 'up') {
      to.stand(this.get('monitor'), col, foot - 12, clear, lit);
      const screen = mood === 'work' ? `doing-${a!.doing && (doings as readonly string[]).includes(a!.doing) ? a!.doing : 'typing'}${f}` : mood === 'need' ? 'screen-need' : mood === 'good' ? 'screen-good' : mood === 'fail' ? 'screen-fail' : mood === 'idle' ? 'screen-idle' : '';
      if (screen) {
        const p = this.get(screen);
        to.rect(p, col - 7, foot - 12 - 18 + 3, p.w, p.h, clear, 1);
        to.rect(this.get('glow'), col - 26, foot - 46, 52, 46, tint(lights[mood!], 0.5), 1, shines);
      }
    } else {
      to.stand(this.get('laptop'), col, foot - 12, clear, lit);
      if (a && mood !== 'off' && mood !== 'done' && mood !== 'planned') to.rect(this.get('white'), col - 2, foot - 20, 4, 3, tint(lights[mood!]), 1);
    }
    if (mood === 'planned') to.stand(this.get('plan-card'), other, foot - 10, clear, 0.8);
    else if (mood === 'done') to.stand(this.get('done-flag'), other - 4, foot - 10, clear, 0.8);
    else if (a) to.stand(this.get(`small${s.hash % 5}`), other + ((s.hash >> 4) % 5) - 2, foot - 11 + ((s.hash >> 7) % 3), clear, lit);
  }

  static pose(s: Seat, beat: number, now: number, still: boolean): Pose {
    const a = s.view!, f = still ? 0 : (beat + (s.hash & 3)) & 1, slow = still ? 0 : (beat >> 1) + (s.hash & 1) & 1;
    if (a.mood === 'need') return slow ? 'wave1' : 'wave2';
    if (a.mood === 'good') return !still && now - s.since < 2600 && beat & 2 ? 'cheer' : 'sit';
    if (a.mood === 'fail' || a.mood === 'off') return 'slump';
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
    if (a.mood === 'planned' || a.mood === 'done' || o.away.has(s.key)) return void to.stand(this.get(facing === 'up' ? 'chair-up' : 'chair-down'), x, foot, clear, 0.6);
    // Who is spoken to gets up and turns around.
    if (o.near === s.key && a.mood !== 'off') {
      to.stand(this.get('shadow'), x - 3, foot - 1);
      return void to.stand(this.get(nameOf(s.kind, s.dress, s.look, 'side', 'stand')), x - 3, foot, clear, 0.75);
    }
    to.stand(this.get(nameOf(s.kind, s.dress, s.look, facing, Crowd.pose(s, o.beat, o.now, o.still))), x, foot, a.mood === 'off' ? tint(0xa9acc0) : clear, 0.75);
    if (a.mood === 'fail' && !o.still) for (let i = 0; i < 2; i++) { const t = ((o.beat + i * 4 + (s.hash & 7)) % 8) / 8; to.stand(this.get('smoke'), x + 9 + Math.sin(t * 6 + i) * 3, s.head.y - 4 - t * 16, tint(0xffffff, 0.75 * (1 - t)), 0.7); }
  }

  /** Above the head, over everything else, and larger when one is further away. */
  drawSign(to: Batch, s: Seat, zoom: number, beat: number, now: number, still: boolean, over = false) {
    const a = s.view;
    if (!a) return;
    const age = (now - s.since) / 1000, wanted = a.needs === 'permission' ? 'sign-permission' : a.needs === 'question' ? 'sign-question' : a.needs === 'error' || a.mood === 'fail' ? 'sign-error' : a.needs === 'start' ? 'sign-start' : a.mood === 'need' ? 'sign-permission' : a.mood === 'good' ? 'sign-good' : '';
    const urgent = wanted && a.mood !== 'good';
    // Not smaller than 24 pixels of the screen if it needs somebody, and it lands with a little bounce.
    const size = Math.max(1, (urgent ? 26 : 17) / (20 * zoom)) * (wanted === 'sign-good' ? 0.8 : 1) * (still || age > 0.45 ? 1 : 0.6 + Math.min(1.25, age * 4) * 0.4 - (age > 0.32 ? (age - 0.32) * 0.75 : 0));
    const x = s.head.x, y = s.head.y - 13 - (s.dress === 'manager' ? 4 : 0) + (a.mood === 'planned' ? 10 : 0);
    if (wanted) {
      const p = this.get(wanted), up = urgent && !still ? ((beat >> 1) + s.hash) & 1 : 0;
      if (urgent) to.rect(this.get('glow'), x - 40, y - 50, 80, 80, tint(lights[a.mood], 0.55), 1, shines);
      to.rect(p, x - p.ax * size, y - up - p.ay * size, p.w * size, p.h * size, over ? tint(0xffffff, 0.5) : clear, 1, plain);
    } else if (a.mood === 'work' && a.doing === 'thinking' && zoom >= 0.9) to.stand(this.get(`dots${still ? 0 : ((beat >> 1) + s.hash) % 3}`), x + 6, y + 2, clear, 1);
    else if (a.mood === 'off' && zoom >= 0.9) to.stand(this.get(still ? 'sleep0' : 'sleep1'), x + 9, y + 6, tint(0xffffff, 0.8), 0.8);
  }
  walker(to: Batch, s: Seat, view: View, pose: Pose, x: number, y: number, mirrored: boolean) {
    to.stand(this.get('shadow'), x, y - 1);
    to.stand(this.get(nameOf(s.kind, s.dress, s.look, view, pose)), x, y, clear, 0.5, plain, mirrored);
  }
}
