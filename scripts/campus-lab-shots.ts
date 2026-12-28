// Takes pictures of the lab, the same ones each time: node scripts/campus-lab-shots.ts <folder> [part of a name …]
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { openLab } from './campus-lab.ts';

const [folder = '.sandbox/shots', ...only] = process.argv.slice(2);
fs.mkdirSync(folder, { recursive: true });
const small = 'projects=5&agents=42', large = 'projects=30&agents=500';
/** The address, the level, and what is done before the picture is taken. */
type Lab = { engine: import('../packages/campus/src/engine/types.ts').Engine; made: import('./campus-lab-scene.ts').Made };
const shots: Record<string, [query: string, level: string, target?: 'agent' | 'need' | 'room' | 'building' | 'far' | 'manager' | 'plate' | 'select' | 'waits']> = {
  'small-campus': [small, 'campus'], 'small-building': [small, 'building', 'building'], 'small-room': [small, 'room', 'agent'], 'small-desk': [small, 'desk', 'need'], 'small-spawn': [small, 'room'], 'small-far': [small, 'building', 'far'],
  'plate-room': [large, 'room', 'plate'], 'plate-building': [large, 'building', 'plate'], 'select-room': [large, 'room', 'select'], 'waits-room': [large, 'room', 'waits'], 'middle-campus': ['projects=12&agents=90', 'campus'],
  'large-campus': [large, 'campus'], 'large-building': [large, 'building', 'room'], 'large-room': [large, 'room', 'room'], 'large-manager': [large, 'room', 'manager'], 'one-campus': ['projects=20&agents=300&case=one', 'campus'], 'one-building': ['projects=20&agents=300&case=one', 'building', 'need'], 'halls-campus': ['projects=3&agents=200', 'campus'], 'tiny-room': ['projects=1&agents=3', 'room', 'agent'],
};
const lab = await openLab(), browser = await chromium.launch({ channel: 'chrome' }), problems = new Set<string>();
await Promise.all(Object.entries(shots).flatMap(([name, shot]) => [false, true].map((dark) => ({ name: `${name}-${dark ? 'dark' : 'light'}`, dark, shot }))).filter((s) => !only.length || only.some((o) => s.name.includes(o))).map(async ({ name, dark, shot: [query, level, target] }) => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  page.on('console', (m) => m.type() === 'error' && problems.add(m.text()));
  page.on('pageerror', (e) => problems.add(e.message));
  // Still, so that the same state is the same picture, and two of them can be compared.
  await page.goto(`${lab.url}?${query}&still&${dark ? 'dark' : 'light'}`);
  await page.waitForFunction(() => 'lab' in globalThis, null, { timeout: 15000 });
  await page.evaluate(([level, target]) => {
    document.documentElement.classList.add('bare');
    const { engine, made } = (globalThis as unknown as { lab: Lab }).lab, all = [...made.scene.agents.values()];
    const agent = target === 'need' ? all.find((a) => a.mood === 'need') : target === 'manager' ? all.find((a) => a.role === 'manager' && a.key[0] !== '*') : all.find((a) => a.mood === 'work' && a.role === 'worker');
    const room = made.world.buildings.flatMap((b) => b.rooms).filter((r) => r.kind === 'task').sort((a, b) => b.desks.filter((d) => d.agent).length - a.desks.filter((d) => d.agent).length)[0]!;
    if (target === 'agent' || target === 'need' || target === 'manager') engine.goTo({ kind: 'agent', key: agent!.key }, 'jump');
    if (target === 'room') engine.goTo({ kind: 'room', id: room.id }, 'jump');
    if (target === 'building' || target === 'far') engine.goTo(target === 'far' ? { kind: 'point', at: { x: made.world.spawn.x + 30, y: made.world.spawn.y + 6 } } : { kind: 'building', id: made.world.buildings.find((b) => b.project)!.id }, 'jump');
    // Under the name of a room, and with the large card of somebody while one stands elsewhere.
    const part = room.parts[0]!, seats = room.desks.filter((d) => d.agent);
    if (target === 'plate') engine.goTo({ kind: 'point', at: { x: part.x + part.w / 2, y: part.y + 0.6 } }, 'jump');
    if (target === 'select') { engine.goTo({ kind: 'room', id: room.id }, 'jump'); engine.select(seats.sort((a, b) => b.seat.y - a.seat.y)[0]!.agent); }
    if (target === 'waits') { const r = made.world.buildings.flatMap((b) => b.rooms).find((r) => r.desks.filter((d) => d.agent && made.scene.agents.get(d.agent)!.needs).length > 1 && r.desks.length > 6)!, calm = r.desks.find((d) => d.agent && !made.scene.agents.get(d.agent)!.needs)!; engine.goTo({ kind: 'agent', key: calm.agent! }, 'jump'); }
    setTimeout(() => engine.setLevel(level as 'room'), 500);
  }, [level, target ?? ''] as const);
  await page.waitForTimeout(2300);
  await page.screenshot({ path: path.join(folder, `${name}.png`) });
  await page.close();
}));
await browser.close();
lab.close();
if (problems.size) console.log([...problems].join('\n'));
