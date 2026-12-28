// What lies over the campus: where one is, what needs the user, the search, the small map and the sheets
// about a building or a room. It opens the panels, sheets and actions of the dashboard and has none of its own.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { Engine, Level, Target, Viewpoint, Where } from '@acc/campus/engine/types';
import type { AgentView, Counts, Mood, Scene } from '@acc/campus/scene';
import { firstOf, headquarters, type Building, type Room, type World } from '@acc/campus/world';
import { IconButton, Split, useActs, useMedia } from './bits.tsx';
import { Dialog } from './dialogs.tsx';
import { icons } from './icons.tsx';
import { bucketLabel, projectOf, taskTarget, type Bucket } from './model.ts';
import { useOpenAgents } from './overview.tsx';
import { AddSubtask, TaskProgress } from './subtasks.tsx';
import { Story } from './story.tsx';
import { urgency, type Frame } from './scene.ts';
import { Settings } from './campus-settings.tsx';

/** Somebody types, or something is open that has the keys to itself. */
export const occupied = () => document.hidden || !!document.querySelector('main[inert], dialog[open], :popover-open, .more > ul, .project-menu > .project-box, .engine-menu, .picker') ||
  !!document.activeElement?.closest('input, textarea, select, [contenteditable], [role="textbox"], [role="separator"]');

/** Goes there at once, and near enough or far enough to see what one came for. */
export function jump(engine: Engine, to: Target, now: Level, level?: Level): boolean {
  if (!engine.goTo(to, 'jump')) return false;
  const best = level ?? (to.kind === 'agent' ? (now === 'desk' ? now : 'room') : to.kind === 'point' ? now : to.kind);
  if (best !== now) engine.setLevel(best);
  return true;
}

const levels: Level[] = ['campus', 'building', 'room', 'desk'];
const title = (s: string) => s[0]!.toUpperCase() + s.slice(1);
const agent = (key: string): Target => ({ kind: 'agent', key });
const building = (id: string): Target => ({ kind: 'building', id });
const room = (id: string): Target => ({ kind: 'room', id });
const label = (a: AgentView) => [a.code, a.name].filter(Boolean).join(' · ');
const details = (a: AgentView) => [a.role === 'manager' ? 'Orchestrator' : a.role === 'guide' ? 'Project conversation' : '', a.harnessName, a.model, a.status].filter(Boolean).join(' · ');
const buckets: [Mood, Bucket | null][] = [['fail', 'fail'], ['need', 'need'], ['work', 'work'], ['good', 'review'], ['idle', 'idle'], ['off', 'idle'], ['planned', null], ['done', 'done']];
/** Such as "1 needs you · 2 working · 1 not started". */
const tally = (c: Counts) => buckets.flatMap(([mood, bucket]) => { const n = c[mood]; return n ? [bucket ? bucketLabel(bucket, n) : `${n} not started`] : []; }).join(' · ');
/** A large project has a second house, and a large task a room in each. For the user, they are one. */
const same = (a: { id: string }, b: { id: string }) => firstOf(a.id) === firstOf(b.id);
const total = (parts: { id: string }[], { scene }: Frame) => {
  const all: Counts = {};
  for (const p of parts) for (const [mood, n] of Object.entries(scene.places.get(p.id)?.counts ?? {}) as [Mood, number][]) all[mood] = (all[mood] ?? 0) + n;
  return tally(all);
};
/** How many places a search shows. More are no help. */
const most = 50;

/** `level`: how much is shown there, if it is not what one usually comes for. */
type Go = (target: Target, how?: { walk?: boolean; level?: Level }) => void;
type Open = (target: Target) => void;
interface Result { target: Target; name: string; path: string; match: string; who?: AgentView }

/** Everything that one can go to. Found by the name on its sign, its own name, and what is said about it. */
function directory(world: World, frame: Frame): Result[] {
  const results: Result[] = [], placed = new Set<string>();
  const add = (target: Target, name: string, path: string, more: (string | null | undefined)[], who?: AgentView) => results.push({ target, name, path, match: [name, path, ...more].join(' ').toLowerCase(), ...(who ? { who } : {}) });
  for (const b of world.buildings) {
    const first = firstOf(b.id) === b.id;
    if (first) add(building(b.id), b.name, [b.archived ? 'Archived' : b.id === headquarters ? 'For all projects' : 'Project', total(world.buildings.filter((x) => same(x, b)), frame)].filter(Boolean).join(' · '), [b.project, b.landmark.replaceAll('-', ' ')]);
    for (const r of b.rooms) {
      if (r.kind === 'hall') continue;
      const task = r.kind === 'task' ? frame.state.tasks.find((t) => t.project === b.project && t.prefix === r.prefix) : undefined;
      if (firstOf(r.id) === r.id) add(room(r.id), r.name, [b.name, r.archived ? 'Archived' : r.prefix].filter(Boolean).join(' · '), [b.project, task?.name]);
      for (const a of frame.members.get(r.id) ?? []) {
        placed.add(a.key);
        add(agent(a.key), label(a), `${b.name} › ${r.name}`, [b.project, task?.name, details(a), a.mood, a.needs, a.doing, a.key], a);
      }
    }
  }
  for (const a of frame.scene.agents.values()) if (!placed.has(a.key)) {
    const s = frame.state.sessions.get(a.key)?.session ?? frame.state.planned.get(a.key);
    add(agent(a.key), label(a), [s?.project, s?.task].filter(Boolean).join(' › '), [details(a), a.mood], a);
  }
  return results;
}

/** What fits best comes first. As long as nothing is typed: who needs the user, then the places. */
function find(all: Result[], query: string, needs: boolean): Result[] {
  const q = query.trim().toLowerCase(), words = q.split(/\s+/);
  const rank = ({ who, name, target }: Result) => {
    const own = name.toLowerCase();
    if (!q) return who ? (who.needs ? urgency(who) : 9) : target.kind === 'building' ? 5 : 6;
    return own === q || who?.code.toLowerCase() === q ? 0 : own.startsWith(q) ? 1 : own.includes(q) ? 2 : who ? 3 + urgency(who) : 3;
  };
  return all.filter((r) => (!needs || r.who?.needs) && words.every((w) => r.match.includes(w))).map((r) => ({ r, by: rank(r) })).sort((a, b) => a.by - b.by).map(({ r }) => r);
}

function Search({ world, frame, needs, go, open, close }: { world: World; frame: Frame; /** Only who waits for the user. */ needs: boolean; go: Go; open: Open; close: () => void }) {
  const [query, setQuery] = useState(''), [at, setAt] = useState(0);
  const field = useRef<HTMLInputElement>(null), list = useRef<HTMLUListElement>(null);
  const all = useMemo(() => directory(world, frame), [world, frame]), found = useMemo(() => find(all, query, needs), [all, query, needs]), shown = found.slice(0, most);
  const index = Math.max(0, Math.min(at, shown.length - 1)), current = shown[index];
  useEffect(() => { field.current?.focus(); }, []);
  useEffect(() => { list.current?.children[index]?.scrollIntoView({ block: 'nearest' }); }, [index, query]);
  return (
    <Dialog title={needs ? 'Waiting for you' : 'Search campus'} onClose={close}>
      <input ref={field} type="search" role="combobox" aria-expanded="true" aria-label="Find a project, task or agent" placeholder="Name, code, project, model or state" value={query} spellCheck={false} autoComplete="off"
        aria-controls="destinations" {...(current ? { 'aria-activedescendant': `destination-${index}` } : {})}
        onChange={(e) => { setQuery(e.target.value); setAt(0); }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || !current) return;
          if (e.key === 'Enter') { e.stopPropagation(); e.preventDefault(); if (e.metaKey) open(current.target); else go(current.target, { walk: e.shiftKey }); }
          if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); setAt((index + (e.key === 'ArrowUp' ? -1 : 1) + shown.length) % shown.length); }
        }} />
      <p className="row why"><span role="status">{found.length ? `${found.length} found` : needs && !query ? 'Nobody waits for you.' : 'Nothing is called that.'}</span><span className="spring" /><span><kbd>↵</kbd> Jump there</span><span><kbd>⇧↵</kbd> Walk</span><span><kbd>⌘↵</kbd> Open</span></p>
      <ul ref={list} className="destinations" id="destinations">
        {shown.map(({ target, name, who, path }, i) => (
          <li key={who?.key ?? ('id' in target ? target.id : '')} id={`destination-${i}`} aria-current={i === index}>
            <button onClick={(e) => go(target, { walk: e.shiftKey })} title="Jump there">
              {who ? <i className={`dot ${who.mood}`} /> : target.kind === 'room' ? icons.frame : icons.map}
              <span><strong>{name}</strong><small>{path}</small>
                {who && <small className={`status ${who.mood}`}>{details(who)}</small>}
                {who?.needs && who.line && <small>{who.line}</small>}
              </span>
            </button>
            <button aria-label={`Walk to ${name}`} onClick={() => go(target, { walk: true })}>Walk</button>
            <button aria-label={`Open ${name}`} onClick={() => open(target)}>Open</button>
          </li>
        ))}
      </ul>
      {found.length > most && <p className="why">And {found.length - most} more. Type to narrow it down.</p>}
    </Dialog>
  );
}

/** What goes on in a building or a room, with what the dashboard can do about its project or its task. */
function Place({ b, houses, r, inside, frame, go, open, close, edit, seat }: { b: Building; /** All of its project. */ houses: Building[]; r?: Room | undefined; /** The character is there. */ inside: boolean; frame: Frame; go: Go; open: Open; close: () => void; edit: () => void; /** Gives an agent another desk. */ seat: (agent: string) => void }) {
  const acts = useActs(), { state, scene, members } = frame, project = b.project, name = projectOf(b), everyone = useOpenAgents(name);
  const here = r ?? b, info = scene.places.get(here.id);
  const all = [...members].flatMap(([id, agents]) => (same({ id }, here) ? agents : [])), who = all.toSorted((x, y) => urgency(x) - urgency(y));
  const task = r?.kind === 'task' ? state.tasks.find((t) => t.project === project && t.prefix === r.prefix) : undefined, main = b.id === headquarters;
  const then = (act: () => void) => () => { close(); act(); };
  const later = all.filter((a) => a.mood === 'planned').length, done = all.filter((a) => a.mood === 'done').length, work = all.filter((a) => a.role === 'worker').length;
  // A building can have many agents. Its rooms say how they stand, so here are only those that wait.
  const listed = r ? who : who.filter((a) => a.needs), desks = r && !r.archived ? r.desks : [], movable = desks.some((d) => !d.agent);
  const parts = r ? [] : houses.flatMap((x) => x.rooms.filter((y) => y.kind !== 'hall'));
  const rooms = parts.filter((x) => firstOf(x.id) === x.id).map((x) => ({ x, says: total(parts.filter((y) => same(x, y)), frame) })).sort((a, b) => Number(!a.says) - Number(!b.says));
  return (
    <Dialog title={here.name} onClose={close}>
      <div className="row">
        {r && <button className="link" onClick={() => open(building(b.id))}>{icons.back}{b.name}</button>}
        <small>{r ? r.prefix || (main ? 'For all projects' : 'For the whole project') : main ? 'For all projects' : 'Project'}</small>
        <span className="spring" />
        {work > 0 && <TaskProgress done={done} total={work} />}
      </div>
      {here.archived && <p className="why">Nothing is open here any more. The place is kept until you clear it under “Customise”.</p>}
      {info?.objective && <p>{info.objective}</p>}
      <Split sessions={who.flatMap((a) => (r?.kind === 'office' || a.role === 'worker' ? state.sessions.get(a.key)?.session ?? [] : []))} />
      {later > 0 && <p className="why">{later} not started</p>}
      {!r && !main && project && <Story project={project} all={everyone} row />}
      <div className="buttons small">
        {!inside && <button onClick={() => go(r ? room(r.id) : building(b.id))}>{icons.map}Jump there</button>}
        {here.archived || main ? null : task ? <>
          <span onClick={close}><AddSubtask project={name} name={task.name} /></span>
          <button onClick={then(() => acts.launch({ project, task: task.name }))}>{icons.addAgent}Add an agent</button>
          {who.length > 0 && <button onClick={then(() => acts.write([taskTarget(name, task.name)]))}>{icons.write}Write to everyone</button>}
          <button onClick={then(() => acts.task({ project, name: task.name }))}>{icons.more}Edit task</button>
        </> : <>
          <button onClick={then(() => acts.launch({ project }))}>{icons.addAgent}New agent</button>
          <button onClick={then(() => acts.task({ project }))}>{icons.plus}New task</button>
          {everyone.length > 0 && <button onClick={then(() => acts.write([`project:${name}`]))}>{icons.write}Write to everyone</button>}
        </>}
        <button onClick={edit}>{icons.settings}Customise</button>
      </div>
      <ul className="destinations">
        {listed.map((a) => (
          <li key={a.key}><button onClick={() => open(agent(a.key))}><i className={`dot ${a.mood}`} />
            <span><strong>{label(a)}</strong><small className={`status ${a.mood}`}>{details(a)}</small>{(a.line || a.goal) && <small>{a.line || a.goal}</small>}</span>
          </button>{movable && desks.some((d) => d.agent === a.key) && <button aria-label={`Move ${label(a)} to another desk`} title="Give it another desk in this room" onClick={() => seat(a.key)}>Move</button>}<button aria-label={`Jump to ${label(a)}`} onClick={() => go(agent(a.key))}>Jump</button></li>
        ))}
        {rooms.map(({ x, says }) => (
          <li key={x.id}><button onClick={() => open(room(x.id))}>{icons.frame}
            <span><strong>{x.name}</strong><small>{[x.prefix, x.archived ? 'Archived' : says || 'Nobody there'].filter(Boolean).join(' · ')}</small></span>
          </button><button aria-label={`Jump to ${x.name}`} onClick={() => go(room(x.id))}>Jump</button></li>
        ))}
      </ul>
    </Dialog>
  );
}

/** Where the character is. Moves without React, and only asks as long as something moves. */
function Me({ engine, r, settled }: { engine: Engine; r: number; settled: Viewpoint | undefined }) {
  const dot = useRef<SVGCircleElement>(null);
  useEffect(() => {
    let timer: number | undefined, last = '';
    const look = () => {
      const { at } = engine.view(), now = `${at.x} ${at.y}`;
      dot.current?.setAttribute('cx', `${at.x}`);
      dot.current?.setAttribute('cy', `${at.y}`);
      timer = now === last ? undefined : window.setTimeout(look, 120);
      last = now;
    };
    const wake = () => { timer ??= window.setTimeout(look, 120); };
    look();
    for (const e of ['keydown', 'pointerup']) addEventListener(e, wake);
    return () => { clearTimeout(timer); for (const e of ['keydown', 'pointerup']) removeEventListener(e, wake); };
  }, [engine, settled]);
  return <circle ref={dot} r={r} strokeWidth={r * 0.4} />;
}

/** All buildings from above. `scene`: those where somebody waits stand out. `names`: with their names, unless they are so many that these would cover each other. */
export function MiniMap({ world, scene, go, names = false, children }: { world: World; scene?: Scene; go?: Go; names?: boolean; children?: (scale: number) => ReactNode }) {
  const all = world.buildings.map((b) => b.plot), x = Math.min(...all.map((p) => p.x)), y = Math.min(...all.map((p) => p.y));
  const w = Math.max(...all.map((p) => p.x + p.w)) - x, h = Math.max(...all.map((p) => p.y + p.h)) - y, scale = Math.max(w, h * 1.3) / 120;
  return (
    <svg className={`mini-map ${names ? 'large' : ''}`} viewBox={`${x} ${y} ${w} ${h}`} role="img" aria-label={`Buildings: ${world.buildings.map((b) => b.name).join(', ')}`}>
      {world.buildings.map((b) => (
        <g key={b.id} className={scene?.places.get(b.id)?.issues.length ? 'pending' : b.archived ? 'archived' : b.id === headquarters ? 'main' : ''} {...(go ? { onClick: () => go(building(b.id)) } : {})}>
          <title>{b.name}</title>{(b.roofs ?? [b.rect]).map((r, i) => <rect key={i} x={r.x} y={r.y} width={r.w} height={r.h} rx={scale} />)}
          {names && world.buildings.length <= 12 && <text x={b.rect.x + b.rect.w / 2} y={b.rect.y - scale * 1.2} fontSize={scale * 4}>{b.name}</text>}
        </g>
      ))}
      {children?.(scale)}
    </svg>
  );
}

interface Props {
  bar: HTMLElement | null; engine: Engine; world: World; frame: Frame; view?: Viewpoint; near: string | null; where: Where;
  place: string | null; show: (id: string | null) => void; focus: () => void;
}

export function Controls({ bar, engine, world, frame, view, near, where, place, show, focus }: Props) {
  const { open } = useActs(), { scene, state } = frame, touch = useMedia('(hover: none)');
  const [box, setBox] = useState<'search' | 'needs' | 'help' | 'settings' | null>(null), [mover, setMover] = useState<string | null>(null);
  const needs = useMemo(() => [...scene.agents.values()].filter((a) => a.needs).sort((a, b) => urgency(a) - urgency(b)), [scene]);
  const close = () => { show(null); setBox(null); setMover(null); focus(); };
  const go: Go = (target, { walk = false, level } = {}) => {
    close();
    if (walk && engine.goTo(target, 'walk')) return;
    // One that has given up its desk can still be talked to.
    if (!jump(engine, target, where.level, level) && target.kind === 'agent') open(target.key, 'conversation', true);
  };
  const look: Open = (target) => {
    if (target.kind === 'agent') { close(); open(target.key, 'conversation', true); }
    else if (target.kind !== 'point') { setBox(null); show(target.id); }
  };
  const next = () => {
    const a = needs[(needs.findIndex((a) => a.key === near) + 1) % needs.length];
    if (a) go(agent(a.key));
  };
  const here = world.buildings.find((b) => b.id === where.building), inside = here?.rooms.find((r) => r.id === where.room && r.kind !== 'hall');
  const who = near ? scene.agents.get(near) : undefined, about = inside ? room(inside.id) : here && building(here.id);
  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.repeat || e.metaKey || e.altKey || e.ctrlKey || occupied()) return;
      const key = e.key.toLowerCase();
      if (key === '/') setBox('search');
      else if (key === '?') setBox('help');
      else if (key === 'n') next();
      // At a desk, the engine says who sits there.
      else if (key === 'e' && !who && about) look(about);
      else if (/^[1-4]$/.test(key)) engine.setLevel(levels[Number(key) - 1]!);
      else return;
      e.preventDefault();
    };
    addEventListener('keydown', keys);
    return () => removeEventListener('keydown', keys);
  });
  const chosen = place ? world.buildings.find((b) => b.id === firstOf(place) || b.rooms.some((r) => r.id === place)) : undefined;
  const houses = (b: Building) => world.buildings.filter((x) => same(x, b)), sign = here && houses(here)[0]!.name;
  return <>
    <div className="campus-hud">
      <nav className="trail" aria-label="Where you are">
        <button onClick={() => go({ kind: 'point', at: world.spawn }, { level: 'campus' })} title="See the whole campus">Campus</button>
        {here && <><i>›</i><button title={here.name} onClick={() => go(building(here.id))}>{sign}</button></>}
        {inside && <><i>›</i><button title={inside.name} onClick={() => go(room(inside.id))}>{inside.name}</button></>}
        {who && <><i>›</i><button title={who.name} onClick={() => go(agent(who.key), { level: 'desk' })}>{who.code || who.name}</button></>}
        {about && <IconButton label={`About ${inside?.name ?? sign}`} onClick={() => look(about)}>{icons.info}</IconButton>}
      </nav>
      <MiniMap world={world} scene={scene} go={go}>{(scale) => <Me engine={engine} r={scale * 4} settled={view} />}</MiniMap>
      <div className="segments" role="group" aria-label="Zoom">
        {levels.map((level, i) => <button key={level} title={`${title(level)} (${i + 1})`} aria-pressed={where.level === level} onClick={() => { engine.setLevel(level); focus(); }}>{title(level)}</button>)}
      </div>
      <div role="status" className="campus-hint">
        {who ? <button title={details(who)} className={who.needs ? 'urgent' : ''} onClick={() => look(agent(who.key))}><kbd>E</kbd><span>{state.planned.has(who.key) ? 'Open' : 'Talk to'} {who.code || who.name}</span><small className={`status ${who.mood}`}>{who.status}</small></button>
          : about ? <button onClick={() => look(about)}><kbd>E</kbd><span>About {inside?.name ?? sign}</span></button>
          : <button onClick={() => setBox('help')}>{touch ? 'Tap a place to walk there' : <><kbd>W A S D</kbd><span>Walk</span><kbd>?</kbd><span>All keys</span></>}</button>}
      </div>
    </div>
    {bar && createPortal(
      <div className="campus-actions">
        <button aria-label="Search campus" title="Find a project, task or agent (/)" onClick={() => setBox('search')}>{icons.search}<span>Search campus</span><kbd>/</kbd></button>
        {needs.length ? <>
          <button aria-label={`${needs.length} waiting for you`} className="urgent" title="Who waits for you" onClick={() => setBox('needs')}>{icons.warn}{needs.length}<span>need{needs.length === 1 ? 's' : ''} you</span></button>
          <IconButton label="Go to the next one that needs you (N)" onClick={next}>{icons.next}<kbd>N</kbd></IconButton>
        </> : <span className="quiet">{icons.check}Nothing needs you</span>}
        <IconButton label="Campus settings" onClick={() => setBox('settings')}>{icons.settings}</IconButton>
        <IconButton label="Campus keys" onClick={() => setBox('help')}>?</IconButton>
      </div>, bar)}
    {(box === 'search' || box === 'needs') && <Search world={world} frame={frame} needs={box === 'needs'} go={go} open={look} close={close} />}
    {box === 'help' && <Dialog title="Campus keys" onClose={close}>
      <ul className="keys">
        <li><span><kbd>W A S D</kbd> <kbd>← ↑ ↓ →</kbd></span>Walk. With Shift you run.</li>
        <li><span><kbd>E</kbd> <kbd>↵</kbd></span>Talk to the agent beside you, or see what goes on in the room.</li>
        <li><span><kbd>N</kbd></span>Go to the next agent that needs you.</li>
        <li><span><kbd>/</kbd></span>Find a project, task or agent, and jump or walk there.</li>
        <li><span><kbd>1</kbd> to <kbd>4</kbd></span>See the whole campus, a building, a room or a desk.</li>
        <li><span><kbd>G</kbd></span>Back to the cards, and here again.</li>
        <li><span><kbd>Esc</kbd></span>Close what is open.</li>
        <li><span><kbd>⌘K</kbd> <kbd>⌘B</kbd></span>Write a message. Hide or show the column.</li>
      </ul>
      <p className="why">Or click where you want to walk, or on an agent. Drag to look around, and scroll or pinch to zoom.</p>
    </Dialog>}
    {box === 'settings' && <Settings world={world} config={state.campus!} agents={scene.agents} mover={mover} first={place ?? inside?.id ?? here?.id ?? null} close={close} />}
    {!box && chosen && <Place key={place} b={chosen} houses={houses(chosen)} r={chosen.rooms.find((r) => r.id === place && r.kind !== 'hall')} inside={place === inside?.id || (!inside && !!here && same({ id: place! }, here))} frame={frame} go={go} open={look} close={close} edit={() => setBox('settings')} seat={(key) => { setMover(key); setBox('settings'); }} />}
  </>;
}
