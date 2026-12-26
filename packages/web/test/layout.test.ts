import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseDiff } from '../src/diff.ts';
import { area, arrange, cardSize, dropCard, dropGroup, dropNew, frame, groupAt, nearestCard, roam, smallest, type Point, type Spot } from '../src/layout.ts';

/** The first letter is the task; `-` stands for none. */
const spots = (...all: string[]): Spot[] => all.map((k) => ({ key: k, group: k[0] === '-' ? '' : k[0]! }));
const full = (s: Spot[], at: Map<string, Point>) => s.map((x) => ({ ...x, ...at.get(x.key)! }));
/** Cards never cover each other, and frames never touch. */
function clean(all: (Spot & Point)[]) {
  const apart = (a: Point & { w: number; h: number }, b: typeof a) => a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;
  for (const [i, a] of all.entries()) for (const b of all.slice(i + 1)) assert.ok(apart({ ...a, ...cardSize }, { ...b, ...cardSize }), `${a.key} covers ${b.key}`);
  const frames = [...Map.groupBy(all, (s) => s.group)].flatMap(([p, c]) => (p ? [{ p, ...frame(c) }] : c.map((x) => ({ p: x.key, x: x.x, y: x.y, ...cardSize }))));
  for (const [i, a] of frames.entries()) for (const b of frames.slice(i + 1)) assert.ok(apart(a, b), `frame ${a.p} covers ${b.p}`);
}

test('cards are grouped by task, those without one lie by themselves, and nothing overlaps', () => {
  const s = spots('a1', 'a2', 'a3', 'a4', 'a5', 'b1', 'c1', 'c2', 'd1', 'e1', 'e2', 'e3', 'f1', 'g1', '-1', '-2');
  const all = full(s, arrange(s, new Map()));
  clean(all);
  const w = Math.max(...all.map((c) => c.x)) + cardSize.w, h = Math.max(...all.map((c) => c.y)) + cardSize.h;
  assert.ok(w / h > 0.8 && w / h < 3, `about as wide as a screen: ${w} x ${h}`);
});

test('a new card never moves the others', () => {
  let s = spots('a1', 'b1'), at = arrange(s, new Map());
  for (const k of ['a2', '-1', 'c1', 'a3', 'b2', '-2', 'a4', 'd1', 'b3', '-3', 'a5', 'c2']) {
    s = [...spots(k), ...s];
    const next = arrange(s, at);
    for (const [key, p] of at) assert.deepEqual(next.get(key), p, `${key} stays when ${k} appears`);
    clean(full(s, next));
    at = next;
  }
});

test('what comes after something stands to the right of it', () => {
  const s: Spot[] = [...spots('a1', 'b1'), { key: 'a2', group: 'a', after: 'a1' }, { key: 'a3', group: 'a', after: 'a2' }, { key: 'a4', group: 'a', after: 'a1' }], all = full(s, arrange(s, new Map())), at = (k: string) => all.find((c) => c.key === k)!;
  clean(all);
  assert.ok(at('a1').x < at('a2').x && at('a2').x < at('a3').x && at('a4').x === at('a2').x && at('a1').y === at('a3').y, 'from left to right, and two of one below each other');
  assert.ok(at('a2').x - at('a1').x - cardSize.w >= 48, 'with room for the line');
  // One more, when the others have their places.
  const more = [...s, { key: 'a5', group: 'a', after: 'a4' }, { key: '-1', group: '' }, { key: '-2', group: '', after: '-1' }], next = arrange(more, new Map(all.map((c) => [c.key, c])));
  clean(full(more, next));
  assert.deepEqual(next.get('a5'), { x: at('a3').x, y: at('a4').y });
  assert.ok(next.get('-2')!.x > next.get('-1')!.x);
  const round = arrange([{ key: 'x', group: 'r', after: 'y' }, { key: 'y', group: 'r', after: 'x' }], new Map());
  assert.equal(round.size, 2, 'two that come after each other');
});

test('a card whose place was taken while it was hidden moves aside', () => {
  const saved = new Map([['a1', { x: 0, y: 0 }], ['a2', { x: 16, y: 16 }]]);
  const at = arrange(spots('a1', 'a2'), saved);
  assert.deepEqual(at.get('a1'), { x: 0, y: 0 });
  clean(full(spots('a1', 'a2'), at));
});

test('dropping on something moves to the nearest free place', () => {
  const s = spots('a1', 'a2', 'b1'), all = full(s, arrange(s, new Map()));
  const [a1, a2, b1] = all as [Spot & Point, Spot & Point, Spot & Point];
  const far = { x: a1.x, y: a1.y - 1600 };
  assert.deepEqual(dropCard('b1', far, all), far, 'alone in its task: stays where it was dropped');
  const beside = dropCard('a1', { x: a2.x + 20, y: a2.y - 170 }, all);
  assert.deepEqual(beside, { x: a2.x, y: a2.y - cardSize.h - 16 }, 'with others: in line with them');
  for (const target of [a2, b1]) {
    const p = dropCard('a1', { x: target.x + 10, y: target.y + 10 }, all);
    clean(all.map((c) => (c === a1 ? { ...a1, ...p } : c)));
  }
  const by = dropGroup('a', { x: b1.x - a1.x, y: b1.y - a1.y }, all);
  clean(all.map((c) => (c.group === 'a' ? { ...c, x: c.x + by.x, y: c.y + by.y } : c)));
});

test('dropping a card on another task moves it there; far from every task it has none', () => {
  const s = spots('a1', 'a2', 'b1', '-1'), all = full(s, arrange(s, new Map())), at = (k: string) => all.find((c) => c.key === k)!;
  const middle = (k: string) => ({ x: at(k).x + cardSize.w / 2, y: at(k).y + cardSize.h / 2 });
  assert.deepEqual([groupAt(middle('b1'), 'a', all), groupAt(middle('-1'), '', all), groupAt({ x: -4000, y: 0 }, 'a', all)], ['b', '', '']);
  const f = frame(all.filter((c) => c.group === 'a'));
  assert.equal(groupAt({ x: f.x - 100, y: f.y + 50 }, 'a', all), 'a', 'just beside its own frame, which grows');
  assert.equal(groupAt({ x: f.x - 100, y: f.y + 50 }, '', all), '', 'but not into a frame it is only near to');
  const move = (key: string, to: Point, group: string) => { const next = all.map((c) => (c.key === key ? { ...c, group, ...dropCard(key, to, all, group) } : c)); clean(next); return next; };
  move('a1', at('b1'), 'b');
  move('a1', at('-1'), '');
  move('-1', at('a2'), 'a');
});

test('a task without agents keeps its room, and takes the first card there', () => {
  const s = [...spots('a1', 'b1'), { key: 'room', group: 'c', empty: true }], homes = new Map([['c', { x: 1600, y: 800 }]]);
  const all = full(s, arrange(s, new Map(), homes)) as (Spot & Point)[];
  assert.deepEqual([all[2]!.x, all[2]!.y], [1600, 800]);
  assert.deepEqual(dropCard('a1', { x: 1700, y: 900 }, all, 'c'), { x: 1600, y: 800 });
  // It was the last one of its own task, whose room is still in the way of others.
  const [a1] = all as [Spot & Point], p = dropCard('b1', a1, all.map((c) => (c.key === 'a1' ? { ...c, empty: true } : c)), '');
  assert.ok(Math.abs(p.x - a1.x) >= cardSize.w || Math.abs(p.y - a1.y) >= cardSize.h);
  const taken = arrange([...spots('-1'), { key: 'room', group: 'c', empty: true }], new Map([['-1', { x: 1600, y: 800 }]]), homes);
  clean(full([...spots('-1'), { key: 'room', group: 'c' }], taken));
});

test('a new card goes where it was dropped, or as near as it can', () => {
  const s = spots('a1'), all = full(s, arrange(s, new Map())), [a1] = all as [Spot & Point];
  assert.deepEqual(dropNew({ x: a1.x + 380, y: a1.y + 20 }, all, 'a'), { x: a1.x + cardSize.w + 48, y: a1.y }, 'in line with the others of its task');
  assert.deepEqual(dropNew({ x: 4000, y: 4000 }, all, ''), { x: 4000, y: 4000 });
  clean([...all, { key: 'new', group: '', ...dropNew({ ...a1 }, all, '') }]);
});

test('the view can move almost a screen beyond the cards, and half a card always stays above the message bar', () => {
  const screen = { width: 1000, height: 700, foot: 80 };
  for (const zoom of [0.2, 0.7, 1, 1.5]) for (const cards of [[{ x: 0, y: 0 }], [{ x: -300, y: 40 }, { x: 900, y: 700 }]]) {
    const [[left, top], [right, bottom]] = roam(cards, zoom, screen), w = screen.width / zoom, h = screen.height / zoom, all = area(cards.map((c) => ({ ...c, ...cardSize })));
    assert.ok(Math.abs(left + w - (all.x + cardSize.w / 2)) < 1e-6, 'pushed out to the right');
    assert.ok(Math.abs(right - w - (all.x + all.w - cardSize.w / 2)) < 1e-6, 'to the left');
    assert.ok(Math.abs(top + h - screen.foot / zoom - (all.y + cardSize.h / 2)) < 1e-6, 'downwards');
    assert.ok(Math.abs(bottom - h - (all.y + all.h - cardSize.h / 2)) < 1e-6, 'upwards');
  }
  const [[left], [right]] = roam([{ x: 0, y: 0 }], 1.5, { width: 200, height: 200, foot: 0 });
  assert.ok(right - left >= 200 / 1.5, 'never smaller than the view');
});

test('one can zoom out until everything fits, however far apart it is', () => {
  const screen = { width: 1100, height: 750, padding: { x: 48, y: 152 } };
  assert.equal(smallest([{ x: 0, y: 0 }], screen), 0.2, 'with little there is no need');
  for (const cards of [[{ x: -6000, y: 0 }, { x: 9000, y: 300 }], [{ x: 0, y: 0 }, { x: 50, y: 12000 }]]) {
    const all = frame(cards), zoom = smallest(cards, screen);
    assert.ok(zoom < 0.2 && all.w * zoom <= 1052 + 1e-6 && all.h * zoom <= 598 + 1e-6);
  }
});

test('an empty view knows the nearest card, and one with a card in it stays', () => {
  const cards = [{ key: 'a', x: 0, y: 0 }, { key: 'b', x: 5000, y: 0 }], screen = { width: 1000, height: 700 };
  assert.equal(nearestCard(cards, { x: 0, y: 0, zoom: 1 }, screen), null);
  assert.equal(nearestCard(cards, { x: 0, y: -4000, zoom: 1 }, screen), 'a');
  assert.equal(nearestCard(cards, { x: -3500, y: 0, zoom: 1 }, screen), 'b');
  assert.equal(nearestCard(cards, { x: -350, y: 0, zoom: 0.1 }, screen), null, 'zoomed out, both can be seen');
  assert.equal(nearestCard(cards, { x: -(cardSize.w - 10), y: 0, zoom: 1 }, screen), 'a', 'a thin edge does not count');
  assert.equal(nearestCard([], { x: 0, y: 0, zoom: 1 }, screen), null);
  assert.deepEqual(area([{ x: 10, y: 20, w: 30, h: 40 }, { x: -5, y: 50, w: 10, h: 100 }]), { x: -5, y: 20, w: 45, h: 130 });
});
test('diffs: line numbers, and removed lines that look like headers', () => {
  const [h, second] = parseDiff(['diff --git a/x b/x', '--- a/x', '+++ b/x', '@@ -3,3 +3,3 @@ function f() {', ' same', '--- old comment', '+++ new', ' end', '@@ -20 +20,2 @@', '-a', '+b', '+c', '\\ No newline at end of file', ''].join('\n'));
  assert.equal(h!.where, 'function f() {');
  assert.deepEqual(h!.lines.map((l) => [l.kind, l.old, l.now, l.text]), [['same', 3, 3, 'same'], ['del', 4, undefined, '-- old comment'], ['add', undefined, 4, '++ new'], ['same', 5, 5, 'end']]);
  assert.deepEqual(second!.lines.map((l) => [l.kind, l.now]), [['del', undefined], ['add', 20], ['add', 21], ['note', undefined]]);
  assert.deepEqual(parseDiff('Binary files a/x and b/x differ\n'), []);
});
