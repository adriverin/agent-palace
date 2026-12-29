// What is within reach of the character. The engine does what this says when it gets the key E, and the page says
// beforehand what that will be. Both ask here, so that they cannot differ. No drawing, so the page can be tested with it.
import { Ground, theMap, type Building, type Point, type Rect, type World } from '../world/types.ts';

/** Who stands less than this from the `stand` of a desk, in tiles, is beside whoever sits there. The same for a sign. */
export const beside = 1.45;
/** So close to a gate or a way out one goes through, and so close to a building one is at its door. */
const gate = 2;
export const door = 3.2;

export const contains = (r: Rect, p: Point): boolean => p.x >= r.x && p.x < r.x + r.w && p.y >= r.y && p.y < r.y + r.h;
/** From the edge of something. Within it: none. */
export const distance = (r: Rect, p: Point): number => Math.hypot(Math.max(r.x - p.x, 0, p.x - r.x - r.w), Math.max(r.y - p.y, 0, p.y - r.y - r.h));
/** From the middle of a tile. */
export const fromTile = (tile: Point, p: Point): number => Math.hypot(tile.x + 0.5 - p.x, tile.y + 0.5 - p.y);

/** What belongs to a building. Not every one fills all of its rectangle. */
export const built = (ground: number): boolean => ground === Ground.floor || ground === Ground.wall || ground === Ground.door;
const around = ({ buildings, ground, bounds: b }: World, at: Point): Building | undefined =>
  buildings.find((x) => contains(x.rect, at) && built(ground[(Math.floor(at.y) - b.y) * b.w + Math.floor(at.x) - b.x]!));

/** The world that one gets to from here, or the building that one is in or at. Counts where one is not beside somebody, a free desk or a site. */
export function ahead(world: World, at: Point): { gate: string } | { building: string } | null {
  const town = world.towns.find((t) => distance(t.gate, at) < gate || fromTile(t.stand, at) < beside);
  if (town) return { gate: town.id };
  if (world.exits.some((r) => distance(r, at) < gate)) return { gate: theMap };
  const b = around(world, at) ?? world.buildings.find((x) => x.doors.some((d) => fromTile(d, at) < door));
  return b ? { building: b.id } : null;
}
/** Whether one is with this agent. */
export const isWith = (world: World, agent: string, at: Point): boolean => world.buildings.some((b) => b.desks.some((d) => d.agent === agent && fromTile(d.stand, at) < beside));

/** Something that stands somewhere, and its door. */
export interface Anchor { id: string; door: Point }
const anchors = (w: World) => [...w.buildings.map((b) => ({ id: b.id, door: b.doors.at(-1)!, land: b.plot })), ...w.towns.map((t) => ({ id: t.id, door: { x: t.gate.x + 1, y: t.gate.y }, land: t.plot }))];
/**
 * What stands nearest. Where a place is can change when its neighbours grow or close (world/land.ts), so a position only means something
 * together with this. `also`: it has to be in this world too.
 */
export function anchorOf(world: World, at: Point, also = world): Anchor | null {
  const there = also === world ? null : new Set([...also.buildings, ...also.towns].map((p) => p.id));
  let best: Anchor | null = null, least = Infinity;
  for (const { id, door, land } of anchors(world)) {
    const d = there && !there.has(id) ? Infinity : distance(land, at);
    if (d < least) { least = d; best = { id, door: { ...door } }; }
  }
  return best;
}
/** How far that has moved since. */
export function moved(world: World, from: Anchor | null | undefined): Point {
  const now = from && anchors(world).find((a) => a.id === from.id);
  return now ? { x: now.door.x - from.door.x, y: now.door.y - from.door.y } : { x: 0, y: 0 };
}
