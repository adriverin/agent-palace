import { useLayoutEffect, useMemo, useState, type RefObject } from 'react';
import type { Tab } from './panel.tsx';

type Kept = 'conversation' | 'changes';

const least = 360, step = 32;
const key = (tab: Kept) => `acc-width-${tab}`;

/**
 * The width of the right panel, as the user left it: once for conversations and details,
 * and once for changes, because code needs more room. Null until it is dragged.
 */
export function useWidth(app: RefObject<HTMLElement | null>, shown: Tab) {
  const tab: Kept = shown === 'changes' ? 'changes' : 'conversation';
  const [widths, setWidths] = useState<Partial<Record<Kept, number>>>(() => Object.fromEntries((['conversation', 'changes'] as const).flatMap((t) => { const w = Number(localStorage.getItem(key(t))); return w >= least ? [[t, w]] : []; })));
  const width = widths[tab];
  useLayoutEffect(() => { if (width) app.current?.style.setProperty('--panel', `${width}px`); });
  const handle = useMemo(() => {
    const save = (w: number | null) => {
      if (w === null) localStorage.removeItem(key(tab));
      else localStorage.setItem(key(tab), String(Math.round(w)));
      setWidths(({ [tab]: _, ...rest }) => (w === null ? rest : { ...rest, [tab]: Math.round(w) }));
    };
    const panel = (e: { currentTarget: HTMLElement }) => e.currentTarget.parentElement!.getBoundingClientRect();
    return (
      <div className="handle" role="separator" aria-orientation="vertical" aria-label="Width of this panel" tabIndex={0} title="Drag to change the width. Double-click to reset it."
        onDoubleClick={() => save(null)}
        onKeyDown={(e) => {
          const by = e.key === 'ArrowLeft' ? step : e.key === 'ArrowRight' ? -step : 0;
          if (by) { e.preventDefault(); save(Math.max(least, panel(e).width + by)); }
          if (e.key === 'Home') save(null);
        }}
        onPointerDown={(e) => {
          if (e.button) return;
          e.preventDefault();
          const handle = e.currentTarget, { right, left } = panel(e), grip = e.clientX - left;
          let moved = false;
          handle.setPointerCapture(e.pointerId);
          // Without React: everything on the page would be drawn again for each step.
          const drag = (m: PointerEvent) => {
            if (!moved && Math.abs(m.clientX - e.clientX) < 3) return;
            moved = true;
            app.current!.classList.add('sized', 'sizing');
            app.current!.style.setProperty('--panel', `${Math.max(least, right - m.clientX + grip)}px`);
          };
          const end = () => {
            handle.removeEventListener('pointermove', drag);
            app.current?.classList.remove('sizing');
            // The real width: the page keeps room for the rest.
            if (moved) save(handle.parentElement!.getBoundingClientRect().width);
          };
          handle.addEventListener('pointermove', drag);
          handle.addEventListener('lostpointercapture', end, { once: true });
        }} />
    );
  }, [tab, app]);
  return { set: width !== undefined, handle };
}
