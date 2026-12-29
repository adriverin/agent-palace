// Where everything is. The daemon keeps a `CampusConfig`; `generate` turns it into a `World`.
// Nothing in here changes because an agent works: that is the scene (../scene/types.ts).
// Units are tiles, whole numbers, with y pointing down.
//
// There is one world for the map, where each project is a town, and one for each town, where each task is a
// building. Only one of them is shown at a time. A world has only what is open: a task that is done or a
// project or task that is hidden is not in it, although the config remembers its place.

export interface Point {
  x: number;
  y: number;
}
export interface Rect extends Point {
  w: number;
  h: number;
}

/** The world with all towns. */
export const theMap = 'map';
/**
 * Stable ids. A project is known by its name, as everywhere in the app. A task can be renamed, but its
 * prefix stays for good, so that is what a building goes by. A desk goes by the key of its session or planned agent.
 */
export const townId = (project: string) => `t:${project}`;
// A folder may itself be named "*". Its hall must never share the castle's desks.
export const buildingId = (project: string, prefix: string) => project === '*' && !prefix ? 'b:*' : `b:${project}\n${prefix}`;
/** Where those are who direct or talk about a project. In the middle of its town. */
export const townHallId = (project: string) => buildingId(project, '');
/** The same for all projects. The only building on the map, in its middle. */
export const castle = 'b:*\n';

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
  /** Stable, also when somebody else sits there later and when the building grows. */
  id: string;
  /** The key of a session or a planned agent. Null: free, so an agent can be added there. */
  agent: string | null;
  /** The top left tile of the desk, which is 2 wide and 1 high. */
  at: Point;
  /** Where the agent sits, and which way it looks. */
  seat: Point;
  facing: 'up' | 'down';
  /** Where the user's character stands to talk to it. Always reachable. */
  stand: Point;
}

/** One task, or one of the two kinds of office. It is a single room: whoever is in it sees everybody. */
export interface Building {
  id: string;
  /** `task`: a task of the project. `hall`: the town hall. `castle`: for all projects. */
  kind: 'task' | 'hall' | 'castle';
  /** Empty for the castle and for work without a project. */
  project: string;
  /** The prefix of its task. Empty for the others. */
  prefix: string;
  /** As the user sees it. Not an id. */
  name: string;
  /** With its walls. */
  rect: Rect;
  /** Its land: the building and the street before it. No other building comes in here. It is only as large as it has to be now, see land.ts. */
  plot: Rect;
  /** An index into `sizes` in config.ts. */
  size: number;
  /** The inside, without the walls. More than one if it is not a plain rectangle. */
  floors: Rect[];
  /** The whole building from above, in pieces, each with its walls. It has no roof: the name is older than that. */
  roofs: Rect[];
  doors: Point[];
  desks: Desk[];
  /** The index of its colours. The engine has at least 12 and wraps around. */
  hue: number;
  /** An open list, such as `brick`, `glass`, `timber`. */
  style: string;
  /** What makes it recognisable from the inside, such as `library` or `greenhouse`. An open list. */
  motif: string;
  /** Where its name goes. */
  sign: Point;
}

/** A project on the map. */
export interface Town {
  id: string;
  /** Empty for work without a project. */
  project: string;
  name: string;
  /** Its land on the map, with the street before it. */
  plot: Rect;
  /** Around everything of it that is drawn. */
  rect: Rect;
  /** Going onto one of these tiles leads into the town. */
  gate: Rect;
  /** Where one stands after coming out of it. Always reachable, and not on the gate. */
  stand: Point;
  /** One small house for each open task, in the colours of its building, up to a number that the generator chooses. */
  houses: { at: Rect; hue: number; style: string }[];
  hue: number;
  style: string;
  /** What can be seen from afar, such as `windmill` or `obelisk`. No two neighbours have the same. It also stands in the middle of the town itself. */
  landmark: string;
  landmarkAt: Rect;
  sign: Point;
}

/** Where the next task would be built, or on the map the next project. A site with a sign that invites to add one. */
export interface Vacant {
  rect: Rect;
  sign: Point;
  /** Where the character stands to read it. Always reachable. */
  stand: Point;
}

/** Never write into one: worlds that follow each other share the parts that did not change. */
export interface World {
  /** Two worlds with the same one are the same. */
  revision: string;
  /** `theMap` or the id of a town. */
  place: string;
  bounds: Rect;
  /** Where the character stands the first time. In a town, inside its gate. */
  spawn: Point;
  /** Row by row over `bounds`: what each tile is made of, as in `Ground`. */
  ground: Uint8Array;
  /** Also row by row. 1: nobody can walk there. Includes walls, water, desks and large props. */
  solid: Uint8Array;
  /** In a town, its hall and its tasks. On the map, only the castle. */
  buildings: Building[];
  /** Only on the map. */
  towns: Town[];
  /** Tiles that lead out to the map. Empty on the map. */
  exits: Rect[];
  /** In a town. It also stands on the map. */
  landmark: { kind: string; at: Rect } | null;
  vacant: Vacant | null;
  /** What grows there and in which colours, so that one knows at once which town it is. An open list, such as `blossom`, `autumn`, `pines`, `coast`. */
  scenery: string;
  props: Prop[];
}
