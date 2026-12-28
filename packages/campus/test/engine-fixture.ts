// Small worlds independent of the generator. The two stands are equally far from the middle.
import { buildingId, castle, Ground, theMap, townHallId, townId, type Building, type World } from '../src/world/types.ts';

export function fixture(place = theMap): World {
  const map = place === theMap, project = 'Beacon', ground = new Uint8Array(48 * 32), solid = ground.slice();
  const make = (x: number, kind: Building['kind']): Building => {
    const prefix = kind === 'task' ? 'UT' : '', id = map ? castle : prefix ? buildingId(project, prefix) : townHallId(project);
    const rect = { x, y: 4, w: 12, h: 9 }, doors = [x + 5, x + 6].map(x => ({ x, y: 12 }));
    for (let j = 4; j <= 12; j++) for (let i = x; i < x + 12; i++) {
      const k = j * 48 + i, wall = i === x || i === x + 11 || j === 4 || j === 12;
      ground[k] = wall ? Ground.wall : Ground.floor;
      if (wall) solid[k] = 1;
    }
    for (const d of doors) { ground[576 + d.x] = Ground.door; solid[576 + d.x] = 0; }
    const desks = [x + 3, x + 7].map((u, i) => {
      for (const y of [7, 8]) solid.fill(1, y * 48 + u, y * 48 + u + 2);
      return { id: id + i, agent: i ? id + '/one' : null, at: { x: u, y: 7 }, seat: { x: u, y: 8 }, stand: { x: u + (i ? -1 : 1), y: 9 }, facing: 'up' as const };
    });
    return { id, prefix, project: map ? '' : project, kind, name: kind, rect, plot: rect, size: 0, floors: [{ x: x + 1, y: 5, w: 10, h: 7 }], roofs: [rect], doors, desks, hue: 3, style: 'stone', motif: 'library', sign: { x: x + 4, y: 13 } };
  };
  const rect = { x: 30, y: 4, w: 12, h: 10 };
  return {
    revision: place, place, bounds: { x: 0, y: 0, w: 48, h: 32 }, spawn: { x: 21, y: 23 }, ground, solid,
    buildings: map ? [make(10, 'castle')] : [make(10, 'hall'), make(30, 'task')],
    towns: map ? [{ id: townId(project), project, name: project, rect, plot: rect, gate: { x: 35, y: 13, w: 2, h: 1 }, stand: { x: 35, y: 14 }, houses: [{ at: { x: 31, y: 7, w: 3, h: 3 }, hue: 6, style: 'brick' }], hue: 1, style: 'stone', landmark: 'lighthouse', landmarkAt: { x: 36, y: 7, w: 4, h: 4 }, sign: { x: 34, y: 14 } }] : [],
    exits: map ? [] : [{ x: 20, y: 25, w: 3, h: 1 }], landmark: map ? null : { kind: 'lighthouse', at: { x: 24, y: 15, w: 4, h: 4 } },
    vacant: { rect: { x: 4, y: 18, w: 8, h: 5 }, sign: { x: 8, y: 22 }, stand: { x: 8, y: 23 } }, scenery: map ? 'pines' : 'coast', props: [],
  };
}
