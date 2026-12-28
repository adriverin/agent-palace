// Measures the campus against the targets in docs/campus-design.md: node scripts/campus-bench.ts
// It takes a little more than a minute and starts a Chrome of its own. Nothing else heavy should run at the same time.
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { build } from 'esbuild';
import { chromium, type Page } from 'playwright-core';
import { openLab } from './campus-lab.ts';

const root = path.resolve(import.meta.dirname, '..'), rows: { what: string; value: string; target: string; ok: boolean | null }[] = [];
const say = (what: string, value: string, target: string, ok: boolean | null) => { rows.push({ what, value, target, ok }); console.log(`${ok === null ? 'info' : ok ? 'pass' : 'FAIL'}  ${what}: ${value}${target ? `  (target: ${target})` : ''}`); };

// Size: what the page fetches when the campus is opened the first time, the engine and the generator together.
const bundle = await build({ stdin: { contents: `export { createEngine } from './packages/campus/src/engine/index.ts'; export { generate } from './packages/campus/src/world/index.ts';`, resolveDir: root, loader: 'ts' }, bundle: true, minify: true, format: 'esm', target: 'es2024', write: false });
say('Size of the engine and the generator', `${Math.round(bundle.outputFiles[0]!.contents.length / 1000)} kB`, 'campus.js under 700 kB', bundle.outputFiles[0]!.contents.length < 700_000);

const lab = await openLab(), browser = await chromium.launch({ channel: 'chrome', args: ['--enable-precise-memory-info', '--js-flags=--expose-gc'] });
const cdp = await browser.newBrowserCDPSession(), wait = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
type G = { lab: { engine: import('../packages/campus/src/engine/types.ts').Engine; readyMs: number; made: import('./campus-lab-scene.ts').Made; step(n: number): void; open(): Promise<void>; close(): void } };
const large = 'projects=30&agents=500&light';
async function open(query: string): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  await page.goto(lab.url + (query && `?${query}`));
  await page.waitForFunction(() => 'lab' in globalThis, null, { timeout: 20000 });
  await page.evaluate(() => document.documentElement.classList.add('bare'));
  return page;
}
/** The time that the page and the graphics process used, in percent of one core. */
async function load(ms: number): Promise<number> {
  const all: number[] = [];
  for (let i = 0; i < 3; i++) all.push(await once(ms / 3));
  return all.sort((a, b) => a - b)[1]!;
}
/** Other programs on this Mac disturb it, so the middle one of three counts. */
async function once(ms: number): Promise<number> {
  const used = async () => (await cdp.send('SystemInfo.getProcessInfo')).processInfo.filter((p) => p.type !== 'browser').reduce((s, p) => s + p.cpuTime, 0);
  const from = await used(), began = performance.now();
  await wait(ms);
  return ((await used() - from) / ((performance.now() - began) / 1000)) * 100;
}

const blank = await browser.newPage();
await wait(700);
say('An empty page, for comparison', `${(await load(1500)).toFixed(1)} % of one core`, '', null);
await blank.close();
// The first page also starts the graphics process, which would count against the first campus.
await (await open('projects=1&agents=3&light')).close();
const page = await open(large);
const ready = await page.evaluate(async () => { const l = (globalThis as unknown as G).lab, all: number[] = [l.readyMs]; for (let i = 0; i < 4; i++) { l.close(); await l.open(); all.push(l.readyMs); } return all.sort((a, b) => a - b); });
say('Ready, 500 agents in 30 projects', `${Math.round(ready[2]!)} ms, at most ${Math.round(ready[4]!)} ms`, 'under 500 ms', ready[4]! < 500);

/** Walks to and fro with the keys while a few agents change every second, and measures every frame. */
async function walk(on: Page, level: string, what: string, frames = 240, strict = true) {
  await on.evaluate((level) => { const l = (globalThis as unknown as G).lab, b = l.made.world.buildings.find((b) => b.project)!; l.engine.goTo({ kind: 'building', id: b.id }, 'jump'); setTimeout(() => l.engine.setLevel(level as 'room'), 350); }, level);
  await wait(1300);
  const measured = on.evaluate(async (frames) => {
    const l = (globalThis as unknown as G).lab, gaps: number[] = [], own: number[] = [];
    let last = 0;
    for (let i = 0; i < frames; i++) {
      const t = await new Promise<number>(requestAnimationFrame);
      if (last) gaps.push(t - last);
      last = t;
      if (i % 20 === 10) l.step(4);
      if (i % 10 === 0) own.push(l.engine.stats().frameMs);
    }
    gaps.sort((a, b) => a - b);
    return { fps: 1000 / (gaps.reduce((a, b) => a + b, 0) / gaps.length), late: gaps.filter((g) => g > 25).length, own: Math.max(...own.slice(3)), drawn: l.engine.stats().drawn };
  }, frames);
  for (const key of ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp']) { await on.keyboard.down(key); await wait(frames * 3.75); await on.keyboard.up(key); }
  const m = await measured;
  say(`Walking, ${what}`, `${m.fps.toFixed(0)} frames a second, ${m.late} of ${frames} late, ${m.own.toFixed(1)} ms of our own work, ${m.drawn} rectangles`, strict ? '60 and under 8 ms' : '', strict ? m.fps > 57 && m.own < 8 : null);
}
for (const level of ['room', 'building', 'campus']) await walk(page, level, `${level} level`);

async function idle(what: string, on: Page, level: string, target: number) {
  await on.evaluate((level) => {
    const l = (globalThis as unknown as G).lab, r = l.made.world.buildings.flatMap((b) => b.rooms).filter((r) => r.kind === 'task').sort((a, b) => b.desks.filter((d) => d.agent).length - a.desks.filter((d) => d.agent).length)[0]!;
    l.engine.goTo({ kind: 'room', id: r.id }, 'jump');
    setTimeout(() => l.engine.setLevel(level as 'room'), 350);
  }, level);
  await wait(1800);
  const used = await load(4500), asleep = await on.evaluate(() => (globalThis as unknown as G).lab.engine.stats().sleeping);
  say(what, `${used.toFixed(1)} % of one core${asleep ? ', asleep' : ''}`, `under ${target} %`, used < target);
  return asleep;
}
await idle('Nobody moves, agents work, room level', page, 'room', 3);
// Far more than happens in real work: somebody in the room finishes every second.
await page.evaluate(() => {
  const l = (globalThis as unknown as G).lab, all = l.made.world.buildings.flatMap((b) => b.rooms).filter((r) => r.kind === 'task').map((r) => r.desks.flatMap((d) => d.agent ?? [])).sort((a, b) => b.length - a.length)[0]!;
  let i = 0;
  (globalThis as unknown as { party: number }).party = window.setInterval(() => l.engine.signal({ kind: 'finished', agent: all[i++ % all.length]! }), 1000);
});
await idle('The same, and somebody finishes every second', page, 'room', 10);
await page.evaluate(() => clearInterval((globalThis as unknown as { party: number }).party));
await idle('Nobody moves, agents work, building level', page, 'building', 3);
await idle('Nobody moves, agents work, campus level', page, 'campus', 3);
await page.close();
const resting = await open('projects=30&agents=500&case=rest&light');
await idle('All rest', resting, 'room', 0.5);

// Fifty times to the dashboard and back.
const heap = async () => resting.evaluate(async () => { for (let i = 0; i < 3; i++) { (globalThis as unknown as { gc(): void }).gc(); await new Promise((ok) => setTimeout(ok, 60)); } return (performance as unknown as { memory: { usedJSHeapSize: number } }).memory.usedJSHeapSize / 1e6; });
const gpuPid = (await cdp.send('SystemInfo.getProcessInfo')).processInfo.find((p) => p.type === 'GPU')?.id, gpu = () => (gpuPid ? Number(execFileSync('ps', ['-o', 'rss=', '-p', String(gpuPid)]).toString()) / 1000 : 0);
const again = (n: number) => resting.evaluate(async (n) => { const l = (globalThis as unknown as G).lab; for (let i = 0; i < n; i++) { l.close(); await l.open(); } }, n);
await again(5);
const before = await heap(), gpuBefore = gpu();
await again(50);
const after = await heap(), gpuAfter = gpu(), left = await resting.evaluate(() => document.querySelectorAll('canvas').length);
say('Memory after 50 switches', `${before.toFixed(1)} → ${after.toFixed(1)} MB in JavaScript, ${gpuBefore.toFixed(0)} → ${gpuAfter.toFixed(0)} MB in the graphics process, ${left} canvas`, 'no growth', after - before < 1.5 && gpuAfter - gpuBefore < 10 && left === 1);
await resting.close();
// Other sizes. The last one is beyond the target, to see how much is left.
for (const [projects, agents] of [[1, 3], [10, 70], [3, 200], [40, 1000]] as const) {
  const other = await open(`projects=${projects}&agents=${agents}&light`), ms = await other.evaluate(() => (globalThis as unknown as G).lab.readyMs), what = `${agents} agents in ${projects} project${projects > 1 ? 's' : ''}`, strict = agents <= 500;
  say(`Ready, ${what}`, `${Math.round(ms)} ms`, strict ? 'under 500 ms' : '', strict ? ms < 500 : null);
  await walk(other, 'campus', `${what}, campus level`, 120, strict);
  await other.close();
}
await browser.close();
lab.close();
const bad = rows.filter((r) => r.ok === false);
console.log(bad.length ? `${bad.length} of ${rows.filter((r) => r.ok !== null).length} targets not met` : 'All targets met');
process.exitCode = bad.length ? 1 : 0;
