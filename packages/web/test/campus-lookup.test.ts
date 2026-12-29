import assert from 'node:assert/strict';
import { test } from 'node:test';
import { newSession, type Session } from '@acc/core';
import { ahead, isWith } from '@acc/campus/engine/reach';
import { allocate, buildingId, castle, deskId, edit, emptyConfig, generate, sizes, theMap, townHallId, townId, type CampusConfig } from '@acc/campus/world';
import type { Abilities } from '@acc/daemon/hub';
import { directory, find, freeDesk, hideable, nearestTown, nextOf, placeOf, projectIn, tally, worldOf } from '../src/campus-lookup.ts';
import { sample } from '../src/scene.ts';

const shop = townId('shop'), site = townId('site'), orders = buildingId('shop', 'OR');
const who: [string, string | null, string, Partial<Session>][] = [['a', 'shop', 'OR', { name: 'Refunds' }], ['b', 'site', 'LP', { name: 'Hero', execution: 'waiting_permission' }], ['boss', 'shop', '', { directs: 'shop', name: 'Lead' }], ['chief', null, '', { directs: '', name: 'Chief' }]];
const config = allocate(emptyConfig('lookup'), {
  projects: ['shop', 'site', ''].map((name, createdAt) => ({ name, createdAt })),
  tasks: [{ project: 'shop', name: 'Orders', prefix: 'OR', createdAt: 0 }, { project: 'site', name: 'Landing page', prefix: 'LP', createdAt: 0 }],
  agents: who.map(([key, project, prefix]) => ({ key, project, prefix, busy: true, createdAt: 0 })),
});
const frame = (campus: CampusConfig = config) => sample({
  campus, planned: new Map(), inbox: new Map([['b#1', { key: 'b#1', kind: 'permission', sessionKey: 'b' } as never]]), links: [], boards: new Map(), boardTasks: new Map(), briefs: new Map(), adapters: [],
  sessions: new Map(who.map(([key, project, prefix, more]) => [key, { session: { ...newSession('claude', key, 'app', 0), key, project: project ?? '', task: prefix === 'OR' ? 'Orders' : prefix ? 'Landing page' : '', connection: 'live', execution: 'working', ...more } as Session, can: {} as Abilities }])),
  tasks: [{ project: 'shop', name: 'Orders', prefix: 'OR', about: '' }, { project: 'site', name: 'Landing page', prefix: 'LP', about: '' }] as never,
});
const hidden = edit(config, [{ type: 'hide', id: site }]);
const gone = allocate(config, { projects: [{ name: 'shop', createdAt: 0 }], tasks: [], agents: [] });

test('a project is its town, and without one the map is shown', () => {
  assert.deepEqual([null, 'shop', 'No project', 'never heard of'].map((p) => worldOf(config, p)), [theMap, shop, townId(''), theMap]);
  assert.deepEqual([worldOf(hidden, 'site'), worldOf(gone, 'site')], [theMap, theMap]);
  for (const t of config.towns) assert.equal(worldOf(config, projectIn(config, t.id)), t.id);
  assert.equal(projectIn(config, theMap), null);
});

test('everybody is found in their own world, but nobody in a hidden town', () => {
  const at = (c: CampusConfig, key: string) => placeOf(c, { kind: 'agent', key });
  assert.deepEqual(['a', 'b', 'boss', 'chief', 'nobody'].map((key) => at(config, key)), [shop, site, shop, theMap, null]);
  assert.equal(at(hidden, 'b'), null);
  assert.equal(placeOf(config, { kind: 'building', id: orders }), shop);
  assert.equal(placeOf(gone, { kind: 'building', id: orders }), null);
  assert.equal(placeOf(config, { kind: 'building', id: castle }), theMap);
});

test('what lies ahead is the gate, the way out or the building, as the engine sees it', () => {
  const map = generate(config, theMap), town = generate(config, shop), centre = (p: { x: number; y: number }) => ({ x: p.x + 0.5, y: p.y + 0.5 });
  for (const t of map.towns) {
    assert.deepEqual(ahead(map, centre(t.stand)), { gate: t.id });
    assert.equal(nearestTown(map, centre(t.stand)), t.id);
  }
  const out = town.exits[0]!, home = town.buildings.find((b) => b.id === orders)!, desk = home.desks.find((d) => d.agent === 'a')!;
  assert.deepEqual(ahead(town, centre(out)), { gate: theMap });
  assert.deepEqual(ahead(town, centre(desk.stand)), { building: orders });
  assert.equal(isWith(town, 'a', centre(desk.stand)), true);
  assert.equal(isWith(town, 'a', centre(town.spawn)), false);
});

test('the search finds towns, buildings and agents of all worlds, and first who waits', () => {
  const all = directory(frame()), names = (q: string, needs = false) => find(all, q, needs).map((r) => r.name);
  assert.equal(all.length, config.towns.length + config.buildings.length + who.length);
  assert.match(names('')[0]!, /Hero/);
  assert.deepEqual([names('shop')[0], names('orders')[0]], ['shop', 'Orders']);
  assert.equal(names('', true).length, 1);
  assert.equal(find(all, 'refunds', false)[0]!.path, 'shop › Orders');
  assert.ok(all.every((r) => !r.away));
  // Every town has a hall. The one of the town in which one is comes first.
  for (const place of [shop, site]) assert.equal(find(all, 'town hall', false, place)[0]!.place, place);
  // In a hidden town one can talk to somebody, but not go there.
  const less = directory(frame(hidden)), hero = less.find((r) => r.who?.key === 'b')!, town = less.find((r) => r.name === 'site')!;
  assert.equal(hero.away, true);
  assert.match(town.path, /^Hidden/);
  assert.equal(less.some((r) => r.name === 'Landing page'), false);
});

test('a hidden task is in no world, and is found to be opened only', () => {
  const c = edit(config, [{ type: 'hide', id: orders }]), all = directory(frame(c)), of = (name: string) => all.find((r) => r.name === name)!;
  assert.deepEqual([placeOf(c, { kind: 'building', id: orders }), placeOf(c, { kind: 'agent', key: 'a' }), placeOf(c, { kind: 'agent', key: 'boss' })], [null, null, shop]);
  assert.deepEqual([of('Orders').away, of('Orders').path, all.find((r) => r.who?.key === 'a')!.away], [true, 'Hidden · shop · OR · 1 working', true]);
  assert.equal(all.find((r) => r.who?.key === 'boss')!.away, undefined);
});

test('the list of what can be hidden has each project with its tasks, and a search keeps the project above what it finds', () => {
  const c = edit(config, [{ type: 'hide', id: orders }, { type: 'rename', id: site, name: 'Web' }]), names = (q?: string) => hideable(c, q).map((t) => [t.name, ...t.tasks.map((b) => b.name)]);
  assert.deepEqual(names(), [['No project'], ['shop', 'Orders'], ['Web', 'Landing page']]);
  assert.deepEqual([names('orders'), names('site'), names('lp'), names('nobody')], [[['shop', 'Orders']], [['Web', 'Landing page']], [['Web', 'Landing page']], []]);
  assert.deepEqual(hideable(c).flatMap((t) => [t, ...t.tasks]).filter((p) => p.hidden).map((p) => p.id), [orders]);
  assert.deepEqual(hideable(gone).map((t) => t.name), ['shop']);
});

test('the key for the next one goes through all that wait, and on from who was visited last', () => {
  const needs = [...frame().scene.agents.values()], key = (here: string | null, before: string | null) => nextOf(needs, here, before)?.key;
  assert.deepEqual([key(null, null), key('a', null), key(null, 'b'), key('gone', 'chief')], ['a', 'b', 'boss', 'a']);
  assert.equal(nextOf([], 'a', 'a'), undefined);
});

test('a click adds somebody at the first desk that is free, as long as there is one', () => {
  const at = (id: string, c = config) => freeDesk(c, c.buildings.find((b) => b.id === id)!), taken = config.desks.find((d) => d.agent === 'a')!.spot;
  assert.equal(at(orders), deskId(orders, taken === 0 ? 1 : 0));
  const full = { ...config, desks: Array.from({ length: sizes[0] }, (_, spot) => ({ building: orders, spot, agent: `x${spot}` })) };
  assert.equal(at(orders, full), undefined);
  assert.ok(at(townHallId('shop')) && at(castle));
  assert.equal(tally({ need: 1, planned: 2, work: 3 }), '1 waits for you · 3 working · 2 not started');
});
