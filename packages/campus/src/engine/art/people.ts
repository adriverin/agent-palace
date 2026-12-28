// The characters. Each harness has a head of its own, so that it is known by its outline alone, also
// from behind and in the dark: Claude a burst of coral hair, Codex a helmet with a prompt on its visor,
// Gemini a hood with two points and a star. Everybody else wears a cap.
import { type Sheet } from '../atlas.ts';
import { draw, mix, Pix, ramp, shade, type Ramp, type Rgb } from './pixels.ts';

export type Kind = 'claude' | 'codex' | 'gemini' | 'other' | 'hero';
export type Dress = 'worker' | 'manager' | 'guide';
export type View = 'down' | 'up' | 'side';
/** `sit` and what follows happen at a desk, seen from behind (`up`) or from the front (`down`). */
export const walks = ['stand', 'step1', 'step2'] as const;
export const sits = ['sit', 'type1', 'type2', 'wave1', 'wave2', 'slump', 'cheer', 'think'] as const;
export type Pose = (typeof walks)[number] | (typeof sits)[number];

/** How many looks there are of each. The hash of an agent's key picks one. */
export const looks: Record<Dress, Record<Exclude<Kind, 'hero'>, number>> = {
  worker: { claude: 6, codex: 6, gemini: 6, other: 12 }, manager: { claude: 2, codex: 2, gemini: 2, other: 2 }, guide: { claude: 1, codex: 1, gemini: 1, other: 1 },
};
/** Above the head there is space for a crown. */
export const wide = 24, high = 33;

const skins: Rgb[] = [0xfbd9b9, 0xe8b48c, 0xb97e56, 0xf6caa2, 0x8a5a3e, 0xd99b6c];
const coats: Rgb[] = [0xf3ead9, 0x5f7f9e, 0x6b9e72, 0xc58f4e, 0x8c6ba8, 0x4d5a70, 0xd58f9b, 0x3f8f8b, 0x9a8f7f, 0xb7c878, 0x7a4f4f, 0xe5d08a];
const hairs: Rgb[] = [0x5b3a29, 0x2e2a35, 0xc98e4a, 0x8a4b32, 0xe6cf9a, 0x70757f];
const caps: Rgb[] = [0x4aa27a, 0x4f7ec2, 0xc9628a, 0xd9a13e, 0x7c65b8, 0x4c4f5c];
const eye = 0x2b2440, violet = 0x7a5af0, gold = 0xf2c75c;

interface Outfit { kind: Kind; dress: Dress; look: number; skin: Rgb; coat: Ramp; trousers: Rgb; shoes: Rgb; hair: Ramp; extra: 'none' | 'scarf' | 'headphones' | 'glasses' | 'stripe' | 'bag' }
const extras: Outfit['extra'][] = ['none', 'headphones', 'scarf', 'glasses', 'stripe', 'bag'];

function outfit(kind: Kind, dress: Dress, look: number): Outfit {
  const n = look + (dress === 'manager' ? 1 : 0);
  const own: Record<Kind, Rgb> = { claude: 0xe07a55, codex: 0xf0f2f5, gemini: 0x4c86f2, other: hairs[(n * 5 + 1) % hairs.length]!, hero: 0x6a3f2a };
  const coat = kind === 'hero' ? 0xffcf33 : dress === 'manager' ? violet : dress === 'guide' ? 0x3a3f4d : kind === 'claude' ? [0xf6ead6, 0x5f7f9e, 0x7da37a, 0xb9705a, 0x4d5a70, 0xe5d08a][n % 6]! : kind === 'codex' ? [0x3b414d, 0x5a6b7e, 0x2f5d5a, 0x6a5a78, 0x7c8794, 0x3f5284][n % 6]! : kind === 'gemini' ? [0x4a5fc4, 0x7b62c9, 0x3d86a8, 0xb06aa8, 0x39477c, 0x6c9be0][n % 6]! : coats[(n * 5 + 1) % coats.length]!;
  return {
    kind, dress, look: n, skin: kind === 'hero' ? skins[0]! : skins[(n * 5 + (kind === 'gemini' ? 2 : 0)) % skins.length]!, coat: ramp(coat), trousers: kind === 'hero' ? 0x3f6fae : [0x4a4f63, 0x5d4a3f, 0x3b4a5e, 0x6a6470][n % 4]!, shoes: kind === 'hero' ? 0x8a4b32 : 0x3a3040,
    hair: ramp(own[kind]), extra: kind === 'hero' ? 'bag' : dress !== 'worker' ? 'none' : extras[n % extras.length]!,
  };
}

/** A sheet whose middle is at x = 11, and whose feet are at y = 26, wherever that is on the drawing. */
class Body extends Pix {
  constructor() { super(wide, high); }
  override px(x: number, y: number, c: Rgb, a = 255): this { return super.px(Math.floor(x) + 1, Math.floor(y) + 5, c, a); }
}
const floor = 27;
function figure(o: Outfit, view: View, pose: Pose): Pix {
  const p = new Body(), step = pose === 'step1' ? 1 : pose === 'step2' ? 2 : 0, sitting = (sits as readonly string[]).includes(pose);
  const slump = pose === 'slump', dy = step ? 1 : slump ? 4 : 0, c = o.coat, skinny = shade(o.skin, -0.2), glove = o.kind === 'codex' ? 0xdfe4ea : o.skin;
  if (!sitting) {
    const leg = (x: number, up: number, w = 3) => p.rect(x, 22, w, 4 - up, o.trousers).rect(x, 25 - up, w, 2, o.shoes).rect(x, 25 - up, w, 1, shade(o.shoes, 0.18));
    if (view === 'side') { if (step) { leg(step === 1 ? 6 : 8, 1); leg(step === 1 ? 12 : 10, 0); } else leg(9, 0, 4); }
    else { leg(7, step === 1 ? 1 : 0); leg(12, step === 2 ? 1 : 0); }
  }
  // Coat.
  const top = 15 + dy, deep = sitting ? floor - top : 8;
  if (view === 'side') {
    p.rect(8, top, 7, deep, c[2]).rect(8, top, 2, deep, c[1]).rect(13, top, 2, deep, c[3]);
    const swing = step === 1 ? -2 : step === 2 ? 2 : 0;
    p.rect(10 + swing, top + 2, 3, 5, c[1]).rect(10 + swing, top + 6, 3, 2, glove);
  } else {
    p.rect(6, top, 10, deep, c[2]).rect(6, top, 10, 1, c[3]).rect(6, top, 2, deep, c[3]).rect(14, top, 2, deep, c[1]).rect(6, top + deep - 1, 10, 1, c[1]);
    if (view === 'down') p.rect(10, top + 1, 1, deep - 1, c[1]);
    arms(p, o, view, pose, top, glove);
  }
  if (o.dress === 'manager') {
    // A long coat with golden shoulders, and a sash.
    if (view !== 'side') p.rect(5, top, 3, 2, gold).rect(14, top, 3, 2, gold).rect(5, top + 1, 3, 1, shade(gold, -0.3)).rect(14, top + 1, 3, 1, shade(gold, -0.3));
    else p.rect(9, top, 4, 2, gold);
    if (view === 'down') for (let i = 0; i < 6; i++) p.rect(8 + i, top + 1 + i, 2, 1, gold);
  } else if (o.dress === 'guide') {
    if (view === 'down') p.rect(8, top, 6, 2, 0xf4f4f7).rect(10, top + 1, 2, 4, 0xf4f4f7).px(10, top + 2, 0x5ac8c0).px(11, top + 3, 0x5ac8c0);
    else p.rect(8, top, 6, 1, 0xf4f4f7);
  } else if (o.kind === 'codex' && view === 'down') p.rect(9, top + 2, 4, 3, 0xdfe4ea).px(10, top + 3, 0x59e0b0).px(11, top + 3, 0xf2b84b);
  if (o.extra === 'scarf') { const s = o.kind === 'claude' ? 0x4f9d8f : 0xe0695a; p.rect(view === 'side' ? 8 : 7, top, view === 'side' ? 7 : 8, 2, s); if (view === 'down') p.rect(12, top + 2, 2, 3, shade(s, -0.2)); }
  if (o.extra === 'stripe' && view !== 'side') p.rect(6, top + 3, 10, 2, mix(c[2], 0xffffff, 0.55));
  if (o.extra === 'bag') {
    const b = ramp(o.kind === 'hero' ? 0x2f7f9e : 0x9b6b45);
    if (view === 'up') p.box(7, top + 1, 8, 7, 3, b).rect(10, top + 4, 2, 2, gold);
    else if (view === 'side') p.box(5, top + 1, 4, 6, 2, b);
    else p.rect(7, top, 1, 6, b[2]).rect(14, top, 1, 6, b[2]);
  }
  head(p, o, view, dy, skinny, pose);
  const out = new Pix(wide, high).put(p, 0, 0).outline();
  if (view === 'up' && sitting) out.put(chair(o), 0, 0);
  return out;
}

function arms(p: Pix, o: Outfit, view: View, pose: Pose, top: number, hand: Rgb) {
  const c = o.coat, down = (x: number, d = 0) => p.rect(x, top + 1 + d, 2, 5, c[x < 11 ? 3 : 0]).rect(x, top + 6 + d, 2, 2, hand);
  const raised = (x: number, out: number) => p.rect(x, top - 4, 2, 7, c[x < 11 ? 3 : 1]).rect(x + out, top - 8, 2, 4, c[x < 11 ? 3 : 1]).rect(x + out, top - 10, 2, 3, hand);
  switch (pose) {
    case 'stand': case 'sit': down(4); down(16); break;
    case 'step1': down(4, -1); down(16, 0); break;
    case 'step2': down(4, 0); down(16, -1); break;
    case 'wave1': down(4); raised(16, 1); break;
    case 'wave2': down(4); raised(16, 3); break;
    case 'cheer': raised(4, -1); raised(16, 1); break;
    case 'think': down(4); if (view === 'down') p.rect(14, top + 1, 3, 3, c[1]).rect(12, top - 1, 3, 3, hand); else p.rect(16, top - 1, 2, 5, c[1]); break;
    case 'slump': p.rect(3, top + 3, 4, 3, c[3]).rect(15, top + 3, 4, 3, c[1]); break;
    default: {
      // Hands on the keys, one after the other.
      const l = pose === 'type1' ? 1 : 0;
      if (view === 'down') p.rect(4, top + 1, 2, 5, c[3]).rect(16, top + 1, 2, 5, c[1]).rect(6, top + 5 - l, 3, 2, hand).rect(13, top + 4 + l, 3, 2, hand);
      else p.rect(4, top + 1 - l, 2, 5, c[3]).rect(16, top + l, 2, 5, c[1]);
    }
  }
}

/** The back of an office chair, which hides most of who sits on it. */
function chair(o: Outfit): Pix {
  const r = ramp(o.dress === 'manager' ? 0x8f6b3a : 0x5a6275);
  return new Body().box(6, 20, 10, 6, 2, r).rect(5, 21, 1, 4, 0x2c2a3c).rect(16, 21, 1, 4, 0x2c2a3c).rect(6, 26, 10, 1, 0x2c2a3c).rect(6, 19, 10, 1, 0x2c2a3c);
}

function face(p: Pix, o: Outfit, view: View, y: number, shaded: Rgb, pose: Pose) {
  const s = o.skin, shut = pose === 'slump';
  if (view === 'down') {
    p.rect(6, y + 3, 10, 8, s).rect(5, y + 5, 12, 4, s).rect(7, y + 11, 8, 1, shaded);
    if (shut) p.rect(7, y + 8, 2, 1, eye).rect(13, y + 8, 2, 1, eye);
    else {
      const up = pose === 'think' ? 1 : 0;
      p.rect(7, y + 6 - up, 2, 3, eye).rect(13, y + 6 - up, 2, 3, eye).px(7, y + 6 - up, 0xffffff).px(13, y + 6 - up, 0xffffff);
      if (pose === 'cheer') p.rect(10, y + 9, 2, 1, 0xa8483f).px(9, y + 9, 0xa8483f).px(12, y + 9, 0xa8483f);
    }
    p.px(6, y + 9, mix(s, 0xf0605a, 0.4)).px(15, y + 9, mix(s, 0xf0605a, 0.4));
  } else if (view === 'side') {
    p.rect(7, y + 3, 10, 8, s).rect(9, y + 11, 6, 1, shaded).px(17, y + 7, s).px(17, y + 8, shaded).rect(14, y + 6, 1, 3, eye).px(15, y + 9, mix(s, 0xf0605a, 0.4));
  } else p.rect(7, y + 3, 8, 9, shaded);
}

function head(p: Pix, o: Outfit, view: View, dy: number, shaded: Rgb, pose: Pose) {
  const y = 3 + dy, [, h1, h, h2, h3] = o.hair, side = view === 'side', back = view === 'up';
  if (o.kind !== 'codex') face(p, o, view, y, shaded, pose);
  if (o.kind === 'claude') {
    // Rays all around, longer and shorter in turns.
    const cx = side ? 10 : 11, cy = y + 5;
    for (let a = 0; a < 14; a++) {
      const w = (a / 14) * 2 * Math.PI - Math.PI / 2, long = a % 2 ? 8.6 : 10.8, dx = Math.cos(w), down = Math.sin(w);
      if ((down > 0.5 && !back) || (side && dx > 0.45 && down > -0.7)) continue;
      p.poly([[cx + Math.cos(w - 0.36) * 5, cy + Math.sin(w - 0.36) * 5], [cx + dx * long, cy + down * long], [cx + Math.cos(w + 0.36) * 5, cy + Math.sin(w + 0.36) * 5]], down + dx < -0.3 ? h2 : dx > 0.5 ? h1 : h);
    }
    if (back) p.ball(cx, cy, 6.8, 6.6, [h1, h, h, h2, h3]);
    else if (side) p.rect(5, y, 11, 3, h).rect(6, y, 5, 1, h2).rect(4, y + 2, 6, 7, h).rect(4, y + 7, 5, 2, h1).rect(13, y + 3, 3, 1, h1).rect(10, y + 3, 2, 2, h1);
    else p.rect(5, y, 12, 3, h).rect(6, y, 5, 1, h2).rect(4, y + 2, 2, 7, h).rect(16, y + 2, 2, 7, h1).map(6, y + 3, ['hhhhhhhhhh', 'hh.h..h.hh', 'h........h'], { h: h1 });
  } else if (o.kind === 'codex') {
    const s = ramp(o.look % 6 === 3 ? 0xf3dcb8 : o.look % 6 === 5 ? 0xcfe0f2 : 0xeef1f5), x = side ? 5 : 4;
    p.rect(x + 1, y - 1, 12, 13, s[2]).rect(x, y + 1, 14, 9, s[2]).rect(x + 1, y - 1, 12, 1, s[4]).rect(x, y + 1, 2, 8, s[4]).rect(x + 12, y + 1, 2, 9, s[1]).rect(x + 1, y + 10, 12, 2, s[1]);
    p.rect(side ? 9 : 10, y - 4, 2, 3, 0x8b95a3).ball(side ? 10 : 11, y - 4.4, 1.7, 1.7, 0x59e0b0);
    const glow = pose === 'slump' ? 0x5c6675 : 0x6ff0c4;
    if (view === 'down') {
      p.rect(6, y + 2, 10, 7, 0x20242e).rect(6, y + 2, 10, 1, 0x3c4454).px(6, y + 2, s[2]).px(15, y + 2, s[2]).px(6, y + 8, s[2]).px(15, y + 8, s[2]);
      // The prompt: an angle and a line.
      if (pose === 'slump') p.rect(8, y + 6, 2, 1, glow).rect(12, y + 6, 2, 1, glow);
      else if (pose === 'cheer') p.px(7, y + 6, glow).px(8, y + 5, glow).px(9, y + 6, glow).px(12, y + 6, glow).px(13, y + 5, glow).px(14, y + 6, glow);
      else p.px(7, y + 4, glow).px(8, y + 5, glow).px(9, y + 5, glow).px(8, y + 6, glow).px(7, y + 7, glow).px(7, y + 6, glow).px(8, y + 4, glow).rect(11, y + 7, 4, 1, glow);
      p.rect(3, y + 4, 1, 4, 0x8b95a3).rect(18, y + 4, 1, 4, 0x6d7788);
    } else if (side) p.rect(12, y + 2, 7, 7, 0x20242e).rect(12, y + 2, 7, 1, 0x3c4454).px(15, y + 4, glow).px(16, y + 5, glow).px(15, y + 6, glow).rect(17, y + 7, 2, 1, glow).ball(9, y + 5.5, 2, 2.4, 0x8b95a3);
    else p.rect(7, y + 2, 8, 6, s[1]).rect(8, y + 3, 6, 4, 0x8b95a3).rect(9, y + 4, 4, 1, s[1]).rect(9, y + 6, 4, 1, s[1]);
  } else if (o.kind === 'gemini') {
    // From blue on the left to rose on the right, as the evening sky.
    const sky = (x: number, dark = 0) => shade(mix(x < 11 ? 0x4f8df8 : 0x9a74e0, x < 11 ? 0x9a74e0 : 0xe07a9a, ((x < 11 ? x - 3 : x - 11) / 8)), -dark);
    const cloth = (x: number, yy: number, w: number, hh: number, dark = 0) => p.fill((a) => sky(a, dark), x, yy, w, hh);
    if (side) {
      p.poly([[5, y + 3], [6, y - 4], [11, y + 1]], (x) => sky(x)).poly([[10, y + 1], [14, y - 4], [15, y + 2]], (x) => sky(x, 0.1));
      cloth(5, y, 10, 4); cloth(4, y + 2, 7, 9); cloth(4, y + 9, 6, 3, 0.25); cloth(14, y + 1, 2, 2);
    } else {
      p.poly([[4, y + 4], [4, y - 5], [10, y + 1]], (x) => sky(x)).poly([[12, y + 1], [18, y - 5], [18, y + 4]], (x) => sky(x));
      cloth(5, y - 1, 12, back ? 12 : 4); cloth(4, y + 1, 2, 10); cloth(16, y + 1, 2, 10, 0.15);
      if (back) cloth(5, y + 9, 12, 3, 0.22);
      else cloth(6, y + 3, 1, 7, 0.3), cloth(15, y + 3, 1, 7, 0.3), cloth(6, y + 3, 10, 1, 0.25);
      // The star.
      const sy = back ? y + 5 : y + 1, star = 0xfff3c4;
      p.rect(9, sy, 4, 2, star).rect(10, sy - 2, 2, 6 - (back ? 0 : 1), star).rect(8, sy, 1, 1, star).rect(13, sy, 1, 1, star);
    }
  } else if (o.kind === 'hero') {
    // A wide hat with a blue ribbon.
    const straw = ramp(0xf6e3b0), band = 0x2f7f9e;
    if (back) p.rect(5, y + 3, 12, 7, h).rect(5, y + 8, 12, 2, h1).rect(7, y + 10, 8, 1, h1);
    else if (side) p.rect(5, y + 3, 6, 6, h).rect(5, y + 8, 5, 1, h1);
    else p.rect(5, y + 4, 2, 4, h).rect(15, y + 4, 2, 4, h1).rect(7, y + 4, 8, 1, h);
    p.ball(11, y, 6, 4.4, straw).rect(5, y + 1, 12, 2, band).rect(5, y + 2, 12, 1, shade(band, -0.25));
    p.rect(2, y + 3, 18, 1, straw[3]).rect(1, y + 4, 20, 1, straw[2]).rect(3, y + 5, back ? 16 : 4, 1, straw[1]);
    if (!back) p.rect(15, y + 5, 4, 1, straw[1]);
  } else {
    // Hair of several kinds, and a cap in the colour of the harness.
    const cap = ramp(caps[Math.floor(o.look / 2) % caps.length]!), long = o.look % 3 === 1;
    if (back) p.rect(5, y + 1, 12, long ? 12 : 9, h).rect(5, y + (long ? 11 : 8), 12, 2, h1).rect(6, y + 1, 4, 8, h2);
    else if (side) p.rect(5, y + 2, 6, long ? 11 : 7, h).rect(5, y + (long ? 11 : 7), 5, 2, h1);
    else p.rect(5, y + 3, 2, long ? 9 : 4, h).rect(15, y + 3, 2, long ? 9 : 4, h1).map(7, y + 4, ['hhhhhhhh', 'h.hh..hh'], { h });
    p.rect(6, y - 2, 10, 1, cap[3]).rect(5, y - 1, 12, 4, cap[2]).rect(5, y - 1, 4, 2, cap[3]).rect(14, y - 1, 3, 4, cap[1]).rect(5, y + 2, 12, 1, cap[1]);
    if (side) p.rect(14, y + 2, 6, 1, cap[2]).rect(14, y + 3, 6, 1, cap[0]);
    else if (!back) p.rect(4, y + 3, 14, 1, cap[2]).rect(5, y + 4, 12, 1, cap[0]).rect(9, y - 1, 4, 2, 0xffffff);
    else p.rect(9, y + 1, 4, 1, h);
  }
  if (o.extra === 'headphones') {
    const m = 0x4c5468;
    if (side) p.rect(10, y - 2, 2, 7, m).ball(11, y + 6, 2.6, 2.8, ramp(0xe0695a));
    else p.rect(5, y - 2, 12, 1, m).rect(3, y - 1, 2, 5, m).rect(17, y - 1, 2, 5, m).rect(2, y + 4, 3, 5, 0xe0695a).rect(17, y + 4, 3, 5, 0xb74f43);
  }
  if (o.extra === 'glasses' && o.kind !== 'codex' && !back) {
    if (side) p.rect(13, y + 5, 4, 1, 0x3a3f4d).rect(13, y + 9, 4, 1, 0x3a3f4d).rect(12, y + 6, 1, 3, 0x3a3f4d).rect(8, y + 6, 4, 1, 0x3a3f4d);
    else for (const x of [6, 12]) p.rect(x, y + 5, 4, 1, 0x3a3f4d).rect(x, y + 9, 4, 1, 0x3a3f4d).rect(x, y + 5, 1, 5, 0x3a3f4d).rect(x + 3, y + 5, 1, 5, 0x3a3f4d).rect(10, y + 6, 2, 1, 0x3a3f4d);
  }
  if (o.dress === 'manager') {
    // A small crown, floating a little: seen from every side and over any head.
    const x = side ? 7 : 8, t = y - (o.kind === 'claude' ? 3 : o.kind === 'gemini' ? 2 : 3);
    p.map(x, t - 1, ['g..g..g', 'gg.g.gg', 'ggggggg', 'GGrGbGG'], { g: gold, G: shade(gold, -0.25), r: 0xe0695a, b: 0x5b93d6 });
  }
}

export const nameOf = (kind: Kind, dress: Dress, look: number, view: View, pose: Pose) => `${kind}-${dress}${look}-${view}-${pose}`;
export function drawPeople(sheet: Sheet) {
  const all = (kind: Kind, dress: Dress, look: number) => {
    const o = outfit(kind, dress, look), add = (view: View, pose: Pose) => sheet.add(nameOf(kind, dress, look, view, pose), figure(o, view, pose), wide / 2, high - 1);
    for (const view of ['down', 'up', 'side'] as const) for (const pose of walks) add(view, pose);
    if (kind !== 'hero') for (const view of ['down', 'up'] as const) for (const pose of sits) add(view, pose);
  };
  for (const dress of ['worker', 'manager', 'guide'] as const) for (const kind of ['claude', 'codex', 'gemini', 'other'] as const) for (let i = 0; i < looks[dress][kind]; i++) all(kind, dress, i);
  all('hero', 'worker', 0);
  sheet.add('shadow', draw(16, 6, (p) => p.fill((x, y) => (((x + 0.5 - 8) / 8) ** 2 + ((y + 0.5 - 3) / 3) ** 2 <= 1 ? 0x1c2440 : null)).d.forEach((v, i, d) => { if (v) d[i] = ((78 << 24) | (v & 0xffffff)) >>> 0; })), 8, 3);
  sheet.add('chair-up', chair(outfit('other', 'worker', 0)), wide / 2, high - 1);
  sheet.add('chair-down', draw(16, 18, (p) => { const r = ramp(0x5a6275); p.box(3, 1, 10, 9, 1, r).rect(2, 9, 12, 4, r[3]).rect(2, 12, 12, 2, r[1]).rect(7, 14, 2, 3, 0x3a3f4d); p.outline(); }), 8, 17);
}
