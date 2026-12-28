// Deterministic Chrome pictures. Optional arguments select any part of a filename.
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { openLab } from './campus-lab.ts';
import type { Engine, Level } from '../packages/campus/src/engine/types.ts';
import type { Made } from './campus-lab-scene.ts';
import { sceneries } from '../packages/campus/src/world/catalogue.ts';

const [folder = '.sandbox/shots-SAC-06', ...only] = process.argv.slice(2);
fs.mkdirSync(folder, { recursive: true });
const shots: [string, string, Level][] = [];
const small = 'projects=1&tasks=1&agents=1', large = 'projects=60&tasks=40&agents=500';
for (const level of ['map', 'town', 'building', 'desk'] as const) {
  shots.push(['hamlet', small, level], ['large', large, level]);
}
for (const s of sceneries) shots.push([s, small + '&scenery=' + s, 'town']);
shots.push(['overflow', 'projects=1&tasks=1&agents=34', 'town'], ['castle', small + '&map', 'building']);
for (const [name, agents] of [['hut', 1], ['six', 3], ['site', 1], ['twenty', 12]] as const)
  for (const state of ['plain', 'hover', 'beside'])
    shots.push([name + '-' + state, 'projects=1&tasks=1&agents=' + agents, 'building']);
const lab = await openLab(), browser = await chromium.launch({ channel: 'chrome' }), problems = new Set<string>();
try {
  const queue = shots.flatMap(([size, query, level]) => ['light', 'dark'].map(theme => ({ name: `${size}-${level}-${theme}`, theme, query, level })))
    .filter(s => !only.length || only.some(o => s.name.includes(o)));
  async function next() {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
    page.on('console', m => m.type() === 'error' && problems.add(m.text()));
    page.on('pageerror', e => problems.add(e.message));
    while (queue.length) {
      const { name, level, query, theme } = queue.shift()!;
      await page.goto(`${lab.url}?${query}&still&${theme}${level === 'map' ? '&map' : ''}`);
      await page.waitForFunction(() => 'lab' in globalThis, null, { timeout: 10000 });
      await page.mouse.move(1, 1);
      const aim = await page.evaluate(({ level, name }) => {
        document.documentElement.classList.add('bare');
        const { engine, made } = (globalThis as unknown as { lab: { engine: Engine; made: Made } }).lab;
        const b = made.world.buildings.find(b => b.kind !== 'hall')!;
        if (level === 'building') engine.goTo({ kind: 'building', id: b.id }, 'jump');
        if (level === 'desk') engine.goTo({ kind: 'agent', key: b.desks.find(d => d.agent)!.agent! }, 'jump');
        engine.setLevel(level);
        const site = name.startsWith('site-'), d = b.desks.find(d => !d.agent), v = made.world.vacant;
        if (site && v) engine.goTo({ kind: 'point', at: { x: v.stand.x + 0.5, y: v.stand.y + 3.5 } }, 'jump');
        if (name.includes('-beside-')) engine.goTo(site ? { kind: 'vacant' } : { kind: 'desk', id: d!.id }, 'jump');
        if (!name.includes('-hover-')) return;
        return site ? { x: v!.sign.x + 0.5, y: v!.sign.y } : { x: d!.at.x + 1, y: d!.at.y + 0.5 };
      }, { level, name });
      if (aim) {
        await page.waitForFunction(() => (globalThis as unknown as { lab: { engine: Engine } }).lab.engine.stats().sleeping);
        const v = await page.evaluate(() => (globalThis as unknown as { lab: { engine: Engine } }).lab.engine.view());
        await page.mouse.move(720 + (aim.x - v.at.x) * 16 * v.zoom, 450 + ((aim.y - v.at.y) * 16 + 10) * v.zoom);
        if (!await page.locator('canvas').evaluate(c => c.style.cursor === 'pointer')) throw Error('Missed ' + name);
      }
      await page.waitForFunction(() => (globalThis as unknown as { lab: { engine: Engine } }).lab.engine.stats().sleeping);
      await page.screenshot({ path: path.join(folder, name + '.png') });
    }
    await page.close();
  }
  await Promise.all([next(), next(), next()]);
} finally { await browser.close(); lab.close(); }
if (problems.size) throw new Error([...problems].join('\n'));
