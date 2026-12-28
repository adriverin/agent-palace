// Writes pixels as a PNG, so that the art of the campus can be looked at without a browser.
import fs from 'node:fs';
import zlib from 'node:zlib';

export function writePng(file: string, w: number, h: number, rgba: Uint8Array, scale = 1, back?: number) {
  const W = w * scale, H = h * scale, raw = Buffer.alloc((W * 4 + 1) * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (Math.floor(y / scale) * w + Math.floor(x / scale)) * 4, o = y * (W * 4 + 1) + 1 + x * 4, a = rgba[i + 3]! / 255;
    // The atlas holds colours that are already multiplied by how solid they are.
    for (let c = 0; c < 3; c++) raw[o + c] = back === undefined ? (a ? Math.min(255, rgba[i + c]! / a) : 0) : rgba[i + c]! + ((back >> (16 - 8 * c)) & 255) * (1 - a);
    raw[o + 3] = back === undefined ? rgba[i + 3]! : 255;
  }
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]), out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(zlib.crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(W, 0);
  head.writeUInt32BE(H, 4);
  head.set([8, 6, 0, 0, 0], 8);
  fs.writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(raw, { level: 1 })), chunk('IEND', Buffer.alloc(0))]));
}
