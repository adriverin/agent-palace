// Images that agents see and pages show.
import type { Picture } from './types.ts';

/** The largest one that is shown, in bytes. */
const largest = 20 * 1024 * 1024;

/**
 * What it really is, by how it begins. Null for everything else, whatever it is called. An SVG is not
 * taken for an image either: it can hold programs.
 */
export function pictureType(head: Uint8Array): string | null {
  const at = (n: number, text: string) => [...text].every((c, i) => head[n + i] === c.charCodeAt(0));
  if (head[0] === 0x89 && at(1, 'PNG\r\n')) return 'image/png';
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'image/jpeg';
  if (at(0, 'GIF8')) return 'image/gif';
  return at(0, 'RIFF') && at(8, 'WEBP') ? 'image/webp' : null;
}

/** Width and height in pixels, as the file itself says. Null if it does not, or if it is cut off. */
export function pictureSides(file: Uint8Array): [width: number, height: number] | null {
  const b = new DataView(file.buffer, file.byteOffset, file.byteLength), word = (n: number) => String.fromCharCode(...file.subarray(n, n + 4));
  try {
    switch (pictureType(file)) {
      case 'image/png': return [b.getUint32(16), b.getUint32(20)];
      case 'image/gif': return [b.getUint16(6, true), b.getUint16(8, true)];
      case 'image/webp': {
        if (word(12) === 'VP8X') return [(b.getUint32(24, true) & 0xffffff) + 1, (b.getUint32(26, true) >>> 8) + 1];
        if (word(12) === 'VP8L') { const x = b.getUint32(21, true); return [(x & 0x3fff) + 1, ((x >>> 14) & 0x3fff) + 1]; }
        return word(12) === 'VP8 ' ? [b.getUint16(26, true) & 0x3fff, b.getUint16(28, true) & 0x3fff] : null;
      }
      case 'image/jpeg':
        // One part after the other, each with its length, up to the one about the picture.
        for (let at = 2; b.getUint8(at) === 0xff;) {
          const kind = b.getUint8(at + 1);
          if (kind === 0xff) { at++; continue; }
          if (kind >= 0xc0 && kind <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(kind)) return [b.getUint16(at + 7), b.getUint16(at + 5)];
          at += 2 + b.getUint16(at + 2);
        }
    }
  } catch { /* cut off */ }
  return null;
}

/** From what a provider keeps, in base64 or as a `data:` address. Null if it is no image. */
export function toPicture(kept: unknown): Picture | null {
  if (typeof kept !== 'string') return null;
  const data = kept.startsWith('data:') ? kept.slice(kept.indexOf(',') + 1) : kept;
  if (data.length > (largest / 3) * 4) return null;
  try {
    const type = pictureType(Uint8Array.from(atob(data.slice(0, 32)), (c) => c.charCodeAt(0)));
    return type ? { type, data } : null;
  } catch {
    return null; // not base64
  }
}
