// What the user can change about the campus. The daemon makes each change, so that all pages see it.
import { Fragment, useMemo, useState, type ReactNode } from 'react';
import type { AgentView } from '@acc/campus/scene';
import { freePlots, generate, landmarks, maxName, motifs, sceneries, styles, theMap, type Building, type BuildingPlace, type CampusConfig, type CampusEdit, type Desk, type Rect, type TownPlace, type World } from '@acc/campus/world';
import { hues } from '@acc/campus/engine/colours';
import { Problem, useAction } from './bits.tsx';
import { isOpen, label as nameOf } from './campus-lookup.ts';
import { connection } from './connection.ts';
import { Dialog } from './dialogs.tsx';
import { Export, Import } from './campus-files.tsx';
import { projectOf } from './model.ts';

/** How to take a change back: the same edits with the values from before. */
interface Undo { id: string; name: string; edits: CampusEdit[] }
/** Kept here, so that it is still there after a look at the cards. It lasts as long as the page. */
let steps: Undo[] = [];
type Page = 'Customise' | 'Export' | 'Import';
const pages: Page[] = ['Customise', 'Export', 'Import'];
const say = (s: string) => s[0]!.toUpperCase() + s.slice(1).replaceAll('-', ' ');
const send = (edits: CampusEdit[]) => connection.call('campus_edit', { edits });

/** Takes a town off the campus, or brings it back to where it was. */
export async function hideTown(t: TownPlace, off: boolean) {
  await send([{ type: off ? 'hide' : 'show', id: t.id }]);
  steps = off ? [...steps, { id: t.id, name: projectOf(t), edits: [{ type: 'show', id: t.id }] }] : steps.filter((u) => u.id !== t.id || u.edits[0]!.type !== 'show');
}

type Agents = ReadonlyMap<string, AgentView>;
type Place = TownPlace | BuildingPlace;
const isTown = (p: Place): p is TownPlace => 'project' in p;
const shown = (p: Place) => p.label ?? (isTown(p) ? projectOf(p) : p.name);
const byName = (a: Place, b: Place) => shown(a).localeCompare(shown(b), undefined, { sensitivity: 'base', numeric: true });

export function Settings({ config, agents, first, mover, close, onHidden }: {
  config: CampusConfig; agents: Agents; /** The place to begin with. */ first: string | null; /** Only this agent is to get another desk there. */ mover: string | null; close: () => void;
  /** This town is not on the campus any more. */
  onHidden: (id: string) => void;
}) {
  const [page, choose] = useState<Page>('Customise'), [moving, setMoving] = useState(mover), [undo, setUndo] = useState(steps);
  const keep = (now: Undo[]) => setUndo(steps = now);
  const towns = config.towns.filter(isOpen).sort(byName), hidden = config.towns.filter((t) => t.hidden && !t.closed).sort(byName);
  const of = (town: string) => config.buildings.filter((b) => b.town === town && !b.closed).sort((a, b) => Number(!!a.prefix) - Number(!!b.prefix) || byName(a, b));
  const places: Place[] = [...towns, ...of(theMap), ...towns.flatMap((t) => of(t.id))], [id, setId] = useState(first && first !== theMap ? first : places[0]?.id);
  // It stays here if it closes or is hidden meanwhile, with what was begun. Another one never takes its place without a word.
  const place = [...config.towns, ...config.buildings].find((p) => p.id === id) ?? places[0], gone = place && !places.includes(place) ? whyGone(place) : undefined;
  const { run, error, busy, setError } = useAction(), last = undo.at(-1);
  const edit = (edits: CampusEdit[], back: CampusEdit[], name = place && shown(place)) => run(async () => {
    await send(edits);
    keep([...undo, { id: place!.id, name: name ?? '', edits: back }]);
  });
  const takeBack = (u: Undo) => void run(async () => {
    let refused = '';
    await send(u.edits).catch((e: Error & { code?: string }) => {
      // Something else may be there by now, for example. The steps before this one can still be possible.
      if (e.code !== 'not_possible') throw e;
      refused = e.message;
    });
    keep(undo.slice(0, -1));
    if (refused) throw new Error(`The change to ${u.name} cannot be undone any more. ${refused}`);
  });
  const switchTo = (t: TownPlace, off: boolean) => void run(async () => { await hideTown(t, off); setUndo(steps); if (off) onHidden(t.id); });
  return (
    <Dialog title="Campus settings" onClose={close}>
      <div className="segments campus-pages" role="group" aria-label="Campus settings">
        {pages.map((p) => <button key={p} disabled={busy} aria-pressed={page === p} onClick={() => { choose(p); setError(''); }}>{p}</button>)}
      </div>
      {page === 'Export' ? <Export towns={towns} /> : page === 'Import' ? <Import close={close} /> : <>
        {place ? <>
          <label>Town or building
            <select value={place.id} disabled={busy} onChange={(e) => { setId(e.target.value); setMoving(null); setError(''); }}>
              {gone && <option value={place.id}>{config.towns.filter((t) => 'town' in place && t.id === place.town).map((t) => `${shown(t)} › `)}{shown(place)} ({place.closed ? 'closed' : 'hidden'})</option>}
              <optgroup label="On the map">{[...of(theMap), ...towns].map((p) => <option key={p.id} value={p.id}>{shown(p)}</option>)}</optgroup>
              {towns.map((t) => <optgroup key={t.id} label={shown(t)}>{of(t.id).map((b) => <option key={b.id} value={b.id}>{shown(t)} › {shown(b)}</option>)}</optgroup>)}
            </select>
          </label>
          {gone && <p className="campus-gone" role="alert">{gone} What you change here will show when it comes back.</p>}
          <Customise key={place.id} place={place} gone={!!gone} config={config} agents={agents} mover={moving} edit={edit} busy={busy} hide={isTown(place) && !gone ? () => switchTo(place, true) : undefined}>
            {last && <button type="button" disabled={busy} onClick={() => takeBack(last)}>Undo the change to {last.name}</button>}
          </Customise>
        </> : <p className="why">No town is on the campus.</p>}
        {hidden.length > 0 && <section className="campus-hidden" aria-label="Hidden from the campus">
          <h3>Hidden from the campus</h3>
          <ul>{hidden.map((t) => <li key={t.id}><span>{shown(t)}</span><button type="button" aria-label={`Show ${shown(t)}`} disabled={busy} onClick={() => switchTo(t, false)}>Show</button></li>)}</ul>
        </section>}
      </>}
      <Problem>{error}</Problem>
    </Dialog>
  );
}

/** Why one cannot see a place on the campus at the moment. */
const whyGone = (p: Place) => p.closed ? `The ${isTown(p) ? 'town' : 'building'} of “${isTown(p) ? projectOf(p) : p.name}” has closed, because nothing is open there any more.`
  : isTown(p) ? `“${projectOf(p)}” is hidden from the campus.` : `The town with “${p.name}” is hidden from the campus.`;

/** Somewhere else for it to be. */
interface Move { key: string; label: string; /** Who is there now. */ who?: string; free: boolean; rects: Rect[]; to: CampusEdit; back: CampusEdit }
const directions = ['east', 'south-east', 'south', 'south-west', 'west', 'north-west', 'north', 'north-east'];
const centre = (r: Rect) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });

/** For a town the free land on the map and the other towns, and for a building the same in its town. What stands in the middle stays there. */
function movesOf(config: CampusConfig, world: World, place: Place): Move[] {
  if (!place.plot || (!isTown(place) && !place.prefix)) return [];
  const { id, plot } = place, main = world.buildings.find((b) => b.kind !== 'task'), middle = main ? centre(main.plot) : { x: 0, y: 0 };
  const move = (free: boolean, label: string, rects: Rect[], to: CampusEdit, back = to): Move => ({ key: JSON.stringify(to), label, free, rects, to, back });
  const others = isTown(place) ? world.towns.map((t) => ({ id: t.id, name: t.name, rects: [t.plot] })) : world.buildings.filter((b) => b.kind === 'task').map((b) => ({ id: b.id, name: b.name, rects: b.roofs.length ? b.roofs : [b.rect] }));
  return [
    ...freePlots(config, world.place).map(({ plot: next, rect, ring, kept }) => {
      const at = centre(rect), turn = Math.round(Math.atan2(at.y - middle.y, at.x - middle.x) / (Math.PI / 4));
      return move(true, `Free land in the ${directions[(turn + 8) % 8]}, ${ring} ${ring === 1 ? 'plot' : 'plots'} from the middle${kept ? ', kept for one that is closed' : ''}`, [rect], { type: 'move', id, plot: next }, { type: 'move', id, plot });
    }),
    ...others.filter((x) => x.id !== id).map((x): Move => ({ ...move(false, `Swap with ${x.name}`, x.rects, { type: 'swap', id, with: x.id }), who: x.name })),
  ];
}

/** The free desks of a building. Row 1 is the one at the back. */
function desksOf({ desks }: Building, agent: string, now: Desk): Move[] {
  const rows = [...new Set(desks.map((d) => d.at.y))].sort((a, b) => a - b);
  return rows.flatMap((y, i) => desks.filter((d) => d.at.y === y).sort((a, b) => a.at.x - b.at.x).flatMap((d, n): Move[] =>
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
      {moves.map((m) => <g key={m.key} className={`${m.free ? 'free' : ''} ${m.key === chosen ? 'chosen' : ''}`} onClick={() => onChoose(m.key === chosen ? '' : m.key)}><title>{m.label}</title>{draw(m.rects, m.free ? gap : undefined)}</g>)}
      {fixed.filter((f) => f.kind === 'main').map((f) => <g key={f.label} className="main"><title>{f.label}</title>{draw(f.rects)}</g>)}
      <g className="here"><title>Where it is now</title>{draw(here)}</g>
      <g className="names">{fixed.filter((f) => f.kind === 'main').map((f) => <Fragment key={f.label}>{name(f.rects, f.label)}</Fragment>)}{moves.map((m) => m.who && (few || m.key === chosen) && <Fragment key={m.key}>{name(m.rects, m.who)}</Fragment>)}</g>
    </svg>
  );
}

/** What the user has changed and not applied. All else is shown as it is now, whoever changes it meanwhile. */
type Draft = Partial<Record<'name' | 'style' | 'landmark' | 'scenery' | 'motif' | 'move' | 'desk', string> & { hue: number }>;

function Customise({ config, place, gone, agents, mover, edit, busy, hide, children }: {
  config: CampusConfig; place: Place; /** It is not on the campus now, so it cannot get another place there. */ gone: boolean;
  agents: Agents; mover: string | null; busy: boolean; edit: (edits: CampusEdit[], back: CampusEdit[], name?: string) => Promise<boolean>;
  hide: (() => void) | undefined; /** The way back from the last change. */ children: ReactNode;
}) {
  const { id } = place, town = isTown(place) ? place : undefined, b = isTown(place) ? undefined : place, scope = b ? b.town : theMap;
  const [draft, setDraft] = useState<Draft>({}), change = (what: Draft) => setDraft((was) => ({ ...was, ...what }));
  const { name = place.label ?? '', hue = place.hue, style = place.style, landmark = town?.landmark ?? '', scenery = town?.scenery ?? '', motif = b?.motif ?? '', move = '', desk = '' } = draft;
  const world = useMemo(() => generate(config, scope), [config, scope]), moves = useMemo(() => (gone ? [] : movesOf(config, world, place)), [gone, config, world, place]);
  const to = moves.find((m) => m.key === move), choose = (move: string) => change({ move }), give = (desk: string) => change({ desk });
  const house = world.buildings.find((x) => x.id === id), main = world.buildings.find((x) => x.kind !== 'task');
  const land = town ? world.towns.filter((t) => t.id === id).map((t) => t.plot) : house ? house.roofs : [];
  const [who, seat] = useState(mover ?? '');
  const seated = house?.desks.filter((d) => d.agent && agents.has(d.agent)) ?? [], now = seated.find((d) => d.agent === who);
  const desks = house && now ? desksOf(house, who, now) : [], next = desks.find((m) => m.key === desk), title = (key: string) => { const a = agents.get(key); return a ? nameOf(a) : ''; };

  const edits: CampusEdit[] = [], back: CampusEdit[] = [];
  const pair = (after: CampusEdit, before: CampusEdit) => { edits.push(after); back.unshift(before); };
  if (name.trim() !== (place.label ?? '')) pair({ type: 'rename', id, name: name.trim() }, { type: 'rename', id, name: place.label ?? '' });
  if (hue !== place.hue) pair({ type: 'recolour', id, hue }, { type: 'recolour', id, hue: place.hue });
  if (style !== place.style) pair({ type: 'style', id, style }, { type: 'style', id, style: place.style });
  if (town && landmark !== town.landmark) pair({ type: 'landmark', id, landmark }, { type: 'landmark', id, landmark: town.landmark });
  if (town && scenery !== town.scenery) pair({ type: 'scenery', id, scenery }, { type: 'scenery', id, scenery: town.scenery });
  if (b && motif !== b.motif) pair({ type: 'motif', id, motif }, { type: 'motif', id, motif: b.motif });
  if (to) pair(to.to, to.back);
  const more = edits.length;
  if (next) pair(next.to, next.back);
  const option = (m: Move) => <option key={m.key} value={m.key}>{m.label}</option>, free = moves.filter((m) => m.free), others = moves.filter((m) => !m.free);
  const pick = (label: string, all: readonly string[], what: 'style' | 'landmark' | 'scenery' | 'motif', value: string) => <label>{label}<select value={value} onChange={(e) => change({ [what]: e.target.value })}>{all.map((s) => <option key={s} value={s}>{say(s)}</option>)}</select></label>;
  return (
    <form className="campus-change" onSubmit={(e) => { e.preventDefault(); if (edits.length && !busy) void edit(edits, back, more ? undefined : agents.get(who)?.name).then((done) => { if (done) setDraft({}); }); }}>
      {!mover && <><label>Name on the sign<input type="text" maxLength={maxName} placeholder={town ? projectOf(town) : b!.name} value={name} onChange={(e) => change({ name: e.target.value })} />
        <small>Only on the campus.{town ? ' The project keeps its own name.' : b!.prefix ? ' The task keeps its own name.' : ''}</small>
      </label>
      <fieldset className="chips colours"><legend>Colour</legend>
        {hues.map((c, i) => <button key={i} type="button" aria-label={`Colour ${i + 1}`} aria-pressed={i === hue} onClick={() => change({ hue: i })}><svg width="22" height="22" aria-hidden="true"><circle cx="11" cy="11" r="11" fill={`#${c.toString(16).padStart(6, '0')}`} /></svg></button>)}
      </fieldset>
      <div className="row">
        {pick('Style', styles, 'style', style)}
        {town ? <>{pick('Landmark', landmarks, 'landmark', landmark)}{pick('Scenery', sceneries, 'scenery', scenery)}</> : b!.prefix && pick('Furniture', motifs, 'motif', motif)}
      </div>
      {moves.length > 0 && <>
        <label>Place<select value={to ? move : ''} onChange={(e) => choose(e.target.value)}>
          <option value="">Where it is now</option>
          {free.length > 0 && <optgroup label="Free">{free.map(option)}</optgroup>}
          {others.length > 0 && <optgroup label="Change places">{others.map(option)}</optgroup>}
        </select></label>
        <Plan here={land} fixed={main ? [{ kind: 'main', label: main.name, rects: main.roofs.length ? main.roofs : [main.rect] }] : []} moves={moves} chosen={move} onChoose={choose} />
        {move && !to && <p className="why" role="status">The place that you chose is not free any more.</p>}
      </>}</>}
      {mover && !now && <p className="why" role="status">This agent has no desk here any more.</p>}
      {house && seated.length > 0 && house.desks.some((d) => !d.agent) && <>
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
        {now && desk && !next && <p className="why" role="status">The desk that you chose is not free any more.</p>}
        {now && <Plan here={[table(now)]} moves={desks} chosen={desk} onChoose={give}
          fixed={[{ kind: 'floor', label: house.name, rects: house.floors }, ...house.desks.flatMap((d): Fixed[] => (d.agent && d !== now ? [{ kind: 'taken', label: title(d.agent), rects: [table(d)] }] : []))]} />}
      </>}
      <div className="buttons end">
        {children}{hide && <button type="button" disabled={busy} title="You can bring it back at any time. The dashboard does not change." onClick={hide}>Hide from the campus</button>}<span className="spring" />
        <button className="primary" disabled={busy || !edits.length}>Apply</button>
      </div>
    </form>
  );
}
