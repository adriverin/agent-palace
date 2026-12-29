// Keys, mouse and fingers. It only says what the user did; what that means is decided in index.ts.
export interface Hands {
  /** Whether keys count at the moment. */
  listening(): boolean;
  /** The held keys changed: -1, 0 or 1 in each direction. */
  walk(dx: number, dy: number, run: boolean): void;
  /** The key to open what is near. False: nothing is, and the key goes on to the page. */
  open(): boolean;
  click(x: number, y: number, finger: boolean): void;
  twice(x: number, y: number, finger: boolean): void;
  hover(x: number, y: number): void;
  leave(): void;
  pan(dx: number, dy: number): void;
  /** `by`: how many times as large. */
  zoom(by: number, x: number, y: number): void;
  /** A drag or a pinch is over. */
  release(): void;
}
/** By their place on the keyboard, not by their letter: what matters is that they lie like arrows, on every layout. */
const ways: Record<string, readonly [number, number]> = { KeyW: [0, -1], ArrowUp: [0, -1], KeyS: [0, 1], ArrowDown: [0, 1], KeyA: [-1, 0], ArrowLeft: [-1, 0], KeyD: [1, 0], ArrowRight: [1, 0] };
/**
 * The hint on the screen says E, so this one goes by its letter. On Dvorak that lies where D is elsewhere, and
 * there it opens; one walks to the right with the arrow. Without Latin letters it is the key that has an E on others.
 */
const isE = ({ key, code }: KeyboardEvent) => (/^[ -~]$/.test(key) ? key.toLowerCase() === 'e' : code === 'KeyE');
const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

/** Listens until the signal says stop. Gives a function that lets go of all keys. */
export function listen(canvas: HTMLCanvasElement, hands: Hands, signal: AbortSignal): () => void {
  const held = new Set<string>(), on = { signal };
  let run = false;
  const walk = () => {
    let dx = 0, dy = 0;
    for (const k of held) { dx += ways[k]![0]; dy += ways[k]![1]; }
    hands.walk(Math.sign(dx), Math.sign(dy), run);
  };
  const release = () => { last.t = 0; if (held.size) { held.clear(); walk(); } };
  addEventListener('keydown', (e) => {
    if (e.key === 'Shift' && held.size) { run = true; walk(); }
    if (!hands.listening() || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || typing(e.target)) return;
    // Enter on a button presses that button.
    if (isE(e) || (e.code === 'Enter' && !(e.target instanceof Element && e.target.closest('button, a, [role=button], [role=option]')))) {
      if (!e.repeat && hands.open()) e.preventDefault();
      return;
    }
    if (!ways[e.code]) return;
    e.preventDefault();
    run = e.shiftKey;
    if (e.repeat || held.has(e.code)) return;
    held.add(e.code);
    walk();
  }, on);
  addEventListener('keyup', (e) => {
    if (e.key === 'Shift') { run = false; if (held.size) walk(); }
    // On a Mac no key says that it was let go while Command is held.
    if (e.key === 'Meta') return release();
    if (held.delete(e.code)) walk();
  }, on);
  addEventListener('blur', release, on);

  const down = new Map<number, { x: number; y: number }>();
  let from = { x: 0, y: 0, moved: false, pinched: false }, last = { t: 0, x: 0, y: 0 };
  canvas.addEventListener('pointerdown', (e) => {
    if (e.button > 1) return;
    down.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
    if (down.size === 1) from = { x: e.offsetX, y: e.offsetY, moved: false, pinched: false };
    else from.pinched = true;
    try { canvas.setPointerCapture(e.pointerId); } catch { /* the finger is gone already */ }
  }, on);
  canvas.addEventListener('pointermove', (e) => {
    const p = down.get(e.pointerId);
    if (!p) return hands.hover(e.offsetX, e.offsetY);
    const other = [...down].find(([id]) => id !== e.pointerId)?.[1], x = e.offsetX, y = e.offsetY;
    if (other) {
      const was = Math.hypot(p.x - other.x, p.y - other.y), is = Math.hypot(x - other.x, y - other.y);
      hands.pan((x - p.x) / 2, (y - p.y) / 2);
      if (was > 8 && is > 8) hands.zoom(is / was, (x + other.x) / 2, (y + other.y) / 2);
    } else {
      if (!from.moved && Math.hypot(x - from.x, y - from.y) < (e.pointerType === 'mouse' ? 4 : 9)) return;
      from.moved = true;
      hands.pan(x - p.x, y - p.y);
    }
    down.set(e.pointerId, { x, y });
  }, on);
  const up = (e: PointerEvent) => {
    if (!down.delete(e.pointerId) || down.size) return;
    if (from.moved || from.pinched || e.type === 'pointercancel') return hands.release();
    const now = e.timeStamp;
    if (now - last.t < 350 && Math.hypot(e.offsetX - last.x, e.offsetY - last.y) < 12) { last.t = 0; return hands.twice(e.offsetX, e.offsetY, e.pointerType === 'touch'); }
    last = { t: now, x: e.offsetX, y: e.offsetY };
    hands.click(e.offsetX, e.offsetY, e.pointerType === 'touch');
  };
  canvas.addEventListener('pointerup', up, on);
  canvas.addEventListener('pointercancel', up, on);
  canvas.addEventListener('pointerleave', () => hands.leave(), on);
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const unit = e.deltaMode ? 30 : 1;
    // Two fingers that move sideways on a trackpad, or Shift with a wheel, move the view. All else zooms.
    if (!e.ctrlKey && (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY) * 1.2)) { hands.pan(-e.deltaX * unit, -e.deltaY * unit); return hands.release(); }
    // Control with a wheel is how browsers report a pinch on a trackpad, in much smaller steps.
    hands.zoom(Math.exp(-Math.max(-90, Math.min(90, e.deltaY * unit)) * (e.ctrlKey ? 0.012 : 0.0028)), e.offsetX, e.offsetY);
  }, { ...on, passive: false });
  return release;
}
