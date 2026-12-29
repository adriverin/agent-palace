import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import type { ProviderAdapter } from '@acc/core';
import { guides as claude } from '../../adapter-claude/src/guides.ts';
import { guides as codex } from '../../adapter-codex/src/guides.ts';
import { Guidance } from '../src/guides.ts';

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'acc-guides-')));
after(() => fs.rmSync(root, { recursive: true, force: true }));
let n = 0;
function world() {
  const home = path.join(root, String(++n)), folder = path.join(home, 'work', 'shop'), at = (f: string) => path.join(folder, f);
  for (const f of [folder, path.join(home, '.claude'), path.join(home, '.codex')]) fs.mkdirSync(f, { recursive: true });
  const one = (id: string, guides: ProviderAdapter['guides']) => ({ id, guides }) as ProviderAdapter;
  const g = new Guidance(() => [one('claude', (f) => claude(path.join(home, '.claude'), f)), one('codex', (f) => codex(path.join(home, '.codex'), f)), one('other', undefined)]);
  return { home, folder, at, g, read: (f: string) => fs.readFileSync(at(f), 'utf8'), write: (f: string, s: string) => fs.writeFileSync(at(f), s), file: async (id: string) => (await g.list(folder)).files.find((f) => f.id === id)! };
}
const who = async (w: ReturnType<typeof world>, id: string) => (await w.file(id)).readers.map((r) => `${r.id} ${r.read}`).join(', ');

test('which files there are, and who reads them', async () => {
  const w = world(), { files } = await w.g.list(w.folder);
  assert.deepEqual(files.map((f) => [f.id, f.exists, f.version]), [['project:CLAUDE.md', false, ''], ['project:CLAUDE.local.md', false, ''], ['project:AGENTS.md', false, ''], ['own:claude', false, ''], ['own:codex', false, '']]);
  assert.deepEqual(files.slice(3).map((f) => f.path), [path.join(w.home, '.claude/CLAUDE.md'), path.join(w.home, '.codex/AGENTS.md')]);
  assert.deepEqual((await w.g.list()).files.map((f) => f.id), ['own:claude', 'own:codex']);

  w.write('AGENTS.md', 'common');
  assert.equal(await who(w, 'project:AGENTS.md'), 'claude true, codex true');
  assert.deepEqual([(await w.file('project:CLAUDE.md')).begin, (await w.file('project:CLAUDE.local.md')).begin], ['@AGENTS.md\n', '@AGENTS.md\n'], 'or Claude would stop reading it');
  w.write('CLAUDE.md', 'Read `@AGENTS.md` some day');
  assert.equal(await who(w, 'project:AGENTS.md'), 'claude false, codex true');
  assert.match((await w.file('project:AGENTS.md')).readers[0]!.note!, /because there is CLAUDE\.md/);
  w.write('CLAUDE.md', '# Shop\n@AGENTS.md\n');
  assert.equal(await who(w, 'project:AGENTS.md'), 'claude true, codex true');
  fs.rmSync(w.at('CLAUDE.md'));
  fs.writeFileSync(path.join(w.home, 'work/CLAUDE.md'), 'above');
  assert.equal(await who(w, 'project:AGENTS.md'), 'claude false, codex true');
  fs.writeFileSync(w.at('AGENTS.override.md'), 'x');
  assert.equal(await who(w, 'project:AGENTS.md'), 'claude false, codex false');
});

test('a change made elsewhere is never overwritten', async () => {
  const w = world();
  await w.g.save(w.folder, 'project:CLAUDE.md', 'one', '');
  assert.equal(w.read('CLAUDE.md'), 'one');
  const { version } = await w.file('project:CLAUDE.md');
  await assert.rejects(w.g.save(w.folder, 'project:CLAUDE.md', 'new', ''), { code: 'changed' }, 'it is there by now');
  w.write('CLAUDE.md', 'by an editor');
  await assert.rejects(w.g.save(w.folder, 'project:CLAUDE.md', 'two', version), { code: 'changed' });
  assert.equal(w.read('CLAUDE.md'), 'by an editor');
  const now = await w.file('project:CLAUDE.md');
  // Two pages at once: only one of them can be first.
  const both = await Promise.allSettled([w.g.save(w.folder, 'project:CLAUDE.md', 'a', now.version), w.g.save(w.folder, 'project:CLAUDE.md', 'b', now.version)]);
  assert.deepEqual([both.map((r) => r.status), w.read('CLAUDE.md')], [['fulfilled', 'rejected'], 'a']);
  fs.rmSync(w.at('CLAUDE.md'));
  await assert.rejects(w.g.save(w.folder, 'project:CLAUDE.md', 'c', now.version), { code: 'changed' }, 'removed elsewhere');
  assert.deepEqual(fs.readdirSync(w.folder), [], 'nothing half done is left');
});

test('a link stays one, and mode and line ends stay as they are', async () => {
  const w = world();
  fs.writeFileSync(w.at('AGENTS.md'), 'a\r\nb\r\n', { mode: 0o600 });
  fs.symlinkSync('AGENTS.md', w.at('CLAUDE.md'));
  const f = await w.file('project:CLAUDE.md');
  assert.deepEqual([f.target, f.text, f.locked], [w.at('AGENTS.md'), 'a\nb\n', undefined]);
  assert.equal(await who(w, 'project:AGENTS.md'), 'claude true, codex true');
  const after = await w.g.save(w.folder, f.id, 'a\nc\n', f.version);
  assert.ok(fs.lstatSync(w.at('CLAUDE.md')).isSymbolicLink());
  assert.equal(w.read('AGENTS.md'), 'a\r\nc\r\n');
  assert.equal(fs.statSync(w.at('AGENTS.md')).mode & 0o777, 0o600);
  assert.deepEqual(after.files.slice(0, 3).map((x) => x.text), ['a\nc\n', '', 'a\nc\n']);
});

test('nothing else can be written', async () => {
  const w = world();
  w.write('package.json', '{}');
  for (const id of ['project:package.json', 'project:../x', w.at('CLAUDE.md'), 'own:other', '']) await assert.rejects(w.g.save(w.folder, id, 'x', ''), /no such file/);
  fs.symlinkSync('package.json', w.at('CLAUDE.md'));
  const f = await w.file('project:CLAUDE.md');
  assert.match(f.locked!, /another name/);
  assert.equal(f.text, '', 'nor read');
  await assert.rejects(w.g.save(w.folder, f.id, 'x', f.version), /another name/);
  fs.symlinkSync(path.join(w.home, 'gone/AGENTS.md'), w.at('AGENTS.md'));
  assert.match((await w.file('project:AGENTS.md')).locked!, /not there/);
  fs.mkdirSync(w.at('CLAUDE.local.md'));
  assert.match((await w.file('project:CLAUDE.local.md')).locked!, /not a file/);
  assert.equal(w.read('package.json'), '{}');
  fs.rmdirSync(w.at('CLAUDE.local.md'));
  fs.writeFileSync(w.at('CLAUDE.local.md'), Buffer.from([0xff, 0xfe, 0x41]));
  assert.match((await w.file('project:CLAUDE.local.md')).locked!, /UTF-8/);
});
