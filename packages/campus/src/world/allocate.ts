// Only the daemon gives places. Arrival order in a list never breaks a tie, nor does the language of the computer.
import { hues, landmarks, motifs, sceneries, styles } from './catalogue.ts';
import { hash } from './chance.ts';
import { configFormat, sizes, type BuildingPlace, type CampusConfig, type DeskPlace, type Entities, type Plot, type TownPlace } from './config.ts';
import { apart, available, middle, plotKey, samePlot, townSeed } from './land.ts';
import { buildingId, castle, theMap, townHallId, townId } from './types.ts';

export const emptyConfig = (seed: string): CampusConfig => ({ format: configFormat, seed, towns: [], buildings: [], desks: [] });
export const byText = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
export const deskId = (building: string, spot: number) => `d:${building.slice(2)}#${spot}`;
const byId = (a: { id: string }, b: { id: string }) => byText(a.id, b.id);
const byAge = <T extends { createdAt: number }>(all: T[], key: (x: T) => string) => all.toSorted((a, b) => a.createdAt - b.createdAt || byText(key(a), key(b)));
const colours = Array.from({ length: hues }, (_, i) => i);
type Place = TownPlace | BuildingPlace;
type Agent = Entities['agents'][number];
export function ordered(c: CampusConfig): CampusConfig {
  c.towns.sort(byId);
  c.buildings.sort(byId);
  c.desks.sort((a, b) => byText(a.building, b.building) || a.spot - b.spot);
  return c;
}

/** A scope is the map, or one town. Close and release land before making any new choices. */
function plots<T extends Place>(seed: string, places: T[], open: Set<string>) {
  let serial = 0;
  for (const p of places) serial = Math.max(serial, p.closed ?? 0);
  const reserved: Place[] = [];
  for (const p of places) {
    if (open.has(p.id)) delete p.closed;
    else {
      p.closed ??= ++serial;
      if (p.plot && !samePlot(p.plot, middle)) reserved.push(p);
    }
  }
  for (const p of reserved.sort((a, b) => b.closed! - a.closed!).slice(12)) p.plot = null;
  let free: Plot[] = [];
  return (id: string, centre = false) => {
    const old = places.find((p) => p.id === id);
    if (old?.plot) return old;
    if (!centre && !free.length) free = available(seed, places).filter((f) => !f.kept).map((f) => f.plot).reverse();
    const plot = centre ? { ...middle } : free.pop()!;
    if (old) { old.plot = plot; return old; }
    const dice = hash(seed, id), near = places.filter((p) => p.plot && apart(p.plot, plot) === 1);
    // Avoid a neighbour's look, then prefer the least common choice. Only ties need chance.
    function other<V extends string | number>(choices: readonly V[], of: (p: T) => V): V {
      const seen = new Set(near.map(of)), counts = new Map<V, number>();
      for (const p of places) if (p.plot) counts.set(of(p), (counts.get(of(p)) ?? 0) + 1);
      const rank = (v: V) => (seen.has(v) ? places.length + 1 : 0) + (counts.get(v) ?? 0);
      return choices.toSorted((a, b) => rank(a) - rank(b) || hash(dice, a) - hash(dice, b))[0]!;
    }
    return { id, plot, dice, hue: other(colours, (p) => p.hue), style: centre ? 'marble' : other(styles, (p) => p.style), other };
  };
}

/** Grow at the last free desk. Shrink only when even a smaller building would be half empty. */
function sizeFor(size: number, count: number): number {
  while (size + 1 < sizes.length && count >= sizes[size]!) size++;
  while (size > 0 && count * 2 <= sizes[size - 1]!) size--;
  return size;
}

/** Agents in age order. Keep every surviving spot, then fill holes, then give busy agents priority. */
function seat(b: BuildingPlace, agents: Agent[], old: DeskPlace[]): DeskPlace[] {
  const here = new Map(agents.map((a) => [a.key, a])), seated = new Map<string, DeskPlace>();
  const kept = old.filter((d) => d.agent === null && d.kept);
  for (const d of old) if (d.agent !== null && here.has(d.agent)) seated.set(d.agent, d);
  for (const a of agents) if (a.role && !seated.has(a.key)) {
    const i = kept.findIndex((d) => d.kept!.role === a.role);
    if (i >= 0) seated.set(a.key, { building: b.id, agent: a.key, spot: kept.splice(i, 1)[0]!.spot });
  }
  // A reserved manager's chair must never push a live agent out of the building.
  kept.length = Math.min(kept.length, Math.max(0, sizes.at(-1)! - agents.length));
  b.size = sizeFor(b.size, agents.length + kept.length);
  const capacity = sizes[b.size]!, seats: (DeskPlace | undefined)[] = Array(capacity);
  for (const d of [...seated.values(), ...kept]) if (d.spot < capacity) seats[d.spot] = d;
  const waiting: Agent[] = [];
  for (const a of agents) {
    const desk = seated.get(a.key);
    if (desk && desk.spot < capacity) continue;
    const free = seats.findIndex((s) => !s);
    if (free >= 0) seats[free] = { building: b.id, spot: free, agent: a.key };
    else if (a.busy) waiting.push(a);
  }
  if (waiting.length) {
    const idle = new Map(seats.flatMap((d) => d?.agent && !here.get(d.agent)!.busy ? [[d.agent, d.spot] as const] : []));
    const last = agents.filter((a) => idle.has(a.key));
    for (const a of waiting) {
      const latest = last.pop();
      if (!latest) break;
      const spot = idle.get(latest.key)!;
      seats[spot] = { building: b.id, spot, agent: a.key };
    }
  }
  for (const d of kept) if (d.spot >= capacity) {
    const spot = seats.findIndex((s) => !s);
    seats[spot] = { ...d, spot };
  }
  return seats.filter((s): s is DeskPlace => !!s);
}

export function allocate(config: CampusConfig, all: Entities): CampusConfig {
  const { seed } = config, towns = config.towns.map((t) => ({ ...t })), buildings = config.buildings.map((b) => ({ ...b }));
  const projects = byAge(all.projects, (p) => p.name), active = new Set(projects.map((p) => townId(p.name)));
  const site = plots(seed, towns, active);
  for (const p of projects) {
    const t = site(townId(p.name));
    if ('other' in t) {
      const { other, ...base } = t;
      towns.push({ ...base, project: p.name, landmark: other(landmarks, (t) => t.landmark), scenery: other(sceneries, (t) => t.scenery) });
    }
  }
  const tasks = Map.groupBy(byAge(all.tasks, (t) => buildingId(t.project, t.prefix)), (t) => townId(t.project));
  const groups = Map.groupBy(buildings, (b) => b.town);
  for (const town of [null, ...towns]) {
    const id = town?.id ?? theMap, local = groups.get(id) ?? [], project = town?.project ?? '*';
    const work = town?.closed || !town ? [] : tasks.get(id) ?? [];
    const names = new Map<string, { name: string; prefix: string }>();
    if (!town?.closed) names.set(town ? townHallId(project) : castle, { name: town ? 'Town hall' : 'Castle', prefix: '' });
    for (const t of work) if (t.prefix) names.set(buildingId(project, t.prefix), t);
    const lot = plots(town ? townSeed(town.dice) : seed, local, new Set(names.keys()));
    for (const [key, { name, prefix }] of names) {
      const b = lot(key, !prefix);
      if ('other' in b) {
        const { other, ...base } = b;
        const next = { ...base, town: id, prefix, name, size: 0, motif: prefix ? other(motifs, (p) => p.motif) : 'bureau' };
        local.push(next);
        buildings.push(next);
      } else b.name = name;
    }
  }
  const agents = Map.groupBy(byAge(all.agents, (a) => a.key), (a) => a.project === null ? castle : buildingId(a.project, a.prefix));
  const old = Map.groupBy(config.desks, (d) => d.building);
  const desks = buildings.flatMap((b) => b.closed ? [] : seat(b, agents.get(b.id) ?? [], old.get(b.id) ?? []));
  const next = ordered({ ...config, towns, buildings, desks });
  return JSON.stringify(next) === JSON.stringify(config) ? config : next;
}

/** A session took the place of a planned agent. */
export function became(config: CampusConfig, from: string, to: string): CampusConfig {
  if (from === to || !config.desks.some((d) => d.agent === from)) return config;
  return { ...config, desks: config.desks.filter((d) => d.agent !== to).map((d) => d.agent === from ? { ...d, agent: to } : d) };
}

/** Check the relationships between places after the file reader has checked individual fields. */
export function wellFormed(c: CampusConfig): string[] {
  const wrong = new Set<string>(), ids = new Set<string>(), land = new Set<string>(), agents = new Set<string>(), seats = new Set<string>();
  const towns = new Map(c.towns.map((t) => [t.id, t])), buildings = new Map(c.buildings.map((b) => [b.id, b]));
  for (const p of [...c.towns, ...c.buildings]) {
    const town = 'town' in p ? p.town : theMap;
    if (ids.has(p.id)) wrong.add('A place is there twice.');
    ids.add(p.id);
    if (town !== theMap && !towns.has(town)) wrong.add('A building has no town.');
    if (!p.plot) {
      if (!p.closed) wrong.add('An open place has no plot.');
      continue;
    }
    const key = town + '\n' + plotKey(p.plot);
    if (land.has(key)) wrong.add('Two places are on the same plot.');
    land.add(key);
    if (samePlot(p.plot, middle) !== ('prefix' in p && !p.prefix)) wrong.add('Only a town hall or the castle belongs in the middle.');
    if ('size' in p && sizes[p.size] === undefined) wrong.add('A building has no such size.');
  }
  for (const d of c.desks) {
    const b = buildings.get(d.building), key = deskId(d.building, d.spot);
    if (!b || b.closed || !Number.isInteger(d.spot) || d.spot < 0 || d.spot >= sizes[b.size]!) wrong.add('Somebody sits at a desk that is not there.');
    if (seats.has(key)) wrong.add('Two sit at the same desk.');
    seats.add(key);
    if (d.agent !== null) {
      if (agents.has(d.agent)) wrong.add('An agent has two desks.');
      agents.add(d.agent);
    }
  }
  return [...wrong];
}
