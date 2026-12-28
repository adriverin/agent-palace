// What the user changes themselves. All edits of one call are made, or none: each throws a sentence
// that can be shown if it is not possible.
import { landmarks, hues, motifs, styles } from './catalogue.ts';
import { deskId, Draft, emptyConfig } from './allocate.ts';
import { hash } from './chance.ts';
import type { BuildingPlace, CampusConfig, CampusEdit, RoomPlace } from './config.ts';
import { freePlots, samePlot } from './land.ts';
import { firstOf, headquarters } from './types.ts';

export const maxName = 80;
export class NoSuchPlace extends Error {
  readonly code = 'not_possible';
}
const refuse = (why: string): never => { throw new NoSuchPlace(why); };

export function edit(config: CampusConfig, edits: readonly CampusEdit[]): CampusConfig {
  let c = new Draft(config);
  const building = (id: string): BuildingPlace => c.buildings.get(id) ?? refuse('This building is not there any more.');
  const room = (id: string): RoomPlace => c.rooms.get(id) ?? refuse('This room is not there any more.');
  /** A building with its further houses, or a room with its parts in those. */
  const both = (id: string): (BuildingPlace | RoomPlace)[] => (c.buildings.has(id) ? c.houses(firstOf(id)) : c.rooms.has(id) ? c.chambers(firstOf(id)) : refuse('This place is not there any more.'));
  const oneOf = (word: string, all: readonly string[], what: string) => (all.includes(word) ? word : refuse(`There is no ${what} “${word}”.`));
  /** Seats everybody of a room again, in the same order, after it got other parts. */
  const settle = (r: RoomPlace, seated: Draft['desks']) => {
    for (const d of seated) {
      let desk = c.freeDesk([r]);
      while (!desk && c.extend(r)) desk = c.freeDesk([r]);
      c.desks.push({ ...d, ...(desk ?? refuse(`“${r.label ?? r.name}” does not fit there with everybody who has a desk in it.`)) });
    }
  };
  const leave = (r: RoomPlace) => {
    const seated = c.desks.filter((d) => d.room === r.id);
    c.desks = c.desks.filter((d) => d.room !== r.id);
    return seated;
  };

  for (const e of edits) switch (e.type) {
    case 'rename': {
      const name = e.name.replace(/\s+/g, ' ').trim();
      if (name.length > maxName) refuse(`A name can have ${maxName} letters at most.`);
      for (const p of both(e.id)) if (name) p.label = name; else delete p.label;
      break;
    }
    case 'recolour':
      if (!Number.isInteger(e.hue) || e.hue < 0 || e.hue >= hues) refuse('There is no such colour.');
      for (const p of both(e.id)) p.hue = e.hue;
      break;
    case 'style': oneOf(e.style, styles, 'style'); for (const b of c.houses(firstOf(building(e.id).id))) b.style = e.style; break;
    case 'landmark':
      if (building(e.id).id === headquarters) refuse('The clock tower is what the headquarters are known by.');
      building(e.id).landmark = oneOf(e.landmark, landmarks, 'landmark');
      break;
    case 'motif':
      if (room(e.id).kind !== 'task') refuse('An office always looks like an office.');
      for (const r of c.chambers(firstOf(e.id))) r.motif = oneOf(e.motif, motifs, 'kind of room');
      break;
    case 'move': {
      const b = building(e.id);
      if (b.id === headquarters) refuse('The headquarters stand in the middle.');
      if (!freePlots({ seed: c.seed, buildings: [...c.buildings.values()] }).some((f) => samePlot(f.plot, e.plot))) refuse('This plot is not free.');
      b.plot = { col: e.plot.col, row: e.plot.row };
      break;
    }
    case 'swap': {
      if (e.id === e.with) break;
      if (c.buildings.has(e.id) || c.buildings.has(e.with)) {
        const a = building(e.id), b = building(e.with);
        if ([a, b].some((x) => x.id === headquarters)) refuse('The headquarters stand in the middle.');
        [a.plot, b.plot] = [b.plot, a.plot];
        break;
      }
      const a = room(e.id), b = room(e.with);
      if (a.building !== b.building) refuse('Only rooms of the same building can change places.');
      if (a.kind === 'office' || b.kind === 'office') refuse('The office stays by the entrance.');
      const atA = leave(a), atB = leave(b);
      [a.parts, b.parts] = [b.parts, a.parts];
      settle(a, atA);
      settle(b, atB);
      break;
    }
    case 'move_room': {
      const r = room(e.id);
      if (r.kind === 'office') refuse('The office stays by the entrance.');
      if (!c.freeSlots(building(r.building)).includes(e.slot)) refuse('This part of the building is not free.');
      const seated = leave(r);
      r.parts = [{ slot: e.slot, piece: 0 }];
      settle(r, seated);
      break;
    }
    case 'seat': {
      const now = c.desks.find((d) => d.agent === e.agent) ?? refuse('This agent has no desk.');
      let to: Pick<typeof now, 'room' | 'part' | 'spot'> | undefined;
      for (const r of c.chambers(firstOf(now.room))) for (const [part, p] of r.parts.entries()) for (let spot = 0; spot < c.spotsOf(r, p); spot++) if (deskId(r.id, part, spot) === e.desk) to = { room: r.id, part, spot };
      if (!to) refuse('This desk is not in the room of its task. Give the agent another task first.');
      const other = c.desks.find((d) => d.room === to!.room && d.part === to!.part && d.spot === to!.spot);
      // One that is away, or that is only expected, has a desk that looks free. They change places.
      if (other && other !== now && other.agent !== null && !other.away) refuse('Somebody else has this desk.');
      if (other && other !== now) Object.assign(other, { room: now.room, part: now.part, spot: now.spot });
      Object.assign(now, to);
      break;
    }
    case 'clear': {
      const b = c.buildings.get(e.id), all = both(e.id);
      if (all.some((p) => !p.archived) || (!b && c.rooms.get(e.id)!.kind === 'office')) refuse('Only what is archived can be cleared.');
      const gone = new Set(b ? [...c.rooms.values()].filter((r) => all.some((h) => h.id === r.building)).map((r) => r.id) : all.map((r) => r.id));
      for (const id of gone) c.rooms.delete(id);
      c.desks = c.desks.filter((d) => !gone.has(d.room));
      if (b) for (const h of all) c.buildings.delete(h.id);
      // A further house with nothing left in it goes too, if none comes after it.
      else for (const h of c.houses(firstOf(c.buildings.get((all[0] as RoomPlace).building)!.id)).slice(1).reverse()) {
        if ([...c.rooms.values()].some((r) => r.building === h.id)) break;
        c.buildings.delete(h.id);
      }
      break;
    }
    case 'reseed': c = new Draft(emptyConfig(e.seed?.trim().slice(0, 60) || hash(c.seed, 'again').toString(36))); break;
    default: refuse('There is no such change.');
  }
  return c.done();
}
