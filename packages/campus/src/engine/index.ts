// The engine: draws a world and a scene, and moves a character through them. It knows nothing about
// sessions, the daemon or React.
//
// When it draws: only when something changed. While the character or the view moves it draws every frame. While
// something is celebrated and nothing else moves, twelve times a second. While agents work, three times, which is
// enough for typing hands. Signs move half as often. Otherwise not at all.
import type { PlaceView, Scene } from '../scene/types.ts';
import { theMap, type Point, type Rect, type Building } from '../world/types.ts';
import { drawAll } from './art/index.ts';
import { dice } from './art/pixels.ts';
import type { View } from './art/people.ts';
import { Sheet } from './atlas.ts';
import { Camera, levelOf, zooms } from './camera.ts';
import { beaconWide, board, invitation, needsHelp, plate, sheet, tag } from './cards.ts';
import { Crowd, type Seat } from './crowd.ts';
import { Batch, clear, Painter, plain, shines, tint } from './gl.ts';
import { listen } from './input.ts';
import { lay, place, Texts, type Card, type Placed, type Spot, type Taken } from './labels.ts';
import { buildMap, edge, T, type House } from './map.ts';
import { ahead, anchorOf, beside, contains, distance, fromTile, moved, type Anchor } from './reach.ts';
import type { CreateEngine, Engine, Level, Over, Signal, Target, Viewpoint, Where } from './types.ts';
import { Land } from './walk.ts';

export type * from './types.ts';
export { levelOf, zooms } from './camera.ts';

/** Tiles in a second. */
const pace = 5.6, running = 10;
/** Pictures in a second while only agents move. Even an empty picture costs Chrome 0.4 % of a core each second. */
const beats = 3;
/** And while only confetti, letters or somebody on the way to a desk move. Five refreshes of a usual screen each. */
const festive = 12;
/** From this zoom on one is in a building: with its floor to walk on, its free desks and the names of who sits there. Below, one means the building as a whole. */
const indoors = 1.15;
/** Below this zoom nobody can be made out, and each agent is a sign on the floor. */
const legible = 0.5;
const centre = (p: Point) => ({ x: p.x + 0.5, y: p.y + 0.5 });
const nobody: ReadonlySet<string> = new Set();
type Facing = 'down' | 'up' | 'left' | 'right';

export const createEngine: CreateEngine = async (o) => {
  const { host, on } = o, canvas = document.createElement('canvas');
  Object.assign(canvas.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', touchAction: 'none', outline: 'none' });
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'low-power' });
  if (!gl) { const why = 'This browser cannot draw the campus, because WebGL 2 is switched off or missing.'; on.onFailed?.(why); throw new Error(why); }
  const drawings = new Sheet();
  drawAll(drawings);
  const atlas = drawings.pack(), painter = new Painter(gl, atlas, { w: 2048, h: 1536 }), texts = new Texts(painter), batch = new Batch(8192), get = (n: string) => atlas.get(n);
  host.append(canvas);

  let { world, scene, dark, still } = o, map = buildMap(world, atlas), land = new Land(world), ground = painter.keep(map.ground);
  const camera = new Camera(), crowd = new Crowd(atlas);
  crowd.setMap(map, scene);

  // ---------------------------------------------------------------- state
  // A view without anything that stands near is older than towns where places can move. It says nothing about this one.
  const saved = o.view?.place === world.place && o.view.by ? o.view : undefined;
  const then = (p: Point, by: Anchor | null | undefined): Point => { const d = moved(world, by); return { x: p.x + d.x, y: p.y + d.y }; };
  let waiting: string | null = null, nearby: Target | null = null, deskHover: string | null = null, siteHover = false;
  let me: Point = saved ? then(saved.at, saved.by?.at) : centre(world.spawn), facing: Facing = 'down', gone = 0;
  let keys = { dx: 0, dy: 0, run: false }, listening = true, way: Point[] = [], speed = pace, /** What one walks to, and where that is. */ aim: { target: Target; to: Place } | null = null;
  /** The view is about the middle of the picture, because the user moved it there. Otherwise it is about the character, even if that is not in the picture. */
  let aside = !!saved?.camera, /** The camera goes along on this walk. */ along = false, /** The page has seen a picture. */ shown = false;
  let selected: string | null = null, near: string | null = null, hover: string | null = null, /** The building under the pointer, and the one that one stands at. */ over: string | null = null, by: string | null = null, /** What the card of the page is about. */ held: string | null = null, /** Where the pointer rests on the canvas. */ pointer: Point | null = null, /** What the page heard about it last, and for which view that was worked out. */ hovered = 'null', seenFrom = '', where = '', night = dark ? 1 : 0, veil = 1, leap: (() => void) | null = null;
  let cards: Card[] = [], large: Card[] = [], placed: Placed[] = [], written = '', placedAt = 0, stale = true, /** Where the character was when cards last made room for it. */ tried = '';
  let raf = 0, timer: ReturnType<typeof setTimeout> | undefined, settle: ReturnType<typeof setTimeout> | undefined, last = 0, dead = false, lost: ReturnType<typeof setTimeout> | undefined, inView = true, dirty = true, unsettled = false;
  const took: number[] = [], gaps: number[] = [];
  let drawn = 0;
  interface Place { at: Point; zoom: number; look?: Facing; enter?: string }
  interface Flight { from: Point; to: Point; began: number; long: number }
  interface Bit { x: number; y: number; vx: number; vy: number; began: number; long: number; name: string }
  interface Walker { seat: Seat; way: Point[]; began: number; long: number }
  let flights: Flight[] = [], bits: Bit[] = [], walkers: Walker[] = [];
  const away = new Set<string>();
  const nothing: Omit<PlaceView, 'id' | 'name'> = { objective: '', active: [], counts: {}, progress: null, issues: [], standing: 0 };

  const feet = (): Point => ({ x: me.x * T, y: me.y * T - 10 });
  const tileAt = (p: Point) => { const { bounds: b } = world, x = Math.floor(p.x) - b.x, y = Math.floor(p.y) - b.y; return x < 0 || y < 0 || x >= b.w || y >= b.h ? -1 : y * b.w + x; };
  const houseAt = (p: Point): House | null => map.houses[(map.houseAt[tileAt(p)] ?? 0) - 1] ?? null;
  const levelAt = (z: number): Level => levelOf(z, world.place === theMap);
  const overview = () => world.place === theMap ? zooms.map : zooms.town;
  const portal = (p: Point) => world.exits.some(r => contains(r, p)) ? theMap : world.towns.find(t => contains(t.gate, p))?.id;
  const view = (): Viewpoint => {
    const mid = camera.free && { x: camera.x / T, y: camera.y / T };
    return { place: world.place, at: { ...me }, zoom: camera.goal, camera: mid, by: { at: anchorOf(world, me), camera: mid && anchorOf(world, mid) } };
  };

  // ---------------------------------------------------------------- when to draw
  const awake = () => !dead && !lost && inView && document.visibilityState === 'visible' && camera.w > 1 && camera.h > 1;
  function wake() {
    dirty = true;
    if (raf || !awake()) return;
    clearTimeout(timer);
    timer = undefined;
    raf = requestAnimationFrame(frame);
  }
  function rest() {
    cancelAnimationFrame(raf);
    clearTimeout(timer);
    raf = last = 0;
    timer = undefined;
  }
  function frame(now: number) {
    raf = 0;
    if (!awake()) { last = 0; return; }
    shown = true;
    const began = performance.now(), gap = last ? now - last : 16;
    if (last) { gaps.push(gap); if (gaps.length > 60) gaps.shift(); }
    dirty = false;
    const moving = move(Math.min(0.05, gap / 1000), now), more = draw(now);
    point();
    took.push(performance.now() - began);
    if (took.length > 60) took.shift();
    if (moving || more || dirty) {
      last = now;
      // A synchronous event handler can already have called setWorld and requested the next frame.
      if (!raf) raf = requestAnimationFrame(frame);
      if (moving) { unsettled = true; clearTimeout(settle); settle = undefined; }
      return;
    }
    last = 0;
    if (unsettled && !settle) settle = setTimeout(() => { settle = undefined; unsettled = false; if (!dead) on.onSettled?.(view()); }, 250);
    const every = still ? 0 : walkers.length || flights.length || bits.length ? 1000 / festive : lively();
    // The next frame carries the time of the last refresh of the screen, up to 17 ms ago. Without the margin it
    // would still belong to the picture before, and each would be drawn twice.
    if (every) timer = setTimeout(() => { timer = undefined; wake(); }, now - (now % every) + every + 20 - performance.now());
  }
  /** After how many ms something in view looks different by itself. 0: nothing does. */
  function lively(): number {
    const v = box(0), quick = 1000 / beats, z = camera.zoom;
    for (const t of world.towns) if (scene.places.get(t.id)?.counts.need && (t.rect.x + t.rect.w) * T > v.x0 && t.rect.x * T < v.x1 && (t.rect.y + t.rect.h) * T > v.y0 && t.rect.y * T < v.y1) return 2 * quick;
    let every = 0;
    for (const h of map.houses) {
      if (h.box.x > v.x1 || h.box.x + h.box.w < v.x0 || h.box.y > v.y1 || h.box.y + h.box.h < v.y0) continue;
      for (const s of crowd.byHouse[h.index]!) if ((z >= legible || s.view?.mood === 'work' || s.view?.needs) && Crowd.moves(s) && s.head.x > v.x0 && s.head.x < v.x1 && s.head.y > v.y0 && s.head.y < v.y1 + 30) { if (s.view!.mood !== 'need') return quick; every = 2 * quick; }
    }
    return every;
  }

  // ---------------------------------------------------------------- moving
  const stop = () => { way = []; aim = null; };
  function travel(place: string) {
    if (waiting || !on.onTravel) return;
    waiting = place;
    stop();
    let_go();
    leap = null;
    on.onTravel(place);
  }
  function move(dt: number, now: number): boolean {
    let busy = false;
    if (leap) {
      // Dark for a moment, and then somewhere else.
      veil = Math.max(0, veil - dt * 9);
      if (!veil || still) { const jump = leap; leap = null; jump(); }
      busy = true;
    } else if (veil < 1) { veil = still ? 1 : Math.min(1, veil + dt * 6); busy = true; }
    const { dx, dy } = keys;
    if (!waiting && (dx || dy)) {
      stop();
      const v = ((keys.run ? running : pace) * dt) / Math.hypot(dx, dy), to = land.step(me, dx * v, dy * v);
      walked(to, dx, dy, dx * v || dy * v);
      if (camera.free) { aside = false; camera.follow(); }
      const into = portal(me);
      if (into) travel(into);
      busy = true;
    } else if (way.length) {
      let left = speed * dt;
      while (left > 0 && way.length) {
        const p = way[0]!, far = Math.hypot(p.x - me.x, p.y - me.y), k = far <= left ? 1 : left / far;
        walked({ x: me.x + (p.x - me.x) * k, y: me.y + (p.y - me.y) * k }, p.x - me.x, p.y - me.y, 1);
        if (aim?.target.kind === 'point') {
          const into = portal(me);
          if (into && on.onTravel) { travel(into); break; }
        }
        left -= far;
        if (k === 1) way.shift();
      }
      if (along && camera.free) {
        // The camera waits for the character to come into view, and then goes along.
        const at = feet(), v = box(0), mx = (v.x1 - v.x0) * 0.25, my = (v.y1 - v.y0) * 0.25;
        if (!way.length || (at.x > v.x0 + mx && at.x < v.x1 - mx && at.y > v.y0 + my && at.y < v.y1 - my)) camera.follow();
      }
      if (!way.length) { const to = aim?.to; aim = null; if (to) { turn(to); if (to.enter) travel(to.enter); } }
      busy = true;
    }
    if (camera.step(dt, feet(), still)) busy = true;
    // Who starts comes alive where it sat already.
    if (crowd.woken.length) { if (!still) for (const s of crowd.woken) { burst(headOf(s), now, 'spark', 12); s.since = now; } crowd.woken = []; busy = true; }
    const goal = dark ? 1 : 0;
    if (night !== goal) { night = still ? goal : goal ? Math.min(1, night + dt * 2.2) : Math.max(0, night - dt * 2.2); busy = true; }
    for (const w of walkers) if (now - w.began > w.long) { away.delete(w.seat.key ?? ''); crowdArrived(w.seat, now); }
    walkers = walkers.filter((w) => now - w.began <= w.long);
    for (const f of flights) if (now - f.began > f.long) burst(f.to, now, 'spark', 7);
    flights = flights.filter((f) => now - f.began <= f.long);
    bits = bits.filter((b) => now - b.began <= b.long);
    if (busy) tell();
    return busy;
  }
  const crowdArrived = (s: Seat, now: number) => { s.since = now; };
  function walked(to: Point, dx: number, dy: number, went: number) {
    gone += Math.hypot(to.x - me.x, to.y - me.y) || Math.abs(went) * 0.4;
    // On a diagonal it keeps looking where it looked, as long as that is one of the two directions.
    const across = dx < 0 ? 'left' : 'right', along = dy < 0 ? 'up' : 'down';
    if (Math.abs(dx) > Math.abs(dy) * 1.05) facing = across;
    else if (Math.abs(dy) > Math.abs(dx) * 1.05) facing = along;
    else if (facing !== across && facing !== along) facing = along;
    me = to;
  }
  /** Tells the page what is new about where we are. */
  function tell() {
    const at = camera.free && aside ? { x: camera.x / T, y: camera.y / T } : me;
    const now: Where = { place: world.place, building: houseAt(at)?.place.id ?? null, level: levelAt(camera.goal) };
    const text = JSON.stringify(now);
    if (text !== where) { where = text; on.onWhere?.(now); }
    let closest: string | null = null, gap = 5;
    for (const p of [...world.towns, ...world.buildings]) {
      const d = distance(p.rect, me);
      if (d < gap) { gap = d; closest = p.id; }
    }
    if (closest !== by) { by = closest; if (camera.goal < indoors) stale = true; }
    let best: Target | null = null, least = beside;
    const home = houseAt(me);
    if (home) for (const s of crowd.byHouse[home.index]!) {
      const d = fromTile(s.desk.stand, me);
      if (d < least || (d === least && best?.kind === 'desk' && s.view)) {
        if (s.key && !s.view) continue;
        least = d;
        best = s.key ? { kind: 'agent', key: s.key } : { kind: 'desk', id: s.desk.id };
      }
    }
    const site = world.vacant?.stand;
    if (site && fromTile(site, me) < least) best = { kind: 'vacant' };
    if (JSON.stringify(best) !== JSON.stringify(nearby)) {
      nearby = best;
      near = best?.kind === 'agent' ? best.key : null;
      stale = true;
      on.onNear?.(best);
    }
  }

  /** A building or a town of this world, in pixels of the art. */
  function placeOn(id: string | null): Rect | undefined {
    const r = world.towns.find((t) => t.id === id)?.rect;
    return r ? { x: r.x * T, y: r.y * T, w: r.w * T, h: r.h * T } : map.houses.find((h) => h.place.id === id)?.box;
  }
  /** Where a thing with its card is on the screen, as far as it is in view. */
  function boxOn(t: Over['target']): Rect | null {
    const c = camera.origin(), z = camera.zoom, id = t.kind === 'agent' ? `a:${t.key}` : t.id, all: Rect[] = [];
    const add = (x0: number, y0: number, x1: number, y1: number) => void all.push({ x: x0 * z, y: y0 * z, w: (x1 - x0) * z, h: (y1 - y0) * z });
    if (t.kind === 'agent') {
      const s = crowd.byKey.get(t.key);
      if (!s?.view) return null;
      const r = reachOf(s);
      add(r.x, r.y, r.x + r.w, r.y + r.h);
    } else if (z < indoors) { const r = placeOn(t.id); if (!r) return null; add(r.x, r.y, r.x + r.w, r.y + r.h); }
    for (const p of placed) if (p.card.id === id) all.push({ x: p.x, y: p.y, w: p.card.w, h: p.card.h });
    if (!all.length) return null;
    const x = Math.max(0, Math.floor(Math.min(...all.map((r) => r.x)) + c.x)), y = Math.max(0, Math.floor(Math.min(...all.map((r) => r.y)) + c.y));
    const w = Math.min(camera.w, Math.ceil(Math.max(...all.map((r) => r.x + r.w)) + c.x)) - x, h = Math.min(camera.h, Math.ceil(Math.max(...all.map((r) => r.y + r.h)) + c.y)) - y;
    return w > 0 && h > 0 ? { x, y, w, h } : null;
  }
  /** Tells the page what is under the pointer. */
  function point() {
    const from = `${camera.x}|${camera.y}|${camera.zoom}`;
    if (pointer && (hover || over) && from !== seenFrom) {
      const t = find(pointer.x, pointer.y);
      // The picture moved, and this is not under the pointer any more.
      if ((t.kind === 'agent' ? t.key : 'id' in t ? t.id : null) !== (hover ?? over)) { hover = over = null; stale = true; wake(); }
    }
    seenFrom = from;
    if (!on.onHover) return;
    const target: Over['target'] | null = hover ? { kind: 'agent', key: hover } : over ? { kind: world.towns.some((t) => t.id === over) ? 'town' : 'building', id: over } : null, box = target && boxOn(target), now = target && box ? { target, box } : null, text = JSON.stringify(now);
    if (text !== hovered) { hovered = text; on.onHover(now); }
  }

  // ---------------------------------------------------------------- drawing
  /** What is in view, in pixels of the art. */
  const box = (more: number) => { const c = camera.origin(), z = camera.zoom; return { x0: -c.x / z - more, y0: -c.y / z - more, x1: (camera.w - c.x) / z + more, y1: (camera.h - c.y) / z + more }; };
  function viewOf(id: string, name: string): PlaceView {
    return scene.places.get(id) ?? { ...nothing, id, name };
  }
  /** Beyond the last tile: the mean of the wood there, so that no edge shows. */
  const back = ((): [number, number, number] => {
    const p = get('wood15'), sum = [0, 0, 0];
    for (let y = 0; y < p.h; y++) for (let x = 0; x < p.w; x++) for (const c of [0, 1, 2]) sum[c]! += atlas.data[((p.v + y) * atlas.size + p.u + x) * 4 + c]!;
    return sum.map((v) => v / (255 * p.w * p.h)) as [number, number, number];
  })();

  function draw(now: number): boolean {
    const dpr = Math.min(3, devicePixelRatio || 1), w = Math.round(camera.w * dpr), h = Math.round(camera.h * dpr), z = camera.zoom, beat = still ? 0 : Math.floor((now * beats) / 1000);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    const c = camera.origin(), scale = z * dpr, ox = Math.round(c.x * dpr), oy = Math.round(c.y * dpr), v = box(0);
    painter.frame({ w, h, scale, x: ox, y: oy, night: night * 0.9, beat: beat >> 1, veil, back, forest: map.forest, light: map.light });
    // The ground: neighbours in the list are drawn with one order.
    const pieces: [number, number][] = [];
    for (const p of map.pieces) {
      if (p.box.x > v.x1 || p.box.x + p.box.w < v.x0 || p.box.y > v.y1 || p.box.y + p.box.h < v.y0) continue;
      const l = pieces.at(-1);
      if (l && l[1] === p.from) l[1] = p.to; else pieces.push([p.from, p.to]);
    }
    drawn = painter.drawKept(ground, pieces);

    batch.n = 0;
    const seen = map.houses.filter((h) => h.box.x < v.x1 && h.box.x + h.box.w > v.x0 && h.box.y < v.y1 && h.box.y + h.box.h > v.y0);
    if (way.length) { const g = way.at(-1)!, pulse = 1 + Math.sin(now / 140) * 0.08; mark('goal', g.x * T, g.y * T, 0xffffff, 0.9, pulse); }
    for (const [key, colour] of [[selected, 0x7db0ff], [near, 0xffffff], [hover, 0xffffff], [held, 0xffffff]] as const) { const s = key ? crowd.byKey.get(key) : undefined; if (s) mark('ring', s.desk.seat.x * T + 8, s.desk.seat.y * T + 13, colour, 1, 1); }
    const first = Math.floor(v.y0 / T) - 1, lastRow = Math.ceil(v.y1 / T) + map.tall, mine = Math.floor(me.y), alone = z < 0.32;
    for (let y = first; y <= lastRow; y++) {
      map.outside.copy(batch, y, v.x0, v.x1, true);
      for (const h of seen) if (y >= h.rows[0] && y <= h.rows[1]) {
        h.inside.copy(batch, y, v.x0, v.x1, false);
        crowd.drawRow(batch, h, y, { x0: v.x0, x1: v.x1, beat, now, still, near, away: away.size ? away : nobody, far: z < legible });
      }
      for (const k of walkers) stroll(k, now, y);
      if (y === mine) hero();
    }
    if (night > 0) for (const l of map.lamps) if (l.x + l.r > v.x0 && l.x - l.r < v.x1 && l.y + l.r > v.y0 && l.y - l.r < v.y1) batch.rect(get('glow'), l.x - l.r, l.y - l.r, 2 * l.r, 2 * l.r, tint(l.colour, 0.75), 1, shines);
    if (z < indoors) for (const id of new Set([over, held])) { const r = placeOn(id); if (r) outline(r, z); }
    // Above everything: who needs something, what flies, and where the character is.
    for (const h of seen) for (const s of crowd.byHouse[h.index]!) {
      if (!s.view || s.head.x < v.x0 - 20 || s.head.x > v.x1 + 20 || s.head.y < v.y0 - 20 || s.head.y > v.y1 + 60) continue;
      if (z < legible) { crowd.drawState(batch, s, z, beat, still); continue; }
      if ((near === s.key && z >= 1.5) || away.has(s.key ?? '')) continue;
      crowd.drawSign(batch, s, z, beat, now, still, z < indoors, Math.abs(s.head.x - me.x * T) < 18 && s.head.y > me.y * T - 24 && s.head.y < me.y * T + 34);
    }
    for (const f of flights) { const t = progress(now, f), e = t * t * (3 - 2 * t), far = Math.hypot(f.to.x - f.from.x, f.to.y - f.from.y), size = Math.max(1, 1.3 / z); const p = get('letter'); batch.rect(p, f.from.x + (f.to.x - f.from.x) * e - (p.w / 2) * size, f.from.y + (f.to.y - f.from.y) * e - Math.sin(t * Math.PI) * Math.min(60, 16 + far * 0.2) - (p.h / 2) * size, p.w * size, p.h * size, clear, 1); }
    for (const b of bits) { const t = (now - b.began) / 1000, p = get(b.name), k = Math.max(1, 1 / z); batch.rect(p, b.x + b.vx * t * k - p.ax, b.y + (b.vy * t + 70 * t * t) * k - p.ay, p.w * k, p.h * k, tint(0xffffff, Math.min(1, (1 - (now - b.began) / b.long) * 2)), 1); }
    write();
    const split = batch.n;
    texts.begin();
    // Cards that are in the way of the character pale. A large one looks for another place.
    const body = hero_(z), hides = (p: Placed) => p.x < body.x + body.w && p.x + p.card.w > body.x && p.y < body.y + body.h && p.y + p.card.h > body.y;
    if (tried !== `${me.x}|${me.y}` && placed.some((p) => (p.was || z < 0.7) && hides(p))) { placedAt = 0; write(); tried = `${me.x}|${me.y}`; }
    const more = texts.draw(batch, placed, { x: c.x, y: c.y, w: camera.w, h: camera.h, dpr, still, veil, pale: (p) => z >= 0.7 && hides(p) });
    const top = batch.n;
    for (const p of placed) if (p.card.beacon && p.x + c.x < camera.w && p.y + c.y < camera.h && p.x + p.card.w + c.x > 0 && p.y + p.card.h + c.y > 0) {
      const place = viewOf(p.card.id, ''), need = needsHelp(place);
      if (!(need || place.counts.fail)) continue;
      const s = get(need ? 'sign-permission' : 'sign-error'), left = p.card.beacon === 'left', k = (left ? 24 : 26) / (20 * z), up = still || !need || beat & 2 ? 0 : 2 / z;
      if (left) batch.rect(s, (p.x + beaconWide / 2) / z - s.ax * k, (p.y + p.card.h / 2) / z - (s.h / 2) * k - up, s.w * k, s.h * k, clear, 1);
      else batch.rect(s, (p.x + p.card.w / 2) / z - s.ax * k, p.y / z - up - (s.ay - 2) * k, s.w * k, s.h * k, clear, 1);
    }
    const site = world.vacant?.sign;
    if (site) mark('add', site.x * T + 8, site.y * T - 6, 0xffffff, 1, Math.max(siteHover || nearby?.kind === 'vacant' ? 1.2 : 1, 1 / z));
    if (z >= indoors) for (const h of seen) for (const { desk } of crowd.byHouse[h.index]!) {
      if (desk.agent) continue;
      const active = deskHover === desk.id || nearby?.kind === 'desk' && nearby.id === desk.id;
      // Rest on the unoccupied half of the tabletop, away from the monitor.
      const x = desk.at.x * T + (desk.at.x === desk.seat.x ? 24 : 8);
      mark('add', x, desk.at.y * T - 3, 0xffffff, 1, Math.max(active ? 0.85 : 0.55, (active ? 1 : 0.6) / z));
    }
    if (z < 0.75) { const p = get('here'), k = 0.95 / z; batch.rect(p, me.x * T - p.ax * k, me.y * T - (alone ? 0 : 8) - (p.h - 1) * k, p.w * k, p.h * k, clear, 1); }
    painter.draw(batch, split, top, w, h);
    drawn += batch.n;
    return more;
  }
  /** Around the building or town that the pointer is on. */
  function outline(r: Rect, z: number) {
    const p = get('white'), n = 2 / z, colour = tint(0xffffff, 0.95), x = r.x - 2 * n, y = r.y - 2 * n, w = r.w + 4 * n, h = r.h + 4 * n;
    for (const [i, j, a, b] of [[x + n, y, w - 2 * n, n], [x + n, y + h - n, w - 2 * n, n], [x, y + n, n, h - 2 * n], [x + w - n, y + n, n, h - 2 * n]] as const) batch.rect(p, i, j, a, b, colour, 1);
  }
  function mark(name: string, x: number, y: number, colour: number, alpha: number, size: number) { const p = get(name); batch.rect(p, x - p.ax * size, y - p.ay * size, p.w * size, p.h * size, tint(colour, alpha), 1); }
  /** A frame can carry a time a little before the moment in which something began. */
  const progress = (now: number, x: { began: number; long: number }) => Math.max(0, Math.min(1, (now - x.began) / x.long));
  const strides = ['step1', 'stand', 'step2', 'stand'] as const;
  function hero() {
    const walking = !!(keys.dx || keys.dy || way.length), side = facing === 'left' || facing === 'right', p: View = side ? 'side' : facing as View;
    batch.stand(get('shadow'), me.x * T, me.y * T + 2);
    batch.stand(get(`hero-worker0-${p}-${walking ? strides[Math.floor(gone * 1.9) % 4]! : 'stand'}`), me.x * T, me.y * T + 3, clear, 0.55, plain, facing === 'left');
  }
  function stroll(k: Walker, now: number, row: number) {
    const all = lengths(k.way), t = progress(now, k) * all.at(-1)!;
    let i = 1;
    while (i < all.length - 1 && all[i]! < t) i++;
    const a = k.way[i - 1]!, b = k.way[i]!, f = (t - all[i - 1]!) / Math.max(0.01, all[i]! - all[i - 1]!), x = a.x + (b.x - a.x) * f, y = a.y + (b.y - a.y) * f;
    if (Math.floor(y) !== row) return;
    const across = Math.abs(b.x - a.x) > Math.abs(b.y - a.y);
    crowd.walker(batch, k.seat, across ? 'side' : b.y < a.y ? 'up' : 'down', strides[Math.floor(t * 1.9) % 4]!, x * T, y * T + 3, across && b.x < a.x);
  }
  function lengths(path: Point[]) {
    const from = [0];
    for (let i = 1; i < path.length; i++) {
      const a = path[i-1]!, b = path[i]!;
      from.push(from[i-1]! + Math.hypot(b.x - a.x, b.y - a.y));
    }
    return from;
  }

  // ---------------------------------------------------------------- words
  /** Where the character is on the screen, in the units of the cards. From afar it is a pin. */
  const hero_ = (z: number): Rect => (z < 0.7 ? { x: me.x * T * z - 13, y: me.y * T * z - 42, w: 26, h: 42 } : { x: (me.x * T - 9) * z, y: (me.y * T - 26) * z, w: 18 * z, h: 28 * z });
  /** The zoom that we are on the way to, in steps, so that the cards do not change twice on the way. */
  const goal_ = () => 2 ** (Math.floor(Math.log2(camera.goal) * 5 + 1e-6) / 5);
  /** What has a card of the page. */
  const carded = (t: Target): t is Over['target'] => t.kind === 'agent' || t.kind === 'building' || t.kind === 'town';
  /** The buildings whose cards are laid out: all from afar, and close up, where each agent has its own, those in view and well around it. */
  function around_(z: number): House[] {
    if (z < 0.93) return map.houses;
    const v = box(480 / z);
    return map.houses.filter(({ box: b }) => b.x < v.x1 && b.x + b.w > v.x0 && b.y < v.y1 && b.y + b.h > v.y0);
  }
  /** Writes the cards for this level. Only when something about them changed. */
  function write() {
    const z = camera.zoom, houses = around_(z), level = levelAt(z), step = Math.round(Math.log2(z) * (z < indoors ? 5 : 3)), key = [level, step, z >= 0.31, z >= 0.48, z >= 1.5, dark, near, selected, hover, on.onHover && held, z < indoors && [over, by, goal_()], z >= 0.93 && houses.map((h) => h.index)].join('|');
    if (stale || key !== written) { cards = compose(level, z, houses); written = key; stale = false; placedAt = 0; }
    if (placedAt === z) return;
    // From afar everything makes room for the pin. Close up only what is large does: the rest pales, or it would jump while one walks.
    const what = taken(z, houses), hero: Taken = { ...hero_(z), weight: 12 };
    placed = place(cards, z, 3, z < indoors ? [...what, hero] : what);
    what.push(hero);
    for (const c of large) placed = lay(placed, c, z, what);
    placedAt = z;
  }
  /** What no card should cover: whoever needs the user above all, then the others, and from afar rooms and landmarks. */
  function taken(z: number, houses: readonly House[]): Taken[] {
    const out: Taken[] = [], add = (x: number, y: number, w: number, h: number, weight: number, more: Partial<Taken> = {}) => void out.push({ x: x * z, y: y * z, w: w * z, h: h * z, weight, ...more });
    for (const t of world.towns) add(t.rect.x*T, t.rect.y*T, t.rect.w*T, t.rect.h*T, 12, { part: true });
    for (const r of [...world.towns.map(t => t.landmarkAt), ...(world.landmark ? [world.landmark.at] : [])]) add(r.x*T, (r.y+r.h)*T-88, r.w*T, 88, 6);
    if (world.vacant) add(world.vacant.sign.x*T-12,world.vacant.sign.y*T-20,40,30,10);
    if (z < indoors) {
      for (const { place: p, box: b } of houses) {
        // Without its front wall: there may be the sign of the next one in the street.
        add(b.x, b.y, b.w, b.h - 20, 14, { part: true });
        // Right above a building, a card would be taken for the one of that. The street below it belongs to the next.
        if (z >= 0.31) out.push({ x: b.x * z + 4, y: b.y * z - 20, w: b.w * z - 8, h: 20, weight: 5, of: p.id });
      }
      return out;
    }
    const size = Math.max(20 * z, 26);
    for (const h of houses) for (const s of crowd.byHouse[h.index]!) {
      if (!s.key) {
        add(s.desk.at.x*T, s.desk.at.y*T-12, 2*T, 22, 8);
        continue;
      }
      if (!s.view) continue;
      const of = `a:${s.key}`, waits = !!s.view.needs || s.view.mood === 'fail' || s.view.mood === 'need', { x, y } = s.head;
      if (waits && s.key !== near) out.push({ x: x * z - size / 2, y: (y - 13) * z - size, w: size, h: size, weight: 8, of });
      if (s.view.mood !== 'planned') add(x - 10, y - 12, 20, 34, waits ? 6 : 1.5, { of });
      add(s.desk.at.x * T, s.desk.at.y * T - 12, 2 * T, T + 12, waits ? 2 : 0.6, { of });
    }
    return out;
  }
  /** Around a building: above it, in its corners and beside it. Before it only at the very end, because there it could be the sign of the next. */
  function around(b: Rect, w: number, high: number): Spot[] {
    return [
      ...[0.5, 0, 1, 0.25, 0.75].map((k): Spot => [-w * k, -high - 2, b.w * k, 0]), [2, 2, 0, 0], [-w - 2, 2, b.w, 0], [2, -high - 2, 0, b.h], [-w - 2, -high - 2, b.w, b.h],
      [-w / 2, 3, b.w / 2, 0], [-w / 2, -high / 2, b.w / 2, b.h / 2],
      ...[0.5, 0.2, 0.8].flatMap((k): Spot[] => [[-w - 3, -high / 2, 0, b.h * k], [3, -high / 2, b.w, b.h * k]]), ...[0.5, 0, 1].map((k): Spot => [-w * k, 3, b.w * k, b.h]),
    ];
  }
  function compose(level: Level, z: number, houses: readonly House[]): Card[] {
    large = [];
    const out: Card[] = [], px = T * z;
    const outside = (p: Building | typeof world.towns[number], b: Rect) => {
      const v = viewOf(p.id, p.name), urgent = needsHelp(v) * 3 + (v.counts.fail ?? 0) * 2;
      const all = board(v, { most: Math.max(120, Math.min(230, px * 19)), size: z < 0.55 ? 11.5 : 13, dark, objective: z >= indoors ? 1 : 0, counts: true, far: z < indoors, beacon: true });
      const short = plate(v, Math.min(160, px * 19), dark);
      const base = { id: p.id, target: { kind: 'gate' in p ? 'town' : 'building', id: p.id } as const, rank: 60 + Math.min(20, urgent), beacon: 'left' as const, x: b.x, y: b.y };
      // Rather small and above it than large and somewhere else.
      const whole = { ...all, ...base, spots: around(b, all.w, all.h).slice(0, 5) };
      const small = { ...short, spots: around(b, short.w, short.h) };
      if (z < 0.48) {
        // There is space for just one line in the street above each building, and nowhere else would one know whose it is.
        small.spots = [[-short.w / 2, -short.h - 1, b.w / 2, 0]];
        out.push({ ...base, ...small });
        if (on.onHover ? by === p.id && z >= 0.31 && over !== p.id && held !== p.id : (by === p.id && z >= 0.31) || over === p.id) large.push({ ...whole, spots: [], rank: 100 });
      } else out.push({ ...whole, small });
    };
    const site = world.vacant;
    if (site && (z >= 0.6 || siteHover || nearby?.kind === 'vacant')) {
      const a = invitation(world.place === theMap ? 'Add project' : 'Add task', dark, siteHover || nearby?.kind === 'vacant');
      out.push({ ...a, id: 'vacant', target: { kind: 'vacant' }, rank: 58, most: 6,
        x: (site.sign.x + 0.5) * T, y: site.sign.y * T, spots: [[-a.w/2, -a.h-6, 0, -22]] });
    }
    for (const t of world.towns) {
      const r = t.rect;
      outside(t, { x: r.x*T, y: r.y*T-8, w: r.w*T, h: r.h*T+8 });
    }
    for (const h of houses) {
      const p = h.place;
      if (z < indoors) {
        outside(p, h.box);
        if (z >= 0.93) for (const s of crowd.byHouse[h.index]!) if (s.view) { const c = agentCard(s, level, z); if (c) out.push(c); }
        continue;
      }
      const v = viewOf(p.id, p.name), size = z < 1.5 ? 11.5 : 13;
      const b = board(v, { most: Math.max(150, Math.min(330, p.rect.w * px)), size, dark, objective: 1, counts: true });
      out.push({ ...b, id: p.id, target: { kind: 'building', id: p.id }, rank: 62, x: h.box.x + h.box.w / 2, y: h.box.y, spots: [[-b.w/2,-b.h-2],[-b.w/2, -b.h, 0,-12],[-b.w/2,0,0,h.box.h+4]] });
      const free = p.desks.filter(d => !d.agent);
      const at = nearby?.kind === 'desk' ? nearby.id : null;
      const d = free.find(d => d.id === deskHover) ?? free.find(d => d.id === at) ?? free[0], active = !!d && (d.id === deskHover || d.id === at);
      // Several buildings are open at a time, so only the one that one is in or looks at offers it in words. The others have the plus on their desks.
      if (d && (active || contains(p.rect, me) || contains(h.box, camera))) {
        const a = invitation(p.kind === 'castle' || p.kind === 'hall' && p.project ? 'Add orchestrator' : 'Add agent', dark, active);
        out.push({ ...a, id: 'add:' + d.id, target: { kind: 'desk', id: d.id }, rank: active ? 75 : 44, most: 5,
          x: (d.at.x + 1) * T, y: Math.min(d.at.y, d.seat.y) * T,
          spots: [[-a.w/2, -a.h-3, 0, -15], [2, -a.h, 18, -3], [-a.w-2, -a.h, -18, -3]] });
      }
      for (const s of crowd.byHouse[h.index]!) if (s.view) { const c = agentCard(s, level, z); if (c) out.push(c); }
    }
    large.sort((a, b) => a.rank - b.rank);
    return out;
  }
  function agentCard(s: Seat, level: Level, z: number): Card | null {
    const a = s.view!, key = s.key!, urgent = a.mood === 'need' || a.mood === 'fail', mine = key === selected;
    const base = { id: `a:${key}`, target: { kind: 'agent', key } as Target, x: s.head.x, y: s.head.y };
    // All about it if one stands by it or points to it. While its conversation is open, all that is there already.
    // What is under the pointer has a card of the page, if that listens.
    if (on.onHover ? key === near && !mine && key !== hover && key !== held : (key === near && !mine) || key === hover) {
      const b = sheet(a, level === 'desk' ? 244 : 224, dark, true), { w, h } = b, row = (ay: number, up: 0 | 1): Spot[] => [[-w / 2, -h * up, 0, ay], [-w, -h * up, 16, ay], [0, -h * up, -16, ay]];
      const side = (ax: number): Spot[] => [[0, -h / 2, ax], [-w, -h / 2, -ax], [0, -h, ax, 14], [-w, -h, -ax, 14], [0, 0, ax, -14], [-w, 0, -ax, -14]];
      large.push({ ...base, ...b, rank: key === near ? 100 : 99, spots: [...row(-13 - Math.max(24, 21 * z) / z, 1), ...side(14), ...row(36, 0), ...row(-52, 1), ...side(34), ...row(52, 0), ...row(-70, 1)] });
    }
    if (level === 'desk') { const b = sheet(a, Math.round(Math.max(118, Math.min(230, 41 * z - 6))), dark, mine); return { ...base, ...b, rank: urgent ? 90 : 70, most: urgent ? 99 : 7, spots: [[12 * z, -13 * z], [12 * z, -13 * z - 24], [12 * z, 0]] }; }
    if (z < 0.93 && !mine) return null;
    // The model has space beside somebody as soon as the code has it.
    const deep = z >= 1.8 ? 1 : 0, b = tag(a, deep, (deep ? 41 * z : 62 * z) * (a.role === 'worker' ? 1 : 1.6), dark, mine), under = (s.desk.facing === 'up' ? 31 : 21) * z;
    return { ...base, ...b, rank: mine ? 95 : urgent ? 90 : a.role !== 'worker' ? 45 : a.mood === 'work' || a.mood === 'good' ? 40 : 30, most: urgent || mine ? 99 : 5, spots: deep ? [[11.5 * z, -7 * z], [11.5 * z, 3 * z], [11.5 * z, -16 * z]] : [[-b.w / 2, under], [-b.w / 2, under + 6], [11 * z, 2 * z], [11 * z, -8 * z], [-b.w - 11 * z, -8 * z]] };
  }

  // ---------------------------------------------------------------- finding and going
  /** A desk with whoever sits there, in pixels of the art. */
  const reachOf = ({ desk: { at, seat } }: Seat): Rect => { const y = Math.min(at.y, seat.y) * T - 12; return { x: at.x * T - 3, y, w: 38, h: (Math.max(at.y, seat.y) + 1) * T - y }; };
  /** What is under a point of the screen. */
  function find(sx: number, sy: number): Target {
    const c = camera.origin();
    // The most urgent card lies on top, and it comes first.
    // Where the small one was counts too, or a card that opened elsewhere would close again under the pointer.
    const on = (r: Rect) => sx >= r.x + c.x && sx <= r.x + c.x + r.w && sy >= r.y + c.y && sy <= r.y + c.y + r.h;
    for (const p of placed) if (on({ x: p.x, y: p.y, w: p.card.w, h: p.card.h }) || (p.was && on(p.was))) return p.card.target;
    const w = camera.toWorld(sx, sy), at = { x: w.x / T, y: w.y / T };
    const home = houseAt(at);
    // From very far away one means the building, because nobody could aim at a single desk.
    if (home && camera.zoom >= 0.3) for (const s of crowd.byHouse[home.index]!) if (contains(reachOf(s), w)) {
      if (s.view) return { kind: 'agent', key: s.view.key };
      if (!s.key && camera.zoom >= indoors) return { kind: 'desk', id: s.desk.id };
    }
    const site = world.vacant;
    if (site && (contains(site.rect, at) || Math.hypot(at.x-site.sign.x-0.5,at.y-site.sign.y+0.4) < 1.5)) return { kind: 'vacant' };
    for (const exit of world.exits) if (at.x >= exit.x && at.x < exit.x+exit.w && at.y >= exit.y-2 && at.y < exit.y+exit.h) return { kind: 'point', at: centre(exit) };
    for (const t of world.towns) if (contains(t.rect, at) || contains(t.gate, at) || contains(t.landmarkAt, { x: at.x, y: at.y + 2 })) return { kind: 'town', id: t.id };
    if (home && camera.zoom < indoors) return { kind: 'building', id: home.place.id };
    return { kind: 'point', at };
  }
  /** Where one stands to be at a target, which zoom shows it, and which way one looks then. */
  function reach(t: Target, entering = false): Place | null {
    if (t.kind === 'point') { const at = land.nearest(t.at, 6); return at && { at: land.fits(t.at.x, t.at.y) ? t.at : at, zoom: 0 }; }
    if (t.kind === 'vacant') return world.vacant && { at: centre(world.vacant.stand), zoom: 0, look: 'up' };
    if (t.kind === 'town') {
      const town = world.towns.find(a => a.id === t.id);
      if (!town) return null;
      if (entering) {
        const { gate, stand } = town;
        const x = Math.min(gate.x + gate.w - 1, Math.max(gate.x, stand.x));
        return { at: centre({ x, y: gate.y + gate.h - 1 }), zoom: 0, look: 'up', enter: town.id };
      }
      return { at: centre(town.stand), zoom: 0, look: 'up' };
    }
    if (t.kind === 'agent' || t.kind === 'desk') {
      const s = t.kind === 'agent' ? crowd.byKey.get(t.key) : crowd.seats.find(s => s.desk.id === t.id && !s.key);
      if (!s) return null;
      const { stand, seat } = s.desk;
      return { at: centre(stand), zoom: zooms.building, look: seat.x < stand.x ? 'left' : seat.x > stand.x ? 'right' : seat.y < stand.y ? 'up' : 'down' };
    }
    const h = map.houses.find(h => h.place.id === t.id), at = h && land.inside(h.place);
    return at ? { at, zoom: zooms.building, look: 'up' } : null;
  }
  const show = (zoom: number) => { if (camera.goal < zoom) camera.zoomTo(zoom); };
  const turn = (to: Place) => { if (to.look) facing = to.look; tell(); };
  function walk(target: Target, to: Place, path: Point[], follow: boolean, least = running * 0.85) {
    way = path;
    along = follow;
    aim = { target, to };
    // Nobody waits for more than a few seconds, however large the campus is.
    speed = Math.max(least, lengths([me, ...path]).at(-1)! / 3.5);
  }
  /** A moving target gets a new path. Stop if it disappeared. */
  function goOn() {
    if (!aim) return;
    const { target } = aim, to = reach(target, !!aim.to.enter);
    if (!to) { stop(); return; }
    const path = land.onward(me, way, to.at);
    if (path) walk(target, to, path, along, speed); else stop();
  }
  /** `follow`: the camera goes there too. It does if the page asks for it, and does not after a click on the picture. */
  const goTo = (t: Target, how: 'walk' | 'jump', follow = true): boolean => {
    const to = reach(t);
    if (!to) return false;
    aside = false;
    if (!follow) camera.stay();
    waiting = null;
    leap = null;
    const path = how === 'walk' && !still && land.path(me, to.at);
    if (path) {
      walk(t, to, path, follow);
      if (follow) show(to.zoom);
      wake();
      return true;
    }
    stop();
    const land_ = () => {
      // The world may have changed while it was dark.
      const now = reach(t) ?? to;
      me = land.fits(now.at.x, now.at.y) ? now.at : land.nearest(now.at, 40) ?? me;
      if (follow) {
        camera.free = null;
        show(now.zoom);
        if (camera.goal !== camera.zoom) camera.zoom = camera.goal;
        camera.snap(feet());
      }
      turn(now);
      const into = t.kind === 'point' && portal(me);
      if (into) travel(into);
    };
    if (still || !follow) land_(); else leap = land_;
    unsettled = true;
    wake();
    return true;
  };

  // A search result can stop in front of the gate. A click continues through it.
  function enter(t: Target, id: string) {
    const to = reach(t, true);
    if (!to) return;
    const path = !still && Math.hypot(me.x - to.at.x, me.y - to.at.y) < 18 && land.path(me, to.at);
    if (!path || lengths([me, ...path]).at(-1)! > 18) { travel(id); return; }
    leap = null;
    aside = false;
    camera.stay();
    walk(t, to, path, false);
    wake();
  }

  // ---------------------------------------------------------------- what the user does
  const listening_ = new AbortController(), let_go = listen(canvas, {
    listening: () => listening && !dead && !waiting,
    walk(dx, dy, run) { keys = { dx, dy, run }; if (dx || dy) { aside = false; if (camera.free) camera.follow(); } wake(); },
    open() {
      if (nearby) { on.onOpen?.(nearby); return true; }
      const next = ahead(world, me);
      if (!next) return false;
      if ('gate' in next) travel(next.gate);
      else on.onOpen?.({ kind: 'building', id: next.building });
      return true;
    },
    click(x, y, finger) {
      if (waiting) return;
      const t = find(x, y);
      if (finger && on.onTap && carded(t)) { const box = boxOn(t); if (box && on.onTap({ target: t, box })) return; }
      if (t.kind === 'town') return enter(t, t.id);
      if (goTo(t, 'walk', false) && t.kind !== 'point') on.onOpen?.(t);
    },
    twice(x, y, finger) {
      if (waiting) return;
      // The second tap opens what the first one showed the card of, however quick it is.
      if (finger && on.onTap && carded(find(x, y))) return this.click(x, y, finger);
      stop(); aside = true; camera.zoomTo(camera.goal < indoors ? zooms.building : zooms.desk, x, y); wake();
    },
    hover(x, y) {
      pointer = { x, y };
      const t = find(x, y), key = t.kind === 'agent' ? t.key : null, house = t.kind === 'building' || t.kind === 'town' ? t.id : null;
      const desk = t.kind === 'desk' ? t.id : null;
      const site = t.kind === 'vacant';
      if (deskHover !== desk || siteHover !== site) { deskHover = desk; siteHover = site; stale = true; wake(); }
      canvas.style.cursor = t.kind === 'point' ? 'default' : 'pointer';
      if (key !== hover || house !== over) { hover = key; over = house; stale = true; wake(); }
      point();
    },
    leave() { pointer = null; if (hover || over || deskHover || siteHover) { siteHover = false; deskHover = hover = over = null; stale = true; point(); wake(); } },
    pan(dx, dy) { if (hover || over) { hover = over = null; stale = true; point(); } pointer = null; canvas.style.cursor = 'grabbing'; camera.panBy(dx, dy); aside = true; along = false; unsettled = true; tell(); wake(); },
    release() { canvas.style.cursor = 'default'; unsettled = true; wake(); },
    zoom(by, x, y) {
      // With the pointer at the character, or on the way to it, the camera stays with it.
      const at = feet(), c = camera.origin(), close = !camera.free && Math.hypot(at.x * camera.zoom + c.x - x, at.y * camera.zoom + c.y - y) < Math.min(camera.w, camera.h) * 0.12;
      if (close) camera.zoomTo(camera.goal * by); else { camera.zoomTo(camera.goal * by, x, y); aside = true; along = false; }
      unsettled = true;
      wake();
    },
  }, listening_.signal), signal = { signal: listening_.signal };
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') wake(); else rest(); }, signal);
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); rest(); lost ??= setTimeout(() => { if (!dead) on.onFailed?.('The graphics card stopped drawing the campus.'); }, 5000); }, signal);
  canvas.addEventListener('webglcontextrestored', () => { clearTimeout(lost); lost = undefined; painter.begin(); ground = painter.keep(map.ground); texts.forget(); wake(); }, signal);
  /** Where the picture is on the page, and how large the window is. */
  const spread = () => { const r = host.getBoundingClientRect(); return { x: r.left, y: r.top, w: innerWidth, h: innerHeight }; };
  let framed = spread();
  const size = new ResizeObserver(() => {
    const now = spread(), was = framed, fill = () => { camera.w = host.clientWidth; camera.h = host.clientHeight; };
    framed = now;
    if (camera.w === host.clientWidth && camera.h === host.clientHeight && now.x === was.x && now.y === was.y) return;
    // A panel opened at the side: what one sees stays where it is on the page. If the window has another size, it stays in the middle.
    if (shown && now.w === was.w && now.h === was.h) { camera.reframe(fill, now.x - was.x, now.y - was.y); unsettled = true; }
    else { fill(); camera.goal = Math.max(camera.goal, camera.least()); if (!camera.free) camera.snap(feet()); }
    // At once, or the old picture would be stretched for a moment.
    if (shown && awake()) { cancelAnimationFrame(raf); clearTimeout(timer); timer = undefined; frame(performance.now()); } else wake();
  }), watch = new IntersectionObserver((all) => { inView = all.at(-1)!.isIntersecting; if (inView) wake(); else rest(); });

  // ---------------------------------------------------------------- what happened
  const headOf = (s: Seat): Point => ({ x: s.head.x, y: s.head.y });
  function burst(at: Point, now: number, name: string, n: number) {
    for (let i = 0; i < n; i++) { const a = -Math.PI / 2 + (dice(i, now) - 0.5) * 2.6, v = 28 + dice(i, now, 1) * 34; bits.push({ x: at.x, y: at.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v * 1.4, began: now, long: 700 + dice(i, now, 2) * 500, name: name === 'bit' ? `bit${i % 5}` : name }); }
  }
  function signalled(s: Signal) {
    if (still || !awake()) return;
    const now = performance.now(), seat = (k: string) => crowd.byKey.get(k), v = box(60), seen = (p: Point) => p.x > v.x0 && p.x < v.x1 && p.y > v.y0 && p.y < v.y1;
    if (s.kind === 'delegate') {
      const a = seat(s.from), b = seat(s.to);
      if (!a || !b) return;
      const from = headOf(a), to = headOf(b);
      if (!seen(from) && !seen(to)) return;
      flights.push({ from, to, began: now, long: 900 + Math.min(900, Math.hypot(to.x - from.x, to.y - from.y) * 1.2) });
    } else {
      const a = seat(s.agent);
      if (!a) {
        const town = world.towns.find(t => s.town ? t.id === s.town : scene.places.get(t.id)?.issues.some(i => i.agent === s.agent));
        if (!town || (s.kind !== 'finished' && s.kind !== 'failed')) return;
        const r = town.landmarkAt, at = { x: (r.x + r.w/2)*T, y: (r.y+1)*T };
        if (seen(at)) { burst(at, now, s.kind === 'finished' ? 'bit' : 'smoke', 20); wake(); }
        return;
      }
      if (!seen(headOf(a))) return;
      if (s.kind === 'finished') burst(headOf(a), now, 'bit', 22);
      else if (s.kind === 'failed') burst(headOf(a), now, 'smoke', 6);
      else if (s.kind === 'asked') a.since = now;
      else if (a.woke) return;
      else {
        const door = a.house.place.doors[0], from = door && land.nearest({ x: door.x + 0.5, y: door.y + 0.5 }, 3), to = { x: a.desk.stand.x + 0.5, y: a.desk.stand.y + 0.5 }, path = from && land.path(from, to);
        if (from && path?.length && a.key) { const all = [from, ...path]; walkers.push({ seat: a, way: all, began: now, long: (lengths(all).at(-1)! / 6) * 1000 }); away.add(a.key); }
      }
    }
    wake();
  }

  // ---------------------------------------------------------------- begin
  function fit() {
    const { bounds: b } = world;
    camera.land = { x: (b.x - edge / 3) * T, y: (b.y - edge / 3) * T, w: (b.w + (2 * edge) / 3) * T, h: (b.h + (2 * edge) / 3) * T };
  }
  fit();
  camera.w = host.clientWidth;
  camera.h = host.clientHeight;
  camera.zoom = camera.goal = Math.max(camera.least(), saved?.zoom ?? overview());
  if (!land.fits(me.x, me.y)) me = land.nearest(me, 40) ?? { x: world.spawn.x + 0.5, y: world.spawn.y + 0.5 };
  if (saved?.camera) { const { x, y } = then(saved.camera, saved.by?.camera); camera.free = { x: x * T, y: y * T }; }
  camera.snap(feet());
  size.observe(host);
  watch.observe(host);
  tell();
  wake();

  return {
    setWorld(w, arrive) {
      const previous = world.place, leaving = previous !== w.place, inside = houseAt(me)?.place;
      if (waiting && waiting !== theMap && !w.towns.some(t => t.id === waiting)) waiting = null;
      if (w === world && !arrive) return;
      if (arrive?.scene) scene = arrive.scene;
      const before = map, free = w.solid === world.solid, old = world;
      world = w;
      map = buildMap(world, atlas, before);
      // Usually somebody only sat down, and then the ground on the card is still the right one.
      if (map.ground !== before.ground) { painter.forget(ground); ground = painter.keep(map.ground); }
      land = new Land(world);
      crowd.setMap(map, scene);
      fit();
      // Somebody may have grown or closed next to what one looks at. The picture and the character stay with what stands nearest to them.
      if (!leaving && !free) {
        const by = moved(world, anchorOf(old, me, world)), seen = camera.free ? moved(world, anchorOf(old, { x: camera.x / T, y: camera.y / T }, world)) : by;
        me = { x: me.x + by.x, y: me.y + by.y };
        way = way.map((p) => ({ x: p.x + by.x, y: p.y + by.y }));
        camera.shift(seen.x * T, seen.y * T);
      }
      const smaller = inside && (world.buildings.find(b => b.id === inside.id)?.size ?? -1) < inside.size;
      if (leaving || arrive?.at || smaller) {
        stop();
        leap = null;
        waiting = null;
        let_go();
        if (leaving) {
          walkers = []; flights = []; bits = [];
          siteHover = false;
          deskHover = hover = over = held = by = pointer = null;
          camera.zoomTo(overview());
          veil = still ? 1 : 0.18;
        }
        const door = (inside && world.buildings.find(b => b.id === inside.id) || inside)?.doors[0], back = world.towns.find(t => t.id === previous);
        const to = arrive?.at && reach(arrive.at);
        const outside = !leaving && smaller && door ? { x: door.x + 0.5, y: door.y + 1.5 } : null;
        const stays = !leaving && !arrive?.at;
        me = to?.at ?? (outside ? land.reachable(outside, world.spawn) : centre(back?.stand ?? world.spawn));
        facing = to?.look ?? (back ? 'down' : 'up');
        aside = false;
        // Whoever was in a building that is gone stands before its door now, and that is in view already.
        if (stays) camera.stay();
        else {
          camera.free = null;
          camera.zoomTo(Math.max(camera.goal, to?.zoom ?? 0));
          camera.zoom = camera.goal;
          camera.snap(feet());
        }
        unsettled = true;
      }
      if (!leaving && !still) for (const h of map.houses) {
        const old = before.houses.find(a => a.place.id === h.place.id);
        if (!old || old.place.size >= h.place.size) continue;
        const r = h.box, v = box(20);
        if (r.x > v.x1 || r.y > v.y1 || r.x + r.w < v.x0 || r.y + r.h < v.y0) continue;
        for (const x of [r.x, r.x+r.w]) for (const y of [r.y+32,r.y+r.h]) burst({ x, y }, performance.now(), 'spark', 9);
      }
      // Who is on the way to a desk goes on, if that is where it was and nothing was built in between.
      walkers = walkers.flatMap((k) => {
        const seat = crowd.byKey.get(k.seat.key ?? '');
        if (!seat || seat.desk.id !== k.seat.desk.id) return [];
        const dx = seat.desk.stand.x - k.seat.desk.stand.x, dy = seat.desk.stand.y - k.seat.desk.stand.y, way = k.way.map((p) => ({ x: p.x + dx, y: p.y + dy }));
        return free || land.clear(way[0]!, way.slice(1)) ? [{ ...k, way, seat }] : [];
      });
      away.clear();
      for (const k of walkers) away.add(k.seat.key!);
      if (!land.fits(me.x, me.y)) { me = land.reachable(me, world.spawn); camera.stay(); }
      goOn();
      stale = true;
      tell();
      if (leaving) point();
      wake();
    },
    setScene(s) {
      if (s === scene) return;
      // A new map of all projects need not change a single label in this world.
      const changedPlace = (p: { id: string }) => s.places.get(p.id) !== scene.places.get(p.id);
      const places = s.places !== scene.places && (world.towns.some(changedPlace) || world.buildings.some(changedPlace));
      scene = s;
      const changed = crowd.setScene(s, performance.now());
      if (!changed.length && !places) return;
      stale = true;
      tell();
      wake();
    },
    signal: signalled,
    setLook(look) {
      dark = look.dark ?? dark;
      still = look.still ?? still;
      if (still) { flights = []; bits = []; walkers = []; away.clear(); }
      stale = true;
      wake();
    },
    setKeys(yes) { listening = yes; if (!yes) let_go(); },
    select(a) { if (a !== selected) { selected = a; stale = true; wake(); } },
    hold(k) { if (k !== held) { held = k; stale = true; wake(); } },
    goTo: (t, how) => goTo(t, how),
    setLevel(l) { camera.zoomTo(zooms[l]); unsettled = true; tell(); wake(); },
    setInsets(i) {
      const { insets: o } = camera;
      if (i.left === o.left && i.right === o.right && i.top === o.top && i.bottom === o.bottom) return;
      const set = () => { camera.insets = { ...i }; };
      if (shown) { camera.reframe(set); unsettled = true; }
      else { set(); camera.goal = Math.max(camera.goal, camera.least()); if (!camera.free) camera.snap(feet()); }
      wake();
    },
    view,
    stats: () => ({ fps: raf && gaps.length ? Math.round(1000 / (gaps.reduce((a, b) => a + b, 0) / gaps.length)) : 0, frameMs: took.length ? took.reduce((a, b) => a + b, 0) / took.length : 0, drawn, agents: crowd.byKey.size, sleeping: !raf && timer === undefined, cards: placed.map((p) => { const c = camera.origin(); return { id: p.card.id, x: p.x + c.x, y: p.y + c.y, w: p.card.w, h: p.card.h, large: !!p.was }; }) }),
    destroy() {
      if (dead) return;
      dead = true;
      rest();
      clearTimeout(settle);
      clearTimeout(lost);
      listening_.abort();
      size.disconnect();
      watch.disconnect();
      painter.forget(ground);
      painter.end();
      canvas.remove();
    },
  };
};
