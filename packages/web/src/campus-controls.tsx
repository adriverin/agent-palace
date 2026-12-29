// What lies over the campus: where one is, what needs the user, what one can do right here, the search, the small map
// and the keys. It opens the panels, sheets and actions of the dashboard and has none of its own.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { ahead } from '@acc/campus/engine/reach';
import type { Engine, Level, Target, Viewpoint, Where } from '@acc/campus/engine/types';
import type { Scene } from '@acc/campus/scene';
import { castle, theMap, townId, type Rect, type World } from '@acc/campus/world';
import { Code, IconButton, Problem, useAction, useActs, useMedia } from './bits.tsx';
import { details, directory, find, isOpen, kindOf, nearestTown, nextOf, projectIn, type Result } from './campus-lookup.ts';
import { HoverCard } from './campus-cards.tsx';
import { States } from './guide.tsx';
import { hide } from './campus-hidden.tsx';
import { Hover, type Aim, type Pointing } from './campus-hover.tsx';
import { Settings, type Page } from './campus-settings.tsx';
import { Sheet } from './campus-sheets.tsx';
import { Dialog } from './dialogs.tsx';
import { icons, Sign } from './icons.tsx';
import { projectOf, storedProject } from './model.ts';
import { urgency, type Frame } from './scene.ts';

/** Somebody types, or something is open that has the keys to itself. */
export const occupied = () => document.hidden || !!document.querySelector('main[inert], dialog[open], :popover-open, .more > ul, .project-menu > .project-box, .engine-menu, .picker') ||
  !!document.activeElement?.closest('input, textarea, select, [contenteditable], [role="textbox"], [role="separator"]');

const levels: Level[] = ['map', 'town', 'building', 'desk'];
const title = (s: string) => s[0]!.toUpperCase() + s.slice(1);
/** How many places a search shows. More are no help. */
const most = 50;
/** So long a town may take to appear before the page says that there is none. */
const soon = 700;

/** Goes to a place in any world. `level`: how much is shown there, if it is not what one usually comes for. False: nobody can go there. */
export type Reach = (target: Target, how?: { walk?: boolean; level?: Level }) => boolean;

function Search({ frame, here, needs, go, open, close }: { frame: Frame; /** The world that is shown. */ here: string; /** Only who waits for the user. */ needs: boolean; go: (...to: Parameters<Reach>) => void; open: (target: Target) => void; close: () => void }) {
  const [query, setQuery] = useState(''), [at, setAt] = useState(0);
  const field = useRef<HTMLInputElement>(null), list = useRef<HTMLUListElement>(null);
  const all = useMemo(() => directory(frame), [frame]), found = useMemo(() => find(all, query, needs, here), [all, query, needs, here]), shown = found.slice(0, most);
  const index = Math.max(0, Math.min(at, shown.length - 1)), current = shown[index];
  useEffect(() => { field.current?.focus(); }, []);
  useEffect(() => { list.current?.children[index]?.scrollIntoView({ block: 'nearest' }); }, [index, query]);
  const choose = ({ target, away }: Result, walk: boolean) => (away ? open(target) : go(target, { walk }));
  return (
    <Dialog title={needs ? 'Waiting for you' : 'Search campus'} onClose={close}>
      <input ref={field} type="search" role="combobox" aria-expanded="true" aria-label="Find a project, task or agent" placeholder="Name, code, project, model or state" value={query} spellCheck={false} autoComplete="off"
        aria-controls="destinations" {...(current ? { 'aria-activedescendant': `destination-${index}` } : {})}
        onChange={(e) => { setQuery(e.target.value); setAt(0); }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || !current) return;
          if (e.key === 'Enter') { e.stopPropagation(); e.preventDefault(); if (e.metaKey) open(current.target); else choose(current, e.shiftKey); }
          if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); setAt((index + (e.key === 'ArrowUp' ? -1 : 1) + shown.length) % shown.length); }
        }} />
      <p className="row why"><span role="status">{found.length ? `${found.length} found` : needs && !query ? 'Nobody waits for you.' : 'Nothing is called that.'}</span><span className="spring" /><span><kbd>↵</kbd> Jump there</span><span><kbd>⇧↵</kbd> Walk</span><span><kbd>⌘↵</kbd> Open</span></p>
      <ul ref={list} className="destinations" id="destinations">
        {shown.map((r, i) => {
          const { target, name, who, path, away } = r;
          return (
            <li key={who?.key ?? ('id' in target ? target.id : '')} id={`destination-${i}`} aria-current={i === index}>
              <button onClick={(e) => choose(r, e.shiftKey)} title={away ? 'Open' : 'Jump there'}>
                {who ? <Sign tone={kindOf[who.mood]} size={18} /> : target.kind === 'building' ? icons.frame : icons.map}
                <span><strong>{name}</strong><small>{path}</small>
                  {who && <small className={`status ${kindOf[who.mood]}`}>{details(who)}</small>}
                  {who?.needs && who.line && <small>{who.line}</small>}
                </span>
              </button>
              {!away && <button aria-label={`Walk to ${name}`} onClick={() => go(target, { walk: true })}>Walk</button>}
              <button aria-label={`Open ${name}`} onClick={() => open(target)}>Open</button>
            </li>
          );
        })}
      </ul>
      {found.length > most && <p className="why">And {found.length - most} more. Type to narrow it down.</p>}
    </Dialog>
  );
}

/** Where the character is, and the town that it could go into. Moves without React, and only asks as long as something moves. */
function Me({ engine, world, r, settled, onGate }: { engine: Engine; world: World; r: number; settled: Viewpoint | undefined; onGate: (town: string | null) => void }) {
  const dot = useRef<SVGCircleElement>(null);
  useEffect(() => {
    let timer: number | undefined, last = '';
    const look = () => {
      const { at, place } = engine.view(), now = `${at.x} ${at.y}`, next = place === world.place ? ahead(world, at) : null;
      dot.current?.setAttribute('cx', `${at.x}`);
      dot.current?.setAttribute('cy', `${at.y}`);
      onGate(next && 'gate' in next ? next.gate : null);
      timer = now === last ? undefined : window.setTimeout(look, 120);
      last = now;
    };
    const wake = () => { timer ??= window.setTimeout(look, 120); };
    look();
    for (const e of ['keydown', 'pointerup']) addEventListener(e, wake);
    return () => { clearTimeout(timer); for (const e of ['keydown', 'pointerup']) removeEventListener(e, wake); };
  }, [engine, world, settled]);
  return <circle ref={dot} r={r} strokeWidth={r * 0.4} />;
}

/** The towns of the map, or the buildings of a town, from above. `scene`: those where somebody waits stand out. `names`: with their names, unless they are so many that these would cover each other. */
export function MiniMap({ world, scene, go, names = false, children }: { world: World; scene?: Scene; go?: Reach; names?: boolean; children?: (scale: number) => ReactNode }) {
  const [at, setAt] = useState<{ id: string; x: number; y: number } | null>(null);
  const all: { id: string; name: string; prefix?: string; plot: Rect; parts: Rect[]; main?: boolean; to: Target }[] = [
    ...world.towns.map(({ id, name, plot }) => ({ id, name, plot, parts: [{ x: plot.x + 3, y: plot.y + 3, w: plot.w - 6, h: plot.h - 6 }], to: { kind: 'town', id } as const })),
    ...world.buildings.map((b) => ({ id: b.id, name: b.name, prefix: b.prefix, plot: b.plot, parts: b.roofs.length ? b.roofs : [b.rect], main: b.kind !== 'task', to: { kind: 'building', id: b.id } as const })),
  ];
  const x = Math.min(...all.map((p) => p.plot.x)), y = Math.min(...all.map((p) => p.plot.y));
  const w = Math.max(...all.map((p) => p.plot.x + p.plot.w)) - x, h = Math.max(...all.map((p) => p.plot.y + p.plot.h)) - y, scale = Math.max(w, h * 1.3) / 120;
  /** Its name stands below it, for as long as the pointer is on it. */
  const point = (id: string) => (e: PointerEvent<SVGGElement>) => { const r = e.currentTarget.getBoundingClientRect(), on = e.currentTarget.closest('.campus-hud')!.getBoundingClientRect(); setAt({ id, x: on.right - r.right + r.width / 2, y: r.bottom - on.top }); };
  const named = at && all.find((p) => p.id === at.id);
  return <>
    <svg className={`mini-map ${names ? 'large' : ''}`} viewBox={`${x} ${y} ${w} ${h}`} role="img" aria-label={`${world.place === theMap ? 'Projects' : 'Tasks'}: ${all.filter((p) => !p.main).map((p) => p.name).join(', ')}`}>
      {all.map((p) => (
        <g key={p.id} className={scene?.places.get(p.id)?.issues.length ? 'pending' : p.main ? 'main' : ''} {...(go ? { onClick: () => go(p.to), onPointerEnter: point(p.id), onPointerLeave: () => setAt(null) } : {})}>
          {go ? <rect className="around" x={p.plot.x} y={p.plot.y} width={p.plot.w} height={p.plot.h} /> : <title>{p.name}</title>}{p.parts.map((r, i) => <rect key={i} x={r.x} y={r.y} width={r.w} height={r.h} rx={scale} />)}
          {names && all.length <= 12 && <text x={p.plot.x + p.plot.w / 2} y={p.plot.y + p.plot.h / 2 + scale * 1.4} fontSize={scale * 4}>{p.name}</text>}
        </g>
      ))}
      {children?.(scale)}
    </svg>
    {named && <Tag at={at}><Code>{named.prefix ?? ''}</Code><span>{scene?.places.get(named.id)?.name ?? named.name}</span></Tag>}
  </>;
}
/** `x`: the middle of what it is about, from the right. It moves to the left if it would be cut there. */
function Tag({ at, children }: { at: { x: number; y: number }; children: ReactNode }) {
  const el = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { el.current!.style.right = `${Math.max(8, at.x - el.current!.offsetWidth / 2)}px`; });
  return <div ref={el} className="map-tag" style={{ top: at.y + 5 }}>{children}</div>;
}

interface Props {
  bar: HTMLElement | null; engine: Engine; /** What the engine says about the pointer goes there. */ pointing: RefObject<Pointing | null>; world: World; frame: Frame; view: Viewpoint | undefined; near: Target | null; where: Where;
  /** The one in the address. If it has no town, the map is shown. */
  project: string | null;
  place: string | null; show: (id: string | null) => void; focus: () => void;
  reach: Reach;
  /** Into the town of a project, or out to the map. */
  leave: (project: string | null, instead?: boolean) => void;
  addTask: (project: string) => void;
  addAgent: (building: string, desk?: string) => void;
}
/** Where the settings begin: with this place, on this page, and maybe only to give this agent another desk. */
export interface Change { id: string | null; page: Page; mover: string | null }
const unchanged: Change = { id: null, page: 'Customise', mover: null };
/** Who was visited last with the key for the next one, so that it goes on from there also after a hidden one. */
let visited: string | null = null;

export function Controls({ bar, engine, pointing, world, frame, view, near, where, project, place, show, reach, leave, addTask, addAgent, focus }: Props) {
  const acts = useActs(), { scene, state } = frame, config = state.campus!, touch = useMedia('(hover: none)'), onMap = world.place === theMap;
  const [box, setBox] = useState<'search' | 'needs' | 'help' | 'settings' | null>(null), [change, setChange] = useState<Change>(unchanged);
  const [history, setHistory] = useState('');
  const [gate, setGate] = useState<string | null>(null), hiding = useAction();
  const needs = useMemo(() => [...scene.agents.values()].filter((a) => a.needs).sort((a, b) => urgency(a) - urgency(b)), [scene]);
  const close = () => { show(null); setBox(null); setChange(unchanged); focus(); };
  const talk = (key: string) => { close(); acts.open(key, 'conversation', true); };
  const go = (...to: Parameters<Reach>) => {
    close();
    // Who has no desk or is in a hidden town can still be talked to.
    if (!reach(...to) && to[0].kind === 'agent') talk(to[0].key);
  };
  const look = (id: string, past = false) => { setBox(null); setHistory(past ? id : ''); show(id); };
  const openAny = (target: Target) => { if (target.kind === 'agent') talk(target.key); else if (target.kind === 'town' || target.kind === 'building') look(target.id); };
  const next = () => {
    const a = nextOf(needs, near?.kind === 'agent' ? near.key : null, visited);
    if (!a) return;
    visited = a.key;
    go({ kind: 'agent', key: a.key });
  };
  const home = () => { close(); if (!onMap) leave(null); else { engine.goTo({ kind: 'point', at: world.spawn }, 'jump'); engine.setLevel('map'); } };
  const here = world.buildings.find((b) => b.id === where.building);
  const zoom = (level: Level) => {
    focus();
    if (level === 'map') { if (onMap) engine.setLevel(level); else leave(null); }
    else if (!onMap) engine.setLevel(level);
    else if (level === 'town') { const id = nearestTown(world, engine.view().at); if (id) leave(projectIn(config, id)); }
    // On the map there is only one building.
    else { const next = ahead(world, engine.view().at); if (next && 'building' in next) engine.setLevel(level); else reach({ kind: 'building', id: castle }, { level }); }
  };

  const names = (id: string) => scene.places.get(id)?.name ?? '';
  const who = near?.kind === 'agent' ? scene.agents.get(near.key) : undefined, about = here?.id ?? world.place;
  const town = config.towns.find((t) => t.id === world.place), sign = here ? names(here.id) || here.name : town ? names(town.id) : 'all projects';
  const directs = here && here.kind !== 'task' && (onMap || !!town?.project);
  const add = here ? { label: directs ? 'Start an orchestrator' : 'Add an agent', icon: icons.addAgent, run: () => addAgent(here.id) }
    : town ? { label: 'Add a task', icon: icons.plus, run: () => addTask(town.project) } : { label: 'Add a project', icon: icons.plus, run: () => acts.project() };
  /** Pointing at a name on the page shows the same card as in the picture. */
  const tells = (target: Aim) => ({
    onPointerEnter: (e: PointerEvent<HTMLElement>) => {
      if (e.pointerType === 'touch') return;
      const r = e.currentTarget.getBoundingClientRect(), of = e.currentTarget.closest<HTMLElement>('.campus-hud')!.offsetParent!.getBoundingClientRect();
      pointing.current?.name({ target, box: { x: r.x - of.x, y: r.y - of.y, w: r.width, h: r.height } });
    },
    onPointerLeave: (e: PointerEvent) => { if (e.pointerType !== 'touch') pointing.current?.name(null); },
  });
  /** What E does here. Where the character stands by something, the engine does the same when it gets the key. */
  const hint = ((): { says: string; run: () => void; more?: ReactNode; kind?: string } | null => {
    if (who) return { says: `${state.planned.has(who.key) ? 'Open' : 'Talk to'} ${who.code || who.name}`, run: () => talk(who.key), kind: who.needs ? 'urgent' : '', more: <small className={`status ${kindOf[who.mood]}`} title={details(who)}>{who.status}</small> };
    if (near?.kind === 'desk') {
      const b = world.buildings.find((x) => x.desks.some((d) => d.id === near.id));
      if (b) return { says: b.kind === 'task' ? `Add an agent to ${names(b.id) || b.name}` : b.kind === 'castle' ? 'Add an orchestrator for all projects' : town?.project ? `Add an orchestrator for ${names(town.id)}` : 'Add an agent', run: () => addAgent(b.id, near.id), kind: 'adds' };
    }
    if (near?.kind === 'vacant') return town ? { says: 'Add a task', run: () => addTask(town.project), kind: 'adds' } : { says: 'Add a project', run: () => acts.project(), kind: 'adds' };
    if (gate === theMap) return { says: 'Out to the map', run: () => leave(null) };
    if (gate) return { says: `Go into ${names(gate)}`, run: () => leave(projectIn(config, gate)) };
    if (here) return { says: `About ${sign}`, run: () => look(here.id) };
    // In a new town there is nothing else to do.
    return town && !world.buildings.some((b) => b.kind === 'task') ? { says: 'Add a task', run: () => addTask(town.project), kind: 'adds' } : null;
  })();
  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.repeat || e.metaKey || e.altKey || e.ctrlKey || occupied()) return;
      const key = e.key.toLowerCase();
      if (key === '/') setBox('search');
      else if (key === '?') setBox('help');
      else if (key === 'n') next();
      // Whatever the character stands by, the engine opens.
      else if (key === 'e') { if (hint) hint.run(); else look(about); }
      else if (/^[1-4]$/.test(key)) zoom(levels[Number(key) - 1]!);
      else return;
      e.preventDefault();
    };
    addEventListener('keydown', keys);
    return () => removeEventListener('keydown', keys);
  });

  // --- why the map is there and not the town that was asked for ---
  const asked = project === null ? undefined : config.towns.find((t) => t.id === townId(storedProject(project))), absent = project !== null && (!asked || !isOpen(asked)) ? project : null;
  const [late, setLate] = useState<string | null>(null);
  useEffect(() => {
    setLate(null);
    // The town of a new project comes a moment after it.
    const wait = absent !== null && !asked?.hidden ? window.setTimeout(() => setLate(absent), soon) : undefined;
    return () => clearTimeout(wait);
  }, [absent, asked?.hidden]);
  // The building around the character closes with its last agent. Without a word, that would look like a mistake.
  const stood = useRef({ place: world.place, id: here?.id, name: '' }), [closed, setClosed] = useState('');
  useEffect(() => {
    const was = stood.current;
    if (was.place === world.place && was.id && !world.buildings.some((b) => b.id === was.id)) setClosed(config.buildings.some((b) => b.id === was.id && b.hidden) ? '' : was.name);
    else if (was.place !== world.place || here) setClosed('');
    stood.current = { place: world.place, id: here?.id, name: here ? names(here.id) || here.name : '' };
  }, [world, here?.id]);
  const gone = asked?.hidden && !asked.closed ? asked : undefined;
  const notice: { says: string; does?: string; run?: () => void } | null = gone ? { says: `${projectOf(gone)} is hidden from the campus.`, does: 'Show it again', run: () => void hiding.run(() => hide([gone.id], false)) }
    : late !== null && late === absent ? { says: `Nothing is open in ${absent}, so it has no town at the moment.`, does: 'Add a task', run: () => addTask(storedProject(absent)) }
    : closed ? { says: `Everybody in “${closed}” is done, so its building has closed. It comes back when the task goes on.` } : null;
  const dismiss = () => { setClosed(''); if (absent !== null) leave(null, true); focus(); };

  return <>
    <div className="campus-hud">
      <nav className="trail" aria-label="Where you are">
        <button onClick={home} title="All projects">Map</button>
        {town && <><i>›</i><button {...tells({ kind: 'town', id: town.id })} onClick={() => go({ kind: 'town', id: town.id })}>{names(town.id)}</button></>}
        {here && <><i>›</i><button {...tells({ kind: 'building', id: here.id })} onClick={() => go({ kind: 'building', id: here.id })}>{names(here.id) || here.name}</button></>}
        {who && <><i>›</i><button {...tells({ kind: 'agent', key: who.key })} onClick={() => go({ kind: 'agent', key: who.key }, { level: 'desk' })}>{who.code || who.name}</button></>}
        <IconButton label={`About ${sign}`} onClick={() => look(about)}>{icons.info}</IconButton>
        <button className="add" onClick={() => add.run()}>{add.icon}<span>{add.label}</span></button>
      </nav>
      <MiniMap world={world} scene={scene} go={reach}>{(scale) => <Me engine={engine} world={world} r={scale * 4} settled={view} onGate={setGate} />}</MiniMap>
      <div className="segments" role="group" aria-label="Zoom">
        {levels.map((level, i) => <button key={level} title={`${title(level)} (${i + 1})`} aria-pressed={where.level === level} onClick={() => zoom(level)}>{title(level)}</button>)}
      </div>
      <div role="status" className="campus-hint">
        {hint ? <button className={hint.kind} onClick={hint.run}><kbd>E</kbd><span>{hint.says}</span>{hint.more}</button>
          : <button onClick={() => setBox('help')}>{touch ? 'Tap a place to walk there' : <><kbd>W A S D</kbd><span>Walk</span><kbd>?</kbd><span>All keys</span></>}</button>}
      </div>
      {notice && <div role="status" className="campus-notice"><span>{notice.says}</span>{notice.does && <button className="primary" disabled={hiding.busy} onClick={notice.run}>{notice.does}</button>}<IconButton label="Close this message" onClick={dismiss}>{icons.close}</IconButton></div>}
      {hiding.error && <div className="campus-notice"><Problem onClose={() => hiding.setError('')}>{hiding.error}</Problem></div>}
    </div>
    <Hover engine={engine} pointing={pointing} place={world.place} focus={focus}>
      {(target, shut, finger) => <HoverCard target={target} frame={frame} finger={finger} close={shut} open={talk} look={look} enter={(id) => leave(projectIn(config, id))} addTask={addTask} addAgent={addAgent} />}
    </Hover>
    {bar && createPortal(
      <div className="campus-actions">
        <button aria-label="Search campus" title="Find a project, task or agent (/)" onClick={() => setBox('search')}>{icons.search}<span>Search campus</span><kbd>/</kbd></button>
        {needs.length ? <>
          <button aria-label={`${needs.length} waiting for you`} className="urgent" title="Who waits for you" onClick={() => setBox('needs')}>{icons.warn}{needs.length}<span>wait{needs.length === 1 ? 's' : ''} for you</span></button>
          <IconButton label="Go to the next one that waits for you (N)" onClick={next}>{icons.next}<kbd>N</kbd></IconButton>
        </> : <span className="quiet">{icons.check}Nothing waits for you</span>}
        <IconButton label="Campus settings" onClick={() => setBox('settings')}>{icons.settings}</IconButton>
        <IconButton label="Keys and signs" onClick={() => setBox('help')}>?</IconButton>
      </div>, bar)}
    {(box === 'search' || box === 'needs') && <Search frame={frame} here={world.place} needs={box === 'needs'} go={go} open={openAny} close={close} />}
    {box === 'help' && <Dialog title="Keys and signs" onClose={close}>
      <ul className="keys">
        <li><span><kbd>W A S D</kbd> <kbd>← ↑ ↓ →</kbd></span>Walk. With Shift you run.</li>
        <li><span><kbd>E</kbd> <kbd>↵</kbd></span>Do what the line at the bottom says: talk to the agent beside you, add one at a free desk, or go into a town.</li>
        <li><span><kbd>N</kbd></span>Go to the next agent that waits for you, in whichever project it is.</li>
        <li><span><kbd>/</kbd></span>Find a project, task or agent, and jump or walk there.</li>
        <li><span><kbd>1</kbd> to <kbd>4</kbd></span>See the map of all projects, a town, a building or a desk.</li>
        <li><span><kbd>G</kbd></span>Back to the cards, and here again.</li>
        <li><span><kbd>Esc</kbd></span>Close what is open.</li>
        <li><span><kbd>⌘K</kbd> <kbd>⌘B</kbd></span>Write a message. Hide or show the column.</li>
      </ul>
      <p className="why">Or click: on a town to go in, on an agent to talk to it, on a free desk to add an agent there, and on the fenced site to add a task, or on the map a project. Drag to look around, and scroll or pinch to zoom. Point at an agent, a building or a town, and a card says more and has the buttons for it.</p>
      <h3>What the signs mean</h3>
      <States but={['done']} />
      <p className="why">They are the same as on the dashboard. Here they stand above the agents and, with how many, on the labels of buildings and towns. Somebody pale has not started. Who is done leaves the campus.</p>
    </Dialog>}
    {box === 'settings' && <Settings config={config} agents={scene.agents} begin={change.page} mover={change.mover} first={change.id ?? about} close={close} />}
    {!box && place && <Sheet id={place} history={history === place} frame={frame} here={{ place: world.place, building: here?.id ?? null }} go={go} look={look} open={talk} close={close} addTask={addTask} addAgent={addAgent}
      change={(id, how) => { setChange({ ...unchanged, id, ...how }); setBox('settings'); }} />}
  </>;
}
