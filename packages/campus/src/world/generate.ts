// One world at a time. The last picture is immutable: a change of occupant shares all its
// terrain and furniture. Nothing about the result depends on having that picture to hand.
import { byText, deskId } from './allocate.ts';
import { interiors, look, type PropKind } from './catalogue.ts';
import { dice, hash, mix, mix2, noise } from './chance.ts';
import { sizes, type BuildingPlace, type CampusConfig, type TownPlace } from './config.ts';
import { district, gap, heights, laneAt, layout, margin, middle, nextThing, plotKey, riverAt, riverLand, riverSide, samePlot, square, streetAt, things, townSeed, unclaimed, wide, type Cell, type Column } from './land.ts';
import { Ground, theMap, type Building, type Desk, type Point, type Prop, type Rect, type Town, type World } from './types.ts';

const inside = (r: Rect, x: number, y: number) => x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h;
const grown = (r: Rect, by: number): Rect => ({ x: r.x - by, y: r.y - by, w: r.w + 2 * by, h: r.h + 2 * by });
const byId = (a: { id: string }, b: { id: string }) => byText(a.id, b.id);
const visible = (t: TownPlace) => !t.hidden && !t.closed;

let last: { key: string; world: World } | undefined;
export function generate(config: CampusConfig, place = theMap): World {
  const town = config.towns.find((t) => t.id === place && visible(t));
  place = town?.id ?? theMap;
  const seed = town ? townSeed(town.dice) : config.seed;
  const buildings = config.buildings.filter((b) => !b.closed && b.town === place).sort(byId);
  const towns = town ? [] : config.towns.filter(visible).sort(byId);
  const tasks = town ? new Map<string, BuildingPlace[]>() : Map.groupBy(config.buildings.filter((b) => !b.closed && b.prefix).sort(byId), (b) => b.town);
  const next = unclaimed(config, place)[0]!.plot, columns = layout([...things(config, place), nextThing(next, place)]);
  const cells = new Map(columns.flatMap((c) => c.cells).map((c) => [plotKey(c.plot), c]));
  const miniatures = towns.map((t) => miniature(cells.get(plotKey(t.plot!))!, t, tasks.get(t.id) ?? []));
  // An imported building can have its fields in a different order.
  const plans = buildings.map((b) => [b.id, b.prefix, b.name, b.label, b.plot!.col, b.plot!.row, b.size, b.style, b.motif, b.hue, b.dice]);
  const key = JSON.stringify([3, seed, place, town?.landmark, town?.scenery, plans, miniatures, next]);
  const base = last?.key === key ? last.world : landscape(seed, place, town, buildings, miniatures, columns, cells.get(plotKey(next))!);
  const seats = Map.groupBy(config.desks, (d) => d.building);
  const full = base.buildings.map((b) => {
    const who = new Map(seats.get(b.id)?.map((d) => [d.spot, d.agent]));
    let changed = false;
    const desks = b.desks.map((d, i) => {
      const agent = who.get(i) ?? null;
      if (agent === d.agent) return d;
      changed = true;
      return { ...d, agent };
    });
    return changed ? { ...b, desks } : b;
  });
  if (base === last?.world && full.every((b, i) => b === base.buildings[i])) return base;
  const revision = hash(key, JSON.stringify(full.map((b) => b.desks.map((d) => d.agent)))).toString(36);
  const world = { ...base, buildings: full, revision };
  last = { key, world };
  return world;
}

function landscape(seed: string, place: string, town: TownPlace | undefined, buildings: BuildingPlace[], miniatures: Town[], columns: Column[], site: Cell): World {
  const cells = columns.flatMap((c) => c.cells), main = cells.find((c) => samePlot(c.plot, middle))!, { x, y } = main;
  const side = riverSide(seed), all = frame(cells.map((c) => c.rect), 0), scenery = town?.scenery ?? 'meadow';
  const map = new Canvas({ x: all.x - (side < 0 ? riverLand : margin), y: all.y - margin, w: all.w + margin + (side ? riverLand : margin), h: all.h + 2 * margin });
  lay(map, seed);
  if (side) for (let j = map.bounds.y; j < map.bounds.y + map.bounds.h; j++) {
    const [from, to] = riverAt(seed, side, side > 0 ? all.x + all.w : all.x, j);
    for (let i = from; i <= to; i++) map.set(i, j, Ground.water);
  }
  const wild = outskirts(map, seed, cells);
  ways(map, seed, columns, side);
  const spawn = { x, y: y + 3 };
  const exits = town ? [{ x: x + 4, y: y + 3, w: 3, h: 1 }] : [];
  const landmark = town ? { kind: town.landmark, at: { x: x - 8, y: y + 1, w: 4, h: 4 } } : null;
  map.fill({ x: x - wide / 2, y: y + 1, w: wide, h: square }, (i, j) => map.pave(i, j, Ground.plaza));
  if (landmark) map.block(landmark.at);
  for (const t of miniatures) {
    map.block(t.rect);
    map.fill(t.gate, (i, j) => map.set(i, j, Ground.plaza));
  }
  const rect = { x: site.x - 5, y: site.y - 6, w: 10, h: 7 };
  map.block(rect);
  const houses = buildings.map((b) => raise(map, b, cells.find((c) => samePlot(c.plot, b.plot!))!, town?.project ?? ''));
  for (const b of buildings) verge(map, b, cells.find((c) => samePlot(c.plot, b.plot!))!);
  furniture(map, seed, columns);
  plant(map, seed, columns, wild, scenery);
  return {
    revision: '', place, bounds: map.bounds, spawn, ground: map.ground, solid: map.solid, buildings: houses, towns: miniatures,
    exits, landmark, vacant: { rect, sign: { x: site.x, y: site.y }, stand: { x: site.x, y: site.y + 1 } }, scenery, props: map.props,
  };
}

function miniature({ x, y, rect: plot }: Cell, t: TownPlace, tasks: BuildingPlace[]): Town {
  const rect = { x: x - 8, y: y - 12, w: 16, h: 13 }, gate = { x: x - 1, y, w: 2, h: 1 };
  const landmarkAt = { x: x - 2, y: y - 9, w: 4, h: 4 };
  const sites = [[-7, -9], [4, -8], [-6, -4], [4, -4], [-3, -12], [1, -12], [-7, -12], [5, -12]] as const;
  const houses = tasks.slice(0, sites.length).map(({ hue, style }, i) => {
    const [dx, dy] = sites[i]!;
    return { at: { x: x + dx, y: y + dy, w: 3, h: 3 }, hue, style };
  });
  return {
    id: t.id, project: t.project, name: t.label ?? (t.project || 'No project'), plot, rect, gate, stand: { x, y: y + 1 },
    houses, hue: t.hue, style: t.style, landmark: t.landmark, landmarkAt, sign: { x, y },
  };
}

function frame(all: Rect[], by: number): Rect {
  const x = Math.min(...all.map((r) => r.x)) - by, y = Math.min(...all.map((r) => r.y)) - by;
  return { x, y, w: Math.max(...all.map((r) => r.x + r.w)) + by - x, h: Math.max(...all.map((r) => r.y + r.h)) + by - y };
}

/** The tiles, by their place in the world. Whatever is outside is left out. */
class Canvas {
  readonly bounds: Rect;
  readonly ground: Uint8Array;
  readonly solid: Uint8Array;
  /** Nothing can be planted here: it is paved, built on or taken. */
  readonly taken: Uint8Array;
  readonly props: Prop[] = [];

  constructor(bounds: Rect) {
    this.bounds = bounds;
    const n = bounds.w * bounds.h;
    this.ground = new Uint8Array(n);
    this.solid = new Uint8Array(n);
    this.taken = new Uint8Array(n);
  }
  block(r: Rect) {
    this.fill(r, (x, y) => {
      const k = this.at(x, y);
      this.solid[k] = 1;
      this.taken[k] = 2;
    });
  }
  /** -1 if it is outside. */
  at(x: number, y: number): number {
    const { bounds: b } = this, i = x - b.x, j = y - b.y;
    return i < 0 || j < 0 || i >= b.w || j >= b.h ? -1 : j * b.w + i;
  }
  is(x: number, y: number): number {
    return this.ground[this.at(x, y)] ?? -1;
  }
  set(x: number, y: number, to: number) {
    const i = this.at(x, y);
    if (i < 0) return;
    this.ground[i] = to;
    this.solid[i] = Number(to === Ground.water || to === Ground.wall);
    this.taken[i] = Number(to !== Ground.grass && to !== Ground.meadow);
  }
  /** A way goes over water on a bridge, and leaves alone what is better than itself. */
  pave(x: number, y: number, to: number = Ground.path) {
    const now = this.is(x, y);
    if (now === Ground.water) this.set(x, y, Ground.bridge);
    else if (now === Ground.grass || now === Ground.meadow || (now === Ground.path && to === Ground.plaza)) this.set(x, y, to);
  }
  fill(r: Rect, f: (x: number, y: number) => void) {
    for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) f(x, y);
  }
  /** Puts something there if all of its tiles are free. `on`: the ground that it needs, if not grass. */
  put(kind: PropKind, x: number, y: number, variant: number, on?: number): boolean {
    const { w, h, flat } = look(kind);
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) {
      const k = this.at(i, j);
      if (k < 0 || (on === undefined ? this.taken[k] : this.ground[k] !== on || this.taken[k]! > 1)) return false;
    }
    this.fill({ x, y, w, h }, (i, j) => { const k = this.at(i, j); this.taken[k] = 2; if (!flat) this.solid[k] = 1; });
    this.props.push({ kind, at: { x, y }, w, h, variant });
    return true;
  }
}

// --- streets --------------------------------------------------------------

/**
 * Before each door there is a street, from one lane next to the column to the other. The lane between two columns reaches from the
 * highest street of both to the lowest. So every street leads to all others, and none ends nowhere.
 */
function ways(map: Canvas, seed: string, columns: Column[], river: number) {
  const main = { plot: middle, y: 0 }, lanes = columns.slice(1);
  // With a single column, its lane is on the right.
  const lone = { col: 1, x: columns[0]!.x + wide + gap };
  if (!lanes.length) lanes.push({ ...lone, cells: [] });
  for (const c of lanes) {
    const i = columns.indexOf(c), doors = [...(columns[i < 0 ? 0 : i - 1]!.cells), ...c.cells], ends = doors.map((d) => streetAt(seed, d, c.x - wide / 2 - gap));
    for (let y = Math.min(...ends); y < Math.max(...ends) + 3; y++) for (let i = 0, x = laneAt(seed, c, y); i < 3; i++) map.pave(x + i, y);
  }
  columns.forEach((c, i) => {
    const left = i ? c : null, right = columns[i + 1] ?? (columns.length === 1 ? lone : null);
    for (const d of c.cells) {
      const from = left ? laneAt(seed, left, d.y + 1) : d.x - 1, to = right ? laneAt(seed, right, d.y + 1) + 3 : d.x + 2;
      for (let x = from; x < to; x++) for (let j = 0, y = streetAt(seed, d, x); j < 3; j++) map.pave(x, y + j);
      map.fill({ x: d.x - 1, y: d.y + 1, w: 3, h: streetAt(seed, d, d.x) - d.y }, (x, y) => map.pave(x, y));
    }
  });
  if (!river) return;
  // The street nearest to the main one goes on over a bridge, to a place with a view.
  const c = columns.at(river > 0 ? -1 : 0)!, d = c.cells.toSorted((a, b) => Math.abs(a.y - main.y - 4) - Math.abs(b.y - main.y - 4))[0]!, end = d.x + river * (wide / 2 + 14);
  for (let x = Math.min(d.x, end); x <= Math.max(d.x, end); x++) for (let j = 0, y = streetAt(seed, d, x); j < 3; j++) map.pave(x, y + j);
  const y = streetAt(seed, d, end), x = end + (river > 0 ? -2 : 1);
  map.put('bench', x, y - 1, hash(seed, 'view') % 4);
  for (const i of [-1, 2]) map.put('flowers', x + i, y - 1, 0);
}
/** Lamps and now and then a bench along the streets, and a signpost where a street meets a lane. */
function furniture(map: Canvas, seed: string, columns: Column[]) {
  columns.forEach((c, i) => {
    for (const d of c.cells) {
      const s = hash(seed, 'lamps', d.plot.col, d.plot.row);
      if (i) { const x = laneAt(seed, c, d.y); for (const at of [x + 3, x - 1]) if (map.is(x + 1, d.y) === Ground.path && map.put('signpost', at, d.y, s % 4)) break; }
      if (samePlot(d.plot, middle)) continue;
      for (let x = d.x - wide / 2 + 1 + (s % 3), n = 0; x < d.x + wide / 2; x += 5, n++) {
        const y = streetAt(seed, d, x), at = y > d.y + 1 ? y - 1 : y + 3;
        if (map.is(x, y) !== Ground.path) continue;
        if (mix(s, n) % 4 === 0) map.put('bench', x, at, mix(s, n, 1) % 4);
        else if (n & 1) map.put('lamp', x, at, 0);
      }
    }
  });
}
/** Along the front of a building, on either side of its door: what grows there is the same all along. */
function verge(map: Canvas, b: BuildingPlace, { x, y }: Cell) {
  const d = dice(mix(b.dice, 6)), kind = d.pick(['flowers', 'flowers', 'hedge', 'bush', null] as const);
  if (kind) for (let i = 2; i < wide / 2; i++) for (const at of [x - i - 1, x + i]) if (d.chance(kind === 'bush' ? 0.4 : 0.85)) map.put(kind, at, y + 1, b.hue % 4);
}

// --- land -----------------------------------------------------------------

function lay(map: Canvas, seed: string) {
  const { x: x0, y: y0, w, h } = map.bounds, s = hash(seed, 'meadow'), size = 4;
  // Chance at every fourth tile, and what is between them by the nearest, with a ragged edge.
  const cols = Math.ceil(w / size) + 2, gx = Math.floor(x0 / size), row = new Float64Array(cols);
  for (let y = y0, last = NaN; y < y0 + h; y++) {
    const gy = Math.floor(y / size);
    if (gy !== last) for (let i = 0; i < cols; i++) row[i] = noise(s, (gx + i) * size, gy * size, 22);
    last = gy;
    for (let x = x0; x < x0 + w; x++) if (row[Math.floor(x / size) - gx]! + (mix2(s, x, y) & 15) / 130 > 0.68) map.ground[map.at(x, y)] = Ground.meadow;
  }
}
interface Wild { kind: 'lake' | 'orchard' | 'stones' | 'rocks'; rect: Rect }
/**
 * Lakes, orchards and rings of stones to steer by, around what is built. They have their places on the land and stay there until a
 * building needs it.
 */
function outskirts(map: Canvas, seed: string, cells: Cell[]): Wild[] {
  const { bounds: b } = map, across = 26, down = 20, all: Wild[] = [], s = hash(seed, 'nature'), built = cells.map((c) => grown(c.rect, 2));
  for (let j = Math.floor(b.y / down); j * down < b.y + b.h; j++) for (let i = Math.floor(b.x / across); i * across < b.x + b.w; i++) {
    const n = mix(s, i, j), rect = { x: i * across + (n % 6), y: j * down + ((n >>> 4) % 5), w: 20, h: 15 }, kind = (['lake', 'lake', 'orchard', 'stones', 'rocks'] as const)[(n >>> 8) % 5]!;
    if (rect.x < b.x || rect.y < b.y || rect.x + rect.w > b.x + b.w || rect.y + rect.h > b.y + b.h || built.some((r) => meet(r, rect))) continue;
    let wet = false;
    map.fill(grown(rect, 1), (x, y) => { wet ||= map.is(x, y) === Ground.water; });
    if (wet) continue;
    if (kind === 'lake') lake(map, seed, rect);
    all.push({ kind, rect });
  }
  return all;
}
const meet = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
function lake(map: Canvas, seed: string, r: Rect) {
  const s = hash(seed, 'lake', r.x, r.y), cx = r.x + r.w / 2, cy = r.y + r.h / 2;
  map.fill(r, (x, y) => {
    const far = Math.hypot((x - cx) / (r.w / 2 - 1), (y - cy) / (r.h / 2 - 1)) + (noise(s, x, y, 7) - 0.5) * 0.7;
    if (far < 0.85) map.set(x, y, Ground.water);
  });
}

const treesOf: PropKind[][] = [['oak', 'birch', 'oak'], ['pine', 'pine', 'birch'], ['birch', 'cherry', 'cherry'], ['maple', 'oak', 'maple'], ['oak', 'willow', 'oak'], ['pine', 'maple', 'birch']];
const lowOf: PropKind[][] = [['flowers', 'bush'], ['mushrooms', 'stump', 'rock'], ['flowers', 'flowers', 'bush'], ['mushrooms', 'log', 'bush'], ['bush', 'flowers', 'rock'], ['rock', 'boulder', 'stump']];

/** Trees and smaller things, wherever there is still room: dense where nobody has built, and only a few between buildings. */
function plant(map: Canvas, seed: string, columns: Column[], wild: Wild[], scenery: string) {
  const { x: x0, y: y0, w, h } = map.bounds, s = hash(seed, 'trees'), step = 3, first = columns[0]!;
  // From the first building of a column to its last, with a little around it.
  const ends = columns.map((c) => [c.cells[0]!.rect.y - 3, c.cells.at(-1)!.rect.y + c.cells.at(-1)!.rect.h + 1] as const);
  for (let y = Math.ceil(y0 / step) * step; y < y0 + h - 2; y += step) for (let x = Math.ceil(x0 / step) * step; x < x0 + w - 2; x += step) {
    if (map.taken[map.at(x, y)]) {
      if (map.is(x, y) === Ground.water) water(map, s, x, y);
      continue;
    }
    const roll = mix2(s, x, y), place = wild.find((r) => inside(r.rect, x, y));
    // In an orchard they stand in rows, and a ring of stones has nothing in the middle.
    if (place?.kind === 'orchard') {
      if (x % 6 === 0 && y % 6 === 0) map.put('apple', x, y, roll % 4);
      continue;
    }
    if (place?.kind === 'stones') {
      const { rect: r } = place, far = Math.hypot(x - r.x - r.w / 2, (y - r.y - r.h / 2) * 1.35);
      if (far > 6 && far < 10) map.put('menhir', x, y, roll % 4);
      if (far < 11) continue;
    }
    const col = Math.floor((x - first.x + wide / 2 + gap / 2) / (wide + gap)), end = ends[col], town = !!end && y >= end[0] && y < end[1], d = district(seed, x, y);
    const trees = place?.kind === 'lake' ? ['willow' as const, ...treesOf[d]!] : flora(scenery, d), low = place?.kind === 'rocks' ? (['rock', 'boulder', 'bush'] as const) : lowOf[d]!;
    const dense = town ? 0.15 : place?.kind === 'rocks' ? 0.1 : place?.kind === 'lake' ? 0.3 : 0.5, clearing = dense > 0.3 ? noise(s, x, y, 17) : 0.5, p = (roll >>> 8) / 2 ** 24;
    if (p < dense * (0.4 + 1.2 * clearing)) map.put(trees[roll % trees.length]!, x + (roll & 1), y + ((roll >> 1) & 1), (roll >>> 2) % 4);
    else if (p > (place?.kind === 'rocks' ? 0.6 : 0.88)) map.put(low[roll % low.length]!, x + (roll & 1), y + ((roll >> 1) & 1), (roll >>> 2) % 4);
  }
}
function water(map: Canvas, s: number, x: number, y: number) {
  const roll = mix(s, x, y, 5), shore = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => { const g = map.is(x + dx! * 2, y + dy! * 2); return g === Ground.grass || g === Ground.meadow; });
  if (roll % 97 === 0) map.put('boat', x, y, roll % 4, Ground.water);
  else if (roll % (shore ? 3 : 11) === 0) map.put(shore ? 'reeds' : 'lily', x, y, (roll >>> 4) % 4, Ground.water);
}

const groves: Record<string, PropKind[]> = {
  blossom: ['cherry', 'cherry', 'birch'], autumn: ['maple', 'apple', 'maple'], pines: ['pine', 'pine', 'oak'],
  coast: ['willow', 'birch'], snow: ['pine', 'birch', 'pine'], desert: ['boulder', 'stump', 'rock'], marsh: ['willow', 'willow', 'oak'],
};
const flora = (scenery: string, d: number) => Object.hasOwn(groves, scenery) ? groves[scenery]! : treesOf[d]!;

// Count desks from the door, leaving a two-tile cross aisle in every row. Each size is a
// prefix of this list, so that even the back wall can move without disturbing a chair.
const row = [-3, 1, -7, 5];
const desksInRow = (n: number, columns = row) => columns.map((x) => ({ x, y: -4 * n }));
const spots = [
  ...desksInRow(1, row.slice(0, 2)), ...desksInRow(2), ...desksInRow(1, row.slice(2)),
  ...desksInRow(3), ...desksInRow(4), ...desksInRow(5),
];

function raise(map: Canvas, b: BuildingPlace, { x, y, rect: plot }: Cell, project: string): Building {
  const doors = [{ x: x - 1, y }, { x, y }], h = heights[b.size]!, rect = { x: x - wide / 2, y: y - h + 1, w: wide, h };
  // A raised centre gable or a stepped wing on one side. All setbacks are outside the desk aisles.
  const inset = (b.dice >> 2) & 3, left = inset & 1 ? 2 : 0, right = inset & 2 ? 2 : 0;
  const roofs = inset ? [
    { ...rect, y: rect.y + 1, h: h - 1 },
    { x: rect.x + left, y: rect.y, w: wide - left - right, h: 3 },
  ] : [rect];
  const floors = roofs.map((r) => grown(r, -1));
  for (const r of roofs) map.fill(r, (i, j) => map.set(i, j, Ground.wall));
  for (const f of floors) map.fill(f, (i, j) => map.set(i, j, Ground.floor));
  for (const p of doors) map.set(p.x, p.y, Ground.door);
  const desks = spots.slice(0, sizes[b.size]).map(({ x: dx, y: dy }, i): Desk => {
    const at = { x: x + dx, y: y + dy }, seat = { x: at.x + Number(dx < 0), y: at.y + 1 };
    map.block({ ...at, w: 2, h: 1 });
    map.block({ ...seat, w: 1, h: 1 });
    return { id: deskId(b.id, i), agent: null, at, seat, facing: 'up', stand: { x: seat.x, y: seat.y + 1 } };
  });
  const d = dice(b.dice), theme = Object.hasOwn(interiors, b.motif) ? interiors[b.motif]! : interiors.library!;
  const back = floors.at(-1)!;
  for (let i = back.x; i < back.x + back.w;) {
    const kind = d.pick(theme.wall);
    i += map.put(kind, i, back.y, d.below(4), Ground.floor) ? look(kind).w + Number(d.chance(0.25)) : 1;
  }
  // In the corners by the door. From the third size on people sit beside them, and only what is narrow leaves them their way. The two smaller ones have space there for more.
  for (const [i, j, slim] of b.size < 2 ? [[1, 2, 0], [wide - 3, 2, 0], [1, 4, 0], [wide - 3, 4, 0]] as const : [[1, 1, 1], [wide - 2, 1, 1]] as const) {
    const kinds = theme.floor.filter((k) => !slim || look(k).w === 1), kind = d.pick(kinds.length ? kinds : ['plant' as const]);
    map.put(kind, rect.x + i + (i > 1 && !slim && look(kind).w === 1 ? 1 : 0), y - j, d.below(4), Ground.floor);
  }
  map.put('rug', x - 2, y - 2, b.hue, Ground.floor);
  return {
    id: b.id, kind: b.prefix ? 'task' : b.town === theMap ? 'castle' : 'hall', project, prefix: b.prefix, name: b.label ?? b.name,
    rect, plot, size: b.size, roofs, floors, doors, desks, hue: b.hue, style: b.style, motif: b.motif, sign: { x, y },
  };
}
