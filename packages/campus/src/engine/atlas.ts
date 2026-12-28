// One big picture with all drawings side by side. The graphics card can only look at a few pictures
// at a time, and changing between them is what costs: with everything in one, a whole frame is one order.
import type { Pix } from './art/pixels.ts';

/** Where a drawing is in the atlas, and how it hangs on the place where it stands. */
export interface Sprite {
  u: number;
  v: number;
  w: number;
  h: number;
  /** From its top left corner to the point that stands on the ground. */
  ax: number;
  ay: number;
}
export interface Atlas {
  size: number;
  height: number;
  /** Four bytes for each pixel, with the colour already multiplied by how solid it is. */
  data: Uint8Array;
  get(name: string): Sprite;
  has(name: string): boolean;
  names(): string[];
}

/**
 * Pixels kept free around each drawing. From far away the card looks at versions of the atlas that are
 * two and four times smaller, and there a neighbour that stands too close would shine through.
 */
export const gap = 4;

/** Places rectangles in rows, the highest first. Gives the height that was needed. */
export function shelves(sizes: readonly { w: number; h: number }[], width: number): { at: { x: number; y: number }[]; height: number } {
  const at: { x: number; y: number }[] = [];
  let x = 0, y = 0, row = 0;
  for (const i of sizes.map((_, i) => i).sort((a, b) => sizes[b]!.h - sizes[a]!.h || sizes[b]!.w - sizes[a]!.w || a - b)) {
    const { w, h } = sizes[i]!;
    if (w > width) throw new Error(`A drawing of ${w} pixels does not fit in an atlas of ${width}.`);
    if (x + w > width) { x = 0; y += row; row = 0; }
    at[i] = { x, y };
    x += w;
    row = Math.max(row, h);
  }
  return { at, height: y + row };
}

interface Entry { name: string; pix: Pix; ax: number; ay: number; tile: boolean }

export class Sheet {
  private readonly all: Entry[] = [];
  private readonly known = new Set<string>();
  /** Without a point it stands on the middle of its lower edge. */
  add(name: string, pix: Pix, ax = pix.w / 2, ay = pix.h): void {
    if (this.known.has(name)) throw new Error(`Two drawings are called ${name}.`);
    this.known.add(name);
    this.all.push({ name, pix, ax, ay, tile: false });
  }
  /** For what is laid edge to edge: its edges are repeated around it, so that no line shows between two. */
  tile(name: string, pix: Pix): void {
    this.add(name, pix, 0, 0);
    this.all.at(-1)!.tile = true;
  }
  pack(width = 2048): Atlas {
    const grid = (n: number) => Math.ceil((n + 2 * gap) / 4) * 4;
    const { at, height } = shelves(this.all.map((e) => ({ w: grid(e.pix.w), h: grid(e.pix.h) })), width);
    const full = Math.ceil(height / 64) * 64, out = new Uint32Array(width * full), sprites = new Map<string, Sprite>();
    this.all.forEach(({ name, pix, ax, ay, tile }, i) => {
      const u = at[i]!.x + gap, v = at[i]!.y + gap, { w, h, d } = pix, m = tile ? gap : 0;
      sprites.set(name, { u, v, w, h, ax, ay });
      for (let y = -m; y < h + m; y++) {
        const from = Math.min(h - 1, Math.max(0, y)) * w, to = (v + y) * width + u;
        for (let x = -m; x < w + m; x++) {
          const p = d[from + Math.min(w - 1, Math.max(0, x))]!, a = p >>> 24;
          if (a === 255) out[to + x] = p;
          else if (a) out[to + x] = ((a << 24) | (Math.round((((p >> 16) & 255) * a) / 255) << 16) | (Math.round((((p >> 8) & 255) * a) / 255) << 8) | Math.round(((p & 255) * a) / 255)) >>> 0;
        }
      }
    });
    return {
      size: width, height: full, data: new Uint8Array(out.buffer),
      get(name) {
        const s = sprites.get(name);
        if (!s) throw new Error(`There is no drawing called ${name}.`);
        return s;
      },
      has: (name) => sprites.has(name),
      names: () => [...sprites.keys()],
    };
  }
}
