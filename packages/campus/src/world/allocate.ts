// Gives a place to what has none. This is the only thing that gives places, and it never moves what has one.
//
// Everything that has to be decided in some order is decided in the order of `createdAt`, then by name,
// so that it does not matter in which order things are listed.
import { landmarks, hues, mainLandmark, motifs, styles } from './catalogue.ts';
import { hash } from './chance.ts';
import { configFormat, type BuildingPlace, type CampusConfig, type DeskPlace, type Entities, type FreeSlot, type RoomPart, type RoomPlace } from './config.ts';
import { apart, freePlots, middle, plotRect } from './land.ts';
import { planOf, type Plan } from './plan.ts';
import { buildingId, firstOf, headquarters, officeId, roomId, type Point } from './types.ts';

export const emptyConfig = (seed: string): CampusConfig => ({ format: configFormat, seed, buildings: [], rooms: [], desks: [] });

/** The same in every place: `localeCompare` would go by the language of the computer. */
export const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
export const deskId = (room: string, part: number, spot: number) => `d:${room.slice(2)}#${part}.${spot}`;
export const planFor = (b: Pick<BuildingPlace, 'id' | 'dice'>): Plan => planOf(b.dice, b.id === headquarters);
const isFirst = (id: string) => firstOf(id) === id;

/** A config that is being worked on. */
export class Draft {
  readonly seed: string;
  readonly buildings: Map<string, BuildingPlace>;
  readonly rooms: Map<string, RoomPlace>;
  desks: DeskPlace[];

  constructor(c: CampusConfig) {
    this.seed = c.seed;
    this.buildings = new Map(c.buildings.map((b) => [b.id, { ...b }]));
    this.rooms = new Map(c.rooms.map((r) => [r.id, { ...r, parts: [...r.parts] }]));
    this.desks = c.desks.map((d) => ({ ...d }));
  }
  done(): CampusConfig {
    const byId = (a: { id: string }, b: { id: string }) => byText(a.id, b.id);
    return { format: configFormat, seed: this.seed, buildings: [...this.buildings.values()].sort(byId), rooms: [...this.rooms.values()].sort(byId), desks: this.desks.toSorted((a, b) => byText(a.room, b.room) || a.part - b.part || a.spot - b.spot) };
  }

  // --- buildings --------------------------------------------------------

  /** The first and any further houses of a project, in order. */
  houses(id: string): BuildingPlace[] {
    const all: BuildingPlace[] = [];
    for (let n = 1, b = this.buildings.get(id); b; b = this.buildings.get(`${id}\n${++n}`)) all.push(b);
    return all;
  }
  /** On the free plot nearest to the middle, or nearest to the first house. */
  build(id: string, project: string, archived = false): BuildingPlace {
    const all = [...this.buildings.values()], first = this.buildings.get(firstOf(id)), free = id === headquarters ? [] : freePlots({ seed: this.seed, buildings: all });
    const plot = id === headquarters ? middle : (first ? free.toSorted((a, b) => apart(a.plot, first.plot) - apart(b.plot, first.plot) || a.ring - b.ring)[0]! : free[0]!).plot;
    const near = all.filter((b) => apart(b.plot, plot) === 1), about = all.filter((b) => apart(b.plot, plot) <= 2);
    /** What the neighbours do not have, and of that what is seen least, by the count in `among`. Chance decides between equals. */
    const other = <T extends string | number>(choices: readonly T[], of: (b: BuildingPlace) => T, among: BuildingPlace[]): T => {
      const rank = (c: T) => (near.some((b) => of(b) === c) ? 1000 : 0) + among.filter((b) => of(b) === c).length;
      return choices.map((c) => ({ c, rank: rank(c), roll: hash(this.seed, id, c) })).sort((a, b) => a.rank - b.rank || a.roll - b.roll)[0]!.c;
    };
    let dice = hash(this.seed, 'building', id);
    // Not the outline of a neighbour either.
    for (let n = 1; n < 12 && near.some((b) => planFor(b).shape === planOf(dice, id === headquarters).shape); n++) dice = hash(this.seed, 'building', id, n);
    const b: BuildingPlace = {
      id, project, plot, dice, style: id === headquarters ? 'marble' : other(styles, (b) => b.style, about), hue: other(Array.from({ length: hues }, (_, i) => i), (b) => b.hue, about),
      landmark: id === headquarters ? mainLandmark : first ? first.landmark : other(landmarks, (b) => b.landmark, all), archived,
    };
    // A second house is known by the colours of the first.
    if (first) Object.assign(b, { style: first.style, hue: first.hue, landmark: near.some((n) => n.landmark === first.landmark) ? other(landmarks, (x) => x.landmark, all) : first.landmark });
    this.buildings.set(id, b);
    return b;
  }

  // --- rooms ------------------------------------------------------------

  private slotsTaken(building: string): Set<number> {
    const all = new Set([...this.rooms.values()].filter((r) => r.building === building).flatMap((r) => r.parts.map((p) => p.slot)));
    // The first is kept for the office. Second houses have none.
    if (isFirst(building)) all.add(0);
    return all;
  }
  freeSlots(b: BuildingPlace): number[] {
    const taken = this.slotsTaken(b.id);
    return planFor(b).slots.flatMap((_, i) => (taken.has(i) ? [] : [i]));
  }
  addRoom(b: BuildingPlace, r: Pick<RoomPlace, 'id' | 'kind' | 'prefix' | 'name' | 'archived'>, slot: number): RoomPlace {
    const dice = hash(this.seed, 'room', r.id), others = [...this.rooms.values()].filter((o) => o.building === b.id), first = this.rooms.get(firstOf(r.id));
    const other = <T extends string | number>(choices: readonly T[], of: (o: RoomPlace) => T, not?: T): T =>
      choices.map((c) => ({ c, n: others.filter((o) => of(o) === c).length + (c === not ? 100 : 0), roll: hash(dice, c) })).sort((x, y) => x.n - y.n || x.roll - y.roll)[0]!.c;
    const room: RoomPlace = {
      ...r, building: b.id, parts: [{ slot, piece: 0 }], dice, motif: r.kind === 'office' ? 'bureau' : first?.motif ?? other(motifs, (o) => o.motif),
      hue: first?.hue ?? other(Array.from({ length: hues }, (_, i) => i), (o) => o.hue, b.hue), ...(first?.label ? { label: first.label } : {}),
    };
    this.rooms.set(r.id, room);
    return room;
  }
  /** Where there is space for one more room of this project. Builds another house if there is none. */
  private site(building: string): { b: BuildingPlace; slot: number } {
    const houses = this.houses(building);
    for (const b of houses) {
      const [slot] = this.freeSlots(b);
      if (slot !== undefined) return { b, slot };
    }
    const first = houses[0]!, b = this.build(`${building}\n${houses.length + 1}`, first.project, first.archived);
    return { b, slot: 0 };
  }
  needRoom(building: string, r: Pick<RoomPlace, 'id' | 'kind' | 'prefix' | 'name' | 'archived'>): RoomPlace {
    const { b, slot } = this.site(building);
    return this.addRoom(b, r, slot);
  }
  /** All rooms of a task: its first one, and those in further houses. */
  chambers(id: string): RoomPlace[] {
    const all: RoomPlace[] = [];
    for (let n = 1, r = this.rooms.get(id); r; r = this.rooms.get(`${id}\n${++n}`)) all.push(r);
    return all;
  }
  spotsOf(r: RoomPlace, p: RoomPart): number {
    return planFor(this.buildings.get(r.building)!).slots[p.slot]?.pieces[p.piece]?.spots.length ?? 0;
  }

  /** One annexe more, or another part of the building, as near as there is one. False if the building is full. */
  extend(r: RoomPlace): boolean {
    const b = this.buildings.get(r.building)!, { slots } = planFor(b);
    for (const { slot } of r.parts.filter((p) => !p.piece)) {
      const piece = r.parts.filter((p) => p.slot === slot).length;
      if (!slots[slot]!.pieces[piece]) continue;
      r.parts.push({ slot, piece });
      return true;
    }
    const door = (i: number): Point => slots[i]!.door[0]!, from = door(r.parts[0]!.slot), far = (i: number) => Math.abs(door(i).x - from.x) + Math.abs(door(i).y - from.y);
    const slot = this.freeSlots(b).sort((x, y) => far(x) - far(y) || x - y)[0];
    if (slot === undefined) return false;
    r.parts.push({ slot, piece: 0 });
    return true;
  }

  // --- desks ------------------------------------------------------------

  freeDesk(rooms: RoomPlace[]): Pick<DeskPlace, 'room' | 'part' | 'spot'> | null {
    for (const r of rooms) {
      const taken = new Set(this.desks.filter((d) => d.room === r.id).map((d) => `${d.part}.${d.spot}`));
      for (const [part, p] of r.parts.entries()) for (let spot = 0; spot < this.spotsOf(r, p); spot++) if (!taken.has(`${part}.${spot}`)) return { room: r.id, part, spot };
    }
    return null;
  }
  /** A desk in this room, which grows if it has to. */
  needDesk(id: string): Pick<DeskPlace, 'room' | 'part' | 'spot'> {
    for (;;) {
      const all = this.chambers(id), free = this.freeDesk(all);
      if (free) return free;
      if (all.some((r) => this.extend(r))) continue;
      const { kind, prefix, name, archived, building } = all[0]!;
      this.needRoom(firstOf(building), { id: `${id}\n${all.length + 1}`, kind, prefix, name, archived });
    }
  }
}

/** Gives a place to everything in `all` that has none, and frees the desks of agents that are gone. Gives back the same object if nothing changed. */
export function allocate(config: CampusConfig, all: Entities): CampusConfig {
  const c = new Draft(config), byAge = <T extends { createdAt: number }>(of: T[], name: (x: T) => string) => of.toSorted((a, b) => a.createdAt - b.createdAt || byText(name(a), name(b)));
  if (!c.buildings.has(headquarters)) c.build(headquarters, '');
  const projects = byAge(all.projects, (p) => p.name), there = new Set(projects.map((p) => buildingId(p.name)));
  for (const p of projects) if (!c.buildings.has(buildingId(p.name))) c.build(buildingId(p.name), p.name);
  for (const b of c.buildings.values()) {
    b.archived = b.id !== headquarters && !there.has(firstOf(b.id));
    const main = b.id === headquarters, office = officeId(main ? null : b.project);
    if (isFirst(b.id) && !c.rooms.has(office)) c.addRoom(b, { id: office, kind: 'office', prefix: '', name: 'Office', archived: false }, 0);
    // The headquarters have a wing on either side from the start.
    if (main && c.freeSlots(b)[0] === 1) c.rooms.get(office)!.parts.push({ slot: 1, piece: 0 });
  }

  // One whose project is not listed has no building to be in.
  const tasks = byAge(all.tasks.filter((t) => there.has(buildingId(t.project))), (t) => `${t.project}\n${t.prefix}`), work = new Map(tasks.map((t) => [roomId(t.project, t.prefix), t]));
  for (const [id, t] of work) if (!c.rooms.has(id)) c.needRoom(buildingId(t.project), { id, kind: 'task', prefix: t.prefix, name: t.name, archived: false });
  for (const r of c.rooms.values()) {
    const t = work.get(firstOf(r.id));
    if (r.kind === 'office') r.archived = c.buildings.get(r.building)!.archived;
    else if (!(r.archived = !t)) r.name = t!.name;
  }

  type Agent = Entities['agents'][number];
  const home = (a: Agent) => (a.project === null ? officeId(null) : a.prefix ? roomId(a.project, a.prefix) : officeId(a.project));
  const agents = new Map(byAge(all.agents, (a) => a.key).filter((a) => c.rooms.has(home(a))).map((a) => [a.key, a]));
  // Free: its agent is gone, or it belongs elsewhere now.
  const seated = new Set<string>();
  c.desks = c.desks.filter((d) => {
    const r = c.rooms.get(d.room), part = r?.parts[d.part];
    if (!part || d.spot >= c.spotsOf(r, part)) return false;
    if (d.agent === null) return true;
    const a = agents.get(d.agent);
    if (!a || home(a) !== firstOf(d.room) || seated.has(d.agent)) return false;
    if (a.away) d.away = true;
    else delete d.away;
    return seated.add(d.agent);
  });
  const waiting = [...agents.values()].filter((a) => !seated.has(a.key) && !a.away);
  /** Whoever has been away or done for longest gives way. */
  const giveWay = (id: string, of: (a: Agent) => boolean | undefined) => {
    const here = c.chambers(id).map((r) => r.id), age = (d: DeskPlace) => agents.get(d.agent!)!;
    const old = c.desks.filter((d) => d.agent !== null && here.includes(d.room) && of(age(d))).sort((x, y) => age(x).createdAt - age(y).createdAt || byText(x.agent!, y.agent!))[0];
    if (old) c.desks = c.desks.filter((d) => d !== old);
    return old;
  };
  for (const a of waiting.filter((a) => !a.done)) {
    const id = home(a);
    // The desk that came with an imported campus for just such a one.
    const kept = a.role && c.desks.find((d) => firstOf(d.room) === id && d.kept?.role === a.role);
    if (kept) c.desks = c.desks.filter((d) => d !== kept);
    // Nothing is built as long as there is another way.
    const desk = kept || c.freeDesk(c.chambers(id)) || giveWay(id, (o) => o.away) || giveWay(id, (o) => o.done) || c.needDesk(id);
    c.desks.push({ room: desk.room, part: desk.part, spot: desk.spot, agent: a.key });
  }
  // Nothing at all is built for those that are done. The latest come first.
  for (const a of waiting.filter((a) => a.done).reverse()) {
    const desk = c.freeDesk(c.chambers(home(a)));
    if (desk) c.desks.push({ ...desk, agent: a.key });
  }
  const next = c.done();
  return JSON.stringify(next) === JSON.stringify(config) ? config : next;
}

/** A session took the place of a planned agent, so it gets its desk. */
export function became(config: CampusConfig, from: string, to: string): CampusConfig {
  if (!config.desks.some((d) => d.agent === from)) return config;
  return { ...config, desks: config.desks.filter((d) => d.agent !== to).map((d) => (d.agent === from ? { ...d, agent: to } : d)) };
}

/** Where a room could move to, within its building. */
export function freeSlots(config: CampusConfig, room: string): FreeSlot[] {
  const c = new Draft(config), r = c.rooms.get(room), b = r && c.buildings.get(r.building);
  if (!b || r.kind === 'office') return [];
  const { x, y } = plotRect(config.seed, b.plot), by = (p: Point) => ({ x: p.x + x + 1, y: p.y + y });
  return c.freeSlots(b).map((slot) => {
    const { door, pieces: [first] } = planFor(b).slots[slot]!;
    return { slot, rect: { ...first!.rect, ...by(first!.rect) }, desks: first!.spots.length, door: by(door[0]!) };
  });
}

/** What is wrong with a config that somebody else made, in sentences. One that `allocate` made has nothing wrong with it. */
export function wellFormed(config: CampusConfig): string[] {
  const c = new Draft(config), wrong: string[] = [], slots = new Map<string, string>();
  for (const r of config.rooms) {
    const b = c.buildings.get(r.building), what = `The room “${r.name}”`;
    if (!b) { wrong.push(`${what} has no building.`); continue; }
    if (c.rooms.get(r.id) !== c.chambers(firstOf(r.id)).find((x) => x.id === r.id) || config.rooms.filter((o) => o.id === r.id).length > 1) wrong.push(`${what} is there twice, or a part of it is missing.`);
    if (!r.parts.length || r.parts.length > 99) wrong.push(`${what} has no place in its building.`);
    const mine = new Map<number, number>(), { slots: all } = planFor(b);
    for (const { slot, piece } of r.parts) {
      if (!all[slot]?.pieces[piece] || piece !== (mine.get(slot) ?? 0)) wrong.push(`${what} has a part that its building does not have.`);
      mine.set(slot, piece + 1);
    }
    for (const slot of mine.keys()) {
      const at = `${b.id}\n${slot}`;
      if (slots.has(at) && slots.get(at) !== r.id) wrong.push(`Two rooms are in the same place: “${r.name}” and “${c.rooms.get(slots.get(at)!)!.name}”.`);
      slots.set(at, r.id);
      if (!slot && isFirst(b.id) && r.kind !== 'office') wrong.push(`${what} is where the office should be.`);
    }
  }
  const desks = new Set<string>();
  for (const d of config.desks) {
    const r = c.rooms.get(d.room), p = r?.parts[d.part], at = deskId(d.room, d.part, d.spot);
    if (!r || !p || !c.buildings.has(r.building) || d.spot >= c.spotsOf(r, p)) wrong.push('Somebody sits at a desk that is not there.');
    else if (desks.has(at)) wrong.push('Two sit at the same desk.');
    desks.add(at);
  }
  return [...new Set(wrong)];
}
