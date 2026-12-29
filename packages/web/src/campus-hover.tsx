// The card beside what the pointer is on. The engine says what that is. Here it is decided when a card opens and how long
// it stays, and where there is room for it. What stands on it is in campus-cards.tsx.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { Engine, Over } from '@acc/campus/engine/types';
import type { Rect } from '@acc/campus/world';
import { meant } from './request.tsx';

/** What is under the pointer. `below`: where there is no room beside it. */
type At = Over & { below?: boolean };
/** What the campus passes on. */
export interface Pointing {
  /** From the engine: what is under the pointer in the picture. */
  over: (over: Over | null) => void;
  /** From the page: a name that stands on it. */
  name: (over: Over | null) => void;
  /** A finger. True: its card shows now, and the tap does nothing else. */
  tap: (over: Over) => boolean;
}
export type Aim = Over['target'];
const keyOf = (t: Aim) => (t.kind === 'agent' ? t.key : t.id);
interface Shown { key: string; target: Aim; box: Rect; below?: boolean; /** Where the pointer or the finger was. */ from: { x: number; y: number }; finger: boolean }

/** So long the pointer rests on something before its card opens, and so long the card stays once the pointer has left. In ms. */
const rest = 320, grace = 300;
/** Between the card and what it is about, and to the edges. In CSS pixels. */
const gap = 10, edge = 10;
/** The message bar and what is above it. */
const bottom = 104;
const free = () => !document.hidden && !document.querySelector('dialog[open], :popover-open');

/** `children`: the card for this target. `[data-stay]` or `[aria-busy]` in it, or a field with the cursor, keeps it open although the pointer is elsewhere. */
export function Hover({ engine, pointing, place, focus, children }: {
  engine: Engine; pointing: RefObject<Pointing | null>; /** The world that is shown. */ place: string; focus: () => void;
  children: (target: Aim, close: () => void, finger: boolean) => ReactNode;
}) {
  const [shown, set] = useState<Shown | null>(null), wrap = useRef<HTMLDivElement>(null), card = useRef<HTMLDivElement>(null);
  const now = useRef({ over: null as At | null, named: false, shown: null as Shown | null, /** Closed by hand. Not again before the pointer has been elsewhere. */ shut: '', /** Where the pointer was then. */ from: { x: 0, y: 0 }, /** What was open when a finger came down. */ before: '', inside: false, timer: 0, x: 0, y: 0, away: Infinity, nearing: -Infinity }).current;

  const show = (next: Shown | null) => {
    clearTimeout(now.timer);
    const leaves = !next && !!card.current?.contains(document.activeElement);
    Object.assign(now, { shown: next, away: Infinity, nearing: -Infinity, ...(next ? {} : { inside: false }) });
    engine.hold(next?.key ?? null);
    set(next);
    if (leaves) focus();
  };
  /** By hand, or because something else opens. */
  const close = () => { Object.assign(now, { shut: now.shown?.key ?? '', from: { x: now.x, y: now.y } }); show(null); };
  /** The pointer, in the pixels of the picture. */
  const spot = () => { const r = wrap.current!.parentElement!.getBoundingClientRect(); return { x: now.x - r.left, y: now.y - r.top }; };
  const plan = () => { clearTimeout(now.timer); now.timer = window.setTimeout(turn, now.shown ? grace : rest); };
  function turn() {
    const { over, shown } = now, key = over ? keyOf(over.target) : '';
    if (now.inside || key === shown?.key) return;
    if (shown) {
      if (shown.finger && !over) return;
      // On the way to the card the pointer can cross other desks. And what is being typed or done there is not lost.
      const el = card.current, busy = el?.querySelector('[data-stay], [aria-busy="true"]') || (el?.contains(document.activeElement) && document.activeElement!.matches('input, textarea'));
      if (busy || performance.now() - now.nearing < 140) return plan();
    }
    if (over && key !== now.shut && free()) show({ key, ...over, from: spot(), finger: false });
    else if (shown) show(null);
  }

  const within = (inside: boolean) => {
    if (!now.shown || inside === now.inside) return;
    now.inside = inside;
    if (inside) clearTimeout(now.timer);
    else if (!now.shown.finger) plan();
  };

  useEffect(() => {
    const aim = (over: At | null) => {
      const key = over ? keyOf(over.target) : '';
      now.over = over;
      if (key !== now.shut) now.shut = '';
      if (!now.shown || key !== now.shown.key) return plan();
      clearTimeout(now.timer);
      // It follows a picture that moves, but not away from under the pointer.
      if (!now.inside) set((now.shown = { ...now.shown, ...over! }));
    };
    pointing.current = {
      // The engine says a moment later that the pointer has left the picture.
      over(over) { if (!now.named) aim(over); },
      name(over) { now.named = !!over; aim(over && { ...over, below: true }); },
      tap(over) {
        const key = keyOf(over.target), again = now.before === key;
        now.before = '';
        if (again || !free()) return false;
        show({ key, ...over, from: spot(), finger: true });
        return true;
      },
    };
    const on = new AbortController(), early = { signal: on.signal, capture: true };
    addEventListener('pointermove', (e) => {
      now.x = e.clientX;
      now.y = e.clientY;
      // On nothing, and not only because it was on the card until now.
      if (now.shut && !now.over && Math.hypot(now.x - now.from.x, now.y - now.from.y) > 30) now.shut = '';
      // Asked each time: what was under the pointer can be gone, and then nothing says that it was left.
      if (now.named && !(e.target instanceof Element && e.target.closest('.trail'))) pointing.current!.name(null);
      within(e.pointerType !== 'touch' && !!card.current?.contains(e.target as Node));
      const r = now.shown && !now.inside && card.current?.getBoundingClientRect();
      if (!r) return;
      const away = Math.hypot(Math.max(r.left - e.clientX, 0, e.clientX - r.right), Math.max(r.top - e.clientY, 0, e.clientY - r.bottom));
      if (away < now.away - 1) now.nearing = performance.now();
      if (Math.abs(away - now.away) > 1) now.away = away;
    }, early);
    // Out of the window. This also hears of each element that is left, such as a button that moves away under a pointer at rest.
    const root = document.documentElement;
    root.addEventListener('pointerleave', (e) => { if (e.target === root) within(false); }, early);
    addEventListener('pointerdown', (e) => {
      if (card.current?.contains(e.target as Node)) return;
      Object.assign(now, { before: now.shown?.key ?? '', x: e.clientX, y: e.clientY });
      // A click opens it, or begins to drag the picture.
      if (now.over) now.shut = keyOf(now.over.target);
      if (now.shown) show(null);
      else clearTimeout(now.timer);
    }, early);
    addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !now.shown || !free() || (card.current?.contains(document.activeElement) && document.activeElement!.matches('input, textarea'))) return;
      e.preventDefault();
      e.stopPropagation();
      close();
    }, early);
    return () => { on.abort(); clearTimeout(now.timer); pointing.current = null; };
  }, [engine]);
  // In another world there is nothing left of it.
  useEffect(() => { if (now.shown) show(null); }, [place]);

  /** Beside what it is about: on the right if there is room, else on the left, below or above. If it is as large as the view, beside the pointer. */
  const placed = useRef<{ of: Shown; y: number; h: number; /** It is above what it is about. */ above: boolean } | null>(null);
  useLayoutEffect(() => {
    const el = card.current, room = wrap.current;
    if (!el || !room || !shown) return void (placed.current = null);
    const lay = () => {
      const w = room.clientWidth, h = room.clientHeight - bottom, { box, from } = shown;
      // A label can reach further than what it belongs to, and nothing opens under the pointer.
      const x0 = Math.min(box.x, from.x), y0 = Math.min(box.y, from.y), b = { x: x0, y: y0, w: Math.max(box.x + box.w, from.x) - x0, h: Math.max(box.y + box.h, from.y) - y0 }, left = b.x - room.offsetLeft;
      el.style.maxHeight = `${Math.max(180, h - 2 * edge)}px`;
      const cw = el.offsetWidth, ch = el.offsetHeight, most = Math.max(edge, h - edge - ch), fit = (y: number) => Math.max(edge, Math.min(most, y));
      const under = b.y + b.h + gap, right = left + b.w + gap, before = left - gap - cw, across = Math.max(edge, Math.min(w - edge - cw, left + b.w / 2 - cw / 2));
      let x = shown.below ? null : right + cw <= w - edge ? right : before >= edge ? before : null, y = fit(b.y - 8), above = false;
      if (x === null && (shown.below || under + ch <= h - edge)) [x, y] = [across, under];
      else if (x === null && b.y - gap - ch >= edge) [x, y, above] = [across, b.y - gap - ch, true];
      else if (x === null) { const px = from.x - room.offsetLeft, beside = px + 18; x = Math.max(edge, beside + cw <= w - edge ? beside : px - 18 - cw); y = fit(from.y - 40); }
      // More or less on it does not move it, as long as it has room. Its lower edge stays if else it would come over what it is about, or the pointer would no longer be on it.
      const last = placed.current;
      if (last?.of === shown) {
        above = last.above;
        y = Math.min(last.y, most);
        if (above || (now.inside && spot().y > y + ch)) y = Math.max(edge, Math.min(most, last.y + last.h - ch));
      }
      placed.current = { of: shown, y, h: ch, above };
      Object.assign(el.style, { left: `${Math.round(x)}px`, top: `${Math.round(y)}px` });
    };
    lay();
    const watch = new ResizeObserver(lay);
    watch.observe(el);
    watch.observe(room);
    return () => watch.disconnect();
  }, [shown]);

  // `meant`: it can come up under the pointer between the two clicks of a double-click.
  return (
    <div ref={wrap} className="campus-over">
      {shown && <div key={shown.key} ref={card} className={`campus-card ${shown.finger ? 'finger' : ''}`} {...meant}>
        {children(shown.target, close, shown.finger)}
      </div>}
    </div>
  );
}
