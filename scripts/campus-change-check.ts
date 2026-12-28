// What happens on the campus while one is on the way and somebody else changes it: node scripts/campus-change-check.ts
// In Chrome, on the page of the lab, with worlds that are made here. Takes about half a minute.
import assert from 'node:assert/strict';
import { chromium, type Page } from 'playwright-core';
import type { Engine, Target } from '../packages/campus/src/engine/types.ts';
import { Land } from '../packages/campus/src/engine/walk.ts';
import { allocate, generate, type CampusConfig, type Desk, type Point, type World } from '../packages/campus/src/world/index.ts';
import { openLab } from './campus-lab.ts';
import { invent } from './campus-lab-scene.ts';

const lab = await openLab(), browser = await chromium.launch({ channel: 'chrome' }), wait = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
let failed = 0;
const errors: string[] = [];
interface Page_ { lab: { engine: Engine; heard: string[] }; worlds: Record<string, World>; uploads: number }
async function open(projects: number, agents: number, more = ''): Promise<{ page: Page; config: CampusConfig; world: World }> {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('pageerror', (e) => errors.push(e.message));
  // Counts what is sent to the graphics card to stay there: the ground.
  await page.addInitScript(() => {
    const g = globalThis as unknown as Page_, send = WebGL2RenderingContext.prototype.bufferData as (...a: unknown[]) => void;
    g.uploads = 0;
    WebGL2RenderingContext.prototype.bufferData = function (this: WebGL2RenderingContext, ...a: unknown[]) { if (a[2] === this.STATIC_DRAW) g.uploads++; send.apply(this, a); } as typeof WebGL2RenderingContext.prototype.bufferData;
  });
  await page.goto(`${lab.url}?light&case=rest&projects=${projects}&agents=${agents}${more}`);
  await page.waitForFunction(() => 'lab' in globalThis);
  await page.evaluate(() => document.documentElement.classList.add('bare'));
  const { config, world } = invent(projects, agents, 'rest');
  return { page, config, world };
}
/** Brings a world into the page, where `change` can use it. The lists of tiles go along as text. */
const bring = async (page: Page, name: string, w: World) => page.evaluate(([name, w, ground, solid]) => {
  const g = globalThis as unknown as Page_, tiles = (s: string) => Uint8Array.from(s, (c) => Number(c));
  (g.worlds ??= {})[name] = { ...w, ground: tiles(ground), solid: tiles(solid) };
}, [name, { ...w, ground: null, solid: null } as unknown as World, w.ground.join(''), w.solid.join('')] as const);
const change = (page: Page, name: string) => page.evaluate((name) => { const g = globalThis as unknown as Page_; g.lab.engine.setWorld(g.worlds[name]!); }, name);
const go = (page: Page, t: Target, how: 'walk' | 'jump') => page.evaluate(([t, how]) => (globalThis as unknown as Page_).lab.engine.goTo(t, how), [t, how] as const);
const at = (page: Page) => page.evaluate(() => (globalThis as unknown as Page_).lab.engine.view().at);
const near = async (page: Page) => page.evaluate(() => (globalThis as unknown as Page_).lab.heard.filter((s) => s.startsWith('near ')).at(-1)?.slice(5));
const far = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
/** Waits until nobody walks any more. */
async function rest(page: Page): Promise<Point> {
  for (let last = await at(page), n = 0; n < 60; n++) { await wait(150); const now = await at(page); if (far(now, last) < 1e-6) return now; last = now; }
  throw new Error('it never comes to rest');
}
async function check(what: string, f: () => Promise<void>) {
  try { await f(); console.log(`ok   ${what}`); } catch (e) { failed++; console.log(`FAIL ${what}\n       ${(e as Error).message.split('\n').slice(0, 6).join('\n       ')}`); }
}
const desks = (w: World) => w.buildings.filter((b) => b.kind === 'task').flatMap((b) => b.desks.map((d, spot) => ({ ...d, building: b.id, spot })));
const stand = (d: Desk): Point => ({ x: d.stand.x + 0.5, y: d.stand.y + 0.5 });
/** The same town with one agent more, or the same agent elsewhere, at a free desk. */
const seated = (c: CampusConfig, agent: string, { building, spot }: { building: string; spot: number }): CampusConfig =>
  ({ ...c, desks: [...c.desks.filter((d) => d.agent !== agent), { building, spot, agent }] });

async function walks() {
  const { page, config, world } = await open(5, 42), all = desks(world), begin = { x: world.spawn.x + 0.5, y: world.spawn.y + 0.5 };
  const [goal] = all.filter((d) => d.agent).sort((a, b) => far(stand(b), begin) - far(stand(a), begin)), others = all.filter((d) => !d.agent && d.building !== goal!.building), who: Target = { kind: 'agent', key: goal!.agent! };
  /** From where one begins, on the way, and then the world changes. */
  const midway = async (to: Target, name: string) => {
    await change(page, 'first');
    await page.evaluate(() => { const { lab } = globalThis as unknown as Page_; lab.heard.splice(0); });
    await go(page, { kind: 'point', at: begin }, 'jump');
    await wait(500);
    assert(await go(page, to, 'walk'));
    await wait(500);
    const now = await at(page);
    assert(far(now, begin) > 2, 'nobody has set out');
    await change(page, name);
    return now;
  };
  await bring(page, 'first', world);

  await check('somebody else sits down, and one walks on', async () => {
    await bring(page, 'more', generate(seated(config, 'claude/new', others[0]!), world.place));
    const now = await midway(who, 'more');
    assert(far(now, stand(goal!)) > 3, 'one was there already');
    assert(far(await rest(page), stand(goal!)) < 0.01, 'one stopped on the way');
    assert.equal(await near(page), JSON.stringify(who));
  });
  await check('something is built across the way, and one walks around it', async () => {
    // A block of 5 × 5 tiles in the second half of the way, not in the building at its end, and so that there is still a way around.
    const l = new Land(world), way = l.path(begin, stand(goal!))!, all = [begin, ...way], { bounds: b } = world, total = all.reduce((n, p, i) => n + (i ? far(p, all[i - 1]!) : 0), 0);
    let blocked: World | undefined;
    for (const [i, p] of way.entries()) for (let k = 0; k < 1 && !blocked; k += 0.05) {
      const from = all[i]!, c = { x: from.x + (p.x - from.x) * k, y: from.y + (p.y - from.y) * k }, solid = world.solid.slice();
      if (far(c, begin) < total * 0.45 || far(c, stand(goal!)) < 6) continue;
      for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) solid[(Math.floor(c.y) + y - b.y) * b.w + Math.floor(c.x) + x - b.x] = 1;
      const w = { ...world, solid }, now = new Land(w);
      if (now.path(begin, stand(goal!)) && !now.clear(begin, way)) blocked = w;
    }
    assert(blocked, 'no place for a wall');
    await bring(page, 'wall', blocked);
    await midway(who, 'wall');
    const after = new Land(blocked), seen: Point[] = [];
    for (let n = 0; n < 50; n++) { seen.push(await at(page)); await wait(40); }
    assert(seen.every((p) => after.free(p.x, p.y)), 'one went through the wall');
    assert(far(await rest(page), stand(goal!)) < 0.01, 'one stopped on the way');
  });
  await check('whom one walks to gets another desk, and one follows', async () => {
    const other = others.at(-1)!;
    await bring(page, 'moved', generate(seated(config, goal!.agent!, other), world.place));
    await midway(who, 'moved');
    assert(far(await rest(page), stand(other)) < 0.01, 'one went to the old desk, or stopped');
  });
  await check('when the agent leaves, the character stops instead of going to a stranger', async () => {
    await bring(page, 'gone', generate({ ...config, desks: config.desks.filter((d) => d.agent !== goal!.agent) }, world.place));
    await midway(who, 'gone');
    const stopped = await at(page);
    assert(far(stopped, stand(goal!)) > 3);
    assert.deepEqual(await rest(page), stopped);
    assert.equal(await go(page, who, 'jump'), false);
  });
  await check('a jump lands where it leads to by then', async () => {
    await change(page, 'first');
    await page.evaluate((t) => { const { lab, worlds } = globalThis as unknown as Page_; lab.engine.goTo(t, 'jump'); lab.engine.setWorld(worlds.moved!); }, who);
    await wait(600);
    assert(far(await at(page), stand(others.at(-1)!)) < 0.01, 'one landed at the old desk');
  });
  await check('E opens by its letter, and W A S D walk by their place', async () => {
    await change(page, 'first');
    await go(page, who, 'jump');
    await wait(600);
    const press = (key: string, code: string, ms = 0) => page.evaluate(async ([key, code, ms]) => {
      const { lab } = globalThis as unknown as Page_, from = lab.engine.view().at, send = (type: string) => dispatchEvent(new KeyboardEvent(type, { key, code, bubbles: true, cancelable: true }));
      lab.heard.splice(0);
      send('keydown');
      await new Promise((ok) => setTimeout(ok, ms));
      send('keyup');
      const to = lab.engine.view().at;
      return { opened: lab.heard.filter((s) => s.startsWith('open ')).length, x: Math.sign(Math.round((to.x - from.x) * 10)), y: Math.sign(Math.round((to.y - from.y) * 10)) };
    }, [key, code, ms] as const);
    for (const [layout, key, code] of [['QWERTY', 'e', 'KeyE'], ['Caps Lock', 'E', 'KeyE'], ['Dvorak', 'e', 'KeyD'], ['Colemak', 'e', 'KeyK'], ['Russian', 'у', 'KeyE'], ['Greek', 'ε', 'KeyE']] as const) assert.equal((await press(key, code)).opened, 1, `E on ${layout}`);
    for (const [layout, key, code] of [['Dvorak', '.', 'KeyE'], ['Colemak', 'f', 'KeyE'], ['Russian', 'в', 'KeyD']] as const) assert.equal((await press(key, code)).opened, 0, `what lies there on ${layout}`);
    await go(page, { kind: 'point', at: begin }, 'jump');
    await wait(600);
    for (const [key, code, x, y] of [['z', 'KeyW', 0, -1], ['q', 'KeyA', -1, 0], ['s', 'KeyS', 0, 1], ['d', 'KeyD', 1, 0], ['ц', 'KeyW', 0, -1], [',', 'KeyW', 0, -1]] as const) { const p = await press(key, code, 250); assert.deepEqual([p.x, p.y], [x, y], `${key} at the place of ${code}`); }
  });
  await page.close();
}

async function looks() {
  // Without motion, so that two pictures of the same are the same.
  const { page, config, world } = await open(5, 42, '&still'), picture = async (level: 'town' | 'building' | 'desk') => { await page.evaluate((l) => (globalThis as unknown as Page_).lab.engine.setLevel(l), level); await wait(400); return page.screenshot(); };
  const { project } = config.towns.find((t) => t.id === world.place)!;
  const town = allocate(config, {
    projects: config.towns.map(({ project: name }) => ({ name, createdAt: 1 })),
    tasks: [...config.buildings.filter((b) => b.prefix).map(({ town, prefix, name }) =>
      ({ project: config.towns.find((t) => t.id === town)!.project, prefix, name, createdAt: 1 })),
      { project, prefix: 'NEW', name: 'New', createdAt: 2 }],
    agents: [...config.desks.flatMap((d) => {
      const b = config.buildings.find((x) => x.id === d.building)!;
      return d.agent ? [{ key: d.agent, project: config.towns.find((t) => t.id === b.town)?.project ?? null, prefix: b.prefix, createdAt: 1, busy: false }] : [];
    }), { key: 'claude/new', project, prefix: 'NEW', createdAt: 2, busy: false }],
  });
  await bring(page, 'first', world);
  await bring(page, 'larger', generate(town, world.place));
  await bring(page, 'other', invent(2, 8, 'rest').world);
  await check('after a change the campus looks as if it had always been like that', async () => {
    const seen = async (before: string) => {
      await change(page, before);
      await change(page, 'larger');
      await go(page, { kind: 'agent', key: 'claude/new' }, 'jump');
      return [await picture('town'), await picture('building'), await picture('desk')];
    };
    const [a, b] = [await seen('first'), await seen('other')];
    a.forEach((p, i) => assert(p.equals(b[i]!), `the picture of the ${['town', 'building', 'desk'][i]} is another one`));
  });
  await page.close();
}

async function costs() {
  const { page, config, world } = await open(30, 420), free = desks(world).filter((d) => !d.agent);
  await bring(page, 'first', world);
  await bring(page, 'more', generate(seated(config, 'claude/new', free[0]!), world.place));
  const time = (names: string[]) => page.evaluate(async (names) => {
    const g = globalThis as unknown as Page_, took: number[] = [], sent = g.uploads;
    for (let i = 0; i < 12; i++) { const t = performance.now(); g.lab.engine.setWorld(g.worlds[names[i % names.length]!]!); took.push(performance.now() - t); await new Promise(requestAnimationFrame); }
    return { ms: took.slice(2).sort((a, b) => a - b)[5]!, sent: g.uploads - sent };
  }, names);
  await check('in a campus with 30 projects, somebody who sits down costs far less than a frame, and the ground stays on the card', async () => {
    const { ms, sent } = await time(['more', 'first']);
    console.log(`     ${ms.toFixed(1)} ms for ${world.bounds.w} × ${world.bounds.h} tiles`);
    assert.equal(sent, 0, 'the ground was sent again');
    assert(ms < 8, `${ms} ms`);
  });
  await page.close();
}
await Promise.all([walks(), looks()]);
// By itself, because it is measured.
await costs();
await check('no errors in the browser', async () => assert.deepEqual(errors, []));
await browser.close();
lab.close();
console.log(failed ? `${failed} failed` : 'All passed');
process.exitCode = failed ? 1 : 0;
