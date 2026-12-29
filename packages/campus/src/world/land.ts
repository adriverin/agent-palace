// Where everything stands. A place is stored as a plot, which only says in which column it is and what
// it is above and below of. The rest follows from what is open now: the plots of a column are a stack,
// and whatever is free or closed in it takes up no land. So buildings stand close together whatever
// their size is, and they never overlap.
//
// What that means for a change: the middle never moves, and all places keep their order and their
// neighbours. When a building grows, it grows away from the main street, and only those that stand
// further out in the same column make room. A new one is added at the outside.
//
// Every other column is half a plot lower, as with bricks on their side. So the streets do not run
// straight through, and it does not look like a chessboard.
import { hash, noise } from './chance.ts';
import type { CampusConfig, FreePlot, Plot } from './config.ts';
import { theMap, type Rect } from './types.ts';

/** Of all buildings and towns: four desks with aisles between them, and walls. As it is the same for all, nothing moves to the side when one grows. */
export const wide = 16;
/** Between two columns, and between a building and the one below it: a street of three tiles that bends by one. */
export const gap = 4;
/** Before the middle there is a square, and below that some space for the sign of what stands there. */
export const square = 6;
export const below = 3;
/** How high a building of each size is, with its walls. */
export const heights: readonly number[] = [7, 11, 15, 23];
export const townHigh = 13;

/** Steps from one plot to a neighbour, as on a board of hexagons. */
export function apart(a: Plot, b: Plot): number {
  const s = (p: Plot) => p.row - (p.col - (p.col & 1)) / 2;
  const dc = a.col - b.col, ds = s(a) - s(b);
  return Math.max(Math.abs(dc), Math.abs(ds), Math.abs(dc + ds));
}
export const middle: Plot = { col: 0, row: 0 };
/** Rings around the centre. */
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

// --- stacks ---------------------------------------------------------------

/** Each column has two stacks: one that grows upwards from the main street, and one that grows downwards. The number of a row says how far out it is. */
const upwards = ({ col, row }: Plot) => col & 1 || !col ? row < 0 : row <= 0;
const stackOf = (p: Plot) => `${p.col}${upwards(p) ? '^' : 'v'}`;
const outwards = (a: Plot, b: Plot) => Math.abs(a.row) - Math.abs(b.row);

/** All that are this far from the middle, beginning somewhere that the seed says. Within a stack the inner ones come first, so that a new building stands outside of the older ones. */
export function ring(seed: string, n: number): Plot[] {
  if (!n) return [middle];
  let at: Plot = { col: 0, row: -n };
  const all: Plot[] = [];
  for (const side of [2, 3, 4, 5, 0, 1]) for (let i = 0; i < n; i++) {
    all.push(at);
    at = around(at)[side]!;
  }
  const first = hash(seed, 'ring', n) % all.length, stacks = Map.groupBy(all, stackOf);
  for (const s of stacks.values()) s.sort(outwards).reverse();
  return [...all.slice(first), ...all.slice(0, first)].map((p) => stacks.get(stackOf(p))!.pop()!);
}

/** What takes up land. */
export interface Thing {
  plot: Plot;
  high: number;
}
export interface Cell {
  plot: Plot;
  /** The row of its door, which is its lowest. The door is at the left edge of this column of tiles, half on either side. */
  x: number;
  y: number;
  /** With the street before it. No other cell comes in here. */
  rect: Rect;
}
export interface Column {
  col: number;
  x: number;
  /** From top to bottom. */
  cells: Cell[];
}

/** From left to right. Columns where nothing stands are left out. */
export function layout(things: readonly Thing[]): Column[] {
  const all = Map.groupBy(things, (t) => t.plot.col), order = [...all.keys()].sort((a, b) => a - b), zero = order.indexOf(0);
  return order.map((col, i) => {
    const stack = all.get(col)!.toSorted((a, b) => outwards(a.plot, b.plot)), x = (i - Math.max(0, zero)) * (wide + gap), left = x - wide / 2;
    // The main street runs before the middle and before the first ones above it in every other column.
    let up = col & 1 ? 2 : 8, down = up;
    const cells = stack.map(({ plot, high }): Cell => {
      if (samePlot(plot, middle)) {
        [up, down] = [1 - high, 1 + square + below];
        return { plot, x, y: 0, rect: { x: left, y: up, w: wide, h: high + square } };
      }
      const top = upwards(plot) ? up - gap - high : down;
      if (upwards(plot)) up = top; else down = top + high + gap;
      return { plot, x, y: top + high - 1, rect: { x: left, y: top, w: wide, h: high + gap } };
    });
    return { col, x, cells: cells.sort((a, b) => a.y - b.y) };
  });
}

// --- what is free ---------------------------------------------------------

/** A town keeps its land when it is imported, even under a different name. */
export const townSeed = (dice: number) => `town-${dice}`;

export const visible = (p: { hidden?: true; closed?: number }) => !p.hidden && !p.closed;
/** What one sees in a place, and what is in its middle. The site for the next one is not in it. */
export function things(config: CampusConfig, place: string): Thing[] {
  const buildings = config.buildings.filter((b) => b.town === place && visible(b)).map((b) => ({ plot: b.plot!, high: heights[b.size]! }));
  if (!buildings.some((b) => samePlot(b.plot, middle))) buildings.push({ plot: middle, high: heights[0]! });
  return place === theMap ? [...buildings, ...config.towns.filter(visible).map((t) => ({ plot: t.plot!, high: townHigh }))] : buildings;
}
/** The next one gets this land. */
export const nextThing = (plot: Plot, place: string): Thing => ({ plot, high: place === theMap ? townHigh : heights[0]! });

/** All plots that nobody has, up to one ring further out. Those of closed ones come last, and only an explicit move can take them. The first one is the vacant site. */
export function available(seed: string, places: readonly { plot: Plot | null; closed?: number }[]): Omit<FreePlot, 'rect'>[] {
  const taken = new Set<string>(), kept = new Set<string>(), free: Omit<FreePlot, 'rect'>[] = [], reserved: Omit<FreePlot, 'rect'>[] = [];
  let last = 2;
  for (const p of places) if (p.plot) {
    (p.closed ? kept : taken).add(plotKey(p.plot));
    last = Math.max(last, plotDistance(p.plot) + 1);
  }
  for (let n = 1; n <= last && (n <= farthest || !free.length); n++) for (const plot of ring(seed, n)) {
    const key = plotKey(plot), held = kept.has(key);
    if (!taken.has(key)) (held ? reserved : free).push({ plot, ring: n, kept: held });
  }
  return free.concat(reserved);
}
export function unclaimed(config: CampusConfig, place = theMap): Omit<FreePlot, 'rect'>[] {
  const town = config.towns.find((t) => t.id === place);
  if (place !== theMap && !town) return [];
  return available(town ? townSeed(town.dice) : config.seed, town ? config.buildings.filter((b) => b.town === place) : config.towns);
}
/**
 * Where something could go, and the land that it would get there. Several free plots between the same two neighbours are the
 * same place, so only the first of them is in here.
 */
export function freePlots(config: CampusConfig, place = theMap): FreePlot[] {
  const free = unclaimed(config, place), now = things(config, place), next = free[0], seen = new Set<string>();
  if (!next) return [];
  now.push(nextThing(next.plot, place));
  const stacks = Map.groupBy(now, (t) => stackOf(t.plot));
  return free.flatMap((f) => {
    const same = (t: Thing) => samePlot(t.plot, f.plot), key = stackOf(f.plot), others = (stacks.get(key) ?? []).filter((t) => !same(t));
    const spot = `${key} ${others.filter((t) => outwards(t.plot, f.plot) < 0).length}`;
    if (seen.has(spot)) return [];
    seen.add(spot);
    const at = layout([...now.filter((t) => !same(t)), nextThing(f.plot, place)]).flatMap((c) => c.cells).find((c) => samePlot(c.plot, f.plot))!;
    return [{ ...f, rect: at.rect }];
  });
}

// --- ways and water -------------------------------------------------------

/** Ways bend in steps of three tiles, by one tile, so that they are never less than two wide. */
const stride = (n: number) => Math.floor(n / 3) * 3;
const bend = (seed: number, along: number, size: number) => Math.round(noise(seed, stride(along), 0, size));
/** The left edge of the lane to the left of a column. It is 3 wide. */
export const laneAt = (seed: string, c: Pick<Column, 'col' | 'x'>, y: number): number => c.x - wide / 2 - gap + bend(hash(seed, 'lane', c.col), y, 9);
/** The top of the street before a cell. It is 3 wide, and goes over the square if there is one. */
export const streetAt = (seed: string, c: Pick<Cell, 'plot' | 'y'>, x: number): number => samePlot(c.plot, middle) ? c.y + square - 2 : c.y + 1 + bend(hash(seed, 'street', c.plot.col, c.plot.row), x, 11);

/** How far the land goes on around the outermost buildings, and on the side where a river is. */
export const margin = 10;
export const riverLand = 20;
/** Two of three places lie at a river, to the east (1) or to the west (-1) of all buildings. */
export const riverSide = (seed: string): -1 | 0 | 1 => ([0, 1, -1] as const)[hash(seed, 'river') % 3]!;
/** From where to where it is, in a row of tiles. `edge`: where the buildings end on its side. */
export function riverAt(seed: string, side: number, edge: number, y: number): [from: number, to: number] {
  const s = hash(seed, 'river'), off = 3 + Math.round(noise(s, y, 0, 14) * 4), across = 4 + Math.round(noise(s, y, 9, 20) * 2);
  return side > 0 ? [edge + off, edge + off + across] : [edge - 1 - off - across, edge - 1 - off];
}

/** Which part of the land it is in, seen from the middle. Each has its own trees. */
export const district = (seed: string, x: number, y: number): number => {
  if (Math.hypot(x, y) < 14) return 0;
  return 1 + (Math.floor((Math.atan2(y, x) / (2 * Math.PI) + 1 + (hash(seed, 'district') % 100) / 100) * 5) % 5);
};
