// What the page can ask of the engine, and what it hears from it. The engine draws a world and a scene,
// moves the character and the camera, and knows nothing about sessions, the daemon or React.
import type { Scene } from '../scene/types.ts';
import type { Point, Rect, World } from '../world/types.ts';
import type { Anchor } from './reach.ts';

/** How much is shown, from far away to close up. `map` is the world with all towns, the others follow from the zoom in a town or at the castle. */
export type Level = 'map' | 'town' | 'building' | 'desk';
export type Target =
  | { kind: 'town' | 'building'; id: string }
  | { kind: 'agent'; key: string }
  /** A free one, by the id of the `Desk`. */
  | { kind: 'desk'; id: string }
  /** The site for the next task, or on the map for the next project. */
  | { kind: 'vacant' }
  | { kind: 'point'; at: Point };

/** Where the user is. Kept by the page, so that it is the same after a reload. */
export interface Viewpoint {
  /** The `place` of the world that it belongs to. */
  place: string;
  /** The character, in tiles, not always whole. */
  at: Point;
  zoom: number;
  /** The middle of the picture. Null while the camera is with the character, as after walking with the keys or a jump. */
  camera: Point | null;
  /** What stands nearest to the character and to the middle of the picture. If it has moved until the next time, so do these. */
  by?: { at: Anchor | null; camera: Anchor | null };
}
export interface Where {
  /** The `place` of the world. */
  place: string;
  /** The building that the character is in, or the one in the middle of the picture after the user moved that. */
  building: string | null;
  level: Level;
}

/** Something that happened and is shown once. */
export type Signal =
  /** `from` gave `to` something to do. */
  | { kind: 'delegate'; from: string; to: string }
  | { kind: 'finished' | 'failed' | 'asked' | 'arrived'; agent: string; /** Town id for a signal on the map. */ town?: string };

/** What the pointer is on. */
export interface Over {
  target: Extract<Target, { kind: 'agent' | 'building' | 'town' }>;
  /**
   * Where it is, in whole CSS pixels of the canvas, as far as it is in view: the desk with whoever sits there, the building or
   * the town, each with its sign. The pointer is always in it. Close up a building is too large to point at, so there it is only the sign.
   */
  box: Rect;
}

export interface EngineEvents {
  /** The character stands by this agent, free desk or vacant site, or by none any more. The page shows the hint for the key. */
  onNear(near: Target | null): void;
  /** The user wants to see it: with the key next to it, or by a click. */
  onOpen(target: Target): void;
  /**
   * An agent, a building or a town is under the pointer, or none of them any more. Told again when another one is, or when its box
   * changes. While the user drags, nothing is under the pointer. When the picture moves under a pointer that rests, what was under it can
   * go, but nothing new comes until the pointer moves: so no cards open while one walks with the keys.
   *
   * Whoever listens shows a card of its own. The engine then draws no large one for what is under the pointer, only the mark.
   */
  onHover(over: Over | null): void;
  /** A finger tapped on it. That points at nothing first, so the page may show its card now: true if it did, and then the tap does nothing else. */
  onTap(over: Over): boolean;
  /** The character walked through a gate: into this town, or out to `theMap`. The page answers with `setWorld`. */
  onTravel(place: string): void;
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
  /**
   * The same place: the character and the camera stay where they are, unless something was built there. A walk goes
   * on, by another way if it has to. Costs little if only desks changed.
   * Another place: a short fade, and the character stands at `at`, or else where one arrives: at the `stand` of the town
   * that it came out of, or at the `spawn`. The scene for the new place comes with it, so that no wrong one is ever drawn.
   */
  setWorld(world: World, arrive?: { scene?: Scene; at?: Target }): void;
  setScene(scene: Scene): void;
  signal(s: Signal): void;
  setLook(look: { dark?: boolean; still?: boolean }): void;
  /** False while the user types somewhere or a dialog is open: then no key moves the character. */
  setKeys(on: boolean): void;
  /** Marks an agent, for example while its conversation is open. */
  select(agent: string | null): void;
  /**
   * Which target the card of the page is about: the key of an agent, or the id of a building or a town. Its mark stays while the pointer
   * is on that card and no longer on the canvas. Null when the card closes. Another world lets go of it by itself.
   */
  hold(key: string | null): void;
  /** Brings the character there, and the camera with it. `walk`: along a path that it finds. `jump`: at once, with a short fade. False if there is no such place in this world: the page then sets the right world first. */
  goTo(target: Target, how: 'walk' | 'jump'): boolean;
  /** Zooms to one level, around the character or where the camera is. For `map`, or away from it, the page changes the world. */
  setLevel(level: Level): void;
  /**
   * Covered on the left and right by columns and panels, in CSS pixels. What one sees stays where it is on the page, and the same when the
   * canvas itself gets another size because a panel opened beside it. From the next walk with the keys on, the character is in the middle of what is left.
   */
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
