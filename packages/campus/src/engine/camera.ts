// Which part of the world is on the screen. Positions are pixels of the art; `zoom` is how many CSS
// pixels one of them takes, so 1 makes a tile 16 wide.
//
// The rule: the picture moves only when the user asks for that. By dragging and zooming, by walking with the keys, or by a
// jump. Not because the character walks somewhere after a click, a panel opens or something is built.
import type { Point, Rect } from '../world/types.ts';
import type { Level } from './types.ts';

export const zooms: Record<Level, number> = { map: 0.72, town: 0.75, building: 2, desk: 4 };
export const levelOf = (zoom: number, map = false): Level => zoom < 1.15 ? map ? 'map' : 'town' : zoom < 3 ? 'building' : 'desk';
export const most = 6;

export class Camera {
  x = 0;
  y = 0;
  zoom = zooms.building;
  /** Where the zoom is going. */
  goal = zooms.building;
  /** Where it stays. Null while it is with the character. */
  free: Point | null = null;
  /** It is with the character and has come to rest there, for this position of the character. */
  private rested: Point | null = null;
  /** From 0 to 1: how quickly it goes along. It begins softly when it has to come back from somewhere else. */
  private eager = 1;
  w = 1;
  h = 1;
  insets = { left: 0, right: 0, top: 0, bottom: 0 };
  /** Where it may look. */
  land: Rect = { x: 0, y: 0, w: 1, h: 1 };
  /** The point of the world that stays under the pointer while one zooms. */
  private pin: { sx: number; sy: number; x: number; y: number } | null = null;

  /** The middle of the part of the screen that nothing covers. */
  middle(): Point {
    const { insets: i } = this;
    return { x: (i.left + Math.max(i.left + 40, this.w - i.right)) / 2, y: (i.top + Math.max(i.top + 40, this.h - i.bottom)) / 2 };
  }
  private seen() { const { insets: i } = this; return { w: Math.max(40, this.w - i.left - i.right), h: Math.max(40, this.h - i.top - i.bottom) }; }
  /** From here all of the land is in view. */
  least(): number {
    const s = this.seen();
    return Math.max(0.08, Math.min(0.5, Math.min(s.w / this.land.w, s.h / this.land.h)));
  }
  toWorld(sx: number, sy: number): Point { const m = this.middle(); return { x: this.x + (sx - m.x) / this.zoom, y: this.y + (sy - m.y) / this.zoom }; }
  /** Where the corner of the world is on the screen. */
  origin(): Point { const m = this.middle(); return { x: m.x - this.x * this.zoom, y: m.y - this.y * this.zoom }; }
  /**
   * Keeps the edge of the land out of sight, or the land in the middle if it is smaller than the view. `over`: so much further out
   * it may be, as after a panel has opened. Otherwise the picture would jump as soon as one touches it.
   */
  private hold(p: Point, over: Point = { x: 0, y: 0 }): Point {
    const { land: l } = this, s = this.seen(), hw = s.w / 2 / this.zoom, hh = s.h / 2 / this.zoom;
    const one = (v: number, from: number, size: number, half: number, more: number) => {
      const small = size <= 2 * half, lo = small ? from + size / 2 : from + half, hi = small ? lo : from + size - half;
      return Math.max(lo + Math.min(0, more), Math.min(hi + Math.max(0, more), v));
    };
    return { x: one(p.x, l.x, l.w, hw, over.x), y: one(p.y, l.y, l.h, hh, over.y) };
  }
  /** How far it is further out than it should be. */
  private over(): Point { const to = this.hold(this); return { x: this.x - to.x, y: this.y - to.y }; }
  /** What it looks at has moved by so much, and it goes along at once. */
  shift(dx: number, dy: number) {
    for (const p of [this, this.free, this.rested, this.pin]) if (p) { p.x += dx; p.y += dy; }
  }
  /** Stays where it is from now on. */
  stay() { this.free = { x: this.x, y: this.y }; }
  /** Goes to the character, and along with it. */
  follow() {
    if (this.free) this.eager = 0;
    this.free = this.rested = null;
  }
  /** The view has another size or place on the page. `change` does it, and `dx` and `dy` are how far its corner moves with that. The picture stays where it is on the page. */
  reframe(change: () => void, dx = 0, dy = 0) {
    const a = this.middle();
    change();
    const b = this.middle();
    this.x += (b.x - a.x + dx) / this.zoom;
    this.y += (b.y - a.y + dy) / this.zoom;
    if (this.pin) { this.pin.sx -= dx; this.pin.sy -= dy; }
    this.stay();
  }
  zoomTo(zoom: number, sx?: number, sy?: number) {
    this.goal = Math.max(this.least(), Math.min(most, zoom));
    this.pin = sx === undefined || sy === undefined ? null : { sx, sy, ...this.toWorld(sx, sy) };
  }
  panBy(dx: number, dy: number) {
    this.pin = null;
    this.free = this.hold({ x: this.x - dx / this.zoom, y: this.y - dy / this.zoom }, this.over());
    this.x = this.free.x;
    this.y = this.free.y;
  }
  /** Goes on for `dt` seconds. True while it still moves. */
  step(dt: number, follow: Point, still: boolean): boolean {
    const far = Math.log(this.goal / this.zoom), was = this.zoom, over = this.over(), less = Math.exp(-dt * 11);
    let moving = false;
    if (this.goal !== this.zoom) this.rested = null;
    if (Math.abs(far) < 0.002 || still) this.zoom = this.goal;
    else { this.zoom *= Math.exp(far * (1 - Math.exp(-dt * 13))); moving = true; }
    if (this.pin) {
      const m = this.middle(), to = this.hold({ x: this.pin.x - (this.pin.sx - m.x) / this.zoom, y: this.pin.y - (this.pin.sy - m.y) / this.zoom }, { x: over.x * less, y: over.y * less });
      this.x = to.x;
      this.y = to.y;
      this.free = to;
      if (!moving) this.pin = null;
      return moving;
    }
    if (this.free) {
      if (this.zoom === was) return false;
      this.free = this.hold(this.free, { x: over.x * less, y: over.y * less });
      this.x = this.free.x;
      this.y = this.free.y;
      return moving;
    }
    if (this.rested && this.rested.x === follow.x && this.rested.y === follow.y) return moving;
    this.eager = Math.min(1, this.eager + dt / 0.6);
    const to = this.hold(follow), dx = to.x - this.x, dy = to.y - this.y;
    if (still || Math.hypot(dx, dy) * this.zoom < 0.25) { this.x = to.x; this.y = to.y; this.eager = 1; if (!moving) this.rested = { ...follow }; return moving; }
    const k = 1 - Math.exp(-dt * (2 + 9 * this.eager));
    this.x += dx * k;
    this.y += dy * k;
    return true;
  }
  /** Is there at once. */
  snap(follow: Point) {
    const to = this.hold(this.free ?? follow);
    this.x = to.x;
    this.y = to.y;
    if (this.free) this.free = to;
    this.rested = null;
    this.eager = 1;
  }
}
