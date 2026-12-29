// Where everything on the campus is, from what the daemon decided and not from the world that is shown, which is
// only one of many. No React and no network, so it can be tested.
import { distance } from '@acc/campus/engine/reach';
import type { Target } from '@acc/campus/engine/types';
import type { AgentView, Counts, Mood } from '@acc/campus/scene';
import { deskId, sizes, theMap, townId, type BuildingPlace, type CampusConfig, type Point, type TownPlace, type World } from '@acc/campus/world';
import { countOf, projectOf, storedProject, type Standing } from './model.ts';
import { urgency, type Frame } from './scene.ts';

type Shown = Pick<CampusConfig, 'towns' | 'buildings' | 'desks'>;
export const isOpen = (p: TownPlace | BuildingPlace) => !p.closed && !p.hidden;
/** The world of a project, as it is shown in the list. The map if it has no town, or none that the user wants to see. */
export const worldOf = (c: Shown, project: string | null): string =>
  project === null ? theMap : c.towns.find((t) => t.id === townId(storedProject(project)) && isOpen(t))?.id ?? theMap;
/** The project in view while this world is. Null: all. */
export const projectIn = (c: Shown, place: string): string | null => { const t = c.towns.find((x) => x.id === place); return t ? projectOf(t) : null; };

/** The world in which a building or an agent is. Null: in none, because it or its town is hidden, or it has no desk. */
export function placeOf(c: Shown, target: Target): string | null {
  if (target.kind === 'town') return theMap;
  const id = target.kind === 'building' ? target.id : target.kind === 'agent' ? c.desks.find((d) => d.agent === target.key)?.building : undefined;
  const b = c.buildings.find((x) => x.id === id && isOpen(x));
  return !b ? null : b.town === theMap || c.towns.some((t) => t.id === b.town && isOpen(t)) ? b.town : null;
}

const signOf = (p: TownPlace | BuildingPlace) => p.label ?? ('project' in p ? projectOf(p) : p.name);
const bySign = (a: TownPlace | BuildingPlace, b: TownPlace | BuildingPlace) => signOf(a).localeCompare(signOf(b), undefined, { sensitivity: 'base', numeric: true });
export interface Hideable { id: string; name: string; hidden: boolean }
/** All that can be hidden and is open: each project with its tasks. With a query, what matches it, under its project. `count`: how many tasks there are in all. */
export function hideable(c: Pick<CampusConfig, 'towns' | 'buildings'>, query = ''): (Hideable & { count: number; tasks: (Hideable & { prefix: string })[] })[] {
  const words = query.trim().toLowerCase().split(/\s+/), fits = (...names: string[]) => words.every((w) => names.join(' ').toLowerCase().includes(w));
  const line = (p: TownPlace | BuildingPlace): Hideable => ({ id: p.id, name: signOf(p), hidden: !!p.hidden });
  return c.towns.filter((t) => !t.closed).sort(bySign).flatMap((t) => {
    const all = c.buildings.filter((b) => b.town === t.id && b.prefix && !b.closed).sort(bySign), own = [signOf(t), projectOf(t)];
    const tasks = fits(...own) ? all : all.filter((b) => fits(...own, signOf(b), b.name, b.prefix));
    return tasks.length || fits(...own) ? [{ ...line(t), count: all.length, tasks: tasks.map((b) => ({ ...line(b), prefix: b.prefix })) }] : [];
  });
}

/** The town that one would go into from here. */
export const nearestTown = (world: World, at: Point): string | undefined => world.towns.toSorted((a, b) => distance(a.rect, at) - distance(b.rect, at))[0]?.id;

export const label = (a: AgentView) => [a.code, a.name].filter(Boolean).join(' · ');
export const details = (a: AgentView) => [a.role === 'manager' ? 'Orchestrator' : a.role === 'guide' ? 'Project conversation' : '', a.harnessName, a.model, a.status].filter(Boolean).join(' · ');
/** What the dashboard calls each state of the picture, most urgent first. */
export const kindOf = { fail: 'fail', need: 'need', limit: 'limit', work: 'work', waits: 'wait', good: 'good', idle: 'idle', off: 'off', planned: 'planned' } as const satisfies Record<Mood, Standing['kind']>;
/** Each state that somebody is in, with how many. */
/** How one stands, in the kinds of the dashboard. */
export const kindFor = (a: Pick<AgentView, 'mood' | 'held'>) => (a.held ? 'wait' : kindOf[a.mood]);
export const counted = (c: Counts) => Object.entries(kindOf).flatMap(([mood, kind]) => { const n = c[mood as Mood]; return n ? [{ kind, says: countOf(kind, n) }] : []; });
/** Such as "1 waits for you · 2 working · 1 not started". */
export const tally = (c: Counts) => counted(c).map((x) => x.says).join(' · ');

export interface Result {
  target: Target;
  name: string;
  path: string;
  match: string;
  who?: AgentView;
  /** The world that it is in. */
  place?: string;
  /** Nobody can walk there, so it can only be opened. */
  away?: true;
}
/** Everything that one can go to, in all worlds: towns, then buildings, then agents. Found by the name on its sign, its own name, and what is said about it. */
export function directory({ state, scene, members }: Frame): Result[] {
  const { towns, buildings, desks } = state.campus!, all: [Result[], Result[], Result[]] = [[], [], []], placed = new Set<string>(), seated = new Set(desks.map((d) => d.agent));
  const add = (list: 0 | 1 | 2, target: Target, name: string, path: string, more: (string | null | undefined)[], extra: Partial<Result> = {}) =>
    all[list].push({ target, name, path, match: [name, path, ...more].join(' ').toLowerCase(), ...extra });
  const says = (id: string) => tally(scene.places.get(id)?.counts ?? {}), nameOf = (id: string, name: string) => scene.places.get(id)?.name ?? name;
  for (const t of [...towns.filter((x) => !x.closed).sort((a, b) => projectOf(a).localeCompare(projectOf(b), undefined, { sensitivity: 'base' })), null]) {
    const town = t ? nameOf(t.id, projectOf(t)) : '', place = t?.id ?? theMap;
    if (t) add(0, { kind: 'town', id: t.id }, town, [t.hidden ? 'Hidden' : 'Project', says(t.id)].filter(Boolean).join(' · '), [t.project, t.landmark.replaceAll('-', ' ')]);
    for (const b of buildings) if (!b.closed && b.town === place) {
      const name = nameOf(b.id, b.name), known = [t?.project, b.name], off = !!(t?.hidden || b.hidden);
      // What is hidden cannot be gone to, but its agents can still be talked to.
      if (!t?.hidden) add(1, { kind: 'building', id: b.id }, name, [b.hidden ? 'Hidden' : '', town || 'For all projects', b.prefix, says(b.id)].filter(Boolean).join(' · '), known, { place, ...(off ? { away: true } : {}) });
      for (const a of members.get(b.id) ?? []) {
        placed.add(a.key);
        add(2, { kind: 'agent', key: a.key }, label(a), [town, name].filter(Boolean).join(' › '), [...known, details(a), a.mood, a.needs, a.doing, a.key], { who: a, place, ...(off || !seated.has(a.key) ? { away: true } : {}) });
      }
    }
  }
  // For a moment, somebody new has no place yet.
  for (const a of scene.agents.values()) if (!placed.has(a.key)) {
    const s = state.sessions.get(a.key)?.session ?? state.planned.get(a.key);
    add(2, { kind: 'agent', key: a.key }, label(a), [s?.project, s?.task].filter(Boolean).join(' › '), [details(a), a.mood], { who: a, away: true });
  }
  return all.flat();
}

/** What fits best comes first, and of what fits as well the one that is in the same world. As long as nothing is typed: who needs the user, then towns, buildings and agents. */
export function find(all: Result[], query: string, needs: boolean, here?: string): Result[] {
  const q = query.trim().toLowerCase(), words = q.split(/\s+/);
  const rank = ({ who, name, target }: Result) => {
    const own = name.toLowerCase();
    if (!q) return who ? (who.needs ? urgency(who) : 9) : target.kind === 'town' ? 5 : 6;
    return own === q || who?.code.toLowerCase() === q ? 0 : own.startsWith(q) ? 1 : own.includes(q) ? 2 : who ? 3 + urgency(who) : 3;
  };
  return all.filter((r) => (!needs || r.who?.needs) && words.every((w) => r.match.includes(w))).map((r) => ({ r, by: rank(r) - (q && r.place === here ? 0.5 : 0) })).sort((a, b) => a.by - b.by).map(({ r }) => r);
}

/** The next one that waits for the user, in all worlds: after the one that the character is with, or else after the one before. */
export function nextOf(needs: AgentView[], here: string | null, before: string | null): AgentView | undefined {
  const at = [here, before].map((key) => needs.findIndex((a) => a.key === key)).find((n) => n >= 0) ?? -1;
  return needs[(at + 1) % needs.length];
}

/** The first desk of a building that nobody has. A click on it adds an agent there. */
export function freeDesk(c: Shown, b: BuildingPlace): string | undefined {
  const taken = new Set(c.desks.filter((d) => d.building === b.id).map((d) => d.spot));
  const spot = Array.from({ length: sizes[b.size]! }, (_, i) => i).find((i) => !taken.has(i));
  return spot === undefined ? undefined : deskId(b.id, spot);
}
