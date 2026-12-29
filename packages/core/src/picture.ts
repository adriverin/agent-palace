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
