// What one walks on. Grass lies everywhere; the rest lies on top of it in layers whose edges are drawn here.
//
// The edges: a tile that is drawn does not lie on a tile of the world but on the corner between four of them.
// Which of the four are, say, water gives 16 cases, and one drawing for each is enough for every shore there
// can be, with round corners. The usual way, one drawing per tile and its eight neighbours, takes 47.
import { type Sheet } from '../atlas.ts';
import { dice, draw, mix, Pix, shade, type Rgb } from './pixels.ts';

export const T = 16;
export const grass = { base: 0x86cb6c, light: 0x9bd97c, dark: 0x6fb65d, deep: 0x4f9a50 };
const sand = { base: 0xecd9a6, light: 0xf8ebc2, dark: 0xd3bb80, deep: 0xb0935c };
const water = { base: 0x5caeea, light: 0x8dd0f7, dark: 0x4595d8, deep: 0x3478bd, foam: 0xe6f7ff };
const stone = { base: 0xdcd7ca, light: 0xefebe0, dark: 0xc2bbab, deep: 0x968e80 };

/** How far a pixel is inside, in pixels, for one of the 16 cases. Bit 1: top left, 2: top right, 4: bottom left, 8: bottom right. */
function depth(mask: number, x: number, y: number, rough: number, seed: number) {
  const u = (x + 0.5) / T, v = (y + 0.5) / T, c = (b: number) => (mask & b ? 1 : 0);
  const f = c(1) * (1 - u) * (1 - v) + c(2) * u * (1 - v) + c(4) * (1 - u) * v + c(8) * u * v;
  // The ripple repeats with every tile, so that edges meet at the border of two drawings.
  const ripple = (dice(x & 15, y & 15, seed) - 0.5) * rough + Math.sin(((x + 2 * y) * Math.PI) / 8) * rough * 0.5;
  return (f - 0.5) * T + ripple;
}
/** Above zero where the area begins further down, so along its upper edge. */
function slope(mask: number, x: number) {
  const u = (x + 0.5) / T, c = (b: number) => (mask & b ? 1 : 0);
  return (c(4) - c(1)) * (1 - u) + (c(8) - c(2)) * u;
}

const tuft = (p: Pix, x: number, y: number, dark: Rgb, light: Rgb) => p.px(x, y, dark).px(x + 1, y + 1, dark).px(x + 2, y, dark).px(x + 1, y - 1, light).px(x + 3, y - 1, light);
export const petals: Rgb[] = [0xffffff, 0xffe06b, 0xff9fb8, 0xb9a5ff];

export function drawGround(sheet: Sheet) {
  for (let i = 0; i < 8; i++) sheet.tile(`grass${i}`, draw(T, T, (p) => {
    p.rect(0, 0, T, T, grass.base);
    if (i < 4) for (let k = 0; k < 3; k++) p.px(2 + dice(i, k) * 12, 2 + dice(k, i, 1) * 12, k % 2 ? grass.light : grass.dark);
    if (i === 4) tuft(p, 4, 6, grass.dark, grass.light);
    if (i === 5) { tuft(p, 9, 11, grass.dark, grass.light); tuft(p, 3, 4, grass.dark, grass.light); }
    if (i === 6) for (const [x, y, c] of [[4, 5, 0], [11, 10, 0], [6, 12, 1]] as const) flower(p, x, y, petals[c]!);
    if (i === 7) { p.rect(6, 8, 4, 2, stone.base).rect(7, 7, 2, 1, stone.light).rect(6, 10, 4, 1, grass.deep); }
  }));

  for (let mask = 1; mask < 16; mask++) for (let i = 0; i < (mask === 15 ? 4 : 1); i++) {
    const name = `${mask}${i ? `.${i}` : ''}`, high = (x: number) => slope(mask, x) > 0.35;
    sheet.tile(`meadow${name}`, draw(T, T, (p) => {
      p.fill((x, y) => {
        const d = depth(mask, x, y, 3.4, 5);
        if (d < 0) return null;
        // Blades here and there, not on every tile alike, or it would look like a net from far away.
        const n = dice(x >> 1, y >> 1, i, 31);
        return d < 1.2 ? grass.dark : n > 0.93 ? ((x + y) & 1 ? 0x8ccf6b : 0xb4e58a) : n < 0.05 ? 0xb4e58a : 0xa0da78;
      });
      if (mask === 15 && i) flower(p, 3 + i * 2, 4 + i, petals[i]!), flower(p, 14 - i * 3, 11, petals[(i + 2) % 4]!);
    }));
    sheet.tile(`path${name}`, draw(T, T, (p) => {
      p.fill((x, y) => {
        const d = depth(mask, x, y, 1.5, 9);
        if (d < -1) return null;
        if (d < 0) return grass.dark;
        if (d < 1) return high(x) ? sand.deep : sand.dark;
        if (d < 3 && high(x)) return sand.dark;
        const s = dice(x, y, 21 + i);
        return s > 0.965 ? sand.dark : s < 0.03 ? sand.light : sand.base;
      });
      if (mask === 15 && i === 1) p.rect(9, 5, 3, 2, sand.dark).rect(9, 4, 2, 1, sand.light);
      if (mask === 15 && i === 2) p.rect(3, 11, 2, 1, sand.dark).px(12, 3, sand.dark).px(13, 3, sand.light);
    }));
    sheet.tile(`plaza${name}`, draw(T, T, (p) => p.fill((x, y) => {
      const d = depth(mask, x, y, 0.4, 3);
      if (d < -1) return null;
      if (d < 0) return stone.deep;
      if (d < 1.4) return stone.light;
      const row = y >> 3, sx = (x + row * 4) % 8, sy = y % 8;
      if (d < 2.4) return stone.dark;
      if (sy === 7 || sx === 7) return stone.dark;
      const slab = dice((x + row * 4) >> 3, row, i);
      return sy === 0 ? stone.light : slab > 0.86 ? mix(stone.base, stone.dark, 0.4) : slab < 0.14 ? mix(stone.base, stone.light, 0.6) : stone.base;
    })));
    // Four pictures next to each other: the card steps through them by itself (see `flows` in gl.ts).
    sheet.tile(`water${name}`, draw(T * 4, T, (p) => {
      for (let f = 0; f < 4; f++) p.fill((X, y) => {
        const x = X - f * T, d = depth(mask, x, y, 0.8, 13), swell = Math.sin((f * Math.PI) / 2) * 0.7;
        if (d < -2.6) return null;
        if (d < -1.6) return grass.dark;
        if (d < 0) return high(x) ? 0xa98758 : sand.base;
        if (high(x) && d < 3) return d < 1.5 ? 0x8c6b45 : 0x6f5439;
        const from = high(x) ? 3 : 0;
        if (d < from + 1.2 + swell) return water.foam;
        if (d < from + 3 + swell) return water.light;
        const wave = (x + 4 * f + (i * 5 + (y >> 3) * 9)) % 16;
        return y % 8 === 3 && wave < 4 ? water.light : y % 8 === 4 && wave > 0 && wave < 5 ? water.dark : water.base;
      }, f * T, 0, T, T);
    }));
    // What lies beyond the campus: the tops of a wood that nobody walks into.
    sheet.tile(`wood${name}`, draw(T, T, (p) => p.fill((x, y) => {
      const d = depth(mask, x, y, 5, 17);
      if (d < -2) return null;
      if (d < 0) return grass.deep;
      const lx = (x + (i & 1) * 5 + ((y >> 3) & 1) * 8) % 16, ly = (y + (i >> 1) * 3) % 8, r = Math.hypot(lx - 8, (ly - 6) * 1.5);
      return r > 7.6 ? 0x31734a : ly < 2 && r < 6 ? 0x4b9a54 : ly < 4 && lx < 9 ? 0x418b4d : 0x3a8249;
    })));
  }
  for (const across of [0, 1]) for (let i = 0; i < 2; i++) sheet.tile(`bridge${across}${i}`, draw(T, T, (p) => p.fill((x, y) => {
    const along = across ? x : y, b = along % 8, n = dice(along >> 3, i, across);
    return b === 7 ? 0x7a5331 : b === 0 ? 0xdcae74 : n > 0.5 && (across ? y : x) % 11 === 3 ? 0xb58350 : mix(0xc99558, 0xb98549, n);
  })));
  for (const side of [0, 1]) sheet.tile(`rail${side}`, draw(side ? 4 : T, side ? T : 9, (p) => {
    if (side) p.rect(0, 0, 4, 16, 0x7a5331).rect(1, 0, 2, 16, 0xdcae74).rect(0, 2, 4, 4, 0xe8c48e).rect(0, 5, 4, 1, 0x7a5331);
    else p.rect(0, 1, 16, 3, 0xdcae74).rect(0, 3, 16, 1, 0x7a5331).rect(2, 0, 3, 9, 0xe8c48e).rect(4, 0, 1, 9, 0x9a6b3e).rect(10, 0, 3, 9, 0xe8c48e).rect(12, 0, 1, 9, 0x9a6b3e);
  }));
}
export function flower(p: Pix, x: number, y: number, c: Rgb) {
  p.px(x, y - 1, c).px(x - 1, y, c).px(x + 1, y, c).px(x, y + 1, shade(c, -0.2)).px(x, y, c === 0xffe06b ? 0xe08a2e : 0xffd84a);
}
