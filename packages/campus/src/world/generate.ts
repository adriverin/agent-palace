// One world at a time. The last picture is immutable: a change of occupant shares all its
// terrain and furniture. Nothing about the result depends on having that picture to hand.
import { byText, deskId } from './allocate.ts';
import { interiors, look, type PropKind } from './catalogue.ts';
import { dice, hash, mix, mix2, noise } from './chance.ts';
import { sizes, type BuildingPlace, type CampusConfig, type Plot, type TownPlace } from './config.ts';
import { apart, around, district, freePlots, laneAt, middle, plotAt, plotKey, plotRect, riverAt, riverColumn, rowAt, streetAt, townSeed, wild } from './land.ts';
import { Ground, theMap, type Building, type Desk, type Point, type Prop, type Rect, type Town, type World } from './types.ts';

const inside = (r: Rect, x: number, y: number) => x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h;
const grown = (r: Rect, by: number): Rect => ({ x: r.x - by, y: r.y - by, w: r.w + 2 * by, h: r.h + 2 * by });
const byId = (a: { id: string }, b: { id: string }) => byText(a.id, b.id);
const visible = (p: TownPlace | BuildingPlace) => !p.hidden && !p.closed;
const margin = 10;

let last: { key: string; world: World } | undefined;
export function generate(config: CampusConfig, place = theMap): World {
  const town = config.towns.find((t) => t.id === place && visible(t));
  place = town?.id ?? theMap;
  const seed = town ? townSeed(town.dice) : config.seed;
  const buildings = config.buildings.filter((b) => visible(b) && b.town === place).sort(byId);
  const towns = town ? [] : config.towns.filter(visible).sort(byId);
  const tasks = town ? new Map<string, BuildingPlace[]>() : Map.groupBy(config.buildings.filter((b) => visible(b) && b.prefix).sort(byId), (b) => b.town);
  const miniatures = towns.map((t) => miniature(seed, t, tasks.get(t.id) ?? []));
  const vacant = freePlots(config, place).find((f) => !f.kept)!;
  // An imported building can have its fields in a different order.
  const plans = buildings.map((b) => [b.id, b.prefix, b.name, b.label, b.plot!.col, b.plot!.row, b.size, b.style, b.motif, b.hue, b.dice]);
  const key = JSON.stringify([2, seed, place, town?.landmark, town?.scenery, plans, miniatures, vacant.plot]);
  const base = last?.key === key ? last.world : landscape(seed, place, town, buildings, towns, miniatures, vacant.plot);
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

function landscape(seed: string, place: string, town: TownPlace | undefined, buildings: BuildingPlace[], towns: TownPlace[], miniatures: Town[], vacant: Plot): World {
  const plots = [...buildings.map((b) => b.plot!), ...towns.map((t) => t.plot!), vacant, middle];
  const owned = new Set(plots.map(plotKey)), streets = network(plots);
  const map = new Canvas(frame(streets.map((p) => plotRect(seed, p)), margin));
  lay(map, seed);
  for (const p of nearby(streets)) if (wild(seed, p) === 'lake' && !owned.has(plotKey(p))) lake(map, seed, plotRect(seed, p));
  const ends = new Map<string, number[]>();
  for (const [a, b] of links(streets)) {
    const lane = avenue(map, seed, a, b);
    for (const p of [a, b]) ends.set(plotKey(p), [...(ends.get(plotKey(p)) ?? []), lane]);
  }
  for (const p of streets) street(map, seed, p, ends.get(plotKey(p)) ?? []);
  const main = plotRect(seed, middle), x = main.x + main.w / 2, y = main.y + main.h - 6;
  const spawn = { x, y: y + 3 }, scenery = town?.scenery ?? 'meadow';
  const exits = town ? [{ x: x + 4, y: y + 3, w: 3, h: 1 }] : [];
  const landmark = town ? { kind: town.landmark, at: { x: x - 8, y: y + 1, w: 4, h: 4 } } : null;
  map.fill({ x: x - 9, y: y + 1, w: 18, h: 6 }, (i, j) => map.pave(i, j, Ground.plaza));
  if (landmark) map.block(landmark.at);
  for (const t of miniatures) {
    map.block(t.rect);
    map.fill(t.gate, (i, j) => map.set(i, j, Ground.plaza));
    walk(map, t.plot, t.stand.y);
  }
  const site = plotRect(seed, vacant), rect = { x: site.x + 6, y: site.y + site.h - 12, w: 10, h: 7 };
  const sign = { x: rect.x + 5, y: rect.y + rect.h - 1 }, stand = { x: sign.x, y: sign.y + 1 };
  map.block(rect);
  walk(map, site, stand.y);
  const houses = buildings.map((b) => raise(map, seed, b, town?.project ?? '', scenery));
  for (const p of streets) furniture(map, seed, p);
  plant(map, seed, owned, scenery);
  return {
    revision: '', place, bounds: map.bounds, spawn, ground: map.ground, solid: map.solid, buildings: houses, towns: miniatures,
    exits, landmark, vacant: { rect, sign, stand }, scenery, props: map.props,
  };
}

/** The avenue at the middle of each plot always meets the street in front of it. */
function walk(map: Canvas, r: Rect, start: number) {
  map.fill({ x: r.x + r.w / 2 - 1, y: start, w: 3, h: r.y + r.h + 3 - start }, (x, y) => map.pave(x, y));
}

function miniature(seed: string, t: TownPlace, tasks: BuildingPlace[]): Town {
  const plot = plotRect(seed, t.plot!), x = plot.x + plot.w / 2, y = plot.y + plot.h - 6;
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

/** One step nearer to the middle, always the same one. */
function inward(p: Plot): Plot {
  return around(p).filter((n) => apart(n, middle) < apart(p, middle)).sort((a, b) => Math.abs(a.row) - Math.abs(b.row) || Math.abs(a.col) - Math.abs(b.col) || a.col - b.col || a.row - b.row)[0]!;
}
/** The plots with a street: those with a building, and those on the way from there to the middle. So every street leads to all others. */
function network(plots: Plot[]): Plot[] {
  const all = new Map<string, Plot>([[plotKey(middle), middle]]);
  for (let p of plots) for (; !all.has(plotKey(p)); p = inward(p)) all.set(plotKey(p), p);
  return [...all.values()].sort((a, b) => a.col - b.col || a.row - b.row);
}
/** Neighbours that both have a street. */
function links(streets: Plot[]): [Plot, Plot][] {
  const there = new Set(streets.map(plotKey));
  return streets.flatMap((p) => around(p).filter((n) => (n.col > p.col || (n.col === p.col && n.row > p.row)) && there.has(plotKey(n))).map((n): [Plot, Plot] => [p, n]));
}
/** Before a plot: from the door to the lanes that lead on from there, so that no street ends nowhere. */
function street(map: Canvas, seed: string, p: Plot, lanes: number[]) {
  const r = plotRect(seed, p), xs = lanes.map((l) => laneAt(seed, l, r.y + r.h));
  xs.push(r.x + r.w / 2 - 1);
  for (let x = Math.min(...xs); x < Math.max(...xs) + 3; x++) for (let i = 0, y = streetAt(seed, p, x); i < 3; i++) map.pave(x, y + i);
}
/** In the lane that two neighbours share, from the street of one to that of the other. Says which lane that is. */
function avenue(map: Canvas, seed: string, a: Plot, b: Plot): number {
  // Vary the long north-south streets. Avoid the far bank, which may be outside the frame.
  const side = a.col === riverColumn(seed) ? 1 : hash(seed, 'side', a.col) & 1;
  const lane = a.col === b.col ? a.col + side : Math.max(a.col, b.col);
  const ys = [a, b].map((p) => { const r = plotRect(seed, p); return r.y + r.h; }).sort((x, y) => x - y);
  for (let y = ys[0]!; y < ys[1]! + 4; y++) for (let i = 0, x = laneAt(seed, lane, y); i < 3; i++) map.pave(x + i, y);
  return lane;
}
/** Lamps on alternating sides, a bench now and then. */
function furniture(map: Canvas, seed: string, p: Plot) {
  const r = plotRect(seed, p), s = hash(seed, 'lamps', p.col, p.row);
  for (let x = r.x + 4, n = 0; x < r.x + r.w - 2; x += 9, n++) {
    const y = streetAt(seed, p, x) + (n & 1 ? 3 : -1);
    if (map.is(x, y + (n & 1 ? -1 : 1)) !== Ground.path) continue;
    if (mix(s, n) % 5 === 0) map.put('bench', x, y, mix(s, n, 1) % 4);
    else map.put('lamp', x, y, 0);
  }
  for (const col of [p.col, p.col + 1]) { const x = laneAt(seed, col, r.y + r.h - 1) - 1; if (map.is(x + 1, r.y + r.h - 1) === Ground.path) map.put('signpost', x, r.y + r.h - 1, s % 4); }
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
    const [from, to] = riverAt(seed, y);
    for (let x = from; x <= to; x++) map.set(x, y, Ground.water);
  }
}
/** All plots that are in view of a street. */
function nearby(streets: Plot[]): Plot[] {
  const all = new Map(streets.flatMap((p) => [p, ...around(p)]).map((p) => [plotKey(p), p]));
  return [...all.values()].sort((a, b) => a.col - b.col || a.row - b.row);
}
function lake(map: Canvas, seed: string, r: Rect) {
  const s = hash(seed, 'lake', r.x, r.y), cx = r.x + r.w / 2, cy = r.y + r.h / 2 - 1, isle = s % 3 === 0;
  map.fill(grown(r, -3), (x, y) => {
    const far = Math.hypot((x - cx) / (r.w / 2 - 6), (y - cy) / (r.h / 2 - 6)) + (noise(s, x, y, 7) - 0.5) * 0.7;
    if (far < 0.95 && !(isle && Math.hypot(x - cx - 5, (y - cy) * 1.3) < 5)) map.set(x, y, Ground.water);
  });
}

const treesOf: PropKind[][] = [['oak', 'birch', 'oak'], ['pine', 'pine', 'birch'], ['birch', 'cherry', 'cherry'], ['maple', 'oak', 'maple'], ['oak', 'willow', 'oak'], ['pine', 'maple', 'birch']];
const lowOf: PropKind[][] = [['flowers', 'bush'], ['mushrooms', 'stump', 'rock'], ['flowers', 'flowers', 'bush'], ['mushrooms', 'log', 'bush'], ['bush', 'flowers', 'rock'], ['rock', 'boulder', 'stump']];

/** Trees and smaller things, wherever there is still room: dense where nobody has built, in gardens only a few. */
function plant(map: Canvas, seed: string, owned: ReadonlySet<string>, scenery: string) {
  const { x: x0, y: y0, w, h } = map.bounds, s = hash(seed, 'trees'), step = 3;
  interface Kind { trees: PropKind[]; low: PropKind[]; dense: number; wild: ReturnType<typeof wild>; rect: Rect }
  const known = new Map<number, Kind>();
  const kindAt = (col: number, y: number): Kind => {
    const p = { col, row: rowAt(col, y) }, key = p.col * 4096 + p.row;
    let k = known.get(key);
    if (!k) {
      const d = district(seed, p), own = owned.has(plotKey(p)), kind = own ? null : wild(seed, p);
      k = { trees: kind === 'orchard' ? ['apple'] : kind === 'lake' ? ['willow', ...treesOf[d]!] : flora(scenery, d), low: kind === 'rocks' ? ['rock', 'boulder', 'bush'] : lowOf[d]!, dense: own ? 0.23 : kind === 'rocks' ? 0.12 : kind === 'forest' ? 0.8 : kind === 'stones' ? 0.16 : kind === 'lake' ? 0.3 : 0.55, wild: kind, rect: plotRect(seed, p) };
      known.set(key, k);
    }
    return k;
  };
  const left = Math.ceil(x0 / step) * step, cols = Array.from({ length: Math.ceil(w / step) + 1 }, (_, i) => plotAt(seed, left + i * step, y0).col);
  for (let y = Math.ceil(y0 / step) * step; y < y0 + h - 2; y += step) for (let x = left; x < x0 + w - 2; x += step) {
    if (map.taken[map.at(x, y)]) {
      if (map.is(x, y) === Ground.water) water(map, s, x, y);
      continue;
    }
    const roll = mix2(s, x, y), k = kindAt(cols[(x - left) / step]!, y), here = inside(k.rect, x, y);
    // In an orchard they stand in rows, and a ring of stones has nothing in the middle.
    if (here && k.wild === 'orchard') {
      if (x % 6 === 0 && y % 6 === 0) map.put('apple', x, y, roll % 4);
      continue;
    }
    if (here && k.wild === 'stones') {
      const far = Math.hypot(x - k.rect.x - k.rect.w / 2, (y - k.rect.y - k.rect.h / 2) * 1.2);
      if (far < 14) {
        if (far > 9 && far < 13) map.put('menhir', x, y, roll % 4);
        continue;
      }
    }
    // Between plots the way stays open.
    const dense = here ? k.dense : Math.min(k.dense, 0.28), clearing = k.dense > 0.3 ? noise(s, x, y, 17) : 0.5, p = (roll >>> 8) / 2 ** 24;
    if (p < dense * (0.4 + 1.2 * clearing)) map.put(k.trees[roll % k.trees.length]!, x + (roll & 1), y + ((roll >> 1) & 1), (roll >>> 2) % 4);
    else if (p > 0.9) map.put(k.low[roll % k.low.length]!, x + (roll & 1), y + ((roll >> 1) & 1), (roll >>> 2) % 4);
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

function raise(map: Canvas, seed: string, b: BuildingPlace, project: string, scenery: string): Building {
  const plot = plotRect(seed, b.plot!), x = plot.x + plot.w / 2, y = plot.y + plot.h - 6;
  const doors = [{ x: x - 1, y }, { x, y }], width = (b.size ? 18 : 10) + (b.dice % 3) * 2;
  const h = [7, 11, 15, 23][b.size]!, rect = { x: x - width / 2, y: y - h + 1, w: width, h };
  // A raised centre gable or a stepped wing on one side. All setbacks are outside the desk aisles.
  const inset = (b.dice >> 2) & 3, left = inset & 1 ? 2 : 0, right = inset & 2 ? 2 : 0;
  const roofs = inset ? [
    { ...rect, y: rect.y + 1, h: h - 1 },
    { x: rect.x + left, y: rect.y, w: width - left - right, h: 3 },
  ] : [rect];
  const floors = roofs.map((r) => grown(r, -1));
  for (const r of roofs) map.fill(r, (i, j) => map.set(i, j, Ground.wall));
  for (const f of floors) map.fill(f, (i, j) => map.set(i, j, Ground.floor));
  for (const p of doors) map.set(p.x, p.y, Ground.door);
  walk(map, plot, y + 1);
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
  for (const i of [rect.x + 1, rect.x + rect.w - 3]) map.put(d.pick(theme.floor), i, y - 2, d.below(4), Ground.floor);
  map.put('rug', x - 2, y - 2, b.hue, Ground.floor);
  garden(map, b, plot, flora(scenery, district(seed, b.plot!)));
  return {
    id: b.id, kind: b.prefix ? 'task' : b.town === theMap ? 'castle' : 'hall', project, prefix: b.prefix, name: b.label ?? b.name,
    rect, plot, size: b.size, roofs, floors, doors, desks, hue: b.hue, style: b.style, motif: b.motif, sign: { x, y },
  };
}

/** The land behind a hut is its garden until the hut grows into it. */
function garden(map: Canvas, b: BuildingPlace, plot: Rect, trees: PropKind[]) {
  const d = dice(mix(b.dice, 6)), theme = d.pick(['flowers', 'beds', 'pond', 'picnic', 'sculpture', 'hedge'] as const);
  for (let n = 0; n < 7; n++) {
    const x = d.from(plot.x + 1, plot.x + plot.w - 7), y = d.from(plot.y + 2, plot.y + plot.h - 9);
    if (theme === 'flowers' || theme === 'beds') {
      const step = look(theme).w;
      for (let i = 0; i < 6; i++) map.put(theme, x + step * (i % 3), y + 2 * (i >> 1), b.hue % 4);
    } else if (theme === 'hedge') {
      for (let i = 0; i < 5; i++) map.put('hedge', x + i, y, 1);
      map.put('well', x + 1, y + 1, 0);
    } else if (map.put(theme, x, y, d.below(4))) {
      for (const i of [-1, look(theme).w]) map.put('flowers', x + i, y, b.hue % 4);
    }
  }
  const kind = d.pick(trees), gap = d.from(3, 5);
  for (let i = 0; i < plot.h - 4; i += gap) for (const x of [plot.x, plot.x + plot.w - 2]) if (d.chance(0.8)) map.put(kind, x, plot.y + i, d.below(4));
  if (d.chance(0.5)) for (let i = 1; i < plot.w - 1; i++) map.put('hedge', plot.x + i, plot.y + plot.h - 1, b.hue % 4);
}
