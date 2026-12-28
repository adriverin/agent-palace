// Where everything is. The daemon keeps a `CampusConfig`; `generate` turns it into a `World`.
// Nothing in here changes because an agent works: that is the scene (../scene/types.ts).
// Units are tiles, whole numbers, with y pointing down.

export interface Point {
  x: number;
  y: number;
}
export interface Rect extends Point {
  w: number;
  h: number;
}

/**
 * Stable ids. A project is known by its name, as everywhere in the app. A task can be renamed, but its
 * prefix stays for good, so that is what a room goes by. A desk goes by the key of its session or planned agent.
 */
export const buildingId = (project: string) => `b:${project}`;
export const roomId = (project: string, prefix: string) => `r:${project}\n${prefix}`;
/** Where those are who direct or talk about all projects. */
export const headquarters = 'b:*';
/** The office of a project, and the one of the headquarters (`null`). */
export const officeId = (project: string | null) => `r:${project ?? '*'}\n`;
/** The hall and the corridors of a building. */
export const hallId = (building: string) => `h:${building.slice(2)}`;
/**
 * A project that fills its building gets a second house, on another plot. It has the id of the first and
 * `\n2` behind it, and so has the part of a room that is there. `firstOf` gives the id without that, by
 * which the page knows the project or the task.
 */
export const firstOf = (id: string) => { const [a = '', ...rest] = id.split('\n'); return a.startsWith('r:') ? `${a}\n${rest[0] ?? ''}` : a; };

/** What a tile is made of. The engine decides how that looks. */
export const Ground = { grass: 0, meadow: 1, path: 2, plaza: 3, water: 4, bridge: 5, floor: 6, wall: 7, door: 8 } as const;
export type Ground = (typeof Ground)[keyof typeof Ground];

/** Something that stands somewhere: a tree, a fountain, a bookcase. `at` is its top left tile. */
export interface Prop {
  /** From an open list, such as `tree`, `lamp`, `bookcase`. The engine draws a plain crate for one that it does not know. */
  kind: string;
  at: Point;
  w: number;
  h: number;
  /** Picks one of several looks. Any whole number from 0. */
  variant: number;
}

export interface Desk {
  /** Stable, also when somebody else sits there later. */
  id: string;
  /** The key of a session or a planned agent. Null: free. */
  agent: string | null;
  /** The top left tile of the desk, which is 2 wide and 1 high. */
  at: Point;
  /** Where the agent sits, and which way it looks. */
  seat: Point;
  facing: 'up' | 'down';
  /** Where the user's character stands to talk to it. Always reachable. */
  stand: Point;
}

export interface Room {
  id: string;
  building: string;
  /** `task`: a task of the project. `office`: for those who direct or talk about the project. `hall`: behind the entrance, belongs to nobody. */
  kind: 'task' | 'office' | 'hall';
  /** As the user sees it. Not an id. */
  name: string;
  /** The prefix of its task. Empty for the others. */
  prefix: string;
  /** All parts of it, without the walls. A room that was extended has several. */
  parts: Rect[];
  doors: Point[];
  desks: Desk[];
  /** The index of its colours. The engine has at least 12 and wraps around. */
  hue: number;
  /** What makes it recognisable from the inside, such as `library` or `greenhouse`. An open list. */
  motif: string;
  /** Where its name goes. */
  sign: Point;
  /** Its task is gone, and its place is kept. */
  archived: boolean;
}

export interface Building {
  id: string;
  /** Empty for the headquarters and for work without a project. */
  project: string;
  name: string;
  /** With its walls. */
  rect: Rect;
  /** With what belongs to it outside. No other building comes in here. */
  plot: Rect;
  doors: Point[];
  rooms: Room[];
  hue: number;
  /** An open list, such as `brick`, `glass`, `timber`. */
  style: string;
  /** What stands before it and can be seen from afar, such as `windmill` or `obelisk`. No two neighbours have the same. */
  landmark: string;
  landmarkAt: Rect;
  sign: Point;
  archived: boolean;
  /**
   * What is under a roof, in pieces, each with its walls: a building is seldom a plain rectangle, and `rect`
   * is only what goes around all of it. Pieces overlap by the walls that they share.
   */
  roofs?: Rect[];
}

/** Never write into one: worlds that follow each other share the parts that did not change. */
export interface World {
  /** Two worlds with the same one are the same. */
  revision: string;
  bounds: Rect;
  /** Where the character stands the first time. */
  spawn: Point;
  /** Row by row over `bounds`: what each tile is made of, as in `Ground`. */
  ground: Uint8Array;
  /** Also row by row. 1: nobody can walk there. Includes walls, water, desks and large props. */
  solid: Uint8Array;
  buildings: Building[];
  props: Prop[];
}
