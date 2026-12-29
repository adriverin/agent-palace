import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { deflateSync } from 'node:zlib';
import { readFiles, readPassed, type HistoryItem } from '@acc/core';
import { FakeAdapter, FakeProvider } from '@acc/core/testing';
import { Hub, Store } from '../src/index.ts';
import { Files, limits, suggest, type Uploaded } from '../src/files.ts';
import { retell } from '../src/retell.ts';

const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'acc-files-')));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
let n = 0;
/** A PNG without a checksum that is right, which is enough to be known as one. */
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const folder = (name = `home${++n}`) => { const f = path.join(dir, name); fs.mkdirSync(f, { recursive: true }); return f; };
async function add(files: Files, name: string, data: Buffer, piece = 1000): Promise<Extract<Uploaded, { path: string }>> {
  let r: Uploaded = await files.put({ name, size: data.length, at: 0, data: data.subarray(0, piece).toString('base64') });
  while ('id' in r) r = await files.put({ id: r.id, at: r.at, data: data.subarray(r.at, r.at + piece).toString('base64') });
  return r;
}
/** A real PNG of one colour. */
function picture(width: number, height: number): Buffer {
  const table = Array.from({ length: 256 }, (_, i) => { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b: Buffer) => { let c = 0xffffffff; for (const x of b) c = table[(c ^ x) & 255]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type: string, body: Buffer) => { const all = Buffer.concat([Buffer.from(type), body]), size = Buffer.alloc(4), sum = Buffer.alloc(4); size.writeUInt32BE(body.length); sum.writeUInt32BE(crc(all)); return Buffer.concat([size, all, sum]); };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0); head.writeUInt32BE(height, 4); head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), chunk('IHDR', head), chunk('IDAT', deflateSync(Buffer.alloc((width * 3 + 1) * height, 200))), chunk('IEND', Buffer.alloc(0))]);
}

test('a file comes in pieces, is kept privately, and nothing else can be shown or removed', async () => {
  const home = folder(), files = new Files(home), data = Buffer.from(Array.from({ length: 5000 }, (_, i) => i % 256));
  const r = await add(files, '../../.etc/pass:wd\n.txt', data);
  assert.equal(path.dirname(path.dirname(r.path)), files.folder);
  assert.deepEqual([r.name, r.size, r.image], ['-..-.etc-pass-wd .txt', 5000, false]);
  assert.deepEqual(fs.readFileSync(r.path), data);
  assert.deepEqual([fs.statSync(r.path).mode & 0o777, fs.statSync(path.dirname(r.path)).mode & 0o777], [0o600, 0o700]);

  const image = await add(files, 'image.png', png);
  assert.equal(image.image, true);
  assert.deepEqual(await files.preview(image.path), { type: 'image/png', data: png.toString('base64') });
  const own = path.join(home, 'own.png');
  fs.writeFileSync(own, png);
  fs.symlinkSync(own, path.join(path.dirname(r.path), 'link.png'));
  for (const f of [own, path.join(path.dirname(r.path), 'link.png'), `${files.folder}/../own.png`, r.path, path.join(files.folder, 'none.png')]) assert.equal(await files.preview(f), null, f);

  await files.remove(own);
  await files.remove(path.join(files.folder, '..', 'own.png'));
  assert.ok(fs.existsSync(own));
  await files.remove(r.path);
  assert.ok(!fs.existsSync(path.dirname(r.path)));
  await files.give('x', [image.path], home);
  await files.remove(image.path);
  assert.ok(fs.existsSync(image.path), 'what was sent belongs to a conversation');
});

test('uploads have limits, and one that is not whole is refused', async () => {
  const files = new Files(folder());
  await assert.rejects(files.put({ name: 'big.zip', size: limits.one + 1, at: 0, data: '' }), /big\.zip has 50 MB\. A file can have 50 MB\. If it lies on this computer/);
  await assert.rejects(files.put({ name: 'x', at: 0, data: '' }), /not the beginning/);
  const r = await files.put({ name: 'x', size: 10, at: 0, data: Buffer.alloc(4).toString('base64') }) as { id: string; at: number };
  assert.equal(r.at, 4);
  await assert.rejects(files.put({ id: r.id, at: 0, data: 'AAAA' }), /as a whole/);
  await assert.rejects(files.put({ id: r.id, at: 4, data: Buffer.alloc(7).toString('base64') }), /as a whole/);
  await assert.rejects(files.put({ id: 'other', at: 0, data: 'AAAA' }), /as a whole/);
  assert.equal((await add(files, 'empty.txt', Buffer.alloc(0))).size, 0);
  for (let i = files['open'].size; i < limits.atOnce; i++) await files.put({ name: 'x', size: 10, at: 0, data: 'AAAA' });
  await assert.rejects(files.put({ name: 'x', size: 10, at: 0, data: '' }), /Too many files at once/);
});

test('what was never sent goes after a week, and what a card needs stays', async () => {
  const files = new Files(folder()), [old, sent, planned, fresh] = await Promise.all(['old', 'sent', 'planned', 'fresh'].map((f) => add(files, f, Buffer.from('x')))) as [Extract<Uploaded, { path: string }>, ...Extract<Uploaded, { path: string }>[]];
  await files.give('x', [sent!.path], dir);
  const long = new Date(Date.now() - 8 * 24 * 3_600_000);
  for (const f of [old, sent!, planned!]) fs.utimesSync(path.dirname(f.path), long, long);
  await files.tidy([planned!.path]);
  assert.deepEqual([old, sent!, planned!, fresh!].map((f) => fs.existsSync(f.path)), [false, true, true, true]);
});

test('an agent gets paths, and images also as images', async () => {
  const cwd = folder('project'), files = new Files(folder());
  fs.writeFileSync(path.join(cwd, 'notes.md'), 'x');
  fs.writeFileSync(path.join(cwd, 'shot.png'), png);
  fs.writeFileSync(path.join(cwd, 'fake.png'), 'text');
  const given = await files.give('Look', ['notes.md', path.join(cwd, 'shot.png'), './shot.png', 'fake.png'], cwd);
  assert.deepEqual(given.images, [{ path: path.join(cwd, 'shot.png'), type: 'image/png' }]);
  assert.deepEqual(readFiles(given.text), { text: 'Look', files: [{ path: path.join(cwd, 'notes.md') }, { path: path.join(cwd, 'shot.png'), seen: true }, { path: path.join(cwd, 'fake.png') }] });
  await assert.rejects(files.give('x', ['gone.txt'], cwd), /is not there: .*gone\.txt/);
  await assert.rejects(files.give('x', ['.'], cwd), /not a file/);
  await assert.rejects(files.give('x', Array.from({ length: 21 }, (_, i) => `${i}`), cwd), /A prompt can have 20/);
  assert.deepEqual(await files.give('x', undefined, cwd), { text: 'x', images: [] });
});

test('a large image is made smaller for the model, and the agent gets the path of the first one', { skip: process.platform !== 'darwin' }, async () => {
  const cwd = folder('large'), files = new Files(folder()), file = path.join(cwd, 'wide.png');
  fs.writeFileSync(file, picture(3000, 600));
  const { text, images: [image] } = await files.give('Look', [file], cwd);
  assert.deepEqual(readFiles(text).files, [{ path: file, seen: true }]);
  assert.ok(image!.path.startsWith(files.folder));
  assert.match(execFileSync('sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', image!.path], { encoding: 'utf8' }), /pixelWidth: 2000\s+pixelHeight: 400/);
  assert.equal(fs.statSync(file).size, picture(3000, 600).length, 'the file itself stays as it is');
  fs.writeFileSync(path.join(cwd, 'broken.png'), png.subarray(0, 40));
  assert.equal((await files.give('Look', [path.join(cwd, 'broken.png')], cwd)).images.length, 1, 'what cannot be measured goes as it is');
});

test('on Linux a large image goes by its path alone', { skip: process.platform === 'darwin' }, async () => {
  const cwd = folder('large'), files = new Files(folder()), wide = path.join(cwd, 'wide.png'), small = path.join(cwd, 'small.png');
  fs.writeFileSync(wide, picture(3000, 600));
  fs.writeFileSync(small, picture(2000, 600));
  const { text, images } = await files.give('Look', [wide, small], cwd);
  assert.deepEqual([readFiles(text).files, images], [[{ path: wide }, { path: small, seen: true }], [{ path: small, type: 'image/png' }]]);
});

test('files are found by a part of their name or path', async () => {
  const cwd = folder('repo');
  for (const f of ['src/deep/Button.tsx', 'src/button.css', 'docs/how to.md', 'node_modules/x/button.js', '.hidden/button']) { fs.mkdirSync(path.dirname(path.join(cwd, f)), { recursive: true }); fs.writeFileSync(path.join(cwd, f), ''); }
  const seen = ['src/button.css', 'src/deep/Button.tsx'];
  assert.deepEqual(await suggest(cwd, 'button'), seen);
  assert.deepEqual(await suggest(cwd, 'deep but'), [seen[1]]);
  assert.equal((await suggest(cwd, '')).length, 3);
  execFileSync('git', ['init', '-q'], { cwd });
  fs.writeFileSync(path.join(cwd, '.gitignore'), 'node_modules\n.hidden\n');
  assert.deepEqual(await suggest(cwd, 'button'), seen, 'as git sees it');
});

test('looking for files starts no program that the settings of a repository name', async () => {
  const shop = folder(), ran = path.join(dir, 'ran'), hook = path.join(dir, 'hook.sh'), git = (...a: string[]) => execFileSync('git', a, { cwd: shop });
  fs.writeFileSync(hook, `#!/bin/sh\ntouch '${ran}'\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(shop, 'a.txt'), '');
  git('init', '-q'); git('add', '-A'); git('config', 'core.fsmonitor', hook);
  assert.deepEqual(await suggest(shop, 'a'), ['a.txt']);
  assert.equal(fs.existsSync(ran), false);
  git('status');
  assert.ok(fs.existsSync(ran), 'it would have been started');
});

test('a very long name, and an image that is too large to show', async () => {
  const files = new Files(folder()), r = await add(files, `${'写'.repeat(300)}.png`, png), long = await add(files, `${'a'.repeat(300)}.png`, png);
  assert.deepEqual([r.name, long.name], [`${'写'.repeat(78)}.png`, `${'a'.repeat(116)}.png`]);
  assert.deepEqual([r.image, (await files.preview(r.path))?.type], [true, 'image/png']);
  fs.truncateSync(r.path, limits.shown + 1);
  assert.equal(await files.preview(r.path), null);
});

test('files go with every kind of prompt, stay in the conversation, and their images can be shown', async () => {
  const cwd = folder('work'), home = folder(), file = path.join(home, 'm.db'), worlds = [new FakeProvider(), new FakeProvider()];
  fs.writeFileSync(path.join(cwd, 'shot.png'), png);
  fs.writeFileSync(path.join(cwd, 'log.txt'), 'x');
  const boot = async () => {
    const store = new Store(file), one = new FakeAdapter('claude', worlds[0], 'claude'), two = new FakeAdapter('codex', worlds[1], 'codex'), hub = new Hub(store, [one, two], { info: path.join(home, 'daemon.json'), settle: 5 });
    await hub.start();
    return { hub, one, two, stop: async () => (await hub.stop(), store.close()) };
  };
  const a = await boot(), key = await a.hub.launch('claude', { cwd, prompt: '', files: ['shot.png'] }), s = () => a.hub.sessions.get(key)!;
  assert.deepEqual([s().name, s().prompt, s().standIn], ['shot.png', 'shot.png', true]);
  assert.equal(a.one.given!.reads, path.join(home, 'files'));
  await a.hub.send(key, 'say yes', false, '', { files: ['log.txt', 'shot.png'] });
  assert.deepEqual([s().prompt, s().said], ['say yes', 'yes']);
  await assert.rejects(a.hub.send(key, 'say no', false, '', { files: ['gone'] }), /not there/);
  await assert.rejects(a.hub.send(key, ''), /empty/);
  assert.equal(s().said, 'yes');
  await a.hub.send(key, 'look');

  const shown = async (h: Hub, items: HistoryItem[]) => Promise.all(items.filter((i) => i.images).map(async (i) => [i.role, i.images, !!(await h.image(key, i.id, 0)), await h.image(key, i.id, 1)]));
  assert.deepEqual(await shown(a.hub, await a.hub.history(key)), [['user', 1, true, null], ['user', 1, true, null], ['tool', 1, true, null]]);
  assert.equal(await a.hub.image(key, path.join(cwd, 'shot.png'), 0), null);

  // Another kind of agent goes on, and is told which files there were.
  await a.hub.continueWith(key, 'codex', 'say on', '', { files: ['shot.png'] });
  assert.equal(readFiles(readPassed((await worlds[1]!.sessions.values().next().value!.history)[0]!.text).text).files.length, 1);
  assert.match(retell([{ id: '1', role: 'user', text: (await a.hub.history(key))[2]!.text }], []), /USER: say yes\n\(With these files: .*log\.txt, .*shot\.png\)/);
  assert.equal((await shown(a.hub, await a.hub.history(key))).filter((x) => x[2]).length, 4, 'also those of the agent before');

  // One that starts later keeps its files over a restart.
  const first = await a.hub.launch('codex', { cwd, prompt: 'hang' }), next = a.hub.chain.plan({ adapter: 'claude', cwd, prompt: 'say later', files: ['log.txt'], after: [first] });
  a.hub.chain.replan(next, { files: ['log.txt', 'shot.png'] });
  await a.stop();
  const b = await boot();
  assert.deepEqual(b.hub.chain.planned.get(next)!.files, ['log.txt', 'shot.png']);
  fs.renameSync(path.join(cwd, 'log.txt'), path.join(cwd, 'log2.txt'));
  await assert.rejects(b.hub.chain.start(next), /not there/);
  assert.equal(b.hub.chain.planned.get(next)!.state, 'failed');
  const started = await b.hub.chain.start(next, 'say now', ['shot.png']);
  assert.deepEqual([(await b.hub.history(started))[0]!.images, b.hub.sessions.get(started)!.said], [1, 'now']);
  await b.stop();
});
