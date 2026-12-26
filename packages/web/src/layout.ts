// Where cards go on the canvas. No React, so it can be tested.
export interface Point {
  x: number;
  y: number;
}
export interface Box extends Point {
  w: number;
  h: number;
}
export interface Spot {
  key: string;
  /** The task whose frame it is in, or '' for a card that lies on the canvas by itself. */
  group: string;
  /** Not a card, but the room for one in a task without agents. */
  empty?: boolean;
  /** The card that it comes after. It goes to the right of that. */
  after?: string;
}

/** Wide and low, as the text on it. The styles in `.board .tile` say the same. Places that are stored were given for this size. */
export const cardSize = { w: 336, h: 176 };
export const grid = 16;
const gap = 16, title = 48, between = 48;
/** Between two columns there is room for a line. */
const step = { x: cardSize.w + 48, y: cardSize.h + gap };

const boxAt = (p: Point): Box => ({ x: p.x, y: p.y, ...cardSize });
const overlap = (a: Box, b: Box, space = 0) => a.x < b.x + b.w + space && b.x < a.x + a.w + space && a.y < b.y + b.h + space && b.y < a.y + a.h + space;

/** The frame around the cards of one task. */
export function frame(cards: Point[]): Box {
  const x = Math.min(...cards.map((c) => c.x)) - gap, y = Math.min(...cards.map((c) => c.y)) - gap - title;
  return { x, y, w: Math.max(...cards.map((c) => c.x)) + cardSize.w + gap - x, h: Math.max(...cards.map((c) => c.y)) + cardSize.h + gap - y };
}

/** The smallest box around others. */
export function area(boxes: Box[]): Box {
  const x = Math.min(...boxes.map((b) => b.x)), y = Math.min(...boxes.map((b) => b.y));
  return { x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) - x, h: Math.max(...boxes.map((b) => b.y + b.h)) - y };
}

/** The card nearest to the middle of the view, or null if one can be seen already. */
export function nearestCard(cards: (Point & { key: string })[], view: Point & { zoom: number }, screen: { width: number; height: number }): string | null {
  const seen: Box = { x: -view.x / view.zoom, y: -view.y / view.zoom, w: screen.width / view.zoom, h: screen.height / view.zoom };
  // A thin edge of a card does not count.
  if (cards.some((c) => overlap(boxAt(c), seen, -cardSize.h / 4))) return null;
  const far = (c: Point) => Math.hypot(c.x + cardSize.w / 2 - seen.x - seen.w / 2, c.y + cardSize.h / 2 - seen.y - seen.h / 2);
  return cards.toSorted((a, b) => far(a) - far(b))[0]?.key ?? null;
}

/** How far the view may move: almost a screen beyond the cards on each side, but half a card of them always stays in it. */
export function roam(cards: Point[], zoom: number, screen: { width: number; height: number; /** What the message bar covers. */ foot: number }): [[number, number], [number, number]] {
  const all = area(cards.map(boxAt)), beyond = (size: number, card: number) => size - Math.min(size, card) / 2;
  const x = beyond(screen.width / zoom, cardSize.w), above = beyond((screen.height - screen.foot) / zoom, cardSize.h), below = beyond(screen.height / zoom, cardSize.h);
  return [[all.x - x, all.y - above], [all.x + all.w + x, all.y + all.h + below]];
}

/** How far one can zoom out: until everything fits, however much there is. `padding` is what stays free around it. */
export function smallest(cards: Point[], screen: { width: number; height: number; padding: { x: number; y: number } }): number {
  const all = frame(cards), fits = Math.min((screen.width - screen.padding.x) / all.w, (screen.height - screen.padding.y) / all.h);
  return Math.max(0.01, Math.min(0.2, fits));
}

/** What is in the way of a group: the frames of the other tasks and, for a task, the cards that lie by themselves. */
const obstacles = (group: string, all: (Spot & Point)[]): Box[] => [...Map.groupBy(all.filter((p) => p.group !== group), (p) => p.group)].flatMap(([g, cards]) => (g ? [frame(cards)] : cards.map(boxAt)));
/** Whether a card can be at `p`: it covers no card, and its frame, which grows with it, covers nothing else. */
const fits = (group: string, p: Point, own: Point[], others: Box[]) => !own.some((o) => overlap(boxAt(p), boxAt(o))) && !others.some((o) => overlap(group ? frame([...own, p]) : boxAt(p), o, gap));
/** The side of the screen-shaped area that a box fills. */
const reach = (w: number, h: number) => Math.max(w, h * 1.6);

/**
 * Gives every card a place. Saved places are kept, so nothing moves by itself.
 * A card without one goes to the first gap in its task's frame, or beside the card
 * that it comes after. A new task goes beside the others, or to its home if it has one.
 */
export function arrange(spots: Spot[], saved: ReadonlyMap<string, Point>, homes: ReadonlyMap<string, Point> = new Map()): Map<string, Point> {
  const placed: (Spot & Point)[] = [], waiting: Spot[] = [];
  const own = (group: string) => placed.filter((p) => p.group === group);
  for (const s of spots) {
    const p = saved.get(s.key);
    // Someone else may have taken its place while it was hidden.
    if (p && fits(s.group, p, own(s.group), obstacles(s.group, placed))) placed.push({ ...s, x: p.x, y: p.y });
    else waiting.push(s);
  }
  // Those that have a home first, before another one takes it.
  for (const [group, cards] of [...Map.groupBy(waiting, (s) => s.group)].sort(([a], [b]) => Number(homes.has(b)) - Number(homes.has(a)))) {
    if (own(group).length) {
      for (const c of cards) placed.push({ ...c, ...beneath(group, own(group), obstacles(group, placed), own(group).find((o) => o.key === c.after)) });
      continue;
    }
    const others = obstacles(group, placed), home = homes.get(group), block = rows(cards), size = group ? frame(block) : area(block.map(boxAt));
    // From the corner of the whole to its first card.
    const inset = { x: -size.x, y: -size.y }, there = home && { ...size, x: home.x - inset.x, y: home.y - inset.y };
    const at = there && !others.some((o) => overlap(there, o, gap)) ? there : beside(others, size);
    cards.forEach((c, i) => placed.push({ ...c, x: at.x + inset.x + block[i]!.x, y: at.y + inset.y + block[i]!.y }));
  }
  return new Map(placed.map(({ key, x, y }) => [key, { x, y }]));
}

/** Places for cards that start a group: in rows, or, if some come after others, from left to right in that order. */
function rows(cards: Spot[]): Point[] {
  const follows = (c: Spot) => cards.some((o) => o.key === c.after);
  if (!cards.some(follows)) {
    const columns = Math.min(3, Math.ceil(Math.sqrt(cards.length)));
    return cards.map((_, i) => ({ x: (i % columns) * step.x, y: Math.floor(i / columns) * step.y }));
  }
  const at = new Map<string, { column: number; row: number }>(), taken = new Set<string>();
  const put = (c: Spot, column: number, from: number) => {
    let row = from;
    while (taken.has(`${column} ${row}`)) row++;
    taken.add(`${column} ${row}`);
    at.set(c.key, { column, row });
    for (const next of cards) if (next.after === c.key && !at.has(next.key)) put(next, column + 1, row);
  };
  for (const c of cards) if (!follows(c)) put(c, 0, 0);
  for (const c of cards) if (!at.has(c.key)) put(c, 0, 0); // they come after each other
  return cards.map((c) => { const { column, row } = at.get(c.key)!; return { x: column * step.x, y: row * step.y }; });
}

/** A place for one more card of a group: beside the one it comes after, else a gap if there is one, else where the whole grows least. */
function beneath(group: string, own: Point[], others: Box[], after?: Point): Point {
  const x = Math.min(...own.map((o) => o.x)), y = Math.min(...own.map((o) => o.y)), wide = frame(own).w / step.x, high = frame(own).h / step.y;
  const all: (Point & { cost: number })[] = [];
  for (let row = -2; row <= high + 1; row++) for (let column = -2; column <= wide + 1; column++) {
    const p = { x: x + column * step.x, y: y + row * step.y }, f = frame([...own, p]);
    // Left of or above it, the line would run backwards.
    all.push({ ...p, cost: after ? Math.hypot(p.x - after.x - step.x, (p.y - after.y) * 0.8) + (p.x <= after.x ? step.x : 0) + (p.y < after.y ? gap : 0) : reach(f.w, f.h) + (row < 0 || column < 0 ? 1 : 0) });
  }
  if (after) all.push({ x: after.x + step.x, y: after.y, cost: 0 });
  all.sort((a, b) => a.cost - b.cost || a.y - b.y || a.x - b.x);
  const free = all.filter((p) => !own.some((o) => overlap(boxAt(p), boxAt(o))));
  // Walled in on every side: then the frame has to cover a part of another.
  return free.find((p) => fits(group, p, own, others)) ?? free.find((p) => !others.some((o) => overlap(boxAt(p), o))) ?? free[0]!;
}

/** A place for a new frame: right of or below another, where the whole stays roughly as wide as a screen. */
function beside(others: Box[], size: Box): Point {
  if (!others.length) return { x: 0, y: 0 };
  const all = [...others.flatMap((o) => [{ x: o.x + o.w + between, y: o.y }, { x: o.x, y: o.y + o.h + between }]), { x: Math.min(...others.map((o) => o.x)), y: Math.max(...others.map((o) => o.y + o.h)) + between }];
  const left = Math.min(...others.map((o) => o.x)), top = Math.min(...others.map((o) => o.y));
  const cost = (p: Point) => Math.max(...[{ ...size, ...p }, ...others].map((o) => reach(o.x + o.w - left, o.y + o.h - top)));
  return all.filter((p) => !others.some((o) => overlap({ ...size, ...p }, o, between - 1))).sort((a, b) => cost(a) - cost(b) || a.y - b.y || a.x - b.x)[0]!;
}

/** The nearest place to where something was dropped that is allowed, if there is one near these obstacles. */
function nearest(box: Box, obstacles: Box[], ok: (p: Point) => boolean): Point | undefined {
  if (ok(box)) return { x: box.x, y: box.y };
  const far = (p: Point) => Math.hypot(p.x - box.x, p.y - box.y);
  const xs = [box.x, ...obstacles.flatMap((o) => [o.x - box.w - gap, o.x + o.w + gap])], ys = [box.y, ...obstacles.flatMap((o) => [o.y - box.h - gap, o.y + o.h + gap])];
  return xs.flatMap((x) => ys.map((y) => ({ x, y }))).sort((a, b) => far(a) - far(b)).find(ok);
}

/**
 * The task that a card belongs to when its middle is dropped at `p`: the one it is
 * over. Close to its own frame it stays in that, so that a frame can grow.
 */
export function groupAt(p: Point, own: string, all: (Spot & Point)[]): string {
  const frames = [...Map.groupBy(all.filter((c) => c.group), (c) => c.group)].map(([group, cards]) => ({ group, ...frame(cards) }));
  const over = (b: Box, x = 0, y = 0) => p.x >= b.x - x && p.x <= b.x + b.w + x && p.y >= b.y - y && p.y <= b.y + b.h + y;
  return (frames.find((f) => over(f)) ?? frames.find((f) => f.group === own && over(f, step.x * 0.65, step.y * 0.7)))?.group ?? '';
}

/** Where a card of `all` ends up when it is dropped at `to`, in its own group or another. The cards of a task stand in rows and columns. */
export function dropCard(key: string, to: Point, all: (Spot & Point)[], group = all.find((c) => c.key === key)!.group): Point {
  const card = all.find((c) => c.key === key)!, rest = all.filter((c) => c.key !== key);
  // The task it leaves stays where it is, also if this was its last card.
  const world = card.group !== group && !rest.some((c) => c.group === card.group) ? [...rest, card] : rest;
  const inside = world.filter((c) => c.group === group), own = inside.filter((c) => !c.empty), others = obstacles(group, world);
  if (group && !own.length && inside[0]) return { x: inside[0].x, y: inside[0].y };
  if (group && own.length) {
    const far = (p: Point) => Math.hypot(p.x - to.x, p.y - to.y);
    const slots = own.flatMap(({ x, y }) => [{ x: x + step.x, y }, { x: x - step.x, y }, { x, y: y + step.y }, { x, y: y - step.y }]).filter((p) => fits(group, p, own, others));
    return slots.sort((a, b) => far(a) - far(b))[0] ?? beneath(group, own, others);
  }
  // A little further from other frames, because the card's own frame has a border and a title.
  const around = others.map((o) => ({ x: o.x - gap, y: o.y - gap, w: o.w + 2 * gap, h: o.h + 2 * gap + title }));
  return nearest(boxAt(to), [...own.map(boxAt), ...others, ...around], (p) => fits(group, p, own, others)) ?? { x: card.x, y: card.y };
}

/** Where a new card ends up that was dropped at `to`. */
export const dropNew = (to: Point, all: (Spot & Point)[], group: string): Point => dropCard('', to, [...all, { key: '', group, x: to.x, y: to.y }], group);

/** How far a task moves when it is dragged by `by`: its frame may cover nothing else. */
export function dropGroup(group: string, by: Point, all: (Spot & Point)[]): Point {
  const own = frame(all.filter((c) => c.group === group)), others = obstacles(group, all);
  const to = nearest({ ...own, x: own.x + by.x, y: own.y + by.y }, others, (p) => !others.some((o) => overlap({ ...own, ...p }, o, gap))) ?? own;
  return { x: to.x - own.x, y: to.y - own.y };
}
