// What the page can ask of the engine, and what it hears from it. The engine draws a world and a scene,
// moves the character and the camera, and knows nothing about sessions, the daemon or React.
import type { Scene } from '../scene/types.ts';
import type { Point, World } from '../world/types.ts';

/** How much is shown, from far away to close up. Follows from the zoom. */
export type Level = 'campus' | 'building' | 'room' | 'desk';
export type Target = { kind: 'building' | 'room'; id: string } | { kind: 'agent'; key: string } | { kind: 'point'; at: Point };

/** Where the user is. Kept by the page, so that it is the same after a reload. */
export interface Viewpoint {
  /** The character, in tiles, not always whole. */
  at: Point;
  zoom: number;
  /** Null while the camera follows the character. */
  camera: Point | null;
}
export interface Where {
  building: string | null;
  room: string | null;
  level: Level;
}

/** Something that happened and is shown once. */
export type Signal =
  /** `from` gave `to` something to do. */
  | { kind: 'delegate'; from: string; to: string }
  | { kind: 'finished' | 'failed' | 'asked' | 'arrived'; agent: string };

export interface EngineEvents {
  /** The character stands by this agent, or by none any more. The page shows the hint for the key. */
  onNear(agent: string | null): void;
  /** The user wants to see it: with the key next to it, or by a click. */
  onOpen(target: Target): void;
  /** The character or the camera came to another place. Not for every step. */
  onWhere(where: Where): void;
  /** It came to rest somewhere, so this is worth keeping. */
  onSettled(view: Viewpoint): void;
  /** It cannot go on, for example without WebGL. The page then says so and offers the dashboard. */
  onFailed(why: string): void;
}

export interface EngineOptions {
  /** The engine fills it, follows its size and removes from it what it added. */
  host: HTMLElement;
  world: World;
  scene: Scene;
  dark: boolean;
  /** The user asked the system for less motion: jumps in place of travel, and no idle movement. */
  still: boolean;
  view?: Viewpoint;
  on: Partial<EngineEvents>;
}

export interface Engine {
  /** The character and the camera stay where they are, unless something was built there. A walk goes on, by another way if it has to. Costs little if only desks changed. */
  setWorld(world: World): void;
  setScene(scene: Scene): void;
  signal(s: Signal): void;
  setLook(look: { dark?: boolean; still?: boolean }): void;
  /** False while the user types somewhere or a dialog is open: then no key moves the character. */
  setKeys(on: boolean): void;
  /** Marks an agent, for example while its conversation is open. */
  select(agent: string | null): void;
  /** Brings the character there. `walk`: along a path that it finds. `jump`: at once, with a short fade. False if there is no such place. */
  goTo(target: Target, how: 'walk' | 'jump'): boolean;
  /** Zooms to one level, around the character or where the camera is. */
  setLevel(level: Level): void;
  /** Covered on the left and right by columns and panels, in CSS pixels, so that the character stays in the visible part. */
  setInsets(insets: { left: number; right: number; top: number; bottom: number }): void;
  view(): Viewpoint;
  /** For the benchmark and the checks. */
  stats(): {
    fps: number; frameMs: number; drawn: number; agents: number; sleeping: boolean;
    /** What is written on the picture, and where, in CSS pixels of the canvas. `large` is one that opened over the others. */
    cards: readonly { id: string; x: number; y: number; w: number; h: number; large: boolean }[];
  };
  destroy(): void;
}

export type CreateEngine = (o: EngineOptions) => Promise<Engine>;
