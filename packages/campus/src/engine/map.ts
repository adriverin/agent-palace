// Turns a world into lists of rectangles, once. After that a frame only copies the pieces of these
// lists that are in view.
//
// Three kinds: the ground, which stays on the graphics card; things that stand, row by row from the back to
// the front, so that what is nearer covers what is behind it; and for each building its inside and its roof,
// of which one or the other is seen.
//
// Of a large campus these are 340,000 rectangles, and one agent more changes none of them or those of one
// building. So whatever would come out the same is taken from the map before.
import { Ground, type Building, type Prop, type Rect, type World } from '../world/types.ts';
import { floorOf, hue, roofColour, roofThings, roofUp, slopeWide, styles, tidy, wallUp } from './art/building.ts';
import { dice, hashOf, mix } from './art/pixels.ts';
import { things } from './art/props.ts';
import type { Atlas, Sprite } from './atlas.ts';
import { atNight, Batch, clear, flows, frost, landscape, tint } from './gl.ts';
import { built } from './reach.ts';

export const T = 16;

// Multipliers for turf (also the distant forest), tree crowns, and the amount of light at night.
export const seasons: Record<string, [number, number, string, number]> = {
  meadow:  [0x808080, 0x808080, 'oak', 0],
  blossom: [0xb88093, 0x987e8c, 'cherry', 0.13],
  autumn:  [0xd07454, 0x99704e, 'maple', 0.10],
  pines:   [0x547b96, 0x617994, 'pine', 0.02],
  coast:   [0x79a3bc, 0x788b94, 'birch', 0.16],
  snow:    [0xc28cef, 0x758197, 'fir', 0.24],
  desert:  [0xde7c86, 0x988665, 'cactus', 0.18],
  marsh:   [0x667058, 0x678261, 'willow', 0.05],
};

/** The ground is cut into squares of this many tiles, and only those in view are drawn. That is called culling. They begin at 0, 0 and not at the edge of the land, so that they stay where they are when that grows. */
const chunk = 32;
/** So many tiles of wood around the land. */
export const edge = 24;
/** How bright things inside stay at night: somebody left the light on. */
const inLight = 0.62;

/** Things that stand still, sorted by row and, within a row, from left to right. */
export class Rows {
  readonly batch = new Batch(256);
  private readonly from: Int32Array;
  readonly y0: number;
  private readonly wide: number;
  constructor(items: Item[], y0: number, rows: number) {
    this.y0 = y0;
    this.from = new Int32Array(rows + 1);
    items.sort((a, b) => a.row - b.row || a.layer - b.layer || a.x - b.x);
    this.wide = items.reduce((n, i) => Math.max(n, i.w), 0);
    for (const i of items) {
      this.batch.rect(i.s, i.x, i.y, i.w, i.h, i.colour, i.lit, i.mode);
      this.from[Math.min(rows, Math.max(0, i.row - y0 + 1))]!++;
    }
    for (let r = 1; r <= rows; r++) this.from[r]! += this.from[r - 1]!;
  }
  /** Copies one row between two edges of the view. Only sorted from left to right if it has one layer, so others are copied whole. */
  copy(to: Batch, row: number, x0: number, x1: number, sorted: boolean, alpha = 1) {
    const r = row - this.y0;
    if (r < 0 || r + 1 >= this.from.length) return;
    let a = this.from[r]!, b = this.from[r + 1]!;
    if (sorted) {
      const first = (x: number) => { let lo = a, hi = b; while (lo < hi) { const m = (lo + hi) >> 1; if (this.batch.f[m * 8]! < x) lo = m + 1; else hi = m; } return lo; };
      const from = first(x0 - this.wide), end = first(x1);
      a = from; b = end;
    }
    to.copy(this.batch, a, b, alpha);
  }
}
interface Item { row: number; layer: number; s: Sprite; x: number; y: number; w: number; h: number; colour: number; lit: number; mode: number }

export interface House {
  place: Building;
  index: number;
  /** What it was made from, besides the tiles: how it looks, and what stands in it. */
  look: string;
  props: Prop[];
  /** In pixels, with the roof. */
  box: Rect;
  inside: Rows;
  roof: Rows;
  /** Windows, lit at night when somebody is in. */
  lights: Rows;
  rows: [first: number, last: number];
  /** The middle of its roof, where a card lies fully on it, and the edge of the roof above that. In pixels. */
  middle: { x: number; y: number; top: number };
  /** At its doors. */
  lamps: Spot[];
}
/** What stands outdoors, with its shadows and lights. */
interface Outdoors { props: Prop[]; marks: string; rows: Rows; shadows: Batch; lamps: Spot[]; tall: number }
interface Piece { from: number; to: number; box: Rect }
export interface Spot { x: number; y: number; r: number; colour: number }

export interface WorldMap {
  world: World;
  forest: number;
  light: number;
  ground: Batch;
  /** Where the rectangles of each square of the ground are in the list: first those of the land for all squares, then those of the floors and bridges on it for all squares, and at the end the shadows. */
  pieces: Piece[];
  squares: number;
  outdoors: Outdoors;
  outside: Rows;
  houses: House[];
  /** By tile, one more than the index. 0: none. */
  houseAt: Uint16Array;
  /** What shines at night outdoors. */
  lamps: Spot[];
  /** The highest thing that stands outdoors, in rows, so that the tops of what is below the view are not cut off. */
  tall: number;
}

/** The layers of the ground, from the lowest. Each covers what is below it with a ragged edge. */
const layers = ['meadow', 'path', 'plaza', 'water', 'wood'], wood = 16;
/** Outside the land. */
const nowhere = 99;
/** In which layers a kind of ground is, one bit each. Water also flows under bridges, and paths go over them. */
const bits: Record<number, number> = { [Ground.meadow]: 1, [Ground.path]: 2, [Ground.plaza]: 6, [Ground.water]: 8, [Ground.bridge]: 10, [nowhere]: wood };
const sameRect = (a: Rect, b: Rect) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
const sameProps = (a: Prop[], b: Prop[]) => a === b || (a.length === b.length && a.every((p, i) => { const q = b[i]!; return p === q || (p.kind === q.kind && p.at.x === q.at.x && p.at.y === q.at.y && p.w === q.w && p.h === q.h && p.variant === q.variant); }));

/** `was`: the map before, to save time. What comes out is the same without it. */
export function buildMap(world: World, atlas: Atlas, previous?: WorldMap): WorldMap {
  const was = previous?.world.place === world.place && previous.world.scenery === world.scenery ? previous : undefined;
  const [turf, leaves, tree, light] = Object.hasOwn(seasons, world.scenery) ? seasons[world.scenery]! : seasons.meadow!;
  const snow = world.scenery === 'snow', field = snow ? frost : landscape;
  const forest = snow ? 0xd688ff : turf;
  const grass = tint(turf), trees = tint(leaves);
  const { bounds: b, ground: g } = world, { w, h } = b, at = (x: number, y: number) => (y - b.y) * w + (x - b.x);
  const on = (x: number, y: number) => x >= b.x && y >= b.y && x < b.x + w && y < b.y + h;
  const kind = (x: number, y: number): number => (on(x, y) ? g[at(x, y)]! : nowhere);
  const houseAt = new Uint16Array(w * h);
  const sprite = new Map<string, Sprite>(), get = (name: string) => { let s = sprite.get(name); if (!s) sprite.set(name, (s = atlas.get(name))); return s; };
  /** The drawings of the ground: by their number, and for each layer by which corners it covers, times four, plus the variant. To put their names together for each of 300,000 rectangles takes longer than all the rest. */
  let tiles: { grass: Sprite[]; layers: (Sprite | null)[][] } | undefined;
  /** The drawings of each kind of thing, by variant. */
  const looks = new Map<string, Sprite[]>(), drawingOf = (p: Prop): Sprite => {
    let all = looks.get(p.kind);
    if (!all) { const many = p.kind === 'rug' ? 1 : things[p.kind]?.variants ?? 1; looks.set(p.kind, (all = Array.from({ length: many }, (_, i) => get(p.kind === 'rug' || things[p.kind] ? `${p.kind}.${i}` : 'crate.0')))); }
    return all[p.variant % all.length]!;
  };

  world.buildings.forEach((house, i) => { for (let y = house.rect.y; y < house.rect.y + house.rect.h; y++) for (let x = house.rect.x; x < house.rect.x + house.rect.w; x++) if (built(kind(x, y))) houseAt[at(x, y)] = i + 1; });
  const houseOf = (x: number, y: number) => (on(x, y) ? houseAt[at(x, y)]! : 0);
  const inner: Prop[][] = world.buildings.map(() => []), outer: Prop[] = [];
  for (const p of world.props) (inner[houseOf(p.at.x, p.at.y) - 1] ?? outer).push(p);

  // ---------------------------------------------------------------- the houses
  const before = new Map(was?.houses.map((o) => [o.place.id, o])), put = (to: Item[], row: number, s: Sprite, x: number, y: number, o: { colour?: number; lit?: number; mode?: number; layer?: number } = {}) => void to.push({ row, layer: o.layer ?? 0, s, x, y, w: s.w, h: s.h, colour: o.colour ?? clear, lit: o.lit ?? 0, mode: o.mode ?? 0 });
  const houses = world.buildings.map((place, index): House => {
    const look = JSON.stringify([place.rect, place.doors, place.style, place.hue, place.motif, place.kind]), props = inner[index]!, old = before.get(place.id);
    if (old && old.look === look && sameProps(old.props, props) && sameTiles(old)) return { ...old, place, index };
    return { place, index, look, props, ...raise(place, index, props) };

    /** Whether each tile of it is what it was, in the same room. Also those below it, where its lamps are. */
    function sameTiles(o: House): boolean {
      const { bounds: c, ground: f } = was!.world, { rect: r } = place;
      for (let y = r.y; y <= r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) {
        if (!on(x, y) || x < c.x || y < c.y || x >= c.x + c.w || y >= c.y + c.h) return false;
        const i = at(x, y), j = (y - c.y) * c.w + (x - c.x);
        if (g[i] !== f[j] || (houseAt[i] === index + 1) !== (was!.houseAt[j] === o.index + 1)) return false;
      }
      return true;
    }
  });
  // ---------------------------------------------------------------- the ground
  /** The squares that look different from before. A tile changes what is up to two tiles from it, because edges are drawn on the corners between tiles. */
  const changed = new Set<number>(), number = (cx: number, cy: number) => cy * 65536 + cx, touch = (x0: number, y0: number, x1: number, y1: number) => { for (let y = Math.floor((y0 - 2) / chunk); y <= Math.floor((y1 + 2) / chunk); y++) for (let x = Math.floor((x0 - 2) / chunk); x <= Math.floor((x1 + 2) / chunk); x++) changed.add(number(x, y)); };
  if (was) {
    const { bounds: c, ground: f } = was.world, kindWas = (x: number, y: number) => (x >= c.x && y >= c.y && x < c.x + c.w && y < c.y + c.h ? f[(y - c.y) * c.w + (x - c.x)]! : nowhere);
    if (g !== f || !sameRect(b, c)) for (let y = Math.min(b.y, c.y); y < Math.max(b.y + h, c.y + c.h); y++) {
      // Every tile of the land comes by here, so where its row begins is worked out only once.
      const row = y >= b.y && y < b.y + h ? at(0, y) : null, rowWas = y >= c.y && y < c.y + c.h ? (y - c.y) * c.w - c.x : null;
      for (let x = Math.min(b.x, c.x); x < Math.max(b.x + w, c.x + c.w); x++) if ((row !== null && x >= b.x && x < b.x + w ? g[row + x] : nowhere) !== (rowWas !== null && x >= c.x && x < c.x + c.w ? f[rowWas + x] : nowhere)) {
        // The planks of a bridge lie across what is above it, however long it is.
        let end = y + 1;
        while (kind(x, end) === Ground.bridge || kindWas(x, end) === Ground.bridge) end++;
        touch(x, y, x, end - 1);
      }
    }
    const kept = new Set(houses.map((o) => o.roof));
    for (const { place: { rect: r } } of [...was.houses.filter((o) => !kept.has(o.roof)), ...houses.filter((o) => before.get(o.place.id)?.roof !== o.roof)]) touch(r.x, r.y, r.x + r.w, r.y + r.h);
  }
  const same = !!was && !changed.size && sameRect(b, was.world.bounds), marks = JSON.stringify([world.landmark, world.towns, world.exits, world.vacant]);
  const outdoors = same && marks === was.outdoors.marks && sameProps(was.outdoors.props, outer) ? was.outdoors : { props: outer, marks, ...stand(outer) };

  let { ground, pieces, squares } = was ?? { ground: new Batch(0), pieces: [], squares: 0 };
  if (!same || outdoors !== was.outdoors) {
    const old = new Map(was?.pieces.slice(0, squares).map((p, i) => [`${p.box.x},${p.box.y},${p.box.w},${p.box.h}`, [p, was.pieces[squares + was.world.towns.length + i]!]] as const));
    // The edge of the grass reaches half a tile over the next square. So no floor may be drawn before all of the land is.
    const land = new Batch(was ? ground.n + 4096 : w * h * 2), floors = new Batch(w * h), low: Piece[] = [], high: Piece[] = [];
    for (let cy = Math.floor((b.y - edge) / chunk); cy * chunk < b.y + h + edge; cy++) for (let cx = Math.floor((b.x - edge) / chunk); cx * chunk < b.x + w + edge; cx++) {
      const x0 = Math.max(cx * chunk, b.x - edge), y0 = Math.max(cy * chunk, b.y - edge), x1 = Math.min((cx + 1) * chunk, b.x + w + edge), y1 = Math.min((cy + 1) * chunk, b.y + h + edge);
      const box = { x: x0 * T - T, y: y0 * T - T, w: (x1 - x0) * T + T, h: (y1 - y0) * T + T }, last = changed.has(number(cx, cy)) ? undefined : old.get(`${box.x},${box.y},${box.w},${box.h}`), from = [land.n, floors.n] as const;
      if (last) { land.copy(ground, last[0].from, last[0].to); floors.copy(ground, last[1].from, last[1].to); } else square(land, floors, x0, y0, x1, y1);
      low.push({ from: from[0], to: land.n, box });
      high.push({ from: from[1], to: floors.n, box });
    }
    // Keep the same two entries per square for reuse. Paths inside miniatures are separate.
    squares = low.length;
    // A miniature is one solid plot. Its narrow lanes are paint, independent of the walking grid.
    for (const t of world.towns) {
      const { rect: q, gate } = t, end = q.y + q.h - 1, centre = gate.x + gate.w / 2;
      const colour = tint(mix(0xffffff, hue(t.hue), 0.26));
      const from = land.n;
      for (let y = q.y + 1; y <= end; y++) for (let x = q.x + 1; x < q.x + q.w - 1; x++) {
        const dx = Math.abs(x + 0.5 - centre), road = dx < 1.1 || y === end - 5 || y === end - 1;
        if (road || y >= end - 9 && y < end - 4 && dx < 3)
          land.rect(get(road ? 'path15' : 'plaza15'), x*T, y*T, T, T, colour);
      }
      low.push({ from, to: land.n, box: { x:q.x*T, y:q.y*T, w:q.w*T, h:q.h*T } });
    }
    const below = land.n;
    land.copy(floors, 0, floors.n);
    const from = land.n;
    land.copy(outdoors.shadows, 0, outdoors.shadows.n);
    pieces = [...low, ...high.map((p) => ({ ...p, from: p.from + below, to: p.to + below }))];
    // Shadows reach from one square into another, so they are one more piece that is always drawn.
    if (land.n > from) pieces.push({ from, to: land.n, box: { x: (b.x - edge) * T, y: (b.y - edge) * T, w: (w + 2 * edge) * T, h: (h + 2 * edge) * T } });
    ground = land;
  }

  return { world, forest, light, ground, pieces, squares, outdoors, outside: outdoors.rows, houses, houseAt, lamps: [...outdoors.lamps, ...houses.flatMap((o) => o.lamps)], tall: outdoors.tall };

  /** One square of the ground, from the grass up, and what is built on it. */
  function square(land: Batch, floors: Batch, x0: number, y0: number, x1: number, y1: number) {
    tiles ??= { grass: Array.from({ length: 8 }, (_, i) => get(`grass${i}`)), layers: layers.map((name) => Array.from({ length: 64 }, (_, i) => (i > 3 && (i < 60 ? i % 4 === 0 : atlas.has(`${name}15${i % 4 ? `.${i % 4}` : ''}`)) ? get(`${name}${i >> 2}${i % 4 ? `.${i % 4}` : ''}`) : null))) };
    // The layers of each tile, with one tile more on every side.
    const wide = x1 - x0 + 2, cells = new Uint8Array(wide * (y1 - y0 + 2)), seed = hashOf('ground');
    const near = (x: number, y: number, k: number) => { for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) if (kind(x + i, y + j) === k) return true; return false; };
    for (let y = y0 - 1, c = 0; y <= y1; y++) for (let x = x0 - 1; x <= x1; x++, c++) {
      const k = kind(x, y);
      // Paths and squares run on under walls, up to where nobody sees them.
      cells[c] = built(k) ? (near(x, y, Ground.path) ? 2 : 0) | (near(x, y, Ground.plaza) ? 4 : 0) : bits[k] ?? 0;
    }
    const allWood = (c: number) => !!(cells[c]! & cells[c - 1]! & cells[c - wide]! & cells[c - wide - 1]! & cells[c + 1]! & cells[c + wide]! & cells[c + wide + 1]! & wood);
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const k = kind(x, y);
      if (k === Ground.water || (k === nowhere && allWood((y - y0 + 1) * wide + x - x0 + 1))) continue;
      const d = dice(x, y, seed);
      land.rect(tiles.grass[d > 0.985 ? 7 : d > 0.95 ? 6 : Math.floor(d * 6.3)]!, x * T, y * T, T, T, grass, light, field);
    }
    for (const [i, name] of layers.entries()) for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const c = (y - y0 + 1) * wide + x - x0 + 1, bit = (v: number) => (v >> i) & 1;
      const mask = bit(cells[c - wide - 1]!) | (bit(cells[c - wide]!) << 1) | (bit(cells[c - 1]!) << 2) | (bit(cells[c]!) << 3);
      if (!mask) continue;
      const d = dice(x, y, i), v = mask === 15 ? (name === 'wood' || name === 'water' ? Math.floor(d * 4) : d > 0.93 ? 3 : d > 0.86 ? 2 : d > 0.78 ? 1 : 0) : 0;
      land.rect(tiles.layers[i]![mask * 4 + v]!, x * T - T / 2, y * T - T / 2, T, T, name === 'wood' ? tint(forest) : name === 'meadow' ? grass : clear, light, name === 'water' ? flows : name === 'wood' ? landscape : name === 'meadow' ? field : 0);
    }
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const k = kind(x, y);
      if (k === Ground.bridge) {
        let up = y; while (kind(x, up) === Ground.bridge) up--;
        const across = kind(x, up) === Ground.water ? 1 : 0;
        floors.rect(get(`bridge${across}${(x + y) & 1}`), x * T, y * T, T, T);
      } else if (built(k)) {
        if (k === Ground.wall) { floors.rect(get('white'), x * T, y * T, T, T, tint(0x6b6273), 0.3); continue; }
        const r = world.buildings[houseOf(x, y) - 1], floor = r ? floorOf[r.motif] ?? 'planks' : 'planks';
        floors.rect(get(k === Ground.door ? 'mat' : `floor-${floor}${floor === 'hall' ? (x + y) & 1 ? 0 : 2 : Math.floor(dice(x, y, 3) * 4)}`), x * T, y * T, T, T, r ? tint(mix(0xffffff, hue(r.hue), r.kind === 'hall' ? 0.12 : 0.36)) : clear, inLight);
        if (kind(x, y - 1) === Ground.wall) floors.rect(get('shade-n'), x * T, y * T, T, T);
        if (kind(x - 1, y) === Ground.wall) floors.rect(get('shade-w'), x * T, y * T, T, T);
      } else if (houseOf(x - 1, y) && !houseOf(x, y)) floors.rect(get('shade-out'), x * T, y * T, T, T);
    }
  }

  /** All that stands outdoors: things, the first trees of the wood around the land, landmarks and the rails of bridges. */
  function stand(props: Prop[]): Omit<Outdoors, 'props' | 'marks'> {
    const outside: Item[] = [], shades = new Batch(), lamps: Spot[] = [], shadow = get('shadow');
    let tall = 4;
    for (const p of props) {
      const winter = snow && (p.kind === 'pine' || p.kind === 'birch');
      const desert = world.scenery === 'desert' && p.kind === 'boulder' && p.variant % 2;
      const s = winter ? get(`fir.${p.variant % 3}`) : desert ? get(`cactus.${p.variant % 2}`) : drawingOf(p);
      const x = (p.at.x + p.w / 2) * T, foot = (p.at.y + p.h) * T, row = p.at.y + p.h - 1, own = things[p.kind] ?? things.crate!;
      if (p.kind === 'rug') { put(outside, p.at.y, s, x - s.w / 2, foot - s.h, { lit: inLight, layer: -1 }); continue; }
      // One tile in twenty differs by a pixel or two, so that rows of trees do not look planted by a machine.
      const loose = p.w === 2 && p.h === 2 && !own.bare ? Math.round((dice(p.at.x, p.at.y, 5) - 0.5) * 6) : 0;
      if (!own.bare) shades.stand(shadow, x + loose + 2, foot - 2);
      if (own.bare && p.kind !== 'hedge' && p.kind !== 'reeds') { put(outside, p.at.y - 1, s, x - s.ax, foot - s.ay); continue; }
      const foliage = ['oak', 'pine', 'cherry', 'birch', 'maple', 'apple', 'willow', 'bush', 'hedge'].includes(p.kind);
      put(outside, row, s, x - s.ax + loose, foot - s.ay - (own.bare ? 0 : 1), foliage ? { mode: landscape, colour: trees, lit: light } : { lit: p.kind === 'lamp' ? 0.75 : 0 });
      tall = Math.max(tall, Math.ceil(s.h / T));
      if (p.kind === 'lamp') lamps.push({ x, y: foot - 28, r: 58, colour: 0xffc873 });
    }
    // The first trees of the wood around the land, so that it does not end like a sheet of paper.
    for (let y = b.y - 12; y < b.y + h + 12; y += 2) for (let x = b.x - 12; x < b.x + w + 12; x += 2) {
      const far = Math.max(b.x - x - 1, x - b.x - w, b.y - y - 1, y - b.y - h);
      if (far < 0) continue;
      const d = dice(x, y, 17);
      if (d > 0.62 - far * 0.05) continue;
      const name = d < 0.09 && !snow && tree !== 'cactus' ? 'pine' : tree;
      const s = get(`${name}.${Math.floor(dice(x, y, 18) * things[name]!.variants!)}`);
      put(outside, y + 1, s, x * T + T - s.ax + Math.round((dice(x, y, 19) - 0.5) * 14), (y + 2) * T - s.ay - Math.round(dice(x, y, 20) * 10), { mode: landscape, colour: trees, lit: light });
    }
    // Shadows of things outdoors lie on the ground.
    const shadows = new Batch(shades.n + 64);
    function gate(r: Rect) {
      const x = r.x * T, foot = (r.y + r.h) * T, wide = r.w * T;
      for (const u of [x - 12, x + wide + 12]) {
        put(outside, r.y, get('turret'), u - 16, foot - 68, { lit: 0.34 });
        lamps.push({ x: u, y: foot - 16, r: 36, colour: 0xffac43 });
      }
      for (let offset = 0; offset < wide; offset += 32) put(outside, r.y, get('lintel'), x + Math.min(wide - 32, offset), foot - 39);
      tall = Math.max(tall, 5);
    }
    for (const exit of world.exits) gate(exit);
    for (const town of world.towns) {
      const { rect: q, gate: g } = town, end = q.y + q.h - 1, centre = g.x + g.w/2;
      // This whole footprint is blocked. Little roads and a low wall make the boundary visible.
      for (let y = q.y; y <= end; y++) for (let x = q.x; x < q.x + q.w; x++) {
        const side = x === q.x || x === q.x + q.w - 1;
        if (y === q.y || y === end && Math.abs(x+0.5-centre) > 2.5)
          put(outside, y, get('rampart'), x*T, y*T);
        else if (side) put(outside, y, get('hedge.0'), x*T, y*T-4);
        if (side || y === q.y) continue;
        const road = Math.abs(x+0.5-centre) < 1.1 || y === end-5 || y === end-1;
        if (!road && (y < end-9 || y >= end-4 || Math.abs(x+0.5-centre)>=3) && !town.houses.some(({at:r}) => x>=r.x && x<r.x+r.w && y>=r.y && y<r.y+r.h) && dice(x,y) < 0.16)
          put(outside, y, get(dice(x,y,1) < 0.4 ? 'bush.0' : 'flowers.1'), x*T, y*T);
      }
      for (const x of [q.x+1, q.x+q.w-2]) put(outside, end, get('pennant'), x*T, end*T+2, { colour: tint(hue(town.hue)), lit: 0.26 });
      gate(town.gate);
      for (const { at: r, style, hue } of town.houses) {
        const row = r.y + r.h - 1, foot = (row + 1) * T, size = r.w * T, mid = r.x * T + size / 2;
        shadows.rect(shadow, mid - size / 2, foot - 10, size + 4, 14);
        const add = (name: string, colour = clear, mode = 0) => {
          const h = Math.round(size * 40 / 36);
          outside.push({ row, layer: 0, s: get(name), x: r.x * T, y: foot - h, w: size, h, colour, lit: 0.22, mode });
          tall = Math.max(tall, Math.ceil(h / T));
        };
        const material = styles[style] ? style : 'brick';
        add(`cottage-${material}`);
        add(`tiles-${material}`, tint(roofColour(material, hue)));
        add('candle', clear, atNight);
      }
    }
    if (world.vacant) {
      const { rect: r, sign } = world.vacant;
      for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) {
        if (x !== r.x && x !== r.x + r.w - 1 && y !== r.y && y !== r.y + r.h - 1) continue;
        if (Math.abs(x - sign.x) < 2 && Math.abs(y - sign.y) <= 1) continue;
        put(outside, y, get('fence'), x * T, y * T, { lit: 0.22 });
      }
      put(outside, sign.y, get('site'), sign.x * T - 11, sign.y * T - 20, { lit: 0.6 });
    }
    const marks = world.towns.map(t => ({ kind: t.landmark, at: t.landmarkAt }));
    if (world.landmark) marks.push(world.landmark);
    for (const { kind: landmark, at: m } of marks) {
      const s = get(atlas.has(`mark-${landmark}`) ? `mark-${landmark}` : 'mark-obelisk'), x = (m.x + m.w / 2) * T, foot = (m.y + m.h) * T;
      shadows.rect(shadow, x - 30, foot - 22, 74, 22);
      put(outside, m.y + m.h - 1, s, x - s.ax, foot - s.ay);
      tall = Math.max(tall, Math.ceil(s.h / T));
      if (landmark === 'lighthouse') lamps.push({ x, y: foot - 82, r: 90, colour: 0xffe2a0 });
      if (landmark === 'great-oak' || landmark === 'stone-circle') lamps.push({ x, y: foot - 24, r: 50, colour: 0xffb060 });
    }
    shadows.copy(shades, 0, shades.n);
    // Rails of bridges: one behind who walks there, one before.
    for (let i = g.indexOf(Ground.bridge); i >= 0; i = g.indexOf(Ground.bridge, i + 1)) {
      const X = (i % w) + b.x, Y = Math.floor(i / w) + b.y, water = (i: number, j: number) => kind(X + i, Y + j) === Ground.water;
      if (water(0, -1)) put(outside, Y - 1, get('rail0'), X * T, Y * T - 7);
      if (water(0, 1)) put(outside, Y, get('rail0'), X * T, Y * T + T - 7);
      if (water(-1, 0)) put(outside, Y - 1, get('rail1'), X * T - 1, Y * T);
      if (water(1, 0)) put(outside, Y - 1, get('rail1'), X * T + T - 3, Y * T);
    }
    return { rows: new Rows(outside, b.y - edge, h + 2 * edge), shadows, lamps, tall };
  }

  /** One house: what is in it, its roof and its windows. */
  function raise(place: Building, i: number, props: Prop[]): Omit<House, 'place' | 'index' | 'look' | 'props'> {
    const { rect: r } = place, style = styles[place.style] ? place.style : 'brick', roofTone = tint(roofColour(style, place.hue)), capTone = tint(mix(mix(styles[style]!.cap, hue(place.hue), 0.22), 0xffffff, 0.22)), id = hashOf(place.id);
    const own = (x: number, y: number) => houseOf(x, y) === i + 1, wall = (x: number, y: number) => own(x, y) && kind(x, y) === Ground.wall;
    const inn: Item[] = [], top: Item[] = [], lit: Item[] = [], lamps: Spot[] = [], flat: [number, number, number][] = [], centre = { x: 0, y: 0, n: 0 };
    for (const p of props) {
      const s = drawingOf(p), x = (p.at.x + p.w / 2) * T, foot = (p.at.y + p.h) * T;
      if (p.kind === 'rug') put(inn, p.at.y, s, x - s.w / 2, foot - s.h, { colour: tint(mix(0xffffff, hue(place.hue + 5), 0.55)), lit: inLight, layer: -1 });
      else put(inn, p.at.y + p.h - 1, s, x - s.ax, foot - s.ay, { lit: p.kind === 'screen' || p.kind === 'tank' || p.kind === 'arcade' || p.kind === 'server' ? 0.95 : inLight });
    }
    let first = Infinity, last = -Infinity;
    for (let x = r.x; x < r.x + r.w; x++) {
      let end = -Infinity;
      for (let y = r.y + r.h - 1; y >= r.y; y--) {
        if (!own(x, y)) continue;
        first = Math.min(first, y);
        last = Math.max(last, y);
        if (!own(x, y + 1)) end = y;
        centre.x += x; centre.y += y; centre.n++;
        const X = x * T, Y = y * T;
        if (wall(x, y)) {
          const m = tidy((wall(x, y - 1) ? 1 : 0) | (wall(x + 1, y) ? 2 : 0) | (wall(x, y + 1) ? 4 : 0) | (wall(x - 1, y) ? 8 : 0) | (wall(x + 1, y - 1) ? 16 : 0) | (wall(x + 1, y + 1) ? 32 : 0) | (wall(x - 1, y + 1) ? 64 : 0) | (wall(x - 1, y - 1) ? 128 : 0));
          put(inn, y, get(`cap${m}`), X, Y - wallUp, { colour: capTone, lit: 0.45, layer: 1 });
          if (!(m & 4)) {
            if (own(x, y + 1)) put(inn, y, get(`paper${place.hue % 3}`), X, Y - wallUp + 9, { colour: tint(mix(0xffffff, hue(place.hue), 0.5)), lit: inLight });
            else put(inn, y, get(`low-${style}`), X, Y - wallUp + 9, { lit: 0.1 });
          }
        }
        // The roof: which edge is nearest, and how far it is.
        let d = 1;
        const out = (dx: number, dy: number) => !own(x + dx, y + dy);
        for (; d <= slopeWide; d++) { let any = false; for (let k = -d; k <= d && !any; k++) any = out(k, -d) || out(k, d) || out(-d, k) || out(d, k); if (any) break; }
        let name = 'flat';
        if (d <= slopeWide) {
          const side = (f: (k: number) => boolean) => { for (let k = 1 - d; k < d; k++) if (f(k)) return true; return false; };
          const n = side((k) => out(k, -d)), s = side((k) => out(k, d)), e = side((k) => out(d, k)), o = side((k) => out(-d, k));
          name = (n && s) || (e && o) ? 'flat' : n ? (o ? 'nw' : e ? 'ne' : 'n') : s ? (o ? 'sw' : e ? 'se' : 's') : o ? 'w' : e ? 'e' : out(-d, -d) ? 'NW' : out(d, -d) ? 'NE' : out(-d, d) ? 'SW' : 'SE';
        }
        put(top, end, get(`roof-${style}-${name}${name === 'flat' ? (dice(x, y, id) > 0.5 ? 1 : 0) : d - 1}`), X, Y - roofUp, { colour: roofTone, lit: 0.24 });
        if (name === 'flat') flat.push([x, y, end]);
      }
    }
    // The fronts: along every wall that looks down, with windows in turns and pillars at the ends.
    const gates = new Set(place.doors.map((p) => `${p.x},${p.y}`));
    for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) if (own(x, y) && !own(x, y + 1)) {
      const left = !own(x - 1, y) || own(x - 1, y + 1), right = !own(x + 1, y) || own(x + 1, y + 1), gate = (k: number) => gates.has(`${x + k},${y}`);
      const window = !left && !right && !gate(0) && !gate(-1) && !gate(1) && (x - r.x) % 2 === 1;
      put(top, y, get(`front-${style}${left ? '-l' : right ? '-r' : window ? '-w' : ''}`), x * T, (y + 1) * T - roofUp, { layer: 1, lit: 0.12 });
      if (window && dice(x, y, id) > 0.25) put(lit, y, get(`lit-${style}`), x * T, (y + 1) * T - roofUp, { mode: atNight });
      if (gate(0) && !gate(-1)) {
        put(top, y, get('gate'), x * T, (y + 1) * T - 24, { layer: 2 });
        put(top, y, get('awning'), x * T - 4, (y + 1) * T - 29, { layer: 3, colour: tint(hue(place.hue)), lit: 0.3 });
        if (kind(x, y + 1) !== nowhere) lamps.push({ x: x * T + T, y: (y + 1) * T, r: 46, colour: 0xffc873 });
      }
    }
    if (place.kind === 'castle') {
      const clock = get('mark-clock-tower');
      put(top, last, clock, (r.x + r.w / 2) * T - clock.ax, (r.y+r.h-2)*T - clock.ay, { layer: 2, lit: 0.45 });
      for (let x = r.x + 2; x < r.x+r.w-2; x++) {
        put(top, last, get('rampart'), x*T, (r.y+r.h)*T-40, { layer: 2, lit: 0.32 });
        if (Math.abs(x+0.5-r.x-r.w/2) === 1.5) put(top, last, get('pennant'), x*T, (r.y+r.h)*T-27, { layer: 3, colour: tint(0xcb3a56) });
      }
      for (const x of [r.x, r.x + r.w - 2]) for (const y of [r.y + 1, r.y + r.h - 1]) {
        put(top, last, get('turret'), x * T, (y + 1) * T - 68, { layer: 4, lit: 0.3 });
      }
    }
    const cx = centre.x / Math.max(1, centre.n), cy = centre.y / Math.max(1, centre.n), [mx, my] = flat.reduce<[number, number]>((m, [x, y]) => (Math.hypot(x - cx, y - cy) < Math.hypot(m[0] - cx, m[1] - cy) ? [x, y] : m), flat.length ? [flat[0]![0], flat[0]![1]] : [r.x + r.w / 2, r.y + r.h / 2]);
    let ridge = Math.floor(my);
    while (own(Math.floor(mx), ridge - 1)) ridge--;
    // A few things on the roof, away from each other. Its middle stays free for the name.
    const taken: [number, number][] = [[mx, my]], many = Math.min(5, 2 + Math.floor(flat.length / 70));
    for (let k = 0, tries = 0; k < many && tries < 40 && flat.length; tries++) {
      const [x, y, end] = flat[Math.floor(dice(id, tries) * flat.length)]!;
      if (taken.some(([a, c]) => Math.hypot(a - x, (c - y) * 1.5) < 6.5)) continue;
      const s = get(`top-${roofThings[(id + k * 3 + (id >> 8)) % roofThings.length]!}`);
      taken.push([x, y]);
      put(top, end, s, x * T + 8 - s.ax, y * T + 14 - roofUp - s.ay, { layer: 2, lit: 0.2 });
      k++;
    }
    const rows = Math.max(1, last - first + 1), base = Number.isFinite(first) ? first : r.y;
    return { box: { x: r.x * T, y: r.y * T - roofUp, w: r.w * T, h: r.h * T + roofUp }, inside: new Rows(inn, base, rows + 1), roof: new Rows(top, base, rows + 1), lights: new Rows(lit, base, rows + 1), rows: [base, base + rows - 1], middle: { x: mx * T + 8, y: my * T + 8 - roofUp, top: ridge * T - roofUp }, lamps };
  }
}
