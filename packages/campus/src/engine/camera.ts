// Which part of the world is on the screen. Positions are pixels of the art; `zoom` is how many CSS
// pixels one of them takes, so 1 makes a tile 16 wide.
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
  /** Null while it follows the character. */
  free: Point | null = null;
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
  /** Keeps the edge of the land out of sight, or the land in the middle if it is smaller than the view. */
  private hold(p: Point): Point {
    const { land: l } = this, s = this.seen(), hw = s.w / 2 / this.zoom, hh = s.h / 2 / this.zoom;
    const one = (v: number, from: number, size: number, half: number) => (size <= 2 * half ? from + size / 2 : Math.max(from + half, Math.min(from + size - half, v)));
    return { x: one(p.x, l.x, l.w, hw), y: one(p.y, l.y, l.h, hh) };
  }
  zoomTo(zoom: number, sx?: number, sy?: number) {
    this.goal = Math.max(this.least(), Math.min(most, zoom));
    this.pin = sx === undefined || sy === undefined ? null : { sx, sy, ...this.toWorld(sx, sy) };
  }
  panBy(dx: number, dy: number) {
    this.pin = null;
    this.free = this.hold({ x: this.x - dx / this.zoom, y: this.y - dy / this.zoom });
    this.x = this.free.x;
    this.y = this.free.y;
  }
  /** Goes on for `dt` seconds. True while it still moves. */
  step(dt: number, follow: Point, still: boolean): boolean {
    const far = Math.log(this.goal / this.zoom);
    let moving = false;
    if (Math.abs(far) < 0.002 || still) this.zoom = this.goal;
    else { this.zoom *= Math.exp(far * (1 - Math.exp(-dt * 13))); moving = true; }
    if (this.pin) {
      const m = this.middle(), to = this.hold({ x: this.pin.x - (this.pin.sx - m.x) / this.zoom, y: this.pin.y - (this.pin.sy - m.y) / this.zoom });
      this.x = to.x;
      this.y = to.y;
      this.free = to;
      if (!moving) this.pin = null;
      return moving;
    }
    const to = this.hold(this.free ?? follow), dx = to.x - this.x, dy = to.y - this.y;
    if (still || Math.hypot(dx, dy) * this.zoom < 0.25) { this.x = to.x; this.y = to.y; return moving; }
    const k = 1 - Math.exp(-dt * 11);
    this.x += dx * k;
    this.y += dy * k;
    return true;
  }
  /** Is there at once. */
  snap(follow: Point) {
    const to = this.hold(this.free ?? follow);
    this.x = to.x;
    this.y = to.y;
  }
}
