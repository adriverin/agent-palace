// Projects, tasks and agents that nobody has, for the tests of the world.
import { allocate, edit, emptyConfig, freePlots, headquarters, landmarks, motifs, styles, type CampusConfig, type CampusEdit, type Entities } from '../src/world/index.ts';
import { dice, hash } from '../src/world/chance.ts';

const words = ['shop', 'atlas', 'ledger', 'orbit', 'harbour', 'quill', 'lantern', 'meadow', 'falcon', 'prism', 'cobalt', 'juniper'];
const jobs = ['Upload to GitHub', 'Write the tests', 'Design', 'Research', 'Payments', 'Search', 'Release', 'Docs'];
export const nameOf = (i: number) => `${words[i % words.length]}${i >= words.length ? `-${Math.floor(i / words.length) + 1}` : ''}`;

/** `agents` in all, spread over the projects as chance has it. */
export function invented(projects: number, agents: number, seed = 1): Entities {
  const d = dice(hash('invented', seed)), all: Entities = { projects: [], tasks: [], agents: [] };
  for (let i = 0; i < projects; i++) {
    const project = nameOf(i), many = d.from(1, 5);
    all.projects.push({ name: project, createdAt: 1000 + i * 10 });
    for (let t = 0; t < many; t++) all.tasks.push({ project, prefix: `T${t}`, name: jobs[(i + t) % jobs.length]!, createdAt: 1001 + i * 10 + t });
  }
  for (let i = 0; projects && i < agents; i++) {
    const t = d.pick(all.tasks);
    all.agents.push({ key: `claude/${i}`, project: t.project, prefix: t.prefix, createdAt: 5000 + i, done: d.chance(0.1) });
  }
  if (projects) all.agents.push({ key: 'claude/lead', project: null, prefix: '', createdAt: 1, done: false, role: 'manager' }, { key: 'claude/shop', project: nameOf(0), prefix: '', createdAt: 2, done: false, role: 'manager' });
  return all;
}

/** What happens to a campus one after the other, as chance has it: agents come and go, tasks and projects are added, and the user changes this and that. */
export function history(seed: number, steps: number, projects = 6, agents = 40): { what: string; config: CampusConfig }[] {
  const d = dice(hash('history', seed)), all = invented(projects, agents, seed), out = [{ what: 'begin', config: allocate(emptyConfig(`history ${seed}`), all) }];
  for (let i = 0; i < steps; i++) {
    const was = out.at(-1)!.config, houses = was.buildings.filter((b) => b.id !== headquarters), change = (e: CampusEdit) => edit(was, [e]), n = i + 1000;
    const sit = (project: string, prefix: string) => { all.agents.push({ key: `new/${n}`, project, prefix, createdAt: 9000 + n, done: false }); return allocate(was, all); };
    const ways: [what: string, next: () => CampusConfig][] = [
      ['an agent', () => { const t = d.pick(all.tasks); return sit(t.project, t.prefix); }],
      ['an agent that closes', () => { const a = d.pick(all.agents); a.away = !a.away; return allocate(was, all); }],
      ['an agent without a task', () => sit(d.pick(all.projects).name, '')],
      ['a task', () => { const { name } = d.pick(all.projects); all.tasks.push({ project: name, prefix: `N${n}`, name: `New ${n}`, createdAt: 9000 + n }); return sit(name, `N${n}`); }],
      ['a project', () => { all.projects.push({ name: `new ${n}`, createdAt: 9000 + n }); all.tasks.push({ project: `new ${n}`, prefix: 'A', name: 'First', createdAt: 9000 + n }); return sit(`new ${n}`, 'A'); }],
      ['a move', () => change({ type: 'move', id: d.pick(houses).id, plot: d.pick(freePlots(was)).plot })],
      ['a colour', () => change({ type: 'recolour', id: d.pick([...houses, ...was.rooms]).id, hue: d.below(12) })],
      ['a style', () => change({ type: 'style', id: d.pick(houses).id, style: d.pick(styles) })],
      ['a landmark', () => change({ type: 'landmark', id: d.pick(houses).id, landmark: d.pick(landmarks) })],
      ['a motif', () => change({ type: 'motif', id: d.pick(was.rooms.filter((r) => r.kind === 'task')).id, motif: d.pick(motifs) })],
      ['a name', () => change({ type: 'rename', id: d.pick([...houses, ...was.rooms]).id, name: `Name ${n}` })],
    ];
    const [what, next] = i < ways.length ? ways[i]! : d.pick(ways);
    out.push({ what: `${seed}.${i} ${what}`, config: next() });
  }
  return out;
}
