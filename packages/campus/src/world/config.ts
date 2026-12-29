// What was decided about places, and nothing else: the only thing about the campus that is stored.
// `allocate` adds to it, an edit by the user changes it, and `generate` makes worlds of it.
//
// What is stored and what is shown are two things. A task that is done stays in here as `closed`, with its
// place and its looks, and comes back to them when it is opened again. No world shows it until then.
import type { Point, Rect } from './types.ts';

export const configFormat = 2;

/** How many desks a building of each size has. An agent beyond the last has no desk and is only counted. */
export const sizes = [2, 6, 12, 20] as const;

/**
 * A place on the map or in a town, counted from the middle at 0, 0. Every other column stands half a plot lower. It is an order and
 * not a measure: what is free or closed takes up no land, so the next one in a column stands right behind (land.ts).
 */
export interface Plot {
  col: number;
  row: number;
}

interface Place {
  /** From `townId` or `buildingId`. */
  id: string;
  /** Null: it is closed, and others needed its place. It gets another one when it is opened again. */
  plot: Plot | null;
  /** What all chance in it is drawn from. Stays when it is moved or renamed, also into another campus. */
  dice: number;
  hue: number;
  style: string;
  /** What the user calls it, if not by the name of the project or the task. */
  label?: string;
  /** Nothing is open there. Counts up, so that the smallest has been closed for longest. */
  closed?: number;
  /** The user does not want to see this town or task on the campus. The dashboard shows it as before. */
  hidden?: true;
}
export interface TownPlace extends Place {
  /** Empty for work without a project. */
  project: string;
  landmark: string;
  scenery: string;
}
export interface BuildingPlace extends Place {
  /** The id of its town, or `theMap` for the castle. */
  town: string;
  /** Of its task. Empty for the hall and the castle. */
  prefix: string;
  /** The name of its task. */
  name: string;
  /** An index into `sizes`. */
  size: number;
  motif: string;
}

/** A desk that somebody has. Free ones follow from the size of the building. */
export interface DeskPlace {
  building: string;
  /** Which one, from 0. The same number is the same place in every size that has it. */
  spot: number;
  /** The key of a session or a planned agent. Null: kept free for a manager that came with an imported campus. */
  agent: string | null;
  kept?: { role: 'manager' | 'guide'; agent: string; name: string };
}

export interface CampusConfig {
  format: typeof configFormat;
  seed: string;
  /** Each list is in the order of its ids, so that the same campus is always the same text. */
  towns: TownPlace[];
  buildings: BuildingPlace[];
  desks: DeskPlace[];
}

/** What there is to find a place for: only what is open. `createdAt` decides who comes first, never the order of the lists. */
export interface Entities {
  /** Every project that the dashboard lists. */
  projects: { name: string; createdAt: number }[];
  /** Those with somebody who is not done, and those where nobody has been yet. */
  tasks: { project: string; prefix: string; name: string; createdAt: number }[];
  /** Those with a card on the dashboard that are not done, and planned ones. */
  agents: {
    key: string;
    /** Null: it directs or talks about all projects. */
    project: string | null;
    /** Of its task. Empty: it belongs in the hall. */
    prefix: string;
    createdAt: number;
    /** It works or needs the user. In a full building it takes the desk of one that does neither. */
    busy: boolean;
    /** For those in the hall or the castle. */
    role?: 'manager' | 'guide';
  }[];
}

/**
 * What the user can change. `id` is that of a town or a building. All edits of one call are made, or none.
 * To take one back, send the edit with the old value, which is in the `CampusConfig` from before.
 */
export type CampusEdit =
  /** An empty name: back to that of the project or the task, which is not renamed by this. */
  | { type: 'rename'; id: string; name: string }
  | { type: 'recolour'; id: string; hue: number }
  /** From the lists `styles`, `landmarks`, `sceneries` and `motifs`. Landmark and scenery are those of a town, a motif is that of a building. */
  | { type: 'style'; id: string; style: string }
  | { type: 'landmark'; id: string; landmark: string }
  | { type: 'scenery'; id: string; scenery: string }
  | { type: 'motif'; id: string; motif: string }
  /** To a free plot, from `freePlots`: a town on the map, a building in its town. The hall and the castle stay in the middle. */
  | { type: 'move'; id: string; plot: Plot }
  /** Two towns change places, or two buildings of the same town. */
  | { type: 'swap'; id: string; with: string }
  /** To a free desk in its building, by the id of the `Desk`. */
  | { type: 'seat'; agent: string; desk: string }
  /** Takes a town or the building of a task off the campus, and brings it back to where it was. */
  | { type: 'hide' | 'show'; id: string }
  /** A new campus: every place is given out again, and what the user chose is lost. Cannot be taken back, except by sending the old seed, which does not bring back what was chosen. */
  | { type: 'reseed'; seed?: string };

/** A plot where a town or a building could go, and the land that it would get. */
export interface FreePlot {
  plot: Plot;
  rect: Rect;
  /** How far it is from the middle, in plots. */
  ring: number;
  /** A closed one is remembered here, and would lose the place. */
  kept: boolean;
}
export type { Point };
