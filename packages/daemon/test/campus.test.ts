import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, afterEach, test } from 'node:test';
import { townId, townHallId, deskId, generate, castle, buildingId, type CampusConfig } from '@acc/campus/world';
import { FakeAdapter, FakeProvider } from '@acc/core/testing';
import { Client, Hub, serve, Store, type Change } from '../src/index.ts';
import { migrations } from '../src/store.ts';

const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'acc-campus-')));
const folder = (name: string) => (fs.mkdirSync(path.join(dir, name), { recursive: true }), path.join(dir, name));
const shop = folder('shop'), site = folder('site');
const open: (() => Promise<unknown>)[] = [];
afterEach(async () => { for (const f of open.splice(0).reverse()) await f(); });
after(() => fs.rmSync(dir, { recursive: true, force: true }));

async function boot(o: { file?: string; world?: FakeProvider } = {}) {
  const store = new Store(o.file ?? ':memory:'), adapter = new FakeAdapter('fake', o.world), hub = new Hub(store, [adapter], { info: path.join(dir, 'daemon.json'), settle: 10 }), told: CampusConfig[] = [];
  const hear = (c: Change): void => { if (c.type === 'together') c.changes.forEach(hear); else if (c.type === 'campus') told.push(c.campus); };
  hub.listeners.add(hear);
  await hub.start();
  let open_ = true;
  const stop = async () => { if (!open_) return; open_ = false; await hub.stop(); store.close(); };
  open.push(stop);
  const start = (task: string, prompt = 'say done', more = {}) => hub.launch('fake', { cwd: shop, task, prompt, ...more });
  const plan = (task: string, more = {}) => hub.chain.plan({ adapter: 'fake', cwd: shop, task, prompt: 'say done', ...more });
  const config = () => hub.campus.config, seat = (key: string) => { const d = config().desks.find((d) => d.agent === key); return d && deskId(d.building, d.spot); };
  return { hub, store, adapter, told, stop, start, plan, config, seat, building: (id: string) => config().buildings.find((r) => r.id === id), town: (id: string) => config().towns.find((b) => b.id === id) };
}
const soon = (ms = 90) => new Promise((r) => setTimeout(r, ms));

test('a project gets a town, a task a building and an agent a desk, and all pages are told once', async () => {
  const { hub, start, plan, config, seat, told, building } = await boot();
  assert.deepEqual(config().buildings.map((b) => b.id), [castle], 'an empty campus has its castle');
  await soon();
  told.length = 0;
  const a = await start('Checkout'), b = plan('Checkout'), { prefix } = hub.tasks.get('shop\nCheckout')!;
  await soon();
  assert.ok(building(buildingId('shop', prefix)) && seat(a) && seat(b) && seat(a) !== seat(b), 'a planned card has a desk of its own');
  assert.equal(told.length, 1, 'several things that change together are one step');
  assert.deepEqual([told[0], hub.snapshot().campus], [config(), config()]);
});

test('No project is an explicit choice, also at a desk and when a planned card starts', async () => {
  const { hub, adapter, start, plan, seat, town } = await boot();
  const now = await start('Proof', 'say ready', { project: '' }), card = plan('Proof', { project: '' });
  await soon();
  const was = seat(card), later = await hub.chain.start(card);
  for (const key of [now, later]) {
    adapter.emit(hub.sessions.get(key)!.nativeId, { kind: 'info', info: { cwd: shop } });
    assert.equal(hub.sessions.get(key)!.project, '');
  }
  await soon();
  assert.ok(town(townId('')) && !town(townId('shop')));
  assert.ok(was && seat(now));
  assert.equal(seat(later), was);
  const usual = await start('Proof');
  assert.equal(hub.sessions.get(usual)!.project, 'shop');
});

test('an agent that works and talks changes nothing about the campus', async () => {
  const { hub, adapter, start, told } = await boot(), key = await start('Checkout', 'hang'), id = hub.sessions.get(key)!.nativeId;
  await soon();
  told.length = 0;
  let looked = 0;
  const look = hub.campus.look.bind(hub.campus);
  hub.campus.look = () => (looked++, look());
  for (let i = 0; i < 50; i++) adapter.emit(id, { kind: 'message', role: 'agent', text: `Step ${i}` });
  await soon();
  assert.deepEqual([told.length, looked], [0, 0], 'it is not even looked at');
});

test('a planned agent keeps its desk when it starts', async () => {
  const { hub, start, plan, seat, told } = await boot();
  await start('Checkout');
  const card = plan('Checkout'), other = plan('Checkout');
  await soon();
  const was = seat(card), next = seat(other);
  told.length = 0;
  const key = await hub.chain.start(card);
  await soon();
  assert.deepEqual([seat(key), seat(card), seat(other)], [was, undefined, next]);
  assert.ok(told.every((c) => c.desks.filter((d) => d.agent === key || d.agent === card).length === 1), 'at no moment does it have two desks or none');
});

test('what goes makes room, and nobody else moves', async () => {
  const { hub, adapter, start, plan, seat, config, town, building } = await boot(), id = townId('shop');
  const a = await start('Checkout'), b = await start('Checkout'), c = plan('Checkout');
  await start('Pages', 'say done', { cwd: site });
  await soon();
  const { prefix } = hub.tasks.get('shop\nCheckout')!, was = [seat(a), seat(b), seat(c)], plots = config().towns.map((b) => [b.id, b.plot]), pages = config().buildings.filter((r) => r.town === townId('site'));
  hub.chain.unplan(c);
  await soon();
  assert.deepEqual([seat(a), seat(b), seat(c)], [was[0], was[1], undefined]);
  const d = plan('Checkout');
  await soon();
  assert.equal(seat(d), was[2], 'the next one takes the free desk');

  hub.edit(a, { taskState: 'done' });
  await soon();
  assert.equal(seat(a), undefined, 'one that is done leaves its desk');
  assert.equal(building(buildingId('shop', prefix))!.size, 1, 'two still have desks');
  hub.edit(a, { taskState: 'active' });
  await soon();
  assert.ok(seat(a), 'if it goes on, it gets a desk again');
  assert.equal(new Set(config().desks.map((d) => deskId(d.building, d.spot))).size, config().desks.length);

  for (const p of [...hub.chain.planned.keys()]) hub.chain.unplan(p);
  for (const key of [a, b]) { await adapter.release(hub.sessions.get(key)!.nativeId); hub.forget(key); }
  for (const t of [...hub.tasks.values()]) if (t.project === 'shop' && t.name === 'Checkout') hub.removeTask('shop', 'Checkout');
  await soon();
  assert.deepEqual([!!town(id)?.closed, !!building(buildingId('shop', prefix))?.closed], [true, true], 'the town of a project that is gone is kept');
  assert.deepEqual(config().towns.map((b) => [b.id, b.plot]), plots);
  assert.deepEqual(config().buildings.filter((r) => r.town === townId('site')), pages);
});

test('a restart changes nothing, and what came meanwhile finds a place', async () => {
  const file = path.join(dir, 'again.db'), world = new FakeProvider(), one = await boot({ file, world });
  const a = await one.start('Checkout'), b = one.plan('Search');
  one.hub.campus.edit([{ type: 'rename', id: townId('shop'), name: 'The mill' }]);
  await soon();
  const was = one.config(), picture = JSON.stringify(generate(was));
  await one.stop();
  const two = await boot({ file, world });
  await soon();
  assert.deepEqual(two.config(), was);
  assert.equal(JSON.stringify(generate(two.config())), picture, 'the same picture, to the last tree');
  assert.deepEqual(two.told, [], 'so there was nothing to tell');
  assert.ok(two.seat(a) && two.seat(b));
});

test('the prefix and the building of a task that was removed are only given to one of the same name', async () => {
  const { hub, start, building } = await boot(), a = await start('Checkout'), { prefix } = hub.tasks.get('shop\nCheckout')!, id = buildingId('shop', prefix);
  await start('Pages');
  await soon();
  const place = building(id)!;
  hub.edit(a, { task: 'Pages' });
  hub.removeTask('shop', 'Checkout');
  await soon();
  assert.equal(hub.tasks.has('shop\nCheckout'), false);
  assert.equal(!!building(id)?.closed, true, 'the building is kept, without light');
  await start('Checkouts');
  await start('Checkout');
  await soon();
  assert.notEqual(hub.tasks.get('shop\nCheckouts')!.prefix, prefix, 'codes that people have seen do not change their meaning');
  assert.equal(hub.tasks.get('shop\nCheckout')!.prefix, prefix);
  assert.deepEqual(building(id), place, 'the old building is open again');
});

test('orchestrators and conversations about a project sit in the castle and town hall', async () => {
  const { hub, config, seat } = await boot();
  await hub.addProject(shop);
  const main = await hub.launch('fake', { cwd: shop, prompt: 'say ready', directs: '' }), lead = await hub.launch('fake', { cwd: shop, prompt: 'say ready', directs: 'shop' });
  await soon();
  const at = (key: string) => config().buildings.find((r) => r.id === config().desks.find((d) => d.agent === key)?.building);
  assert.deepEqual([at(main)?.id, at(lead)?.id], [castle, townHallId('shop')]);
  assert.ok(seat(main) && seat(lead));
});

test('edits: all or none, for all pages, and what cannot be is refused with a sentence', async () => {
  const { hub, start, plan, config, town, seat } = await boot();
  const a = await start('Checkout'), b = plan('Checkout');
  await start('Pages', 'say done', { cwd: site });
  await soon();
  const server = await serve(hub, { port: 0, token: 'secret' });
  server.ready();
  const one = await Client.connect({ port: server.port, token: 'secret' }), two = await Client.connect({ port: server.port, token: 'secret' }), heard: Change[] = [];
  open.push(async () => { one.close(); two.close(); await server.close(); });
  two.onChange = (c) => heard.push(c);
  await two.call('snapshot');
  const id = townId('shop'), free = generate(config(), id).buildings.find((r) => r.kind === 'task')!.desks.find((d) => d.agent === null)!.id;
  await one.call('campus_edit', { edits: [{ type: 'rename', id, name: 'The mill' }, { type: 'recolour', id, hue: 3 }, { type: 'seat', agent: a, desk: free }] });
  assert.deepEqual([town(id)!.label, town(id)!.hue, seat(a)], ['The mill', 3, free]);
  await two.call('ping');
  assert.deepEqual(heard.filter((c) => c.type === 'campus').map((c) => c.campus), [config()]);

  const was = config();
  await one.call('campus_edit', { edits: [{ type: 'seat', agent: a, desk: seat(b) }] });
  assert.equal(config(), was, 'a desk taken meanwhile keeps its occupant without an error');
  for (const [edits, why] of [
    [[{ type: 'recolour', id, hue: 5 }, { type: 'move', id, plot: town(townId('site'))!.plot }], /./],
    [[{ type: 'seat', agent: a, desk: 'd:elsewhere' }], /not in the building/],
    [[{ type: 'rename', id: 'b:nowhere', name: 'x' }], /./], [[{ type: 'explode', id }], /not valid/], [[{ type: '__proto__', id }], /not valid/], [[{ type: 'constructor' }], /not valid/],
    [[{ type: 'recolour', id, hue: 1.5 }], /not valid/], [[{ type: 'recolour', id, hue: 1e9 }], /./], [[{ type: 'move', id, plot: null }], /not valid/], [[null], /not valid/], [[], /list/], ['all', /list/], [undefined, /list/],
    [[{ type: 'rename', id, name: 'x'.repeat(5000) }], /./], [[{ type: 'move', id, plot: { col: 1e6, row: 0 } }], /./], [[{ type: 'style', id, style: '<script>' }], /./],
  ] as [unknown, RegExp][]) await assert.rejects(one.call('campus_edit', { edits }), (e: Error & { code: string }) => (assert.match(e.message, why), assert.equal(e.code, 'not_possible', JSON.stringify(edits)), true));
  assert.equal(config(), was, 'nothing of it was done, also not the first half');
});

test('agents cannot reach the campus: not with their ticket, and not with their tools', async () => {
  const { hub, adapter, start } = await boot();
  await start('Checkout', 'say hi');
  const worker = adapter.given!.tools!.env.ACC_TICKET!;
  await hub.launch('fake', { cwd: shop, prompt: 'say ready', directs: '' });
  const lead = adapter.given!.tools!.env.ACC_TICKET!, server = await serve(hub, { port: 0, token: 'secret' });
  server.ready();
  open.push(() => server.close());
  for (const token of [worker, lead]) {
    const c = await Client.connect({ port: server.port, token });
    for (const method of ['campus_edit', 'campus_record', 'campus_export', 'campus_check', 'campus_import']) await assert.rejects(c.call(method, { level: 'snapshot', edits: [], file: {}, map: {}, key: 'x' }), { code: 'bad_request', message: `Not available to an agent: ${method}` });
    c.close();
  }
});

test('a database from before the campus opens with everything in it, and gets one', async () => {
  const file = path.join(dir, 'old.db'), before = step, world = new FakeProvider(), first = await boot({ file, world });
  assert.match(migrations[before]!, /CREATE TABLE campus /, 'the first campus migration is intact');
  const a = await first.start('Checkout', 'say hello', { name: 'Ada' }), b = first.plan('Checkout', { after: [a], name: 'Next', starts: 'ok' });
  await first.hub.addProject(folder('notes'));
  first.hub.place([{ key: a, x: 64, y: 96 }]);
  await first.stop();
  // The same rows in a database that only knows the older migrations.
  const old = path.join(dir, 'older.db'), db = new DatabaseSync(old);
  for (const m of migrations.slice(0, before)) db.exec(m);
  db.exec(`PRAGMA user_version = ${before}; ATTACH '${file}' AS new`);
  const tables = (db.prepare("SELECT name FROM main.sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[]).map((t) => t.name);
  const columns = (t: string) => (db.prepare(`SELECT name FROM pragma_table_info('${t}', 'main')`).all() as { name: string }[]).map((c) => `"${c.name}"`).join();
  for (const t of tables) db.exec(`DELETE FROM main."${t}"; INSERT INTO main."${t}" (${columns(t)}) SELECT ${columns(t)} FROM new."${t}"`);
  const rows = Object.fromEntries(tables.map((t) => [t, db.prepare(`SELECT * FROM main."${t}"`).all()]));
  assert.ok(!tables.includes('campus') && rows.sessions!.length === 1 && rows.planned!.length === 1 && rows.projects!.length === 1);
  db.close();

  const store = new Store(old);
  store.close();
  const now = new DatabaseSync(old);
  // What is new says nothing yet, and all the rest is as it was.
  const added: Record<string, object> = { sessions: { imported: '', effort: '' }, tasks: { imported: 0 } };
  for (const t of tables) assert.deepEqual(now.prepare(`SELECT * FROM "${t}"`).all().map((r) => ({ ...r })), rows[t]!.map((r) => ({ ...r, ...added[t] })), t);
  assert.equal((now.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, migrations.length);
  now.close();
  const { hub, seat, town } = await boot({ file: old, world });
  assert.deepEqual([hub.sessions.get(a)?.name, hub.chain.planned.get(b)?.name, [...hub.projects.keys()]], ['Ada', 'Next', ['notes']]);
  assert.ok(seat(a) && seat(b) && town(townId('notes')), 'and everybody has a place at once');
});

test('a mistake in the campus does not stop the agents, and is made good later', async (t) => {
  const said = t.mock.method(console, 'error', () => {}), { hub, store, start, seat } = await boot(), save = store.saveCampus.bind(store);
  store.saveCampus = () => { throw new Error('disk full'); };
  const a = await start('Checkout');
  await soon();
  assert.deepEqual([hub.sessions.get(a)!.execution, seat(a)], ['idle', undefined]);
  assert.match(String(said.mock.calls[0]?.arguments[0]), /campus.*disk full/);
  store.saveCampus = save;
  const b = await start('Checkout');
  await soon();
  assert.ok(seat(a) && seat(b));
});

// --- the copy before the upgrade ----------------------------------------------

const step = migrations.findIndex((m) => m.includes('CREATE TABLE campus '));
/** A database as the app before the campus left it when it was killed: the last rows are only in the WAL. */
function older(name: string, version = step) {
  const home = folder(name), made = path.join(folder(`${name}-made`), 'metadata.db'), file = path.join(home, 'metadata.db'), db = new DatabaseSync(made);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0');
  for (const m of migrations.slice(0, version)) db.exec(m);
  db.exec(`PRAGMA user_version = ${version}; PRAGMA wal_checkpoint(TRUNCATE)`);
  for (let i = 0; i < 300; i++) db.prepare('INSERT INTO settings VALUES (?, ?)').run(`k${i}`, `"${'x'.repeat(i)}"`);
  for (const f of ['', '-wal']) fs.copyFileSync(made + f, file + f);
  assert.ok(fs.statSync(`${file}-wal`).size > 0);
  db.close();
  const backups = path.join(home, 'backups'), all = () => (fs.existsSync(backups) ? fs.readdirSync(backups).sort() : []), rows = (f: string) => { const d = new DatabaseSync(f, { readOnly: true }), got = [(d.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, (d.prepare('SELECT count(*) n FROM settings').get() as { n: number }).n, (d.prepare('PRAGMA integrity_check').get() as { integrity_check: string }).integrity_check, d.prepare("SELECT count(*) n FROM sqlite_master WHERE name = 'campus'").get()!.n]; d.close(); return got; };
  return { home, file, backups, all, rows, at: (f: string) => path.join(backups, f) };
}

test('before the campus comes into a database, a copy is made that the app before it can open', () => {
  for (const [name, version] of [['last', step], ['long-ago', 9]] as const) {
    const { file, all, rows, at, home } = older(name, version);
    new Store(file).close();
    assert.deepEqual(all(), ['before-campus.db']);
    assert.deepEqual(rows(at('before-campus.db')), [version, 300, 'ok', 0], 'as it was before the first step, also with what was only in the WAL');
    assert.deepEqual([rows(file)[0], rows(file)[1]], [migrations.length, 300]);
    assert.deepEqual([fs.statSync(at('before-campus.db')).mode & 0o777, fs.statSync(path.join(home, 'backups')).mode & 0o777], [0o600, 0o700], 'for nobody else to read');
    const was = fs.readFileSync(at('before-campus.db'));
    new Store(file).close();
    assert.deepEqual(all(), ['before-campus.db'], 'only once');
    assert.ok(fs.readFileSync(at('before-campus.db')).equals(was));
  }
});

test('a new database and one in memory need no copy', () => {
  const home = folder('fresh'), file = path.join(home, 'metadata.db');
  new Store(file).close();
  new Store(file).close();
  new Store(':memory:').close();
  assert.ok(!fs.existsSync(path.join(home, 'backups')));
});

test('half a copy does not pass for one, and who goes back and upgrades again gets a second', () => {
  const { file, all, rows, at, backups } = older('back');
  fs.mkdirSync(backups);
  fs.writeFileSync(at('before-campus.part'), 'half');
  new Store(file).close();
  assert.deepEqual(all(), ['before-campus.db']);
  // As the documentation says it.
  const back = () => { for (const f of ['', '-wal', '-shm']) fs.rmSync(file + f, { force: true }); fs.copyFileSync(at('before-campus.db'), file); };
  back();
  assert.deepEqual(rows(file), [step, 300, 'ok', 0]);
  const db = new DatabaseSync(file);
  db.exec("INSERT INTO settings VALUES ('later', '1')");
  db.close();
  new Store(file).close();
  assert.deepEqual(all(), ['before-campus-2.db', 'before-campus.db']);
  assert.deepEqual([rows(at('before-campus.db'))[1], rows(at('before-campus-2.db'))[1]], [300, 301]);
});

test('an upgrade that fails leaves the data as it was, and makes no new copy each time', () => {
  const { file, all, rows } = older('fails'), db = new DatabaseSync(file);
  db.exec('CREATE TABLE campus_records (x TEXT)'); // in the way of the second half of the step
  db.close();
  for (let i = 0; i < 3; i++) assert.throws(() => new Store(file), /campus_records already exists/);
  assert.deepEqual([all(), rows(file)], [['before-campus.db'], [step, 300, 'ok', 0]]);
});

test('without a copy there is no upgrade, and it says why', () => {
  const { file, all, rows, backups } = older('full');
  fs.writeFileSync(backups, 'a file where the folder should be');
  assert.throws(() => new Store(file), /left as it is.*could not be written to .*backups: EEXIST/s);
  assert.deepEqual(rows(file), [step, 300, 'ok', 0], 'nothing was changed');
  fs.rmSync(backups);
  fs.mkdirSync(backups, { mode: 0o500 });
  if (process.getuid?.() !== 0) assert.throws(() => new Store(file), /EACCES/);
  fs.chmodSync(backups, 0o700);
  new Store(file).close();
  assert.deepEqual([all(), rows(file)[0]], [['before-campus.db'], migrations.length], 'once it can be made, it goes on');
});

test('version one is copied intact and its choices and old prefixes survive conversion', async () => {
  const { file, at, all } = older('towns', step + 1);
  const old = JSON.stringify({
    format: 1, seed: 'sun', buildings: [{ id: 'b:shop', project: 'shop', hue: 7, style: 'brick', landmark: 'rocket', label: 'The mill' }],
    rooms: [{ id: 'r:shop\nCH', building: 'b:shop', kind: 'task', prefix: 'CH', name: 'Checkout', hue: 4, motif: 'library', label: 'Books' }],
  });
  const db = new DatabaseSync(file);
  db.prepare('INSERT INTO campus VALUES (1, ?)').run(old);
  db.close();
  const one = await boot({ file });
  const t = one.town(townId('shop'))!, b = one.building(buildingId('shop', 'CH'))!;
  assert.deepEqual([one.config().seed, t.hue, t.style, t.landmark, t.label, b.hue, b.motif, b.label], ['sun', 7, 'brick', 'rocket', 'The mill', 4, 'library', 'Books']);
  assert.ok(t.closed && b.closed);
  assert.equal(one.hub.campus.former('shop').get('checkout'), 'CH');
  await one.stop();
  assert.deepEqual(all(), ['before-campus-v2.db']);
  for (const f of [file, at('before-campus-v2.db')]) {
    const copy = new DatabaseSync(f, { readOnly: true });
    assert.equal(copy.prepare('SELECT config FROM campus').get()!.config, old);
    assert.equal(copy.prepare("SELECT count(*) n FROM sqlite_master WHERE name = 'campus_v2'").get()!.n, Number(f === file));
    copy.close();
  }
});

test('a database with towns is copied, too, before it learns about usage and effort', () => {
  const { file, at, all, rows } = older('effort', migrations.findIndex((m) => m.includes('CREATE TABLE usage ')));
  new Store(file).close();
  new Store(file).close();
  assert.deepEqual([all(), rows(at('before-usage-and-effort.db')), rows(file)[0]], [['before-usage-and-effort.db'], [migrations.length - 2, 300, 'ok', 1], migrations.length]);
});

test('unreadable legacy campus cannot stop the app, and a seat edit can immediately follow a launch', async () => {
  const { file } = older('damaged', step + 1), db = new DatabaseSync(file);
  db.exec("INSERT INTO campus VALUES (1, 'not JSON')");
  db.close();
  const { hub, config, start, seat } = await boot({ file });
  await start('Search');
  hub.campus.look();
  const desk = generate(config(), townId('shop')).buildings.find((b) => b.prefix)!.desks[1]!.id;
  const key = await start('Search');
  hub.campus.edit([{ type: 'seat', agent: key, desk }]);
  assert.equal(seat(key), desk);
  hub.campus.edit([{ type: 'hide', id: townId('shop') }]);
  assert.equal(seat(key), desk);
  assert.deepEqual(generate(config()).towns, []);
});

test('only open cards, empty tasks and listed projects appear, and an all-done task returns to its plot', async () => {
  const { hub, config, start, seat } = await boot();
  const a = await start('Checkout');
  await hub.addProject(shop);
  hub.campus.look();
  const b = config().buildings.find((x) => x.prefix)!;
  hub.edit(a, { taskState: 'done' });
  hub.campus.look();
  assert.ok(!seat(a));
  assert.equal(generate(config(), townId('shop')).buildings.length, 1);
  assert.equal(hub.campus.entities().tasks.length, 0);
  hub.edit(a, { taskState: 'active' });
  hub.campus.look();
  assert.deepEqual(config().buildings.find((x) => x.id === b.id), b);
});

test('a director on its own cannot keep an unlisted project on the map, while a new empty task can', async () => {
  const { hub, config, seat } = await boot();
  const lead = await hub.launch('fake', { cwd: shop, prompt: 'say ready', directs: 'shop' });
  hub.campus.look();
  assert.equal(generate(config()).towns.length, 0);
  hub.addTask('shop', 'Research');
  hub.campus.look();
  assert.ok(seat(lead));
  const world = generate(config(), townId('shop'));
  assert.equal(world.buildings.filter((b) => b.prefix).length, 1);
  assert.equal(world.buildings.find((b) => b.prefix)!.name, 'Research');
  hub.removeTask('shop', 'Research');
  hub.campus.look();
  assert.equal(generate(config()).towns.length, 0);
  assert.equal(seat(lead), undefined);
});
