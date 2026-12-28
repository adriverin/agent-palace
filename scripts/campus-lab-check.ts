// Plays with the engine in Chrome and checks what it does: node scripts/campus-lab-check.ts
// Invented agents on a page of its own. The pages run side by side, which takes about half a minute.
import assert from 'node:assert/strict';
import { chromium, type Page } from 'playwright-core';
import type { Engine, Signal, Target, Viewpoint } from '../packages/campus/src/engine/types.ts';
import { openLab } from './campus-lab.ts';
import type { Made } from './campus-lab-scene.ts';

interface Lab { engine: Engine; made: Made; heard: string[]; invent(projects: number, agents: number, kind: 'rest', seed?: number): Made; step(n: number): void; close(): void }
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
    level: (level: string) => run((l, a: 'room') => l.engine.setLevel(a), level),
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
  try { await f(); passed++; console.log(`pass  ${what}`); } catch (e) { failed++; console.log(`FAIL  ${what}\n      ${(e as Error).message.split('\n').slice(0, 6).join('\n      ')}`); }
}
const workers = (p: P) => p.run((l) => l.made.world.buildings.filter((b) => b.project).flatMap((b) => b.rooms.filter((r) => r.kind === 'task').flatMap((r) => r.desks.filter((d) => d.agent).map((d) => ({ key: d.agent!, room: r.id, building: b.id, seat: d.seat, stand: d.stand })))));
const spawn = (p: P) => p.run((l) => ({ x: l.made.world.spawn.x + 0.5, y: l.made.world.spawn.y + 0.5 }));

async function walking() {
  const p = await open('projects=5&agents=42&case=rest'), start = await spawn(p), who = await workers(p);
  await check('a key walks, Shift runs, and it says where it came to rest', async () => {
    const a = await p.view();
    await p.hold('KeyD', 500);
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
    const inside = async () => (await p.heard('where')).at(-1)?.room;
    assert.equal(await inside(), w.room);
    await p.page.keyboard.down('Shift');
    await p.hold('KeyW', 900);
    const a = await p.view();
    await p.page.keyboard.down('KeyW');
    await p.hold('KeyD', 350);
    const b = await p.view();
    await p.hold('KeyA', 350);
    const c = await p.view();
    await p.page.keyboard.up('KeyW');
    await p.page.keyboard.up('Shift');
    assert(Math.abs(b.at.x - a.at.x) + Math.abs(c.at.x - b.at.x) > 1, 'it does not slide');
    assert(Math.abs(c.at.y - a.at.y) < 3, 'it went through the wall');
  });
  await check('a walk leads to the agent, which is then near, and E and Enter open it', async () => {
    const w = who.at(-1)!;
    await p.go({ kind: 'point', at: start });
    await wait(500);
    await p.forget();
    assert.equal(await p.go({ kind: 'agent', key: w.key }, 'walk'), true);
    await wait(300);
    assert(far((await p.view()).at, start) > 0.5, 'it does not walk');
    await p.page.waitForFunction((k) => (globalThis as unknown as { lab: Lab }).lab.heard.includes(`near ${JSON.stringify(k)}`), w.key, { timeout: 6000 });
    await p.page.keyboard.press('e');
    await p.page.keyboard.press('Enter');
    assert.deepEqual(await p.heard('open'), [{ kind: 'agent', key: w.key }, { kind: 'agent', key: w.key }]);
  });
  await check('a click on an agent goes there and opens it, a click on the floor only goes there', async () => {
    const w = who.at(-1)!, other = who.find((o) => o.room === w.room && o.key !== w.key && far(o.seat, w.seat) < 9) ?? w;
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
    await p.page.mouse.click(...await p.screen(start.x + 4, start.y));
    await wait(1200);
    assert(far((await p.view()).at, { x: start.x + 4, y: start.y }) < 0.2, JSON.stringify(await p.view()));
    assert.deepEqual(await p.heard('open'), []);
  });
  await check('a walk to a room ends where a jump does: in it and beside nobody, so that E opens nobody', async () => {
    const rooms = [...new Set(who.map((w) => w.room))], ends: Viewpoint['at'][] = [];
    const arrived = async (id: string, at?: Viewpoint['at']) => {
      await p.page.waitForFunction((id) => (globalThis as unknown as { lab: Lab }).lab.heard.filter((s) => s.startsWith('where ')).at(-1)?.includes(`"room":${JSON.stringify(id)}`), id, { timeout: 6000 });
      if (at) await p.page.waitForFunction((at) => { const v = (globalThis as unknown as { lab: Lab }).lab.engine.view().at; return v.x === at.x && v.y === at.y; }, at, { timeout: 6000 });
      assert.equal((await p.heard('near')).at(-1) ?? null, null, `beside somebody in ${id}`);
    };
    for (const id of rooms) {
      await p.go({ kind: 'point', at: start });
      await wait(250);
      await p.forget();
      await p.go({ kind: 'room', id });
      await arrived(id);
      ends.push((await p.view()).at);
    }
    // A walk takes seconds, so only a few of them.
    for (const i of [0, rooms.length >> 1, rooms.length - 1]) {
      await p.go({ kind: 'point', at: start });
      await wait(250);
      await p.forget();
      assert.equal(await p.go({ kind: 'room', id: rooms[i]! }, 'walk'), true);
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
  const p = await open('projects=8&agents=80&case=rest'), start = await spawn(p), { page } = p;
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
    for (const level of ['campus', 'building', 'desk', 'room']) { await p.level(level); await wait(350); assert.equal((await p.heard('where')).at(-1).level, level); }
  });
  await check('a click on a roof opens the building, a double click comes closer', async () => {
    await p.go({ kind: 'point', at: start });
    await wait(300);
    await p.level('campus');
    await wait(900);
    await p.forget();
    const spots = await p.run((l) => l.made.world.buildings.filter((b) => b.project).map((b) => ({ id: b.id, x: b.landmarkAt.x + b.landmarkAt.w / 2, y: b.landmarkAt.y + b.landmarkAt.h - 0.5 })));
    const view = await p.view(), mid = await p.run((l) => ({ x: l.made.world.bounds.x + l.made.world.bounds.w / 2, y: l.made.world.bounds.y + l.made.world.bounds.h / 2 }));
    // From here all of the land is in view, with its middle in the middle, if the zoom is the least one.
    await page.mouse.click(720 + (spots[0]!.x - mid.x) * 16 * view.zoom, 450 + (spots[0]!.y - mid.y) * 16 * view.zoom);
    await wait(200);
    assert.deepEqual((await p.heard('open'))[0], { kind: 'building', id: spots[0]!.id });
    await wait(800);
    await p.level('campus');
    await wait(900);
    await page.mouse.dblclick(720, 700);
    await wait(700);
    assert.equal((await p.heard('where')).at(-1).level, 'building');
  });
  await check('columns at the sides: the character stays in the middle of what is left', async () => {
    await p.go({ kind: 'point', at: start });
    await p.level('room');
    await p.run((l) => l.engine.setInsets({ left: 400, right: 0, top: 0, bottom: 0 }));
    await wait(1200);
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
  const p = await open('projects=30&agents=500'), { page } = p;
  type Box = { x: number; y: number; w: number; h: number };
  const cards = () => p.run((l) => l.engine.stats().cards), meet = (a: Box, b: Box) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  await p.level('campus');
  await wait(1200);
  await check('from afar every building has its card, and roofs and landmarks stay in sight', async () => {
    const all = await cards(), z = (await p.view()).zoom, { mid, ids, rects, roofs, marks } = await p.run((l) => { const { bounds: b, buildings } = l.made.world; return { mid: { x: b.x + b.w / 2, y: b.y + b.h / 2 }, ids: buildings.map((b) => b.id), rects: buildings.map((b) => b.rect), roofs: buildings.map((b) => b.roofs ?? [b.rect]), marks: buildings.map((b) => b.landmarkAt) }; });
    assert.equal(all.length, roofs.length);
    const at = (r: Box) => ({ x: 720 + (r.x - mid.x) * 16 * z, y: 450 + (r.y - mid.y) * 16 * z, w: r.w * 16 * z, h: r.h * 16 * z }), hidden = (r: Box) => all.reduce((n, c) => n + meet(c, r), 0) / (r.w * r.h);
    const roof = roofs.map((l) => { const parts = l.map(at); return parts.reduce((n, r) => n + hidden(r) * r.w * r.h, 0) / parts.reduce((n, r) => n + r.w * r.h, 0); });
    assert(Math.max(...roof) < 0.2, `up to ${Math.max(...roof)} of a roof is covered`);
    assert.equal(marks.map(at).filter((m) => hidden(m) > 0.3).length, 0, 'landmarks are covered');
    const gap = (a: Box, b: Box) => Math.hypot(Math.max(a.x - b.x - b.w, 0, b.x - a.x - a.w), Math.max(a.y - b.y - b.h, 0, b.y - a.y - a.h));
    for (const c of all) { const own = gap(c, at(rects[ids.indexOf(c.id)]!)); assert(rects.every((r) => gap(c, at(r)) > own - 6), `the card of ${c.id} stands at another building`); }
  });
  await check('the pointer opens the whole card of a building, which stays until the pointer leaves', async () => {
    const small = (await cards()).filter((c) => !c.large).slice(0, 8);
    for (const c of small) {
      await page.mouse.move(c.x + c.w - 6, c.y + c.h / 2);
      for (let i = 0; i < 4; i++) { await wait(60); assert.deepEqual((await cards()).filter((o) => o.large).map((o) => o.id), [c.id]); }
    }
    await page.mouse.move(3, 3);
    await wait(150);
    assert.deepEqual((await cards()).filter((o) => o.large), []);
    await page.mouse.move(3, 4);
  });
  await check('the large card of whoever one stands by covers neither the user nor somebody else who waits', async () => {
    const waits = await p.run((l) => [...l.made.scene.agents.values()].filter((a) => a.needs).map((a) => a.key)), who = await workers(p), rooms = new Set(who.filter((w) => waits.includes(w.key)).map((w) => w.room)), some = who.filter((w) => rooms.has(w.room)).slice(0, 24);
    let over = 0;
    for (const w of some) {
      await p.go({ kind: 'agent', key: w.key });
      await p.level('room');
      await wait(260);
      const v = await p.view(), z = v.zoom, large = (await cards()).filter((c) => c.large);
      assert.deepEqual(large.map((c) => c.id), [`a:${w.key}`]);
      const [x, y] = [720, 450];
      assert.equal(meet(large[0]!, { x: x - 7 * z, y: y - 14 * z, w: 14 * z, h: 24 * z }), 0, `it covers the user beside ${w.key}`);
      for (const o of who) if (o.key !== w.key && waits.includes(o.key)) { const [sx, sy] = [x + (o.seat.x + 0.5 - v.at.x) * 16 * z, y + ((o.seat.y - v.at.y) * 16 + 10) * z]; if (meet(large[0]!, { x: sx - 8 * z, y: sy - 22 * z, w: 16 * z, h: 30 * z }) > 40) over++; }
    }
    assert(over <= 2, `${over} of ${some.length} cover somebody who waits`);
  });
  await page.close();
}

async function living() {
  const p = await open('projects=6&agents=60'), who = await workers(p), { page } = p;
  const working = await p.run((l) => [...l.made.scene.agents.values()].filter((a) => a.mood === 'work' && a.role === 'worker').map((a) => a.key)), one = who.find((w) => working.includes(w.key))!, mate = who.find((w) => w.room === one.room && w.key !== one.key) ?? who.find((w) => w.key !== one.key)!;
  await p.go({ kind: 'agent', key: one.key });
  await wait(700);
  await check('agents at work move a few times a second, not at every frame', async () => { const n = await p.frames(2000); assert(n >= 5 && n <= 12, `${n} frames in two seconds`); });
  for (const s of [{ kind: 'delegate', from: mate.key, to: one.key }, { kind: 'finished', agent: one.key }, { kind: 'failed', agent: one.key }, { kind: 'arrived', agent: mate.key }] as Signal[]) await check(`the signal "${s.kind}" is shown and is over soon`, async () => {
    await wait(500);
    await p.run((l, a: Signal) => l.engine.signal(a), s);
    const n = await p.frames(400);
    assert(n >= 5 && n <= 12, `${n} frames in 0.4 s, and 20 a second are meant`);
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
    assert(m >= 6 && m <= 15, `${m} frames in half a second of standing`);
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
    const many = await p.run((l) => { const next = l.invent(7, 70, 'rest'); l.engine.setWorld(next.world); l.engine.setScene(next.scene); return next.world.buildings.flatMap((b) => b.rooms).flatMap((r) => r.desks).filter((d) => d.agent && next.scene.agents.has(d.agent)).length; });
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
  const p = await open('projects=6&agents=60&still'), { page } = p, start = await spawn(p);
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
await Promise.all([walking(), looking(), reading(), living(), trouble(), without()]);
await browser.close();
lab.close();
if (errors.length) { failed++; console.log(`FAIL  no errors in the console\n      ${[...new Set(errors)].join('\n      ')}`); }
console.log(`${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
