// Writes all drawings of the campus as one picture: node scripts/campus-lab-art.ts [file.png] [beginning of a name]
import { drawAll } from '../packages/campus/src/engine/art/index.ts';
import { Sheet } from '../packages/campus/src/engine/atlas.ts';
import { writePng } from './campus-lab-png.ts';

const [file = '.sandbox/shots/atlas.png', only] = process.argv.slice(2);
const began = performance.now(), sheet = new Sheet();
drawAll(sheet);
const drawn = performance.now(), atlas = sheet.pack();
console.log(`${atlas.names().length} drawings in ${Math.round(drawn - began)} ms, packed in ${Math.round(performance.now() - drawn)} ms: ${atlas.size}×${atlas.height}`);
if (!only) writePng(file, atlas.size, atlas.height, atlas.data, 1, 0x7fb56b);
else {
  // Only some of them, four times as large, in rows.
  const some = atlas.names().filter((n) => new RegExp(`^(${only})`).test(n)).map((n) => atlas.get(n)), wide = 300;
  let x = 2, y = 2, row = 0;
  const at = some.map((s) => { if (x + s.w > wide) { x = 2; y += row + 3; row = 0; } const p = { x, y }; x += s.w + 3; row = Math.max(row, s.h); return p; }), high = y + row + 2;
  const out = new Uint8Array(wide * high * 4);
  some.forEach((s, i) => { for (let j = 0; j < s.h; j++) for (let k = 0; k < s.w; k++) out.set(atlas.data.subarray(((s.v + j) * atlas.size + s.u + k) * 4, ((s.v + j) * atlas.size + s.u + k) * 4 + 4), ((at[i]!.y + j) * wide + at[i]!.x + k) * 4); });
  writePng(file, wide, high, out, 4, 0x9ad07c);
}
