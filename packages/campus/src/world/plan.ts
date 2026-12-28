// Floor plans. A plan is the building as it would be with every room and every annexe in it, worked
// out once from the dice of the building. What is really built of it follows from the rooms that were
// given out. So a building can only grow into land that was kept for that, and nothing has to move.
//
// It begins with corridors that lead away from the hall. Rooms are put along them wherever one fits,
// in sizes that chance chooses, and then every room gets annexes behind it as far as there is space.
//
// This file is part of what is stored. A saved campus only says “slot 3, annexe 1, desk 2”, and what that
// is follows from here. If the same dice give another plan, everybody's rooms move and files that people
// have exported mean something else. So a new kind of plan needs a new way to ask for it, not other
// numbers here. A test keeps the sum of some plans, to make sure that nobody does it by mistake.
import { dice, mix, type Dice } from './chance.ts';
import { planSize } from './land.ts';
import type { Point, Rect } from './types.ts';

export interface Spot {
  at: Point;
  seat: Point;
  facing: 'up' | 'down';
  stand: Point;
}
/** A room as first built, or an annexe. Coordinates are those of the plan. */
export interface Piece {
  rect: Rect;
  spots: Spot[];
  /** Tiles that nothing may be put on, because of a door. */
  clear: Point[];
}
export interface Slot {
  door: Point[];
  pieces: Piece[];
  /** Its door is on this corridor, which has to be this long. */
  arm: number;
  length: number;
}
interface Run {
  rect: Rect;
  dir: Dir;
  arm: number;
  /** How far from the beginning of the arm it begins. */
  from: number;
  last: boolean;
}
type Dir = 'up' | 'left' | 'right';
export interface Plan {
  shape: Shape;
  /** Always there: the hall, and in some plans the beginning of a corridor. */
  hall: Rect[];
  entrance: Point[];
  runs: Run[];
  /** The first is the office. They are given out in this order. */
  slots: Slot[];
  /** Space between the wings that is meant to stay a garden. */
  court: Rect | null;
}

const { w: W, h: H } = planSize;
export const shapes = ['spine', 'tower', 'tee', 'cloister', 'comb', 'wings', 'bend', 'crane'] as const;
/** `palace` is only for the headquarters. */
export type Shape = (typeof shapes)[number] | 'palace';

export const inside = (r: Rect, x: number, y: number) => x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h;
export const grown = (r: Rect, by: number): Rect => ({ x: r.x - by, y: r.y - by, w: r.w + 2 * by, h: r.h + 2 * by });
export const meet = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** The corridors of each shape: for each arm, turns and lengths. The hall is at the bottom. */
function corridors(shape: Shape, d: Dice): { hall: Rect[]; arms: [Dir, number][][]; wide: number; hx: number; gap: number; court: Rect | null } {
  const wide = 3, deep = shape === 'tower' || shape === 'tee' || shape === 'bend' || shape === 'crane' ? 7 : shape === 'cloister' ? 8 : d.from(9, 10), w = shape === 'palace' ? 16 : d.pick([8, 10, 12]);
  const hx = shape === 'bend' ? W - 4 - w - d.from(0, 6) : shape === 'crane' ? d.from(6, 12) : (W - w) / 2, top = H - 1 - deep;
  const hall: Rect[] = [{ x: hx, y: top, w, h: deep }], mid = hx + w / 2 - 2;
  // A piece of corridor right above the hall, from which the arms go left and right.
  const lobby = () => void hall.push({ x: hx, y: top - wide, w, h: wide });
  const left = hx - 1, right = W - 1 - hx - w;
  switch (shape) {
    case 'palace': case 'spine': lobby(); return { hall, arms: [[['left', left - 2]], [['right', right - 2]]], wide, hx, gap: 0, court: null };
    case 'comb': lobby(); return { hall, arms: [[['left', left - 2]], [['right', right - 2]]], wide, hx, gap: d.from(2, 3), court: null };
    case 'tower': return { hall, arms: [[['up', top - 10]]], wide, hx: mid, gap: 0, court: null };
    case 'tee': {
      const up = d.from(9, 11);
      hall.push({ x: mid, y: top - up, w: wide, h: up });
      return { hall, arms: [[['left', mid - 4]], [['right', W - mid - 8]]], wide, hx: mid, gap: d.pick([0, 0, 2]), court: null };
    }
    case 'cloister': {
      lobby();
      // A wide court, or a tall one with more land beside it.
      const tall = d.chance(0.65), side = left - (tall ? d.from(17, 18) : d.from(9, 11)), up = tall ? d.from(13, 15) : d.from(8, 10), across = side + w / 2 - wide;
      const court = { x: hx - side + wide + 1, y: top - wide - up + wide + 1, w: 2 * side + w - 2 * wide - 2, h: up - wide - 2 };
      return { hall, arms: [[['left', side], ['up', up], ['right', across]], [['right', side], ['up', up], ['left', across]]], wide, hx, gap: 0, court };
    }
    case 'wings': {
      lobby();
      const a = d.from(9, 12), up = d.from(7, 9);
      return { hall, arms: [[['left', a], ['up', up], ['left', left - a - 3]], [['right', a], ['up', up], ['right', right - a - 3]]], wide, hx, gap: 0, court: null };
    }
    case 'bend': return { hall, arms: [[['up', d.from(11, 14)], ['left', mid - 5]]], wide, hx: mid, gap: 0, court: null };
    case 'crane': return { hall, arms: [[['up', d.from(11, 14)], ['right', W - mid - 9]]], wide, hx: mid, gap: 0, court: null };
  }
}

function layRuns(arms: [Dir, number][][], hall: Rect[], hx: number, wide: number): Run[] {
  const last = hall.at(-1)!, runs: Run[] = [];
  for (const [arm, moves] of arms.entries()) {
    // Where the next piece begins: the corner that it shares with the one before.
    let from = 0, corner: Rect = moves[0]![0] === 'up' ? { x: hx, y: last.y, w: wide, h: 0 } : { x: last.x, y: last.y, w: last.w, h: wide };
    for (const [i, [dir, length]] of moves.entries()) {
      const rect = dir === 'up' ? { x: corner.x, y: corner.y - length, w: wide, h: length } : dir === 'left' ? { x: corner.x - length, y: corner.y, w: length, h: wide } : { x: corner.x + corner.w, y: corner.y, w: length, h: wide };
      runs.push({ rect, dir, arm, from, last: i === moves.length - 1 });
      from += length;
      corner = dir === 'up' ? { ...rect, h: wide } : { ...rect, x: dir === 'left' ? rect.x : rect.x + length - wide, w: wide };
    }
  }
  return runs;
}

/** As much of a corridor as is needed for a door this far along. Empty if it is not needed. */
export function built({ rect: r, dir, from }: Run, length: number): Rect | null {
  const all = dir === 'up' ? r.h : r.w, n = Math.min(all, length - from);
  if (n <= 0) return null;
  return dir === 'up' ? { ...r, y: r.y + r.h - n, h: n } : dir === 'left' ? { ...r, x: r.x + r.w - n, w: n } : { ...r, w: n };
}

/** Which side of a room its door is on, seen from inside. */
type Side = 'top' | 'bottom' | 'left' | 'right';
interface Draft {
  rect: Rect;
  door: Point[];
  side: Side;
  arm: number;
  length: number;
}

const kept = (r: Rect, door: Point[], side: Side): Point[] => door.flatMap(({ x, y }) => {
  const [dx, dy] = side === 'top' ? [0, 1] : side === 'bottom' ? [0, -1] : side === 'left' ? [1, 0] : [-1, 0];
  return [{ x: x + dx, y: y + dy }, { x: x + 2 * dx, y: y + 2 * dy }].filter((p) => inside(r, p.x, p.y));
});

/** Desks in one piece: all ways to put them, and one of those with about the most. */
function seats(r: Rect, clear: Point[], d: Dice): Spot[] {
  const n = Math.floor(r.w / 4), used = 4 * n - 2, x0 = r.x + (d.chance(0.6) || r.w - used < 4 ? Math.floor((r.w - used) / 2) : d.pick([1, r.w - used - 1]));
  const line = (y: number, facing: 'up' | 'down'): Spot[] => Array.from({ length: n }, (_, i): Spot => {
    const x = x0 + 4 * i, sy = facing === 'up' ? y + 1 : y - 1;
    return { at: { x, y }, seat: { x, y: sy }, facing, stand: { x: x + 1, y: sy } };
  });
  const rows: [number, 'up' | 'down'][] = [], islands: [number, 'up' | 'down'][] = [], start = r.h % 3 ? 1 : 0;
  for (let y = start || 1; y + 1 < r.h; y += 3) rows.push([y, 'up']);
  // Two rows that look at each other.
  for (let y = 1; y + 3 < r.h; y += 5) islands.push([y + 1, 'down'], [y + 2, 'up']);
  const rim: [number, 'up' | 'down'][] = r.h >= 6 ? [[0, 'up'], [r.h - 1, 'down']] : [];
  const no = new Set(clear.map((p) => `${p.x},${p.y}`)), free = (s: Spot) => ![s.at, { x: s.at.x + 1, y: s.at.y }, s.seat, s.stand].some((p) => no.has(`${p.x},${p.y}`));
  const ways = [rows, islands, rim].map((w) => w.flatMap(([y, facing]) => line(r.y + y, facing)).filter(free)), most = Math.max(...ways.map((w) => w.length));
  return d.pick(ways.filter((w) => w.length >= most - 1 && w.length));
}

/** Leaves out desks that cannot be reached from the door. */
function reachable(slot: Slot): Slot {
  const blocked = new Set<number>(), at = (x: number, y: number) => y * W + x, floor = (x: number, y: number) => slot.pieces.some((p) => inside(p.rect, x, y));
  for (const s of slot.pieces.flatMap((p) => p.spots)) for (const p of [s.at, { x: s.at.x + 1, y: s.at.y }, s.seat]) blocked.add(at(p.x, p.y));
  const seen = new Set<number>(), next = slot.pieces[0]!.clear.filter((p) => !blocked.has(at(p.x, p.y)));
  for (const p of next) seen.add(at(p.x, p.y));
  for (let p = next.pop(); p; p = next.pop()) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
    const x = p.x + dx, y = p.y + dy, i = at(x, y);
    if (seen.has(i) || blocked.has(i) || !floor(x, y)) continue;
    seen.add(i);
    next.push({ x, y });
  }
  const pieces = slot.pieces.map((p) => ({ ...p, spots: p.spots.filter((s) => seen.has(at(s.stand.x, s.stand.y))) }));
  // An annexe is only of use with desks in it, and with the one before it.
  const last = pieces.findIndex((p, i) => i > 0 && !p.spots.length);
  return { ...slot, pieces: last > 0 ? pieces.slice(0, last) : pieces };
}

function draw(shape: Shape, seed: number, even: boolean): Plan {
  const d = dice(seed), { hall, arms, wide, hx, gap, court } = corridors(shape, d), runs = layRuns(arms, hall, hx, wide);
  const taken: Rect[] = [...hall, ...runs.map((r) => r.rect), ...(court ? [court] : [])], drafts: Draft[] = [], land: Rect = { x: 1, y: 1, w: W - 2, h: H - 2 };
  const fits = (r: Rect, own: Rect[] = []) => r.x >= land.x && r.y >= land.y && r.x + r.w <= land.x + land.w && r.y + r.h <= land.y + land.h && !taken.some((t) => !own.includes(t) && meet(grown(r, 1), t));
  const add = (x: Draft) => { taken.push(x.rect); drafts.push(x); };

  /** Rooms along one side of a corridor, or of the hall. */
  const along = (r: Rect, side: Side, arm: number, from: number, dir: Dir, own: Dice) => {
    const across = dir === 'up', all = across ? r.h : r.w;
    for (let t = 0; t + 2 <= all;) {
      const wish = Array.from({ length: 5 }, (_, i) => (i < 3 ? [own.pick([8, 8, 9, 10, 12, 13]), own.from(6, 8)] : [8, 9 - i + 2]) as [number, number]);
      const found = wish.flatMap(([long, deep]): Draft[] => {
        // Along the corridor it takes `a` tiles, away from it `b`.
        const [a, b] = across ? [deep, long] : [long, deep];
        const rect: Rect = dir === 'up' ? { x: side === 'right' ? r.x - 1 - b : r.x + r.w + 1, y: r.y + r.h - t - a, w: b, h: a }
          : { x: dir === 'left' ? r.x + r.w - t - a : r.x + t, y: side === 'bottom' ? r.y - 1 - b : r.y + r.h + 1, w: a, h: b };
        const most = Math.min(a - 3, all - t - 2);
        if (most < 0 || !fits(rect)) return [];
        const o = most < 1 ? most : own.from(1, most), length = from + t + o + 3;
        const door: Point[] = [0, 1].map((i) => (dir === 'up' ? { x: side === 'right' ? r.x - 1 : r.x + r.w, y: r.y + r.h - 1 - t - o - i } : { x: dir === 'left' ? r.x + r.w - 1 - t - o - i : r.x + t + o + i, y: side === 'bottom' ? r.y - 1 : r.y + r.h }));
        return [{ rect, door, side, arm, length }];
      })[0];
      if (found) add(found);
      t += found ? (across ? found.rect.h : found.rect.w) + 1 + gap : 1;
    }
  };
  for (const r of runs) {
    // Both halves of an even building roll the same numbers.
    const own = (k: number) => dice(mix(seed, even ? r.dir === 'up' ? 1 : 2 : 3 + r.arm, r.from, k));
    if (r.dir === 'up') for (const [k, side] of (even && r.arm ? (['left', 'right'] as const) : (['right', 'left'] as const)).entries()) along(r.rect, side, r.arm, r.from, r.dir, own(k));
    else for (const [k, side] of (['bottom', 'top'] as const).entries()) along(r.rect, side, r.arm, r.from, r.dir, own(k));
    if (!r.last) continue;
    // One at the end, looking down the corridor.
    const w = own(7).pick([10, 12, 13]), h = own(8).from(6, 8), { x, y } = r.rect;
    const rect: Rect = r.dir === 'up' ? { x: x + 1 - Math.floor(w / 2), y: y - 1 - h, w, h } : { x: r.dir === 'left' ? x - 1 - w : x + r.rect.w + 1, y: y + 1 - Math.floor(h / 2), w, h };
    const door: Point[] = r.dir === 'up' ? [{ x: x + 1, y: y - 1 }, { x: x + 2, y: y - 1 }] : [0, 1].map((i) => ({ x: r.dir === 'left' ? x - 1 : x + r.rect.w, y: y + 1 + i }));
    if (fits(rect)) add({ rect, door, side: r.dir === 'up' ? 'bottom' : r.dir === 'left' ? 'right' : 'left', arm: r.arm, length: r.from + (r.dir === 'up' ? r.rect.h : r.rect.w) });
  }
  // Beside the hall there is space for more, with doors to it.
  if (hall[0]!.h === 7) for (const side of ['right', 'left'] as const) along(hall[0]!, side, 0, 0, 'up', dice(mix(seed, 99, even ? 0 : side === 'left' ? 1 : 2)));
  if (hall.length > 1 && hall[1]!.w === wide) for (const side of ['right', 'left'] as const) along(hall[1]!, side, 0, 0, 'up', dice(mix(seed, 98, even ? 0 : side === 'left' ? 1 : 2)));

  const slots = drafts.map(({ rect, door, side, arm, length }, i): Slot => {
    const own = dice(mix(seed, 1000 + (even ? 0 : i), rect.w, rect.h)), clear = kept(rect, door, side), pieces: Piece[] = [{ rect, spots: seats(rect, clear, own), clear }];
    // Inside the hall itself there is no corridor to build.
    return { door, pieces, arm, length: hall.some((h) => door.some((p) => meet(grown({ ...p, w: 1, h: 1 }, 1), h))) && !runs.some((r) => door.some((p) => meet({ x: p.x - 1, y: p.y, w: 3, h: 1 }, r.rect) || meet({ x: p.x, y: p.y - 1, w: 1, h: 3 }, r.rect))) ? 0 : length };
  });
  for (let n = 1; n < 4; n++) for (const [i, slot] of slots.entries()) {
    if (slot.pieces.length < n) continue;
    const { side } = drafts[i]!, before = slot.pieces[n - 1]!.rect, own = dice(mix(seed, 2000 + (even ? 0 : i), n, before.w)), upright = side === 'top' || side === 'bottom';
    const narrow = own.pick([0, 0, 1, 2]), sizes = upright ? [7, 6, 5] : [own.from(9, 10), 9, 8];
    const slim = upright ? (before.w - 2 * narrow >= 8 ? narrow : 0) : before.h - 2 * narrow >= 6 ? narrow : 0;
    // It begins where the wall was, so that both become one room.
    const annexe = sizes.map((a): Rect => (side === 'bottom' ? { x: before.x + slim, y: before.y - a, w: before.w - 2 * slim, h: a } : side === 'top' ? { x: before.x + slim, y: before.y + before.h, w: before.w - 2 * slim, h: a }
      : side === 'right' ? { x: before.x - a, y: before.y + slim, w: a, h: before.h - 2 * slim } : { x: before.x + before.w, y: before.y + slim, w: a, h: before.h - 2 * slim })).find((r) => fits(r, slot.pieces.map((p) => p.rect)));
    if (!annexe) continue;
    const row = upright ? Array.from({ length: annexe.w }, (_, k) => ({ x: annexe.x + k, y: side === 'bottom' ? annexe.y + annexe.h - 1 : annexe.y })) : Array.from({ length: annexe.h }, (_, k) => ({ x: side === 'right' ? annexe.x + annexe.w - 1 : annexe.x, y: annexe.y + k }));
    taken.push(annexe);
    slot.pieces.push({ rect: annexe, spots: seats(annexe, row, own), clear: row });
  }
  const good = slots.map(reachable).filter((s) => s.pieces[0]!.spots.length), entry = hall[0]!, ex = entry.x + entry.w / 2 - 1;
  good.sort((a, b) => a.length - b.length || a.door[0]!.y - b.door[0]!.y || a.door[0]!.x - b.door[0]!.x);
  // The office is a small room near the entrance.
  const size = (s: Slot) => s.pieces[0]!.rect.w * s.pieces[0]!.rect.h, office = shape === 'palace' ? good[0]! : good.slice(0, 4).toSorted((a, b) => size(a) - size(b))[0]!;
  return { shape, hall, entrance: [{ x: ex, y: H - 1 }, { x: ex + 1, y: H - 1 }], runs, slots: [office, ...good.filter((s) => s !== office)], court };
}

export const desksIn = (p: Plan) => p.slots.reduce((n, s) => n + s.pieces.reduce((m, x) => m + x.spots.length, 0), 0);

const known = new Map<string, Plan>();
/** The plan of a building. The headquarters are always even. The same dice always give the same one, so it is only drawn once. */
export function planOf(number: number, main = false): Plan {
  const key = `${number} ${main}`, was = known.get(key);
  if (was) return was;
  const shape = main ? 'palace' : shapes[mix(number, 1) % shapes.length]!, even = main || mix(number, 2) % 3 === 0;
  let best: Plan | undefined;
  // Some drafts leave too much land unused. The first that is good enough counts, or else the best.
  for (let i = 0; i < 6; i++) {
    const plan = draw(shape, mix(number, 3, i), even);
    if (!best || worth(plan) > worth(best)) best = plan;
    if (worth(best) >= enough.desks + 4 * enough.slots) break;
  }
  if (known.size > 2000) known.clear();
  known.set(key, best!);
  return best!;
}
const enough = { desks: 54, slots: 8 };
const worth = (p: Plan) => Math.min(desksIn(p), enough.desks) + 4 * Math.min(p.slots.length, enough.slots);
