// The parts of the engine that work without a browser. What it does in one is checked by scripts/campus-lab-check.ts.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import type { AgentView, Mood, Scene } from '../src/scene/types.ts';
import { allocate, emptyConfig, became } from '../src/world/allocate.ts';
import { Ground, townId, type Point, type Building, type World } from '../src/world/types.ts';
import { hues as count, landmarks, motifs, props, sceneries, styles } from '../src/world/catalogue.ts';
import { fixture } from './engine-fixture.ts';
import * as building from '../src/engine/art/building.ts';
import { drawAll } from '../src/engine/art/index.ts';
import { marks } from '../src/engine/art/landmarks.ts';
import { looks, nameOf, sits, walks, type Dress, type Kind, type View } from '../src/engine/art/people.ts';
import { draw } from '../src/engine/art/pixels.ts';
import { things } from '../src/engine/art/props.ts';
import { gap, Sheet, shelves, type Atlas, type Sprite } from '../src/engine/atlas.ts';
import { Camera, levelOf, most, zooms } from '../src/engine/camera.ts';
import { Crowd, kindOf, lookOf } from '../src/engine/crowd.ts';
import { lay, place, type Card } from '../src/engine/labels.ts';
import { hues } from '../src/engine/colours.ts';
import type { Batch } from '../src/engine/gl.ts';
import { listen, type Hands } from '../src/engine/input.ts';
import { buildMap, seasons, type Rows, type WorldMap } from '../src/engine/map.ts';
import { ahead, beside, built, contains } from '../src/engine/reach.ts';
import { Land } from '../src/engine/walk.ts';
import { dice } from '../src/world/chance.ts';
import { generate } from '../src/world/generate.ts';
import { crowd as workers, invented } from './world-invented.ts';

const { floorOf, styles: walls } = building, sheet = new Sheet();
drawAll(sheet);
const atlas = sheet.pack();
const sizes = [[1, 3], [10, 70], [3, 200], [30, 500]] as const, worlds = sizes.flatMap(([p, n]) => {
  const c = allocate(emptyConfig('engine'), invented(p, n));
  return [generate(c), generate(c, townId('shop'))];
});
worlds.push(fixture(), fixture(townId('Beacon')), generate(allocate(emptyConfig('engine'), workers(500,40)), townId('shop')));

/** A small land from a drawing: # cannot be walked on, . is grass, = is a path. */
function land(...rows: string[]): Land {
  const w = rows[0]!.length, cells = rows.join('');
  return new Land({ bounds: { x: 0, y: 0, w, h: rows.length }, solid: Uint8Array.from(cells, (c) => (c === '#' ? 1 : 0)), ground: Uint8Array.from(cells, (c) => (c === '=' ? Ground.path : Ground.grass)) } as World);
}
const long = (from: Point, way: Point[]) => way.reduce((n, p, i) => n + Math.hypot(p.x - (way[i - 1] ?? from).x, p.y - (way[i - 1] ?? from).y), 0);
/** Whether the character has space at every point of a way. */
function clear(l: Land, from: Point, way: Point[]) {
  let a = from;
  for (const b of way) { const n = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 0.05); for (let i = 0; i <= n; i++) { const x = a.x + ((b.x - a.x) * i) / n, y = a.y + ((b.y - a.y) * i) / n; assert(l.free(x, y), `through a wall at ${x}, ${y}`); } a = b; }
}

test('finds the shortest way around what is in the way, and says when there is none', () => {
  const l = land('.......', '..###..', '....#..', '..###..', '.......'), from = { x: 3.5, y: 2.5 }, to = { x: 5.5, y: 2.5 }, way = l.path(from, to)!;
  clear(l, from, way);
  assert.deepEqual(way.at(-1), to);
  assert.equal(long(from, way), 10, 'two to the left, two up, four to the right and two down');
  assert.equal(land('..#..', '..#..').path({ x: 0.5, y: 0.5 }, { x: 4.5, y: 0.5 }), null);
  assert.equal(l.path(from, { x: 2.5, y: 1.5 }), null, 'into a wall');
  assert.equal(l.path(from, { x: 99, y: 0 }), null, 'out of the world');
  assert.deepEqual(l.path(from, { x: 3.2, y: 2.6 }), [{ x: 3.2, y: 2.6 }], 'within one tile');
});
test('does not cut corners, and goes straight over open ground', () => {
  const corner = land('..', '#.'), way = corner.path({ x: 0.5, y: 0.5 }, { x: 1.5, y: 1.5 })!;
  assert.deepEqual(way, [{ x: 1.5, y: 0.5 }, { x: 1.5, y: 1.5 }]);
  const open = land(...Array<string>(12).fill('.'.repeat(12)));
  assert.equal(open.path({ x: 0.5, y: 0.5 }, { x: 10.5, y: 6.5 })!.length, 1);
});
test('takes the path where that is hardly further', () => {
  const l = land('..........', '..........', '==========', '..........'), way = l.path({ x: 0.5, y: 1.5 }, { x: 9.5, y: 1.5 })!;
  assert(Math.abs(long({ x: 0.5, y: 1.5 }, way) - 9) < 1.2);
});
test('in real worlds of several sizes everybody can be reached from where one begins', () => {
  for (const w of worlds) {
    const l = new Land(w), from = { x: w.spawn.x + 0.5, y: w.spawn.y + 0.5 }, desks = w.buildings.flatMap((r) => r.desks).filter((d) => d.agent);
    for (const d of desks.filter((_, i) => i % Math.ceil(desks.length / 12) === 0)) {
      const way = l.path(from, { x: d.stand.x + 0.5, y: d.stand.y + 0.5 });
      assert(way, `no way to ${d.agent}`);
      clear(l, from, way);
    }
  }
});

test('whoever goes to a room stands in it and beside nobody, so that E opens the room', () => {
  let rooms = 0;
  const wrong: string[] = [];
  for (let seed = 1; seed <= 60; seed++) {
    const w = generate(allocate(emptyConfig(`rooms ${seed}`), workers(90, 18)), townId('shop')), l = new Land(w);
    for (const r of w.buildings) {
      const at = l.inside(r), door = r.doors[0]!;
      rooms++;
      if (!at || !r.floors.some((p) => at.x > p.x && at.x < p.x + p.w && at.y > p.y && at.y < p.y + p.h)) wrong.push(`${seed} ${r.id}: not in it`);
      else if (r.desks.some((d) => Math.hypot(d.stand.x + 0.5 - at.x, d.stand.y + 0.5 - at.y) < beside)) wrong.push(`${seed} ${r.id}: beside a desk`);
      // One gets there on foot, and stands at the same place then.
      else assert.deepEqual(l.path({ x: door.x + 0.5, y: door.y + 0.5 }, at)?.at(-1), at, `${seed} ${r.id}`);
    }
  }
  assert(rooms > 1000, `${rooms} rooms`);
  assert.equal(wrong.length, 0, `${wrong.length} of ${rooms} rooms: ${wrong.slice(0, 5).join(', ')}`);
});
test('what lies ahead is the building whose tiles one is on or whose door is near, and not the yard in its corner', () => {
  let yards = 0;
  for (let seed = 1; seed <= 12; seed++) {
    const w = generate(allocate(emptyConfig(`ahead ${seed}`), workers(90, 18)), townId('shop')), { houseAt } = buildMap(w, atlas), { bounds: b } = w;
    for (const h of w.buildings) for (let y = h.rect.y; y < h.rect.y + h.rect.h; y++) for (let x = h.rect.x; x < h.rect.x + h.rect.w; x++) {
      const at = { x: x + 0.5, y: y + 0.5 }, next = ahead(w, at), c = (y - b.y) * b.w + x - b.x;
      if (houseAt[c]) assert.deepEqual(next, { building: w.buildings[houseAt[c]! - 1]!.id }, `${seed} ${h.id} ${x},${y}`);
      else if (w.buildings.every((o) => o.doors.every((d) => Math.hypot(d.x - x, d.y - y) >= 3.2))) { yards++; assert.equal(next, null); }
      assert.equal(built(w.ground[c]!), houseAt[c] !== 0);
    }
  }
  assert(yards > 0, 'no building has a yard');
});
test('where every place in a room is beside a desk, one goes to the one nearest to the door', () => {
  const l = land('#####', '#...#', '#...#', '##.##'), room = { doors: [{ x: 2, y: 3 }], floors: [{ x: 1, y: 1, w: 3, h: 2 }], desks: [{ stand: { x: 2, y: 1 } }] } as Building;
  assert.deepEqual(l.inside(room), { x: 2.5, y: 1.5 });
  assert.deepEqual(l.inside({ ...room, desks: [{ stand: { x: 1, y: 1 } }] } as Building), { x: 3.5, y: 1.5 }, 'and else further away');
});
test('after something was built, one goes on by the same way if it is free, and else by another one', () => {
  const free = land('......', '......', '......'), from = { x: 0.5, y: 0.5 }, to = { x: 5.5, y: 0.5 }, way = free.path(from, to)!, wall = land('..#...', '..#...', '......');
  assert.equal(free.onward(from, way, to), way);
  assert.equal(land('......', '......', '..##..').onward(from, way, to), way, 'what is built beside it does not matter');
  const around = wall.onward(from, way, to)!;
  assert.notDeepEqual(around, way);
  clear(wall, from, around);
  assert.deepEqual(around.at(-1), to);
  assert.deepEqual(free.onward(from, way, { x: 3.5, y: 2.5 })!.at(-1), { x: 3.5, y: 2.5 }, 'what one walks to is elsewhere now');
  assert.equal(land('..#...', '..#...', '..#...').onward(from, way, to), null);
});

test('walls stop, and one slides along them', () => {
  const l = land('.....', '.....', '#####'), p = { x: 2.5, y: 1.5 };
  const down = l.step(p, 0, 0.6);
  assert(down.y >= 1.5 && down.y < 1.8, `at ${down.y}`);
  const along = l.step(down, 0.4, 0.4);
  assert.equal(Math.round((along.x - down.x) * 10), 4);
  assert(Math.abs(along.y - down.y) < 0.2);
});
test('nobody gets through a wall or out of the world, however slow the frames are', () => {
  const l = land('....#....', '....#....', '....#....');
  for (const far of [0.1, 1, 5, 40]) assert(l.step({ x: 2.5, y: 1.5 }, far, 0).x < 4);
  const out = l.step({ x: 1.5, y: 1.5 }, -30, -30);
  assert(out.x > 0 && out.y > 0);
});
test('whoever runs against the corner of a door is led through it', () => {
  const l = land('.....', '##.##', '.....');
  let p: Point = { x: 2.12, y: 2.5 };
  for (let i = 0; i < 40; i++) p = l.step(p, 0, -0.09);
  assert(p.y < 1, `stays at ${JSON.stringify(p)}`);
});
test('finds the nearest free tile, and none if there is none', () => {
  const l = land('#####', '###.#', '#####');
  assert.deepEqual(l.nearest({ x: 0.5, y: 0.5 }), { x: 3.5, y: 1.5 });
  assert.equal(land('##', '##').nearest({ x: 0.5, y: 0.5 }), null);
});

test('closing any task leaves routes to all remaining desks, the site and the exit, including in a town with no tasks', () => {
  for (const tasks of [1, 5]) for (let seed = 0; seed < 8; seed++) {
    const all = workers(3 * tasks, tasks), config = allocate(emptyConfig('close ' + seed), all);
    const town = townId('shop'), original = generate(config, town);
    for (const b of original.buildings.filter(b => b.kind === 'task')) {
      const next = allocate(config, { ...all, tasks: all.tasks.filter(t => t.prefix !== b.prefix), agents: all.agents.filter(a => a.prefix !== b.prefix) });
      const w = generate(next, town), l = new Land(w), d = b.doors[0]!;
      assert.equal(w.buildings.filter(b => b.kind === 'task').length, tasks - 1);
      const from = l.reachable({ x: d.x + 0.5, y: d.y + 1.5 }, w.spawn);
      assert(l.fits(from.x, from.y));
      for (const goal of [w.spawn, w.vacant!.stand, ...w.exits, ...w.buildings.flatMap(h => [...h.doors, ...h.desks.map(d => d.stand)])]) {
        assert(l.path(from, { x: goal.x + 0.5, y: goal.y + 0.5 }), 'stranded after closing ' + b.id);
      }
    }
  }
});

test('return to a vanished door uses the closest reachable tile even if the land was cropped', () => {
  const l = land('...#.', '...#.', '...#.'), spawn = { x: 0, y: 0 };
  assert.deepEqual(l.reachable({x:4.5,y:1.5},spawn), {x:2.5,y:1.5});
  assert.deepEqual(l.reachable({x:104.5,y:2.5},spawn), {x:2.5,y:2.5});
  assert.deepEqual(l.reachable({x:1.5,y:2.5},spawn), {x:1.5,y:2.5});
});
test('the zoom decides the level, and each level has a zoom that belongs to it', () => {
  for (const level of ['map', 'town', 'building', 'desk'] as const) assert.equal(levelOf(zooms[level], level === 'map'), level);
  assert.deepEqual([0.1, 1.14, 1.15, 2.99, 3, 6].map(z => levelOf(z)), ['town', 'town', 'building', 'building', 'desk', 'desk']);
});
const camera = () => Object.assign(new Camera(), { w: 1000, h: 600, land: { x: 0, y: 0, w: 4000, h: 3000 }, x: 2000, y: 1500 });
const come = (c: Camera, follow: Point) => { let n = 0; while (c.step(1 / 60, follow, false)) assert(++n < 600, 'the camera never rests'); return n; };
test('the camera comes to rest at the character, in the middle of what is not covered', () => {
  const c = camera();
  c.insets = { left: 300, right: 0, top: 0, bottom: 100 };
  come(c, { x: 1200, y: 900 });
  const o = c.origin();
  assert(Math.abs(o.x + 1200 * c.zoom - 650) < 1 && Math.abs(o.y + 900 * c.zoom - 250) < 1);
});
test('what is under the pointer stays there while one zooms', () => {
  const c = camera(), at = c.toWorld(800, 100);
  c.zoomTo(3.3, 800, 100);
  come(c, { x: 0, y: 0 });
  const now = c.toWorld(800, 100);
  assert.equal(c.zoom, 3.3);
  assert(Math.hypot(now.x - at.x, now.y - at.y) < 0.01);
});
test('the picture stays where it is on the page when a panel opens, and comes back softly to the character', () => {
  const c = camera(), at = { x: 900, y: 700 };
  come(c, at);
  const corner = c.origin();
  c.reframe(() => { c.w = 620; c.insets = { left: 0, right: 0, top: 0, bottom: 80 }; });
  assert.deepEqual(c.origin(), corner, 'a panel on the right');
  c.reframe(() => { c.w = 400; }, 220);
  assert.deepEqual([c.origin().x + 220, c.origin().y], [corner.x, corner.y], 'a column on the left');
  assert.equal(c.step(0.016, { x: 3000, y: 2000 }, false), false);
  assert.deepEqual([c.origin().x + 220, c.origin().y], [corner.x, corner.y], 'the character walks away');
  c.follow();
  const far = () => Math.hypot(c.x - 3000, c.y - 2000), was = far();
  c.step(0.016, { x: 3000, y: 2000 }, false);
  assert(far() < was && far() > was * 0.9, 'it begins softly');
  come(c, { x: 3000, y: 2000 });
  assert(far() < 1);
  // Something is built, so that there is more land. Nobody asked for the picture to move.
  c.land = { x: -500, y: -500, w: 5000, h: 4000 };
  assert.equal(c.step(0.016, { x: 3000, y: 2000 }, false), false);
});
test('the camera does not leave the land, nor zoom without end', () => {
  const c = camera();
  c.panBy(1e6, 1e6);
  assert.deepEqual(c.toWorld(0, 0), { x: 0, y: 0 });
  c.zoomTo(1000);
  assert.equal(c.goal, most);
  c.zoomTo(0);
  come(c, { x: 0, y: 0 });
  assert.equal(c.zoom, c.least());
  const a = c.toWorld(0, 0), b = c.toWorld(1000, 600);
  assert(a.x <= 0.01 && a.y <= 0.01 && b.x >= 3999 && b.y >= 2999, 'all of it is in view');
});

const card = (id: string, x: number, y: number, more: Partial<Card> = {}): Card => ({ id, look: id, w: 100, h: 30, x, y, spots: [[0, 0], [0, 40]], rank: 1, target: { kind: 'agent', key: id }, paint() {}, ...more });
test('labels do not overlap: the more urgent one stays, others move or give way', () => {
  const both = place([card('calm', 0, 0, { spots: [[0, 0], [0, 50]] }), card('urgent', 10, 10, { rank: 9 })], 1);
  assert.deepEqual(both.map((p) => [p.card.id, p.x, p.y]), [['urgent', 10, 10], ['calm', 0, 50]]);
  const one = place([card('calm', 0, 0, { spots: [[0, 0]] }), card('urgent', 10, 10, { rank: 9 })], 1);
  assert.deepEqual(one.map((p) => p.card.id), ['urgent']);
  const must = place([card('calm', 0, 0, { spots: [[0, 0]], must: true }), card('urgent', 10, 10, { rank: 9 })], 1);
  assert.equal(must.length, 2);
});
test('hundreds of labels: none covers another, and the most urgent are all there', () => {
  const cards = Array.from({ length: 400 }, (_, i) => card(`c${i}`, (i * 137) % 1500, (i * 71) % 900, { rank: i % 50 === 0 ? 90 : i % 7 })), out = place(cards, 1.3);
  for (const [i, a] of out.entries()) for (const b of out.slice(i + 1)) assert(a.x + 100 <= b.x || b.x + 100 <= a.x || a.y + 30 <= b.y || b.y + 30 <= a.y, `${a.card.id} and ${b.card.id}`);
  assert.equal(out.filter((p) => p.card.rank === 90).length, 8);
  assert.deepEqual(place([...cards].reverse(), 1.3).map((p) => p.card.id), out.map((p) => p.card.id), 'the order in which they come does not matter');
});
test('a label leaves the sign of somebody who waits free if it can', () => {
  const sign = [{ x: 20, y: 5, w: 26, h: 26, weight: 8 }];
  assert.equal(place([card('a', 0, 0)], 1, 3, sign)[0]!.y, 40);
  assert.equal(place([card('a', 0, 0, { spots: [[0, 0]] })], 1, 3, sign)[0]!.y, 0, 'but it does not vanish');
  assert.equal(place([card('a', 0, 0, { spots: [[0, 0]], most: 5 })], 1, 3, sign).length, 0, 'unless it may');
  assert.equal(place([card('a', 0, 0, { spots: [[0, 0]], most: 5 })], 1, 3, [{ ...sign[0]!, of: 'a' }]).length, 1, 'its own does not count');
});
test('where a label covers something everywhere, it takes the place where that is worth least, or its small form', () => {
  const roof = { x: 0, y: 0, w: 100, h: 30, weight: 10, part: true } as const;
  assert.equal(place([card('a', 0, 0, { spots: [[0, 0], [0, 20], [0, 10]] })], 1, 3, [roof])[0]!.y, 20, 'where it covers the smallest part');
  const small = { look: 'small', w: 40, h: 14, spots: [[0, 35]] as const, paint() {} }, some = [{ x: 0, y: 0, w: 100, h: 30, weight: 6 }];
  assert.deepEqual(place([card('a', 0, 0, { spots: [[0, 0]], small })], 1, 3, some).map((p) => [p.card.look, p.y]), [['small', 35]]);
  assert.deepEqual(place([card('a', 0, 0, { spots: [[0, 0]], small })], 1, 3).map((p) => p.card.look), ['a']);
});
test('a large card opens on top: the others stay where they are, and what it covers goes', () => {
  const small = place([card('a', 0, 0, { spots: [[0, 0]] }), card('b', 0, 50, { spots: [[0, 0]] }), card('c', 400, 0, { spots: [[0, 0]] }), card('waits', 0, -40, { spots: [[0, 0]], rank: 90 })], 1);
  const open = lay(small, card('a', 0, 0, { look: 'large', w: 180, h: 70, spots: [] }), 1, []);
  assert.deepEqual(open.slice(1).map((p) => [p.card.id, p.x, p.y]).sort(), [['c', 400, 0], ['waits', 0, -40]], 'rather over one that is calm');
  assert.deepEqual(open[0]!.was, { x: 0, y: 0, w: 100, h: 30 }, 'it knows where the small one was, for the pointer');
  assert(open[0]!.x <= 0 && open[0]!.y <= 0 && open[0]!.x + 180 >= 100 && open[0]!.y + 70 >= 30, 'it grows out of the small one');
  const me = { x: 40, y: -30, w: 20, h: 28, weight: 12 }, away = lay(small, card('d', 50, 0, { w: 180, h: 70, spots: [[-90, -80], [-90, 40]] }), 1, [me]);
  assert.equal(away[0]!.y, 40, 'not over the character');
});

test('drawings are packed without overlap and with space between them', () => {
  const wanted = Array.from({ length: 300 }, (_, i) => ({ w: 4 + ((i * 37) % 90), h: 4 + ((i * 53) % 70) })), { at, height } = shelves(wanted, 512);
  const used = new Uint8Array(512 * height);
  for (const [i, { w, h }] of wanted.entries()) for (let y = at[i]!.y; y < at[i]!.y + h; y++) for (let x = at[i]!.x; x < at[i]!.x + w; x++) { assert(x < 512 && !used[y * 512 + x]); used[y * 512 + x] = 1; }
  assert(wanted.reduce((n, s) => n + s.w * s.h, 0) / used.length > 0.7, 'too much is left empty');
  assert.throws(() => shelves([{ w: 600, h: 1 }], 512));
});
test('in the real atlas no drawing lies on another, and it is not larger than every graphics card takes', () => {
  assert(atlas.size <= 2048 && atlas.height <= 2048);
  const used = new Uint8Array(atlas.size * atlas.height);
  for (const name of atlas.names()) {
    const s = atlas.get(name);
    assert(s.u >= gap && s.v >= gap && s.u + s.w + gap <= atlas.size && s.v + s.h + gap <= atlas.height, name);
    for (let y = s.v; y < s.v + s.h; y++) for (let x = s.u; x < s.u + s.w; x++) { const i = y * atlas.size + x; if (used[i]) assert.fail(`${name} lies on another`); used[i] = 1; }
  }
});
test('the edge of a tile goes on around it, and half solid colours are multiplied', () => {
  const s = new Sheet();
  s.tile('a', draw(2, 2, (p) => { p.rect(0, 0, 2, 2, 0x336699); }));
  const a = s.pack(64), t = a.get('a'), at = (x: number, y: number) => [...a.data.subarray((y * 64 + x) * 4, (y * 64 + x) * 4 + 4)];
  assert.deepEqual(at(t.u - 1, t.v - 1), [0x33, 0x66, 0x99, 255]);
  assert.deepEqual(at(t.u + 2, t.v + 1), at(t.u, t.v));
  assert.throws(() => s.add('a', draw(1, 1, () => {})), /Two drawings/);
  assert.throws(() => a.get('b'), /no drawing called b/);
});

/** The pixels of a drawing as text, to see that two are not the same. */
const pixels = (a: Atlas, s: Sprite) => { const out: string[] = []; for (let y = 0; y < s.h; y++) { const at = ((s.v + y) * a.size + s.u) * 4; out.push(Buffer.from(a.data.subarray(at, at + s.w * 4)).toString('base64')); } return `${s.w}×${s.h} ${out.join('')}`; };
test('no line shows between two pieces of a wall: their edges go on around them', () => {
  const at = (x: number, y: number) => new Uint32Array(atlas.data.buffer)[y * atlas.size + x];
  for (const name of atlas.names().filter((n) => /^(cap|paper|low-)/.test(n))) {
    const s = atlas.get(name);
    for (let y = s.v; y < s.v + s.h; y++) assert.deepEqual([at(s.u - 1, y), at(s.u + s.w, y)], [at(s.u, y), at(s.u + s.w - 1, y)], name);
  }
});
test('everything that a world can contain has a drawing of its own', () => {
  const seen = new Map<string, string>(), own = (name: string) => {
    assert(atlas.has(name), `no drawing for ${name}`);
    const p = pixels(atlas, atlas.get(name)), other = seen.get(p);
    assert(!other, `${name} looks like ${other}`);
    assert(/[^A=]/.test(p.split(' ')[1]!), `${name} is empty`);
    seen.set(p, name);
  };
  for (const kind of Object.keys(props)) { assert(things[kind] || kind === 'rug', `${kind} would be a crate`); own(`${kind}.0`); }
  for (const l of landmarks) { assert(marks[l], `${l} is not drawn`); own(`mark-${l}`); }
  for (const s of styles) { assert(walls[s], `${s} is not drawn`); own(`cottage-${s}`); own(`tiles-${s}`); own(`low-${s}`); }
  // From afar only this tells what an agent does.
  const moods: Record<Mood, string> = { need: 'state-need', work: 'state-work0', waits: 'state-waits', limit: 'state-limit', good: 'state-good', idle: 'state-idle', fail: 'state-fail', off: 'state-off', planned: 'state-planned' };
  for (const s of Object.values(moods)) own(s);
  for (const m of [...motifs, 'bureau']) assert(floorOf[m] && atlas.has(`floor-${floorOf[m]}0`), `${m} has no floor`);
  assert.equal(hues.length, count);
  assert.equal(building.hues, hues, 'the old way to them leads to the same list');
});
test('every figure has every pose from every side', () => {
  for (const [dress, kinds] of Object.entries(looks)) for (const [kind, n] of Object.entries(kinds)) for (let look = 0; look < n; look++) {
    for (const view of ['down', 'up', 'side'] as View[]) for (const pose of walks) assert(atlas.has(nameOf(kind as Kind, dress as Dress, look, view, pose)));
    for (const view of ['down', 'up'] as View[]) for (const pose of sits) assert(atlas.has(nameOf(kind as Kind, dress as Dress, look, view, pose)), nameOf(kind as Kind, dress as Dress, look, view, pose));
  }
});

const agent = (key: string, more: Partial<AgentView> = {}): AgentView => ({ key, code: key, name: '', harness: 'claude', harnessName: 'Claude', model: '', role: 'worker', goal: '', line: '', mood: 'work', status: '', doing: 'typing', needs: null, progress: null, ...more });
test('who an agent is can be seen, and it always looks the same', () => {
  assert.deepEqual(['claude', 'Claude (account2)', 'codex', 'gemini', 'opencode', ''].map(kindOf), ['claude', 'claude', 'codex', 'gemini', 'other', 'other']);
  assert.deepEqual(lookOf(agent('x')), lookOf(agent('x', { mood: 'fail', line: 'something else' })));
  assert(new Set(Array.from({ length: 60 }, (_, i) => lookOf(agent(`a${i}`)).look)).size > 3, 'they all look alike');
  assert.notEqual(lookOf(agent('x', { role: 'manager' })).dress, lookOf(agent('x')).dress);
});
test('real worlds of several sizes can be drawn, and everybody sits where the world says', () => {
  for (const w of worlds) {
    const map = buildMap(w, atlas), crowd = new Crowd(atlas), desks = w.buildings.flatMap((r) => r.desks).filter((d) => d.agent);
    const scene: Scene = { agents: new Map(desks.map((d) => [d.agent!, agent(d.agent!)])), places: new Map() };
    crowd.setMap(map, scene);
    assert.equal(map.houses.length, w.buildings.length);
    assert.equal(crowd.byKey.size, desks.length);
    for (const d of desks) assert.equal(crowd.byKey.get(d.agent!)!.desk, d);
    // All rectangles of the ground are in exactly one of the pieces that are drawn or left out.
    assert.equal(map.pieces.reduce((n, p) => n + p.to - p.from, 0), map.ground.n);
  }
  assert(worlds.some(w => w.towns.length >= 30));
  assert(worlds.some(w => w.buildings.length === 41));
});
test('all scenery palettes are distinct, and changing one invalidates terrain', () => {
  const w = fixture(townId('Beacon')), base = buildMap(w, atlas);
  assert(sceneries.length >= 8);
  for (const s of sceneries) assert(seasons[s]);
  assert.equal(new Set(sceneries.map(s => seen(buildMap({ ...w, scenery: s }, atlas, base)).ground)).size, sceneries.length);
});
test('no edge of the grass lies on a floor, a door or a bridge, wherever the squares of the ground meet', () => {
  const names = new Map(atlas.names().map((n) => { const { u, v } = atlas.get(n); return [`${u},${v}`, n]; }));
  for (const w of worlds) {
    const { ground: b } = buildMap(w, atlas), of = new Uint16Array(b.f.buffer), drawn = Array.from({ length: b.n }, (_, i) => names.get(`${of[i * 16 + 8]},${of[i * 16 + 9]}`)!), built = drawn.findIndex((n) => /^(floor|mat|bridge|shade|white)/.test(n));
    assert(built > 0 && drawn.slice(built).every((n) => !/^(grass|meadow|path|plaza|water|wood)/.test(n)), 'land comes after a floor');
  }
});
/** Everything about a map that can be seen, to compare two. */
function seen(m: WorldMap) {
  const list = (b: Batch) => hashed(Buffer.from(b.f.buffer, 0, b.n * 32)), rows = (r: Rows) => [r.y0, list(r.batch), hashed(Buffer.from(JSON.stringify(r)))];
  return {
    ground: list(m.ground), pieces: m.pieces, outside: rows(m.outside), lamps: m.lamps, tall: m.tall, tiles: [hashed(Buffer.from(m.houseAt.buffer))],
    houses: m.houses.map((h) => [h.place, h.index, h.box, h.rows, rows(h.inside)]),
  };
}
const hashed = (b: Buffer) => createHash('sha1').update(b).digest('hex');
test('what is kept from the map before saves time and changes nothing, whatever happened', () => {
  let map: WorldMap | undefined, config = emptyConfig('history');
  for (const n of [1, 2, 6, 14, 22, 48, 58, 20, 10, 3, 0]) {
    config = allocate(config, workers(n, n ? 3 : 0));
    const w = generate(config, townId('shop'));
    map = buildMap(w, atlas, map);
    assert.deepEqual(seen(map), seen(buildMap(w, atlas)), `${n} agents`);
  }
});
test('the same if single tiles and things are changed by hand', () => {
  // Every kind of ground next to every other, which no real world has.
  const d = dice(7), kinds = [Ground.grass, Ground.meadow, Ground.path, Ground.plaza, Ground.water, Ground.bridge, Ground.bridge, Ground.floor, Ground.wall], n = 70;
  let mixed: World = { ...worlds[0]!, bounds: { x: -30, y: -30, w: n, h: n }, ground: Uint8Array.from({ length: n * n }, () => d.pick(kinds)), buildings: [], props: [] };
  // A long bridge over the line between two squares: its planks turn with what is above it, far away.
  for (let y = -12; y < 12; y++) mixed.ground[(y + 30) * n + 40] = Ground.bridge;
  mixed.ground[17 * n + 40] = Ground.water;
  let was = buildMap(mixed, atlas);
  for (let i = 0; i < 100; i++) {
    mixed = { ...mixed, ground: mixed.ground.slice() };
    // Most of them close to the line between two squares of the ground, at 0 and 32.
    const near = () => (d.chance(0.8) ? d.pick([0, 32]) + d.from(-3, 2) : d.from(-30, 39));
    mixed.ground[i ? (near() + 30) * n + near() + 30 : 17 * n + 40] = i ? d.pick(kinds) : Ground.grass;
    was = buildMap(mixed, atlas, was);
    assert.deepEqual(seen(was), seen(buildMap(mixed, atlas)), `tile ${i}: not what comes out from nothing`);
  }
  let real = generate(allocate(emptyConfig('by hand'), invented(2, 12)), townId('shop'));
  was = buildMap(real, atlas);
  for (let i = 0; i < 40; i++) {
    const { rect: r } = d.pick(real.buildings), props = real.props.slice(), ground = real.ground.slice(), k = d.pick(props.flatMap((p, k) => (was.houseAt[(p.at.y - real.bounds.y) * real.bounds.w + p.at.x - real.bounds.x] ? [k] : [])));
    if (i & 1) ground[(d.from(r.y, r.y + r.h) - real.bounds.y) * real.bounds.w + d.from(r.x, r.x + r.w - 1) - real.bounds.x] = d.pick(kinds);
    else props[k] = { ...props[k]!, kind: d.pick(props).kind };
    real = { ...real, props, ground };
    was = buildMap(real, atlas, was);
    assert.deepEqual(seen(was), seen(buildMap(real, atlas)), `change ${i}: not what comes out from nothing`);
  }
});
test('somebody who sits down changes nothing of the map but who sits there', () => {
  const c = allocate(emptyConfig('sits'), invented(6, 40)), a = generate(c), { agent: who } = c.desks[0]!, b = generate({ ...c, desks: c.desks.map((d) => (d.agent === who ? { ...d, agent: 'claude/new' } : d)) }), was = buildMap(a, atlas), crowd = new Crowd(atlas);
  // Also if the world came another way, with lists of its own.
  for (const w of [b, structuredClone(b)]) {
    const map = buildMap(w, atlas, was);
    assert.ok(map.ground === was.ground && map.outside === was.outside && map.houses.every((h, i) => h.inside === was.houses[i]!.inside), 'something was made again');
    crowd.setMap(map, { agents: new Map(), places: new Map() });
    assert.ok(crowd.byKey.has('claude/new') && !crowd.byKey.has(who!));
  }
});

test('E opens by its letter, and one walks with the keys at the place of W, A, S and D', () => {
  const keys = new EventTarget(), stop = new AbortController(), heard: string[] = [], g = globalThis as unknown as Record<string, unknown>, before = [g.addEventListener, g.HTMLElement, g.Element];
  Object.assign(g, { addEventListener: keys.addEventListener.bind(keys), HTMLElement: class {}, Element: class {} });
  try {
    listen(new EventTarget() as HTMLCanvasElement, { listening: () => true, open: () => (heard.push('open'), true), walk: (x: number, y: number) => heard.push(`${x},${y}`) } as unknown as Hands, stop.signal);
    const press = (key: string, code: string) => { heard.length = 0; for (const type of ['keydown', 'keyup']) keys.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), { key, code })); return heard.join(' '); };
    for (const [key, code] of [['e', 'KeyE'], ['E', 'KeyE'], ['e', 'KeyD'], ['e', 'KeyK'], ['у', 'KeyE'], ['ε', 'KeyE'], ['Enter', 'Enter']] as const) assert.equal(press(key, code), 'open', `${key} at ${code}`);
    for (const [key, code] of [['.', 'KeyE'], ['f', 'KeyE']] as const) assert.equal(press(key, code), '', `${key} at ${code}`);
    for (const [key, code, way] of [['w', 'KeyW', '0,-1'], ['z', 'KeyW', '0,-1'], ['q', 'KeyA', '-1,0'], ['o', 'KeyS', '0,1'], ['в', 'KeyD', '1,0']] as const) assert.equal(press(key, code), `${way} 0,0`, `${key} at ${code}`);
  } finally {
    stop.abort();
    ['addEventListener', 'HTMLElement', 'Element'].forEach((k, i) => { if (before[i]) g[k] = before[i]; else delete g[k]; });
  }
});
test('a changed scene touches only those who changed', () => {
  const w = worlds.at(-1)!, crowd = new Crowd(atlas), keys = w.buildings.flatMap((r) => r.desks).flatMap((d) => d.agent ?? []), agents = new Map(keys.map((k) => [k, agent(k)]));
  crowd.setMap(buildMap(w, atlas), { agents, places: new Map() });
  assert.equal(crowd.setScene({ agents: new Map(agents), places: new Map() }, 5).length, 0);
  const changed = crowd.setScene({ agents: new Map(agents).set(keys[3]!, agent(keys[3]!, { mood: 'need', needs: 'question' })), places: new Map() }, 7);
  assert.equal(changed.length, 1);
  assert.equal(crowd.byKey.get(keys[3]!)!.since, 7);
});
test('who starts comes alive at the desk where it sat, and looks the same as before', () => {
  const c = allocate(emptyConfig('starts'), invented(3, 20)), who = c.desks.find((d) => d.agent)!.agent!, at = generate(c).buildings.flatMap((b) => b.desks).find((d) => d.agent === who)!.id, crowd = new Crowd(atlas), scene = (...all: AgentView[]): Scene => ({ agents: new Map(all.map((a) => [a.key, a])), places: new Map() });
  const map = buildMap(generate(c), atlas), waits = agent(who, { mood: 'planned', code: 'API-7' });
  crowd.setMap(map, scene(waits));
  assert.equal(crowd.woken.length, 0);
  const { look } = crowd.byKey.get(who)!;
  // The same one, and one that took its place under a name of its own.
  crowd.setScene(scene({ ...waits, mood: 'work' }), 5);
  assert.deepEqual(crowd.woken.map((s) => s.key), [who]);
  crowd.setMap(map, scene(waits));
  crowd.setMap(buildMap(generate(became(c, who, 'claude/started')), atlas), scene(agent('claude/started', { code: 'API-7' })));
  const now = crowd.byKey.get('claude/started')!;
  assert.deepEqual([crowd.woken.map((s) => s.key), now.desk.id, now.look], [['claude/started'], at, look]);
  // Somebody else who sits down later at a desk that was free did not start there.
  crowd.woken = [];
  crowd.setMap(map, scene(agent(who)));
  assert.equal(crowd.woken.length, 0);
});
