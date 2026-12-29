// Trees, furniture and what lies on desks. Each stands on the middle of the lower edge of its tiles.
// The words are those of ../../world/catalogue.ts. The number behind a name is the variant.
import { type Sheet } from '../atlas.ts';
import { flower, petals } from './ground.ts';
import { dice, draw, mix, Pix, ramp, shade, type Ramp, type Rgb } from './pixels.ts';

const wood = ramp(0xa8713f), dark = ramp(0x7b5136), steel = ramp(0xaab4c2), leaf = ramp(0x4fa35a), red = 0xe0695a, blue = 0x5b93d6, gold = 0xf2c75c, ink = 0x3a3448, paper = 0xfbf7ec;
type Draw = (p: Pix, v: number) => unknown;

/** A crown of leaves: many small balls, the lower ones in the shade, with single leaves on top. */
function crown(p: Pix, cx: number, cy: number, rx: number, ry: number, r: Ramp, seed: number, size = 5) {
  p.ball(cx, cy + 1, rx, ry, r[0]);
  const at = Array.from({ length: 26 }, (_, i) => { const a = dice(i, seed) * 6.283, d = Math.sqrt(dice(i, seed, 1)); return [cx + Math.cos(a) * d * (rx - size + 1), cy + Math.sin(a) * d * (ry - size + 1)] as const; }).sort((a, b) => b[1] - a[1]);
  for (const [x, y] of at) { const u = (x - cx) / rx, v = (y - cy) / ry, l = -u * 0.5 - v * 0.85; p.ball(x, y, size, size * 0.9, l > 0.25 ? [r[1], r[2], r[3], r[3], r[4]] : l > -0.3 ? [r[0], r[1], r[2], r[3], r[3]] : [r[0], r[0], r[1], r[2], r[2]]); }
}
const trunk = (p: Pix, x: number, y: number, w: number, h: number, r: Ramp = dark) => p.post(x, y, w, h, r).rect(x - 1, y + h - 2, w + 2, 2, r[1]);

export const things: Record<string, { w: number; h: number; tiles: number; variants?: number; bare?: true; f: Draw }> = {
  fir: { w: 32, h: 50, tiles: 2, variants: 3, f: (p, v) => {
    things.pine!.f(p, v);
    // Caps of snow over the branches. Leave the tips underneath in shadow.
    for (let i = 3; i >= 0; i--) {
      const y = 2 + i * 10, w = 5 + i * 2;
      p.poly([[16 - w,y+11],[16,y],[16+w,y+11]], (x,j) =>
        j > y + 9 ? 0x85aaca : x > 16 ? 0xc3d9f0 : 0xf8fcff);
      for (let x=16-w; x<16+w; x+=3) p.rect(x,y+10,2,1+Math.floor(dice(x,i,v)*3),0xdbe9ff);
    }
  } },
  cactus: { w: 30, h: 42, tiles: 2, variants: 2, f: (p, v) => {
    const green = ramp(0x369176);
    p.post(11,7,8,33,green).ball(15,7,4,4,green);
    for (const x of [3,22]) {
      const y = 15 + ((v === 0) === (x === 3) ? 6 : 0);
      p.post(x,y,5,9,green).ball(x+2.5,y,2.5,3,green).box(x===3 ? 3 : 18,y+7,9,5,1,green);
    }
    p.ball(15,5,3,3,ramp(0xff615c)).px(15,4,0xfff398);
  } },
  oak: { w: 38, h: 46, tiles: 2, variants: 3, f: (p, v) => { trunk(p, 16, 30, 6, 14); crown(p, 19, 18, 17, 16, ramp([0x4fa35a, 0x5fae52, 0x459a62][v]!), v); } },
  apple: { w: 34, h: 38, tiles: 2, variants: 2, f: (p, v) => { trunk(p, 15, 25, 5, 11); crown(p, 17, 15, 15, 13, ramp(0x6bb555), v + 9); for (let i = 0; i < 7; i++) p.ball(7 + dice(i, v) * 20, 8 + dice(i, v, 2) * 15, 1.6, 1.6, 0xe0483f).px(6 + dice(i, v) * 20, 7 + dice(i, v, 2) * 15, 0xffb0a0); } },
  cherry: { w: 38, h: 42, tiles: 2, variants: 2, f: (p, v) => { trunk(p, 17, 26, 5, 14).line(19, 30, 11, 23, dark[1], 2).line(20, 30, 27, 22, dark[1], 2); crown(p, 19, 16, 17, 14, ramp(0xf5a3c0), v + 3); for (let i = 0; i < 12; i++) p.px(5 + dice(i, v, 6) * 28, 6 + dice(i, v, 7) * 20, 0xfff2f7); } },
  maple: { w: 38, h: 44, tiles: 2, variants: 3, f: (p, v) => { trunk(p, 16, 28, 5, 14); crown(p, 19, 17, 16, 15, ramp([0xe58a3c, 0xd9603f, 0xe8b13f][v]!), v + 5); } },
  birch: { w: 28, h: 46, tiles: 2, variants: 2, f: (p, v) => { p.post(12, 20, 4, 25, ramp(0xf2efe8)); for (let i = 0; i < 6; i++) p.rect(12 + (i % 2) * 2, 23 + i * 4, 2, 1, 0x4c4654); crown(p, 14, 15, 11, 14, ramp(0x9ccb58), v + 7, 4); } },
  willow: { w: 42, h: 44, tiles: 2, variants: 2, f: (p, v) => { trunk(p, 18, 24, 6, 18); crown(p, 21, 14, 18, 12, ramp(0x7db560), v + 11); for (let i = 0; i < 19; i++) { const x = 3 + i * 2, l = 8 + dice(i, v) * 13 * Math.sin((i / 18) * 3.14) + 8; p.rect(x, 13, 1, l, [0x5f9a4f, 0x8cc267, 0x72ab58][i % 3]!); } } },
  pine: { w: 32, h: 50, tiles: 2, variants: 3, f: (p, v) => { trunk(p, 14, 40, 4, 8); const r = ramp([0x3a8a5c, 0x2f7f63, 0x4a9360][v]!); for (let i = 3; i >= 0; i--) { const y = 2 + i * 10, w = 6 + i * 3; p.poly([[16 - w, y + 15], [16, y], [16 + w, y + 15]], (x, yy) => (yy > y + 12 && (x + i) % 4 < 2 ? r[0] : x < 16 - (yy - y) * 0.15 ? r[3] : x > 16 + (yy - y) * 0.32 ? r[1] : r[2])); for (let k = 0; k < w; k++) p.px(16 - w + k * 2, y + 15, r[1]); } } },
  bush: { w: 18, h: 17, tiles: 1, variants: 4, f: (p, v) => { crown(p, 9, 9, 8, 7, ramp([0x5bab55, 0x4fa35a, 0x6bb555, 0x5bab55][v]!), v, 3.4); if (v === 3) for (let i = 0; i < 5; i++) p.px(4 + dice(i, 3) * 10, 4 + dice(i, 4) * 9, 0xff9fb8); } },
  hedge: { w: 16, h: 20, tiles: 1, bare: true, f: (p) => { p.box(0, 2, 16, 17, 9, ramp(0x4c9a55)).fill((x, y) => (dice(x, y, 3) > 0.8 ? leaf[y < 11 ? 4 : 1] : dice(x, y, 5) > 0.84 ? leaf[1] : null), 0, 3, 16, 15).rect(0, 1, 16, 1, leaf[0]).rect(0, 19, 16, 1, leaf[0]).rect(0, 18, 16, 1, leaf[0]); } },
  flowers: { w: 16, h: 14, tiles: 1, variants: 4, bare: true, f: (p, v) => { for (let i = 0; i < 4; i++) { const x = 3 + (i % 2) * 7 + dice(i, v) * 3, y = 4 + (i >> 1) * 5; p.rect(x, y + 1, 1, 3, 0x4f9a50).px(x + 1, y + 2, 0x4f9a50); flower(p, Math.floor(x), y, petals[(v + (i >> 1)) % 4]!); } } },
  mushrooms: { w: 16, h: 14, tiles: 1, f: (p) => { for (const [x, y, s] of [[5, 6, 3.4], [11, 9, 2.6]] as const) p.rect(x - 1, y, 2, 5, 0xf3ead9).ball(x, y, s, s * 0.8, ramp(0xe0483f)).px(x - 1, y - 1, 0xffffff).px(x + 1, y, 0xffffff); } },
  reeds: { w: 16, h: 24, tiles: 1, variants: 2, bare: true, f: (p, v) => { for (let i = 0; i < 6; i++) { const x = 2 + i * 2.4, h = 10 + dice(i, v) * 11; p.line(x, 23, x + (dice(i, v, 2) - 0.5) * 4, 23 - h, i % 2 ? 0x5a9c4c : 0x7dbb5a); if (i % 3 === 1) p.rect(x, 23 - h, 2, 5, 0x7b5136); } } },
  lily: { w: 16, h: 13, tiles: 1, variants: 2, bare: true, f: (p, v) => { p.ball(7, 7, 6, 4, 0x3f8f55).ball(7, 6.4, 5.4, 3.6, 0x67b862).poly([[7, 6], [14, 3], [14, 7]], 0x5caeea); if (v) p.ball(6, 5, 2.4, 2, 0xffc2d6).px(6, 4, 0xffe06b); } },
  rock: { w: 16, h: 14, tiles: 1, variants: 3, f: (p, v) => p.ball(8, 8, 6.4 - v * 0.6, 5, ramp(0xa9adb8)).px(5, 5, 0xe9ebf0).rect(9, 9, 3, 1, 0x7f8391) },
  boulder: { w: 32, h: 28, tiles: 2, variants: 2, f: (p, v) => p.ball(15, 16, 13, 11, ramp(0xa3a7b3)).ball(23, 20, 7, 7, ramp(0x9599a7)).line(10, 9, 14, 17, 0x7f8391).line(14, 17, 12, 22, 0x7f8391).fill((x, y) => (v && y < 10 && dice(x, y) > 0.55 && Math.hypot(x - 15, (y - 16) * 1.2) < 12 ? 0x7fb75c : null)) },
  menhir: { w: 18, h: 38, tiles: 1, variants: 2, f: (p, v) => p.poly([[3, 36], [4, 8], [9, 2], [14, 6 + v], [15, 36]], (x, y) => (x < 7 ? 0xc9ccd4 : x > 12 ? 0x7f8391 : dice(x, y, v) > 0.9 ? 0x8d919e : 0xa9adb8)).ball(9, 16, 3, 3, 0x7f8391).ball(9, 16, 1.6, 1.6, 0xa9adb8).fill((x, y) => (y > 30 && dice(x, y, 2) > 0.5 && x > 2 && x < 15 ? 0x7fb75c : null)) },
  stump: { w: 16, h: 14, tiles: 1, f: (p) => p.rect(3, 5, 10, 7, dark[2]).rect(10, 5, 3, 7, dark[1]).ball(8, 5, 5.4, 3, 0xe0bb88).ball(8, 5, 3, 1.7, 0xc99558).ball(8, 5, 1.3, 0.8, 0xe0bb88) },
  log: { w: 32, h: 15, tiles: 2, f: (p) => { for (let i = 0; i < 9; i++) p.rect(4, 3 + i, 24, 1, dark[i < 2 ? 3 : i < 6 ? 2 : 1]); p.ball(27, 7.5, 3, 4.6, 0xe0bb88).ball(27, 7.5, 1.5, 2.4, 0xc99558).rect(10, 1, 7, 2, 0x7fb75c).rect(9, 5, 5, 1, dark[0]).rect(17, 8, 6, 1, dark[0]); } },
  lamp: { w: 16, h: 36, tiles: 1, f: (p) => p.rect(7, 10, 2, 22, 0x4c5468).rect(5, 31, 6, 3, 0x3a4052).rect(4, 9, 8, 1, 0x3a4052).rect(4, 3, 8, 6, 0xffeeb0).rect(5, 3, 2, 6, 0xffffff).rect(3, 2, 10, 1, 0x3a4052).rect(6, 0, 4, 2, 0x4c5468).rect(3, 9, 10, 1, 0x3a4052) },
  bench: { w: 32, h: 20, tiles: 2, f: (p) => p.rect(4, 13, 2, 6, 0x4c5468).rect(26, 13, 2, 6, 0x4c5468).rect(2, 3, 28, 3, wood[3]).rect(2, 6, 28, 1, wood[1]).rect(2, 7, 28, 2, wood[2]).rect(2, 10, 28, 4, wood[3]).rect(2, 13, 28, 2, wood[1]) },
  signpost: { w: 20, h: 28, tiles: 1, f: (p) => p.rect(9, 5, 2, 21, dark[2]).poly([[2, 4], [15, 4], [18, 7], [15, 10], [2, 10]], wood[3]).poly([[17, 12], [6, 12], [3, 15], [6, 18], [17, 18]], wood[2]).rect(5, 6, 8, 1, dark[1]).rect(7, 14, 8, 1, dark[1]) },
  boat: { w: 34, h: 18, tiles: 2, f: (p) => p.poly([[1, 5], [5, 15], [27, 15], [33, 5]], wood[2]).poly([[4, 6], [7, 11], [26, 11], [30, 6]], dark[1]).rect(1, 4, 32, 2, wood[4]).rect(11, 6, 3, 6, wood[3]).rect(20, 6, 3, 6, wood[3]).line(8, 2, 16, 13, wood[4]) },
  well: { w: 32, h: 40, tiles: 2, f: (p) => { p.rect(5, 14, 2, 16, dark[2]).rect(25, 14, 2, 16, dark[2]).poly([[1, 15], [16, 3], [31, 15]], (x, y) => (y % 4 === 0 ? 0xa84a3f : x < 16 ? 0xe0806c : 0xc8604f)).ball(16, 29, 13, 5, 0xc9c6c0).ball(16, 29, 10, 3.4, 0x2c4a72).rect(3, 29, 26, 8, 0xb4b1ab).ball(16, 36, 13, 3, 0xb4b1ab).ball(16, 28.5, 10, 3.2, 0x35598a); p.fill((x, y) => (y > 31 && (y % 4 === 0 || (x + (y >> 2) * 4) % 8 === 0) && p.at(x, y) ? 0x8d8a86 : null), 3, 32, 26, 7).rect(16, 14, 1, 13, 0xd8c493).rect(14, 21, 5, 4, wood[2]); } },
  beds: { w: 32, h: 19, tiles: 2, variants: 2, f: (p, v) => { p.box(1, 4, 30, 13, 10, ramp(0xa87850)).rect(3, 6, 26, 7, 0x6b4c38); for (let i = 0; i < 5; i++) { if (v) p.ball(6 + i * 5, 8, 2.6, 2.6, ramp(0x8ac659)); else p.rect(5 + i * 5, 5, 3, 4, 0x5aa457).rect(6 + i * 5, 9, 2, 3, 0xe58a3c); } } },
  pond: { w: 48, h: 32, tiles: 3, bare: true, f: (p) => p.ball(24, 16, 23, 15, 0x6fb65d).ball(24, 16, 22, 14, 0xc2bbab).fill((x, y) => { const d = Math.hypot((x - 24) / 22, (y - 16) / 14); return d < 1 && d > 0.87 && (x * 3 + y) % 7 === 0 ? 0x8d8a86 : null; }).ball(24, 17, 19, 11, 0x3478bd).ball(24, 18, 18, 10.5, 0x5caeea).rect(14, 15, 5, 1, 0x8dd0f7).rect(28, 21, 6, 1, 0x8dd0f7).rect(29, 13, 3, 1, 0xe6f7ff).ball(14, 21, 3, 1.8, 0x67b862).ball(33, 17, 2.6, 1.6, 0x67b862).px(33, 16, 0xffc2d6) },
  picnic: { w: 34, h: 30, tiles: 2, f: (p) => p.rect(2, 4, 30, 4, wood[2]).rect(2, 8, 30, 1, wood[0]).rect(1, 21, 32, 4, wood[2]).rect(1, 25, 32, 2, wood[0]).box(4, 9, 26, 11, 9, wood).fill((x, y) => (((x >> 1) + (y >> 1)) & 1 ? red : paper), 11, 9, 12, 9).ball(15, 12, 2, 1.6, 0xffffff).ball(20, 14, 2, 1.4, 0x8ac659) },
  sculpture: { w: 18, h: 30, tiles: 1, variants: 4, f: (p, v) => { const c = ramp([0xe0695a, 0x45b0ac, 0xe6b84d, 0x6f78d0][v]!); p.box(3, 21, 12, 8, 3, ramp(0xd6d1c6)); if (v === 0) p.ball(9, 12, 7, 8, c).ball(9, 12, 3, 4, 0xd6d1c6); else if (v === 1) p.box(4, 14, 9, 8, 2, c).box(6, 8, 8, 7, 2, c).box(4, 2, 7, 7, 2, c); else if (v === 2) p.poly([[3, 21], [9, 1], [15, 21]], (x) => (x < 9 ? c[3] : c[1])); else p.line(4, 20, 14, 5, c[2], 3).line(13, 20, 5, 6, c[1], 3).ball(9, 4, 3, 3, c); } },
  // Against the upper wall. They reach up over it.
  bookcase: { w: 32, h: 32, tiles: 2, variants: 3, f: (p, v) => { p.box(1, 1, 30, 30, 3, wood).rect(3, 5, 26, 24, dark[0]); for (let r = 0; r < 3; r++) { for (let x = 3, i = 0; x < 28; i++) { const w = 2 + Math.floor(dice(r, i, v) * 2), h = 5 + Math.floor(dice(r, i, v, 1) * 3), c = [red, blue, 0x5fae74, gold, 0xa573c4, paper, 0x7a4f4f][Math.floor(dice(r, i, v, 2) * 7)]!; if (dice(i, r, v, 3) > 0.1) p.rect(x, 12 + r * 8 - h, Math.min(w, 29 - x), h, c).rect(x, 12 + r * 8 - h, 1, h, shade(c, 0.3)); x += w; } p.rect(3, 12 + r * 8, 26, 1, wood[3]); } } },
  shelf: { w: 32, h: 30, tiles: 2, variants: 2, f: (p, v) => { p.rect(1, 2, 2, 27, steel[1]).rect(29, 2, 2, 27, steel[1]); for (let r = 0; r < 3; r++) { p.rect(1, 10 + r * 9, 30, 2, steel[3]); for (let i = 0; i < 3; i++) if (dice(i, r, v) > 0.18) p.box(4 + i * 9, 4 + r * 9, 7, 6, 2, ramp([0xc99558, 0x7f90a8, 0xe0c090, 0x8ab5a0][Math.floor(dice(i, r, v, 1) * 4)]!)); } } },
  cabinet: { w: 16, h: 28, tiles: 1, variants: 2, f: (p, v) => { p.box(1, 1, 14, 26, 4, ramp(v ? 0x8fa3b8 : 0xb7bcc6)); for (let i = 0; i < 3; i++) p.rect(3, 7 + i * 7, 10, 1, 0x7d8796).rect(6, 9 + i * 7, 4, 1, ink).rect(5, 11 + i * 7, 6, 2, paper); } },
  whiteboard: { w: 48, h: 30, tiles: 3, variants: 3, f: (p, v) => { p.rect(3, 1, 42, 23, steel[3]).rect(5, 3, 38, 19, 0xffffff).rect(3, 24, 42, 2, steel[1]).rect(12, 23, 5, 1, red).rect(20, 23, 5, 1, blue); if (v === 0) p.rect(8, 6, 9, 5, 0xbdd3ff).rect(27, 6, 9, 5, 0xbfead6).rect(17, 15, 10, 5, 0xffe2a6).line(17, 8, 26, 8, ink).line(31, 11, 24, 15, ink).line(12, 11, 19, 15, ink); else if (v === 1) p.line(9, 18, 9, 6, ink).line(9, 18, 38, 18, ink).line(10, 16, 18, 12, red).line(18, 12, 26, 13, red).line(26, 13, 37, 6, red); else for (let i = 0; i < 4; i++) p.rect(9, 6 + i * 4, 2, 2, i < 2 ? 0x12a07a : 0xc3c3c9).rect(13, 6 + i * 4, 12 + dice(i) * 14, 1, ink); } },
  server: { w: 16, h: 32, tiles: 1, variants: 3, f: (p, v) => { p.box(1, 1, 14, 30, 4, ramp(0x4c5468)); for (let i = 0; i < 6; i++) p.rect(3, 7 + i * 4, 10, 3, 0x232838).px(4, 8 + i * 4, [0x6ff0c4, 0x7db0ff, gold][(i + v) % 3]!).px(6, 8 + i * 4, dice(i, v) > 0.4 ? 0x6ff0c4 : 0x3c4454).rect(8, 8 + i * 4, 4, 1, 0x3c4454); } },
  workbench: { w: 48, h: 30, tiles: 3, f: (p) => { p.rect(4, 2, 40, 11, 0xd9b27c).rect(4, 13, 40, 1, dark[1]).line(8, 4, 8, 10, steel[1], 2).rect(6, 3, 6, 2, steel[2]).line(16, 4, 20, 10, red, 2).line(26, 4, 26, 10, wood[1], 2).rect(24, 3, 6, 3, steel[1]).ball(37, 7, 3.4, 3.4, steel[2]).ball(37, 7, 1.6, 1.6, 0xd9b27c).box(2, 15, 44, 14, 5, wood).rect(5, 22, 12, 5, wood[1]).rect(31, 22, 12, 5, wood[1]).rect(9, 24, 4, 1, gold).rect(35, 24, 4, 1, gold).box(20, 12, 8, 6, 2, ramp(red)); } },
  tank: { w: 48, h: 30, tiles: 3, variants: 2, f: (p, v) => { p.box(2, 21, 44, 8, 1, dark).rect(2, 2, 44, 19, 0x3b4a5e).rect(4, 4, 40, 16, 0x5caeea).rect(4, 4, 40, 4, 0x8dd0f7).rect(4, 17, 40, 3, 0xecd9a6); for (let i = 0; i < 5; i++) p.line(8 + i * 8, 17, 7 + i * 8 + (i % 2) * 3, 11 - (i % 3), 0x4fa35a); for (let i = 0; i < 4; i++) { const x = 10 + i * 9, y = 8 + ((i + v) % 3) * 3; p.rect(x, y, 4, 2, [0xf28a3c, gold, 0xff9fb8, 0xffffff][(i + v) % 4]!).px(x + (i % 2 ? 4 : -1), y, [0xf28a3c, gold, 0xff9fb8, 0xffffff][(i + v) % 4]!); } p.rect(6, 5, 2, 10, 0xc9ecff); } },
  counter: { w: 48, h: 26, tiles: 3, variants: 2, f: (p, v) => { p.box(1, 9, 46, 16, 6, ramp(0xe8e2d6)).rect(4, 17, 12, 7, 0xcfc6b8).rect(18, 17, 12, 7, 0xcfc6b8).rect(32, 17, 12, 7, 0xcfc6b8).rect(8, 18, 4, 1, ink).rect(22, 18, 4, 1, ink).rect(36, 18, 4, 1, ink); if (v) p.rect(18, 10, 12, 4, 0x8d97a4).rect(19, 11, 10, 2, 0x5b6675).rect(23, 4, 2, 6, steel[2]).rect(23, 4, 5, 2, steel[3]); else p.ball(10, 9, 5, 3.4, ramp(red)).ball(24, 8, 3, 3.4, ramp(0x8ac659)).box(34, 3, 10, 9, 2, ramp(0x7f90a8)); } },
  coffee: { w: 16, h: 28, tiles: 1, f: (p) => p.box(1, 14, 14, 13, 4, ramp(0xe8e2d6)).box(2, 1, 12, 15, 4, ramp(0x4c5468)).rect(4, 8, 8, 6, 0x232838).rect(6, 11, 4, 3, paper).px(4, 6, red).px(6, 6, 0x6ff0c4) },
  map: { w: 48, h: 28, tiles: 3, f: (p) => p.rect(2, 1, 44, 3, dark[2]).rect(2, 23, 44, 3, dark[2]).rect(4, 4, 40, 19, 0xf0dfb4).fill((x, y) => { const n = Math.sin(x * 0.34) * 3 + Math.cos(y * 0.6 + x * 0.12) * 3; return n > 1.7 ? 0x9bbf72 : n > 1.1 ? 0xcbb27a : n < -3 ? 0x9fc9dc : null; }, 5, 5, 38, 17).line(12, 18, 22, 11, red).line(22, 11, 34, 14, red).px(35, 13, red).px(34, 15, red).px(33, 13, red) },
  pinboard: { w: 32, h: 26, tiles: 2, variants: 3, f: (p, v) => { p.rect(1, 2, 30, 21, wood[1]).rect(3, 4, 26, 17, 0xd9a86c); for (let i = 0; i < 6; i++) p.rect(5 + (i % 3) * 8, 6 + Math.floor(i / 3) * 7 + dice(i, v) * 2, 5, 5, [0xffe06b, 0xbdd3ff, 0xffffff, 0xffb8c8][(i + v) % 4]!); p.line(7, 8, 16, 14, red).line(16, 14, 24, 8, red); } },
  arcade: { w: 18, h: 34, tiles: 1, variants: 4, f: (p, v) => { const c = ramp([0xa573c4, red, blue, 0x45b0ac][v]!); p.box(2, 1, 14, 32, 3, c).rect(3, 3, 12, 4, gold).rect(3, 8, 12, 10, 0x232838).rect(4, 9, 10, 8, 0x2f3f70).px(6, 11, 0x6ff0c4).px(9, 13, 0xff9fb8).px(11, 11, gold).rect(6, 15, 5, 1, 0x6ff0c4).rect(2, 19, 14, 4, c[3]).px(5, 20, red).rect(5, 18, 1, 2, ink).px(9, 21, gold).px(11, 20, 0x6ff0c4).px(13, 21, 0xffffff); } },
  planter: { w: 32, h: 26, tiles: 2, variants: 3, f: (p, v) => { for (let i = 0; i < 6; i++) p.ball(5 + i * 4.4, 9 + (i % 2) * 3, 4.4, 5.4, ramp([0x4fa35a, 0x6bb555, 0x5fae74][(i + v) % 3]!)); for (let i = 0; i < 4; i++) p.px(5 + i * 7, 6 + (i % 2) * 4, petals[(i + v) % 4]!); p.box(1, 15, 30, 10, 2, ramp(0xc8805a)); } },
  screen: { w: 48, h: 28, tiles: 3, variants: 2, f: (p, v) => { p.rect(2, 1, 44, 22, 0x232838).rect(4, 3, 40, 18, 0x1d3a6b); if (v) for (let i = 0; i < 9; i++) { const h = 3 + dice(i, 5) * 11; p.rect(7 + i * 4, 19 - h, 3, h, i % 3 ? 0x7db0ff : 0x6ff0c4); } else { p.line(6, 16, 15, 10, 0x6ff0c4).line(15, 10, 24, 13, 0x6ff0c4).line(24, 13, 41, 5, 0x6ff0c4); for (let i = 0; i < 3; i++) p.rect(6, 7 + i * 5, 36, 1, 0x2c4f8a); } p.rect(20, 23, 8, 2, ink); } },
  chemistry: { w: 32, h: 28, tiles: 2, f: (p) => p.box(1, 13, 30, 14, 4, ramp(0xdfe5ec)).rect(4, 19, 10, 6, 0xc3ccd8).rect(18, 19, 10, 6, 0xc3ccd8).poly([[3, 14], [7, 6], [8, 6], [12, 14]], 0xc9ecff).poly([[4, 14], [6, 10], [9, 10], [11, 14]], 0x59d0a0).rect(6, 3, 3, 4, 0xdff3ff).rect(15, 5, 3, 9, 0xdff3ff).rect(15, 9, 3, 5, 0xf07ab0).ball(24, 11, 3.6, 3.4, 0xffd77a).rect(23, 5, 2, 4, 0xdff3ff).px(24, 10, 0xffffff) },
  // Standing free.
  plant: { w: 18, h: 24, tiles: 1, variants: 3, f: (p, v) => { const c = ramp([0x4fa35a, 0x6bb555, 0x3f9468][v]!); for (let i = 0; i < 7; i++) { const a = -2.9 + i * 0.45; p.line(9, 14, 9 + Math.cos(a) * 7, 12 + Math.sin(a) * 9, c[i % 2 ? 3 : 2], 2); } p.box(5, 14, 8, 9, 2, ramp(0xc8805a)); } },
  palm: { w: 24, h: 36, tiles: 1, f: (p) => { p.post(11, 14, 3, 14, ramp(0xa8713f)); for (let i = 0; i < 7; i++) { const a = -3.3 + i * 0.6, x = 12 + Math.cos(a) * 10, y = 11 + Math.sin(a) * 7 + 3; p.line(12, 11, (12 + x) / 2, (11 + y) / 2 - 3, leaf[3], 2).line((12 + x) / 2, (11 + y) / 2 - 3, x, y, leaf[i % 2 ? 2 : 1], 2); } p.box(7, 26, 11, 9, 2, ramp(0xd6d1c6)); } },
  globe: { w: 18, h: 26, tiles: 1, f: (p) => p.rect(8, 17, 2, 6, dark[2]).rect(4, 22, 10, 3, dark[2]).ball(9, 10, 7, 7, ramp(0x5b93d6)).fill((x, y) => (Math.hypot(x - 9, y - 10) < 6.4 && Math.sin(x * 0.9 + y * 0.3) + Math.cos(y * 0.8) > 0.8 ? 0x7fc46a : null)).line(3, 16, 15, 3, gold) },
  sofa: { w: 32, h: 26, tiles: 2, variants: 4, f: (p, v) => { const c = ramp([0x5b93d6, 0xe0695a, 0x5fae74, 0xa573c4][v]!); p.box(3, 2, 26, 14, 3, c).rect(3, 13, 26, 8, c[3]).rect(3, 20, 26, 4, c[1]).box(1, 8, 5, 16, 3, c).box(26, 8, 5, 16, 3, c).rect(15, 13, 1, 7, c[1]).rect(9, 9, 6, 5, c[4]); } },
  table: { w: 32, h: 24, tiles: 2, variants: 2, f: (p, v) => p.rect(5, 15, 2, 8, dark[1]).rect(25, 15, 2, 8, dark[1]).box(1, 5, 30, 12, 9, wood).ball(10, 8, 3, 2, 0xffffff).rect(17, 7, 7, 4, v ? 0xbdd3ff : 0xffe2a6).rect(18, 8, 5, 1, ink) },
  easel: { w: 20, h: 32, tiles: 1, variants: 3, f: (p, v) => { p.line(5, 30, 9, 3, wood[1], 2).line(15, 30, 11, 3, wood[1], 2).rect(3, 5, 14, 15, paper).rect(3, 20, 14, 2, wood[2]); if (v === 0) p.rect(4, 13, 12, 6, 0x9bd97c).ball(12, 9, 2, 2, gold).rect(4, 6, 12, 1, 0xa9d8f2); else if (v === 1) p.ball(10, 12, 4, 5, red).ball(8, 11, 1.4, 1.4, 0xffd0c0); else p.rect(5, 7, 6, 5, blue).rect(9, 11, 6, 6, gold).ball(7, 16, 2, 2, red); } },
  piano: { w: 32, h: 30, tiles: 2, f: (p) => p.box(1, 2, 30, 24, 10, ramp(0x4a4356)).rect(3, 16, 26, 4, 0xffffff).fill((x) => (x % 3 === 2 ? 0xc3c3c9 : null), 3, 16, 26, 4).fill((x) => (x % 6 === 2 || x % 6 === 4 ? ink : null), 3, 16, 26, 2).rect(4, 26, 2, 3, ink).rect(26, 26, 2, 3, ink).rect(12, 4, 8, 5, paper) },
  drum: { w: 18, h: 20, tiles: 1, variants: 2, f: (p, v) => p.rect(2, 7, 14, 10, v ? blue : red).rect(2, 7, 3, 10, shade(v ? blue : red, 0.3)).ball(9, 16, 7, 3, v ? blue : red).ball(9, 7, 7, 3.4, paper).rect(2, 9, 14, 1, gold).fill((x, y) => ((x + y) % 6 === 0 ? gold : null), 2, 10, 14, 7) },
  cooler: { w: 16, h: 30, tiles: 1, f: (p) => p.box(2, 14, 12, 15, 3, ramp(0xe9edf2)).ball(8, 8, 5, 6.4, ramp(0x8dd0f7)).rect(4, 13, 8, 2, 0x5caeea).rect(5, 19, 2, 2, blue).rect(9, 19, 2, 2, red) },
  crate: { w: 16, h: 20, tiles: 1, variants: 2, f: (p) => p.box(1, 3, 14, 16, 5, wood).rect(2, 10, 12, 7, wood[2]).line(3, 16, 12, 10, wood[0]).rect(1, 9, 14, 1, wood[0]).rect(1, 17, 14, 1, wood[0]).rect(3, 5, 10, 1, wood[1]) },
  robot: { w: 18, h: 28, tiles: 1, f: (p) => p.rect(8, 1, 2, 4, steel[1]).ball(9, 2, 1.6, 1.6, red).box(4, 4, 10, 8, 2, steel).rect(6, 7, 2, 2, 0x6ff0c4).rect(10, 7, 2, 2, ink).box(3, 13, 12, 10, 2, ramp(0xe6b84d)).rect(6, 17, 6, 4, 0x3a4052).line(7, 20, 11, 18, red).rect(5, 23, 3, 4, steel[1]).rect(1, 14, 2, 6, steel[1]) },
  telescope: { w: 20, h: 30, tiles: 1, f: (p) => p.line(10, 17, 5, 28, dark[2], 2).line(10, 17, 15, 28, dark[2], 2).line(10, 17, 10, 28, dark[1], 2).line(3, 19, 16, 5, steel[2], 4).line(3, 18, 15, 5, steel[4]).line(14, 6, 17, 3, gold, 4) },
  orrery: { w: 34, h: 32, tiles: 2, f: (p) => { p.rect(16, 18, 3, 9, gold).ball(17, 28, 8, 3, ramp(0xd6a13e)); for (const [rx, ry] of [[15, 6], [10, 4]] as const) for (let a = 0; a < 60; a++) p.px(17 + Math.cos(a / 9.5) * rx, 14 + Math.sin(a / 9.5) * ry, 0xc9b06a); p.ball(17, 13, 4, 4, ramp(0xf2b84b)).ball(4, 11, 2.6, 2.6, ramp(blue)).ball(29, 17, 3, 3, ramp(red)).ball(24, 10, 1.8, 1.8, ramp(0x5fae74)); } },
  reception: { w: 48, h: 26, tiles: 3, f: (p) => p.box(1, 6, 46, 19, 7, wood).rect(4, 16, 40, 6, wood[3]).rect(4, 22, 40, 1, wood[0]).ball(12, 8, 3, 2.4, ramp(gold)).rect(11, 5, 2, 1, gold).rect(24, 6, 8, 5, paper).rect(26, 8, 4, 1, ink).box(36, 2, 6, 8, 1, ramp(0x5fae74)) },
};

/** Lies flat, in the hue of its room, so in pale tones. */
function rug(p: Pix) {
  p.fill((x, y) => { const e = Math.min(x, y, 63 - x, 31 - y); return e < 1 ? ((x + y) & 1 ? null : 0xd8d0cc) : e < 3 ? 0xffffff : e < 4 ? 0xb9aeb0 : e < 6 ? 0xefe6e0 : Math.abs(x - 32) / 2 + Math.abs(y - 16) < 8 ? (Math.abs(x - 32) / 2 + Math.abs(y - 16) < 4 ? 0xffffff : 0xc2b6b8) : 0xdccfcc; });
}

/** What a screen shows, so that one sees from behind an agent what it does. Two pictures each. */
export const doings = ['typing', 'reading', 'searching', 'running', 'testing', 'thinking', 'planning'] as const;
const screens: Record<string, (p: Pix, f: number) => unknown> = {
  typing: (p, f) => { for (let i = 0; i < 4; i++) p.rect(1 + (i % 2), 1 + i * 2, [7, 5, 9, 3 + f * 3][i]!, 1, [0x8db6ff, 0xf5a3c0, 0xd8e6ff, 0x6ff0c4][i]!); },
  reading: (p, f) => { p.rect(2, 0, 10, 9, 0xeef3ff); for (let i = 0; i < 4; i++) p.rect(3, 1 + i * 2, [8, 6, 8, 5][(i + f) % 4]!, 1, 0x7f8fb0); },
  searching: (p, f) => { for (let i = 0; i < 4; i++) p.rect(1, 1 + i * 2, 11, 1, 0x3f5f9c); const x = 4 + f * 4; p.ball(x, 4, 2.6, 2.6, 0xffe06b).ball(x, 4, 1.4, 1.4, 0x1d3a6b).line(x + 2, 6, x + 3, 7, 0xffe06b); },
  running: (p, f) => { p.px(1, 1, 0x6ff0c4).px(2, 2, 0x6ff0c4).px(1, 3, 0x6ff0c4).rect(4, 2, 6, 1, 0xd8e6ff).rect(1, 5, 11, 2, 0x3f5f9c).rect(1, 5, 4 + f * 4, 2, 0x6ff0c4); },
  testing: (p, f) => { for (let i = 0; i < 3; i++) { const on = i < 1 + f; p.px(1, 2 + i * 3, 0x5bd6b2).px(2, 3 + i * 3 - 1, on ? 0x5bd6b2 : 0x3f5f9c).px(3, 1 + i * 3, on ? 0x5bd6b2 : 0x3f5f9c).rect(5, 1 + i * 3, 7, 1, on ? 0xbfead6 : 0x3f5f9c); } },
  thinking: (p, f) => { for (let i = 0; i < 3; i++) p.ball(3 + i * 4, 4.5 - (i === f ? 1 : 0), 1.3, 1.3, i === f ? 0xffffff : 0x8db6ff); },
  planning: (p, f) => { p.rect(1, 1, 4, 3, 0xffe2a6).rect(8, 1, 4, 3, 0xbfead6).rect(4, 6, 5, 3, f ? 0xd8b6ff : 0x8db6ff).line(3, 4, 5, 6, 0xffffff).line(10, 4, 8, 6, 0xffffff); },
};

export function drawProps(sheet: Sheet) {
  for (const [name, t] of Object.entries(things)) for (let v = 0; v < (t.variants ?? 1); v++) {
    // One pixel more all around, for the line.
    const inner = draw(t.w, t.h, (p) => t.f(p, v)), out = new Pix(t.w + 2, t.h + 2).put(inner, 1, 1);
    if (!t.bare) out.outline();
    sheet.add(`${name}.${v}`, out, out.w / 2, out.h - 1);
  }
  sheet.add('rug.0', draw(64, 32, rug), 32, 32);
  // The desk, as seen from either side. The lamp on its edge has the colour of the state.
  const desk = (p: Pix) => { p.box(1, 3, 30, 17, 9, wood).rect(3, 14, 9, 5, wood[1]).rect(20, 14, 9, 5, wood[1]).rect(6, 16, 3, 1, gold).rect(23, 16, 3, 1, gold); };
  sheet.add('desk', draw(34, 22, (p) => { p.put(draw(32, 21, desk), 1, 0).outline(); }), 17, 21);
  sheet.add('monitor', draw(20, 19, (p) => { p.rect(8, 13, 4, 3, 0x6d7788).rect(5, 15, 10, 2, 0x8b95a3).rect(1, 1, 18, 13, 0xdfe4ea).rect(1, 13, 18, 1, 0xa9b2bf).rect(3, 3, 14, 9, 0x1c2130); p.outline(); }), 10, 18);
  sheet.add('laptop', draw(20, 13, (p) => { p.rect(2, 1, 16, 9, 0xc3ccd8).rect(2, 1, 16, 1, 0xeef1f5).rect(1, 10, 18, 2, 0x8b95a3).ball(10, 5.5, 1.8, 1.8, 0xeef1f5); p.outline(); }), 10, 12);
  sheet.add('screen-on', draw(14, 9, (p) => { p.rect(0, 0, 14, 9, 0x1d3a6b); }), 0, 0);
  for (const d of doings) for (const f of [0, 1]) sheet.add(`doing-${d}${f}`, draw(14, 9, (p) => { p.rect(0, 0, 14, 9, 0x1d3a6b); screens[d]!(p, f); }), 0, 0);
  sheet.add('screen-good', draw(14, 9, (p) => { p.rect(0, 0, 14, 9, 0x0f6b53).line(3, 4, 5, 6, 0xffffff, 2).line(5, 6, 10, 1, 0xffffff, 2); }), 0, 0);
  sheet.add('screen-fail', draw(14, 9, (p) => { p.rect(0, 0, 14, 9, 0x8f1f2b).line(4, 1, 9, 6, 0xffffff, 2).line(9, 1, 4, 6, 0xffffff, 2); }), 0, 0);
  sheet.add('screen-need', draw(14, 9, (p) => { p.rect(0, 0, 14, 9, 0xb86200).rect(6, 1, 2, 4, 0xffffff).rect(6, 6, 2, 2, 0xffffff); }), 0, 0);
  sheet.add('screen-waits', draw(14, 9, (p) => { p.rect(0, 0, 14, 9, 0x235a73).rect(2, 3, 3, 3, 0xffffff).px(3, 4, 0x235a73).rect(5, 4, 4, 1, 0xffffff).rect(9, 3, 3, 3, 0xffffff); }), 0, 0);
  sheet.add('screen-limit', draw(14, 9, (p) => { p.rect(0, 0, 14, 9, 0x8f2468).rect(4, 1, 6, 1, 0xffffff).rect(5, 2, 4, 1, 0xffffff).rect(6, 3, 2, 3, 0xffffff).rect(5, 6, 4, 1, 0xffffff).rect(4, 7, 6, 1, 0xffffff); }), 0, 0);
  sheet.add('screen-idle', draw(14, 9, (p) => { p.rect(0, 0, 14, 9, 0x3a4256).rect(2, 6, 4, 1, 0x8b95a3); }), 0, 0);
  // Small things on desks, by the hash of the agent, and the card of one that has not started.
  const small: Draw[] = [(p) => p.rect(1, 3, 5, 5, 0xffffff).rect(6, 4, 1, 3, 0xd3d0cc).rect(2, 4, 3, 1, 0x7b5136), (p) => p.rect(2, 6, 5, 3, 0xc8805a).ball(4.5, 3.6, 3, 3.4, leaf), (p) => p.rect(0, 5, 8, 3, 0xf8f5ec).rect(1, 4, 7, 1, 0xffffff).rect(0, 7, 8, 1, 0xc3c3c9), (p) => p.rect(1, 6, 7, 2, red).rect(2, 4, 6, 2, blue).rect(1, 2, 6, 2, gold), (p) => p.ball(4.5, 4.5, 3, 3.4, 0xffe06b).px(3, 4, ink).px(6, 4, ink).rect(4, 5, 2, 1, 0xf28a3c)];
  small.forEach((f, i) => sheet.add(`small${i}`, draw(10, 11, (p) => { p.put(draw(8, 9, (q) => f(q, 0)), 1, 1).outline(); }), 5, 10));
  sheet.add('plan-card', draw(16, 18, (p) => { p.poly([[2, 16], [3, 2], [13, 2], [14, 16]], paper).rect(4, 5, 8, 1, 0x7a5af0).rect(4, 8, 8, 1, 0xc3c3c9).rect(4, 10, 6, 1, 0xc3c3c9).rect(4, 12, 7, 1, 0xc3c3c9); p.outline(); }), 8, 17);
}
