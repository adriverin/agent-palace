// Furniture. It fills walls and corners, and it never takes a way that somebody needs.
import { interiors, look, type PropKind } from './catalogue.ts';
import type { Dice } from './chance.ts';
import { inside, type Piece } from './plan.ts';
import type { Prop, Rect } from './types.ts';

/** What stands where in one piece of a room. */
const free = 0, solid = 1, keep = 2;

export function furnish({ rect: r, spots, clear }: Pick<Piece, 'rect' | 'spots' | 'clear'>, motif: string, d: Dice, first: boolean): Prop[] {
  const { wall, floor } = (Object.hasOwn(interiors, motif) && interiors[motif]) || interiors.library!, tiles = new Uint8Array(r.w * r.h), out: Prop[] = [];
  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= r.w || y >= r.h ? solid : tiles[y * r.w + x]!);
  const set = (x: number, y: number, to: number) => { if (inside(r, x, y)) tiles[(y - r.y) * r.w + x - r.x] = to; };
  for (const p of clear) set(p.x, p.y, keep);
  for (const s of spots) {
    for (const p of [s.at, { x: s.at.x + 1, y: s.at.y }, s.seat]) set(p.x, p.y, solid);
    set(s.stand.x, s.stand.y, keep);
  }
  const put = (kind: PropKind, x: number, y: number, behind = false): boolean => {
    const { w, h, flat } = look(kind), done: number[] = [];
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) {
      if (at(i, j) !== free || (!flat && !behind && !spare(at, i, j))) {
        for (const k of done) tiles[k] = free;
        return false;
      }
      if (!flat) { tiles[j * r.w + i] = solid; done.push(j * r.w + i); }
    }
    out.push({ kind, at: { x: r.x + x, y: r.y + y }, w, h, variant: d.below(4) });
    return true;
  };
  // Along the upper wall, with a gap now and then. Nobody has to go there: the gaps between desks lead downwards.
  if (first && wall.length) for (let x = d.below(2), i = d.below(wall.length); x < r.w; i++) {
    const kind = wall[i % wall.length]!;
    x += put(kind, x, 0, true) ? look(kind).w + Number(d.chance(0.25)) : 1;
  }
  // In the corners and along the other walls.
  const edge: [number, number][] = [];
  for (let y = 1; y < r.h; y++) edge.push([0, y], [r.w - 1, y]);
  for (let x = 1; x < r.w - 1; x++) edge.push([x, r.h - 1]);
  for (let n = Math.ceil((r.w * r.h) / 28), i = d.below(floor.length), tries = 0; n > 0 && tries < 24; tries++) {
    const kind = floor[i % floor.length]!, { w, h } = look(kind), [x, y] = tries < 2 ? ([[0, r.h - 1], [r.w - 1, r.h - 1]] as const)[tries]! : d.pick(edge);
    if (put(kind, Math.min(x, r.w - w), Math.min(y, r.h - h))) { n--; i++; }
  }
  const rug = look('rug'), wide = (r.w - rug.w) >> 1;
  for (let y = 2; y + rug.h < r.h; y++) if (put('rug', wide, y)) break;
  return out;
}

/**
 * Whether something can stand here without cutting a way in two: all free neighbours can still reach each
 * other through the eight tiles around it. In digital topology that is called a simple point. It is enough
 * to look at each thing by itself, so no search through the whole room is needed.
 */
function spare(at: (x: number, y: number) => number, x: number, y: number): boolean {
  let first = -1, open = 0;
  for (const [i, [dx, dy]] of eight.entries()) if (at(x + dx, y + dy) !== solid) {
    open |= 1 << i;
    if (first < 0 && !(i & 1)) first = i;
  }
  if (first < 0) return true;
  // Goes around in both directions from the first neighbour. Even numbers are straight neighbours, which count.
  let seen = 0;
  for (const by of [1, 7]) for (let i = first; open & (1 << i) && !(seen & (1 << i) && i !== first); i = (i + by) & 7) seen |= 1 << i;
  return ((open & ~seen) & 0b01010101) === 0;
}
const eight = [[0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]] as const;

export const shifted = (r: Rect, by: { x: number; y: number }): Rect => ({ ...r, x: r.x + by.x, y: r.y + by.y });
