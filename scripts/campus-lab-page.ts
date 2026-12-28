// Runs in the browser. The address says what to show: ?projects=6&agents=60&dark&still&case=one&live
import { generate } from '../packages/campus/src/world/generate.ts';
import { Land } from '../packages/campus/src/engine/walk.ts';
import { fixture } from '../packages/campus/test/engine-fixture.ts';
import { createEngine, type Engine, type Level, type Over } from '../packages/campus/src/engine/index.ts';
import { change, dice, invent, type Case } from './campus-lab-scene.ts';

const q = new URLSearchParams(location.search), n = (k: string, or: number) => Number(q.get(k) ?? or);
const host = document.getElementById('campus')!, note = document.getElementById('note')!;
const made = invent(n('projects', 6), n('agents', 60), (q.get('case') ?? 'mixed') as Case, n('seed', 5), n('tasks', 0), q.has('map'), q.get('scenery') ?? undefined);
const heard: string[] = [], r = dice(3);
let scene = made.scene, dark = q.has('dark') || (!q.has('light') && matchMedia('(prefers-color-scheme: dark)').matches), engine: Engine, readyMs = 0;
const say = (what: string, x: unknown) => { heard.push(`${what} ${JSON.stringify(x)}`); if (heard.length > 200) heard.shift(); note.textContent = heard.slice(-4).join('\n'); };
function travel(place: string) {
  made.world = generate(made.config, place);
  engine.setWorld(made.world, { scene });
}
async function open(): Promise<void> {
  const began = performance.now();
  engine = await createEngine({ host, world: made.world, scene, dark, still: q.has('still'), on: { onTravel: place => { say('travel', place); if (!q.has('wait')) travel(place); }, onNear: (a) => say('near', a), onOpen: (t) => say('open', t), onWhere: (w) => say('where', w), onSettled: (v) => say('settled', v), onFailed: (w) => say('failed', w), ...(q.has('hover') ? { onHover: (o: Over | null) => say('hover', o) } : {}) } });
  await new Promise(requestAnimationFrame);
  readyMs = performance.now() - began;
}
await open().catch((e: Error) => say('stopped', e.message));
document.documentElement.classList.toggle('dark', dark);
const levels: Level[] = ['map', 'town', 'building', 'desk'];
addEventListener('keydown', (e) => {
  if (e.key >= '1' && e.key <= '4') {
    const level = levels[Number(e.key) - 1]!;
    if (level === 'map' && made.world.place !== 'map') travel('map');
    if (level === 'town' && made.world.towns.length) travel(made.world.towns[0]!.id);
    engine.setLevel(level);
  }
  if (e.key === 'n') { dark = !dark; engine.setLook({ dark }); document.documentElement.classList.toggle('dark', dark); }
});
/** Several agents do something else at the same moment, and what happened is also told as a signal. */
const step = (many: number) => {
  const now = change(scene, made, many, r);
  scene = now.scene;
  engine.setScene(scene);
  for (const c of now.changed) if (c.mood === 'good' || c.mood === 'fail' || c.mood === 'need') engine.signal({ kind: c.mood === 'good' ? 'finished' : c.mood === 'fail' ? 'failed' : 'asked', agent: c.key, town: made.towns.get(c.key) });
};
if (q.has('live')) setInterval(() => step(3), 900);
Object.assign(globalThis, { lab: { get engine() { return engine; }, get readyMs() { return readyMs; }, made, heard, step, invent, generate, travel, fixture, Land, open, close: () => engine.destroy(), get scene() { return scene; } } });
