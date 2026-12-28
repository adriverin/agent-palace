// What the user can change about the campus. The daemon makes each change, so that all pages see it.
import { useMemo, useState, type ReactNode } from 'react';
import type { AgentView } from '@acc/campus/scene';
import { firstOf, freePlots, freeSlots, headquarters, maxName, motifs, styles, landmarks, type CampusConfig, type CampusEdit, type Desk, type Rect, type Room, type World } from '@acc/campus/world';
import { hues } from '@acc/campus/engine/colours';
import { Problem, useAction } from './bits.tsx';
import { connection } from './connection.ts';
import { Dialog } from './dialogs.tsx';
import { Export, Import } from './campus-files.tsx';

/** How to take a change back: the same edits with the values from before. */
interface Undo { id: string; name: string; edits: CampusEdit[] }
/** Kept here, so that it is still there after a look at the cards. It lasts as long as the page. */
let steps: Undo[] = [];
type Page = 'Customise' | 'Export' | 'Import';
const pages: Page[] = ['Customise', 'Export', 'Import'];
const say = (s: string) => s[0]!.toUpperCase() + s.slice(1).replaceAll('-', ' ');

type Agents = ReadonlyMap<string, AgentView>;

export function Settings({ world, config, agents, first, mover, close }: {
  world: World; config: CampusConfig; agents: Agents; /** The place to begin with. */ first: string | null; /** Only this agent is to get another desk there. */ mover: string | null; close: () => void;
}) {
  const [page, choose] = useState<Page>('Customise'), [id, setId] = useState(first), [moving, setMoving] = useState(mover), [undo, setUndo] = useState(steps);
  const keep = (now: Undo[]) => setUndo(steps = now);
  const places = world.buildings.flatMap((b) => [b, ...b.rooms.filter((r) => r.kind !== 'hall')]);
  const place = places.find((p) => p.id === id) ?? places.find((p) => 'project' in p && p.id !== headquarters) ?? places[0]!;
  const { run, error, busy, setError } = useAction(), last = undo.at(-1);
  const edit = (edits: CampusEdit[], back?: CampusEdit[], name = place.name) => void run(async () => {
    await connection.call('campus_edit', { edits });
    // Nothing brings back what was cleared, nor what was changed about it before.
    keep(back ? [...undo, { id: place.id, name, edits: back }] : undo.filter((u) => u.id !== place.id));
  });
  const takeBack = (u: Undo) => void run(async () => {
    let refused = '';
    await connection.call('campus_edit', { edits: u.edits }).catch((e: Error & { code?: string }) => {
      // Somebody else may be there by now, for example. The steps before this one can still be possible.
      if (e.code !== 'not_possible') throw e;
      refused = e.message;
    });
    keep(undo.slice(0, -1));
    if (refused) throw new Error(`The change to ${u.name} cannot be undone any more. ${refused}`);
  });
  return (
    <Dialog title="Campus settings" onClose={close}>
      <div className="segments campus-pages" role="group" aria-label="Campus settings">
        {pages.map((p) => <button key={p} disabled={busy} aria-pressed={page === p} onClick={() => { choose(p); setError(''); }}>{p}</button>)}
      </div>
      {page === 'Export' ? <Export world={world} /> : page === 'Import' ? <Import close={close} /> : <>
        <label>Building or room
          <select value={place.id} disabled={busy} onChange={(e) => { setId(e.target.value); setMoving(null); setError(''); }}>
            {world.buildings.map((b) => <optgroup key={b.id} label={b.name}>
              <option value={b.id}>{b.name}{b.archived ? ' (archived)' : ''}</option>
              {b.rooms.filter((r) => r.kind !== 'hall').map((r) => <option key={r.id} value={r.id}>{b.name} › {r.name}{r.archived ? ' (archived)' : ''}</option>)}
            </optgroup>)}
          </select>
        </label>
        {/* Another page or an undo can change it, too. Then the form starts again from what is true. */}
        <Customise key={JSON.stringify([config.buildings.find((b) => b.id === place.id), config.rooms.find((r) => r.id === place.id)])} world={world} config={config} agents={agents} id={place.id} mover={moving} edit={edit} busy={busy}>
          {last && <button type="button" disabled={busy} onClick={() => takeBack(last)}>Undo the change to {last.name}</button>}
        </Customise>
      </>}
      <Problem>{error}</Problem>
    </Dialog>
  );
}

/** Somewhere else for it to be. */
interface Move { key: string; label: string; /** Who is there now. */ who?: string; free: boolean; rects: Rect[]; to: CampusEdit; back: CampusEdit }
const directions = ['east', 'south-east', 'south', 'south-west', 'west', 'north-west', 'north', 'north-east'];
const centre = (r: Rect) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });

function movesOf(config: CampusConfig, world: World, id: string): Move[] {
  const b = config.buildings.find((x) => x.id === id), r = config.rooms.find((x) => x.id === id);
  if (id === headquarters || r?.kind === 'office') return [];
  const move = (free: boolean, label: string, rects: Rect[], to: CampusEdit, back = to): Move => ({ key: JSON.stringify(to), label, free, rects, to, back });
  const swap = (other: { id: string; name: string }, rects: Rect[]): Move => ({ ...move(false, `Swap with ${other.name}`, rects, { type: 'swap', id, with: other.id }), who: other.name });
  if (b) {
    const main = centre(world.buildings.find((x) => x.id === headquarters)?.rect ?? { x: 0, y: 0, w: 0, h: 0 });
    return [
      ...freePlots(config).map(({ plot, rect, ring }) => {
        const at = centre(rect), turn = Math.round(Math.atan2(at.y - main.y, at.x - main.x) / (Math.PI / 4));
        return move(true, `Free land in the ${directions[(turn + 8) % 8]}, ${ring} ${ring === 1 ? 'plot' : 'plots'} from the headquarters`, [rect], { type: 'move', id, plot }, { type: 'move', id, plot: b.plot });
      }),
      ...world.buildings.filter((x) => x.id !== headquarters && x.id !== id).map((x) => swap(x, x.roofs ?? [x.rect])),
    ];
  }
  if (!r) return [];
  return [
    ...freeSlots(config, id).map(({ slot, rect, desks }) => move(true, `Free room with ${desks} ${desks === 1 ? 'desk' : 'desks'}`, [rect], { type: 'move_room', id, slot }, { type: 'move_room', id, slot: r.parts[0]!.slot })),
    ...(world.buildings.find((x) => x.id === r.building)?.rooms ?? []).filter((x) => x.kind === 'task' && x.id !== id).map((x) => swap(x, x.parts)),
  ];
}

/** The free desks of a room, or of its part in this house. Row 1 is the one at the back. */
function desksOf(room: Room, agent: string, now: Desk): Move[] {
  const rows = [...new Set(room.desks.map((d) => d.at.y))].sort((a, b) => a - b);
  return rows.flatMap((y, i) => room.desks.filter((d) => d.at.y === y).sort((a, b) => a.at.x - b.at.x).flatMap((d, n): Move[] =>
    d.agent ? [] : [{ key: d.id, label: `Row ${i + 1}, desk ${n + 1} from the left`, free: true, rects: [table(d)], to: { type: 'seat', agent, desk: d.id }, back: { type: 'seat', agent, desk: now.id } }]));
}
const table = (d: Desk): Rect => ({ ...d.at, w: 2, h: 1 });

/** Something that stays where it is, to find one's way by. */
interface Fixed { kind: 'main' | 'floor' | 'taken'; label: string; rects: Rect[] }

/** The land or the floor plan from above: press where it should go. The list above it says the same in words. */
function Plan({ here, fixed, moves, chosen, onChoose }: { here: Rect[]; fixed: Fixed[]; moves: Move[]; chosen: string; onChoose: (key: string) => void }) {
  const all = [...here, ...[...fixed, ...moves].flatMap((m) => m.rects)], x = Math.min(...all.map((r) => r.x)), y = Math.min(...all.map((r) => r.y));
  const w = Math.max(...all.map((r) => r.x + r.w)) - x, h = Math.max(...all.map((r) => r.y + r.h)) - y, gap = Math.max(w, h * 2) / 90;
  const draw = (rects: Rect[], round = gap / 4) => rects.map((r, i) => <rect key={i} x={r.x} y={r.y} width={r.w} height={r.h} rx={round} />);
  // Many names would cover each other. Then only the chosen one is written, and the others show when one points at them.
  const few = moves.filter((m) => m.who).length <= 12;
  const name = (rects: Rect[], text: string) => <text x={(Math.min(...rects.map((r) => r.x)) + Math.max(...rects.map((r) => r.x + r.w))) / 2} y={Math.max(...rects.map((r) => r.y + r.h)) + gap * 2.2} fontSize={gap * 1.9}>{text}</text>;
  return (
    <svg className="campus-plan" viewBox={`${x - gap} ${y - gap} ${w + 2 * gap} ${h + 4 * gap}`} aria-hidden="true">
      {fixed.filter((f) => f.kind !== 'main').map((f, i) => <g key={i} className={f.kind}><title>{f.label}</title>{draw(f.rects)}</g>)}
      {moves.map((m) => <g key={m.key} className={`${m.free ? 'free' : ''} ${m.key === chosen ? 'chosen' : ''}`} onClick={() => onChoose(m.key === chosen ? '' : m.key)}><title>{m.label}</title>{draw(m.rects, m.free ? gap : undefined)}{m.who && (few || m.key === chosen) && name(m.rects, m.who)}</g>)}
      {fixed.filter((f) => f.kind === 'main').map((f) => <g key={f.label} className="main"><title>{f.label}</title>{draw(f.rects)}{name(f.rects, f.label)}</g>)}
      <g className="here"><title>Where it is now</title>{draw(here)}</g>
    </svg>
  );
}

function Customise({ config, world, agents, id, mover, edit, busy, children }: { config: CampusConfig; world: World; agents: Agents; id: string; mover: string | null; busy: boolean; edit: (edits: CampusEdit[], back?: CampusEdit[], name?: string) => void; /** The way back from the last change. */ children: ReactNode }) {
  const b = config.buildings.find((x) => x.id === id), r = config.rooms.find((x) => x.id === id), current = (b ?? r)!;
  const [name, rename] = useState(current.label ?? ''), [hue, colour] = useState(current.hue);
  const [style, design] = useState(b?.style ?? r!.motif), [landmark, change] = useState(b?.landmark ?? '');
  const [move, choose] = useState(''), [clear, ask] = useState(false);
  const moves = useMemo(() => movesOf(config, world, id), [config, world, id]), to = moves.find((m) => m.key === move);
  const hq = world.buildings.find((x) => x.id === headquarters);
  const at = b ? world.buildings.find((x) => x.id === id) : undefined, here = at ? at.roofs ?? [at.rect] : world.buildings.flatMap((x) => x.rooms).find((x) => x.id === id)?.parts ?? [];
  // Somebody can also move to the part of the room in another house of the project.
  const [who, seat] = useState(mover ?? ''), [desk, give] = useState('');
  const room = r && world.buildings.flatMap((x) => x.rooms).find((x) => x.id === id), chambers = r ? world.buildings.flatMap((x) => x.rooms).filter((x) => firstOf(x.id) === firstOf(id)) : [];
  const seated = chambers.flatMap((x) => x.desks).filter((d) => d.agent && agents.has(d.agent)), now = seated.find((d) => d.agent === who);
  const desks = room && now ? desksOf(room, who, now) : [], next = desks.find((m) => m.key === desk), title = (key: string) => { const a = agents.get(key); return a ? [a.code, a.name].filter(Boolean).join(' · ') : ''; };

  const edits: CampusEdit[] = [], back: CampusEdit[] = [];
  const pair = (after: CampusEdit, before: CampusEdit) => { edits.push(after); back.unshift(before); };
  if (name.trim() !== (current.label ?? '')) pair({ type: 'rename', id, name: name.trim() }, { type: 'rename', id, name: current.label ?? '' });
  if (hue !== current.hue) pair({ type: 'recolour', id, hue }, { type: 'recolour', id, hue: current.hue });
  if (b && style !== b.style) pair({ type: 'style', id, style }, { type: 'style', id, style: b.style });
  if (r && style !== r.motif) pair({ type: 'motif', id, motif: style }, { type: 'motif', id, motif: r.motif });
  if (b && landmark !== b.landmark) pair({ type: 'landmark', id, landmark }, { type: 'landmark', id, landmark: b.landmark });
  if (to) pair(to.to, to.back);
  const more = edits.length;
  if (next) pair(next.to, next.back);
  const option = (m: Move) => <option key={m.key} value={m.key}>{m.label}</option>, free = moves.filter((m) => m.free), others = moves.filter((m) => !m.free);
  return (
    <form className="campus-change" onSubmit={(e) => { e.preventDefault(); if (edits.length && !busy) edit(edits, back, more ? undefined : agents.get(who)?.name); }}>
      {!mover && <><label>Name on the sign<input type="text" maxLength={maxName} placeholder={id === headquarters ? 'Headquarters' : b?.project || r?.name || 'Office'} value={name} onChange={(e) => rename(e.target.value)} />
        <small>Only on the campus. The {b ? 'project' : 'task'} keeps its own name.</small>
      </label>
      <fieldset className="chips colours"><legend>Colour</legend>
        {hues.map((c, i) => <button key={i} type="button" aria-label={`Colour ${i + 1}`} aria-pressed={i === hue} onClick={() => colour(i)}><svg width="22" height="22" aria-hidden="true"><circle cx="11" cy="11" r="11" fill={`#${c.toString(16).padStart(6, '0')}`} /></svg></button>)}
      </fieldset>
      <div className="row">
        {r?.kind !== 'office' && <label>{b ? 'Style' : 'Furniture'}<select value={style} onChange={(e) => design(e.target.value)}>
          {(b ? styles : motifs).map((s) => <option key={s} value={s}>{say(s)}</option>)}
        </select></label>}
        {b && id !== headquarters && <label>Landmark<select value={landmark} onChange={(e) => change(e.target.value)}>
          {landmarks.map((s) => <option key={s} value={s}>{say(s)}</option>)}
        </select></label>}
      </div>
      {moves.length > 0 && <>
        <label>Place<select value={move} onChange={(e) => choose(e.target.value)}>
          <option value="">Where it is now</option>
          {free.length > 0 && <optgroup label="Free">{free.map(option)}</optgroup>}
          {others.length > 0 && <optgroup label="Change places">{others.map(option)}</optgroup>}
        </select></label>
        <Plan here={here} fixed={b && hq ? [{ kind: 'main', label: 'Headquarters', rects: hq.roofs ?? [hq.rect] }] : []} moves={moves} chosen={move} onChoose={choose} />
      </>}</>}
      {room && seated.length > 0 && room.desks.some((d) => !d.agent) && <>
        <div className="row">
          <label>Another desk for<select value={who} onChange={(e) => { seat(e.target.value); give(''); }}>
            <option value="">Nobody</option>
            {seated.map((d) => <option key={d.id} value={d.agent!}>{title(d.agent!)}</option>)}
          </select></label>
          {now && <label>Desk<select value={next ? desk : ''} onChange={(e) => give(e.target.value)}>
            <option value="">Where it is now</option>
            {desks.map(option)}
          </select></label>}
        </div>
        {now && <Plan here={room.desks.includes(now) ? [table(now)] : []} moves={desks} chosen={desk} onChoose={give}
          fixed={[{ kind: 'floor', label: room.name, rects: room.parts }, ...room.desks.flatMap((d): Fixed[] => (d.agent && d !== now ? [{ kind: 'taken', label: title(d.agent), rects: [table(d)] }] : []))]} />}
      </>}
      {clear && <p className="problem" role="alert">Its place will be free for something else, and what you changed about it is lost. This cannot be undone.</p>}
      <div className="buttons end">
        {!clear && children}<span className="spring" />
        {current.archived && r?.kind !== 'office' && <button type="button" disabled={busy} onClick={() => (clear ? edit([{ type: 'clear', id }]) : ask(true))}>{clear ? 'Really clear it' : 'Clear this place'}</button>}
        {clear ? <button type="button" onClick={() => ask(false)}>Keep it</button> : <button className="primary" disabled={busy || !edits.length}>Apply</button>}
      </div>
    </form>
  );
}
