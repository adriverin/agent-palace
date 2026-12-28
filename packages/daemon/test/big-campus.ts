// Makes a campus file of any size in which everything fits together, for tests and for scripts/campus-data-check.ts.
import { allocate, emptyConfig, firstOf, headquarters, type CampusFile, type FileAgent } from '@acc/campus/world';

export interface Size {
  projects: number;
  tasks: number;
  agents: number;
  /** How many each agent comes after: the agents before it or, with `on`, the tasks after its own. */
  after?: number;
  on?: 'agents' | 'tasks';
  /** Characters of prompt for each agent. */
  words?: number;
}
export function bigCampus({ projects, tasks: many, agents: crowd, after = 0, on = 'agents', words = 0 }: Size): CampusFile {
  const project = (i: number) => `project ${i % projects}`, tasks = Array.from({ length: many }, (_, i) => ({ project: project(i), prefix: `T${Math.floor(i / projects).toString(36).toUpperCase()}`, name: `Task ${i}`, createdAt: i }));
  const agents = Array.from({ length: crowd }, (_, i) => { const { project, prefix } = tasks[i % many]!, number = Math.floor(i / many) + 1; return { key: `${project}/${prefix}-${String(number).padStart(2, '0')}`, project, prefix, number, createdAt: i, done: false }; });
  const config = allocate(emptyConfig('big'), { projects: Array.from({ length: projects }, (_, i) => ({ name: project(i), createdAt: i })), tasks, agents });
  const nth = (key: string, id: string) => { const n = id.slice(firstOf(id).length + 1); return n ? { [key]: Number(n) } : {}; };
  const rooms = Map.groupBy(config.rooms, (r) => r.building), desks = Map.groupBy(config.desks, (d) => d.room), before = (i: number, k: number) => (on === 'agents' ? agents[i - 1 - k]?.key : `task:${tasks[(i + 1 + k) % many]!.project}/${tasks[(i + 1 + k) % many]!.prefix}`);
  return {
    format: 'agent-campus', version: 1, level: 'template', seed: 'big',
    projects: Array.from({ length: projects }, (_, i) => ({ name: project(i), folder: `{project:${project(i)}}`, tasks: tasks.filter((t) => t.project === project(i)).map(({ prefix, name }) => ({ prefix, name })) })),
    buildings: config.buildings.map(({ id, project, plot, dice, style, hue, landmark }) => ({
      project: id === headquarters ? '*' : project, ...nth('house', id), plot, dice, style, hue, landmark,
      rooms: (rooms.get(id) ?? []).map((r) => ({ task: r.prefix, ...nth('nth', r.id), parts: r.parts.map((p): [number, number] => [p.slot, p.piece]), dice: r.dice, motif: r.motif, hue: r.hue, desks: (desks.get(r.id) ?? []).map((d) => ({ at: [d.part, d.spot] as [number, number], agent: d.agent! })) })),
    })),
    agents: agents.map((a, i): FileAgent => ({
      id: a.key, project: a.project, task: a.prefix, number: a.number, role: 'worker', agent: 'claude', prompt: `Do number ${i}. ${'word '.repeat(words / 5)}`.trim(),
      ...(after ? { after: Array.from({ length: after }, (_, k) => before(i, k)).filter((x) => x !== undefined) } : {}),
    })),
  };
}
