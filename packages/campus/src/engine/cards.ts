// What is written on the cards, at each level. The colours are those of the dashboard, so that a card here
// and a card there say the same at a glance.
import type { AgentView, Counts, Mood, PlaceView } from '../scene/types.ts';
import type { Card } from './labels.ts';

type Pair = readonly [day: string, night: string];
type Tone = 'need' | 'work' | 'waits' | 'limit' | 'good' | 'fail' | 'lead' | 'rest';
/** From the top of packages/web/src/style.css: the mark, the text, and the whole card. */
const tones: Record<Tone, { mark: Pair; text: Pair; card: Pair }> = {
  need: { mark: ['#db7600', '#ffb765'], text: ['#5c2f00', '#ffe3c0'], card: ['#ffe2a6', '#7d4c00'] },
  work: { mark: ['#2470f0', '#8db6ff'], text: ['#0b3a86', '#dbe7ff'], card: ['#cfdfff', '#1d4499'] },
  // These two are from standing.css.
  waits: { mark: ['#3a7b9a', '#8cc4dd'], text: ['#174254', '#d8edf6'], card: ['#cbe3ee', '#27546a'] },
  limit: { mark: ['#a8317f', '#ff9fd6'], text: ['#701d4e', '#ffe0f2'], card: ['#f0b4dc', '#7a2a63'] },
  good: { mark: ['#0a7f60', '#5bd6b2'], text: ['#07503d', '#d3f5ea'], card: ['#bfead6', '#0c5c49'] },
  fail: { mark: ['#c4262e', '#ff958f'], text: ['#7d141b', '#ffdcd9'], card: ['#ffc4c0', '#7f1c27'] },
  lead: { mark: ['#7a5af0', '#b8a6ff'], text: ['#3d2799', '#e9e2ff'], card: ['#dcd2ff', '#43329a'] },
  rest: { mark: ['#7c7c82', '#a6a6ac'], text: ['#1d1d1f', '#f5f5f7'], card: ['#ffffff', '#2a2a2f'] },
};
const muted: Pair = ['#5f5f65', '#b4b4ba'], line: Pair = ['rgb(0 0 0 / .16)', 'rgb(255 255 255 / .2)'];
const toneOf = (m: Mood): Tone => (m === 'idle' || m === 'off' || m === 'planned' ? 'rest' : m);
const family = '-apple-system, BlinkMacSystemFont, system-ui, sans-serif';
const bold = (n: number) => `600 ${n}px ${family}`, thin = (n: number) => `400 ${n}px ${family}`;

const ruler = () => { const g = document.createElement('canvas').getContext('2d')!; const known = new Map<string, number>(); return (text: string, font: string) => { const k = `${font}|${text}`; let w = known.get(k); if (w === undefined) { if (known.size > 6000) known.clear(); g.font = font; known.set(k, (w = g.measureText(text).width)); } return w; }; };
let measure: ReturnType<typeof ruler> | undefined;
const width = (text: string, font: string) => (measure ??= ruler())(text, font);
/** Cuts off what does not fit. */
export function cut(text: string, font: string, most: number): string {
  if (width(text, font) <= most) return text;
  let lo = 0, hi = text.length;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (width(`${text.slice(0, m).trimEnd()}…`, font) <= most) lo = m; else hi = m - 1; }
  return lo ? `${text.slice(0, lo).trimEnd()}…` : '';
}
function wrap(text: string, font: string, most: number, lines: number): string[] {
  const out: string[] = [];
  let rest = text.trim();
  while (rest && out.length < lines) {
    if (out.length === lines - 1 || width(rest, font) <= most) { out.push(cut(rest, font, most)); break; }
    let n = 0;
    for (const m of rest.matchAll(/\s+/g)) { if (width(rest.slice(0, m.index), font) > most) break; n = m.index; }
    if (!n) { out.push(cut(rest, font, most)); break; }
    out.push(rest.slice(0, n));
    rest = rest.slice(n).trim();
  }
  return out;
}

/** The sign of a state. Each has another shape, so that it is not the colour alone that tells. */
/** Which sign stands for it. */
const signed = (a: AgentView): Mood => (a.held ? 'waits' : a.mood);
function sign(g: CanvasRenderingContext2D, mood: Mood, x: number, y: number, r: number, d: 0 | 1) {
  const tone = tones[toneOf(mood)], c = tone.mark[d], ink = d ? '#101014' : '#fff';
  g.lineWidth = Math.max(1.3, r * 0.3);
  g.lineCap = g.lineJoin = 'round';
  g.fillStyle = g.strokeStyle = c;
  g.beginPath();
  const empty = mood === 'idle' || mood === 'off' || mood === 'planned';
  if (mood === 'fail') g.roundRect(x - r, y - r, 2 * r, 2 * r, r * 0.4); else g.arc(x, y, r, 0, 7);
  if (empty) { g.lineWidth = 1.4; if (mood === 'planned') g.setLineDash([2, 2]); g.stroke(); g.setLineDash([]); } else g.fill();
  g.strokeStyle = g.fillStyle = empty ? c : ink;
  g.lineWidth = Math.max(1.3, r * 0.3);
  g.beginPath();
  if (mood === 'need') { g.moveTo(x, y - r * 0.5); g.lineTo(x, y + r * 0.08); g.stroke(); g.beginPath(); g.arc(x, y + r * 0.5, r * 0.17, 0, 7); g.fill(); }
  else if (mood === 'work') { for (const k of [-1, 0, 1]) { g.beginPath(); g.arc(x + k * r * 0.48, y, r * 0.19, 0, 7); g.fill(); } }
  else if (mood === 'good') { g.moveTo(x - r * 0.42, y + r * 0.02); g.lineTo(x - r * 0.1, y + r * 0.36); g.lineTo(x + r * 0.46, y - r * 0.34); g.stroke(); }
  else if (mood === 'fail') { g.moveTo(x - r * 0.38, y - r * 0.38); g.lineTo(x + r * 0.38, y + r * 0.38); g.moveTo(x + r * 0.38, y - r * 0.38); g.lineTo(x - r * 0.38, y + r * 0.38); g.stroke(); }
  // As in icons.tsx: one that hangs on another, sand that runs, and what can be started.
  else if (mood === 'waits') { g.lineWidth = Math.max(1, r * 0.18); g.moveTo(x - r * 0.3, y); g.lineTo(x + r * 0.3, y); g.stroke(); g.beginPath(); g.arc(x - r * 0.42, y, r * 0.2, 0, 7); g.arc(x + r * 0.42, y, r * 0.26, 0, 7); g.fill(); }
  else if (mood === 'limit') { g.moveTo(x - r * 0.42, y - r * 0.5); g.lineTo(x + r * 0.42, y - r * 0.5); g.lineTo(x - r * 0.42, y + r * 0.5); g.lineTo(x + r * 0.42, y + r * 0.5); g.closePath(); g.fill(); }
  else if (mood === 'planned') { g.moveTo(x - r * 0.24, y - r * 0.4); g.lineTo(x + r * 0.42, y); g.lineTo(x - r * 0.24, y + r * 0.4); g.closePath(); g.fill(); }
  else if (mood === 'idle') { for (const k of [-1, 1]) { g.moveTo(x + k * r * 0.26, y - r * 0.36); g.lineTo(x + k * r * 0.26, y + r * 0.36); } g.stroke(); }
  // A plug that is out.
  else if (mood === 'off') { g.lineWidth = Math.max(1, r * 0.2); for (const k of [-1, 1]) { g.moveTo(x + k * r * 0.7, y); g.lineTo(x + k * r * 0.24, y); g.moveTo(x + k * r * 0.24, y - r * 0.36); g.lineTo(x + k * r * 0.24, y + r * 0.36); } g.stroke(); }
}
function body(g: CanvasRenderingContext2D, w: number, h: number, tone: Tone, d: 0 | 1, strong = false, dashed = false) {
  g.beginPath();
  g.roundRect(0.5, 0.5, w - 1, h - 1, 6);
  g.fillStyle = tones[tone].card[d];
  g.fill();
  g.lineWidth = strong ? 2 : 1;
  g.strokeStyle = strong || (tone !== 'rest' && !dashed) ? tones[tone].mark[d] : dashed ? muted[d] : line[d];
  if (dashed) g.setLineDash([3, 3]);
  g.stroke();
  g.setLineDash([]);
}
function bar(g: CanvasRenderingContext2D, x: number, y: number, w: number, p: { done: number; total: number }, tone: Tone, d: 0 | 1) {
  g.fillStyle = d ? 'rgb(255 255 255 / .22)' : 'rgb(0 0 0 / .13)';
  g.beginPath(); g.roundRect(x, y, w, 4, 2); g.fill();
  if (!p.done || !p.total) return;
  g.fillStyle = tones[tone === 'rest' ? 'good' : tone].mark[d];
  g.beginPath(); g.roundRect(x, y, Math.max(4, w * Math.min(1, p.done / p.total)), 4, 2); g.fill();
}
/** Those that need something first. At rest and away count as one. */
function inOrder(c: Counts): [Mood, number][] {
  const all: [Mood, number][] = [['need', c.need ?? 0], ['fail', c.fail ?? 0], ['limit', c.limit ?? 0], ['work', c.work ?? 0], ['waits', c.waits ?? 0], ['good', c.good ?? 0], ['idle', (c.idle ?? 0) + (c.off ?? 0)], ['planned', c.planned ?? 0]];
  return all.filter(([, n]) => n);
}
const countsWide = (all: [Mood, number][], size: number) => all.reduce((n, [, k]) => n + size + 4 + width(String(k), bold(size)) + 7, 0) - (all.length ? 7 : 0);
function counts(g: CanvasRenderingContext2D, all: [Mood, number][], x: number, y: number, size: number, d: 0 | 1) {
  for (const [mood, n] of all) {
    sign(g, mood, x + size / 2, y - size * 0.36, size / 2, d);
    g.font = bold(size);
    g.fillStyle = tones[toneOf(mood)].text[d];
    g.fillText(String(n), x + size + 3, y);
    x += size + 4 + width(String(n), bold(size)) + 7;
  }
}

type Part = Pick<Card, 'look' | 'w' | 'h' | 'paint'>;
/** Space at the left of a card for the sign of somebody who waits. */
export const beaconWide = 25;
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

// A single invitation per room. It is a real click target, even when the desk is small.
export function invitation(text: string, dark: boolean, active: boolean): Part {
  const font = bold(12), w = Math.ceil(width(text, font)) + 34, h = 25;
  const ink = dark ? '#adffe1' : '#075a49', edge = dark ? '#77e6c7' : '#07694f';
  return {
    look: ['add', text, dark, active].join('|'), w, h,
    paint(g) {
      g.beginPath();
      g.roundRect(1, 1, w - 2, h - 2, 7);
      g.fillStyle = active ? edge : dark ? '#143831' : '#f3fff7';
      g.fill();
      g.lineWidth = 1.5;
      g.strokeStyle = active ? (dark ? '#122f28' : '#ffffff') : edge;
      g.stroke();
      g.fillStyle = active ? (dark ? '#10392d' : '#ffffff') : ink;
      g.fillRect(8, 11.5, 10, 2);
      g.fillRect(12, 7.5, 2, 10);
      g.font = font;
      g.fillText(text, 23, 17);
    },
  };
}

// The page counts workers separately. An orchestrator or an agent awaiting a start
// can still need attention, even when the worker counts show no warning.
export const needsHelp = (v: PlaceView) => v.counts.need || (!v.counts.fail ? v.issues.length : 0);

/** Beside an agent: which one it is and which model. `deep`: 0 only the code, 1 with the model. */
export function tag(a: AgentView, deep: 0 | 1, most: number, dark: boolean, near: boolean): Part {
  const d = dark ? 1 : 0, tone = a.role === 'manager' && toneOf(a.mood) !== 'need' && toneOf(a.mood) !== 'fail' ? 'lead' : toneOf(a.mood), size = deep ? 11.5 : 10, small = deep ? 10.5 : 9;
  const title = cut(a.code || a.name, bold(size), most - (deep ? 25 : 19)), model = deep ? cut(a.model || a.harnessName, thin(small), most - 12) : '';
  const name = model && a.code && a.name !== a.code && most >= 78 ? cut(a.name, thin(small), most - 12) : '';
  const w = Math.ceil(Math.max(width(title, bold(size)) + (deep ? 24 : 19), width(name, thin(small)) + 12, width(model, thin(small)) + 12)), h = name ? 44 : model ? 31 : deep ? 19 : 16;
  return {
    look: `t|${d}|${deep}|${tone}|${a.mood}|${signed(a)}|${near}|${title}|${name}|${model}`, w, h,
    paint(g) {
      body(g, w, h, tone, d, near, a.mood === 'planned');
      sign(g, signed(a), deep ? 11 : 8, h > 20 ? 10.5 : h / 2, deep ? 5 : 4, d);
      g.font = bold(size); g.fillStyle = tones[tone].text[d];
      g.fillText(title, deep ? 19 : 14.5, h > 20 ? 14.5 : h / 2 + size * 0.36);
      if (!model) return;
      g.font = thin(small); g.fillStyle = tones[tone].text[d]; g.globalAlpha = 0.82;
      if (name) g.fillText(name, 7, 26);
      g.fillText(model, 7, h - 5);
      g.globalAlpha = 1;
    },
  };
}

/** At a desk: all that one wants to know before one opens it. */
export function sheet(a: AgentView, w: number, dark: boolean, near: boolean): Part {
  const d = dark ? 1 : 0, tone = toneOf(a.mood), inner = w - 20, code = a.code ? `${a.code}  ` : '', codeW = width(code, bold(12.5));
  const name = cut(a.name, thin(12.5), inner - codeW), who = cut([a.harnessName, a.model, a.role === 'manager' ? 'Orchestrator' : a.role === 'guide' ? 'Guide' : ''].filter(Boolean).join(' · '), thin(11), inner);
  const status = cut(a.status, bold(11.5), inner - 18), lines = wrap(a.line || a.goal, thin(11.5), inner, 2), p = a.progress;
  const h = 58 + lines.length * 15 + (p ? 14 : 0) + (lines.length ? 3 : 0);
  return {
    look: `s|${d}|${w}|${near}|${a.mood}|${signed(a)}|${a.role}|${code}|${name}|${who}|${status}|${lines.join('\n')}|${p ? `${p.done}/${p.total}` : ''}`, w, h,
    paint(g) {
      body(g, w, h, tone, d, near, a.mood === 'planned');
      const ink = tones[tone].text[d];
      g.fillStyle = ink; g.font = bold(12.5); g.fillText(code, 10, 18);
      g.font = thin(12.5); g.fillText(name, 10 + codeW, 18);
      g.globalAlpha = 0.8; g.font = thin(11); g.fillText(who, 10, 33); g.globalAlpha = 1;
      sign(g, signed(a), 15.5, 45.5, 5.5, d);
      g.fillStyle = ink; g.font = bold(11.5); g.fillText(status, 26, 49.5);
      g.font = thin(11.5);
      lines.forEach((l, i) => g.fillText(l, 10, 66 + i * 15));
      if (p) {
        const text = `${p.done}/${p.total}`, tw = width(text, bold(10));
        bar(g, 10, h - 13, inner - tw - 6, p, tone, d);
        g.fillStyle = ink; g.font = bold(10); g.fillText(text, w - 10 - tw, h - 8);
      }
    },
  };
}

/** Over a room or a building. */
// Reserve space at the end, even when the name has to be shortened.
export function title(v: PlaceView, font: string, most: number): string {
  const extra = v.standing ? `  +${v.standing}` : '';
  return cut(v.name || 'Without a project', font, most - width(extra, font)) + extra;
}
export function board(v: PlaceView, o: { most: number; size: number; dark: boolean; objective: number; counts: boolean; far?: boolean; /** With space for the sign, if somebody waits. */ beacon?: boolean }): Part {
  const d = o.dark ? 1 : 0, urgent = needsHelp(v) > 0, broken = !urgent && (v.counts.fail ?? 0) > 0, tone: Tone = urgent ? 'need' : broken ? 'fail' : 'rest';
  const pad = o.beacon && tone !== 'rest' ? beaconWide - 4 : 0, x = 8 + pad;
  const { size } = o, small = Math.max(9.5, size - 1.5), inner = o.most - 16 - pad, all = o.counts ? inOrder(v.counts) : [], p = o.counts && v.progress && v.progress.total ? v.progress : null;
  const name = title(v, bold(size), inner), about = o.objective ? wrap(v.objective || v.active[0] || '', thin(small), inner, o.objective) : [];
  let list = all;
  while (list.length > 1 && countsWide(list, small) > inner) list = list.slice(0, -1);
  // The bar goes behind the numbers, if there is space for it.
  const wide = countsWide(list, small), rest = p && !o.far ? 46 : 0;
  const w = Math.ceil(clamp(Math.max(width(name, bold(size)), ...about.map((l) => width(l, thin(small))), wide + rest) + 16 + pad, 40, o.most)), long = w - 16 - pad - wide - (list.length ? 10 : 0);
  const h = Math.ceil(size + 8 + about.length * (small + 3) + (list.length ? small + 5 : 0));
  return {
    look: `b|${d}|${size}|${tone}|${name}|${about.join('\n')}|${list.join()}|${p ? `${p.done}/${p.total}` : ''}|${w}|${o.far}|${pad}`, w, h,
    paint(g) {
      body(g, w, h, tone, d, urgent || broken);
      let y = size + 3;
      g.fillStyle = tones[tone].text[d]; g.font = bold(size); g.fillText(name, x, y);
      g.font = thin(small); g.fillStyle = tone === 'rest' ? muted[d] : tones[tone].text[d];
      for (const l of about) g.fillText(l, x, (y += small + 3));
      if (list.length) counts(g, list, x, (y += small + 5), small, d);
      if (p && !o.far && long >= 24) bar(g, w - 8 - long, y - small * 0.36 - 2, long, p, tone, d);
      g.globalAlpha = 1;
    },
  };
}

/** From afar, beside a building: the name in one line, and how many wait. All else is on the card that opens. */
export function plate(v: PlaceView, most: number, dark: boolean): Part {
  const d = dark ? 1 : 0, need = needsHelp(v), fail = v.counts.fail ?? 0, tone: Tone = need ? 'need' : fail ? 'fail' : 'rest', hot = tone !== 'rest', busy = !hot && (v.counts.work ?? 0) > 0;
  const size = 11.5, x = hot ? beaconWide : busy ? 20 : 7, many = hot && (need || fail) > 1 ? String(need || fail) : '', chip = many ? width(many, bold(10.5)) + 10 : 0;
  const name = title(v, bold(size), most - x - 7 - (chip ? chip + 5 : 0)), at = x + width(name, bold(size)) + 5, w = Math.ceil(at - 5 + (chip ? chip + 5 : 0) + (chip ? 5 : 7)), h = 20;
  return {
    look: `p|${d}|${tone}|${busy}|${name}|${many}`, w, h,
    paint(g) {
      body(g, w, h, tone, d, hot);
      if (busy) sign(g, 'work', 11.5, 10, 4.5, d);
      g.fillStyle = tones[tone].text[d]; g.font = bold(size); g.fillText(name, x, 14);
      if (chip) {
        g.fillStyle = tones[tone].mark[d]; g.beginPath(); g.roundRect(at, 3.5, chip, 13, 6.5); g.fill();
        g.fillStyle = d ? '#101014' : '#fff'; g.font = bold(10.5); g.fillText(many, at + 5, 13.8);
      }
      g.globalAlpha = 1;
    },
  };
}
