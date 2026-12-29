import assert from 'node:assert/strict';
import test from 'node:test';
import { allocate, became, deskId, emptyConfig, wellFormed } from '../src/world/allocate.ts';
import { edit } from '../src/world/edit.ts';
import { sizes, type CampusConfig, type Entities } from '../src/world/config.ts';
import { apart, freePlots, samePlot, unclaimed } from '../src/world/land.ts';
import { buildingId, castle, townHallId, townId } from '../src/world/types.ts';
import { generate } from '../src/world/generate.ts';
import { settle } from '../src/world/settle.ts';
import { crowd, invented } from './world-invented.ts';

const start = (e: Entities) => allocate(emptyConfig('campus'), e);
const town = townId('shop'), task = buildingId('shop', 'T0');
const seat = (c: CampusConfig, agent: string) => c.desks.find((d) => d.agent === agent);

test('only creation time and stable ids decide order, and no change gives back the same object', () => {
  const e = invented(30, 500), c = start(e);
  assert.deepEqual(wellFormed(c), []);
  assert.deepEqual(start({ projects: e.projects.reverse(), tasks: e.tasks.reverse(), agents: e.agents.reverse() }), c);
  assert.equal(allocate(c, e), c);
  assert.equal(seat(c, 'claude/lead')?.building, castle);
  assert.equal(seat(c, 'claude/shop')?.building, townHallId('shop'));
  assert.deepEqual(start({ projects: [], tasks: [], agents: [] }).buildings.map((b) => b.id), [castle]);
});

test('a project called * has a town hall distinct from the castle', () => {
  const common = { createdAt: 1, busy: false, prefix: '' };
  const c = start({
    projects: [{ name: '*', createdAt: 1 }],
    tasks: [{ project: '*', name: 'Atlas', prefix: 'AT', createdAt: 1 }],
    agents: [{ ...common, key: 'all', project: null }, { ...common, key: 'local', project: '*' }, { ...common, key: 'worker', project: '*', prefix: 'AT' }],
  });
  assert.deepEqual(wellFormed(c), []);
  assert.notEqual(townHallId('*'), castle);
  assert.equal(seat(c, 'all')?.building, castle);
  assert.equal(seat(c, 'local')?.building, townHallId('*'));
  assert.equal(c.buildings.find((b) => b.id === seat(c, 'worker')?.building)?.prefix, 'AT');
});

test('for all three kinds, grow before the last chair fills, shrink only at half capacity', () => {
  for (const id of [castle, townHallId('shop'), task]) {
    let c = emptyConfig('test');
    for (const [count, capacity] of [[0, 2], [1, 2], [2, 6], [5, 6], [6, 12], [12, 20], [21, 20], [7, 20], [6, 12], [4, 12], [3, 6], [2, 6], [1, 2]] as const) {
      const e = crowd(count);
      if (id !== task) for (const a of e.agents) { a.prefix = ''; if (id === castle) a.project = null; }
      c = allocate(c, e);
      assert.equal(sizes[c.buildings.find((b) => b.id === id)!.size], capacity);
      assert.equal(c.desks.length, Math.min(20, count));
    }
  }
});

test('only a busy arrival displaces someone, starting with the last idle arrival', () => {
  const e = crowd(30), c = start(e);
  assert.deepEqual(c.desks.map((d) => d.agent), e.agents.slice(0, 20).map((a) => a.key));
  for (const i of [19, 23, 25]) e.agents[i]!.busy = true;
  const next = allocate(c, e);
  assert.equal(seat(next, 'a23')?.spot, 18);
  assert.equal(seat(next, 'a25')?.spot, 17);
  for (const a of e.agents) a.busy = true;
  assert.equal(allocate(next, e), next);
  e.agents.shift();
  assert.equal(seat(allocate(next, e), 'a17')?.spot, 0);
});

test('renaming a task, starting a plan, transferring and seating, including a race for a desk', () => {
  const e = crowd(3, 2), c = start(e), id = deskId(task, 5);
  const next = edit(c, [{ type: 'seat', agent: 'a0', desk: id }]);
  assert.equal(seat(next, 'a0')!.spot, 5);
  assert.deepEqual(edit(next, [{ type: 'seat', agent: 'a2', desk: id }]), next);
  assert.throws(() => edit(next, [{ type: 'seat', agent: 'a1', desk: id }]), /task/);
  e.tasks[0]!.name = 'New';
  e.agents[0]!.key = 'live';
  const live = allocate(became(next, 'a0', 'live'), e);
  assert.equal(seat(live, 'live')!.spot, 5);
  assert.deepEqual(live.buildings.find((b) => b.id === task), { ...next.buildings.find((b) => b.id === task), name: 'New' });
  e.agents[0]!.prefix = 'T1';
  assert.equal(seat(allocate(live, e), 'live')!.building, buildingId('shop', 'T1'));
});

test('closing and returning, on both levels, reserves only the last twelve plots and keeps every record', () => {
  for (const map of [true, false]) {
    const all = map ? invented(16, 0) : crowd(0, 16), scope = map ? 'map' : town;
    const places = (c: CampusConfig) => map ? c.towns : c.buildings.filter((b) => b.prefix);
    const e = structuredClone(all), first = start(e);
    let c = first;
    for (let i = 0; i < 15; i++) { (map ? e.projects : e.tasks).shift(); c = allocate(c, e); }
    assert.equal(places(c).length, 16);
    assert.equal(places(c).filter((p) => !p.plot).length, 3);
    const free = unclaimed(c, scope), old = free.filter((p) => p.kept);
    assert.equal(old.length, 12);
    assert.ok(!free[0]!.kept);
    const moved = edit(c, [{ type: 'move', id: places(c).find((p) => !p.closed)!.id, plot: old[0]!.plot }]);
    assert.equal(places(moved).filter((p) => !p.plot).length, 4);
    const back = allocate(c, all);
    for (const p of places(c)) {
      const now = places(back).find((q) => q.id === p.id)!;
      assert.ok(!now.closed && now.plot);
      if (p.plot) assert.deepEqual(now.plot, p.plot);
      assert.equal(now.dice, p.dice);
    }
    assert.deepEqual(wellFormed(back), []);
  }
});

test('edits are all or none, restricted to one town, and hiding keeps desks', () => {
  const e = invented(3, 20), c = start(e), old = structuredClone(c);
  const b = c.buildings.find((b) => b.prefix && b.town !== town)!;
  assert.throws(() => edit(c, [{ type: 'rename', id: town, name: 'Market' }, { type: 'swap', id: task, with: b.id }]));
  assert.deepEqual(c, old);
  for (const id of [castle, townHallId('shop')]) assert.throws(() => edit(c, [{ type: 'move', id, plot: freePlots(c)[0]!.plot }]));
  const hidden = allocate(edit(c, [{ type: 'hide', id: town }]), e);
  assert.deepEqual(hidden.desks, c.desks);
  assert.deepEqual(edit(hidden, [{ type: 'show', id: town }]), c);
  const less = allocate(edit(c, [{ type: 'hide', id: task }]), e), names = (c: CampusConfig) => generate(c, town).buildings.map((b) => b.id);
  assert.deepEqual([less.desks, names(less)], [c.desks, names(c).filter((id) => id !== task)]);
  assert.deepEqual(edit(less, [{ type: 'show', id: task }]), c);
  for (const id of [castle, townHallId('shop')]) assert.throws(() => edit(c, [{ type: 'hide', id }]), /cannot be hidden/);
  const changed = edit(c, [{ type: 'rename', id: task, name: ' Test  one ' }, { type: 'recolour', id: town, hue: 2 }, { type: 'scenery', id: town, scenery: 'pines' }, { type: 'style', id: task, style: 'stone' }, { type: 'motif', id: task, motif: 'library' }, { type: 'landmark', id: town, landmark: 'rocket' }]);
  assert.equal(changed.buildings.find((b) => b.id === task)!.label, 'Test one');
  assert.equal(changed.towns.find((t) => t.id === town)!.landmark, 'rocket');
  assert.deepEqual(allocate(edit(c, [{ type: 'reseed', seed: c.seed }]), e), c);
});

test('an incoming district keeps all distances, and the existing towns and desks stay put', () => {
  const c = start(crowd(4)), e = invented(6, 0);
  e.projects.shift();
  const other = start(e), next = settle(c, other);
  assert.ok(samePlot(next.towns.find((t) => t.id === town)!.plot!, c.towns[0]!.plot!));
  assert.deepEqual(next.desks.filter((d) => d.building === task), c.desks);
  for (const a of other.towns) for (const b of other.towns) {
    const plot = (id: string) => next.towns.find((t) => t.id === id)!.plot!;
    assert.equal(apart(plot(a.id), plot(b.id)), apart(a.plot!, b.plot!));
  }
});
