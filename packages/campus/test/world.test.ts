import assert from 'node:assert/strict';
import test from 'node:test';
import { allocate, became, deskId, edit, emptyConfig, firstOf, freePlots, freeSlots, generate, Ground, headquarters, landmarks, officeId, plotDistance, farthest, roomId, settle, wellFormed, type Building, type CampusConfig, type Entities, type World } from '../src/world/index.ts';
import { dice, hash } from '../src/world/chance.ts';
import { apart, plotAt, plotRect, wild } from '../src/world/land.ts';
import { meet, planOf, shapes, desksIn } from '../src/world/plan.ts';
import { make } from '../src/world/generate.ts';
import { history, invented, nameOf } from './world-invented.ts';

const place = (e: Entities, seed = 'one', before = emptyConfig(seed)) => allocate(before, e);
const agent = (key: string, project: string | null, prefix: string, createdAt: number, more: object = {}) => ({ key, project, prefix, createdAt, done: false, ...more });
/** One project with one task and this many agents. */
const crowd = (n: number, tasks = 1): Entities => ({ projects: [{ name: 'shop', createdAt: 1 }], tasks: Array.from({ length: tasks }, (_, i) => ({ project: 'shop', prefix: `T${i}`, name: `Task ${i}`, createdAt: 2 + i })), agents: Array.from({ length: n }, (_, i) => agent(`a${i}`, 'shop', `T${i % tasks}`, 100 + i)) });
const same = (a: World, b: World) => assert.ok(a.revision === b.revision && Buffer.from(a.ground).equals(Buffer.from(b.ground)) && Buffer.from(a.solid).equals(Buffer.from(b.solid)) && JSON.stringify([a.buildings, a.props, a.spawn]) === JSON.stringify([b.buildings, b.props, b.spawn]));
const shuffled = <T>(all: T[], seed: number): T[] => all.map((x, i) => ({ x, r: hash(seed, i) })).sort((a, b) => a.r - b.r).map(({ x }) => x);
const desksOf = (w: World) => new Map(w.buildings.flatMap((b) => b.rooms).flatMap((r) => r.desks).filter((d) => d.agent).map((d) => [d.agent!, JSON.stringify([d.id, d.at, d.seat, d.stand])]));
const at = (w: World, of: Uint8Array, x: number, y: number) => of[(y - w.bounds.y) * w.bounds.w + x - w.bounds.x];

/** Everything that can be walked to from where one begins. */
function reached(w: World): (x: number, y: number) => boolean {
  const { x: x0, y: y0, w: W, h: H } = w.bounds, seen = new Uint8Array(W * H), next = [(w.spawn.y - y0) * W + w.spawn.x - x0];
  assert.equal(w.solid[next[0]!], 0, 'one begins on free ground');
  seen[next[0]!] = 1;
  for (let i = next.pop(); i !== undefined; i = next.pop()) for (const j of [i % W ? i - 1 : i, (i + 1) % W ? i + 1 : i, i - W, i + W]) if (j >= 0 && j < W * H && !seen[j] && !w.solid[j]) { seen[j] = 1; next.push(j); }
  return (x, y) => seen[(y - y0) * W + x - x0] === 1;
}
/** What has to hold in every world. */
function check(w: World, c: CampusConfig) {
  const can = reached(w), spots = new Set<string>();
  assert.equal(w.ground.length, w.bounds.w * w.bounds.h);
  for (const b of w.buildings) {
    assert.ok(b.doors.length >= 2 && b.doors.every((p) => can(p.x, p.y)), `${b.id} has a door that can be reached`);
    for (const o of w.buildings) if (o !== b) assert.ok(!meet(o.plot, b.plot), 'plots do not overlap');
    const { rect: r, plot: p } = b;
    assert.ok(r.x >= p.x && r.y >= p.y && r.x + r.w <= p.x + p.w && r.y + r.h <= p.y + p.h, `${b.id} stays on its plot`);
    for (const room of b.rooms) {
      assert.ok(room.doors.length >= 2 && room.doors.every((p) => can(p.x, p.y) && at(w, w.ground, p.x, p.y) === Ground.door), `${room.id} can be entered`);
      for (const part of room.parts) for (const other of w.buildings.flatMap((x) => x.rooms)) for (const o of other.parts) assert.ok(o === part || !meet(o, part), `${room.id} and ${other.id} do not overlap`);
      for (const d of room.desks) {
        assert.ok(can(d.stand.x, d.stand.y), `one can stand at ${d.id}`);
        assert.equal(Math.abs(d.stand.x - d.seat.x) + Math.abs(d.stand.y - d.seat.y), 1, 'next to who sits there');
        assert.equal(at(w, w.solid, d.at.x, d.at.y) && at(w, w.solid, d.at.x + 1, d.at.y) && at(w, w.solid, d.seat.x, d.seat.y), 1);
        for (const p of [d.at, { x: d.at.x + 1, y: d.at.y }, d.seat, d.stand]) { const k = `${p.x},${p.y}`; assert.ok(!spots.has(k), 'desks do not overlap'); spots.add(k); }
      }
    }
  }
  assert.equal(desksOf(w).size, c.desks.filter((d) => d.agent && !d.away).length, 'everybody who has a desk is at one');
}

test('the same config gives the same world, whatever was made before', () => {
  const c = place(invented(12, 90)), first = generate(c);
  generate(place(invented(3, 9), 'other'));
  same(first, generate(JSON.parse(JSON.stringify(c))));
  assert.notEqual(generate(place(invented(12, 90), 'two')).revision, first.revision);
});

test('what is kept from the world before saves time and changes nothing, whatever happened', () => {
  for (let seed = 0; seed < 8; seed++) {
    let was: ReturnType<typeof make> | undefined;
    for (const { what, config } of history(seed, 24)) {
      const next = make(structuredClone(config), was?.stages), alone = make(config).world;
      try { same(next.world, alone); } catch { assert.fail(`${what}: not what comes out from nothing`); }
      was = next;
    }
  }
});
test('somebody who sits down changes a desk, and nothing else is made again', () => {
  const all = invented(12, 90), c = place(all), { room, free } = generate(c).buildings.flatMap((b) => b.rooms).map((room) => ({ room, free: room.desks.findIndex((d, i) => !d.agent && d.id === deskId(room.id, 0, i)) })).find((r) => r.free >= 0)!;
  const next = { ...c, desks: [...c.desks, { room: room.id, part: 0, spot: free, agent: 'claude/new' }] }, a = generate(c), b = generate(next);
  assert.notEqual(a.revision, b.revision);
  assert.ok(a.ground === b.ground && a.solid === b.solid && a.props === b.props, 'the land is the same object');
  for (const [i, h] of b.buildings.entries()) assert.equal(h === a.buildings[i], h.id !== room.building, h.id);
  assert.deepEqual([...desksOf(b)].filter(([k, v]) => desksOf(a).get(k) !== v).map(([k]) => k), ['claude/new']);
});

test('a world that somebody has seen stays as it is', () => {
  // If this fails, buildings moved for everybody: raise `maker` in generate.ts and say so, or find another way.
  const c = place(invented(5, 30), 'golden'), w = generate(c);
  assert.equal(hash(JSON.stringify(w.buildings.map((b) => [b.id, b.plot, b.doors, b.rooms.map((r) => [r.id, r.parts, r.doors, r.desks.map((d) => [d.id, d.seat, d.stand])])]))).toString(36), 'lkzmyj');
});

test('floor plans are part of what is stored, so they never change', () => {
  // Do not put another sum here. Everybody's rooms would be elsewhere, and files that were exported would mean something else.
  const plans = Array.from({ length: 200 }, (_, i) => planOf(hash('plan', i), false)), main = planOf(1, true);
  assert.equal(hash(JSON.stringify([...plans, main].map((p) => p.slots.map((s) => [s.door, s.pieces.map((x) => [x.rect, x.spots])])))).toString(36), '1coylrj');
});

test('the order in which things are listed does not matter', () => {
  const all = invented(20, 150), c = place(all);
  for (const seed of [1, 2, 3]) assert.deepEqual(place({ projects: shuffled(all.projects, seed), tasks: shuffled(all.tasks, seed), agents: shuffled(all.agents, seed) }), c);
});

test('allocating again changes nothing, and says so with the same object', () => {
  const all = invented(10, 80), c = place(all);
  assert.equal(allocate(c, all), c);
  assert.deepEqual(place({ projects: [], tasks: [], agents: [] }).buildings.map((b) => b.id), [headquarters]);
});

test('nothing that stands moves while a campus grows, shrinks and is renamed', () => {
  const all = invented(60, 600, 4), d = dice(7);
  const e: Entities = { projects: [], tasks: [], agents: [] };
  let c = place(e, 'growing'), before = generate(c), steps = 0;
  const look = (gone: Set<string> = new Set()) => {
    const next = allocate(c, e), w = generate(next), was = new Map(before.buildings.map((b) => [b.id, b])), old = desksOf(before), now = desksOf(w);
    for (const [id, b] of was) {
      const n = w.buildings.find((x) => x.id === id)!;
      assert.ok(n, `${id} is still there`);
      assert.deepEqual([n.plot, n.doors, n.landmark, n.landmarkAt, n.style, n.hue, n.sign], [b.plot, b.doors, b.landmark, b.landmarkAt, b.style, b.hue, b.sign]);
      for (const r of b.rooms.filter((r) => r.kind !== 'hall')) {
        const m = n.rooms.find((x) => x.id === r.id)!;
        assert.deepEqual(m.parts.slice(0, r.parts.length), r.parts, `${r.id} only grows`);
        assert.deepEqual([m.hue, m.motif, m.sign, m.doors.slice(0, r.doors.length), m.desks.slice(0, r.desks.length).map((x) => [x.id, x.at])], [r.hue, r.motif, r.sign, r.doors, r.desks.map((x) => [x.id, x.at])]);
      }
    }
    for (const [key, desk] of old) if (!gone.has(key) && now.has(key)) assert.equal(now.get(key), desk, `${key} keeps its desk`);
    for (const a of e.agents) assert.ok(now.has(a.key) || a.done, `${a.key} has a desk`);
    c = next; before = w; steps++;
  };
  for (const p of all.projects) {
    e.projects.push(p);
    e.tasks.push(...all.tasks.filter((t) => t.project === p.name));
    e.agents.push(...all.agents.filter((a) => a.project === p.name));
    if (e.projects.length % 6 === 0) look();
  }
  // Agents leave, tasks are renamed and removed, projects go.
  for (let i = 0; i < 6; i++) {
    const gone = new Set(e.agents.filter(() => d.chance(0.1)).map((a) => a.key));
    e.agents = e.agents.filter((a) => !gone.has(a.key));
    e.tasks = e.tasks.map((t) => (d.chance(0.2) ? { ...t, name: `${t.name} again` } : t));
    if (i === 3) e.projects = e.projects.filter((p) => p.name !== nameOf(5));
    look(gone);
  }
  check(before, c);
  assert.equal(before.buildings.find((b) => b.project === nameOf(5))!.archived, true);
  assert.ok(steps > 12);
});

test('every desk, room and building can be reached on foot', () => {
  for (let i = 0; i < 40; i++) {
    const d = dice(i), c = place(invented(d.from(0, 14), d.from(0, 160), i), `reach ${i}`), w = generate(c);
    check(w, c);
  }
});
test('also with every room and every annexe built, in every shape', () => {
  const seen = new Set<string>();
  for (let i = 0; i < 40 || seen.size < shapes.length; i++) {
    const e = crowd(150, 3), c = place(e, `full ${i}`), w = generate(c);
    seen.add(planOf(c.buildings.find((b) => b.id === 'b:shop')!.dice).shape);
    check(w, c);
  }
});

test('a project grows from 1 agent to 60 and beyond, in one room or in many', () => {
  for (const tasks of [1, 6, 15]) {
    let c = emptyConfig('grow'), was: World | undefined;
    for (const n of [1, 2, 3, 5, 8, 13, 21, 34, 60, 200]) {
      c = allocate(c, crowd(n, tasks));
      const w = generate(c), now = desksOf(w);
      check(w, c);
      assert.equal(now.size, n);
      if (was) for (const [key, desk] of desksOf(was)) assert.equal(now.get(key), desk);
      was = w;
    }
    assert.ok(c.buildings.some((b) => b.id === 'b:shop\n2'), '200 need a second house');
    assert.ok(c.rooms.every((r) => r.archived === false));
  }
  // One agent has a building with a room, an office and a hall.
  const one = generate(place(crowd(1))).buildings.find((b) => b.id === 'b:shop')!;
  assert.deepEqual(one.rooms.map((r) => r.kind).sort(), ['hall', 'office', 'task']);
});
test('a second house stands next to the first and looks like it', () => {
  const c = place(crowd(120)), [a, b] = ['b:shop', 'b:shop\n2'].map((id) => c.buildings.find((x) => x.id === id)!);
  assert.equal(apart(a!.plot, b!.plot), 1);
  assert.deepEqual([b!.style, b!.hue], [a!.style, a!.hue]);
  assert.equal(firstOf('b:shop\n2'), 'b:shop');
  assert.equal(firstOf('r:shop\nT0\n2'), roomId('shop', 'T0'));
  assert.equal(firstOf(officeId('shop')), officeId('shop'));
});

test('most plans have space for a large project', () => {
  const all = Array.from({ length: 300 }, (_, i) => planOf(hash('plan', i))), enough = all.filter((p) => desksIn(p) >= 32 && p.slots.length >= 6).length;
  assert.ok(enough > 270, `${enough} of 300`);
  assert.ok(all.every((p) => p.slots.length >= 4 && p.slots.every((s) => s.pieces[0]!.spots.length)));
});

test('ways and doors are at least two tiles wide', () => {
  const w = generate(place(invented(30, 200), 'wide')), { x: x0, y: y0, w: W, h: H } = w.bounds;
  const way = (x: number, y: number) => { const g = at(w, w.ground, x, y); return x >= x0 && y >= y0 && x < x0 + W && y < y0 + H && (g === Ground.path || g === Ground.bridge || g === Ground.plaza); };
  // Each tile of a street is part of a square of four.
  for (let y = y0; y < y0 + H; y++) for (let x = x0; x < x0 + W; x++) if (way(x, y)) assert.ok([[0, 0], [-1, 0], [0, -1], [-1, -1]].some(([i, j]) => way(x + i!, y + j!) && way(x + i! + 1, y + j!) && way(x + i!, y + j! + 1) && way(x + i! + 1, y + j! + 1)), `${x}, ${y} is too narrow`);
  for (const p of w.props) for (let j = 0; j < p.h; j++) for (let i = 0; i < p.w; i++) assert.ok(at(w, w.ground, p.at.x + i, p.at.y + j) !== Ground.path, `${p.kind} stands on a street`);
  for (const r of w.buildings.flatMap((b) => b.rooms).filter((r) => r.kind === 'hall')) for (const p of r.parts) assert.ok(p.w >= 2 && p.h >= 2 || p.h === 3 || p.w === 3);
});

test('neighbours do not look alike', () => {
  for (const seed of ['a', 'b', 'c']) {
    const c = place(invented(50, 60), seed), all = c.buildings;
    assert.ok(new Set(all.map((b) => b.style)).size >= 7 && new Set(all.map((b) => b.landmark)).size > landmarks.length - 2);
    for (const a of all) for (const b of all) if (a.id < b.id && apart(a.plot, b.plot) === 1 && firstOf(a.id) !== firstOf(b.id)) assert.ok(a.landmark !== b.landmark && a.hue !== b.hue, `${a.id} and ${b.id}`);
    for (const b of all) { const own = c.rooms.filter((r) => r.building === b.id && r.kind === 'task'); assert.equal(new Set(own.map((r) => r.motif)).size, own.length); assert.equal(new Set(own.map((r) => r.hue)).size, own.length); }
  }
});

test('one thing more does not change the chance of the others', () => {
  const c = place(crowd(3)), more = allocate(c, { ...crowd(3), projects: [...crowd(3).projects, { name: 'atlas', createdAt: 0 }] });
  const of = (x: CampusConfig) => x.buildings.find((b) => b.id === 'b:shop');
  assert.deepEqual(of(more), of(c));
  // Also the garden and the trees near it, unless something is built there.
  const trees = (w: World, b: Building) => w.props.filter((p) => p.at.x > b.plot.x && p.at.x < b.plot.x + b.plot.w && p.at.y > b.plot.y && p.at.y < b.plot.y + b.plot.h).map((p) => JSON.stringify(p));
  const [a, b] = [generate(c), generate(more)], shop = a.buildings.find((x) => x.id === 'b:shop')!;
  assert.deepEqual(trees(b, shop), trees(a, shop));
});

// --- who has a desk ---------------------------------------------------------

test('what is gone stays where it was, marked, and comes back to its place', () => {
  const all = crowd(4, 2), c = place(all), gone = allocate(c, { ...all, tasks: all.tasks.slice(0, 1), agents: all.agents.filter((a) => a.prefix === 'T0') });
  assert.deepEqual(gone.rooms.find((r) => r.prefix === 'T1'), { ...c.rooms.find((r) => r.prefix === 'T1'), archived: true });
  assert.deepEqual(allocate(gone, all).rooms, c.rooms);
  const none = allocate(c, { projects: [], tasks: [], agents: [] });
  assert.ok(none.buildings.every((b) => b.archived === (b.id !== headquarters)) && !none.desks.length);
  assert.deepEqual(allocate(none, { projects: all.projects, tasks: all.tasks, agents: [] }).buildings, c.buildings);
});
test('a renamed task keeps its room', () => {
  const all = crowd(2), c = place(all), next = allocate(c, { ...all, tasks: [{ ...all.tasks[0]!, name: 'Quite another name' }] });
  assert.deepEqual(next.rooms.map((r) => (r.kind === 'task' ? { ...r, name: 'Task 0' } : r)), c.rooms);
  assert.equal(generate(next).buildings.flatMap((b) => b.rooms).find((r) => r.prefix === 'T0')!.name, 'Quite another name');
});
test('an agent that moves to another task gets a desk there, and frees its old one', () => {
  const all = crowd(4, 2), c = place(all), next = allocate(c, { ...all, agents: all.agents.map((a) => (a.key === 'a0' ? { ...a, prefix: 'T1' } : a)) });
  const room = (x: CampusConfig, key: string) => x.desks.filter((d) => d.agent === key).map((d) => d.room);
  assert.deepEqual([room(c, 'a0'), room(next, 'a0')], [[roomId('shop', 'T0')], [roomId('shop', 'T1')]]);
  for (const key of ['a1', 'a2', 'a3']) assert.deepEqual(next.desks.find((d) => d.agent === key), c.desks.find((d) => d.agent === key));
});
test('a session gets the desk of the planned agent that it was', () => {
  const all = crowd(3), c = place(all), next = became(c, 'a1', 'claude/new');
  assert.deepEqual(next.desks, c.desks.map((d) => (d.agent === 'a1' ? { ...d, agent: 'claude/new' } : d)));
  assert.equal(became(c, 'nobody', 'x'), c);
  // Even if it was seen and seated before that was known.
  const both = allocate(c, { ...all, agents: [...all.agents, agent('claude/new', 'shop', 'T0', 999)] });
  assert.deepEqual(became(both, 'a1', 'claude/new').desks, next.desks);
});
test('who is done gives way when a room is full, the oldest first, before anything is built', () => {
  const room = roomId('shop', 'T0'), size = generate(place(crowd(1))).buildings.flatMap((b) => b.rooms).find((r) => r.id === room)!.desks.length;
  const all = crowd(size), done = { ...all, agents: all.agents.map((a, i) => ({ ...a, done: i === 1 || i === 2 })) }, c = allocate(place(all), done);
  assert.equal(c.desks.length, size, 'done, but there is space');
  const next = allocate(c, { ...done, agents: [...done.agents, agent('new', 'shop', 'T0', 900)] });
  assert.deepEqual([next.desks.find((d) => d.agent === 'new'), next.desks.some((d) => d.agent === 'a1'), next.desks.some((d) => d.agent === 'a2')], [{ ...c.desks.find((d) => d.agent === 'a1')!, agent: 'new' }, false, true]);
  assert.deepEqual(next.rooms, c.rooms);
  // Nothing is built for one that is done.
  const many = place({ ...crowd(40), agents: crowd(40).agents.map((a) => ({ ...a, done: true })) });
  assert.equal(many.desks.length, size);
});
test('a terminal that was closed leaves its desk free, and finds it again if nobody needed it', () => {
  const all = crowd(3), c = place(all), closed = { ...all, agents: all.agents.map((a) => ({ ...a, away: a.key === 'a1' })) }, next = allocate(c, closed), seen = desksOf(generate(next));
  assert.deepEqual([...seen.keys()].sort(), ['a0', 'a2']);
  assert.deepEqual(allocate(next, all), c);
  // Others get the desks that nobody had first, then this one, and only then is something built.
  const size = generate(c).buildings.flatMap((b) => b.rooms).find((r) => r.prefix === 'T0')!.desks.length, more = { ...closed, agents: [...closed.agents, ...Array.from({ length: size - 3 }, (_, i) => agent(`n${i}`, 'shop', 'T0', 500 + i))] };
  const full = allocate(next, more);
  assert.ok(full.desks.some((d) => d.agent === 'a1' && d.away) && full.desks.length === size);
  const last = allocate(full, { ...more, agents: [...more.agents, agent('last', 'shop', 'T0', 900)] });
  assert.deepEqual([last.desks.some((d) => d.agent === 'a1'), last.rooms], [false, full.rooms]);
  assert.equal(place({ ...all, agents: all.agents.map((a) => ({ ...a, away: true })) }).desks.length, 0, 'and it never gets one');
});
test('those who direct sit in the office, those for all projects in the headquarters', () => {
  const e = crowd(1);
  e.agents.push(agent('lead', 'shop', '', 5, { role: 'manager' }), agent('chat', null, '', 6, { role: 'guide' }));
  const w = generate(place(e)), who = (key: string) => w.buildings.flatMap((b) => b.rooms.map((r) => ({ b, r }))).find(({ r }) => r.desks.some((d) => d.agent === key))!;
  assert.deepEqual([who('lead').b.id, who('lead').r.kind, who('lead').r.id], ['b:shop', 'office', officeId('shop')]);
  assert.deepEqual([who('chat').b.id, who('chat').r.kind, who('chat').r.id], [headquarters, 'office', officeId(null)]);
  const hq = w.buildings.find((b) => b.id === headquarters)!;
  assert.ok(Math.hypot(w.spawn.x - hq.doors[0]!.x, w.spawn.y - hq.doors[0]!.y) < 12, 'one begins at its door');
});
test('work without a project has a building too', () => {
  const w = generate(place({ projects: [{ name: '', createdAt: 1 }], tasks: [{ project: '', prefix: 'G', name: 'General', createdAt: 1 }], agents: [agent('x', '', 'G', 2)] }));
  assert.equal(w.buildings.find((b) => b.id === 'b:')!.name, 'No project');
});

// --- the land ---------------------------------------------------------------

test('a point belongs to the plot that it is on', () => {
  for (const seed of ['a', 'b', 'c', 'd', 'e']) for (let col = -5; col <= 5; col++) for (let row = -5; row <= 5; row++) {
    const r = plotRect(seed, { col, row });
    for (const [x, y] of [[r.x, r.y], [r.x + r.w - 1, r.y + r.h - 1], [r.x + 20, r.y + 20]] as const) assert.deepEqual(plotAt(seed, x, y), { col, row });
  }
});
test('free plots are near, free, and never a lake', () => {
  const c = place(invented(9, 9)), free = freePlots(c);
  assert.ok(free.length > 5 && free.every((f) => !wild(c.seed, f.plot) && !c.buildings.some((b) => b.plot.col === f.plot.col && b.plot.row === f.plot.row)));
  assert.deepEqual(free.map((f) => f.ring), free.map((f) => f.ring).sort((a, b) => a - b));
});

// --- what the user changes --------------------------------------------------

const small = () => place(crowd(6, 3), 'edits');
test('edits: names, colours, landmarks, and back', () => {
  const c = small(), room = roomId('shop', 'T0'), next = edit(c, [{ type: 'rename', id: 'b:shop', name: ' The  Shop ' }, { type: 'rename', id: room, name: 'Till' }, { type: 'recolour', id: 'b:shop', hue: 3 }, { type: 'landmark', id: 'b:shop', landmark: 'rocket' }, { type: 'style', id: 'b:shop', style: 'glass' }, { type: 'motif', id: room, motif: 'arcade' }]);
  const b = generate(next).buildings.find((x) => x.id === 'b:shop')!;
  assert.deepEqual([b.name, b.hue, b.landmark, b.style, b.rooms.find((r) => r.id === room)!.name, b.rooms.find((r) => r.id === room)!.motif], ['The Shop', 3, 'rocket', 'glass', 'Till', 'arcade']);
  assert.equal(allocate(next, crowd(6, 3)), next, 'it stays');
  assert.deepEqual(edit(next, [{ type: 'rename', id: 'b:shop', name: '' }, { type: 'rename', id: room, name: '' }]).buildings.find((x) => x.id === 'b:shop')!.label, undefined);
});
test('edits: a building moves to a free plot with everything in it, or changes places', () => {
  const c = place(invented(4, 20), 'move'), [free] = freePlots(c), id = `b:${nameOf(0)}`, next = edit(c, [{ type: 'move', id, plot: free!.plot }]), a = generate(c), b = generate(next);
  check(b, next);
  const inner = (w: World) => { const x = w.buildings.find((x) => x.id === id)!; return x.rooms.map((r) => r.desks.map((d) => [d.agent, d.at.x - x.plot.x, d.at.y - x.plot.y])); };
  assert.deepEqual(inner(b), inner(a));
  assert.deepEqual(edit(next, [{ type: 'move', id, plot: c.buildings.find((x) => x.id === id)!.plot }]), c, 'and back');
  const swapped = edit(c, [{ type: 'swap', id, with: `b:${nameOf(1)}` }]);
  assert.deepEqual(swapped.buildings.find((x) => x.id === id)!.plot, c.buildings.find((x) => x.id === `b:${nameOf(1)}`)!.plot);
  for (const plot of [{ col: 0, row: 0 }, { col: 900, row: 0 }, c.buildings.find((x) => x.id === `b:${nameOf(1)}`)!.plot]) assert.throws(() => edit(c, [{ type: 'move', id, plot }]), /not free/);
  assert.throws(() => edit(c, [{ type: 'move', id: headquarters, plot: free!.plot }]), /middle/);
});
test('edits: rooms change places or go to a free part, and everybody comes along', () => {
  const c = small(), room = roomId('shop', 'T0'), people = (x: CampusConfig, r: string) => x.desks.filter((d) => d.room === r).map((d) => d.agent);
  for (const next of [edit(c, [{ type: 'swap', id: room, with: roomId('shop', 'T1') }]), edit(c, [{ type: 'move_room', id: room, slot: freeSlots(c, room)[0]!.slot }])]) {
    check(generate(next), next);
    assert.deepEqual(people(next, room), people(c, room));
    assert.notDeepEqual(next.rooms.find((r) => r.id === room)!.parts, c.rooms.find((r) => r.id === room)!.parts);
    assert.equal(allocate(next, crowd(6, 3)), next);
  }
  assert.throws(() => edit(c, [{ type: 'swap', id: room, with: officeId('shop') }]), /office/);
  assert.throws(() => edit(c, [{ type: 'move_room', id: room, slot: 0 }]), /not free/);
});
test('edits: an agent takes another free desk in its room', () => {
  const c = small(), room = roomId('shop', 'T0'), free = generate(c).buildings.flatMap((b) => b.rooms).find((r) => r.id === room)!.desks.find((d) => !d.agent)!, next = edit(c, [{ type: 'seat', agent: 'a0', desk: free.id }]);
  assert.equal(generate(next).buildings.flatMap((b) => b.rooms).find((r) => r.id === room)!.desks.find((d) => d.id === free.id)!.agent, 'a0');
  assert.equal(next.desks.length, c.desks.length);
  const taken = c.desks.find((d) => d.agent === 'a3')!;
  assert.throws(() => edit(c, [{ type: 'seat', agent: 'a0', desk: deskId(taken.room, taken.part, taken.spot) }]), /Somebody else/);
  assert.throws(() => edit(c, [{ type: 'seat', agent: 'a0', desk: 'd:nowhere' }]), /not in the room/);
});
test('edits: only what is archived can be cleared, and then its place is free', () => {
  const all = crowd(6, 3), c = small();
  assert.throws(() => edit(c, [{ type: 'clear', id: 'b:shop' }]), /archived/);
  const gone = allocate(c, { ...all, tasks: all.tasks.slice(1), agents: all.agents.filter((a) => a.prefix !== 'T0') }), slot = gone.rooms.find((r) => r.prefix === 'T0')!.parts[0]!.slot;
  const next = edit(gone, [{ type: 'clear', id: roomId('shop', 'T0') }]);
  assert.ok(!next.rooms.some((r) => r.prefix === 'T0') && freeSlots(next, roomId('shop', 'T1')).some((s) => s.slot === slot));
  const none = edit(allocate(place(crowd(150)), { projects: [], tasks: [], agents: [] }), [{ type: 'clear', id: 'b:shop' }]);
  assert.deepEqual([none.buildings.map((b) => b.id), none.rooms.map((r) => r.building), none.desks], [[headquarters], [headquarters], []]);
});
test('edits: all or none', () => {
  const c = small(), text = JSON.stringify(c);
  assert.throws(() => edit(c, [{ type: 'recolour', id: 'b:shop', hue: 1 }, { type: 'recolour', id: 'b:nobody', hue: 1 }]), /not there/);
  for (const e of [{ type: 'recolour', id: 'b:shop', hue: 99 }, { type: 'landmark', id: 'b:shop', landmark: 'death-star' }, { type: 'rename', id: 'b:shop', name: 'x'.repeat(200) }, { type: 'explode' }]) assert.throws(() => edit(c, [e as never]), { code: 'not_possible' });
  assert.equal(JSON.stringify(c), text, 'the old one is as it was');
});
test('edits: another seed is another campus', () => {
  const c = small(), next = allocate(edit(c, [{ type: 'reseed', seed: 'fresh' }]), crowd(6, 3));
  assert.equal(next.seed, 'fresh');
  assert.notDeepEqual(next.buildings, c.buildings);
  assert.deepEqual(allocate(edit(c, [{ type: 'reseed' }]), crowd(6, 3)), allocate(edit(c, [{ type: 'reseed' }]), crowd(6, 3)));
});

test('edits: the desk of somebody who is away looks free, so it can be taken', () => {
  const all = crowd(3), c = place({ ...all, agents: all.agents.map((a) => (a.key === 'a1' ? { ...a, away: true } : a)) }, 'one', place(all)), of = (k: string, x: CampusConfig) => x.desks.find((d) => d.agent === k)!, to = of('a1', c);
  const next = edit(c, [{ type: 'seat', agent: 'a0', desk: deskId(to.room, to.part, to.spot) }]), spot = (d: typeof to) => [d.room, d.part, d.spot];
  assert.deepEqual([spot(of('a0', next)), spot(of('a1', next))], [spot(to), spot(of('a0', c))]);
  assert.deepEqual(wellFormed(next), []);
});

test('what this makes is well formed, and what is not is said', () => {
  for (const [p, a] of [[0, 0], [1, 1], [1, 130], [12, 90], [40, 300]] as const) assert.deepEqual(wellFormed(place(invented(p, a), `s${p}`)), []);
  const c = place(crowd(6, 2)), spoil = (f: (c: CampusConfig) => void) => { const x: CampusConfig = JSON.parse(JSON.stringify(c)); f(x); return wellFormed(x).join(' '); }, task = (x: CampusConfig) => x.rooms.filter((r) => r.kind === 'task');
  assert.match(spoil((x) => { task(x)[0]!.parts = []; }), /no place/);
  assert.match(spoil((x) => { task(x)[0]!.parts = [{ slot: 1, piece: 1 }]; }), /does not have/);
  assert.match(spoil((x) => { task(x)[0]!.parts = task(x)[1]!.parts; }), /same place/);
  assert.match(spoil((x) => { task(x)[0]!.building = 'b:gone'; }), /no building/);
  assert.match(spoil((x) => { x.desks[1] = { ...x.desks[0]!, agent: 'b' }; }), /same desk/);
  assert.match(spoil((x) => { x.desks[0]!.spot = 500; }), /not there/);
});

test('headquarters that somebody named and coloured stay as they are, also when the campus is still empty', () => {
  const none: Entities = { projects: [], tasks: [], agents: [] }, coming = edit(place(invented(3, 9), 'theirs'), [{ type: 'rename', id: headquarters, name: 'Their tower' }, { type: 'recolour', id: headquarters, hue: 3 }, { type: 'style', id: headquarters, style: 'adobe' }]);
  const fresh = allocate(emptyConfig('mine'), none), office = officeId(null), main = (c: CampusConfig) => c.buildings.find((b) => b.id === headquarters)!, room = (c: CampusConfig) => c.rooms.find((r) => r.id === office)!;
  assert.deepEqual(settle(fresh, coming), coming, 'one that nobody touched gives way');
  const hue = (main(fresh).hue + 1) % 8, mine = edit(fresh, [{ type: 'rename', id: headquarters, name: 'My tower' }, { type: 'recolour', id: headquarters, hue }, { type: 'rename', id: office, name: 'My desk' }]), next = settle(mine, coming);
  assert.deepEqual([main(next).label, main(next).hue, main(next).style, room(next).label], ['My tower', hue, 'adobe', 'My desk'], 'what was chosen stays, and the rest comes');
  assert.deepEqual([next.buildings.length, next.desks, wellFormed(next)], [coming.buildings.length, coming.desks, []]);
});

test('a campus that comes from elsewhere settles as one district, and nobody here moves', () => {
  const as = (e: Entities, more: string): Entities => ({ projects: e.projects.map((p) => ({ ...p, name: p.name + more })), tasks: e.tasks.map((t) => ({ ...t, project: t.project + more })), agents: e.agents.filter((a) => a.project).map((a) => ({ ...a, key: a.key + more, project: a.project + more })) });
  const coming = place(as(invented(9, 60), ' x'), 'other');
  assert.deepEqual(settle(emptyConfig('mine'), coming), coming, 'into an empty one it comes as it was');
  let here = place(invented(12, 80));
  for (let i = 0; i < 6; i++) {
    const more = place(as(invented(9, 60), ` ${i}`), 'other'), next = settle(here, more), plot = (id: string) => next.buildings.find((b) => b.id === id)!.plot, mine = more.buildings.filter((b) => b.id !== headquarters);
    assert.deepEqual([next.buildings.filter((b) => here.buildings.some((o) => o.id === b.id)), next.seed], [here.buildings, here.seed]);
    assert.deepEqual(wellFormed(next), []);
    for (const a of mine) for (const b of mine) assert.equal(apart(plot(a.id), plot(b.id)), apart(a.plot, b.plot), 'as far from each other as before');
    assert.equal(new Set(next.buildings.map((b) => `${b.plot.col},${b.plot.row}`)).size, next.buildings.length);
    here = next;
  }
  check(generate(here), here);
  // Two at the ends of the world cannot stay as far apart if one side is taken, so they come close.
  const wide: CampusConfig = { ...coming, buildings: coming.buildings.filter((b) => b.id !== headquarters).slice(0, 2).map((b, i) => ({ ...b, plot: { col: i ? 20 : -20, row: 0 } })), rooms: [], desks: [] };
  const taken = settle(settle(here, wide), { ...wide, buildings: wide.buildings.map((b) => ({ ...b, id: `${b.id} again` })) });
  assert.ok(taken.buildings.every((b) => plotDistance(b.plot) <= farthest));
  // The most that a file can hold.
  const many: CampusConfig = { ...wide, buildings: Array.from({ length: 400 }, (_, i) => ({ ...wide.buildings[0]!, id: `b:${i}`, plot: { col: (i % 40) - 20, row: Math.floor(i / 40) } })) }, before = performance.now(), full = settle(here, many);
  assert.ok(performance.now() - before < 1000 && full.buildings.every((b) => plotDistance(b.plot) <= farthest) && new Set(full.buildings.map((b) => `${b.plot.col},${b.plot.row}`)).size === full.buildings.length);
  assert.throws(() => { let c = here; for (let i = 0; i < 5; i++) c = settle(c, { ...many, buildings: many.buildings.map((b) => ({ ...b, id: `${b.id} ${i}` })) }); }, /no land left/);
});

test('60 projects with 600 agents are made in under 100 ms', () => {
  const c = place(invented(60, 600)), times = Array.from({ length: 7 }, () => { const t = performance.now(); make(c); return performance.now() - t; }).sort((a, b) => a - b);
  assert.ok(times[3]! < 100, `took ${times[3]!.toFixed(0)} ms`);
});
