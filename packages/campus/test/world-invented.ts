// Projects, tasks and agents that nobody has, for the tests of the world.
import type { Entities } from '../src/world/config.ts';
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
    all.agents.push({ key: `claude/${i}`, project: t.project, prefix: t.prefix, createdAt: 5000 + i, busy: d.chance(0.1) });
  }
  if (projects) all.agents.push({ key: 'claude/lead', project: null, prefix: '', createdAt: 1, busy: false, role: 'manager' }, { key: 'claude/shop', project: nameOf(0), prefix: '', createdAt: 2, busy: false, role: 'manager' });
  return all;
}


export function crowd(n: number, tasks = 1): Entities {
  return {
    projects: [{ name: 'shop', createdAt: 1 }],
    tasks: Array.from({ length: tasks }, (_, i) => ({ project: 'shop', prefix: `T${i}`, name: `Task ${i}`, createdAt: 2 + i })),
    agents: Array.from({ length: n }, (_, i) => ({ key: `a${i}`, project: 'shop', prefix: `T${i % tasks}`, createdAt: 100 + i, busy: false })),
  };
}
