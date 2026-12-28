// Makes the world from what was decided about places. No clock and no Math.random, so the same config gives
// the same world, here and in every browser.
//
// It goes from the ground up: grass, river and wild plots, streets, then buildings, and at the end what stands
// around, each only where nothing is yet. Each building is made on a piece of the land that is its own, so that
// nothing about it can depend on another one.
//
// Nearly every change is one agent more at a desk that was there already. So the stages of the last world are
// kept, and one is taken again if all that it was made from is the same. That saves time and changes nothing:
// the tests compare it with worlds that were made from nothing.
import { byText, deskId, planFor } from './allocate.ts';
import { look, type PropKind } from './catalogue.ts';
import { dice, hash, mix, mix2, noise, type Dice } from './chance.ts';
import type { BuildingPlace, CampusConfig, DeskPlace, Plot, RoomPlace } from './config.ts';
import { furnish } from './furnish.ts';
import { apart, around, district, landOf, laneAt, middle, planSize, plotAt, plotKey, plotRect, plotSize, riverAt, riverColumn, rowAt, streetAt, stride, wild, yard } from './land.ts';
import { built, grown, inside, type Piece } from './plan.ts';
import { Ground, hallId, headquarters, type Building, type Desk, type Point, type Prop, type Rect, type Room, type World } from './types.ts';

/** Part of the revision: other pictures of the same config are other worlds. Raise it when something here changes what comes out. */
const maker = 1;
/** Land around the outermost plots. */
const margin = 20;

interface Land { key: string; streets: Plot[]; map: Canvas }
interface House {
  key: string;
  /** Its piece of the land without it and with it. */
  before: Canvas;
  after: Canvas;
  /** With nobody at the desks. */
  empty: Building;
  seats: string;
  full: Building;
}
export interface Stages {
  land: Land;
  houses: Map<string, House>;
  /** The land with all buildings, and with everything that stands around them. */
  built: Canvas;
  done: Canvas;
}
let last: Stages | undefined;

/** Worlds that follow each other share what did not change. So nobody may write into one. */
export function generate(config: CampusConfig): World {
  const made = make(config, last);
  last = made.stages;
  return made.world;
}

/** `was`: from another world, to save time. What comes out is the same without it. */
export function make(config: CampusConfig, was?: Stages): { world: World; stages: Stages } {
  const { seed } = config, places = config.buildings.toSorted((a, b) => byText(a.id, b.id)), key = JSON.stringify([seed, places]);
  const land = was?.land.key === key ? was.land : lie(seed, places, key), rooms = Map.groupBy(config.rooms, (r) => r.building), desks = Map.groupBy(config.desks, (d) => d.room);
  const houses = new Map(places.map((b): [string, House] => {
    const own = (rooms.get(b.id) ?? []).filter((r) => r.parts.length).sort((x, y) => byText(x.id, y.id)), key = JSON.stringify([seed, b, own]), old = was?.houses.get(b.id), seats = JSON.stringify(own.map((r) => desks.get(r.id)));
    const before = old && land === was!.land ? old.before : land.map.part(landOf(plotRect(seed, b.plot)));
    if (old?.key === key && old.before.same(before)) return [b.id, old.seats === seats ? old : { ...old, seats, full: seat(old.empty, desks) }];
    const after = before.part(before.bounds), empty = raise(after, seed, b, own);
    return [b.id, { key, before, after, empty, seats, full: seat(empty, desks) }];
  }));

  const again = land === was?.land, anew = [...houses].filter(([id, h]) => !again || was.houses.get(id)?.after !== h.after);
  let { built, done } = again ? was : { built: land.map, done: land.map };
  if (!again || anew.length) {
    built = built.part(built.bounds);
    for (const [, h] of anew) built.lay(h.after);
    done = built.part(built.bounds);
    for (const h of houses.values()) for (const p of h.after.props) done.props.push(p);
    for (const p of land.streets) furniture(done, seed, p);
    plant(done, seed, new Set(places.map((b) => plotKey(b.plot))));
  }
  const buildings = [...houses.values()].map((h) => h.full), main = plotRect(seed, middle), door = houses.get(headquarters)?.empty.doors[0], spawn = { x: door?.x ?? main.x + main.w / 2, y: main.y + main.h + 2 };
  return { world: { revision: hash(maker, JSON.stringify(config)).toString(36), bounds: done.bounds, spawn, ground: done.ground, solid: done.solid, buildings, props: done.props }, stages: { land, houses, built, done } };
}

/** The land with its water and its streets, before anything is built. */
function lie(seed: string, places: BuildingPlace[], key: string): Land {
  const owner = new Map(places.map((b) => [plotKey(b.plot), b])), streets = network(places.map((b) => b.plot)), map = new Canvas(frame(streets.map((p) => plotRect(seed, p)), margin));
  lay(map, seed);
  for (const p of nearby(streets)) { if (wild(seed, p) === 'lake' && !owner.has(plotKey(p))) lake(map, seed, plotRect(seed, p)); }
  const ends = new Map<string, number[]>();
  for (const [a, b] of links(streets)) {
    const lane = avenue(map, seed, a, b);
    for (const p of [a, b]) ends.set(plotKey(p), [...(ends.get(plotKey(p)) ?? []), lane]);
  }
  for (const p of streets) street(map, seed, p, ends.get(plotKey(p)) ?? [], owner.get(plotKey(p)));
  return { key, streets, map };
}

/** The same building with everybody at their desks. */
function seat(b: Building, desks: Map<string, DeskPlace[]>): Building {
  return { ...b, rooms: b.rooms.map((r) => {
    const who = new Map(desks.get(r.id)?.map((d) => [deskId(r.id, d.part, d.spot), d.away ? null : d.agent]));
    return who.size ? { ...r, desks: r.desks.map((d) => (who.get(d.id) ? { ...d, agent: who.get(d.id)! } : d)) } : r;
  }) };
}

function frame(all: Rect[], by: number): Rect {
  const x = Math.min(...all.map((r) => r.x)) - by, y = Math.min(...all.map((r) => r.y)) - by;
  return { x, y, w: Math.max(...all.map((r) => r.x + r.w)) + by - x, h: Math.max(...all.map((r) => r.y + r.h)) + by - y };
}

const layers = ['ground', 'solid', 'taken'] as const;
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
  /** A piece of it by itself, without the things in it. What happens to one does not change the other. */
  part(r: Rect): Canvas {
    const c = new Canvas(r);
    for (const k of layers) for (let y = 0; y < r.h; y++) { const from = this.at(r.x, r.y + y); c[k].set(this[k].subarray(from, from + r.w), y * r.w); }
    return c;
  }
  /** Puts a piece in its place. */
  lay({ bounds: r, ...c }: Canvas) {
    for (const k of layers) for (let y = 0; y < r.h; y++) this[k].set(c[k].subarray(y * r.w, (y + 1) * r.w), this.at(r.x, r.y + y));
  }
  same(c: Canvas): boolean {
    if (c === this) return true;
    for (const k of layers) { const a = this[k], b = c[k]; if (a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; }
    return true;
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
function street(map: Canvas, seed: string, p: Plot, lanes: number[], b?: BuildingPlace) {
  const r = plotRect(seed, p), xs = lanes.map((l) => laneAt(seed, l, r.y + r.h));
  if (b) for (const e of planFor(b).entrance) xs.push(stride(r.x + 1 + e.x));
  for (let x = Math.min(...xs); x < Math.max(...xs) + 3; x++) for (let i = 0, y = streetAt(seed, p, x); i < 3; i++) map.pave(x, y + i);
}
/** In the lane that two neighbours share, from the street of one to that of the other. Says which lane that is. */
function avenue(map: Canvas, seed: string, a: Plot, b: Plot): number {
  // One above the other: on the side towards the middle.
  const lane = a.col === b.col ? (a.col > 0 ? a.col : a.col < 0 ? a.col + 1 : riverColumn(seed) === 0 ? 1 : 0) : Math.max(a.col, b.col);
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
function plant(map: Canvas, seed: string, owned: ReadonlySet<string>) {
  const { x: x0, y: y0, w, h } = map.bounds, s = hash(seed, 'trees'), step = 3;
  interface Kind { trees: PropKind[]; low: PropKind[]; dense: number; wild: ReturnType<typeof wild>; rect: Rect }
  const known = new Map<number, Kind>();
  const kindAt = (col: number, y: number): Kind => {
    const p = { col, row: rowAt(col, y) }, key = p.col * 4096 + p.row;
    let k = known.get(key);
    if (!k) {
      const d = district(seed, p), own = owned.has(plotKey(p)), kind = own ? null : wild(seed, p);
      k = { trees: kind === 'orchard' ? ['apple'] : kind === 'lake' ? ['willow', ...treesOf[d]!] : treesOf[d]!, low: kind === 'rocks' ? ['rock', 'boulder', 'bush'] : lowOf[d]!, dense: own ? 0.1 : kind === 'rocks' ? 0.12 : kind === 'forest' ? 0.8 : kind === 'stones' ? 0.16 : kind === 'lake' ? 0.3 : 0.55, wild: kind, rect: plotRect(seed, p) };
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

// --- buildings ------------------------------------------------------------

function raise(map: Canvas, seed: string, b: BuildingPlace, own: RoomPlace[]): Building {
  const plot = plotRect(seed, b.plot), ox = plot.x + 1, oy = plot.y, plan = planFor(b), main = b.id === headquarters;
  const move = (r: Rect): Rect => ({ ...r, x: r.x + ox, y: r.y + oy }), shift = (p: Point): Point => ({ x: p.x + ox, y: p.y + oy });

  // Corridors are as long as the furthest door needs them.
  const need = new Map<number, number>();
  for (const s of own.flatMap((r) => r.parts.map((p) => plan.slots[p.slot]!))) need.set(s.arm, Math.max(need.get(s.arm) ?? 0, s.length));
  const hall = [...plan.hall, ...plan.runs.flatMap((r) => built(r, need.get(r.arm) ?? 0) ?? [])].map(move);
  const pieces = own.flatMap((r) => r.parts.map((p) => plan.slots[p.slot]!.pieces[p.piece]!)), floors = [...hall, ...pieces.map((p) => move(p.rect))];
  for (const f of floors) map.fill(f, (x, y) => map.set(x, y, Ground.floor));
  for (const f of floors) {
    const wall = (x: number, y: number) => { if (map.is(x, y) !== Ground.floor) map.set(x, y, Ground.wall); };
    for (let x = f.x - 1; x <= f.x + f.w; x++) { wall(x, f.y - 1); wall(x, f.y + f.h); }
    for (let y = f.y; y < f.y + f.h; y++) { wall(f.x - 1, y); wall(f.x + f.w, y); }
  }
  const doors = plan.entrance.map(shift);
  for (const p of doors) map.set(p.x, p.y, Ground.door);

  const rooms = own.map((r) => room(map, r, b, plan.slots, move, shift));
  const entry = hall[0]!, look = dice(mix(b.dice, 77));
  // The hall: a desk to be received at, and something soft in the corners.
  const ways: Point[] = [...doors.flatMap((p) => [1, 2, 3, 4].map((i) => ({ x: p.x, y: p.y - i }))), ...rooms.flatMap((r) => r.doors).flatMap((p) => around4(p)), ...Array.from({ length: entry.w }, (_, i) => ({ x: entry.x + i, y: entry.y }))], desk: Prop = { kind: 'reception', at: { x: entry.x + 1, y: entry.y + 2 }, w: 3, h: 1, variant: 0 };
  if (entry.w >= 10) { stand(map, desk); for (let i = 0; i < 9; i++) ways.push({ x: desk.at.x + (i % 3), y: desk.at.y - 1 + Math.floor(i / 3) }); }
  for (const p of furnish({ rect: entry, spots: [], clear: ways }, 'lobby', look, false)) stand(map, p);
  const front = grounds(map, b, plot, doors, main);
  garden(map, b, plot, front, treesOf[district(seed, b.plot)]!);

  const xs = floors.map((f) => grown(f, 1)), x = Math.min(...xs.map((f) => f.x)), y = Math.min(...xs.map((f) => f.y));
  return {
    id: b.id, project: b.project, name: b.label ?? nameOf(b), rect: { x, y, w: Math.max(...xs.map((f) => f.x + f.w)) - x, h: Math.max(...xs.map((f) => f.y + f.h)) - y }, plot, doors,
    rooms: [{ id: hallId(b.id), building: b.id, kind: 'hall', name: 'Hall', prefix: '', parts: hall, doors, desks: [], hue: b.hue, motif: 'lobby', sign: { x: entry.x + (entry.w >> 1), y: entry.y + 1 }, archived: b.archived }, ...rooms],
    hue: b.hue, style: b.style, landmark: b.landmark, landmarkAt: front, sign: { x: doors[0]!.x, y: doors[0]!.y }, archived: b.archived, roofs: xs,
  };
}
function nameOf(b: BuildingPlace): string {
  if (b.id === headquarters) return 'Headquarters';
  const n = b.id.split('\n')[1];
  return `${b.project || 'No project'}${n ? ` ${n}` : ''}`;
}
const around4 = ({ x, y }: Point): Point[] => [{ x: x + 1, y }, { x: x - 1, y }, { x, y: y + 1 }, { x, y: y - 1 }];

/** Something indoors, whose place was found already. */
function stand(map: Canvas, p: Prop) {
  if (!look(p.kind as PropKind).flat) map.fill({ ...p.at, w: p.w, h: p.h }, (x, y) => { map.solid[map.at(x, y)] = 1; });
  map.props.push(p);
}

function room(map: Canvas, r: RoomPlace, b: BuildingPlace, slots: readonly { door: Point[]; pieces: Piece[] }[], move: (r: Rect) => Rect, shift: (p: Point) => Point): Room {
  const doors = r.parts.filter((p) => !p.piece).flatMap((p) => slots[p.slot]!.door.map(shift)), desks: Desk[] = [];
  for (const p of doors) map.set(p.x, p.y, Ground.door);
  for (const [part, p] of r.parts.entries()) {
    const piece = slots[p.slot]!.pieces[p.piece]!, next = r.parts.some((o) => o.slot === p.slot && o.piece === p.piece + 1) ? slots[p.slot]!.pieces[p.piece + 1]!.rect : null;
    for (const [i, s] of piece.spots.entries()) {
      const desk: Desk = { id: deskId(r.id, part, i), agent: null, at: shift(s.at), seat: shift(s.seat), facing: s.facing, stand: shift(s.stand) };
      desks.push(desk);
      for (const q of [desk.at, { x: desk.at.x + 1, y: desk.at.y }, desk.seat]) map.solid[map.at(q.x, q.y)] = 1;
    }
    // The upper wall of an annexe that hangs below its room is not there.
    const before = p.piece ? slots[p.slot]!.pieces[p.piece - 1]!.rect : null, wall = !before || before.y >= piece.rect.y;
    for (const f of furnish(piece, r.motif, dice(mix(r.dice, p.slot, p.piece)), wall)) {
      // What stood at a wall is taken away where that was opened for an annexe.
      if (next && next.y < piece.rect.y && f.at.y === piece.rect.y) continue;
      stand(map, { ...f, at: shift(f.at) });
    }
  }
  const { rect } = slots[r.parts[0]!.slot]!.pieces[0]!;
  return { id: r.id, building: b.id, kind: r.kind, name: r.label ?? r.name, prefix: r.prefix, parts: r.parts.map((p) => move(slots[p.slot]!.pieces[p.piece]!.rect)), doors, desks, hue: r.hue, motif: r.motif, sign: shift({ x: rect.x + (rect.w >> 1), y: rect.y - 1 }), archived: r.archived };
}

/** The way from the door to the street, and the landmark beside it on a small square. Gives the place of the landmark. */
function grounds(map: Canvas, b: BuildingPlace, plot: Rect, doors: Point[], main: boolean): Rect {
  const { x, y } = doors[0]!, end = plot.y + plot.h, d = dice(mix(b.dice, 5));
  if (main) map.fill({ x: x - 18, y: y + 1, w: 38, h: end - y - 1 }, (i, j) => map.pave(i, j, Ground.plaza));
  map.fill({ x, y: y + 1, w: 2, h: end - y + 1 }, (i, j) => map.pave(i, j));
  const left = d.chance(0.5), at: Rect = main ? { x: x - 1, y: y + 2, w: 4, h: 4 } : { x: left ? x - 5 : x + 3, y: y + 2, w: 4, h: 4 };
  map.fill(grown(at, 1), (i, j) => map.pave(i, j, Ground.plaza));
  map.fill(at, (i, j) => { const k = map.at(i, j); map.solid[k] = 1; map.taken[k] = 2; });
  if (main) for (const [i, j] of [[-17, 2], [-17, 5], [18, 2], [18, 5], [-9, 1], [10, 1]] as const) map.put('lamp', x + i, y + j, 0, Ground.plaza);
  if (main) for (const i of [-14, -11, -8, 8, 11, 14]) map.put('bench', x + i, y + 6, i & 3, Ground.plaza);
  return at;
}

/** What the land that is kept for later is used for until then. Each garden has a theme, so that also a small house has something of its own. */
function garden(map: Canvas, b: BuildingPlace, plot: Rect, landmark: Rect, trees: PropKind[]) {
  const d: Dice = dice(mix(b.dice, 6)), theme = d.pick(['flowers', 'kitchen', 'ponds', 'hedges', 'sculptures', 'picnic'] as const), y = plot.y + planSize.h + yard - 1;
  const spot = () => ({ x: d.from(plot.x + 2, plot.x + plotSize.w - 5), y: d.from(plot.y + 2, plot.y + planSize.h - 4) });
  // A hedge along the street, open at the way in.
  if (d.chance(0.55)) for (let x = plot.x + 1; x < plot.x + plot.w - 1; x++) map.put('hedge', x, y, b.hue % 4);
  for (let n = 0; n < 16; n++) {
    const { x, y } = spot();
    if (theme === 'flowers') for (let i = 0; i < 12; i++) map.put('flowers', x + (i % 4), y + (i >> 2), b.hue % 4);
    if (theme === 'kitchen') for (let i = 0; i < 6; i++) map.put('beds', x + 3 * (i % 2), y + 2 * (i >> 1), d.below(4));
    if (theme === 'ponds') { if (map.put('pond', x, y, d.below(4))) for (const i of [-1, 3]) map.put('flowers', x + i, y + 1, 1); }
    if (theme === 'hedges') for (let i = 0; i < 6; i++) { map.put('hedge', x + i, y, 1); map.put('hedge', x + i, y + 4, 1); if (i && i < 4) { map.put('hedge', x, y + i, 1); if (i !== 2) map.put('hedge', x + 5, y + i, 1); } }
    if (theme === 'hedges') map.put('sculpture', x + 2, y + 2, d.below(4));
    if (theme === 'sculptures') { map.put('sculpture', x, y, d.below(4)); map.put('flowers', x + 1, y, 2); map.put('flowers', x - 1, y, 2); }
    if (theme === 'picnic') { map.put('picnic', x, y, d.below(4)); if (n % 3 === 0) map.put('well', x + 4, y, 0); }
  }
  // Trees around it, in a row on some sides, so that one sees where a plot ends.
  const [kind, gap] = [trees[b.dice % trees.length]!, d.from(3, 5)];
  for (let i = 1; i < plot.h - yard; i += gap) for (const [n, x] of [plot.x, plot.x + plot.w - 2].entries()) if (b.dice & (1 << n) || d.chance(0.3)) map.put(kind, x, plot.y + i, d.below(4));
  for (let i = 4; i < plot.w - 4; i += gap) if (b.dice & 4 || d.chance(0.3)) map.put(kind, plot.x + i, plot.y, d.below(4));
  for (const [i, j] of [[-2, 1], [5, 2]] as const) map.put('bench', landmark.x + i, landmark.y + j, d.below(4));
}
