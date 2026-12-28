// The campus in place of the cards: starts the engine, shows the world of the project in view, tells the engine what
// changed, and stops it again. What lies over it is in campus-controls.tsx. All of this is in a file of its own (scripts/build-web.ts).
import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { createEngine } from '@acc/campus/engine';
import { ahead, isWith } from '@acc/campus/engine/reach';
import type { Engine, Level, Target, Viewpoint, Where } from '@acc/campus/engine/types';
import { buildingId, generate, theMap, townId, type World } from '@acc/campus/world';
import { useActs, useMedia } from './bits.tsx';
import { Controls, occupied } from './campus-controls.tsx';
import type { Pointing } from './campus-hover.tsx';
import { freeDesk, placeOf, projectIn, worldOf } from './campus-lookup.ts';
import { connection } from './connection.ts';
import { sample, type Frame } from './scene.ts';
import './campus.css';

/** An agent that was opened anywhere on the page. Each time a new object. */
export interface Turn { agent: string }
export interface CampusProps {
  selected: string | null;
  /** The one in view, as in the address. The campus shows its town. Null, or one without a town: the map. */
  project: string | null;
  turn: Turn | null;
  /** Where the search and the buttons go in the bar at the top. */
  bar: HTMLElement | null;
  /** The column at the side lies over the left edge. */
  covered: boolean;
  /** The character goes to another world, so another project is in view. `instead`: this was no step of its own that the back button would undo. */
  onTravel: (project: string | null, instead?: boolean) => void;
}
interface Running { world: World; frame: Frame; engine: Engine }
/** What to do in the world that comes next. */
interface Arrival { target: Target; walk: boolean; level?: Level | undefined }

/** As wide as `--side` in style.css. */
const column = 296;
/** Also read by app.tsx. */
const position = 'acc-campus-position';
/** Where the character has gone already. Outlives the campus, so that coming back does not go there again. */
let followed: Turn | null = null;
/** From afar, a celebration draws the whole map anew for a second. If many finish, one in this many ms has to do. The numbers on the signs always change at once. */
const rare = 20_000;
/** So long a new agent, or the building of a new task, may take to appear. */
const patience = 4000;
const insets = (covered: boolean) => ({ top: 56, bottom: 128, left: covered ? column : 0, right: 0 });

/** Where the user was last time, if that was in this world and one can still stand there. */
function saved({ place, bounds: b, solid }: World): Viewpoint | undefined {
  try {
    const v: Viewpoint = JSON.parse(localStorage.getItem(position) ?? ''), x = Math.floor(v.at.x) - b.x, y = Math.floor(v.at.y) - b.y;
    if (v.place === place && v.zoom > 0 && (!v.camera || Number.isFinite(v.camera.x + v.camera.y)) && x >= 0 && y >= 0 && x < b.w && y < b.h && !solid[y * b.w + x]) return v;
  } catch { /* the first time */ }
}

export const Campus = memo(function Campus({ selected, project, turn, bar, covered, onTravel }: CampusProps) {
  const host = useRef<HTMLDivElement>(null), acts = useActs();
  const dark = useMedia('(prefers-color-scheme: dark)'), still = useMedia('(prefers-reduced-motion: reduce)');
  const [live, setLive] = useState<Running>(), [error, fail] = useState('');
  const [view, setView] = useState<Viewpoint>(), [near, setNear] = useState<Target | null>(null);
  const [where, setWhere] = useState<Where>({ place: theMap, building: null, level: 'map' });
  /** The map, the town or the building whose sheet is open. */
  const [place, show] = useState<string | null>(null);
  const latest = useRef({ level: where.level, covered, project, onTravel, acts });
  latest.current = { level: where.level, covered, project, onTravel, acts };
  /** The engine as it is now, also between two renders. */
  const running = useRef<Running | undefined>(undefined), refresh = useRef(() => {});
  const coming = useRef<Arrival | null>(null), pointing = useRef<Pointing | null>(null);
  /** An agent whose desk the character is at, or on the way to, because the engine opened it. */
  const opening = useRef('');
  /** A task that was just made from here. The character goes to its first desk once it is built. */
  const expected = useRef<{ project: string; name: string; until: number } | null>(null);

  /** Goes to a place in any world. False: there is no way there, because its town is hidden or it has no desk. */
  const reach = useCallback((target: Target, { walk = false, level, instead = false }: { walk?: boolean; level?: Level | undefined; instead?: boolean } = {}): boolean => {
    const now = running.current;
    if (!now) return false;
    const config = connection.getState().campus!, { world, engine } = now, wanted = level ?? (target.kind === 'point' || (target.kind === 'agent' && latest.current.level === 'desk') ? latest.current.level : 'building');
    const arrive = (place: string, then: Arrival | null) => { coming.current = then; latest.current.onTravel(projectIn(config, place), instead); };
    // To jump to a town is to go in. To walk there leads to its gate.
    if (target.kind === 'town' && !walk) {
      if (world.place !== target.id) arrive(target.id, null);
      else { engine.goTo({ kind: 'point', at: world.spawn }, 'jump'); engine.setLevel('town'); }
      return true;
    }
    const place = target.kind === 'point' || target.kind === 'vacant' || target.kind === 'desk' ? world.place : placeOf(config, target);
    if (place === null) return false;
    if (place !== world.place) { arrive(place, { target, walk, level }); return true; }
    if (!engine.goTo(target, walk ? 'walk' : 'jump')) return false;
    if (!walk && wanted !== latest.current.level) engine.setLevel(wanted);
    return true;
  }, []);

  const addTask = useCallback((of: string) => latest.current.acts.task({ project: of, onCreated: (name) => { expected.current = { project: of, name, until: performance.now() + patience }; } }), []);
  /** Opens the dialog for whoever is to sit in this building, at this desk or the first free one. */
  const addAgent = useCallback((id: string, desk?: string) => {
    const { acts } = latest.current, { campus, tasks } = connection.getState(), b = campus!.buildings.find((x) => x.id === id);
    if (!b) return;
    const project = campus!.towns.find((t) => t.id === b.town)?.project ?? '', spot = desk ?? freeDesk(campus!, b), at = spot ? { desk: spot } : {};
    if (b.prefix) acts.launch({ project, task: tasks.find((t) => t.project === project && t.prefix === b.prefix)?.name ?? b.name, ...at });
    // Nobody directs the work without a project.
    else if (b.town !== theMap && !project) acts.launch({ project });
    else acts.lead({ directs: project, ...at });
  }, []);

  useEffect(() => {
    const el = host.current!, stop = new AbortController(), on = { signal: stop.signal };
    let made: Engine | undefined, wanted = 0, passes: number | undefined, cheered = -rare, pressed: Element | null = null;
    const keep = (v: Viewpoint) => { localStorage.setItem(position, JSON.stringify(v)); setView(v); };
    /** Who types or reads elsewhere needs the keys there. Asked before each key, so nothing has to be watched in between. */
    const keys = (e?: Event) => {
      const key = e instanceof KeyboardEvent ? e.key : '', at = document.activeElement;
      // Text that was pressed does not take the focus, and what was reached with Tab was not pressed.
      const reads = at && at !== document.body ? at : pressed?.isConnected ? pressed : null;
      if (key) el.classList.toggle('tabbed', key === 'Tab');
      made?.setKeys(!occupied() && !(e as KeyboardEvent | undefined)?.isComposing
        && !(key === 'Enter' && at?.closest('button, a, summary'))
        && !(key.startsWith('Arrow') && reads?.closest('.panel, .side, .talk')));
    };
    function onOpen(target: Target) {
      const world = running.current?.world;
      if (stop.signal.aborted || !world) return;
      if (target.kind === 'agent') {
        opening.current = target.key;
        latest.current.acts.open(target.key, 'conversation', true);
      } else if (target.kind === 'desk') {
        const b = world.buildings.find((x) => x.desks.some((d) => d.id === target.id));
        if (b) addAgent(b.id, target.id);
      } else if (target.kind === 'vacant') {
        const town = connection.getState().campus!.towns.find((t) => t.id === world.place);
        if (town) addTask(town.project);
        else latest.current.acts.project();
      } else if (target.kind === 'building') {
        // The key asks about the building where one is. A click on one further away leads in, and there one sees everybody.
        const next = ahead(world, made!.view().at);
        if (next && 'building' in next && next.building === target.id) show(target.id);
        else if (latest.current.level === 'town' || latest.current.level === 'map') made!.setLevel('building');
      }
    }
    const goes = (place: string) => { if (!stop.signal.aborted) latest.current.onTravel(projectIn(connection.getState().campus!, place)); };
    async function start() {
      let state = connection.getState(), world = generate(state.campus!, worldOf(state.campus!, latest.current.project)), frame = sample(state);
      const view = saved(world);
      const engine = await createEngine({ host: el, world, scene: frame.scene, ...(view ? { view } : {}), dark, still, on: { onOpen, onTravel: goes, onWhere: setWhere, onNear: setNear, onHover: (over) => pointing.current?.over(over), onTap: (over) => pointing.current?.tap(over) ?? false, onFailed: fail, onSettled: keep } });
      if (stop.signal.aborted) return engine.destroy();
      made = engine;
      engine.setInsets(insets(latest.current.covered));
      if (!view) engine.setLevel(world.place === theMap ? 'map' : 'town');
      el.querySelector('canvas')?.setAttribute('role', 'img');
      const publish = () => setLive(running.current = { world, frame, engine });
      publish();
      keys();
      setView(engine.view());
      /** However much was reported since the last frame, it is worked out once. */
      refresh.current = () => {
        cancelAnimationFrame(wanted);
        wanted = 0;
        const next = connection.getState(), before = frame;
        if (!next.campus || document.hidden) return;
        const place = worldOf(next.campus, latest.current.project), leaves = place !== world.place;
        // The limit of a plan passes without a word from anybody.
        const passed = before.until !== null && before.until <= Date.now();
        if (next === state && !leaves && !passed) return;
        const built = leaves || state.campus !== next.campus ? generate(next.campus, place) : undefined;
        if (next !== state || passed) frame = sample(next, before);
        wait();
        state = next;
        if (built && leaves) {
          const then = coming.current;
          world = built;
          engine.setWorld(world, { scene: frame.scene, ...(then && !then.walk ? { at: then.target } : {}) });
          if (then?.walk) engine.goTo(then.target, 'walk');
          else if (then?.level) engine.setLevel(then.level);
        } else {
          if (built && built.revision !== world.revision) engine.setWorld(world = built);
          if (frame.scene !== before.scene) engine.setScene(frame.scene);
        }
        if (frame !== before) for (const signal of frame.signals) {
          if (latest.current.level === 'map' && (signal.kind === 'finished' || signal.kind === 'failed')) {
            if (performance.now() - cheered < rare) continue;
            cheered = performance.now();
          }
          engine.signal(signal);
        }
        if (built || frame.scene !== before.scene || state.tasks !== before.state.tasks) publish();
        if (leaves) setView(engine.view());
      };
      const wait = () => { clearTimeout(passes); if (frame.until !== null) passes = window.setTimeout(later, Math.min(2 ** 31 - 1, Math.max(1000, frame.until - Date.now() + 1000))); };
      const now = () => { try { refresh.current(); } catch (e) { fail((e as Error).message); } };
      const later = () => { if (!wanted && !document.hidden) wanted = requestAnimationFrame(now); };
      stop.signal.addEventListener('abort', connection.subscribe(later));
      connection.onDelegated = (pair) => { if (!document.hidden) engine.signal({ kind: 'delegate', ...pair }); };
      document.addEventListener('visibilitychange', () => { keys(); later(); }, on);
      addEventListener('pagehide', () => keep(engine.view()), on);
      addEventListener('pointerdown', (e) => { pressed = e.target as Element; }, { ...on, capture: true });
      addEventListener('keydown', keys, { ...on, capture: true });
      addEventListener('focusin', keys, on);
      addEventListener('focusout', () => queueMicrotask(keys), on);
      wait();
      now(); // what was reported, or chosen, while the engine was starting
    }
    void start().catch((e: Error) => { if (!stop.signal.aborted) fail(e.message); });
    return () => {
      stop.abort();
      connection.onDelegated = undefined;
      cancelAnimationFrame(wanted);
      clearTimeout(passes);
      refresh.current = () => {};
      running.current = undefined;
      if (!made) return;
      localStorage.setItem(position, JSON.stringify(made.view()));
      made.destroy();
    };
  }, [addAgent, addTask]);

  const engine = live?.engine;
  useEffect(() => engine?.setLook({ dark, still }), [engine, dark, still]);
  // In the bar at the bottom are the levels, the hint and the message. The panel stands beside the campus, not over it.
  useEffect(() => engine?.setInsets(insets(covered)), [engine, covered]);
  useEffect(() => engine?.select(selected), [engine, selected]);
  // Another project in the address is another world.
  useEffect(() => { try { refresh.current(); } catch (e) { fail((e as Error).message); } coming.current = null; }, [project]);
  // Opening an agent, from a notification for example, also goes there. Closing it stays there.
  const waited = useRef<{ turn: Turn; until: number } | null>(null);
  useEffect(() => {
    if (!live || !turn || turn === followed) return;
    if (waited.current?.turn !== turn) waited.current = { turn, until: performance.now() + patience };
    const target: Target = { kind: 'agent', key: turn.agent }, settled = opening.current === turn.agent || isWith(live.world, turn.agent, live.engine.view().at);
    const config = connection.getState().campus!, place = placeOf(config, target), soon = performance.now() < waited.current.until;
    // A new one gets its desk in a moment. One with a desk in a hidden town cannot be visited, also not when that is shown again later.
    if (!settled && !place && soon && !config.desks.some((d) => d.agent === turn.agent)) return;
    followed = turn;
    if (!settled && place && soon) reach(target, { instead: true });
    opening.current = '';
  }, [turn, live, reach]);
  useEffect(() => {
    const e = expected.current;
    if (!live || !e) return;
    const { tasks, campus } = live.frame.state, task = tasks.find((t) => t.project === e.project && t.name === e.name);
    const b = task && campus!.buildings.find((x) => x.id === buildingId(e.project, task.prefix) && !x.closed), desk = b && freeDesk(campus!, b);
    if (performance.now() > e.until) expected.current = null;
    if (!b || !desk) return;
    expected.current = null;
    if (live.world.place !== townId(e.project)) reach({ kind: 'building', id: b.id });
    else if (live.engine.goTo({ kind: 'desk', id: desk }, 'walk')) live.engine.setLevel('building');
  }, [live, reach]);
  const name = !live ? '' : live.world.place === theMap ? 'Map of all projects' : `Town of ${live.frame.scene.places.get(live.world.place)?.name}`;
  useEffect(() => host.current?.querySelector('canvas')?.setAttribute('aria-label', `${name}. “Search campus” lists all projects, tasks and agents.`), [name]);
  const focus = useCallback(() => host.current?.focus(), []);
  return (
    <section className="campus" aria-label="Game Visualisation">
      <div className="campus-world" ref={host} tabIndex={0} onPointerDown={focus} />
      {error ? <p role="alert" className="problem">{error} The cards still work: press Dashboard.</p>
        : live && <Controls {...live} pointing={pointing} bar={bar} view={view} near={near} where={where} project={project} place={place} show={show} reach={reach} leave={onTravel} addTask={addTask} addAgent={addAgent} focus={focus} />}
    </section>
  );
});
