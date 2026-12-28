// A small sheet of pixels and the few strokes that all art here is made of. It needs no browser,
// so the same drawings can be made, packed and tested in Node.
// Colours are written as 0xRRGGBB. In a sheet they are stored as the graphics card wants them: A, B, G, R.

export type Rgb = number;
/** From dark to light: shadow, shade, base, light, shine. */
export type Ramp = readonly [Rgb, Rgb, Rgb, Rgb, Rgb];

export const pack = (c: Rgb, a = 255) => (((a << 24) | ((c & 255) << 16) | (c & 0xff00) | (c >> 16)) >>> 0);
export const unpack = (p: number): Rgb => ((p & 255) << 16) | (p & 0xff00) | ((p >> 16) & 255);
export function mix(a: Rgb, b: Rgb, t: number): Rgb {
  const m = (s: number) => Math.round(((a >> s) & 255) + (((b >> s) & 255) - ((a >> s) & 255)) * t);
  return (m(16) << 16) | (m(8) << 8) | m(0);
}
/** Shadows lean to blue and lights to yellow, as in the open air. Plain black and white would look dull. */
export const shade = (c: Rgb, by: number): Rgb => (by < 0 ? mix(c, 0x2a2350, -by) : mix(c, 0xfff6d8, by));
export const ramp = (c: Rgb): Ramp => [shade(c, -0.55), shade(c, -0.26), c, shade(c, 0.32), shade(c, 0.66)];

/** The same number for the same input, evenly spread between 0 and 1. The only source of chance here. */
export function dice(...n: number[]): number {
  let h = 0x9e3779b9;
  for (const v of n) { h = Math.imul(h ^ (v | 0), 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16; }
  return (h >>> 0) / 4294967296;
}
/** The same for text, as a whole number. */
export function hashOf(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  h ^= h >>> 15;
  return Math.imul(h, 0x2c1b3c6d) >>> 0;
}

export class Pix {
  readonly w: number;
  readonly h: number;
  readonly d: Uint32Array;
  constructor(w: number, h: number) {
    this.w = w;
    this.h = h;
    this.d = new Uint32Array(w * h);
  }
  px(x: number, y: number, c: Rgb, a = 255): this {
    x = Math.floor(x);
    y = Math.floor(y);
    if (x >= 0 && y >= 0 && x < this.w && y < this.h) this.d[y * this.w + x] = pack(c, a);
    return this;
  }
  at(x: number, y: number): number {
    return x >= 0 && y >= 0 && x < this.w && y < this.h ? this.d[y * this.w + x]! : 0;
  }
  rect(x: number, y: number, w: number, h: number, c: Rgb, a = 255): this {
    for (let j = Math.floor(y); j < Math.floor(y + h); j++) for (let i = Math.floor(x); i < Math.floor(x + w); i++) this.px(i, j, c, a);
    return this;
  }
  /** Colours each pixel by a function that gives null where nothing is drawn. */
  fill(f: (x: number, y: number) => Rgb | null, x = 0, y = 0, w = this.w, h = this.h): this {
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) { const c = f(i, j); if (c !== null) this.px(i, j, c); }
    return this;
  }
  line(x0: number, y0: number, x1: number, y1: number, c: Rgb, thick = 1): this {
    const n = Math.max(1, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0))));
    for (let i = 0; i <= n; i++) this.rect(Math.round(x0 + ((x1 - x0) * i) / n), Math.round(y0 + ((y1 - y0) * i) / n), thick, thick, c);
    return this;
  }
  /** An even area between straight sides. */
  poly(points: readonly (readonly [number, number])[], c: Rgb | ((x: number, y: number) => Rgb)): this {
    const ys = points.map((p) => p[1]);
    for (let y = Math.floor(Math.min(...ys)); y <= Math.max(...ys); y++) {
      const cuts: number[] = [];
      points.forEach(([ax, ay], i) => {
        const [bx, by] = points[(i + 1) % points.length]!, m = y + 0.5;
        if (ay <= m !== by <= m) cuts.push(ax + ((m - ay) / (by - ay)) * (bx - ax));
      });
      cuts.sort((a, b) => a - b);
      for (let i = 0; i + 1 < cuts.length; i += 2) for (let x = Math.round(cuts[i]!); x < Math.round(cuts[i + 1]!); x++) this.px(x, y, typeof c === 'number' ? c : c(x, y));
    }
    return this;
  }
  /** Round, and lit from the top left when it gets a ramp. */
  ball(cx: number, cy: number, rx: number, ry: number, c: Rgb | Ramp): this {
    for (let y = Math.floor(cy - ry); y <= cy + ry; y++) for (let x = Math.floor(cx - rx); x <= cx + rx; x++) {
      const u = (x + 0.5 - cx) / rx, v = (y + 0.5 - cy) / ry;
      if (u * u + v * v > 1) continue;
      if (typeof c === 'number') { this.px(x, y, c); continue; }
      const light = -u * 0.55 - v * 0.83 + ((x + y) & 1 ? 0.09 : -0.09);
      this.px(x, y, c[light > 0.72 ? 4 : light > 0.3 ? 3 : light > -0.32 ? 2 : light > -0.7 ? 1 : 0]!);
    }
    return this;
  }
  /** A round post, lit from the left. */
  post(x: number, y: number, w: number, h: number, r: Ramp): this {
    for (let i = 0; i < w; i++) {
      const u = (i + 0.5) / w;
      this.rect(x + i, y, 1, h, r[u < 0.12 ? 2 : u < 0.4 ? 3 : u < 0.68 ? 2 : u < 0.88 ? 1 : 0]!);
    }
    return this;
  }
  /** A box seen from the front and a little from above: `top` rows of its lid, then its front. */
  box(x: number, y: number, w: number, h: number, top: number, r: Ramp): this {
    this.rect(x, y, w, top, r[3]).rect(x, y, w, 1, r[4]).rect(x, y + top, w, h - top, r[2]);
    this.rect(x, y + top, w, 1, r[1]).rect(x + w - 1, y + top, 1, h - top, r[1]).rect(x, y + h - 1, w, 1, r[1]);
    return this;
  }
  /** Letters stand for colours. A dot, a blank or an unknown letter leaves the pixel as it is. */
  map(x: number, y: number, rows: readonly string[], colours: Record<string, Rgb>): this {
    rows.forEach((row, j) => { for (let i = 0; i < row.length; i++) { const c = colours[row[i]!]; if (c !== undefined) this.px(x + i, y + j, c); } });
    return this;
  }
  put(from: Pix, x: number, y: number, mirrored = false): this {
    for (let j = 0; j < from.h; j++) for (let i = 0; i < from.w; i++) {
      const p = from.d[j * from.w + (mirrored ? from.w - 1 - i : i)]!, tx = x + i, ty = y + j;
      if (p >>> 24 && tx >= 0 && ty >= 0 && tx < this.w && ty < this.h) this.d[ty * this.w + tx] = p;
    }
    return this;
  }
  mirrored(): Pix {
    return new Pix(this.w, this.h).put(this, 0, 0, true);
  }
  /** A dark line around everything that is drawn. It takes its tone from the colour next to it, which is softer than black. */
  outline(by = 0.72, inside = false): this {
    const from = this.d.slice(), get = (x: number, y: number) => (x >= 0 && y >= 0 && x < this.w && y < this.h ? from[y * this.w + x]! : 0);
    for (let y = 0; y < this.h; y++) for (let x = 0; x < this.w; x++) {
      const own = get(x, y) >>> 24;
      if (inside ? !own : own) continue;
      const near = [get(x, y - 1), get(x - 1, y), get(x + 1, y), get(x, y + 1)];
      const next = inside ? (near.some((p) => !(p >>> 24)) ? get(x, y) : 0) : near.find((p) => p >>> 24 === 255);
      if (next) this.px(x, y, shade(unpack(next), -by));
    }
    return this;
  }
}
/** A new sheet that a function draws on. */
export const draw = (w: number, h: number, f: (p: Pix) => unknown): Pix => {
  const p = new Pix(w, h);
  f(p);
  return p;
};
