import assert from 'node:assert/strict';
import test from 'node:test';
import { allocate, buildingId, edit, emptyConfig, freePlots, generate, Ground, sizes, theMap, townId, wellFormed, type CampusConfig, type Entities, type Point, type Rect, type World } from '../src/world/index.ts';
import { dice, hash } from '../src/world/chance.ts';
import { apart, plotAt, plotRect } from '../src/world/land.ts';
import { crowd, invented } from './world-invented.ts';

const town = townId('shop'), task = buildingId('shop', 'T0');
const start = (e: Entities, seed = 'one') => allocate(emptyConfig(seed), e);
const index = (w: World, p: Point) => (p.y - w.bounds.y) * w.bounds.w + p.x - w.bounds.x;
const inside = (r: Rect, p: Point) => p.x >= r.x && p.y >= r.y && p.x < r.x + r.w && p.y < r.y + r.h;

/** Flood with a square two tiles wide. A tile is reached if any corner of the square gets there. */
function check(w: World) {
  const { w: width, h } = w.bounds, n = width * h, seen = new Uint8Array(n), hit = new Uint8Array(n), queue = new Int32Array(n);
  let tail = 0;
  function visit(k: number) {
    if (k < 0 || k + width + 1 >= n || seen[k] || (k + 1) % width === 0) return;
    seen[k] = 1;
    if (w.solid[k] || w.solid[k + 1] || w.solid[k + width] || w.solid[k + width + 1]) return;
    queue[tail++] = k;
    hit[k] = hit[k + 1] = hit[k + width] = hit[k + width + 1] = 1;
  }
  visit(index(w, w.spawn) - 1);
  for (let i = 0; i < tail; i++) {
    const k = queue[i]!;
    visit(k - 1); visit(k + 1); visit(k - width); visit(k + width);
  }
  const reached = (p: Point, name: string) => assert.ok(hit[index(w, p)], `${name} in ${w.place} at ${p.x},${p.y}`);
  reached(w.spawn, 'spawn');
  reached(w.vacant!.stand, 'vacant');
  for (const t of w.towns) {
    reached(t.stand, t.id);
    assert.ok(!inside(t.gate, t.stand));
  }
  for (const r of [...w.exits, ...w.towns.map((t) => t.gate)]) {
    assert.ok(!inside(r, w.spawn));
    for (let x = r.x; x < r.x + r.w; x++) for (let y = r.y; y < r.y + r.h; y++) reached({ x, y }, 'travel');
  }
  const desks = new Set<number>();
  for (const b of w.buildings) {
    assert.ok(inside(b.plot, b.rect) && inside(b.plot, { x: b.rect.x + b.rect.w - 1, y: b.rect.y + b.rect.h - 1 }));
    assert.equal(b.desks.length, sizes[b.size]);
    assert.ok(b.doors.length >= 2);
    for (const p of b.doors) {
      reached(p, b.id);
      assert.equal(w.ground[index(w, p)], Ground.door);
    }
    for (const d of b.desks) {
      reached(d.stand, d.id);
      assert.equal(Math.abs(d.stand.x - d.seat.x) + Math.abs(d.stand.y - d.seat.y), 1);
      for (const p of [d.at, { x: d.at.x + 1, y: d.at.y }, d.seat, d.stand]) {
        const i = index(w, p);
        assert.equal(w.solid[i], Number(p !== d.stand));
        assert.ok(!desks.has(i));
        desks.add(i);
      }
    }
  }
}

test('same world after other visits, also when input lists are reversed', () => {
  const c = start(invented(20, 300)), before = generate(c);
  generate(c, town);
  assert.deepEqual(generate({ ...c, towns: c.towns.toReversed(), buildings: c.buildings.toReversed(), desks: c.desks.toReversed() }), before);
  assert.equal(generate(c, 'unknown').place, theMap);
  const hidden = edit(c, [{ type: 'hide', id: town }]);
  assert.ok(!generate(hidden, town).towns.some((t) => t.id === town));
  assert.equal(generate(hidden, town).place, theMap);
  const closed = allocate(c, { projects: [], tasks: [], agents: [] });
  assert.equal(generate(closed, town).place, theMap);
  assert.equal(closed.desks.length, 0);
});

test('adding a project or task uses precisely the advertised site', () => {
  for (let i = 1; i <= 30; i++) {
    const c = start(crowd(0, i), String(i));
    for (const p of [town, theMap]) {
      const e = crowd(0, i + 1);
      e.projects.push({ name: 'new', createdAt: 2 });
      const vacant = generate(c, p).vacant!, next = generate(allocate(c, e), p);
      const plot = [...next.buildings, ...next.towns].find((b) => b.id === (p === town ? buildingId('shop', 'T' + i) : townId('new')))!.plot;
      assert.deepEqual(freePlots(c, p)[0]!.rect, plot);
      assert.ok(inside(plot, vacant.rect) && inside(plot, vacant.stand));
    }
  }
});

test('neighbours are distinctive and the same landmark stands in both worlds', () => {
  const c = start(invented(60, 500));
  for (const a of c.towns) for (const b of c.towns) if (apart(a.plot!, b.plot!) === 1) {
    assert.notEqual(a.landmark, b.landmark);
    assert.notEqual(a.scenery, b.scenery);
    assert.notEqual(a.hue, b.hue);
  }
  for (const t of generate(c).towns) assert.equal(generate(c, t.id).landmark?.kind, t.landmark);
  for (const b of c.towns) assert.deepEqual(plotAt(c.seed, plotRect(c.seed, b.plot!).x, plotRect(c.seed, b.plot!).y), b.plot);
});

test('doors and desk tiles are identical in all larger sizes, and only lost chairs are reassigned', () => {
  let c = start(crowd(0)), prev = generate(c, town);
  for (let n = 1; n <= 22; n++) {
    c = allocate(c, crowd(n));
    const w = generate(c, town), building = (world: World) => world.buildings.find((b) => b.id === task)!;
    const a = building(prev), b = building(w);
    assert.deepEqual(b.doors, a.doors);
    for (const [i, d] of a.desks.entries()) assert.deepEqual({ ...b.desks[i], agent: d.agent }, d);
    prev = w;
  }
  const e = crowd(20);
  e.agents = [e.agents[1]!, e.agents[5]!, e.agents[19]!];
  const small = allocate(c, e);
  assert.deepEqual(small.desks.map((d) => [d.spot, d.agent]), [[0, 'a19'], [1, 'a1'], [5, 'a5']]);
});

test('320 independent histories of opening, closing, finishing, returning, growing and changing activity', () => {
  for (let i = 0; i < 320; i++) {
    const d = dice(hash(i)), all = invented(4, 40, i), away = new Set<object>();
    all.agents.push(...crowd(26).agents);
    let c = start(all, String(i));
    for (let j = 0; j < 24; j++) {
      if (j % 6 === 0) {
        const project = 'project-' + j, prefix = 'N' + j, createdAt = 10_000 + j;
        all.projects.push({ name: project, createdAt });
        all.tasks.push({ project, name: 'Task ' + j, prefix, createdAt });
        all.agents.push({ key: 'new/' + j, project, prefix, createdAt, busy: d.chance(0.5) });
      }
      const thing = d.pick([d.pick(all.projects), d.pick(all.tasks), d.pick(all.agents)]);
      if (j % 5 === 0 && away.size) away.delete(d.pick([...away]));
      else if (away.has(thing)) away.delete(thing);
      else away.add(thing);
      const a = d.pick(all.agents);
      a.busy = !a.busy;
      const e = { projects: all.projects.filter((x) => !away.has(x)), tasks: all.tasks.filter((x) => !away.has(x)), agents: all.agents.filter((x) => !away.has(x)) };
      const next = allocate(c, e), places = new Map([...next.towns, ...next.buildings].map((p) => [p.id, p]));
      assert.deepEqual(wellFormed(next), []);
      for (const p of [...c.towns, ...c.buildings]) {
        const q = places.get(p.id)!;
        assert.equal(q.dice, p.dice);
        if (q.plot && p.plot) assert.deepEqual(q.plot, p.plot);
      }
      const desks = new Map(next.desks.map((x) => [x.agent, x])), here = new Map(e.agents.map((x) => [x.key, x]));
      for (const old of c.desks) {
        const b = next.buildings.find((x) => x.id === old.building)!, agent = here.get(old.agent!);
        if (b.closed || !agent || old.spot >= sizes[b.size]!) continue;
        const seat = desks.get(old.agent);
        if (seat) assert.equal(seat.spot, old.spot);
        else {
          assert.ok(!agent.busy);
          const replacement = next.desks.find((x) => x.building === old.building && x.spot === old.spot)!;
          assert.ok(here.get(replacement.agent!)!.busy);
        }
      }
      if (j % 8 === 0) {
        const map = generate(next);
        check(map);
        for (const t of map.towns) {
          const old = c.towns.find((p) => p.id === t.id);
          if (old?.plot) assert.deepEqual(t.plot, plotRect(c.seed, old.plot));
        }
      }
      c = next;
    }
    check(generate(c));
    for (const t of c.towns) if (!t.closed) check(generate(c, t.id));
  }
});

test('a map of 60 towns, 40 tasks with 500 agents, and one more at an existing desk', (t) => {
  const times = [[], [], []] as number[][];
  for (let i = 0; i < 25; i++) {
    const map = start(invented(60, 500), String(i)), c = start(crowd(500, 40), String(i)), next = allocate(c, crowd(501, 40));
    const begin = performance.now(), m = generate(map), a = performance.now(), w = generate(c, town), b = performance.now(), more = generate(next, town), end = performance.now();
    if (i > 4) [a - begin, b - a, end - b].forEach((ms, j) => times[j]!.push(ms));
    assert.equal(m.towns.length, 60);
    assert.equal(w.solid, more.solid);
    assert.equal(w.props, more.props);
    assert.equal(w.ground, more.ground);
    assert.equal(w.buildings.filter((x, j) => x !== more.buildings[j]).length, 1);
    assert.notEqual(w.revision, more.revision);
    if (!i) { check(m); check(more); }
  }
  times.forEach((list, i) => {
    list.sort((a, b) => a - b);
    t.diagnostic(`${['map', 'town', 'desk'][i]} median ${list[10]!.toFixed(3)} ms, p95 ${list[18]!.toFixed(3)} ms`);
    assert.ok(list[10]! < [30, 30, 3][i]!);
  });
});

test('the plot and desk numbers in version 2 keep their meaning', () => {
  // A change here would put people elsewhere on opening a saved file.
  const w = generate(start(crowd(20), 'golden'), town);
  const places = w.buildings.map((b) => [b.id, b.plot, b.doors, b.desks.map((d) => [d.id, d.at, d.seat, d.stand])]);
  assert.equal(hash(JSON.stringify(places)).toString(36), '1be4pid');
});

test('moving and swapping buildings changes just their plots, and all the desks go with them', () => {
  const c = start(crowd(16, 2)), second = buildingId('shop', 'T1'), plot = freePlots(c, town)[0]!.plot;
  const moved = edit(c, [{ type: 'move', id: task, plot }]), swapped = edit(moved, [{ type: 'swap', id: task, with: second }]);
  const at = (config: CampusConfig, id: string) => config.buildings.find((b) => b.id === id)!.plot;
  assert.deepEqual(at(swapped, task), at(c, second));
  assert.deepEqual(at(swapped, second), plot);
  assert.deepEqual(swapped.desks, c.desks);
  assert.deepEqual(swapped.towns, c.towns);
  check(generate(swapped, town));
});
