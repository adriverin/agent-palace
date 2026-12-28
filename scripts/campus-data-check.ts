// The campus without a browser: places, edits, restart, and the file out of one app and into another. Two
// daemons with scripted agents, on free ports, in a folder that is deleted at the end. Calls no model.
//   node scripts/campus-data-check.ts [--keep <folder>]   keeps the three files, to look at
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { deskId, generate, castle, theMap, type CampusCheck, type CampusConfig, type CampusExport, type CampusLevel, type CampusMap } from '@acc/campus/world';
import type { FakeProvider } from '@acc/core/testing';
import { Store, type Change, type Client } from '@acc/daemon';
import { bigCampus } from '../packages/daemon/test/big-campus.ts';
import { fill, startDemo, type Demo } from './demo.ts';

const folder = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'acc-campus-data-'))), keep = process.argv.indexOf('--keep'), out = keep > 0 ? process.argv[keep + 1] : undefined;
const at = (name: string) => { const f = path.join(folder, name); fs.mkdirSync(f, { recursive: true }); return f; };
const soon = (ms = 120) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
async function check(what: string, f: () => unknown) {
  const from = performance.now();
  try {
    await f();
    console.log(`  ok    ${what} (${Math.round(performance.now() - from)} ms)`);
  } catch (e) {
    failed++;
    console.log(`  FAIL  ${what}\n${(e as Error).stack}`);
  }
}
const running: { demo: Demo; client: Client }[] = [];
async function app(name: string, o: { store?: Store; worlds?: FakeProvider[] } = {}) {
  const demo = await startDemo({ folder: at(name), settle: 20, ...o }), client = await demo.client(), told: CampusConfig[] = [];
  const hear = (c: Change): void => { if (c.type === 'together') c.changes.forEach(hear); else if (c.type === 'campus') told.push(c.campus); };
  client.onChange = hear;
  await client.call('snapshot');
  running.push({ demo, client });
  return { demo, client, told, campus: async () => (await client.call('snapshot')).campus as CampusConfig, stop: async () => { running.splice(running.findIndex((r) => r.demo === demo), 1); client.close(); await demo.hub.stop(); await demo.server.close(); } };
}
const write = (level: CampusLevel, { file }: CampusExport) => { if (out) { fs.mkdirSync(out, { recursive: true }); fs.writeFileSync(path.join(out, `${level}.json`), `${JSON.stringify(file, null, 2)}\n`); } };
const answer = (c: CampusCheck, where: string): CampusMap => ({ projects: Object.fromEntries(c.projects.map((p) => [p.name, { name: p.suggested, folder: where }])), agents: Object.fromEntries(c.agents.map((a) => [a.id, a.suggested ?? 'claude'])) });
const seat = (c: CampusConfig, agent: string) => { const d = c.desks.find((d) => d.agent === agent); return d && deskId(d.building, d.spot); };

try {
  const file = path.join(folder, 'one.db'), worlds: FakeProvider[] = [];
  let store = new Store(file), one = await app('one', { store });
  worlds.push(...one.demo.worlds);
  const keys = await fill(one.demo, at('work'));
  await soon();
  let was = await one.campus();

  await check('each open agent has a desk in the right world and every page is told', () => {
    const desks = was.desks, all = desks.map((d) => deskId(d.building, d.spot));
    assert.equal(new Set(all).size, all.length);
    const open = one.demo.hub.campus.entities().agents;
    for (const [who, key] of Object.entries(keys)) assert.equal(!!seat(was, key), open.some((a) => a.key === key), who);
    assert.deepEqual(one.told.at(-1), was);
    const map = generate(was), worlds = [map, ...map.towns.map((t) => generate(was, t.id))];
    assert.deepEqual(map.buildings.map((b) => b.id), [castle]);
    const shown = new Set(worlds.flatMap((w) => w.buildings).flatMap((b) => b.desks).flatMap((d) => d.agent ?? []));
    assert.deepEqual(shown, new Set(open.map((a) => a.key)));
    assert.ok(desks.every((d) => !d.agent || shown.has(d.agent)));
    console.log(`        ${map.towns.length} towns, ${was.buildings.filter((b) => !b.closed).length} buildings, ${shown.size} agents, ${worlds.reduce((n, w) => n + w.props.length, 0)} things`);
  });
  await check('a hidden town keeps its desks and stays out of a file', async () => {
    const t = was.towns.find((t) => !t.closed)!;
    await one.client.call('campus_edit', { edits: [{ type: 'hide', id: t.id }] });
    const hidden = await one.campus();
    assert.deepEqual(hidden.desks, was.desks);
    assert.equal(generate(hidden, t.id).place, theMap);
    const out: CampusExport = await one.client.call('campus_export', { level: 'blueprint' });
    assert.ok(out.left.some((s) => s.includes('hidden project')));
    assert.ok(!out.file.towns.some((p) => p.project === t.project));
    await one.client.call('campus_edit', { edits: [{ type: 'show', id: t.id }] });
    assert.deepEqual(await one.campus(), was);
  });
  await check('one more agent moves nobody, and a planned one keeps its desk when it starts', async () => {
    const plan = await one.client.call('plan', { adapter: 'claude', cwd: path.join(folder, 'work', 'shop'), prompt: 'say ready', task: 'Ship version 2.4', after: [keys.working], starts: 'itself' });
    await soon();
    const now = await one.campus(), desk = seat(now, plan.key);
    assert.ok(desk);
    for (const d of was.desks) assert.deepEqual(now.desks.find((x) => x.agent === d.agent), d);
    const { key } = await one.client.call('start_planned', { key: plan.key });
    await soon();
    assert.equal(seat(await one.campus(), key), desk);
  });
  await check('edits come as one change, and one that cannot be changes nothing', async () => {
    was = await one.campus();
    const [a, b] = was.towns.filter((x) => !x.closed), before = one.told.length;
    await one.client.call('campus_edit', { edits: [{ type: 'rename', id: a!.id, name: 'The mill' }, { type: 'swap', id: a!.id, with: b!.id }] });
    const now = await one.campus();
    assert.equal(one.told.length, before + 1);
    assert.deepEqual([now.towns.find((x) => x.id === a!.id)!.plot, now.towns.find((x) => x.id === a!.id)!.label], [b!.plot, 'The mill']);
    await assert.rejects(one.client.call('campus_edit', { edits: [{ type: 'recolour', id: a!.id, hue: 1 }, { type: 'move', id: b!.id, plot: { col: 0, row: 0 } }] }), /not free/);
    assert.deepEqual(await one.campus(), now);
  });
  await check('after a restart open cards keep their desks and closed terminals have none', async () => {
    was = await one.campus();
    await one.stop();
    store.close();
    store = new Store(file);
    one = await app('one', { store, worlds });
    await soon();
    const now = await one.campus();
    assert.deepEqual(now.towns, was.towns);
    assert.deepEqual(now.buildings, was.buildings);
    for (const d of was.desks) if (d.agent) {
      const s = one.demo.hub.sessions.get(d.agent);
      const closed = s?.connection === 'stored' && s.origin !== 'app';
      assert.equal(seat(now, d.agent), closed ? undefined : deskId(d.building, d.spot), d.agent);
    }
  });

  const files = {} as Record<CampusLevel, CampusExport>;
  await check('three files, none of them with a folder of this Mac, an account or a name of the user in it', async () => {
    // As agents do say it: with a key and a path.
    const key = `ghp_${'Zz9Yy8Xx7Ww6Vv5Uu4Tt3Ss2Rr1Qq0'}`;
    await one.client.call('plan', { adapter: 'claude-account2', cwd: path.join(folder, 'work', 'shop'), prompt: `Use ${key} in ${folder}/work/shop and ${os.homedir()}/.netrc`, task: 'Ship version 2.4' });
    for (const level of ['blueprint', 'template', 'snapshot'] as const) {
      files[level] = await one.client.call('campus_export', { level });
      assert.equal(files[level].file.version, 2);
      const text = JSON.stringify(files[level].file);
      for (const no of [folder, os.homedir(), key, 'account2']) assert.ok(!text.includes(no), `${level}: ${no}`);
      write(level, files[level]);
      console.log(`        ${level}: ${(text.length / 1000).toFixed(1)} kB${level === 'snapshot' ? `\n          - ${files[level].left.join('\n          - ')}` : ''}`);
    }
    assert.equal(JSON.stringify(await one.client.call('campus_export', { level: 'blueprint' })), JSON.stringify(files.blueprint), 'twice the same');
  });
  await check('into an empty app: the same campus, only planned cards, and nothing starts', async () => {
    const two = await app('two'), { file } = files.snapshot, report: CampusCheck = await two.client.call('campus_check', { file });
    assert.deepEqual(report.problems, []);
    generate(report.preview!);
    const got = await two.client.call('campus_import', { file, map: answer(report, at('theirs')) });
    await soon(200);
    const { hub, claude, codex, second } = two.demo, cards = [...hub.chain.planned.values()], now = await two.campus();
    console.log(`        ${got.projects.length} projects, ${got.planned} planned cards`);
    assert.equal(hub.sessions.size, 0);
    assert.deepEqual([claude, codex, second].map((a) => a.given), [null, null, null]);
    assert.ok(cards.length === got.planned && cards.every((p) => p.starts === 'ok' && p.approvals !== 'automatic' && p.imported && p.cwd === at('theirs')));
    const here = await one.campus(), places = (c: CampusConfig) => [c.towns.filter((t) => !t.closed && !t.hidden), c.buildings.filter((b) => !b.closed)];
    assert.deepEqual(places(now), places(here));
    const talked = cards.map((p) => p.key).find((k) => hub.campus.record(k)?.conversation?.length);
    assert.ok((await two.client.call('campus_record', { key: talked })).conversation.length, 'what was said can be read');
    // Even the page has to show that the user had the prompt before them.
    const card = cards.find((p) => p.adapterId === 'claude' && p.prompt)!;
    await assert.rejects(two.client.call('start_planned', { key: card.key }), /read the prompt/);
    assert.deepEqual([hub.sessions.size, claude.given], [0, null]);
    assert.ok(hub.sessions.has((await two.client.call('start_planned', { key: card.key, prompt: card.prompt })).key));
    await two.stop();
  });
  await check('out, in and out again is the same blueprint, byte by byte', async () => {
    const two = await app('three'), { file } = files.blueprint;
    await two.client.call('campus_import', { file, map: answer(await two.client.call('campus_check', { file }), at('theirs')) });
    await soon();
    assert.equal(JSON.stringify((await two.client.call('campus_export', { level: 'blueprint' })).file), JSON.stringify(file));
    await two.stop();
  });
  await check('into the app that it came from: a copy, as a district of its own', async () => {
    const before = await one.campus(), { file } = files.template, report: CampusCheck = await one.client.call('campus_check', { file });
    assert.ok(report.projects.every((p) => p.taken && p.suggested !== p.name));
    await one.client.call('campus_import', { file, map: answer(report, at('theirs')) });
    await soon();
    const now = await one.campus();
    assert.deepEqual(now.buildings.filter((b) => before.buildings.some((x) => x.id === b.id)), before.buildings);
    assert.deepEqual(now.towns.filter((t) => before.towns.some((x) => x.id === t.id)), before.towns);
    assert.equal(now.towns.length, before.towns.length + report.projects.length);
    assert.equal(now.buildings.length, before.buildings.length + file.buildings.filter((b) => b.project !== '*').length);
    generate(now);
  });
  await check('the largest file that is allowed is in within 2 seconds, and never keeps the app from answering for long', async () => {
    const two = await app('four'), file = bigCampus({ projects: 100, tasks: 1000, agents: 3000, after: 2, words: 900 });
    // Everything in the daemon waits while this does not tick. The page here is in the same process, so what it does with the answer counts as well.
    let last = performance.now(), longest = 0;
    const tick = setInterval(() => { const now = performance.now(); longest = Math.max(longest, now - last); last = now; }, 5), from = last;
    const report: CampusCheck = await two.client.call('campus_check', { file }), got = await two.client.call('campus_import', { file, map: answer(report, at('theirs')) }), took = performance.now() - from;
    await soon(300);
    clearInterval(tick);
    console.log(`        ${(JSON.stringify(file).length / 1e6).toFixed(1)} MB with ${got.projects.length} projects and ${got.planned} agents: ${Math.round(took)} ms, and never busy for more than ${Math.round(longest)} ms`);
    assert.deepEqual([report.problems, got.planned, two.demo.hub.sessions.size], [[], 3000, 0]);
    assert.ok(took < 2000 && longest < 700, 'too slow');
    await two.stop();
  });
  await check('a file that was changed by hand is refused with a sentence, and nothing happens', async () => {
    const before = await one.campus(), file = JSON.parse(JSON.stringify(files.blueprint.file));
    file.towns[1].plot = { ...file.towns[0].plot };
    const { problems } = (await one.client.call('campus_check', { file })) as CampusCheck;
    console.log(`        ${problems.join(' ')}`);
    assert.ok(problems.length);
    await assert.rejects(one.client.call('campus_import', { file, map: { projects: {}, agents: {} } }));
    assert.deepEqual(await one.campus(), before);
  });
  await one.stop();
  store.close();
} finally {
  for (const { demo, client } of running) { client.close(); await demo.hub.stop(); await demo.server.close(); }
  fs.rmSync(folder, { recursive: true, force: true });
}
console.log(failed ? `${failed} failed` : 'All good');
process.exit(failed ? 1 : 0);
