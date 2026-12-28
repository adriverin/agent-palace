// What was decided about places, and nothing else: the only thing about the campus that is stored.
// `allocate` adds to it, an edit by the user changes it, and `generate` makes a world of it.
import type { Point, Rect } from './types.ts';

export const configFormat = 1;

/** One of the places for buildings, counted from the headquarters at 0, 0. Every other column stands half a plot lower. */
export interface Plot {
  col: number;
  row: number;
}

export interface BuildingPlace {
  /** As from `buildingId`. A second house of the same project has `\n2` behind it. */
  id: string;
  /** Empty for the headquarters and for work without a project. */
  project: string;
  plot: Plot;
  /** What all chance in it is drawn from: its floor plan and its garden. Stays when it is moved or renamed, also into another campus. */
  dice: number;
  style: string;
  hue: number;
  landmark: string;
  /** What the user calls it, if not by the name of the project. */
  label?: string;
  archived: boolean;
}

/** A piece of the floor plan of a building that belongs to a room. Piece 0 of a slot is the room as first built, the others are annexes behind it. */
export interface RoomPart {
  slot: number;
  piece: number;
}
export interface RoomPlace {
  /** As from `roomId` or `officeId`. */
  id: string;
  building: string;
  kind: 'task' | 'office';
  /** Of its task. Empty for an office. */
  prefix: string;
  /** The name of its task. */
  name: string;
  /** In the order in which they were added, which only ever grows. */
  parts: RoomPart[];
  dice: number;
  motif: string;
  hue: number;
  /** What the user calls it, if not by the name of the task. */
  label?: string;
  archived: boolean;
}

/** A desk that somebody has. Free ones follow from the rooms. */
export interface DeskPlace {
  room: string;
  /** Which of its `parts`, and which desk in there. */
  part: number;
  spot: number;
  /** The key of a session or a planned agent. Null: kept free for a manager that came with an imported campus. */
  agent: string | null;
  /** Its terminal was closed elsewhere, so it has no card at the moment. The desk counts as free, but it is given away last, in case it comes back. */
  away?: true;
  kept?: { role: 'manager' | 'guide'; agent: string; name: string };
}

export interface CampusConfig {
  format: typeof configFormat;
  seed: string;
  /** Each list is in the order of its ids, so that the same campus is always the same text. */
  buildings: BuildingPlace[];
  rooms: RoomPlace[];
  desks: DeskPlace[];
}

/** What there is to find a place for. `createdAt` decides who comes first, never the order of the lists. */
export interface Entities {
  /** Every project, also one that only its agents tell of. */
  projects: { name: string; createdAt: number }[];
  tasks: { project: string; prefix: string; name: string; createdAt: number }[];
  agents: {
    key: string;
    /** Null: it directs or talks about all projects. */
    project: string | null;
    /** Of its task. Empty: it belongs in the office. */
    prefix: string;
    createdAt: number;
    /** The user marked it as done, so its desk can go to another when the room is full. */
    done: boolean;
    /** It has no card at the moment. It keeps the desk that it had until somebody needs that, and never gets one. */
    away?: boolean;
    /** For those in an office. */
    role?: 'manager' | 'guide';
  }[];
}

/**
 * What the user can change. `id` is that of a building or a room. All edits of one call are made, or none.
 * To take one back, send the edit with the old value, which is in the `CampusConfig` from before.
 */
export type CampusEdit =
  /** An empty name: back to that of the project or the task, which is not renamed by this. */
  | { type: 'rename'; id: string; name: string }
  | { type: 'recolour'; id: string; hue: number }
  /** From the lists `styles`, `landmarks` and `motifs`. */
  | { type: 'style'; id: string; style: string }
  | { type: 'landmark'; id: string; landmark: string }
  | { type: 'motif'; id: string; motif: string }
  /** To a free plot, from `freePlots`. */
  | { type: 'move'; id: string; plot: Plot }
  /** Two buildings change places, or two rooms of the same building. */
  | { type: 'swap'; id: string; with: string }
  /** A room to a free part of its building, from `freeSlots`. */
  | { type: 'move_room'; id: string; slot: number }
  /** To a free desk in its room, by the id of the `Desk`. */
  | { type: 'seat'; agent: string; desk: string }
  /** Takes away an archived building or room. Its place is free then. Cannot be taken back. */
  | { type: 'clear'; id: string }
  /** A new campus: every place is given out again, and what the user chose is lost. Cannot be taken back, except by sending the old seed, which does not bring back what was chosen. */
  | { type: 'reseed'; seed?: string };

/** A plot where a building could go, and the land that belongs to it. */
export interface FreePlot {
  plot: Plot;
  rect: Rect;
  /** How far it is from the headquarters, in plots. */
  ring: number;
}
/** A part of a building where a room could go. */
export interface FreeSlot {
  slot: number;
  rect: Rect;
  /** How many desks it has at first. */
  desks: number;
  door: Point;
}
