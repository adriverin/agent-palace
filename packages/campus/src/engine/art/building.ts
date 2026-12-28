// Floors, walls, fronts and roofs. What takes the colour of a building or a room is drawn in pale
// tones and multiplied by that colour when it is drawn on the screen: one drawing serves all 12 hues.
import { hues } from '../colours.ts';
import { type Sheet } from '../atlas.ts';
import { dice, draw, mix, Pix, ramp, shade, type Rgb } from './pixels.ts';

const T = 16;
/** Far enough apart to be told from each other, and none is one of the colours of a state. */
export { hues } from '../colours.ts';
export const hue = (n: number): Rgb => hues[((n % hues.length) + hues.length) % hues.length]!;

/** How high the tops of walls are drawn above the ground, and how high the roof is, in pixels. */
export const wallUp = 10, roofUp = 27;
/** So much of a wall that runs across is its top. Below it one sees its front. */
const capDeep = 9;

// ---------------------------------------------------------------- floors
const plank = (x: number, y: number, seed: number) => {
  const row = y >> 2, joint = (row * 7 + seed * 5) % 16, n = dice(row, (x + 16 - joint) >> 4, seed);
  return y % 4 === 3 ? 0xd2c0a8 : x === joint ? 0xcdb99f : mix(0xf3e6d2, 0xe6d5bd, n);
};
const floors: Record<string, (x: number, y: number, v: number) => Rgb> = {
  planks: plank,
  boards: (x, y, v) => { const c = x >> 2; return x % 4 === 3 ? 0xd2c0a8 : (y + c * 5 + v * 8) % 16 === 0 ? 0xcdb99f : mix(0xf0e2cc, 0xe2cfb4, dice(c, v)); },
  checks: (x, y) => ((x >> 3) + (y >> 3)) & 1 ? 0xf7f4ee : (x & 7) === 7 || (y & 7) === 7 ? 0xc9c6c4 : 0xd9d6d3,
  tiles: (x, y, v) => ((x & 7) === 7 || (y & 7) === 7 ? 0xd3d2d4 : (x & 7) === 0 || (y & 7) === 0 ? 0xffffff : dice(x >> 3, y >> 3, v) > 0.8 ? 0xe9e8ec : 0xf4f3f5),
  concrete: (x, y, v) => (x === 15 && v < 2) || (y === 15 && v < 2) ? 0xc3c2c0 : dice(x, y, v) > 0.94 ? 0xcfcdca : dice(x, y, v + 7) > 0.95 ? 0xecebe8 : 0xdfddd9,
  metal: (x, y) => { const a = x & 15, b = y & 15; return a === 15 || b === 15 ? 0x9fa6b2 : a === 0 || b === 0 ? 0xe5e9f0 : (a % 4 === 2 && b % 4 === 2) ? 0xaab1be : 0xccd2dc; },
  flags: (x, y, v) => { const r = y >> 3, sx = (x + r * 5) % 16; return y % 8 === 7 || sx === 15 ? 0x9fbf8c : y % 8 === 0 ? 0xf0eee3 : mix(0xe2dfd2, 0xd3d0c2, dice(r, (x + r * 5) >> 4, v)); },
  carpet: (x, y, v) => ((x + y) & 1 ? 0xe9e4e4 : 0xe0dadb) + ((x % 8 === 3 && y % 8 === 3 && v < 3) ? 0x0c0c0c : 0),
  stars: (x, y, v) => (dice(x, y, v, 3) > 0.985 ? 0xffffff : dice(x, y, v, 4) > 0.985 ? 0xffe9a8 : (x + y) & 1 ? 0x8f8fb4 : 0x8787ac),
  mosaic: (x, y, v) => ((x & 3) === 3 || (y & 3) === 3 ? 0xc8d6d8 : mix(0xeaf6f6, 0xcfe6ea, dice(x >> 2, y >> 2, v))),
  hall: (x, y, v) => { const a = x & 15, b = y & 15; return a === 15 || b === 15 ? 0xe2dccf : v < 2 && Math.abs(a - 7) + Math.abs(b - 7) < 3 ? 0xd9ccb0 : a === 0 || b === 0 ? 0xffffff : 0xf5f1e7; },
};
/** Which floor goes with which kind of room. */
export const floorOf: Record<string, string> = {
  library: 'planks', greenhouse: 'flags', workshop: 'concrete', laboratory: 'tiles', studio: 'boards', lounge: 'carpet', 'map-room': 'planks', archive: 'concrete',
  kitchen: 'checks', 'music-room': 'boards', 'server-room': 'metal', aquarium: 'mosaic', arcade: 'carpet', planetarium: 'stars', bureau: 'planks', lobby: 'hall',
};

// ---------------------------------------------------------------- styles
interface Style {
  /** The front, 16 wide and `roofUp` high. */
  front: (x: number, y: number) => Rgb;
  frame: Rgb;
  roof: (s: number, t: number) => number;
  /** What the hue of the building is mixed with for the roof, and by how much. */
  own: Rgb;
  much: number;
  cap: Rgb;
}
const bricks = (w: number, h: number, a: Rgb, b: Rgb, joint: Rgb) => (x: number, y: number) => {
  const r = Math.floor(y / h), sx = (x + (r & 1) * (w >> 1)) % w;
  return y % h === h - 1 || sx === w - 1 ? joint : mix(a, b, dice(Math.floor((x + (r & 1) * (w >> 1)) / w), r, w));
};
export const styles: Record<string, Style> = {
  brick: { front: bricks(8, 4, 0xc8705a, 0xb35c49, 0x8d4538), frame: 0xf4ead8, own: 0xd9614c, much: 0.1, cap: 0xb98d7e, roof: (s, t) => { const r = t >> 3, k = (s + (r & 1) * 4) & 7, d = t & 7; return d === 0 || (d === 1 && (k === 0 || k === 7)) ? 0.62 : k === 7 ? 0.78 : d === 1 ? 0.84 : d > 5 ? 0.86 : k < 3 ? 1 : 0.94; } },
  timber: { front: (x, y) => (x < 2 || y === 12 || y === 13 || y > 24 || Math.abs(x - 2 - (y < 13 ? y : 26 - y)) < 1.4 ? 0x7b5136 : (x + y * 3) % 23 === 0 ? 0xe9dcc2 : 0xf6ecd6), frame: 0x7b5136, own: 0x9c6b45, much: 0.42, cap: 0xa88464, roof: (s, t) => { const r = Math.floor(t / 5), w = 5, k = (s + r * 3) % w, d = t % 5; return d === 0 ? 0.64 : k === 0 ? 0.74 : 0.86 + dice(Math.floor((s + r * 3) / w) % 16, r % 16) * 0.16; } },
  stone: { front: bricks(10, 7, 0xc7c5bf, 0xaeaca8, 0x84827f), frame: 0xe9e6dc, own: 0x7e8794, much: 0.45, cap: 0xb4b2ae, roof: (s, t) => { const r = t >> 2, k = (s + (r & 1) * 4) & 7; return (t & 3) === 0 ? 0.66 : k === 0 ? 0.76 : 0.88 + dice((s + (r & 1) * 4) >> 3, r) * 0.14; } },
  glass: { front: (x, y) => (x % 8 === 0 || y % 9 === 0 ? 0xdce6ee : (x + y) % 13 < 3 ? 0xc9ecff : y % 9 < 4 ? 0x92cbf0 : 0x78b7e2), frame: 0xf2f7fb, own: 0xa7dcf5, much: 0.62, cap: 0xc6d3de, roof: (s, t) => ((s & 7) === 0 || (t & 7) === 0 ? 1.12 : ((s & 7) + (t & 7)) % 9 < 2 ? 1.05 : 0.84) },
  adobe: { front: (x, y) => (y === 4 && x % 8 > 1 && x % 8 < 6 ? 0x7d4d30 : y === 5 && x % 8 > 1 && x % 8 < 6 ? 0xb97a4b : dice(x, y, 5) > 0.93 ? 0xd79f66 : 0xe9b77d), frame: 0x5fa8a4, own: 0xe9b77d, much: 0.5, cap: 0xd3a271, roof: (s, t) => (t < 5 ? 1.05 : t < 7 ? 0.7 : dice(s & 15, t & 15, 8) > 0.92 ? 0.84 : 0.93) },
  marble: { front: (x, y) => (y < 3 ? (y === 2 ? 0xc9b06a : 0xffffff) : y > 23 ? 0xd8d5cf : x < 6 ? [0xffffff, 0xf3f1ee, 0xffffff, 0xe6e3df, 0xd3d0cc, 0xbcb8b4][x]! : 0xe7e3dc), frame: 0xc9b06a, own: 0xf5f1ea, much: 0.55, cap: 0xdedad3, roof: (s, t) => { const a = s & 15, b = t & 15; return b === 0 ? 0.72 : a === 0 ? 0.84 : b === 1 || a === 1 ? 1.06 : 0.97; } },
  copper: { front: (x, y) => (x % 8 === 7 ? 0x3d4a52 : y % 13 === 1 && x % 8 === 3 ? 0x9fb3ba : y % 13 === 0 ? 0x4a5962 : 0x64757f), frame: 0xe2a56c, own: 0x5fc3a4, much: 0.52, cap: 0x7f929b, roof: (s, t) => { const k = s & 7; return k === 0 ? 1.12 : k === 1 ? 0.7 : (t & 31) === 0 ? 0.78 : 0.92 + dice(s >> 3, t >> 5) * 0.06; } },
  thatch: { front: (x, y) => (y > 21 ? (y === 22 ? 0x8a8178 : 0xa79c90) : dice(x, y, 4) > 0.95 ? 0xe5dcca : 0xfaf3e4), frame: 0x6f8f5e, own: 0xe2bd6b, much: 0.68, cap: 0xc9ad83, roof: (s, t) => { const d = t % 16; return d === 0 ? 0.62 : d < 3 && (s * 7) % 5 < 2 ? 0.7 : 0.82 + dice(s, t >> 2) * 0.24; } },
};
export const styleOf = (name: string): Style => styles[name] ?? styles.brick!;
export const roofColour = (style: string, h: number) => { const s = styleOf(style); return mix(hue(h), s.own, s.much); };
/** Where the edge of the roof is, seen from a tile: straight sides, corners that point out, and corners that point in. */
export type Lie = 'n' | 's' | 'w' | 'e' | 'nw' | 'ne' | 'sw' | 'se' | 'NW' | 'NE' | 'SW' | 'SE';
const sun: Record<string, number> = { n: 1.1, w: 1.02, s: 0.88, e: 0.74 };
/** The slope is so many tiles wide. Behind it the roof is flat. */
export const slopeWide = 3;

export function drawBuildings(sheet: Sheet) {
  for (const [name, f] of Object.entries(floors)) for (let v = 0; v < 4; v++) sheet.tile(`floor-${name}${v}`, draw(T, T, (p) => p.fill((x, y) => f(x, y, v))));
  // Shadows that walls throw on the floor and on the ground outside.
  sheet.tile('shade-n', draw(T, T, (p) => { for (let y = 0; y < 5; y++) p.rect(0, y, T, 1, 0x241c3c, [96, 84, 62, 40, 18][y]); }));
  sheet.tile('shade-w', draw(T, T, (p) => { for (let x = 0; x < 4; x++) p.rect(x, 0, 1, T, 0x241c3c, [72, 56, 36, 16][x]); }));
  sheet.tile('shade-out', draw(T, T, (p) => { for (let y = 0; y < T; y++) p.rect(0, y, 7 - (y & 1), 1, 0x18243c, 74); }));
  sheet.tile('mat', draw(T, T, (p) => p.rect(0, 0, T, T, 0xe9e2d4).fill((x, y) => ((x + y) % 4 === 0 ? 0xcfc6b4 : null)).rect(0, 0, T, 1, 0xb5ab98).rect(0, 15, T, 1, 0xb5ab98)));

  // The tops of walls. Bits: 1 above, 2 right, 4 below, 8 left, and 16 to 128 the corners clockwise from the
  // top right, which only matter where both sides next to them are walls too.
  for (const m of capCases) sheet.add(`cap${m}`, draw(T, T, (p) => p.fill((x, y) => {
    const low = m & 4 ? T : capDeep;
    if (y >= low) return null;
    const open = (bit: number, d: number) => (m & bit ? 99 : d), corner = (bit: number, dx: number, dy: number) => (m & bit ? 99 : Math.max(dx, dy));
    const d = Math.min(open(1, y), open(2, 15 - x), open(4, low - 1 - y), open(8, x), corner(16, 15 - x, y), corner(32, 15 - x, 15 - y), corner(64, x, 15 - y), corner(128, x, y));
    return d === 0 ? 0x6b6273 : d === 1 ? 0xffffff : d === 2 ? 0xf1ede6 : 0xe2dcd2;
  })), 0, wallUp);
  const faceHigh = T + wallUp - capDeep;
  // Wallpaper, in the hue of the room.
  for (let v = 0; v < 3; v++) sheet.add(`paper${v}`, draw(T, faceHigh, (p) => p.fill((x, y) => {
    if (y === 0) return 0x8d8495;
    if (y > faceHigh - 3) return y === faceHigh - 2 ? 0xffffff : 0x9d93a0;
    if (y === faceHigh - 7) return 0xc9c0c4;
    if (y > faceHigh - 7) return x % 8 === 7 ? 0xcdc4c6 : 0xe4dcdc;
    return v === 0 ? (x % 8 < 4 ? 0xf6f0ea : 0xe9e1dc) : v === 1 ? ((x % 8 === 3 && y % 5 === 2) || (x % 8 === 7 && y % 5 === 4) ? 0xd9cfcd : 0xf3ece6) : y % 4 === 0 ? 0xe3dbd6 : 0xf3ece6;
  })), 0, 0);

  for (const [name, s] of Object.entries(styles)) {
    // The part of the outer wall that is seen when the roof is off, and the whole front when it is on.
    sheet.add(`low-${name}`, draw(T, faceHigh, (p) => p.fill((x, y) => (y === 0 ? shade(s.front(x, 9), -0.5) : y === faceHigh - 1 ? shade(s.front(x, 25), -0.4) : s.front(x, y + roofUp - faceHigh)))), 0, 0);
    const wall = (p: Pix) => p.fill((x, y) => { const c = s.front(x, y); return y < 4 ? shade(c, [-0.62, -0.5, -0.36, -0.18][y]!) : y === roofUp - 1 ? shade(c, -0.45) : c; });
    sheet.add(`front-${name}`, draw(T, roofUp, wall), 0, 0);
    sheet.add(`front-${name}-l`, draw(T, roofUp, (p) => { wall(p).rect(0, 4, 3, roofUp - 5, shade(s.frame, 0.1)).rect(3, 4, 1, roofUp - 5, shade(s.frame, -0.35)).rect(0, 0, 1, roofUp, shade(s.front(4, 9), -0.6)); }), 0, 0);
    sheet.add(`front-${name}-r`, draw(T, roofUp, (p) => { wall(p).rect(13, 4, 3, roofUp - 5, shade(s.frame, -0.06)).rect(12, 4, 1, roofUp - 5, shade(s.frame, -0.35)).rect(15, 0, 1, roofUp, shade(s.front(4, 9), -0.6)); }), 0, 0);
    const arched = name === 'stone' || name === 'marble' || name === 'adobe', cut = (x: number, y: number) => arched && y === 7 && (x === 3 || x === 12);
    sheet.add(`front-${name}-w`, draw(T, roofUp, (p) => {
      wall(p);
      p.rect(2, 6, 12, 14, s.frame).rect(2, 20, 12, 1, shade(s.frame, -0.45)).rect(3, 7, 10, 12, 0x4c6f9c);
      p.fill((x, y) => (cut(x, y) ? s.frame : x - 3 + (y - 7) < 5 ? 0xa9d8f2 : x - 3 + (y - 7) < 8 ? 0x7fb4dc : y > 15 ? 0x6b95c1 : null), 3, 7, 10, 12);
      if (name !== 'glass') p.rect(7, 7, 2, 12, s.frame).rect(3, 12, 10, 1, s.frame);
      if (name === 'thatch' || name === 'timber') p.rect(2, 19, 12, 2, 0x8a5a38).px(3, 18, 0xff8fa8).px(5, 18, 0xffe06b).px(8, 18, 0xff8fa8).px(11, 18, 0xffffff).px(4, 18, 0x5aa457).px(6, 18, 0x5aa457).px(9, 18, 0x5aa457).px(10, 18, 0x5aa457).px(12, 18, 0x5aa457);
    }), 0, 0);
    // Laid over it at night when somebody is in.
    sheet.add(`lit-${name}`, draw(T, roofUp, (p) => {
      p.fill((x, y) => (cut(x, y) ? null : y < 11 ? 0xffe9a6 : y < 15 ? 0xffd77a : 0xffc65c), 3, 7, 10, 12);
      if (name !== 'glass') p.rect(7, 7, 2, 12, 0x9a7440).rect(3, 12, 10, 1, 0x9a7440);
    }), 0, 0);
    const tone = (v: number): Rgb => { const n = Math.min(255, Math.round(v * 226)); return (n << 16) | (n << 8) | n; };
    /** `t`: how far up the slope, from the edge. */
    const slope = (side: string, s0: number, t: number): Rgb => {
      const v = s.roof(s0, t) * sun[side]!;
      if (t === 0) return 0x584f63;
      if (t < 3) return tone(t === 1 ? 1.16 * sun[side]! : 0.8 * sun[side]!);
      if (t === slopeWide * T - 1) return 0x7d7488;
      return t === slopeWide * T - 2 || t === slopeWide * T - 3 ? tone(1.16) : tone(v);
    };
    for (let band = 0; band < slopeWide; band++) {
      const up = band * T, lies: Record<Lie, (x: number, y: number) => Rgb> = {
        n: (x, y) => slope('n', x, y + up), s: (x, y) => slope('s', x, 15 - y + up), w: (x, y) => slope('w', y, x + up), e: (x, y) => slope('e', y, 15 - x + up),
        nw: (x, y) => (x < y ? slope('w', y, x + up) : slope('n', x, y + up)), ne: (x, y) => (15 - x < y ? slope('e', y, 15 - x + up) : slope('n', x, y + up)),
        sw: (x, y) => (x < 15 - y ? slope('w', y, x + up) : slope('s', x, 15 - y + up)), se: (x, y) => (15 - x < 15 - y ? slope('e', y, 15 - x + up) : slope('s', x, 15 - y + up)),
        NW: (x, y) => (x > y ? slope('w', y, x + up) : slope('n', x, y + up)), NE: (x, y) => (15 - x > y ? slope('e', y, 15 - x + up) : slope('n', x, y + up)),
        SW: (x, y) => (x > 15 - y ? slope('w', y, x + up) : slope('s', x, 15 - y + up)), SE: (x, y) => (15 - x > 15 - y ? slope('e', y, 15 - x + up) : slope('s', x, 15 - y + up)),
      };
      for (const [lie, f] of Object.entries(lies)) sheet.tile(`roof-${name}-${lie}${band}`, draw(T, T, (p) => p.fill(f)));
    }
    for (let v = 0; v < 2; v++) sheet.tile(`roof-${name}-flat${v}`, draw(T, T, (p) => p.fill((x, y) => tone(name === 'glass' ? s.roof(x, y) * 1.02 : (x === 15 || y === 15 ? 0.86 : x === 0 || y === 0 ? 1.04 : 0.95 + (dice(x, y, v) - 0.5) * 0.07)))));
  }

  // On the way in: a double door, with an awning in the hue of the building.
  sheet.add('gate', draw(32, 24, (p) => {
    p.rect(0, 0, 32, 24, 0x6b4a35).rect(2, 2, 28, 22, 0x9b6a45).rect(15, 2, 2, 22, 0x5a3b29);
    for (const x of [4, 18]) p.rect(x, 4, 10, 9, 0xbfe4f5).rect(x, 4, 10, 1, 0x5a3b29).rect(x, 12, 10, 1, 0x5a3b29).line(x + 1, 10, x + 6, 5, 0xffffff).rect(x, 15, 10, 7, 0x8a5b3a).rect(x, 15, 10, 1, 0x6d452c);
    p.rect(13, 13, 1, 3, 0xffe08a).rect(18, 13, 1, 3, 0xffe08a);
  }), 0, 0);
  sheet.add('awning', draw(40, 11, (p) => p.fill((x, y) => { const stripe = (x >> 2) & 1, end = y > 7 && ((x & 3) === 0 || (x & 3) === 3) && y > 8; return end || (y === 0 && (x < 2 || x > 37)) ? null : y === 7 ? 0xb8b0bc : stripe ? 0xffffff : y < 2 ? 0xfaf6f0 : 0xb9b2bd; })), 0, 0);
  drawRoofThings(sheet);
}

/** The 47 ways in which a tile can have others like it around. */
export const capCases: number[] = [...new Set(Array.from({ length: 256 }, (_, m) => tidy(m)))];
export function tidy(m: number): number {
  const on = (a: number, b: number) => m & a && m & b;
  return (m & 15) | (on(1, 2) ? m & 16 : 0) | (on(2, 4) ? m & 32 : 0) | (on(4, 8) ? m & 64 : 0) | (on(8, 1) ? m & 128 : 0);
}

/** What stands on roofs, so that one is known from above too. */
export const roofThings = ['chimney', 'skylight', 'vent', 'tank', 'solar', 'garden', 'dish', 'coop'] as const;
function drawRoofThings(sheet: Sheet) {
  const add = (name: string, w: number, h: number, f: (p: Pix) => unknown) => sheet.add(`top-${name}`, draw(w, h, (p) => { f(p); p.outline(); }));
  add('chimney', 14, 24, (p) => p.box(2, 5, 10, 18, 4, ramp(0xb8604c)).fill((x, y) => (y > 9 && (y % 4 === 1 || (x + (y >> 2) * 3) % 6 === 0) ? 0x96493a : null), 2, 9, 10, 14).rect(1, 3, 12, 3, 0xd8d2c8).rect(4, 4, 6, 1, 0x4a3b45));
  add('skylight', 30, 20, (p) => p.rect(1, 1, 28, 18, 0xf2f4f6).fill((x, y) => ((x + y) % 16 < 4 ? 0xd9f3ff : (x + y) % 16 < 6 ? 0xb9e4fa : 0x86c2ea), 3, 3, 24, 13).rect(14, 2, 2, 15, 0xf2f4f6).rect(3, 9, 24, 1, 0xf2f4f6).rect(1, 17, 28, 2, 0xb4bac4));
  add('vent', 16, 15, (p) => p.box(1, 1, 14, 13, 8, ramp(0xb9bec8)).ball(8, 5, 4, 3, 0x6d7380).rect(5, 4, 6, 1, 0xd8dce4).rect(7, 2, 2, 6, 0xd8dce4));
  add('tank', 20, 30, (p) => p.rect(3, 22, 2, 7, 0x6b4a35).rect(15, 22, 2, 7, 0x6b4a35).post(2, 8, 16, 15, ramp(0xb9835a)).rect(2, 12, 16, 1, 0x7d5436).rect(2, 19, 16, 1, 0x7d5436).poly([[1, 8], [10, 1], [19, 8]], 0x8e9aa8).line(10, 1, 3, 7, 0xb9c4d0));
  add('solar', 46, 22, (p) => { for (const x of [1, 17, 32]) p.rect(x, 2, 13, 17, 0xdfe5ec).fill((a, b) => ((a - x) % 4 === 0 || b % 4 === 3 ? 0x5c7fc0 : a - x + b < 9 ? 0x5b86d8 : 0x2f55a4), x + 1, 3, 11, 14).rect(x + 1, 19, 11, 2, 0x8a93a0); });
  add('garden', 46, 24, (p) => { p.box(1, 6, 44, 17, 12, ramp(0xa87850)).rect(3, 8, 40, 9, 0x6b4c38); for (let i = 0; i < 9; i++) p.ball(6 + i * 4.3, 9 + (i % 3) * 2, 3.4, 3.4, ramp(i % 4 === 2 ? 0x8ac659 : 0x5aa457)); for (let i = 0; i < 6; i++) p.px(6 + i * 7, 8 + (i % 2) * 3, [0xff9fb8, 0xffe06b, 0xffffff][i % 3]!); });
  add('dish', 24, 26, (p) => p.rect(11, 14, 3, 11, 0x8f97a4).rect(7, 23, 11, 2, 0x6d7380).ball(11, 9, 10, 8, ramp(0xe9edf2)).ball(13, 10, 6, 4.5, 0xc3ccd8).line(12, 10, 19, 4, 0x6d7380).ball(19, 4, 1.6, 1.6, 0xe0695a));
  add('coop', 24, 24, (p) => p.box(3, 10, 18, 13, 2, ramp(0xf0e6d2)).poly([[0, 11], [12, 1], [24, 11]], 0xc8604f).line(12, 1, 1, 10, 0xe58673).ball(12, 16, 3.5, 3.5, 0x4a3b45).rect(9, 20, 7, 1, 0xa87850).ball(18, 8, 2, 1.7, 0xffffff));
}
