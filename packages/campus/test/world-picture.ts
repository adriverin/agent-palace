// Draws a world as a plain picture, a few pixels for each tile, to see whether it is any good. No tests in here.
//   node packages/campus/test/world-picture.ts [projects] [agents] [seed] [file.png] [pixels per tile] [place]
import fs from 'node:fs';
import { deflateSync } from 'node:zlib';
import { allocate, emptyConfig, generate, Ground, type Rect, type World } from '../src/world/index.ts';
import { invented } from './world-invented.ts';

type Rgb = [number, number, number];
const hue = (h: number, s = 0.5, l = 0.6): Rgb => { const f = (n: number) => { const k = (n + h / 30) % 12; return Math.round(255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)))); }; return [f(0), f(8), f(4)]; };
const grounds: Record<number, Rgb> = { [Ground.grass]: [126, 176, 96], [Ground.meadow]: [142, 188, 104], [Ground.path]: [214, 190, 142], [Ground.plaza]: [200, 196, 186], [Ground.water]: [84, 144, 200], [Ground.bridge]: [150, 106, 66], [Ground.floor]: [226, 214, 196], [Ground.wall]: [70, 58, 62], [Ground.door]: [240, 160, 60] };
const greens: Record<string, Rgb> = { oak: [58, 116, 60], pine: [34, 84, 66], birch: [116, 160, 72], cherry: [232, 160, 186], maple: [206, 110, 50], willow: [92, 140, 74], apple: [176, 70, 56], bush: [72, 130, 66], hedge: [44, 104, 56], flowers: [236, 210, 90], rock: [140, 140, 146], boulder: [120, 120, 128], menhir: [110, 110, 120], lamp: [250, 236, 170], pond: [84, 144, 200], lily: [120, 190, 120], reeds: [110, 140, 70], rug: [196, 120, 110] };

export function picture(w: World, px: number, only?: Rect): Buffer {
  const b = only ?? w.bounds, W = b.w * px, H = b.h * px, raw = Buffer.alloc((W * 3 + 1) * H);
  const fill = (x: number, y: number, ww: number, hh: number, [r, g, bl]: Rgb) => {
    for (let j = Math.max(0, Math.round(y)); j < Math.min(H, Math.round(y + hh)); j++) for (let i = Math.max(0, Math.round(x)); i < Math.min(W, Math.round(x + ww)); i++) { const k = j * (W * 3 + 1) + 1 + i * 3; raw[k] = r; raw[k + 1] = g; raw[k + 2] = bl; }
  };
  const tile = (x: number, y: number, ww: number, hh: number, c: Rgb) => fill((x - b.x) * px, (y - b.y) * px, ww * px, hh * px, c);
  for (let y = b.y; y < b.y + b.h; y++) for (let x = b.x; x < b.x + b.w; x++) tile(x, y, 1, 1, grounds[w.ground[(y - w.bounds.y) * w.bounds.w + x - w.bounds.x]!]!);
  for (const house of w.buildings) for (const f of house.floors) tile(f.x, f.y, f.w, f.h, hue(house.hue * 30, 0.45, 0.78));
  const area = (r: Rect, c: Rgb) => tile(r.x, r.y, r.w, r.h, c);
  for (const t of w.towns) {
    area(t.rect, hue(t.hue * 30, 0.4, 0.78));
    for (const h of t.houses) area(h.at, hue(h.hue * 30));
    area(t.landmarkAt, hue(t.hue * 30, 0.8, 0.4));
    area(t.gate, [250, 200, 120]);
  }
  if (w.landmark) area(w.landmark.at, [180, 100, 60]);
  if (w.vacant) area(w.vacant.rect, [210, 185, 130]);
  for (const exit of w.exits) area(exit, [255, 190, 50]);
  for (const p of w.props) tile(p.at.x + 0.1, p.at.y + 0.1, p.w - 0.2, p.h - 0.2, greens[p.kind] ?? [150, 110, 80]);
  for (const d of w.buildings.flatMap((r) => r.desks)) { tile(d.at.x, d.at.y + 0.1, 2, 0.8, [120, 84, 60]); tile(d.seat.x + 0.2, d.seat.y + 0.2, 0.6, 0.6, d.agent ? [40, 60, 200] : [170, 160, 150]); }
  tile(w.spawn.x, w.spawn.y, 1, 1, [255, 0, 0]);
  const chunk = (kind: string, data: Buffer) => { const all = Buffer.concat([Buffer.from(kind), data]), out = Buffer.alloc(all.length + 8); out.writeUInt32BE(data.length); all.copy(out, 4); out.writeUInt32BE(crc(all), all.length + 4); return out; };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(W); head.writeUInt32BE(H, 4); head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
function crc(b: Buffer): number {
  let c = ~0;
  for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; }
  return ~c >>> 0;
}

if (import.meta.main && !process.env.NODE_TEST_CONTEXT) {
  const [projects = '8', agents = '40', seed = 'campus', file = 'world.png', px = '4', one] = process.argv.slice(2);
  const world = generate(allocate(emptyConfig(seed), invented(Number(projects), Number(agents))), one);
  fs.writeFileSync(file, picture(world, Number(px)));
  console.log(file, world.bounds, `${world.buildings.length} buildings, ${world.props.length} things`);
}
