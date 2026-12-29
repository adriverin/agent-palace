// Work on copies. If one change fails, the old campus stays intact.
import { landmarks, hues, motifs, sceneries, styles } from './catalogue.ts';
import { deskId, emptyConfig, ordered } from './allocate.ts';
import { hash } from './chance.ts';
import { sizes, type BuildingPlace, type CampusConfig, type CampusEdit, type TownPlace } from './config.ts';
import { samePlot, unclaimed } from './land.ts';
import { theMap } from './types.ts';

export const maxName = 80;
export class NoSuchPlace extends Error {
  readonly code = 'not_possible';
}
const refuse = (why: string): never => { throw new NoSuchPlace(why); };
const oneOf = (word: string, all: readonly string[], what: string) => all.includes(word) ? word : refuse(`There is no ${what} “${word}”.`);
type Place = TownPlace | BuildingPlace;
const scope = (p: Place) => 'town' in p ? p.town : theMap;
const fixed = (p: Place) => 'prefix' in p && !p.prefix;

export function edit(config: CampusConfig, edits: readonly CampusEdit[]): CampusConfig {
  let c = structuredClone(config);
  const town = (id: string) => c.towns.find((t) => t.id === id) ?? refuse('This town is not there any more.');
  const building = (id: string) => c.buildings.find((b) => b.id === id) ?? refuse('This building is not there any more.');
  const place = (id: string) => c.towns.find((t) => t.id === id) ?? building(id);
  for (const e of edits) switch (e.type) {
    case 'rename': {
      const name = e.name.replace(/\s+/g, ' ').trim();
      if (name.length > maxName) refuse(`A name can have ${maxName} letters at most.`);
      if (name) place(e.id).label = name;
      else delete place(e.id).label;
      break;
    }
    case 'recolour':
      if (!Number.isInteger(e.hue) || e.hue < 0 || e.hue >= hues) refuse('There is no such colour.');
      place(e.id).hue = e.hue;
      break;
    case 'style': place(e.id).style = oneOf(e.style, styles, 'style'); break;
    case 'landmark': town(e.id).landmark = oneOf(e.landmark, landmarks, 'landmark'); break;
    case 'scenery': town(e.id).scenery = oneOf(e.scenery, sceneries, 'scenery'); break;
    case 'motif': building(e.id).motif = oneOf(e.motif, [...motifs, 'bureau'], 'kind of room'); break;
    case 'hide':
      if (fixed(place(e.id))) refuse('The castle and town halls cannot be hidden.');
      place(e.id).hidden = true;
      break;
    case 'show': delete place(e.id).hidden; break;
    case 'move': {
      const p = place(e.id);
      if (fixed(p)) refuse('The castle and town halls stay in the middle.');
      if (p.closed || !unclaimed(c, scope(p)).some((f) => samePlot(f.plot, e.plot))) refuse('This plot is not free.');
      const old = [...c.towns, ...c.buildings].find((q) => q.closed && scope(q) === scope(p) && q.plot && samePlot(q.plot, e.plot));
      if (old) old.plot = null;
      p.plot = { col: e.plot.col, row: e.plot.row };
      break;
    }
    case 'swap': {
      const a = place(e.id), b = place(e.with);
      if (fixed(a) || fixed(b)) refuse('The castle and town halls stay in the middle.');
      if (a.closed || b.closed || scope(a) !== scope(b)) refuse('Only open places on the same map or in the same town can change places.');
      [a.plot, b.plot] = [b.plot, a.plot];
      break;
    }
    case 'seat': {
      const now = c.desks.find((d) => d.agent === e.agent);
      // A second page may have taken the last desk between the click and the launch.
      if (!now) break;
      const id = now.building, count = sizes[building(id).size]!;
      const spot = Array.from({ length: count }, (_, i) => i).find((i) => deskId(id, i) === e.desk);
      if (spot === undefined) return refuse('This desk is not in the building of its task.');
      const other = c.desks.find((d) => d.building === id && d.spot === spot);
      if (other?.agent) break;
      if (other) other.spot = now.spot;
      now.spot = spot;
      break;
    }
    case 'reseed': {
      // Keep the prefix history even when the user discards all the choices.
      const next = emptyConfig(e.seed?.trim().slice(0, 60) || hash(c.seed, 'again').toString(36));
      next.towns = c.towns.filter((t) => t.closed).map((t) => ({ ...t, plot: null }));
      next.buildings = c.buildings.filter((b) => b.closed && b.prefix).map((b) => ({ ...b, plot: null }));
      c = next;
      break;
    }
    default: refuse('There is no such change.');
  }
  return ordered(c);
}
