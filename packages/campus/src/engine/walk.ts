// Where one can walk, how one slides along a wall, and how one gets from here to there.
import type { Point, Building, World } from '../world/types.ts';
import { Ground } from '../world/types.ts';
import { beside } from './reach.ts';

/** Half of the space that the character takes on the ground, in tiles. Less than half a tile, so that it fits everywhere. */
const halfW = 0.3, halfH = 0.22;

export class Land {
  readonly w: number;
  readonly h: number;
  readonly x: number;
  readonly y: number;
  private readonly solid: Uint8Array;
  private readonly ground: Uint8Array;
  constructor(world: World) {
    const { bounds: b } = world;
    this.x = b.x; this.y = b.y; this.w = b.w; this.h = b.h;
    this.solid = world.solid;
    this.ground = world.ground;
  }
  /** Whether a tile is free. */
  free(x: number, y: number): boolean {
    const c = Math.floor(x) - this.x, r = Math.floor(y) - this.y;
    return c >= 0 && r >= 0 && c < this.w && r < this.h && !this.solid[r * this.w + c];
  }
  /** Whether the character has space with its feet here. */
  fits(x: number, y: number): boolean {
    return this.free(x - halfW, y - halfH) && this.free(x + halfW, y - halfH) && this.free(x - halfW, y + halfH) && this.free(x + halfW, y + halfH);
  }
  /**
   * One step. What is in the way stops only the part of the step that leads into it, so one slides along walls.
   * Who runs against the corner of a door is led around it.
   */
  step(p: Point, dx: number, dy: number): Point {
    let { x, y } = p;
    // Never further than this at once, so that nobody gets through a wall in a slow frame.
    const n = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) / 0.2));
    for (let i = 0; i < n; i++) {
      const sx = dx / n, sy = dy / n;
      let moved = false;
      if (sx && this.fits(x + sx, y)) { x += sx; moved = true; }
      if (sy && this.fits(x, y + sy)) { y += sy; moved = true; }
      if (moved) continue;
      // Tried at several distances: with only a far one, an opening of one tile would be stepped over.
      const by = Math.max(Math.abs(sx), Math.abs(sy)), reach = [0.1, 0.25, 0.4, 0.55];
      if (sx && !sy) { for (const s of [-1, 1]) if (reach.some((r) => this.fits(x + sx, y + s * r)) && this.fits(x, y + s * by)) { y += s * by; break; } }
      else if (sy && !sx) { for (const s of [-1, 1]) if (reach.some((r) => this.fits(x + s * r, y + sy)) && this.fits(x + s * by, y)) { x += s * by; break; } }
    }
    return { x, y };
  }
  /** The free tile nearest to a point, as the middle of it. */
  nearest(p: Point, far = 24): Point | null {
    const cx = Math.floor(p.x), cy = Math.floor(p.y);
    let best: Point | null = null, least = Infinity;
    for (let r = 0; r <= far && r <= least; r++) for (let y = cy - r; y <= cy + r; y++) for (let x = cx - r; x <= cx + r; x += Math.abs(y - cy) === r ? 1 : Math.max(1, 2 * r)) {
      const d = Math.hypot(x + 0.5 - p.x, y + 0.5 - p.y);
      if (d < least && this.free(x, y)) { best = { x: x + 0.5, y: y + 0.5 }; least = d; }
    }
    return best;
  }
  /** A removed plot can become forest or fall outside the new bounds altogether.
   * Flood from spawn so the nearest remaining patch of grass cannot strand the character. */
  reachable(p: Point, spawn: Point): Point {
    const { w, h, x, y } = this, seen = this.solid.slice(), queue = new Int32Array(w*h);
    const start = (spawn.y-y)*w + spawn.x-x;
    let tail = 0, best = start, least = Infinity;
    const visit = (i: number) => {
      if (seen[i]) return;
      seen[i] = 1;
      queue[tail++] = i;
    };
    visit(start);
    for (let i = 0; i < tail; i++) {
      const k = queue[i]!, col = k % w, row = Math.floor(k / w);
      const d = (col+x+0.5-p.x)**2 + (row+y+0.5-p.y)**2;
      if (d < least) { best = k; least = d; }
      if (d === 0) break;
      if (col) visit(k-1);
      if (col+1 < w) visit(k+1);
      if (row) visit(k-w);
      if (row+1 < h) visit(k+w);
    }
    return { x: best % w + x + 0.5, y: Math.floor(best/w) + y + 0.5 };
  }

  /**
   * Where one stands to be in a room: near its door, but not in it. Beside a desk only if there is no other place, or
   * E would open who sits there and not the room. That counts for free desks too, since somebody may sit down later.
   */
  inside(room: Building): Point | null {
    const from = room.doors[0] ?? room.floors[0]!;
    // Aim up the centre aisle in a large building, so its back wall and sign fit in the view too.
    const middle = room.rect && room.rect.h > 10 ? room.rect.y + room.rect.h / 2 : from.y;
    let best: Point | null = null, least = Infinity;
    for (const p of room.floors) for (let y = p.y; y < p.y + p.h; y++) for (let x = p.x; x < p.x + p.w; x++) {
      const d = Math.hypot(x - from.x, y - from.y);
      if (d < 1.5 || !this.free(x, y)) continue;
      const worth = Math.hypot(x - from.x, y - middle) + (room.desks.some((k) => Math.hypot(k.stand.x - x, k.stand.y - y) < beside) ? 1000 : 0);
      if (worth < least) { best = { x: x + 0.5, y: y + 0.5 }; least = worth; }
    }
    return best;
  }

  /**
   * The shortest way, as points to walk to, or null if there is none. This is A*: it always goes on from the tile
   * for which the way so far plus the straight line to the goal is shortest. Paths count a little less than grass,
   * so that one walks on them where that is no detour, as people do.
   */
  path(from: Point, to: Point): Point[] | null {
    const { w, h, solid, ground } = this, at = (p: Point) => (Math.floor(p.y) - this.y) * w + Math.floor(p.x) - this.x;
    if (!this.free(from.x, from.y) || !this.free(to.x, to.y)) return null;
    const start = at(from), goal = at(to), gx = goal % w, gy = Math.floor(goal / w);
    if (start === goal) return [to];
    const cost = new Float32Array(w * h).fill(Infinity), before = new Int32Array(w * h).fill(-1), done = new Uint8Array(w * h);
    // A heap: the smallest is always first, and putting one in or taking it out moves only a few.
    const heap: number[] = [], key: number[] = [];
    const push = (i: number, k: number) => {
      let c = heap.length;
      for (; c; ) { const p = (c - 1) >> 1; if (key[p]! <= k) break; heap[c] = heap[p]!; key[c] = key[p]!; c = p; }
      heap[c] = i; key[c] = k;
    };
    const pop = () => {
      const first = heap[0]!, i = heap.pop()!, k = key.pop()!, n = heap.length;
      if (!n) return first;
      let c = 0;
      for (;;) { let d = 2 * c + 1; if (d >= n) break; if (d + 1 < n && key[d + 1]! < key[d]!) d++; if (key[d]! >= k) break; heap[c] = heap[d]!; key[c] = key[d]!; c = d; }
      heap[c] = i; key[c] = k;
      return first;
    };
    // Never more than the real cost, or the way would not be the shortest.
    const guess = (i: number) => { const dx = Math.abs((i % w) - gx), dy = Math.abs(Math.floor(i / w) - gy); return 0.8 * (Math.max(dx, dy) + 0.4142 * Math.min(dx, dy)); };
    const price = (i: number) => { const g = ground[i]!; return g === Ground.path || g === Ground.plaza || g === Ground.bridge || g >= Ground.floor ? 0.8 : 1.1; };
    cost[start] = 0;
    push(start, guess(start));
    while (heap.length) {
      const i = pop();
      if (i === goal) break;
      if (done[i]) continue;
      done[i] = 1;
      const x = i % w, y = Math.floor(i / w);
      for (let d = 0; d < 8; d++) {
        const dx = ways[d * 2]!, dy = ways[d * 2 + 1]!, nx = x + dx, ny = y + dy, n = ny * w + nx;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h || solid[n] || done[n]) continue;
        // Not across the corner of something.
        if (dx && dy && (solid[y * w + nx] || solid[ny * w + x])) continue;
        const c = cost[i]! + price(n) * (dx && dy ? 1.4142 : 1);
        if (c >= cost[n]!) continue;
        cost[n] = c;
        before[n] = i;
        push(n, c + guess(n));
      }
    }
    if (before[goal] === -1) return null;
    const way: Point[] = [];
    for (let i = goal; i !== start; i = before[i]!) way.push({ x: (i % w) + this.x + 0.5, y: Math.floor(i / w) + this.y + 0.5 });
    way.reverse();
    way[way.length - 1] = this.fits(to.x, to.y) ? to : way.at(-1)!;
    return this.straighten(from, way);
  }
  /** After something was built: the same way if one can still go along it, another one if not. Null if there is none. */
  onward(from: Point, way: Point[], to: Point): Point[] | null {
    const end = way.at(-1);
    return end && Math.floor(end.x) === Math.floor(to.x) && Math.floor(end.y) === Math.floor(to.y) && this.clear(from, way) ? way : this.path(from, to);
  }
  /** Whether the character has space all along a way. */
  clear(from: Point, way: Point[]): boolean {
    return way.every((p, i) => this.open(way[i - 1] ?? from, p));
  }
  /** Leaves out points between which one can walk in a straight line. */
  private straighten(from: Point, way: Point[]): Point[] {
    const out: Point[] = [];
    let at = from;
    for (let i = 0; i < way.length; ) {
      let k = i;
      while (k + 1 < way.length && k - i < 12 && this.open(at, way[k + 1]!)) k++;
      out.push((at = way[k]!));
      i = k + 1;
    }
    return out;
  }
  private open(a: Point, b: Point): boolean {
    const n = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 0.25);
    for (let i = 1; i <= n; i++) if (!this.fits(a.x + ((b.x - a.x) * i) / n, a.y + ((b.y - a.y) * i) / n)) return false;
    return true;
  }
}
const ways = [1, 0, -1, 0, 0, 1, 0, -1, 1, 1, 1, -1, -1, 1, -1, -1];
