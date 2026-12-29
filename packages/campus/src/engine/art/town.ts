// The miniatures on the map. Roof and front of a cottage are separate, so that a town wears the colours of its actual buildings.
import type { Sheet } from '../atlas.ts';
import { styles } from './building.ts';
import { draw, ramp, shade } from './pixels.ts';

export function drawTown(sheet: Sheet) {
  const beam = ramp(0x966244), stone = ramp(0xc1bcc0), gold = ramp(0xffc54d), ink = 0x403554;
  for (const [name, style] of Object.entries(styles)) {
    sheet.add(`cottage-${name}`, draw(36, 40, p => {
      p.fill((x,y) => style.front(x % 16, y - 19), 4, 19, 28, 19);
      p.rect(4, 35, 28, 3, beam[1]).rect(4, 23, 28, 3, ink, 105);
      for (const x of [6, 24]) {
        p.box(x, 27, 6, 6, 1, beam).rect(x + 1, 28, 4, 4, 0x485478).rect(x + 1, 28, 3, 2, 0x98d8ed).rect(x - 1, 33, 8, 1, 0xffe7b4);
      }
      p.box(14, 26, 8, 12, 2, beam).rect(15, 28, 6, 10, beam[0]).rect(15, 29, 5, 9, beam[1]).px(19, 33, gold[4]);
      p.box(13, 37, 10, 2, 1, stone).box(24, 5, 5, 11, 1, stone).box(23, 4, 7, 4, 1, beam).outline();
    }));
    sheet.add(`tiles-${name}`, draw(36, 40, p => {
      p.poly([[1, 24], [8, 9], [28, 9], [35, 24]], (x,y) => {
        const k = style.roof(x, y - 9);
        return shade(0xfafafa, Math.min(0, k - 1 - (x > 27 + (y - 9) / 3 ? 0.29 : 0)));
      });
      p.box(7, 8, 22, 3, 1, ramp(0xe4e4ef)).rect(1, 23, 34, 2, 0x837990);
      p.poly([[6, 23], [13, 14], [20, 23]], 0x776c88).poly([[8, 22], [13, 16], [18, 22]], 0xfff7ea);
      p.rect(12, 19, 3, 3, ink).outline();
    }));
  }
  sheet.add('candle', draw(36, 40, p => { for (const x of [7,25]) p.rect(x,28,4,4,0xffc55e).rect(x,28,3,2,0xfffadb); }));
  sheet.add('turret', draw(32, 68, p => {
    p.post(5, 30, 22, 35, stone).rect(5, 38, 22, 3, 0x63556d);
    for (let i = 0; i < 4; i++) p.rect(5, 43 + i * 6, 22, 1, stone[1]).rect(8 + (i % 2) * 7, 41 + i * 6, 1, 3, stone[1]);
    p.box(3, 60, 26, 6, 2, stone).box(3, 30, 26, 8, 2, stone);
    p.rect(13, 44, 6, 12, stone[1]).rect(14, 45, 4, 10, ink).rect(14, 46, 2, 7, 0xffd875);
    for (const x of [3, 14, 24]) p.box(x, 26, 5, 7, 2, stone);
    p.rect(15, 3, 2, 28, beam[0]).poly([[16,4],[30,6],[26,10],[30,14],[16,13]], 0xef5251).rect(16, 5, 2, 8, gold[4]).ball(16, 4, 2, 2, gold).outline();
  }));
  sheet.add('lintel', draw(32, 16, p => {
    p.box(0, 1, 32, 11, 3, beam).rect(1, 5, 30, 3, gold[3]).rect(0, 11, 32, 2, ink).outline();
  }));
  sheet.add('rampart', draw(16, 16, p => {
    p.box(0, 3, 16, 13, 3, stone).rect(0, 11, 16, 1, stone[1]);
    for (const x of [0,8]) p.box(x, 0, 5, 6, 2, stone).rect(x, 7, 1, 4, stone[1]).rect(x+4,12,1,3,stone[1]);
    p.rect(0, 15, 16, 1, ink);
  }));
  sheet.add('pennant', draw(16, 22, p => {
    p.poly([[2,1],[14,1],[14,20],[8,16],[2,20]], 0xf3f0ff).rect(2,1,2,18,0xaaa6bb);
    p.poly([[8,4],[12,9],[8,14],[4,9]], 0xffffff).outline();
  }));
  sheet.add('fence', draw(16, 16, p => {
    p.box(0, 5, 16, 5, 1, beam).rect(0, 10, 16, 1, ink);
    for (const x of [2,10]) p.box(x, 2, 4, 13, 2, ramp(0xe4ae6a)).rect(x, 14, 4, 2, beam[0]).px(x+1, 7, ink);
  }));
  sheet.add('site', draw(38, 36, p => {
    for (const x of [6,27]) p.post(x, 6, 5, 28, beam);
    p.box(2, 2, 34, 24, 3, beam).box(4, 6, 30, 17, 1, ramp(0xffe1a3));
    for (const x of [5,31]) for (const y of [8,19]) p.rect(x, y, 2, 2, beam[1]);
    p.outline();
  }));
  sheet.add('add', draw(20, 20, p => {
    p.ball(10,10,9,9,0xfff9df).ball(10,10,8,8,0x147f66).rect(8,4,4,12,0xffffff).rect(4,8,12,4,0xffffff).outline();
  }), 10, 10);
}
