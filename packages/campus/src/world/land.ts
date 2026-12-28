// Where plots, streets and the river are. The land has no end and is the same for a seed whether or
// not anybody has built there, so that a campus can grow without anything having to move.
//
// The plots stand in columns, and every other column is half a plot lower, as with bricks on their
// side. So each has six neighbours, the streets do not run straight through, and it does not look
// like a chessboard.
import { hash, mix, noise } from './chance.ts';
import type { FreePlot, Plot } from './config.ts';
import type { Rect } from './types.ts';

/** The part of a plot for the building, with all that can still be added to it. */
export const planSize = { w: 52, h: 36 };
/** Below it, for the way to the door and the landmark. */
export const yard = 8;
export const plotSize = { w: planSize.w + 2, h: planSize.h + yard };
/** Between two columns, for a street from north to south. */
export const lane = 6;
/** Below each plot, for its own street from one lane to the next. */
const front = 4;
const pitch = { x: plotSize.w + lane, y: plotSize.h + front };
/** What the river takes, next to the street in its lane. */
export const riverLand = 11;

/** What follows from the seed alone, worked out once: it is asked for thousands of times. */
const facts = (seed: string) => {
  let f = known.get(seed);
  if (!f) {
    if (known.size > 100) known.clear();
    const river = hash(seed, 'river');
    known.set(seed, (f = { river, column: [1, 2, 0, -1][river % 4]!, nature: hash(seed, 'nature'), lanes: hash(seed, 'lane'), streets: hash(seed, 'street'), turn: (hash(seed, 'district') % 100) / 100, park: hash(seed, 'park') % 6 }));
  }
  return f;
};
const known = new Map<string, { river: number; column: number; nature: number; lanes: number; streets: number; turn: number; park: number }>();

/** The river flows between the columns `river - 1` and `river`. */
export const riverColumn = (seed: string): number => facts(seed).column;

export function plotRect(seed: string, { col, row }: Plot): Rect {
  const x = col * pitch.x - plotSize.w / 2 + (col >= riverColumn(seed) ? riverLand : 0);
  return { x, y: row * pitch.y + (col & 1 ? pitch.y / 2 : 0) - plotSize.h / 2, ...plotSize };
}
/** All the land that belongs to a plot: half of the lanes beside it, and the street below. That of two plots never overlaps. */
export const landOf = (r: Rect): Rect => ({ x: r.x - lane / 2, y: r.y, w: r.w + lane, h: r.h + front });
/** Which plot, with its street and the lane on its left, this column of tiles is in, and which row. */
export function plotAt(seed: string, x: number, y: number): Plot {
  const river = riverColumn(seed), edge = plotRect(seed, { col: river, row: 0 }).x - lane - riverLand;
  const col = Math.floor(((x >= edge ? x - Math.min(riverLand, x - edge) : x) + plotSize.w / 2 + lane) / pitch.x);
  return { col, row: rowAt(col, y) };
}
export const rowAt = (col: number, y: number) => Math.floor((y - (col & 1 ? pitch.y / 2 : 0) + plotSize.h / 2) / pitch.y);

/** Steps from one plot to a neighbour, as on a board of hexagons. */
export function apart(a: Plot, b: Plot): number {
  const s = (p: Plot) => p.row - (p.col - (p.col & 1)) / 2;
  const dc = a.col - b.col, ds = s(a) - s(b);
  return Math.max(Math.abs(dc), Math.abs(ds), Math.abs(dc + ds));
}
export const middle: Plot = { col: 0, row: 0 };
/** Rings around the headquarters. */
export const plotDistance = (p: Plot) => apart(p, middle);
/** So far out, in rings, may a building stand that comes from a file. There is space for 1260 of them, and more would be a world too large to draw. */
export const farthest = 20;
export const samePlot = (a: Plot, b: Plot) => a.col === b.col && a.row === b.row;
export const plotKey = (p: Plot) => `${p.col},${p.row}`;

/** The six around it, clockwise from the top. */
export function around({ col, row }: Plot): Plot[] {
  const d = col & 1;
  return [{ col, row: row - 1 }, { col: col + 1, row: row - 1 + d }, { col: col + 1, row: row + d }, { col, row: row + 1 }, { col: col - 1, row: row + d }, { col: col - 1, row: row - 1 + d }];
}
/** All that are this far from the middle, beginning somewhere that the seed says. */
export function ring(seed: string, n: number): Plot[] {
  if (!n) return [middle];
  let at: Plot = { col: 0, row: -n };
  const all: Plot[] = [];
  for (const side of [2, 3, 4, 5, 0, 1]) for (let i = 0; i < n; i++) {
    all.push(at);
    at = around(at)[side]!;
  }
  const first = hash(seed, 'ring', n) % all.length;
  return [...all.slice(first), ...all.slice(0, first)];
}

export type Wild = 'lake' | 'forest' | 'rocks' | 'orchard' | 'stones';
/** Some plots stay free for good: a lake or a wood to steer by. One of the first six is one, later about one in seven. */
export function wild(seed: string, p: Plot): Wild | null {
  const n = apart(p, middle), { nature, park } = facts(seed);
  if (!n) return null;
  if (n === 1) return samePlot(p, around(middle)[park]!) ? 'lake' : null;
  return mix(nature, p.col, p.row) % 7 === 0 ? (['lake', 'forest', 'rocks', 'orchard', 'stones'] as const)[mix(nature, p.col, p.row, 1) % 5]! : null;
}

/** Those that nobody has, nearest to the middle first, up to one ring beyond the outermost building. */
export function freePlots(config: { seed: string; buildings: readonly { plot: Plot }[] }): FreePlot[] {
  const { seed, buildings } = config, taken = new Set(buildings.map((b) => plotKey(b.plot)));
  const last = Math.max(1, ...buildings.map((b) => apart(b.plot, middle))) + 1, free: FreePlot[] = [];
  // Further out only if nothing else is left.
  for (let n = 1; n <= last && (n <= farthest || !free.length); n++) for (const plot of ring(seed, n)) if (!taken.has(plotKey(plot)) && !wild(seed, plot)) free.push({ plot, rect: plotRect(seed, plot), ring: n });
  return free;
}

/** Ways bend in steps of three tiles, by one tile at most, so that they are never less than two wide. */
export const stride = (n: number) => Math.floor(n / 3) * 3;
/** The left edge of the street in the lane to the left of a column. It is 3 wide and bends a little. */
export function laneAt(seed: string, col: number, y: number): number {
  const left = plotRect(seed, { col, row: 0 }).x - lane - (col === riverColumn(seed) ? riverLand : 0);
  return left + 1 + Math.round(noise(facts(seed).lanes + col, stride(y), 0, 9) * 2);
}
/** The top of the street before a plot. It is 3 wide. */
export function streetAt(seed: string, p: Plot, x: number): number {
  const r = plotRect(seed, p);
  return r.y + r.h + Math.round(noise(mix(facts(seed).streets, p.col, p.row), stride(x), 0, 11));
}
/** From where to where the river is, in a row of tiles. */
export function riverAt(seed: string, y: number): [from: number, to: number] {
  const s = facts(seed).river, end = plotRect(seed, { col: riverColumn(seed), row: 0 }).x;
  const from = end - riverLand + 1 + Math.round(noise(s, y, 0, 14) * 4);
  return [from, from + 4 + Math.round(noise(s, y, 9, 20) * 2)];
}

/** Which part of the land it is in, seen from the middle. Each has its own trees. */
export const district = (seed: string, p: Plot): number => {
  if (samePlot(p, middle)) return 0;
  const angle = Math.atan2(p.row + (p.col & 1 ? 0.5 : 0), p.col * 1.1) / (2 * Math.PI) + 1 + facts(seed).turn;
  return 1 + (Math.floor(angle * 5) % 5);
};
