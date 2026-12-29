// Text. It is drawn once at the resolution of the display, kept on the graphics card next to the art, and
// then moved around like everything else. So it is as sharp as on the rest of the page, and costs nothing
// while one walks.
import type { Rect } from '../world/types.ts';
import type { Target } from './types.ts';
import { Batch, clear, plain, tint, type Painter } from './gl.ts';

/**
 * From the point of a card to its top left corner. The first two are CSS pixels, the others pixels of the art,
 * which grow with the zoom.
 */
export type Spot = readonly [dx: number, dy: number, ax?: number, ay?: number];
interface Look {
  /** What is written on it. The same text is only drawn once. */
  look: string;
  /** In CSS pixels. */
  w: number;
  h: number;
  /** Where it may be. An earlier one is a little better than a later one. */
  spots: readonly Spot[];
  paint(g: CanvasRenderingContext2D): void;
}
export interface Card extends Look {
  id: string;
  /** The point in the world that it belongs to, in pixels of the art. */
  x: number;
  y: number;
  /** Who gives way to whom: the higher one stays. */
  rank: number;
  /** Stays even if it covers another. */
  must?: boolean;
  /** Rather away than on something that weighs more than this. */
  most?: number;
  /** Taken where the whole one would cover too much. */
  small?: Look;
  /** Where the sign of somebody who waits is. */
  beacon?: 'left' | 'above';
  target: Target;
}
/** What should stay in sight, in CSS pixels. */
export interface Taken extends Rect {
  weight: number;
  /** The card of this may lie on it. */
  of?: string;
  /** Counts for the part of the card that lies on it. Otherwise it counts as a whole, however little is covered. */
  part?: true;
}
export interface Placed { card: Card; x: number; y: number; /** How much it covers. */ loss: number; /** For one that opened: where the small one was. */ was?: Rect }

const meets = (a: Rect, b: Rect, air = 0) => a.x < b.x + b.w + air && b.x < a.x + a.w + air && a.y < b.y + b.h + air && b.y < a.y + a.h + air;
const boxOf = (p: Placed): Rect => ({ x: p.x, y: p.y, w: p.card.w, h: p.card.h });
/** How much is lost if a card lies here. */
function loss(r: Rect, taken: readonly Taken[], id?: string): number {
  let n = 0;
  for (const t of taken) {
    const w = Math.min(r.x + r.w, t.x + t.w) - Math.max(r.x, t.x), h = Math.min(r.y + r.h, t.y + t.h) - Math.max(r.y, t.y);
    if (w > 0 && h > 0 && (id === undefined || t.of !== id)) n += t.part ? (t.weight * w * h) / (r.w * r.h) : t.weight;
  }
  return n;
}
const later = 0.04, size = 160;
/** The squares of a grid that a rectangle lies in. */
function* squares(r: Rect, air = 0): Generator<number> {
  for (let j = Math.floor((r.y - air) / size); j <= Math.floor((r.y + r.h + air) / size); j++) for (let i = Math.floor((r.x - air) / size); i <= Math.floor((r.x + r.w + air) / size); i++) yield j * 65536 + i;
}
/** Finds what lies near a rectangle without a look at the whole town. What is large, like a building, is looked at each time. */
function nearby(taken: readonly Taken[]): (r: Rect) => Taken[] {
  const large: number[] = [], grid = new Map<number, number[]>();
  for (const [i, t] of taken.entries()) {
    if (t.w > 4 * size || t.h > 4 * size) { large.push(i); continue; }
    for (const k of squares(t)) { const l = grid.get(k); if (l) l.push(i); else grid.set(k, [i]); }
  }
  return (r) => {
    const found = new Set(large);
    for (const k of squares(r)) for (const i of grid.get(k) ?? []) found.add(i);
    // In the order of the list, so that a sum of the same parts is always the same number.
    return [...found].sort((a, b) => a - b).map((i) => taken[i]!).filter((t) => meets(t, r));
  };
}

/**
 * Finds a place for each, the most urgent first, so that no two overlap and what is taken stays in sight. What
 * finds none is left out. The result depends on the zoom but not on where the camera is: while one walks,
 * nothing jumps or blinks.
 */
export function place(cards: readonly Card[], zoom: number, air = 3, taken: readonly Taken[] = []): Placed[] {
  const out: Placed[] = [], grid = new Map<number, Placed[]>(), near = nearby(taken);
  const blocked = (r: Rect) => { for (const n of squares(r, air)) for (const p of grid.get(n) ?? []) if (meets(r, boxOf(p), air)) return true; return false; };
  const order = cards.map((_, i) => i).sort((a, b) => cards[b]!.rank - cards[a]!.rank || (cards[a]!.id < cards[b]!.id ? -1 : 1));
  for (const i of order) {
    const c = cards[i]!;
    let best: Placed | null = null, least = Infinity, first: Placed | null = null;
    for (const small of c.small ? [false, true] : [false]) {
      // The small one only if the whole one would cover somebody.
      if (least < 1) break;
      const card = small ? { ...c, ...c.small } : c, all = card.spots.map(([dx, dy, ax = 0, ay = 0]) => ({ x: (c.x + ax) * zoom + dx, y: (c.y + ay) * zoom + dy, w: card.w, h: card.h }));
      const x = Math.min(...all.map((r) => r.x)), y = Math.min(...all.map((r) => r.y)), around: Rect = { x, y, w: Math.max(...all.map((r) => r.x)) + card.w - x, h: Math.max(...all.map((r) => r.y)) + card.h - y }, close = near(around);
      first ??= { card, x: all[0]!.x, y: all[0]!.y, loss: 99 };
      for (const [k, r] of all.entries()) {
        const before = k * later + (small ? 0.5 : 0);
        if (before >= least || blocked(r)) continue;
        const n = before + loss(r, close, c.id);
        if (n < least) { least = n; best = { card, x: r.x, y: r.y, loss: n }; }
      }
    }
    if (least > (c.most ?? Infinity)) best = null;
    if (!best && c.must) best = first;
    if (!best) continue;
    out.push(best);
    for (const k of squares(boxOf(best), air)) { const l = grid.get(k); if (l) l.push(best); else grid.set(k, [best]); }
  }
  return out;
}
/**
 * Opens a large card over the others, where it covers least, and takes away those that would look out from under
 * it. The others stay where they are. Without places of its own it grows out of the small one.
 */
export function lay(placed: readonly Placed[], card: Card, zoom: number, taken: readonly Taken[]): Placed[] {
  const before = placed.find((p) => p.card.id === card.id), was = before && boxOf(before), others = placed.filter((p) => p !== before);
  const X = card.x * zoom, Y = card.y * zoom;
  const spots: readonly Spot[] = card.spots.length || !was ? card.spots : [0.5, 0, 1].flatMap((k) => [0, 1].map((n): Spot => [was.x + (was.w - card.w) * k - X, was.y + (was.h - card.h) * n - Y]));
  let best: Placed | null = null, least = Infinity;
  for (const [k, [dx, dy, ax = 0, ay = 0]] of spots.entries()) {
    const r: Rect = { x: X + ax * zoom + dx, y: Y + ay * zoom + dy, w: card.w, h: card.h };
    let n = k * later + loss(r, taken);
    for (const p of others) if (n < least && meets(r, boxOf(p), 1)) n += p.was ? 6 : p.card.rank >= 90 ? 3 : 0.3;
    if (n < least) { least = n; best = { card, x: r.x, y: r.y, loss: n, was: was ?? { x: r.x, y: r.y, w: 0, h: 0 } }; }
  }
  return best ? [best, ...others.filter((p) => !meets(boxOf(best!), boxOf(p), 1))] : [...placed];
}

interface View { x: number; y: number; w: number; h: number; dpr: number; still: boolean; veil: number; pale: (p: Placed) => boolean }
interface Kept { x: number; y: number; w: number; h: number }
/** The place on the graphics card where texts are kept. When it is full, it begins again with those in view. */
export class Texts {
  private kept = new Map<string, Kept>();
  private x = 0;
  private y = 0;
  private row = 0;
  private readonly ink: HTMLCanvasElement;
  private readonly g: CanvasRenderingContext2D;
  private painter: Painter;
  private shown = new Map<string, number>();
  private full = false;
  constructor(painter: Painter) {
    this.painter = painter;
    this.ink = document.createElement('canvas');
    this.g = this.ink.getContext('2d', { willReadFrequently: true })!;
  }
  forget() { this.kept.clear(); this.x = this.y = this.row = 0; }
  /** So many could still be drawn in this frame. Others have to wait for the next. */
  private left = 0;
  begin() { this.left = 10; }

  private get(card: Card, dpr: number): Kept | null {
    const was = this.kept.get(card.look);
    if (was) return was;
    if (this.left <= 0) return null;
    this.left--;
    const w = Math.ceil(card.w * dpr) + 8, h = Math.ceil(card.h * dpr) + 8, { textSize } = this.painter;
    if (this.x + w > textSize.w) { this.x = 0; this.y += this.row; this.row = 0; }
    if (w > textSize.w) return null;
    if (this.y + h > textSize.h) { this.full = true; return null; }
    if (this.ink.width < w || this.ink.height < h) { this.ink.width = Math.max(w, this.ink.width); this.ink.height = Math.max(h, this.ink.height); }
    const { g } = this;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, w, h);
    g.setTransform(dpr, 0, 0, dpr, 4, 4);
    g.textBaseline = 'alphabetic';
    g.textAlign = 'left';
    card.paint(g);
    this.painter.write(this.x, this.y, w, h, this.ink);
    const at = { x: this.x, y: this.y, w, h };
    this.kept.set(card.look, at);
    this.x += w;
    this.row = Math.max(this.row, h);
    return at;
  }

  /** Gives true while some are still on their way. `x`, `y`: where the corner of the world is, in CSS pixels. `quiet`: this one is covered by the character and pales. */
  draw(to: Batch, all: readonly Placed[], o: View): boolean {
    const from = to.n, more = this.run(to, all, o);
    if (!this.full) return more;
    // Once more from an empty space. If even those in view do not fit, the least urgent stay away.
    this.forget();
    this.full = false;
    this.left = 80;
    to.n = from;
    const again = this.run(to, all, o), over = this.full;
    this.full = false;
    return again && !over;
  }
  private run(to: Batch, all: readonly Placed[], o: View): boolean {
    let more = false;
    const now = new Map<string, number>();
    // The most urgent are written first, and drawn last, so that they lie on top.
    for (const p of all) if (!this.full && this.inView(p, o)) this.get(p.card, o.dpr);
    for (let i = all.length - 1; i >= 0; i--) {
      const p = all[i]!, x = p.x + o.x, y = p.y + o.y, { card } = p;
      if (!this.inView(p, o)) continue;
      const at = this.kept.get(card.look);
      if (!at) { more = true; continue; }
      // It comes and goes softly, also when the character walks behind it.
      const goal = o.pale(p) ? 0.12 : 1, from = this.shown.get(card.id) ?? 0, a = o.still ? goal : from < goal ? Math.min(goal, from + 0.2) : Math.max(goal, from - 0.2);
      now.set(card.id, a);
      if (a !== goal) more = true;
      to.rect({ u: at.x, v: at.y, w: at.w, h: at.h, ax: 0, ay: 0 }, Math.round(x * o.dpr) - 4, Math.round(y * o.dpr) - 4, at.w, at.h, a < 1 ? tint(0xffffff, a) : clear, 1, plain);
    }
    this.shown = now;
    return more;
  }
  private inView(p: Placed, o: View) { const x = p.x + o.x, y = p.y + o.y; return x <= o.w && y <= o.h && x + p.card.w >= 0 && y + p.card.h >= 0; }
}
