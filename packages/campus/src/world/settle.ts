// Puts the places of an imported campus into the one that is here.
import { allocate, ordered, emptyConfig } from './allocate.ts';
import type { CampusConfig, Plot } from './config.ts';
import { NoSuchPlace } from './edit.ts';
import { apart, farthest, middle, plotKey, ring, wild } from './land.ts';
import { castle } from './types.ts';

// Straight coordinates for the slanted rows: with these, moving all plots by the same amount keeps every distance.
const slanted = (p: Plot) => ({ q: p.col, r: p.row - (p.col - (p.col & 1)) / 2 });
const plain = ({ q, r }: { q: number; r: number }): Plot => ({ col: q, row: r + (q - (q & 1)) / 2 });

/** What somebody chose: where it differs from how it was built. */
function chosen<T extends object>(here: T | undefined, built: T | undefined, what: (keyof T)[]): Partial<T> {
  const all: Partial<T> = {};
  for (const k of what) if (here?.[k] !== undefined && here[k] !== built?.[k]) all[k] = here[k];
  return all;
}
/** Keep any changes the user made to the castle here. */
function keepLooks(here: CampusConfig, coming: CampusConfig): CampusConfig {
  const built = allocate(emptyConfig(here.seed), { projects: [], tasks: [], agents: [] }), of = <T extends { id: string }>(all: T[], id: string) => all.find((x) => x.id === id);
  return {
    ...coming,
    buildings: coming.buildings.map((b) => (b.id !== castle ? b : { ...b, ...chosen(of(here.buildings, b.id), of(built.buildings, b.id), ['label', 'hue', 'style', 'motif']) })),
  };
}

/** Translate every town by the same amount in the staggered grid. Its own land stays exactly as it was. */
export function settle(here: CampusConfig, coming: CampusConfig): CampusConfig {
  if (!here.towns.length) {
    if (!here.desks.length && coming.buildings.some((b) => b.id === castle)) return keepLooks(here, coming);
    // A director can already be working in the castle before the first project arrives.
    return ordered({
      ...coming, towns: [...coming.towns],
      buildings: [...here.buildings, ...coming.buildings.filter((b) => b.id !== castle)],
      desks: [...here.desks, ...coming.desks.filter((d) => d.building !== castle)],
    });
  }
  const towns = coming.towns;
  if (!towns.length) return here;
  const taken = new Set([plotKey(middle), ...here.towns.flatMap((t) => t.plot ? [plotKey(t.plot)] : [])]);
  const all = towns.map((t) => slanted(t.plot!)), first = all[0]!, land = Array.from({ length: farthest + 1 }, (_, n) => ring(here.seed, n)).flat();
  const price = (p: Plot) => apart(p, middle) + (wild(here.seed, p) ? 3 : 0);
  let plots: Plot[] | undefined, best = Infinity;
  // Wherever the first of them could stand, the others follow from that.
  for (const to of land.map(slanted)) {
    const there = all.map((p) => plain({ q: p.q - first.q + to.q, r: p.r - first.r + to.r }));
    if (there.some((p) => taken.has(plotKey(p)) || apart(p, middle) > farthest)) continue;
    const cost = there.reduce((n, p) => n + price(p), 0);
    if (cost < best) [plots, best] = [there, cost];
  }
  if (!plots) throw new NoSuchPlace('There is no land left where these towns can stay together.');
  return ordered({
    ...here, towns: [...here.towns, ...towns.map((t, i) => ({ ...t, plot: plots[i]! }))],
    buildings: [...here.buildings, ...coming.buildings.filter((b) => b.id !== castle)],
    desks: [...here.desks, ...coming.desks.filter((d) => d.building !== castle)],
  });
}
