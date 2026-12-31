import { useEffect, useRef, useState, type ComponentProps, type KeyboardEvent, type RefObject } from 'react';
import { icons } from './icons.tsx';

const least = 72, step = 24;
/** The keyboard of a phone covers a part of the page. */
const seen = () => visualViewport?.height ?? innerHeight;

/**
 * A field for a long text. It grows with the text up to a part of the page, can be dragged higher or lower, and has a
 * large view. `up`: it stands at the bottom, so its upper edge is dragged. `whole`: it always shows all of the text.
 */
export function LongText({ field, value, up = false, whole = false, onKeyDown, ...rest }: ComponentProps<'textarea'> & { field: RefObject<HTMLTextAreaElement | null>; value: string; up?: boolean; whole?: boolean }) {
  const [large, setLarge] = useState(false), [dragged, setDragged] = useState<number | null>(null), box = useRef<HTMLSpanElement>(null);
  const fit = () => {
    const el = field.current;
    if (!el) return; // closed just now
    const inside = el.closest('.inside, dialog'), top = inside?.scrollTop ?? 0;
    el.style.height = 'auto';
    const need = el.scrollHeight + 2;
    el.style.height = `${whole ? need : large ? Math.max(seen() * 0.62, 200) : dragged ?? Math.min(need, Math.max(seen() * 0.4, 120))}px`;
    if (inside) inside.scrollTop = top;
  };
  useEffect(fit, [value, large, dragged, whole]);
  // In a narrower place it has more lines.
  useEffect(() => {
    let width = 0;
    const watch = new ResizeObserver(([e]) => { if (width !== (width = e!.contentRect.width)) fit(); });
    watch.observe(field.current!);
    // When the keyboard comes, there is room for less.
    visualViewport?.addEventListener('resize', fit);
    return () => { watch.disconnect(); visualViewport?.removeEventListener('resize', fit); };
  }, [large, dragged, whole]);
  const resize = (h: number) => { setLarge(false); setDragged(Math.round(Math.min(Math.max(h, least), seen() * 0.8))); };
  const height = () => field.current!.getBoundingClientRect().height;
  const keys = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    onKeyDown?.(e);
    // Otherwise it would close what the field stands in.
    if (large && e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); e.stopPropagation(); setLarge(false); }
  };
  return (
    <span className={`long ${up ? 'up' : ''} ${large ? 'large' : ''}`} ref={box}>
      <textarea ref={field} value={value} onKeyDown={keys} {...rest} />
      {!whole && <button type="button" className="icon enlarge" aria-label={large ? 'Smaller field' : 'Larger field'} title={large ? 'Smaller field (Esc)' : 'Larger field'} aria-pressed={large} onClick={() => { setLarge(!large); setDragged(null); field.current!.focus(); }}>{large ? icons.shrink : icons.enlarge}</button>}
      {!whole && <span className="stretch" role="separator" aria-orientation="horizontal" aria-label="Height of the field" tabIndex={0} title="Drag to resize, double-click to reset"
        onDoubleClick={() => { setLarge(false); setDragged(null); }}
        onKeyDown={(e) => {
          const by = e.key === (up ? 'ArrowUp' : 'ArrowDown') ? step : e.key === (up ? 'ArrowDown' : 'ArrowUp') ? -step : 0;
          if (by) { e.preventDefault(); resize(height() + by); }
          if (e.key === 'Home') setDragged(null);
        }}
        onPointerDown={(e) => {
          if (e.button) return;
          e.preventDefault();
          const handle = e.currentTarget, from = e.clientY, was = height();
          handle.setPointerCapture(e.pointerId);
          const drag = (m: PointerEvent) => { if (Math.abs(m.clientY - from) > 2) resize(was + (up ? from - m.clientY : m.clientY - from)); };
          handle.addEventListener('pointermove', drag);
          handle.addEventListener('lostpointercapture', () => handle.removeEventListener('pointermove', drag), { once: true });
        }} />}
    </span>
  );
}
