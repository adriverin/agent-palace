// Puts the places of an imported campus into the one that is here.
import { allocate, byText, emptyConfig } from './allocate.ts';
import type { CampusConfig, Plot } from './config.ts';
import { NoSuchPlace } from './edit.ts';
import { apart, farthest, middle, plotKey, ring, wild } from './land.ts';
import { headquarters } from './types.ts';

/** Nobody has built here yet. The headquarters are always there. */
export const isEmpty = (c: CampusConfig) => c.buildings.every((b) => b.id === headquarters);

// Straight coordinates for the slanted rows: with these, moving all plots by the same amount keeps every distance.
const slanted = (p: Plot) => ({ q: p.col, r: p.row - (p.col - (p.col & 1)) / 2 });
const plain = ({ q, r }: { q: number; r: number }): Plot => ({ col: q, row: r + (q - (q & 1)) / 2 });

/** What somebody chose: where it differs from how it was built. */
function chosen<T extends object>(here: T | undefined, built: T | undefined, what: (keyof T)[]): Partial<T> {
  const all: Partial<T> = {};
  for (const k of what) if (here?.[k] !== undefined && here[k] !== built?.[k]) all[k] = here[k];
  return all;
}
/** Headquarters from elsewhere, with the names, colours and looks that the ones here were given. */
function keepLooks(here: CampusConfig, coming: CampusConfig): CampusConfig {
  const built = allocate(emptyConfig(here.seed), { projects: [], tasks: [], agents: [] }), of = <T extends { id: string }>(all: T[], id: string) => all.find((x) => x.id === id);
  return {
    ...coming,
    buildings: coming.buildings.map((b) => (b.id !== headquarters ? b : { ...b, ...chosen(of(here.buildings, b.id), of(built.buildings, b.id), ['label', 'hue', 'style']) })),
    rooms: coming.rooms.map((r) => (r.building !== headquarters ? r : { ...r, ...chosen(of(here.rooms, r.id), of(built.rooms, r.id), ['label', 'hue', 'motif']) })),
  };
}

/**
 * In an empty campus everything stands where it stood, on the same land. Else it is moved as a whole, as one
 * district, to the nearest land where nobody is, and there as few lakes and woods as possible have to go for it.
 */
export function settle(here: CampusConfig, coming: CampusConfig): CampusConfig {
  const byId = (a: { id: string }, b: { id: string }) => byText(a.id, b.id);
  if (isEmpty(here)) {
    const main = coming.buildings.some((b) => b.id === headquarters);
    // Whoever sits in the headquarters here gets a desk in the new ones.
    return main ? keepLooks(here, coming) : { ...coming, buildings: [...coming.buildings, ...here.buildings].sort(byId), rooms: [...coming.rooms, ...here.rooms].sort(byId), desks: [...coming.desks, ...here.desks] };
  }
  const buildings = coming.buildings.filter((b) => b.id !== headquarters), rooms = coming.rooms.filter((r) => r.building !== headquarters), inside = new Set(rooms.map((r) => r.id));
  if (!buildings.length) return here;
  const taken = new Set(here.buildings.map((b) => plotKey(b.plot))), all = buildings.map((b) => slanted(b.plot)), first = all[0]!, land = Array.from({ length: farthest + 1 }, (_, n) => ring(here.seed, n)).flat();
  const price = (p: Plot) => apart(p, middle) + (wild(here.seed, p) ? 3 : 0);
  let plots: Plot[] | undefined, best = Infinity;
  // Wherever the first of them could stand, the others follow from that.
  for (const to of land.map(slanted)) {
    const there = all.map((p) => plain({ q: p.q - first.q + to.q, r: p.r - first.r + to.r }));
    if (there.some((p) => taken.has(plotKey(p)) || apart(p, middle) > farthest)) continue;
    const cost = there.reduce((n, p) => n + price(p), 0);
    if (cost < best) [plots, best] = [there, cost];
  }
  if (!plots) {
    // Too many or too far apart to stay together, so each takes the nearest plot that is free.
    const free = land.filter((p) => !taken.has(plotKey(p))).map((p) => ({ p, cost: price(p) })).sort((a, b) => a.cost - b.cost);
    const order = buildings.map((b, i) => ({ i, far: apart(b.plot, middle) })).sort((a, b) => a.far - b.far);
    if (free.length < order.length) throw new NoSuchPlace('There is no land left for so many buildings.');
    plots = [];
    for (const [n, { i }] of order.entries()) plots[i] = free[n]!.p;
  }
  return {
    ...here,
    buildings: [...here.buildings, ...buildings.map((b, i) => ({ ...b, plot: plots[i]! }))].sort(byId),
    rooms: [...here.rooms, ...rooms].sort(byId), desks: [...here.desks, ...coming.desks.filter((d) => inside.has(d.room))],
  };
}
