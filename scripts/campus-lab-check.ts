// Plays with the engine in Chrome and checks what it does: node scripts/campus-lab-check.ts
// Invented agents on a page of its own. The pages run side by side, which takes about half a minute. Names of parts, such as
// `pointing travel`, run only those.
import assert from 'node:assert/strict';
import { chromium, type Page } from 'playwright-core';
import type { Engine, Over, Signal, Target, Viewpoint } from '../packages/campus/src/engine/types.ts';
import { openLab } from './campus-lab.ts';
import type { Made } from './campus-lab-scene.ts';

import type { World } from '../packages/campus/src/world/types.ts';

interface Lab { Land: typeof import('../packages/campus/src/engine/walk.ts').Land; travel(place: string): void; fixture(place?: string): World; generate: typeof import('../packages/campus/src/world/generate.ts').generate; engine: Engine; made: Made; heard: string[]; invent(projects: number, agents: number, kind: 'rest', seed?: number, tasks?: number, map?: boolean): Made; step(n: number): void; close(): void; /** Only where a check has put them. */ now(): World; next(): void }
const here = () => (globalThis as unknown as { lab: Lab }).lab;
const lab = await openLab(), browser = await chromium.launch({ channel: 'chrome' }), wait = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
let passed = 0, failed = 0;
const errors: string[] = [];
const inPage = `const here = ${here};`;

/** One page of the lab, and what one can do with it. */
async function open(query: string, before?: () => void) {
  const page: Page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(e.message));
  // Counts frames and timers, to see whether something still runs.
  await page.addInitScript(() => {
    const g = globalThis as unknown as { frames: number }, raf = requestAnimationFrame;
    g.frames = 0;
    globalThis.requestAnimationFrame = (f) => raf((t) => { g.frames++; f(t); });
  });
  if (before) await page.addInitScript(before);
  await page.goto(`${lab.url}?light&${query}`);
  await page.waitForFunction(() => 'lab' in globalThis);
  await page.evaluate(() => document.documentElement.classList.add('bare'));
  // Functions that run in the page cannot use anything from here, so the way to the lab goes along as text.
  const run = <X>(f: (l: Lab, a: never) => X, a?: unknown): Promise<X> => page.evaluate(`(() => { ${inPage} return (${f})(here(), ${JSON.stringify(a) ?? 'undefined'}); })()`) as Promise<X>;
  const p = {
    page, run,
    view: (): Promise<Viewpoint> => run((l) => l.engine.view()),
    heard: async (what: string) => (await run((l) => l.heard)).filter((s) => s.startsWith(`${what} `)).map((s) => JSON.parse(s.slice(what.length + 1))),
    forget: () => run((l) => void l.heard.splice(0)),
    go: (t: Target, how: 'walk' | 'jump' = 'jump') => run((l, a: { t: Target; how: 'walk' }) => l.engine.goTo(a.t, a.how), { t, how }),
    level: (level: string) => run((l, a: 'building') => l.engine.setLevel(a), level),
    frames: async (ms: number) => { const from = await page.evaluate(() => (globalThis as unknown as { frames: number }).frames); await wait(ms); return await page.evaluate(() => (globalThis as unknown as { frames: number }).frames) - from; },
    hold: async (key: string, ms: number) => { await page.keyboard.down(key); await wait(ms); await page.keyboard.up(key); await wait(120); },
    sleeps: () => page.waitForFunction(() => (globalThis as unknown as { lab: Lab }).lab.engine.stats().sleeping, null, { timeout: 4000 }),
    /** Where a tile is on the screen while the camera follows the character. */
    screen: async (x: number, y: number) => { const v = await p.view(); return [720 + (x - v.at.x) * 16 * v.zoom, 450 + ((y - v.at.y) * 16 + 10) * v.zoom] as const; },
  };
  return p;
}
type P = Awaited<ReturnType<typeof open>>;
const far = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);
async function check(what: string, f: () => Promise<void>) {
  try { await f(); passed++; console.log(`pass  ${what}`); } catch (e) { failed++; console.log(`FAIL  ${what}\n      ${(e as Error).message.split('\n').slice(0, 14).join('\n      ')}`); }
}
const workers = (p: P) => p.run(l => l.made.world.buildings.filter(b => b.kind === 'task').flatMap(b => b.desks.filter(d => d.agent).map(d => ({ key: d.agent!, building: b.id, seat: d.seat, stand: d.stand }))));
const spawn = (p: P) => p.run((l) => ({ x: l.made.world.spawn.x + 0.5, y: l.made.world.spawn.y + 0.5 }));

async function walking() {
  const p = await open('projects=1&tasks=5&agents=42&case=rest'), start = await spawn(p), who = await workers(p);
  await check('a key walks, Shift runs, and it says where it came to rest', async () => {
    const a = await p.view();
    await p.hold('KeyD', 400);
    const b = await p.view();
    assert(b.at.x - a.at.x > 1.8 && b.at.x - a.at.x < 4, `walked ${b.at.x - a.at.x}`);
    assert(Math.abs(b.at.y - a.at.y) < 0.01);
    await p.page.keyboard.down('Shift');
    await p.hold('ArrowLeft', 500);
    await p.page.keyboard.up('Shift');
    const c = await p.view();
    assert(b.at.x - c.at.x > (b.at.x - a.at.x) * 1.4, `ran ${b.at.x - c.at.x}, walked ${b.at.x - a.at.x}`);
    await wait(1200);
    assert.deepEqual((await p.heard('settled')).at(-1).at, c.at);
  });
  await check('nothing runs when nobody moves', async () => { await p.sleeps(); assert.equal(await p.frames(1000), 0); });
  await check('walls stop, and one slides along them', async () => {
    const w = who[0]!;
    await p.go({ kind: 'agent', key: w.key });
    await wait(500);
    const inside = async () => (await p.heard('where')).at(-1)?.building;
    assert.equal(await inside(), w.building);
    // The desks are staggered. Use the straight front wall, away from the door.
    const b = await p.run((l,id) => l.made.world.buildings.find(b => b.id === id)!, w.building);
    const door = b.doors[0]!;
    await p.go({kind:'point',at:{x:door.x-2.5,y:door.y+1.5}});
    await wait(500);
    await p.page.keyboard.down('KeyW');
    await wait(350);
    const a = await p.view();
    await p.hold('KeyD', 250);
    const c = await p.view();
    await p.page.keyboard.up('KeyW');
    assert(c.at.x - a.at.x > 0.7, 'it does not slide');
    assert(c.at.y >= door.y+1 && Math.abs(c.at.y-a.at.y)<0.2, 'it went through the wall');
  });
  await check('a walk leads to the agent, which is then near, and E and Enter open it', async () => {
    const w = who.at(-1)!;
    await p.go({ kind: 'point', at: start });
    await wait(500);
    await p.forget();
    assert.equal(await p.go({ kind: 'agent', key: w.key }, 'walk'), true);
    await wait(300);
    assert(far((await p.view()).at, start) > 0.5, 'it does not walk');
    await p.page.waitForFunction((k) => (globalThis as unknown as { lab: Lab }).lab.heard.includes(`near ${JSON.stringify({ kind: 'agent', key: k })}`), w.key, { timeout: 6000 });
    await p.page.keyboard.press('e');
    await p.page.keyboard.press('Enter');
    assert.deepEqual(await p.heard('open'), [{ kind: 'agent', key: w.key }, { kind: 'agent', key: w.key }]);
  });
  await check('a click on an agent goes there and opens it, a click on the floor only goes there', async () => {
    const w = who.at(-1)!, other = who.find((o) => o.building === w.building && o.key !== w.key && far(o.seat, w.seat) < 9) ?? w;
    await p.go({ kind: 'agent', key: w.key });
    await wait(600);
    await p.forget();
    await p.page.mouse.click(...await p.screen(other.seat.x + 0.5, other.seat.y + 0.3));
    // The way can lead out of one door and in by another. No walk takes longer than 3.5 seconds.
    await wait(4000);
    assert.deepEqual(await p.heard('open'), [{ kind: 'agent', key: other.key }]);
    assert(far((await p.view()).at, { x: other.stand.x + 0.5, y: other.stand.y + 0.5 }) < 0.1);
    await p.go({ kind: 'point', at: start });
    await wait(700);
    await p.forget();
    await p.page.mouse.click(...await p.screen(start.x + 2, start.y));
    await wait(1200);
    assert(far((await p.view()).at, { x: start.x + 2, y: start.y }) < 0.2, JSON.stringify(await p.view()));
    assert.deepEqual(await p.heard('open'), []);
  });
  await check('the picture does not move after a click, also not when the character leaves it, a panel opens or a building grows', async () => {
    const { page } = p;
    await p.go({ kind: 'point', at: start });
    await p.level('building');
    await wait(900);
    // The corner of the world on the page. As long as that and the zoom stay, so does everything one sees.
    const shift = () => p.run((l) => { const v = l.engine.view(), r = document.querySelector('canvas')!.getBoundingClientRect(), c = v.camera ?? { x: v.at.x, y: v.at.y - 10 / 16 }; return [v.zoom, Math.round(r.left + r.width / 2 - c.x * 16 * v.zoom), Math.round(r.top + r.height / 2 - c.y * 16 * v.zoom)]; });
    const stays = async (before: number[], what: string) => { for (let i = 0; i < 6; i++) { await wait(130); const now = await shift(); assert(now.every((n, k) => Math.abs(n - before[k]!) <= 1), `${what}: ${JSON.stringify([before, now])}`); } };
    const before = await shift(), [x, y] = await p.screen(start.x - 5, start.y);
    await page.mouse.click(x, y);
    await stays(before, 'after a click on the ground');
    assert(far((await p.view()).at, start) > 3, 'it did not walk');
    for (const side of ['0 380px 0 0', '0', '0 0 0 380px', '0']) {
      await page.evaluate((side) => { document.getElementById('campus')!.style.inset = side; }, side);
      await stays(before, `with a panel, inset ${side}`);
    }
    // Away from the character, and a click there: it comes walking from outside of the picture.
    await page.mouse.move(300, 200);
    await page.mouse.down();
    await page.mouse.move(1350, 850, { steps: 5 });
    await page.mouse.up();
    const there = await shift();
    await page.mouse.click(720, 450);
    await stays(there, 'while it comes from outside');
    await stays(there, 'when it has arrived');
    await p.run((l) => { l.made.world = l.invent(1, 60, 'rest', 5, 6).world; l.engine.setWorld(l.made.world); });
    await stays(there, 'when something was built');
    // With the keys it comes back to the character.
    await p.hold('KeyS', 200);
    await wait(1500);
    assert.equal((await p.view()).camera, null);
    await p.run((l) => { l.made.world = l.invent(1, 42, 'rest', 5, 5).world; l.engine.setWorld(l.made.world); });
  });
  await check('a walk to a building ends where a jump does: in it and beside nobody, so that E opens the building', async () => {
    const rooms = [...new Set(who.map((w) => w.building))], ends: Viewpoint['at'][] = [];
    const arrived = async (id: string, at?: Viewpoint['at']) => {
      await p.page.waitForFunction((id) => (globalThis as unknown as { lab: Lab }).lab.heard.filter((s) => s.startsWith('where ')).at(-1)?.includes(`"building":${JSON.stringify(id)}`), id, { timeout: 6000 });
      if (at) await p.page.waitForFunction((at) => { const v = (globalThis as unknown as { lab: Lab }).lab.engine.view().at; return v.x === at.x && v.y === at.y; }, at, { timeout: 6000 });
      assert.equal((await p.heard('near')).at(-1) ?? null, null, `beside somebody in ${id}`);
    };
    for (const id of rooms) {
      await p.go({ kind: 'point', at: start });
      await wait(250);
      await p.forget();
      await p.go({ kind: 'building', id });
      await arrived(id);
      await p.page.keyboard.press('e');
      assert.deepEqual((await p.heard('open')).at(-1), {kind:'building', id});
      ends.push((await p.view()).at);
    }
    // A walk takes seconds, so only a few of them.
    for (const i of [0, rooms.length >> 1, rooms.length - 1]) {
      await p.go({ kind: 'point', at: start });
      await wait(250);
      await p.forget();
      assert.equal(await p.go({ kind: 'building', id: rooms[i]! }, 'walk'), true);
      await wait(200);
      assert.notDeepEqual((await p.view()).at, ends[i], 'it does not walk');
      await arrived(rooms[i]!, ends[i]);
    }
    await p.go({ kind: 'point', at: start });
    await wait(500);
  });
  await check('no such agent, no such way', async () => assert.equal(await p.go({ kind: 'agent', key: 'nobody' }, 'walk'), false));
  await check('keys do nothing while a dialog is open or somebody types', async () => {
    const a = await p.view();
    await p.run((l) => l.engine.setKeys(false));
    await p.hold('KeyD', 250);
    assert.deepEqual((await p.view()).at, a.at);
    await p.run((l) => l.engine.setKeys(true));
    await p.page.evaluate(() => { const i = document.createElement('input'); i.id = 'field'; document.body.append(i); i.focus(); });
    await p.page.keyboard.type('wasde');
    await wait(150);
    assert.deepEqual((await p.view()).at, a.at);
    assert.equal(await p.page.evaluate(() => { const i = document.getElementById('field') as HTMLInputElement, v = i.value; i.remove(); return v; }), 'wasde');
  });
  await p.page.close();
}

async function looking() {
  const p = await open('projects=1&tasks=16&agents=80&case=rest'), start = await spawn(p), { page } = p;
  await p.level('building');
  await wait(900);
  const drag = async (dx: number, dy: number) => { await page.mouse.move(700, 600); await page.mouse.down(); await page.mouse.move(700 + dx / 2, 600 + dy / 2, { steps: 4 }); await page.mouse.move(700 + dx, 600 + dy, { steps: 4 }); await page.mouse.up(); await wait(100); };
  await check('dragging moves the view and not the character, and a key brings it back', async () => {
    const a = await p.view();
    await drag(-200, -60);
    const b = await p.view();
    assert.deepEqual(b.at, a.at);
    assert(b.camera && Math.abs(b.camera.x - a.at.x - 200 / 32) < 0.2, JSON.stringify(b));
    await p.hold('KeyD', 100);
    assert.equal((await p.view()).camera, null);
    assert.deepEqual(await p.heard('open'), []);
  });
  await check('the wheel zooms at the pointer: what is under it stays there', async () => {
    await drag(-100, 0);
    const under = (v: Viewpoint, x: number, y: number) => ({ x: v.camera!.x + (x - 720) / (16 * v.zoom), y: v.camera!.y + (y - 450) / (16 * v.zoom) });
    await page.mouse.move(1000, 300);
    const a = under(await p.view(), 1000, 300);
    await page.mouse.wheel(0, -60);
    await page.mouse.wheel(0, -60);
    await wait(700);
    const v = await p.view(), b = under(v, 1000, 300);
    assert(v.zoom > 2.5, `zoom ${v.zoom}`);
    assert(far(a, b) < 0.05, `moved by ${far(a, b)} tiles`);
  });
  await check('two fingers zoom too', async () => {
    const cdp = await page.context().newCDPSession(page), z = (await p.view()).zoom;
    const touch = (type: string, d: number) => cdp.send('Input.dispatchTouchEvent', { type: type as 'touchStart', touchPoints: type === 'touchEnd' ? [] : [{ x: 700 - d, y: 400, id: 1 }, { x: 700 + d, y: 400, id: 2 }] });
    await touch('touchStart', 150);
    for (let d = 140; d >= 80; d -= 10) await touch('touchMove', d);
    await touch('touchEnd', 0);
    await wait(500);
    const after = (await p.view()).zoom;
    assert(after < z * 0.7 && after > z * 0.4, `from ${z} to ${after}`);
    assert.deepEqual(await p.heard('open'), []);
  });
  await check('each level, and the page hears of it', async () => {
    for (const level of ['town', 'building', 'desk', 'building']) { await p.level(level); await wait(350); assert.equal((await p.heard('where')).at(-1).level, level); }
  });
  await check('a click on a building opens it, a double click comes closer', async () => {
    await p.go({ kind: 'point', at: start });
    await wait(300);
    await p.level('town');
    await wait(900);
    await p.forget();
    const hall = await p.run(l => l.made.world.buildings.find(b => b.kind === 'hall')!);
    await page.mouse.click(...await p.screen(hall.rect.x + hall.rect.w / 2, hall.rect.y + 2));
    await wait(200);
    assert.deepEqual((await p.heard('open'))[0], { kind: 'building', id: hall.id });
    await wait(800);
    await p.level('town');
    await wait(900);
    await p.go({kind:'point',at:start});
    await wait(750);
    await page.mouse.dblclick(...await p.screen(start.x,start.y+2));
    await wait(700);
    assert.equal((await p.heard('where')).at(-1).level, 'building');
  });
  await check('columns at the sides: with the next step the character is in the middle of what is left', async () => {
    await p.go({ kind: 'point', at: start });
    await p.level('building');
    await p.run((l) => l.engine.setInsets({ left: 400, right: 0, top: 0, bottom: 0 }));
    await p.hold('KeyD', 60);
    await wait(1500);
    // The middle is 200 to the right now, so a click there on the ground is a click on where one stands.
    const v = await p.view();
    await page.mouse.click(920 + 3 * 16 * v.zoom, 450 + 10 * v.zoom);
    await wait(900);
    assert(Math.abs((await p.view()).at.x - v.at.x - 3) < 0.15, JSON.stringify([v, await p.view()]));
    await p.run((l) => l.engine.setInsets({ left: 0, right: 0, top: 0, bottom: 0 }));
  });
  await check('the canvas follows the size of its place', async () => {
    await page.setViewportSize({ width: 900, height: 700 });
    await wait(300);
    assert.deepEqual(await page.evaluate(() => { const c = document.querySelector('canvas')!; return [c.width, c.height]; }), [900, 700]);
  });
  await page.close();
}

async function reading() {
  const p = await open('projects=1&tasks=40&agents=500&still'), { page } = p;
  type Box = { x: number; y: number; w: number; h: number };
  const cards = () => p.run((l) => l.engine.stats().cards), meet = (a: Box, b: Box) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  await p.level('town');
  await page.mouse.move(720,450);
  for (let i=0;i<9;i++) await page.mouse.wheel(0,90);
  await wait(1200);
  await check('from afar every building has its card, and the buildings and landmarks stay in sight', async () => {
    const all = await cards(), z = (await p.view()).zoom, { mid, ids, rects, roofs, marks } = await p.run((l) => { const { bounds: b, buildings, landmark } = l.made.world; return { mid: { x: b.x + b.w / 2, y: b.y + b.h / 2 }, ids: buildings.map((b) => b.id), rects: buildings.map((b) => b.rect), roofs: buildings.map((b) => b.roofs ?? [b.rect]), marks: [landmark!.at] }; });
    assert.equal(all.length, roofs.length);
    const at = (r: Box) => ({ x: 720 + (r.x - mid.x) * 16 * z, y: 450 + (r.y - mid.y) * 16 * z, w: r.w * 16 * z, h: r.h * 16 * z }), hidden = (r: Box) => all.reduce((n, c) => n + meet(c, r), 0) / (r.w * r.h);
    const roof = roofs.map((l) => { const parts = l.map(at); return parts.reduce((n, r) => n + hidden(r) * r.w * r.h, 0) / parts.reduce((n, r) => n + r.w * r.h, 0); });
    assert(Math.max(...roof) < 0.2, `up to ${Math.max(...roof)} of ${ids[roof.indexOf(Math.max(...roof))]} is covered at zoom ${z}`);
    assert.equal(marks.map(at).filter((m) => hidden(m) > 0.3).length, 0, 'landmarks are covered');
    const gap = (a: Box, b: Box) => Math.hypot(Math.max(a.x - b.x - b.w, 0, b.x - a.x - a.w), Math.max(a.y - b.y - b.h, 0, b.y - a.y - a.h));
    for (const c of all) { const own = gap(c, at(rects[ids.indexOf(c.id)]!)); assert(rects.every((r) => gap(c, at(r)) > own - 6), `the card of ${c.id} stands at another building`); }
  });
  await check('the pointer opens the whole card of a building, which stays until the pointer leaves', async () => {
    const small = (await cards()).filter(c => !c.large && c.x>0 && c.x+c.w<1440 && c.y>0 && c.y+c.h<900).slice(0, 8);
    assert(small.length);
    for (const c of small) {
      await page.mouse.move(c.x + c.w - 6, c.y + c.h / 2);
      for (let i = 0; i < 4; i++) { await wait(60); assert.deepEqual((await cards()).filter((o) => o.large && o.id === c.id).map((o) => o.id), [c.id]); }
    }
    await page.mouse.move(3, 3);
    await wait(150);
    assert((await cards()).filter(o => o.large).length <= 1);
    await page.mouse.move(3, 4);
  });
  await check('the large card of whoever one stands by covers neither the user nor somebody else who waits', async () => {
    const waits = await p.run((l) => [...l.made.scene.agents.values()].filter((a) => a.needs).map((a) => a.key)), who = await workers(p), rooms = new Set(who.filter((w) => waits.includes(w.key)).map((w) => w.building)), some = who.filter((w) => rooms.has(w.building)).slice(0, 24);
    let over = 0;
    for (const w of some) {
      await p.go({ kind: 'agent', key: w.key });
      await p.level('building');
      await wait(260);
      const v = await p.view(), z = v.zoom, large = (await cards()).filter((c) => c.large);
      assert.deepEqual(large.map((c) => c.id), [`a:${w.key}`]);
      const [x, y] = [720, 450];
      assert.equal(meet(large[0]!, { x: x - 7 * z, y: y - 14 * z, w: 14 * z, h: 24 * z }), 0, `it covers the user beside ${w.key}`);
      for (const o of who) if (o.key !== w.key && waits.includes(o.key)) { const [sx, sy] = [x + (o.seat.x + 0.5 - v.at.x) * 16 * z, y + ((o.seat.y - v.at.y) * 16 + 10) * z]; if (meet(large[0]!, { x: sx - 8 * z, y: sy - 22 * z, w: 16 * z, h: 30 * z }) > 40) over++; }
    }
    assert(over <= 2, `${over} of ${some.length} cover somebody who waits`);
  });
  await check('with one, five, twenty and a hundred buildings each sign stands above its own, also after they have grown', async () => {
    for (const many of [1, 5, 20, 100]) for (const grown of [false, true]) for (const zoom of many > 20 ? [0.75, 0.4] : [0.75]) {
      const { rects, landmark } = await p.run((l, [many, grown]: [number, boolean]) => {
        const m = l.invent(1, many * 2, 'rest', 3, many), w = grown ? l.generate({ ...m.config, buildings: m.config.buildings.map((b, i) => (b.prefix && i % 3 ? { ...b, size: i % 4 } : b)) }, m.world.place) : m.world;
        l.engine.setWorld(w, { scene: m.scene, at: { kind: 'point', at: { x: w.spawn.x, y: w.spawn.y } } });
        return { rects: w.buildings.map((b) => ({ id: b.id, ...b.rect })), landmark: w.landmark!.at };
      }, [many, grown] as [number, boolean]);
      await p.level('town');
      await page.mouse.move(720, 450);
      if (zoom < 0.5) for (let i = 0; i < 3; i++) await page.mouse.wheel(0, 75);
      // Only a view that was moved by hand says where its middle is, when the land is smaller than the window.
      await page.mouse.down();
      await page.mouse.move(700, 440, { steps: 3 });
      await page.mouse.up();
      await page.mouse.move(3, 3);
      await p.sleeps();
      const all = (await cards()).filter((c) => c.id !== 'vacant'), v = await p.view(), z = v.zoom, c = v.camera!, where = `${many}${grown ? ' grown' : ''} at ${z.toFixed(2)}`;
      const at = (r: Box) => ({ x: 720 + (r.x - c.x) * 16 * z, y: 450 + (r.y - c.y) * 16 * z, w: r.w * 16 * z, h: r.h * 16 * z });
      assert.equal(all.length, rects.length, `${rects.length - all.length} have no sign with ${where}`);
      for (const [i, a] of all.entries()) {
        const own = at(rects.find((r) => r.id === a.id)!), below = own.y - (a.y + a.h);
        assert(below > -2 && below < 16 * z && a.x + a.w / 2 > own.x && a.x + a.w / 2 < own.x + own.w, `the sign of ${a.id} is not above it with ${where}: ${JSON.stringify([a, own])}`);
        for (const b of all.slice(i + 1)) assert.equal(meet(a, b), 0, `${a.id} and ${b.id} overlap with ${where}`);
        for (const r of rects) assert(meet(a, at(r)) / (a.w * a.h) < 0.12, `the sign of ${a.id} lies on ${r.id} with ${where}`);
        assert(meet(a, at(landmark)) === 0, `the sign of ${a.id} lies on the landmark with ${where}`);
      }
    }
  });
  await page.close();
}

async function living() {
  const p = await open('projects=6&tasks=6&agents=60'), who = await workers(p), { page } = p;
  const working = await p.run((l) => [...l.made.scene.agents.values()].filter((a) => a.mood === 'work' && a.role === 'worker').map((a) => a.key)), one = who.find((w) => working.includes(w.key))!, mate = who.find((w) => w.building === one.building && w.key !== one.key) ?? who.find((w) => w.key !== one.key)!;
  await p.go({ kind: 'agent', key: one.key });
  await wait(700);
  await check('agents at work move a few times a second, not at every frame', async () => { const n = await p.frames(2000); assert(n >= 5 && n <= 9, `${n} frames in two seconds`); });
  for (const s of [{ kind: 'delegate', from: mate.key, to: one.key }, { kind: 'finished', agent: one.key }, { kind: 'failed', agent: one.key }, { kind: 'arrived', agent: mate.key }] as Signal[]) await check(`the signal "${s.kind}" is shown and is over soon`, async () => {
    await wait(500);
    await p.run((l, a: Signal) => l.engine.signal(a), s);
    const n = await p.frames(400);
    assert(n >= 4 && n <= 8, `${n} frames in 0.4 s, and 12 a second are meant`);
    await wait(4500);
    assert(await p.frames(1000) <= 7);
  });
  await check('walking stays smooth while something is celebrated', async () => {
    const party = () => p.run((l, agent) => l.engine.signal({ kind: 'finished', agent }), one.key);
    await party();
    await page.keyboard.down('KeyS');
    await wait(100);
    const n = await p.frames(500);
    await page.keyboard.up('KeyS');
    assert(n >= 25, `${n} frames in half a second of walking`);
    // And when one stands again, the rest of it goes on at its own pace.
    await wait(600);
    await party();
    const m = await p.frames(500);
    assert(m >= 5 && m <= 9, `${m} frames in half a second of standing`);
    await p.go({ kind: 'agent', key: one.key });
    await wait(700);
  });
  await check('a hidden page does nothing, even while agents change', async () => {
    await page.evaluate(() => { Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
    await wait(100);
    const from = p.frames(1200);
    await p.run((l) => { l.step(20); l.engine.signal({ kind: 'finished', agent: [...l.made.scene.agents.keys()][3]! }); });
    assert.equal(await from, 0);
    assert.equal(await p.run((l) => l.engine.stats().sleeping), true);
    await page.evaluate(() => { Reflect.deleteProperty(document, 'visibilityState'); document.dispatchEvent(new Event('visibilitychange')); });
    assert(await p.frames(1000) > 1);
  });
  await check('nor does it when its place is not shown', async () => {
    await page.evaluate(() => { document.getElementById('campus')!.style.display = 'none'; });
    await wait(200);
    const from = p.frames(1000);
    await p.run((l) => l.step(20));
    assert.equal(await from, 0);
    await page.evaluate(() => { document.getElementById('campus')!.style.display = ''; });
    await wait(200);
    assert(await p.frames(1000) > 1);
  });
  await check('a new project changes the world around a character that stays where it is', async () => {
    const a = await p.view();
    const many = await p.run((l) => { const next = l.invent(7, 60, 'rest', 5, 6); l.engine.setWorld(next.world); l.engine.setScene(next.scene); return next.world.buildings.flatMap((r) => r.desks).filter((d) => d.agent && next.scene.agents.has(d.agent)).length; });
    await wait(400);
    const b = await p.view();
    assert(far(a.at, b.at) < 2, `moved by ${far(a.at, b.at)}`);
    assert.equal(await p.run((l) => l.engine.stats().agents), many);
    await p.sleeps();
  });
  await check('after it is closed nothing is left', async () => {
    await p.run((l) => l.close());
    assert.equal(await page.evaluate(() => document.getElementById('campus')!.childElementCount), 0);
    assert.equal(await p.frames(500), 0);
    await p.hold('KeyD', 100);
    await page.setViewportSize({ width: 1000, height: 700 });
    assert.equal(await p.frames(300), 0);
  });
  await page.close();
}

async function trouble() {
  const p = await open('projects=6&tasks=6&agents=60&still'), { page } = p, start = await spawn(p);
  await check('less motion: nothing moves by itself, and one is there at once', async () => {
    await p.go({ kind: 'agent', key: (await workers(p))[0]!.key }, 'walk');
    await wait(200);
    assert(far((await p.view()).at, start) > 2);
    await p.sleeps();
    assert.equal(await p.frames(1000), 0);
  });
  await check('the graphics card loses everything and gets it again', async () => {
    const before = await page.screenshot();
    await page.evaluate(async () => {
      const x = document.querySelector('canvas')!.getContext('webgl2')!.getExtension('WEBGL_lose_context')!;
      (globalThis as unknown as { x: typeof x }).x = x;
      x.loseContext();
      await new Promise((ok) => setTimeout(ok, 200));
    });
    await p.run((l) => l.engine.select(null));
    await page.evaluate(() => (globalThis as unknown as { x: WEBGL_lose_context }).x.restoreContext());
    await wait(500);
    const after = await page.screenshot();
    assert(Math.abs(after.length - before.length) < before.length * 0.03, `the picture went from ${before.length} to ${after.length} bytes`);
    assert.deepEqual(await p.heard('failed'), []);
  });
  await check('and if it does not get it again, the page hears of it', async () => {
    await page.evaluate(() => (globalThis as unknown as { x: WEBGL_lose_context }).x.loseContext());
    await wait(300);
    await p.run((l) => l.step(5));
    await wait(5200);
    assert.equal((await p.heard('failed')).length, 1);
  });
  await page.close();
}
async function without() {
  await check('without WebGL it says so instead of failing', async () => {
    const page = await browser.newPage(), wrong: string[] = [];
    page.on('pageerror', (e) => wrong.push(e.message));
    await page.addInitScript(() => { const get = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string, ...more: unknown[]) { return kind === 'webgl2' ? null : (get as (...a: unknown[]) => unknown).call(this, kind, ...more); } as typeof get; });
    await page.goto(`${lab.url}?projects=1&agents=3`);
    await page.waitForFunction(() => document.getElementById('note')!.textContent!.includes('failed'), null, { timeout: 3000 });
    assert.deepEqual(wrong, []);
    await page.close();
  });
}
async function travel() {
  const p = await open('projects=60&map&agents=500&tasks=40&case=rest&wait');
  const { page } = p;
  const t = await p.run(l => l.made.world.towns.find(t => t.project === 'Shop')!);
  const centre = (q: World['spawn']) => ({ x: q.x + 0.5, y: q.y + 0.5 });
  const load = async (place: string) => { await p.run((l,id) => l.travel(id), place); await p.sleeps(); };
  await check('map has all 60 names, the castle and gate, and no workers from other places', async () => {
    await p.sleeps();
    const state = await p.run(l => ({ cards: l.engine.stats().cards, buildings: l.made.world.buildings.map(b => b.kind), count: l.engine.stats().agents }));
    assert.equal(state.cards.filter(c => c.id.startsWith('t:')).length, 60);
    assert(state.cards.some(c => c.id.startsWith('b:')));
    assert.deepEqual(state.buildings, ['castle']);
    assert.equal(state.count, 2);
    assert.equal((await p.heard('where')).at(-1).level, 'map');
    assert.equal(await p.go({ kind: 'agent', key: 'Shop/UTG-1/worker' }), false);
    for (const a of state.cards) for (const b of state.cards) if (a.id !== b.id)
      assert(a.x+a.w <= b.x || b.x+b.w <= a.x || a.y+a.h <= b.y || b.y+b.h <= a.y, 'labels overlap');
  });
  await check('a distant town opens immediately, once, and keys wait for the answer', async () => {
    const c = await p.run(l => l.engine.stats().cards.find(c => c.id.startsWith('t:') && c.x>0 && c.x+c.w<1440 && c.y>0 && c.y+c.h<900)!);
    const before = await p.view();
    await page.mouse.click(c.x+5,c.y+5);
    assert.deepEqual(await p.heard('travel'), [c.id]);
    await p.hold('ArrowRight',350);
    await page.keyboard.press('e');
    assert.deepEqual(await p.view(), before);
    assert.deepEqual(await p.heard('travel'), [c.id]);
    await load(c.id);
    assert.deepEqual((await p.view()).at, await spawn(p));
    assert.equal((await p.view()).place, c.id);
    assert.deepEqual(await p.heard('travel'), [c.id]);
    await load('map');
    const stand = await p.run((l,id) => l.made.world.towns.find(t => t.id === id)!.stand,c.id);
    assert.deepEqual((await p.view()).at, centre(stand));
  });
  await check('a nearby click walks to the gate, E enters, and walking onto a gate or exit travels exactly once', async () => {
    await p.go({kind:'point',at:{x:t.stand.x+0.5,y:t.stand.y+3.5}});
    await p.level('building');
    await p.sleeps();
    await p.forget();
    const before = await p.view();
    await page.mouse.click(...await p.screen(t.gate.x+1,t.gate.y));
    await wait(150);
    assert((await p.view()).at.y < before.at.y);
    await wait(600);
    assert.deepEqual(await p.heard('travel'), [t.id]);
    const at = (await p.view()).at;
    assert(at.y >= t.gate.y && at.y < t.gate.y + t.gate.h);
    await load(t.id);
    const exit = await p.run(l => l.made.world.exits[0]!);
    await p.go({kind:'point',at:{x:exit.x+0.5,y:exit.y+1.5}});
    await p.sleeps();
    await p.hold('ArrowUp',400);
    assert.deepEqual(await p.heard('travel'), [t.id,'map']);
    await load('map');
    assert.deepEqual((await p.view()).at, centre(t.stand));
    await page.keyboard.press('e');
    assert.deepEqual(await p.heard('travel'), [t.id,'map',t.id]);
    await load(t.id);
    await load('map');
    await p.hold('ArrowUp',500);
    assert.deepEqual(await p.heard('travel'), [t.id,'map',t.id,t.id]);
    await load(t.id);
    assert.deepEqual((await p.view()).at, await spawn(p));
    assert.deepEqual(await p.heard('open'), []);
  });
  await check('a change of place draws with a fade and arrives at the exact agent with the new scene', async () => {
    const key = (await workers(p))[0]!.key;
    await load('map');
    await p.forget();
    await p.run((l,key) => {
      const w = l.generate(l.made.config, 't:Shop');
      l.engine.setScene({ agents: new Map(), places: new Map() });
      l.engine.setWorld(w, {scene:l.made.scene,at:{kind:'agent',key}});
    },key);
    assert.deepEqual((await p.heard('near')).at(-1), {kind:'agent',key});
    assert((await p.frames(300)) >= 4);
    assert.equal(await p.run(l => l.engine.stats().agents), 500);
    await load('map');
  });
  await check('finishing and failing light up the miniature, then the map sleeps again', async () => {
    await p.go({kind:'town',id:t.id});
    await p.sleeps();
    for (const kind of ['finished','failed'] as const) {
      const before = await p.run(l => l.engine.stats().drawn);
      await p.run((l,s:Signal) => l.engine.signal(s),{kind,agent:'Shop/UTG-1/worker',town:t.id});
      await wait(200);
      assert(await p.run(l => l.engine.stats().drawn) > before);
      await p.sleeps();
    }
  });
  await page.close();
}

async function adding() {
  const p = await open('projects=1&tasks=1&agents=1&case=rest&still', () => {
    const original = CanvasRenderingContext2D.prototype.fillText, words: string[] = [];
    Object.assign(globalThis,{words});
    CanvasRenderingContext2D.prototype.fillText = function (...args) { words.push(args[0]); original.apply(this,args); };
  });
  const { page } = p, task = await p.run(l => l.made.world.buildings.find(b => b.kind === 'task')!);
  const words = () => page.evaluate(() => (globalThis as unknown as { words: string[] }).words);
  await check('one Add agent button is visible without hovering and opens the indicated desk', async () => {
    await p.go({ kind: 'building', id: task.id });
    await p.level('building');
    await p.sleeps();
    const cards = await p.run(l => l.engine.stats().cards.filter(c => c.id.startsWith('add:')));
    assert.equal(cards.length, 1);
    const c = cards[0]!, d = task.desks.find(d => !d.agent)!;
    assert.equal(c.id, 'add:' + d.id);
    assert((await words()).includes('Add agent'));
    await page.mouse.click(c.x + c.w/2, c.y + c.h/2);
    assert.deepEqual(await p.heard('open'), [{ kind: 'desk', id: d.id }]);
    await page.mouse.move(1, 1);
    await p.forget();
  });
  await check('hover highlights the free desk, and both a click and E open that desk', async () => {
    const d = task.desks.find(s => !s.agent)!, target = {kind:'desk',id:d.id} as const;
    await p.go({kind:'building',id:task.id});
    await p.level('desk');
    await p.sleeps();
    const before = await page.screenshot();
    const here = await p.screen(d.at.x+1,d.at.y+0.5);
    await page.mouse.move(...here);
    await p.sleeps();
    assert(!before.equals(await page.screenshot()), 'hover has no effect');
    await page.mouse.click(...here);
    await page.mouse.move(1,1);
    await p.sleeps();
    assert.deepEqual((await p.heard('near')).at(-1),target);
    await page.keyboard.press('e');
    assert.deepEqual(await p.heard('open'),[target,target]);
    assert.equal(await p.go({kind:'desk',id:task.desks.find(d=>d.agent)!.id}),false);
  });
  await check('a building grows in place, +14 is written on its sign, shrinkage and removal put us at its door', async () => {
    const update = (n:number) => p.run((l,n:number) => {
      const next = l.invent(1,n,'rest',5,1);
      l.engine.setWorld(next.world,{scene:next.scene});
      return next.world.buildings.find(b=>b.kind==='task')!;
    },n);
    const at = (await p.view()).at;
    const grown = await update(34);
    await p.sleeps();
    assert.equal(grown.desks.length,20);
    const by = { x: grown.doors[0]!.x - task.doors[0]!.x, y: grown.doors[0]!.y - task.doors[0]!.y };
    assert.deepEqual((await p.view()).at, { x: at.x + by.x, y: at.y + by.y }, 'it is not at the same place in the building');
    assert.equal(await p.frames(300),0);
    await p.level('town');
    await p.sleeps();
    assert(await page.evaluate(() => (globalThis as unknown as {words:string[]}).words.some(w=>w.endsWith('+14'))));
    const door = (await update(1)).doors[0]!, outside = {x:door.x+0.5,y:door.y+1.5};
    assert.deepEqual((await p.view()).at,outside);
  });
  await check('when a neighbour grows, closes or opens, the character stays in its building and the picture on it', async () => {
    const seen = () => p.run((l, id) => {
      const v = l.engine.view(), w = l.now(), b = w.buildings.find((b) => b.id === id)!, d = b.doors[0]!, c = v.camera ?? { x: v.at.x, y: v.at.y - 10 / 16 };
      return { door: d, at: [v.at.x - d.x, v.at.y - d.y], camera: [c.x - d.x, c.y - d.y] };
    }, id);
    // One that stands above another in the same column, so that it has to make room for that.
    const id = await p.run((l) => {
      const m = l.invent(1, 20, 'rest', 5, 20), cells = m.world.buildings.filter((b) => b.kind === 'task').sort((a, b) => a.rect.x - b.rect.x || b.rect.y - a.rect.y);
      const k = cells.findIndex((b, i) => i > 0 && cells[i - 1]!.rect.x === b.rect.x && b.rect.y < cells[i - 1]!.rect.y && cells[i - 1]!.rect.y < 0), inner = cells[k - 1]!.id;
      const make = (change: (b: (typeof m.config.buildings)[number]) => (typeof m.config.buildings)[number] | null) => l.generate({ ...m.config, buildings: m.config.buildings.flatMap((b) => (b.id === inner ? change(b) ?? [] : [b])) }, m.world.place);
      const steps = [make((b) => ({ ...b, size: 0 })), make((b) => ({ ...b, size: 3 })), make((b) => ({ ...b, closed: 1 })), make((b) => ({ ...b, size: 1 }))];
      let shown = steps[0]!;
      Object.assign(l, { now: () => shown, next: () => l.engine.setWorld((shown = steps[(steps.indexOf(shown) + 1) % steps.length]!), { scene: m.scene }) });
      l.engine.setWorld(shown, { scene: m.scene, at: { kind: 'building', id: cells[k]!.id } });
      return cells[k]!.id;
    });
    const close = (a: number[], b: number[]) => a.every((n, i) => Math.abs(n - b[i]!) < 0.02);
    for (const free of [false, true]) {
      if (free) { await page.mouse.move(700, 600); await page.mouse.down(); await page.mouse.move(640, 560, { steps: 4 }); await page.mouse.up(); }
      await p.sleeps();
      const doors = new Set<number>();
      for (let i = 0; i < 4; i++) {
        const before = await seen();
        await p.run((l) => l.next());
        await wait(250);
        const after = await seen();
        doors.add(after.door.y);
        assert(close(before.at, after.at) && close(before.camera, after.camera), JSON.stringify([before, after]));
      }
      assert(doors.size > 2, 'it did not have to make room');
    }
  });
  await check('after removal the actual landing tile has routes to every desk, site and exit, even after the last task', async () => {
    // Remove a house with a surviving doorway and then the last house, whose plot is cropped.
    for (const tasks of [5,1]) {
      const result = await p.run((l,n:number) => {
        const m = l.invent(1,n,'rest',5,n), c = m.config;
        const house = m.world.buildings.find(b => b.prefix === (n === 1 ? 'UTG' : 'MIG'))!;
        l.engine.setWorld(m.world,{scene:m.scene,at:{kind:'building',id:house.id}});
        const buildings = c.buildings.map(b => b.id === house.id ? { ...b, closed: 1 } : b);
        const w = l.generate({ ...c, buildings, desks:c.desks.filter(d => d.building !== house.id) },m.world.place);
        l.engine.setWorld(w);
        const from = l.engine.view().at, land = new l.Land(w);
        const goals = [w.spawn, w.vacant!.stand, ...w.exits, ...w.buildings.flatMap(b => [...b.doors, ...b.desks.map(d => d.stand)])];
        const blocked = goals.filter(g => !land.path(from, { x: g.x+0.5, y: g.y+0.5 }));
        const d = house.doors[0]!;
        return { blocked, tasks: w.buildings.filter(b => b.kind === 'task').length, outside:{ x:d.x+0.5,y:d.y+1.5 } };
      },tasks);
      assert.equal(result.tasks, tasks-1);
      assert.deepEqual(result.blocked, []);
      // The others have closed up, so that something else can stand there now.
      assert(far((await p.view()).at, result.outside) < 9, JSON.stringify([await p.view(), result.outside]));
    }
  });
  await check('growth animates with motion enabled', async () => {
    await p.run(l=>l.engine.setWorld(l.made.world,{scene:l.made.scene,at:{kind:'building',id:l.made.world.buildings.find(b=>b.kind==='task')!.id}}));
    await p.run(l=>l.engine.setLook({still:false}));
    await p.run(l => {
      const next = l.invent(1,34,'rest',5,1);
      l.engine.setWorld(next.world,{scene:next.scene});
    });
    assert(await p.frames(500)>=4);
    await p.run(l=>l.engine.setLook({still:true}));
  });
  for (const place of ['map','t:Shop']) await check('vacant site opens by click and E in '+place+', still travel has no fade', async () => {
    await p.forget();
    await p.run((l,id)=>l.travel(id),place);
    await p.sleeps();
    assert.equal(await p.frames(250),0);
    await p.level('desk');
    assert(await p.go({kind:'vacant'}));
    await p.sleeps();
    const sign = await p.run(l=>l.made.world.vacant!.sign);
    const label = await p.run(l => l.engine.stats().cards.find(c => c.id === 'vacant')!);
    assert((await words()).includes(place === 'map' ? 'Add project' : 'Add task'));
    await page.mouse.click(label.x+label.w/2, label.y+label.h/2);
    assert.deepEqual((await p.heard('near')).at(-1),{kind:'vacant'});
    await page.keyboard.press('e');
    await page.mouse.click(...await p.screen(sign.x+0.5,sign.y));
    assert.deepEqual(await p.heard('open'),Array(3).fill({kind:'vacant'}));
  });
  await check('the occupied desk wins an exact tie even when the free desk comes first', async () => {
    const key = await p.run(l=>{
      const w = l.fixture('t:Beacon'), key = w.buildings[0]!.desks[1]!.agent!;
      const a = [...l.made.scene.agents.values()][0]!;
      l.engine.setWorld(w,{scene:{agents:new Map([[key,{...a,key}]]),places:new Map()},at:{kind:'point',at:{x:15.5,y:9.5}}});
      return key;
    });
    assert.deepEqual((await p.heard('near')).at(-1),{kind:'agent',key});
  });
  await check('eight sceneries give distinct pictures by daylight and at night', async () => {
    for (const dark of [false,true]) {
      const seen = new Set<string>();
      for (const scenery of ['meadow','blossom','autumn','pines','coast','snow','desert','marsh']) {
        await p.run((l,a:{dark:boolean;scenery:string})=>{
          l.engine.setLook({dark:a.dark});
          l.engine.setWorld({...l.made.world,scenery:a.scenery},{scene:l.made.scene});
          l.engine.setLevel('town');
        },{dark,scenery});
        await p.sleeps();
        seen.add((await page.screenshot({clip:{x:320,y:160,width:400,height:300}})).toString('base64'));
      }
      assert.equal(seen.size,8);
    }
  });
  await page.close();
}

/** What the page hears about the pointer, for a card of its own. */
async function pointing() {
  const p = await open('projects=2&tasks=5&agents=42&still&hover'), { page } = p, who = await workers(p), one = who[0]!;
  type Told = Over | null;
  const last = async () => (await p.heard('hover')).at(-1) as Told, holds = (o: Told, x: number, y: number) => !!o && x >= o.box.x && y >= o.box.y && x <= o.box.x + o.box.w && y <= o.box.y + o.box.h;
  const large = () => p.run((l) => l.engine.stats().cards.filter((c) => c.large).map((c) => c.id));
  await p.go({ kind: 'building', id: one.building });
  await p.level('building');
  await p.sleeps();
  const at = await p.screen(one.seat.x + 0.5, one.seat.y + 0.3);
  await check('an agent under the pointer is told once with its box, and the engine opens no large card', async () => {
    await page.mouse.move(at[0], at[1]);
    await p.sleeps();
    await page.mouse.move(at[0] + 2, at[1]);
    await p.sleeps();
    const all = await p.heard('hover') as Told[];
    assert.deepEqual(all.at(-1)!.target, { kind: 'agent', key: one.key });
    assert(holds(all.at(-1)!, ...at), JSON.stringify([all.at(-1), at]));
    assert.equal(all.filter((o) => o).length, 1);
    assert.deepEqual(await large(), []);
  });
  await check('its box is told again when the view changes, and one that moved away from under the pointer is gone', async () => {
    const before = (await last())!;
    await p.run((l) => l.engine.setLevel('desk'));
    await p.sleeps();
    const after = await last();
    assert.notDeepEqual(after, before);
    assert(!after || holds(after, ...at));
    await p.level('building');
    await p.go({ kind: 'point', at: await spawn(p) });
    await p.sleeps();
    assert.equal(await last(), null);
    await p.go({ kind: 'building', id: one.building });
    await p.sleeps();
    assert.equal(await last(), null, 'it comes back without the pointer moving');
  });
  await check('hold keeps the mark while the pointer is on the card of the page', async () => {
    await page.mouse.move(at[0], at[1]);
    await p.sleeps();
    assert.equal((await last())!.target.kind, 'agent');
    await page.evaluate(() => document.querySelector('canvas')!.dispatchEvent(new PointerEvent('pointerleave')));
    assert.equal(await last(), null);
    await p.sleeps();
    const clip = { x: at[0] - 60, y: at[1] - 60, width: 120, height: 120 }, plain = await page.screenshot({ clip });
    await p.run((l, k: string) => l.engine.hold(k), one.key);
    await p.sleeps();
    assert.deepEqual(await large(), []);
    const marked = await page.screenshot({ clip });
    assert(!marked.equals(plain), 'no mark');
    await p.run((l) => l.engine.hold(null));
    await p.sleeps();
    assert(plain.equals(await page.screenshot({ clip })), 'the mark stays');
  });
  await check('nothing is under the pointer while one drags', async () => {
    await page.mouse.move(at[0], at[1]);
    await p.sleeps();
    assert(await last());
    await page.mouse.down();
    await page.mouse.move(at[0] + 30, at[1] + 30, { steps: 4 });
    assert.equal(await last(), null);
    await page.mouse.up();
    await p.sleeps();
    assert.equal(await last(), null);
  });
  for (const place of ['town', 'map'] as const) await check(place === 'town' ? 'a building in the overview' : 'a town on the map', async () => {
    if (place === 'map') await p.run((l) => l.travel('map'));
    await p.go({ kind: 'point', at: await spawn(p) });
    await p.level(place);
    await p.run((l) => l.engine.setLevel('town'));
    await p.sleeps();
    const cards = await p.run((l) => l.engine.stats().cards), c = cards.find((c) => c.id.startsWith(place === 'map' ? 't:' : 'b:') && c.x > 4 && c.y > 4 && c.x + c.w < 1436 && c.y + c.h < 896)!;
    const mid = [c.x + c.w / 2, c.y + c.h / 2] as const;
    await page.mouse.move(...mid);
    await p.sleeps();
    const told = (await last())!;
    assert.deepEqual(told.target, { kind: place === 'map' ? 'town' : 'building', id: c.id });
    assert(holds(told, ...mid) && told.box.w > c.w && told.box.h > c.h, JSON.stringify([told, c]));
    assert((await large()).every((id) => id !== c.id));
  });
  await page.close();
}

const parts = { travel, adding, walking, looking, reading, living, trouble, without, pointing }, wanted = process.argv.slice(2);
await Promise.all(Object.entries(parts).map(([name, part]) => (!wanted.length || wanted.includes(name) ? part() : undefined)));
await browser.close();
lab.close();
if (errors.length) { failed++; console.log(`FAIL  no errors in the console\n      ${[...new Set(errors)].join('\n      ')}`); }
console.log(`${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
