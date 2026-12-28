// The campus in place of the cards: starts the engine, tells it what changed, and stops it again.
// What lies over it is in campus-controls.tsx. All of this is in a file of its own (scripts/build-web.ts).
import { memo, useEffect, useRef, useState } from 'react';
import { createEngine } from '@acc/campus/engine';
import type { Engine, Target, Viewpoint, Where } from '@acc/campus/engine/types';
import { generate, headquarters, type Building, type Point, type World } from '@acc/campus/world';
import { useActs, useMedia } from './bits.tsx';
import { Controls, jump, occupied } from './campus-controls.tsx';
import { connection } from './connection.ts';
import { projectOf, storedProject } from './model.ts';
import { sample, type Frame } from './scene.ts';
import './campus.css';

/** An agent that was opened or a project that was chosen elsewhere on the page. Each time a new object. */
export type Turn = { agent: string } | { project: string | null };
export interface CampusProps {
  selected: string | null;
  turn: Turn | null;
  /** Where the search and the buttons go in the bar at the top. */
  bar: HTMLElement | null;
  /** The column at the side lies over the left edge. */
  covered: boolean;
  /** The character came to rest in the building of this project. Null: the headquarters. */
  onEnter: (project: string | null) => void;
}
interface Running { world: World; frame: Frame; engine: Engine }

/** As wide as `--side` in style.css. */
const column = 296;
const position = 'acc-campus-position';
/** Where the character has gone already. Outlives the campus, so that coming back does not go there again. */
let followed: Turn | null = null;
/** From afar, a celebration draws the whole campus anew for a second. If many finish, one in this many ms has to do. The numbers on the roofs always change at once. */
const rare = 20_000;
const insets = (covered: boolean) => ({ top: 56, bottom: 128, left: covered ? column : 0, right: 0 });

const within = ({ x, y, w, h }: { x: number; y: number; w: number; h: number }, p: Point) => p.x >= x && p.y >= y && p.x < x + w && p.y < y + h;
export const buildingAt = (world: World, p: Point): Building | undefined => world.buildings.find((b) => (b.roofs ?? [b.rect]).some((r) => within(r, p)));

/** Where the user was last time, if one can still stand there. */
function saved({ bounds: b, solid }: World): Viewpoint | undefined {
  try {
    const v: Viewpoint = JSON.parse(localStorage.getItem(position) ?? ''), { x, y } = v.at;
    if (Number.isFinite(x + y + v.zoom) && v.zoom > 0 && (!v.camera || Number.isFinite(v.camera.x + v.camera.y)) && within(b, v.at) && !solid[(Math.floor(y) - b.y) * b.w + Math.floor(x) - b.x]) return v;
  } catch { /* the first time */ }
}

export const Campus = memo(function Campus({ selected, turn, bar, covered, onEnter }: CampusProps) {
  const host = useRef<HTMLDivElement>(null), { open } = useActs();
  const dark = useMedia('(prefers-color-scheme: dark)'), still = useMedia('(prefers-reduced-motion: reduce)');
  const [live, setLive] = useState<Running>(), [error, fail] = useState('');
  const [view, setView] = useState<Viewpoint>(), [near, setNear] = useState<string | null>(null);
  const [where, setWhere] = useState<Where>({ building: null, room: null, level: 'room' });
  /** The building or room whose sheet is open. */
  const [place, show] = useState<string | null>(null);
  const engine = live?.engine, begun = useRef(turn), latest = useRef({ level: where.level, covered });
  latest.current = { level: where.level, covered };
  /** An agent whose desk the character is at, or on the way to, because the engine opened it. */
  const opening = useRef('');

  useEffect(() => {
    const el = host.current!, stop = new AbortController(), on = { signal: stop.signal };
    let running: Engine | undefined, wanted = 0, cheered = -rare, pressed: Element | null = null;
    const keep = (v: Viewpoint) => { localStorage.setItem(position, JSON.stringify(v)); setView(v); };
    /** Who types or reads elsewhere needs the keys there. Asked before each key, so nothing has to be watched in between. */
    const keys = (e?: Event) => {
      const key = e instanceof KeyboardEvent ? e.key : '', at = document.activeElement;
      // Text that was pressed does not take the focus, and what was reached with Tab was not pressed.
      const reads = at && at !== document.body ? at : pressed?.isConnected ? pressed : null;
      if (key) el.classList.toggle('tabbed', key === 'Tab');
      running?.setKeys(!occupied() && !(e as KeyboardEvent | undefined)?.isComposing
        && !(key === 'Enter' && at?.closest('button, a, summary'))
        && !(key.startsWith('Arrow') && reads?.closest('.panel, .side, .talk')));
    };
    function onOpen(target: Target) {
      if (stop.signal.aborted) return;
      if (target.kind !== 'agent') return target.kind === 'point' ? undefined : show(target.id);
      opening.current = target.key;
      open(target.key, 'conversation', true);
    }
    async function start() {
      let state = connection.getState(), world = generate(state.campus!), frame = sample(state, world);
      const view = saved(world);
      const made = await createEngine({ host: el, world, scene: frame.scene, ...(view ? { view } : {}), dark, still, on: { onOpen, onWhere: setWhere, onNear: setNear, onFailed: fail, onSettled: keep } });
      if (stop.signal.aborted) return made.destroy();
      running = made;
      made.setInsets(insets(latest.current.covered));
      // The first time, all buildings at once: from there one sees where somebody waits.
      if (!view) made.setLevel('campus');
      const canvas = el.querySelector('canvas');
      canvas?.setAttribute('role', 'img');
      canvas?.setAttribute('aria-label', 'Map of the campus. “Search campus” lists all projects, tasks and agents on it.');
      keys();
      setView(made.view());
      setLive({ world, frame, engine: made });
      /** However much was reported since the last frame, it is worked out once. */
      function refresh() {
        wanted = 0;
        const next = connection.getState(), before = frame;
        if (!next.campus || next === state || document.hidden) return;
        const built = state.campus !== next.campus && generate(next.campus);
        if (built && built.revision !== world.revision) made.setWorld(world = built);
        frame = sample(next, world, before);
        state = next;
        if (frame.scene !== before.scene) made.setScene(frame.scene);
        for (const signal of frame.signals) {
          if (latest.current.level === 'campus' && (signal.kind === 'finished' || signal.kind === 'failed')) {
            if (performance.now() - cheered < rare) continue;
            cheered = performance.now();
          }
          made.signal(signal);
        }
        if (built || frame.scene !== before.scene || next.tasks !== before.state.tasks) setLive({ world, frame, engine: made });
      }
      const later = () => { if (!wanted && !document.hidden) wanted = requestAnimationFrame(() => { try { refresh(); } catch (e) { fail((e as Error).message); } }); };
      stop.signal.addEventListener('abort', connection.subscribe(later));
      connection.onDelegated = (pair) => { if (!document.hidden) made.signal({ kind: 'delegate', ...pair }); };
      document.addEventListener('visibilitychange', () => { keys(); later(); }, on);
      addEventListener('pagehide', () => keep(made.view()), on);
      addEventListener('pointerdown', (e) => { pressed = e.target as Element; }, { ...on, capture: true });
      addEventListener('keydown', keys, { ...on, capture: true });
      addEventListener('focusin', keys, on);
      addEventListener('focusout', () => queueMicrotask(keys), on);
      later(); // what was reported while the engine was starting
    }
    void start().catch((e: Error) => { if (!stop.signal.aborted) fail(e.message); });
    return () => {
      stop.abort();
      connection.onDelegated = undefined;
      cancelAnimationFrame(wanted);
      if (!running) return;
      localStorage.setItem(position, JSON.stringify(running.view()));
      running.destroy();
    };
  }, [open]);

  useEffect(() => engine?.setLook({ dark, still }), [engine, dark, still]);
  // In the bar at the bottom are the levels, the hint and the message. The panel stands beside the campus, not over it.
  useEffect(() => engine?.setInsets(insets(covered)), [engine, covered]);
  useEffect(() => engine?.select(selected), [engine, selected]);
  // Opening an agent from a notification, or choosing a project in the list, also goes there.
  useEffect(() => {
    if (!live || !turn || turn === followed) return;
    if ('agent' in turn) {
      followed = turn;
      if (turn.agent !== near && turn.agent !== opening.current) jump(live.engine, { kind: 'agent', key: turn.agent }, latest.current.level);
      opening.current = '';
      return;
    }
    const b = turn.project !== null && live.world.buildings.find((x) => x.id !== headquarters && x.project === storedProject(turn.project!));
    if (turn.project !== null && !b) return; // it was just made, and its building comes in a moment
    followed = turn;
    if (b) jump(live.engine, { kind: 'building', id: b.id }, latest.current.level);
    // Looking at all cards is no wish to walk away.
    else if (turn !== begun.current) jump(live.engine, { kind: 'point', at: live.world.spawn }, latest.current.level, 'campus');
  }, [turn, live]);
  const stood = useRef<{ building: string | undefined; selected: string | null }>(null);
  useEffect(() => {
    if (!live || !view || view.camera) return;
    const b = buildingAt(live.world, view.at), last = stood.current;
    stood.current = { building: b?.id, selected };
    // Closing a conversation goes back to an address from before one came here.
    if (b && last && (last.building !== b.id || (last.selected && !selected))) onEnter(b.id === headquarters ? null : projectOf(b));
  }, [live?.world, view, selected, onEnter]);
  const focus = () => host.current?.focus();
  return (
    <section className="campus" aria-label="Game Visualisation">
      <div className="campus-world" ref={host} tabIndex={0} onPointerDown={focus} />
      {error ? <p role="alert" className="problem">{error} The cards still work: press Dashboard.</p>
        : live && <Controls {...live} bar={bar} view={view} near={near} where={where} place={place} show={show} focus={focus} />}
    </section>
  );
});
