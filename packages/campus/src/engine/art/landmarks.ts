// What one steers by. Each takes 4 by 4 tiles before its building and may reach up beyond them. They are
// made to be told apart by their outline, because that is what is left of them from far away.
import { type Sheet } from '../atlas.ts';
import { dice, draw, Pix, ramp, shade, type Rgb } from './pixels.ts';

export const markWide = 72, markHigh = 104;
const stone = ramp(0xc9c6c0), wood = ramp(0xa8713f), dark = ramp(0x7b5136), steel = ramp(0xaab4c2), leaf = ramp(0x4fa35a), gold = ramp(0xf2c75c), red = ramp(0xe0695a), blue = ramp(0x5b93d6), white = ramp(0xf3efe6), glass = ramp(0x8fd0f5);
const ink = 0x3a3448;
/** The middle, and the ground. */
const X = 36, Y = 100;

/** A round step of stone that most of them stand on. */
const base = (p: Pix, rx = 30, ry = 9, up = 5) => p.ball(X, Y - ry, rx, ry, stone[0]).rect(X - rx, Y - ry - up, rx * 2, up, stone[1]).ball(X, Y - ry, rx, ry, stone[1]).ball(X, Y - ry - up, rx, ry, stone[3]).ball(X, Y - ry - up + 1, rx - 3, ry - 2, stone[2]);
/** A tower that gets narrower towards the top, with a pattern on it. */
const tower = (p: Pix, y0: number, y1: number, w0: number, w1: number, c: (u: number, y: number) => Rgb) => {
  for (let y = y0; y < y1; y++) { const w = w0 + ((w1 - w0) * (y - y0)) / (y1 - y0); for (let x = Math.round(X - w); x < Math.round(X + w); x++) p.px(x, y, c((x + 0.5 - X) / w, y)); }
  return p;
};
const lit = (r: readonly Rgb[], u: number) => r[u < -0.72 ? 2 : u < -0.15 ? 3 : u < 0.4 ? 2 : u < 0.8 ? 1 : 0]!;

export const marks: Record<string, (p: Pix) => unknown> = {
  windmill: (p) => {
    base(p, 24, 8);
    tower(p, 34, 90, 10, 17, (u, y) => lit(y % 14 < 1 ? [stone[0], stone[0], stone[1], stone[2], stone[3]] : white, u));
    p.poly([[23, 36], [36, 20], [49, 36]], (x) => (x < 34 ? red[3] : x < 42 ? red[2] : red[1])).rect(31, 74, 10, 16, dark[2]).rect(33, 76, 6, 14, dark[1]).rect(32, 52, 8, 9, 0x4c6f9c).rect(35, 52, 1, 9, white[2]).rect(32, 56, 8, 1, white[2]);
    for (const [dx, dy] of [[1, -1], [1, 1], [-1, 1], [-1, -1]] as const) {
      // Cloth on a frame, on one side of each arm.
      const c = (i: number, k: number): [number, number] => [X + dx * i - dy * k, 34 + dy * i + dx * k], along = (x: number, y: number) => ((x - X) * dx + (y - 34) * dy) / 2, across = (x: number, y: number) => ((y - 34) * dx - (x - X) * dy) / 2;
      p.poly([c(7, 0), c(26, 0), c(26, 8), c(7, 8)], (x, y) => { const a = along(x, y), k = across(x, y); return k > 7 || a > 25 || a < 8 || Math.round(a) % 6 === 1 ? wood[1] : k > 3.5 && k < 4.2 ? wood[3] : dx + dy > 0 ? 0xe9ddc6 : 0xfdf6e3; });
      p.line(X, 34, X + dx * 27, 34 + dy * 27, dark[1], 2);
    }
    p.ball(X + 0.5, 34.5, 3.4, 3.4, gold);
  },
  obelisk: (p) => { base(p, 26, 9, 6); p.box(22, 74, 28, 14, 4, stone); tower(p, 14, 76, 6, 10, (u, y) => (y % 9 === 4 && Math.abs(u) < 0.55 && dice(y, Math.round(u * 4)) > 0.3 ? 0x8a7a5c : lit(ramp(0xe0cfa6), u))); p.poly([[30, 15], [36, 3], [42, 15]], (x) => (x < 36 ? gold[4] : gold[2])); },
  lighthouse: (p) => {
    p.ball(X, 90, 30, 9, 0x6f7480).ball(X - 6, 87, 22, 8, ramp(0x9a9fac)).ball(X + 14, 90, 12, 6, ramp(0x868b99));
    tower(p, 30, 88, 9, 14, (u, y) => lit(Math.floor((y - 30) / 12) % 2 ? white : red, u));
    p.rect(24, 28, 24, 3, stone[1]).rect(24, 27, 24, 1, stone[3]).rect(29, 15, 14, 12, 0xffeeb0).rect(31, 16, 3, 10, 0xffffff).rect(29, 15, 1, 12, ink).rect(42, 15, 1, 12, ink).rect(35, 15, 1, 12, 0xe0b050).poly([[26, 15], [36, 5], [46, 15]], (x) => (x < 36 ? red[3] : red[1])).rect(35, 2, 2, 4, ink).rect(32, 74, 8, 13, dark[2]).rect(34, 48, 4, 6, 0x4c6f9c);
  },
  'great-oak': (p) => {
    p.post(27, 58, 18, 36, dark).poly([[18, 97], [28, 84], [30, 96]], dark[2]).poly([[54, 97], [44, 84], [40, 96]], dark[0]).poly([[30, 98], [36, 88], [42, 98]], dark[1]).ball(36, 74, 4, 6, ink).ball(36, 74, 2.6, 4.4, 0xffd77a);
    p.ball(X, 36, 34, 30, leaf[0]);
    for (let i = 0; i < 74; i++) { const a = i < 22 ? i * 0.2856 : dice(i, 1) * 6.283, d = i < 22 ? 0.97 : Math.sqrt(dice(i, 2)) * 0.9, x = X + Math.cos(a) * d * 28, y = 35 + Math.sin(a) * d * 25, l = -(x - X) / 34 * 0.5 - (y - 34) / 30 * 0.85; p.ball(x, y, 7, 6, l > 0.25 ? [leaf[1], leaf[2], leaf[3], leaf[3], leaf[4]] : l > -0.3 ? [leaf[0], leaf[1], leaf[2], leaf[3], leaf[3]] : [leaf[0], leaf[0], leaf[1], leaf[2], leaf[2]]); }
    p.line(20, 58, 20, 72, 0xd8c493).line(28, 60, 28, 72, 0xd8c493).rect(18, 72, 13, 2, wood[3]);
  },
  observatory: (p) => { base(p, 32, 10); p.ball(X, 58, 26, 26, ramp(0x8fa9c4)).rect(10, 62, 52, 24, white[2]).rect(10, 62, 12, 24, white[3]).rect(50, 62, 12, 24, white[1]).rect(8, 60, 56, 4, stone[1]).rect(8, 61, 56, 3, stone[3]).rect(10, 64, 52, 1, stone[0]); p.poly([[34, 60], [38, 30], [48, 34], [48, 60]], 0x2c3558).line(42, 52, 58, 24, steel[1], 6).line(41, 51, 57, 23, steel[3], 3).rect(56, 20, 7, 6, gold[2]); for (const x of [16, 48]) p.rect(x, 70, 8, 9, 0x4c6f9c).rect(x + 3, 70, 1, 9, white[3]); p.rect(31, 70, 10, 16, dark[2]); },
  rocket: (p) => { p.ball(X, 92, 26, 7, 0x7f8391).ball(X, 91, 23, 5, 0x9a9fac); p.poly([[24, 66], [12, 88], [14, 92], [26, 84]], red[3]).poly([[48, 66], [60, 88], [58, 92], [46, 84]], red[0]); for (let y = 6; y < 86; y++) { const w = y < 34 ? 13 * Math.sin(((y - 4) / 30) * 1.57) : 13 - Math.max(0, y - 66) * 0.18; for (let x = Math.round(X - w); x < Math.round(X + w); x++) p.px(x, y, lit(y < 24 || (y > 62 && y < 67) ? red : white, (x + 0.5 - X) / w)); } p.ball(X, 40, 7, 7, steel[1]).ball(X, 40, 5, 5, glass).rect(34, 66, 4, 24, red[2]).rect(29, 85, 14, 5, steel[0]).rect(12, 40, 3, 54, steel[1]).rect(12, 46, 12, 2, steel[1]).rect(12, 58, 12, 2, steel[1]); },
  fountain: (p) => { base(p, 33, 12, 6); p.ball(X, 80, 28, 9, stone[1]).ball(X, 81, 26, 7.5, blue[2]).ball(X - 4, 80, 18, 4, 0x8dd0f7).post(32, 52, 8, 28, stone).ball(X, 54, 16, 5, stone[1]).ball(X, 52, 16, 5, stone[3]).ball(X, 52, 13, 3.4, blue[2]).post(34, 38, 4, 14, stone); for (let i = 0; i < 9; i++) { const a = (i / 8) * 3.14, x = X + Math.cos(a) * 24, top = 36 + Math.abs(Math.cos(a)) * 5; p.line(X, 38, (X + x) / 2, top - 6, 0xe6f7ff).line((X + x) / 2, top - 6, x, 78 - Math.sin(a) * 2, i % 2 ? 0xc9ecff : 0xe6f7ff); } p.ball(X, 34, 3, 4, 0xffffff); },
  'water-tower': (p) => { for (const x of [16, 52]) p.rect(x, 46, 4, 50, steel[1]).rect(x, 46, 1, 50, steel[3]); p.rect(33, 46, 6, 50, steel[0]).line(18, 52, 52, 88, steel[0], 2).line(52, 52, 18, 88, steel[0], 2).rect(16, 70, 40, 2, steel[1]); p.post(10, 18, 52, 26, ramp(0x7fb5c9)).ball(X, 44, 26, 7, 0x4f8296).ball(X, 42, 26, 6, ramp(0x7fb5c9)).rect(10, 24, 52, 7, white[2]).rect(50, 24, 12, 7, white[1]).poly([[7, 19], [36, 4], [65, 19]], (x) => (x < 34 ? red[3] : x < 48 ? red[2] : red[1])).ball(36, 4, 2, 2, gold[2]); },
  pagoda: (p) => { base(p, 30, 9); for (let i = 0; i < 4; i++) { const y = 72 - i * 17, w = 20 - i * 3.6; p.rect(X - w, y - 6, w * 2, 20, 0xf3ead9).rect(X - w, y - 6, 3, 20, red[2]).rect(X + w - 3, y - 6, 3, 20, red[1]).rect(X - 4, y, 8, 14, i ? 0x4c6f9c : dark[2]); const e = w + 9; p.poly([[X - e, y - 4], [X - e + 3, y - 8], [X - w + 2, y - 15], [X + w - 2, y - 15], [X + e - 3, y - 8], [X + e, y - 4]], (x, yy) => (yy > y - 6 ? 0x2f6f6a : (x + yy) % 4 === 0 ? 0x358078 : x < X ? 0x58aca2 : 0x45958c)); } p.rect(35, 0, 2, 7, gold[2]).ball(36, 4, 3, 2, gold[2]); },
  balloon: (p) => { const stripes: Rgb[] = [0xe0695a, 0xf2c75c, 0xf3efe6, 0x5b93d6, 0xe0695a, 0xf2c75c, 0xf3efe6]; for (let y = 2; y < 62; y++) { const w = y < 32 ? 29 * Math.sqrt(1 - ((32 - y) / 30) ** 2) : 29 - ((y - 32) / 30) ** 1.7 * 21; for (let x = Math.round(X - w); x < Math.round(X + w); x++) { const u = (x + 0.5 - X) / w; p.px(x, y, lit(ramp(stripes[Math.floor(((Math.asin(u) / Math.PI) + 0.5) * 7)]!), u)); } } p.line(29, 62, 31, 74, dark[1]).line(42, 62, 40, 74, dark[1]).box(29, 74, 14, 12, 3, wood).fill((x, y) => ((x + y) % 3 === 0 ? wood[1] : null), 29, 78, 14, 7).line(30, 84, 14, 98, 0xd8c493).line(42, 84, 58, 98, 0xd8c493).rect(12, 96, 4, 4, dark[2]).rect(56, 96, 4, 4, dark[2]); },
  statue: (p) => { base(p, 24, 8); p.box(20, 66, 32, 24, 6, stone).rect(26, 76, 20, 8, gold[2]).rect(28, 79, 16, 1, gold[0]).rect(28, 81, 11, 1, gold[0]); const b = ramp(0x6fae9a); p.rect(29, 48, 5, 20, b[2]).rect(38, 48, 5, 20, b[1]).rect(27, 28, 18, 22, b[2]).rect(27, 28, 5, 22, b[3]).rect(41, 28, 4, 22, b[1]).ball(36, 21, 7, 8, b).line(43, 30, 55, 14, b[2], 4).rect(53, 9, 8, 6, b[3]).ball(57, 7, 4, 5, gold).line(27, 30, 21, 46, b[3], 4).box(16, 44, 10, 8, 3, b).poly([[27, 34], [18, 62], [34, 56]], b[1]); },
  crystal: (p) => { p.ball(X, 92, 28, 8, 0x7f8391).ball(X - 3, 90, 24, 7, ramp(0x9a9fac)); const shard = (x: number, w: number, top: number, lean: number, c: Rgb) => { const r = ramp(c); p.poly([[x - w, 88], [x - w + lean, top + w * 1.6], [x + lean, top], [x + 0.5, 92]], r[3]).poly([[x + 0.5, 92], [x + lean, top], [x + w + lean, top + w * 1.4], [x + w, 88]], r[1]).poly([[x - w * 0.35, 91], [x - w * 0.3 + lean, top + w * 0.9], [x + lean, top], [x + w * 0.3, 91]], r[4]); }; shard(18, 6, 58, -5, 0x8f9cf2); shard(55, 7, 50, 6, 0xb48cf0); shard(46, 7, 32, 4, 0x8fd0f5); shard(27, 8, 26, -4, 0xa98cf2); shard(37, 10, 5, 0, 0x9db4ff); },
  ship: (p) => { p.ball(X, 92, 34, 8, blue[2]).ball(X, 91, 32, 6, 0x8dd0f7); p.poly([[4, 66], [12, 90], [58, 90], [69, 62], [60, 68], [14, 70]], (x, y) => (y % 5 === 0 ? dark[1] : y < 72 ? gold[2] : x < 34 ? wood[3] : wood[1])); for (let i = 0; i < 4; i++) p.ball(18 + i * 11, 79, 2, 2, ink); p.rect(22, 14, 2, 54, dark[2]).rect(45, 8, 2, 60, dark[2]); const sail = (x: number, y: number, w: number, h: number) => p.poly([[x - w, y], [x + w, y], [x + w + 3, y + h], [x, y + h + 3], [x - w + 3, y + h]], (a, b) => (a < x ? 0xfdf6e3 : (b - y) % 9 === 8 ? 0xd3c7ae : 0xe9ddc6)); sail(23, 34, 11, 26); sail(46, 28, 13, 30); sail(46, 13, 9, 12); sail(23, 20, 8, 11); p.rect(47, 3, 10, 6, red[2]).rect(24, 9, 8, 5, red[2]); },
  carousel: (p) => { base(p, 32, 10, 4); p.rect(8, 50, 56, 30, 0x4a3b55); for (const [x, c] of [[16, 0xffffff], [32, 0xf5a3c0], [48, 0x8dd0f7]] as const) { p.rect(x + 3, 46, 2, 38, gold[2]).rect(x - 2, 64, 13, 7, c).rect(x + 8, 57, 4, 8, c).rect(x + 11, 58, 3, 3, c).rect(x - 1, 70, 2, 8, shade(c, -0.2)).rect(x + 8, 70, 2, 8, shade(c, -0.2)).rect(x + 2, 62, 5, 3, red[2]).px(x + 11, 58, ink); } p.rect(8, 50, 3, 34, gold[2]).rect(61, 50, 3, 34, gold[1]); for (let x = 2; x < 70; x++) { const s = Math.floor((x - 2) / 8.5) % 2, u = (x - X) / 34; for (let y = Math.round(12 + Math.abs(u) * 30); y < 48; y++) p.px(x, y, lit(s ? red : white, u * 0.9)); p.rect(x, 48, 1, 4 + (Math.floor(x / 3) % 2) * 2, s ? gold[2] : gold[3]); } p.rect(35, 2, 2, 11, gold[2]).poly([[37, 2], [47, 5], [37, 8]], blue[2]); },
  'stone-circle': (p) => { p.ball(X, 82, 33, 15, 0x79b765).ball(X, 82, 26, 10, 0xd3bb80); const s = (x: number, y: number, w: number, h: number) => p.poly([[x, y], [x + 1, y - h], [x + w - 2, y - h - 2], [x + w, y]], (a, b) => (a < x + w * 0.35 ? 0xc9ccd4 : a > x + w * 0.75 ? 0x7f8391 : dice(a, b) > 0.88 ? 0x8d919e : 0xa9adb8)); s(17, 70, 8, 32); s(32, 68, 8, 34); s(47, 70, 8, 32); p.poly([[14, 38], [16, 30], [58, 29], [58, 38]], (x, y) => (y < 33 ? 0xc9ccd4 : dice(x, y, 3) > 0.9 ? 0x7f8391 : 0xa9adb8)); s(4, 86, 9, 26); s(59, 86, 9, 28); s(14, 98, 10, 20); s(46, 98, 11, 24); p.ball(X, 84, 5, 3, 0xffd77a).ball(X, 82, 3, 5, 0xf28a3c).ball(X, 83, 1.6, 3, 0xffeeb0); },
  'radio-mast': (p) => { p.box(14, 82, 44, 14, 5, stone).box(40, 70, 16, 18, 4, ramp(0x7f90a8)).rect(44, 78, 5, 10, dark[2]); for (let y = 8; y < 84; y++) { const w = 2 + (y - 8) * 0.17, c = Math.floor(y / 11) % 2 ? 0xf3efe6 : 0xe0695a; p.rect(X - w - 1, y, 2, 1, c).rect(X + w - 1, y, 2, 1, shade(c, -0.25)); const k = ((y - 8) % 11) / 11; p.px(X - w + 2 * w * k, y, shade(c, -0.12)).px(X + w - 2 * w * k, y, shade(c, -0.12)); if ((y - 8) % 11 === 0) p.rect(X - w, y, 2 * w, 1, c); } p.rect(35, 2, 2, 7, ink).ball(36, 3, 2.4, 2.4, 0xff5a4a); p.ball(24, 40, 7, 7, ramp(0xe9edf2)).ball(26, 41, 4, 4, 0xc3ccd8).ball(49, 54, 7, 7, ramp(0xe9edf2)).ball(47, 55, 4, 4, 0xc3ccd8); },
  sundial: (p) => { base(p, 33, 14, 5); for (let i = 0; i < 12; i++) { const a = (i / 12) * 6.283; p.ball(X + Math.cos(a) * 25, 81 + Math.sin(a) * 9, 2.4, 1.8, i % 3 ? stone[0] : gold[1]); } p.ball(X, 81, 17, 6, stone[4]).ball(X, 81, 15, 5, stone[2]).poly([[37, 82], [58, 86], [40, 78]], 0x8a8578).poly([[30, 82], [44, 32], [46, 82]], (x) => (x < 42 ? gold[3] : gold[1])).line(30, 82, 44, 32, gold[4], 2).ball(44, 31, 4, 4, gold); },
  dinosaur: (p) => { const g = ramp(0x7cb86a), b = ramp(0xd9d79a); p.ball(X, 92, 32, 7, 0x79b765); p.poly([[2, 72], [10, 76], [26, 66], [30, 84], [16, 86]], g[1]).ball(35, 70, 17, 16, g).ball(38, 74, 11, 11, b[2]).rect(24, 78, 9, 16, g[2]).rect(40, 78, 9, 16, g[1]).rect(23, 92, 11, 4, g[1]).rect(39, 92, 12, 4, g[0]).poly([[38, 62], [42, 22], [56, 20], [50, 62]], (x) => (x < 45 ? g[3] : g[2])).ball(52, 20, 13, 9, g).rect(54, 22, 14, 6, g[2]).rect(54, 26, 14, 2, g[0]).ball(53, 16, 2.4, 2.4, 0xffffff).px(53, 16, ink).px(54, 16, ink).px(54, 15, ink).px(64, 20, ink); for (let i = 0; i < 8; i++) { const t = i / 7, x = 44 - t * 36 + (t < 0.35 ? t * 6 : 0), y = 14 + (t < 0.4 ? t * 100 : 40 + (t - 0.4) * 36); p.poly([[x - 4, y + 4], [x - 3, y - 4], [x + 3, y + 1]], red[2]); } p.line(50, 48, 56, 52, g[1], 3); },
  totem: (p) => { base(p, 20, 7, 4); const f = (y: number, c: Rgb, d: Rgb, kind: number) => { p.post(24, y, 24, 24, ramp(c)); p.rect(24, y + 23, 24, 1, ink).rect(28, y + 7, 6, 5, 0xffffff).rect(39, y + 7, 6, 5, 0xffffff).rect(31, y + 8, 3, 4, ink).rect(39, y + 8, 3, 4, ink).rect(27, y + 5, 7, 2, d).rect(39, y + 5, 7, 2, d); if (kind === 0) p.poly([[32, y + 11], [36, y + 19], [41, y + 11]], gold[2]); else if (kind === 1) p.rect(29, y + 16, 15, 4, red[1]).rect(31, y + 16, 2, 2, 0xffffff).rect(35, y + 16, 2, 2, 0xffffff).rect(39, y + 16, 2, 2, 0xffffff); else p.ball(36.5, y + 16, 5, 4, d).ball(36.5, y + 16, 2, 2, ink); }; f(18, 0x45b0ac, 0xf2c75c, 0); f(42, 0xe0695a, 0xf3efe6, 1); f(66, 0xe6b84d, 0x5b93d6, 2); p.poly([[24, 24], [2, 14], [6, 22], [3, 26], [8, 30], [24, 34]], (x) => (x % 6 < 2 ? red[2] : blue[2])).poly([[48, 24], [70, 14], [66, 22], [69, 26], [64, 30], [48, 34]], (x) => (x % 6 < 2 ? red[1] : blue[1])).poly([[26, 18], [30, 6], [33, 18]], gold[2]).poly([[33, 18], [36, 2], [40, 18]], red[2]).poly([[40, 18], [43, 6], [47, 18]], gold[1]); },
  'bell-tower': (p) => { base(p, 24, 8); const b = ramp(0xd8c0a0); p.rect(20, 46, 32, 44, b[2]).rect(20, 46, 9, 44, b[3]).rect(44, 46, 8, 44, b[1]).fill((x, y) => (y % 6 === 0 || (x + Math.floor(y / 6) * 5) % 10 === 0 ? b[1] : null), 20, 46, 32, 44).rect(17, 44, 38, 4, stone[3]).rect(17, 47, 38, 1, stone[0]).rect(20, 22, 6, 22, b[3]).rect(46, 22, 6, 22, b[1]).rect(26, 22, 20, 22, 0x4a3b55).rect(35, 22, 2, 5, ink).ball(36, 34, 7, 8, gold).rect(28, 36, 16, 3, gold[1]).ball(36, 40, 2, 2, ink).rect(17, 19, 38, 4, stone[2]).poly([[16, 20], [36, 2], [56, 20]], (x, y) => (y % 5 === 0 ? 0x4a5568 : x < 36 ? 0x8191ab : 0x66748c)).rect(31, 72, 10, 18, dark[2]).rect(32, 56, 8, 9, 0x4c6f9c); },
  'giant-chess': (p) => { p.fill((x, y) => { const u = (x - 4) / 64, v = (y - 58) / 40; return u < 0 || u >= 1 || v < 0 || v >= 1 ? null : (Math.floor(u * 6) + Math.floor(v * 4)) % 2 ? 0x6b5a4c : 0xf0e6d2; }).rect(4, 97, 64, 3, dark[1]).rect(3, 56, 66, 2, dark[2]); const piece = (x: number, y: number, h: number, w: boolean, top: number) => { const r = w ? white : ramp(0x4c4458); p.ball(x, y, 8, 4, r[1]).ball(x, y - 2, 7, 3.4, r); for (let i = 0; i < h; i++) p.fill((a) => lit(r, (a + 0.5 - x) / 5), Math.round(x - 4 + Math.min(1, i / 8)), Math.round(y - 3 - i), 8 - (i > 7 ? 2 : 0), 1); const t = y - 3 - h; p.ball(x, t, 6, 2.4, r); if (top === 0) p.ball(x, t - 5, 5, 5, r); else if (top === 1) p.rect(x - 6, t - 9, 12, 8, r[2]).rect(x - 6, t - 9, 3, 8, r[3]).rect(x - 6, t - 12, 3, 4, r[3]).rect(x - 1, t - 12, 3, 4, r[2]).rect(x + 3, t - 12, 3, 4, r[1]); else p.poly([[x - 6, t], [x - 8, t - 10], [x, t - 6], [x + 8, t - 10], [x + 6, t]], r[2]).ball(x, t - 9, 2.4, 2.4, r).ball(x - 7, t - 11, 1.8, 1.8, gold[2]).ball(x + 7, t - 11, 1.8, 1.8, gold[2]).rect(x - 1, t - 18, 2, 8, gold[2]).rect(x - 3, t - 16, 6, 2, gold[2]); }; piece(36, 74, 30, true, 2); piece(14, 86, 16, false, 1); piece(57, 90, 11, true, 0); },
  torii: (p) => { p.rect(6, 92, 60, 6, stone[1]).rect(6, 91, 60, 2, stone[3]).post(12, 34, 8, 60, red).post(52, 34, 8, 60, red).rect(10, 88, 12, 6, ink).rect(50, 88, 12, 6, ink).rect(6, 44, 60, 6, red[2]).rect(6, 44, 60, 1, red[3]).rect(6, 49, 60, 1, red[0]).rect(33, 32, 6, 13, red[1]).poly([[0, 22], [4, 32], [68, 32], [72, 22], [62, 25], [10, 25]], red[2]).poly([[0, 17], [0, 23], [10, 26], [62, 26], [72, 23], [72, 17], [60, 21], [12, 21]], 0x3f3a4c).rect(30, 34, 12, 10, 0x3f3a4c).rect(32, 36, 8, 6, gold[2]).line(20, 52, 36, 58, 0xf0dfb4, 2).line(36, 58, 52, 52, 0xf0dfb4, 2).rect(27, 57, 3, 6, 0xffffff).rect(42, 57, 3, 6, 0xffffff); },
  anchor: (p) => { base(p, 26, 9, 5); const s = ramp(0x5f7f9e); for (let a = -0.15; a < 3.3; a += 0.02) p.rect(X + Math.cos(a) * 25 - 3, 54 + Math.sin(a) * 28, 6, 6, a > 1.6 ? s[3] : s[1]); p.poly([[4, 58], [8, 44], [18, 58]], s[3]).poly([[54, 58], [64, 44], [68, 58]], s[1]).post(32, 24, 8, 62, s).rect(16, 34, 40, 6, s[2]).rect(16, 34, 40, 2, s[4]).rect(16, 39, 40, 1, s[0]).ball(X, 16, 10, 10, s).ball(X, 16, 5.4, 5.4, 0x86cb6c); for (let i = 0; i < 7; i++) p.ball(46 + Math.sin(i * 0.9) * 5, 20 + i * 8, 2.8, 3.4, gold[i % 2 ? 2 : 1]).ball(46 + Math.sin(i * 0.9) * 5, 20 + i * 8, 1.1, 1.6, s[0]); },
  beehive: (p) => { p.rect(16, 88, 6, 10, dark[2]).rect(50, 88, 6, 10, dark[1]).box(8, 82, 56, 9, 4, wood); for (let i = 0; i < 6; i++) { const w = [27, 28, 26, 23, 18, 11][i]!; p.ball(X, 76 - i * 11, w, 8, ramp(i % 2 ? 0xf0c662 : 0xe0ab3c)); } p.ball(X, 72, 7, 8, ink).ball(X, 73, 5, 6, 0x5a3b1e); for (const [x, y] of [[8, 34], [62, 26], [58, 60], [14, 58]] as const) p.ball(x, y - 2, 3, 2, 0xffffff).ball(x, y + 1, 4, 2.6, gold[2]).rect(x - 1, y - 1, 1, 4, ink).rect(x + 1, y - 1, 1, 4, ink); },
  'clock-tower': (p) => {
    base(p, 28, 9); const b = ramp(0xc8705a);
    p.rect(19, 40, 34, 50, b[2]).rect(19, 40, 9, 50, b[3]).rect(45, 40, 8, 50, b[1]).fill((x, y) => (y % 4 === 3 ? b[1] : null), 19, 40, 34, 50).rect(19, 40, 4, 50, white[2]).rect(49, 40, 4, 50, white[1]);
    p.rect(15, 14, 42, 28, white[2]).rect(15, 14, 42, 2, white[4]).rect(51, 14, 6, 28, white[1]).rect(15, 40, 42, 2, stone[0]).ball(X, 28, 12, 12, gold[1]).ball(X, 28, 10, 10, 0xfffdf4).line(36, 28, 36, 21, ink, 1).line(36, 28, 41, 31, ink, 1); for (let i = 0; i < 12; i++) p.px(X + Math.cos(i * 0.5236) * 8.4, 28 + Math.sin(i * 0.5236) * 8.4, ink);
    p.poly([[12, 15], [36, 1], [60, 15]], (x, y) => (y % 4 === 0 ? 0x2f6f6a : x < 36 ? 0x58aca2 : 0x45958c)).rect(35, 0, 2, 4, gold[2]).rect(30, 70, 12, 20, dark[2]).ball(36, 70, 6, 5, dark[2]).rect(35, 68, 2, 22, dark[0]); for (const y of [48, 58]) p.rect(33, y, 6, 6, 0x4c6f9c).rect(36, y, 1, 6, white[2]);
  },
};

export function drawLandmarks(sheet: Sheet) {
  for (const [name, f] of Object.entries(marks)) sheet.add(`mark-${name}`, draw(markWide + 2, markHigh, (p) => { p.put(draw(markWide, markHigh, f), 1, 0).outline(); }), markWide / 2 + 1, Y + 1);
}

// ------------------------------------------------------- signs above heads and on floors
// The marks are those of the page (packages/web/src/icons.tsx), so that a state has the same one everywhere.
const tones: Record<string, Rgb> = { need: 0xf08a1d, work: 0x2f78f5, good: 0x16a47d, fail: 0xd4333d, idle: 0x8e8e93, lead: 0x7a5af0, waits: 0x4588a8, limit: 0xb23a88 };
export function drawSigns(sheet: Sheet) {
  /** A round bubble with a point below. Shape and mark say it too, not the colour alone. */
  const bubble = (name: string, tone: Rgb, mark: (p: Pix) => unknown, square = false) => sheet.add(`sign-${name}`, draw(20, 22, (p) => {
    const inner = new Pix(20, 22);
    if (square) inner.rect(3, 2, 14, 14, tone).rect(2, 3, 16, 12, tone); else inner.ball(10, 9, 8, 8, tone);
    inner.poly([[7, 15], [10, 20], [13, 15]], tone);
    inner.fill((x, y) => (inner.at(x, y) && y < 5 && !inner.at(x, y - 1) ? shade(tone, 0.4) : null));
    mark(inner);
    // White around it, and dark around that: seen on any ground, by day and by night.
    const wide = new Pix(20, 22);
    for (let y = 0; y < 22; y++) for (let x = 0; x < 20; x++) if (inner.at(x, y) || inner.at(x - 1, y) || inner.at(x + 1, y) || inner.at(x, y - 1) || inner.at(x, y + 1)) wide.px(x, y, 0xffffff);
    p.put(wide, 0, 0).put(inner, 0, 0).outline(0.8);
  }), 10, 21);
  const w = 0xffffff;
  bubble('permission', tones.need!, (p) => p.rect(9, 3, 2, 7, w).rect(8, 3, 4, 5, w).rect(8, 11, 4, 3, w));
  bubble('question', tones.need!, (p) => p.map(6, 3, ['.wwwwww.', 'ww....ww', '......ww', '....www.', '...ww...', '...ww...', '........', '...ww...', '...ww...'], { w }));
  bubble('error', tones.fail!, (p) => p.line(6, 5, 12, 11, w, 2).line(12, 5, 6, 11, w, 2), true);
  bubble('start', tones.need!, (p) => p.poly([[7, 4], [15, 9], [7, 14]], w));
  bubble('good', tones.good!, (p) => p.line(5, 9, 8, 12, w, 2).line(8, 12, 14, 5, w, 2));
  const glass = ['wwwwwwww', '.w....w.', '.wwwwww.', '..wwww..', '...ww...', '..w..w..', '.w.ww.w.', '.wwwwww.', 'wwwwwwww'];
  // Sand that runs, and one that hangs on another.
  bubble('limit', tones.limit!, (p) => p.map(6, 4, glass, { w }));
  const link = ['.ww....www.', 'w..w..wwwww', 'w..wwwwwwww', 'w..w..wwwww', '.ww....www.'];
  bubble('waits', tones.waits!, (p) => p.map(4, 7, link, { w }));
  // For each state one that can be told by its outline alone, for when nobody can be made out: on the floor, and over heads from further away.
  const seal = (name: string, tone: Rgb, shape: (p: Pix, c: Rgb) => unknown, mark: (p: Pix) => unknown) => sheet.add(`state-${name}`, draw(24, 24, (p) => {
    const inner = draw(24, 24, (q) => shape(q, tone)), wide = new Pix(24, 24);
    for (let y = 0; y < 24; y++) for (let x = 0; x < 24; x++) if ([[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]].some(([i, j]) => inner.at(x + i!, y + j!))) wide.px(x, y, w);
    p.put(wide, 0, 0).put(inner, 0, 0);
    mark(p);
    p.outline(0.8);
  }), 12, 12);
  const round = (p: Pix, c: Rgb) => p.ball(12, 12, 9, 9, c), square = (p: Pix, c: Rgb) => p.rect(4, 3, 16, 18, c).rect(3, 4, 18, 16, c);
  seal('need', tones.need!, (p, c) => p.poly([[12, 1], [23, 21], [1, 21]], c), (p) => p.rect(11, 8, 3, 7, w).rect(11, 17, 3, 3, w));
  for (const f of [0, 1]) seal(`work${f}`, tones.work!, round, (p) => { for (let i = 0; i < 3; i++) p.rect(6 + i * 5, i === 1 ? (f ? 8 : 12) : f ? 12 : 9, 3, 3, w); });
  seal('waits', tones.waits!, (p, c) => p.poly([[12, 1], [23, 12], [12, 23], [1, 12]], c), (p) => p.map(7, 10, link, { w }));
  seal('limit', tones.limit!, (p, c) => p.poly([[8, 2], [16, 2], [22, 8], [22, 16], [16, 22], [8, 22], [2, 16], [2, 8]], c), (p) => p.map(8, 8, glass, { w }));
  seal('good', tones.good!, round, (p) => p.line(7, 12, 10, 15, w, 3).line(10, 15, 17, 8, w, 3));
  seal('fail', tones.fail!, square, (p) => p.line(7, 7, 16, 16, w, 3).line(16, 7, 7, 16, w, 3));
  seal('idle', 0xb9bac2, (p, c) => p.ball(12, 12, 6, 6, c), (p) => p.rect(9, 9, 2, 6, 0x55555c).rect(13, 9, 2, 6, 0x55555c));
  seal('off', 0x77777f, (p, c) => p.ball(12, 12, 6, 6, c), (p) => p.map(8, 9, ['..w..w..', '..w..w..', 'www..www', '..w..w..', '..w..w..'], { w }));
  seal('planned', 0xf4f2fa, (p, c) => p.ball(12, 12, 8, 8, c), (p) => p.fill((x, y) => { const d = Math.hypot(x + 0.5 - 12, y + 0.5 - 12); return d > 6.4 && d < 8.2 && (Math.floor((Math.atan2(y - 11.5, x - 11.5) + 3.15) * 2.55) & 1) ? 0x77707f : null; }).poly([[10, 7], [16, 12], [10, 17]], 0x4a4456));
  bubble('lead', tones.lead!, (p) => p.map(5, 5, ['w...ww...w', 'ww..ww..ww', 'wwwwwwwwww', 'wwwwwwwwww', '.wwwwwwww.'], { w }));
  // Small, without a point: at rest, and the one who sleeps.
  sheet.add('sleep0', draw(12, 10, (p) => { p.map(2, 2, ['wwww', '..w.', '.w..', 'wwww'], { w: 0xffffff }).outline(0.8); }), 6, 9);
  sheet.add('sleep1', draw(12, 14, (p) => { p.map(1, 7, ['wwww', '..w.', '.w..', 'wwww'], { w: 0xffffff }).map(7, 2, ['www', '.w.', 'www'], { w: 0xffffff }).outline(0.8); }), 6, 13);
  for (const f of [0, 1, 2]) sheet.add(`dots${f}`, draw(20, 14, (p) => { p.ball(10, 6, 8, 5, 0xffffff).ball(6, 11, 1.6, 1.4, 0xffffff); for (let i = 0; i < 3; i++) p.ball(6 + i * 4, 6 - (i === f ? 1 : 0), 1.3, 1.3, i === f ? tones.work! : 0xb9c4d6); p.outline(0.7); }), 10, 13);
  // What flies from a manager to an agent, and what falls when something is done.
  sheet.add('letter', draw(16, 13, (p) => { p.rect(1, 1, 14, 10, 0xfbf7ec).line(1, 1, 8, 6, 0xb9aeb0).line(14, 1, 8, 6, 0xb9aeb0).ball(8, 7, 2, 2, tones.lead!); p.outline(); }), 8, 6);
  [0xf2c75c, 0xe0695a, 0x5b93d6, 0x5fae74, 0xf5a3c0].forEach((c, i) => sheet.add(`bit${i}`, draw(3, 3, (p) => p.rect(0, 0, i % 2 ? 3 : 2, i % 2 ? 2 : 3, c)), 1, 1));
  sheet.add('spark', draw(7, 7, (p) => p.rect(3, 0, 1, 7, 0xffffff).rect(0, 3, 7, 1, 0xffffff).rect(2, 2, 3, 3, 0xfff3c4)), 3, 3);
  sheet.add('smoke', draw(9, 9, (p) => p.ball(4.5, 4.5, 4, 4, ramp(0x9a9aa6))), 4, 4);
  // Marks where one walks to, whom one stands by, and whose conversation is open.
  sheet.add('goal', draw(18, 12, (p) => p.fill((x, y) => { const d = Math.hypot((x + 0.5 - 9) / 8.5, (y + 0.5 - 6) / 5.5); return d < 1 && d > 0.72 ? 0xffffff : null; })), 9, 6);
  sheet.add('ring', draw(30, 18, (p) => p.fill((x, y) => { const d = Math.hypot((x + 0.5 - 15) / 14.5, (y + 0.5 - 9) / 8.5); return d < 1 && d > 0.8 ? 0xffffff : null; })), 15, 9);
  sheet.add('arrow', draw(13, 11, (p) => { p.poly([[1, 1], [12, 1], [6.5, 9]], 0xffffff).outline(0.8); }), 6, 10);
  sheet.add('here', draw(26, 34, (p) => { p.ball(13, 12, 11, 11, 0xffffff).poly([[4, 18], [13, 32], [22, 18]], 0xffffff).ball(13, 12, 9, 9, 0xffcf33).ball(13, 12, 4, 4, 0xffffff).outline(0.85); }), 13, 33);
  // Soft light, laid over everything at night.
  sheet.add('glow', draw(64, 64, (p) => { for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) { const d = Math.hypot(x - 31.5, y - 31.5) / 32, a = d < 1 ? (1 - d) ** 2 : 0; if (a > 0.004) p.px(x, y, 0xffffff, Math.round(a * 255)); } }), 32, 32);
  sheet.tile('white', draw(8, 8, (p) => p.rect(0, 0, 8, 8, 0xffffff)));
}
