// Chance that is always the same. Nothing in here has a state: a number follows from the seed and
// from what it is for, such as "the tree at 14, 7". So one thing more or less in the campus does
// not change what comes out for the others, as it would with one row of random numbers for all.

/** 32 bits from a seed and up to three whole numbers. The mixing is that of MurmurHash3. */
export function mix(seed: number, a = 0, b = 0, c = 0): number {
  let h = seed | 0;
  for (const v of [a, b, c]) h = step(h, v);
  return finish(h);
}
function step(h: number, v: number): number {
  let k = Math.imul(v | 0, 0xcc9e2d51);
  k = Math.imul((k << 15) | (k >>> 17), 0x1b873593);
  h ^= k;
  return (Math.imul((h << 13) | (h >>> 19), 5) + 0xe6546b64) | 0;
}
function finish(h: number): number {
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}
/** The same for two numbers, without a list: it is asked for every tile. */
export const mix2 = (seed: number, a: number, b: number) => finish(step(step(seed | 0, a), b));

/** From words. Goes by UTF-16 units, which every JavaScript counts alike. */
export function hash(...words: (string | number)[]): number {
  let h = 0x9747b28c;
  for (const w of words) {
    const text = String(w);
    for (let i = 0; i < text.length; i++) h = step(h, text.charCodeAt(i));
    h = step(h, -1 - text.length); // so that "a", "bc" is not "ab", "c"
  }
  return finish(h);
}

/** A row of numbers for one thing that needs several, such as a floor plan. */
export interface Dice {
  /** From 0 up to, but without, n. */
  below(n: number): number;
  /** Both ends can come out. */
  from(low: number, high: number): number;
  pick<T>(all: readonly T[]): T;
  /** True this often, from 0 to 1. */
  chance(p: number): boolean;
}
export function dice(seed: number): Dice {
  let n = 0;
  const next = () => mix2(seed, 0x5bd1e995, n++);
  const below = (k: number) => Math.floor((next() / 2 ** 32) * k);
  return { below, from: (low, high) => low + below(high - low + 1), pick: (all) => all[below(all.length)]!, chance: (p) => next() / 2 ** 32 < p };
}

/** Changes slowly from place to place, between 0 and 1: chance at the corners of a coarse grid, and smooth in between. */
export function noise(seed: number, x: number, y: number, size: number): number {
  const gx = Math.floor(x / size), gy = Math.floor(y / size), fx = ease(x / size - gx), fy = ease(y / size - gy);
  const at = (i: number, j: number) => mix2(seed, gx + i, gy + j) / 2 ** 32;
  const top = at(0, 0) + (at(1, 0) - at(0, 0)) * fx, low = at(0, 1) + (at(1, 1) - at(0, 1)) * fx;
  return top + (low - top) * fy;
}
const ease = (t: number) => t * t * (3 - 2 * t);
