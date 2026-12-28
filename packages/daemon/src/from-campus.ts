// The first campus put tasks in rooms. Keep its names and colours, including the tasks
// whose prefixes the hub must still remember, but never interpret an old floor plan as a plot.
import { allocate, buildingId, emptyConfig, townId, type CampusConfig, type Entities } from '@acc/campus/world';

interface Look { id: string; hue: number; label?: string }
interface First {
  format: number;
  seed: string;
  buildings: (Look & { project: string; style: string; landmark: string })[];
  rooms: (Look & { kind: string; building: string; name: string; prefix: string; motif: string })[];
}

export function fromFirstCampus(old: First): CampusConfig | null {
  if (old?.format !== 1 || typeof old.seed !== 'string' || !Array.isArray(old.buildings) || !Array.isArray(old.rooms)) return null;
  const all: Entities = { projects: [], tasks: [], agents: [] };
  const byId = new Map(old.buildings.map((b) => [b.id, b.project]));
  const towns = new Map<string, First['buildings'][number]>(), tasks = new Map<string, First['rooms'][number]>();
  const valid = (p: Look) => Number.isInteger(p.hue) && (p.label === undefined || typeof p.label === 'string');
  for (const b of old.buildings) {
    if (!valid(b) || typeof b.project !== 'string' || typeof b.style !== 'string' || typeof b.landmark !== 'string') return null;
    if (b.id !== `b:${b.project}`) continue; // headquarters and further houses
    all.projects.push({ name: b.project, createdAt: all.projects.length });
    towns.set(townId(b.project), b);
  }
  for (const r of old.rooms) {
    if (r.kind !== 'task') continue;
    const project = byId.get(r.building);
    if (!valid(r) || project === undefined || typeof r.name !== 'string' || typeof r.prefix !== 'string' || typeof r.motif !== 'string') return null;
    if (r.id !== `r:${project}\n${r.prefix}`) continue;
    all.tasks.push({ project, name: r.name, prefix: r.prefix, createdAt: all.tasks.length });
    tasks.set(buildingId(project, r.prefix), r);
  }
  const c = allocate(emptyConfig(old.seed), all);
  for (const t of c.towns) {
    const { hue, style, landmark, label } = towns.get(t.id)!;
    Object.assign(t, { hue, style, landmark, ...(label ? { label } : {}) });
  }
  for (const b of c.buildings) if (b.prefix) {
    const { hue, motif, label } = tasks.get(b.id)!;
    Object.assign(b, { hue, motif, ...(label ? { label } : {}) });
  }
  return c;
}
