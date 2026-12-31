// The keyboard of a phone. Safari lays it over the page instead of making the page smaller, so what stands at the bottom
// would be behind it. The part that can still be seen is told to the styles, as `--screen` (its height) and `--above` (how
// far Safari has pushed the page up). Chrome on Android makes the page itself smaller, and then both change nothing.
import { useEffect } from 'react';

const gap = 12;

/** Scrolls what the field stands in, until all of the field can be seen. Not with `scrollIntoView`, which would also push the page up again. */
function reveal() {
  const field = document.activeElement;
  if (!field?.matches('input:not([type=checkbox], [type=radio]), textarea, select')) return;
  for (let box = field.parentElement; box; box = box.parentElement) {
    const style = getComputedStyle(box);
    if (/auto|scroll/.test(style.overflowY) && box.scrollHeight > box.clientHeight) {
      const f = field.getBoundingClientRect(), b = box.getBoundingClientRect(), above = f.top - gap - b.top, below = f.bottom + gap - b.bottom;
      // One that is higher than the box stays where it is.
      if (above > 0 && below > 0) box.scrollTop += Math.min(above, below);
      else if (above < 0 && below < 0) box.scrollTop += Math.max(above, below);
      return;
    }
    // It does not move with what is around it.
    if (style.position === 'fixed') return;
  }
}

export function useKeyboard(on: boolean) {
  useEffect(() => {
    const v = window.visualViewport, root = document.documentElement.style;
    if (!on || !v) return;
    let wait: ReturnType<typeof setTimeout> | undefined;
    const settle = () => {
      if (v.scale > 1.01) return;
      if (v.offsetTop) scrollTo(0, 0);
      reveal();
    };
    // Safari says it in many small steps, while the keyboard moves.
    const soon = () => { clearTimeout(wait); wait = setTimeout(settle, 120); };
    const fit = () => {
      // Enlarged with two fingers, less can be seen too, but nothing is covered.
      if (v.scale > 1.01) return;
      root.setProperty('--screen', `${v.height}px`);
      root.setProperty('--above', `${v.offsetTop}px`);
      soon();
    };
    fit();
    v.addEventListener('resize', fit);
    v.addEventListener('scroll', fit);
    document.addEventListener('focusin', soon);
    // A field grows with its text.
    document.addEventListener('input', soon);
    return () => {
      clearTimeout(wait);
      v.removeEventListener('resize', fit);
      v.removeEventListener('scroll', fit);
      document.removeEventListener('focusin', soon);
      document.removeEventListener('input', soon);
      root.removeProperty('--screen');
      root.removeProperty('--above');
    };
  }, [on]);
}
