import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { FakeAdapter, Recorder } from '@acc/core/testing';
import { ClaudeAdapter } from '../src/index.ts';
import { copyConversation } from '../src/move.ts';
import { fakeCli, fakeQuery, fixture } from './fakes.ts';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-move-'));
after(() => fs.rmSync(root, { recursive: true, force: true }));
let n = 0;
const line = (uuid: string, type = 'user') => `${JSON.stringify({ type, uuid, message: { content: uuid } })}\n`;

function accounts() {
  const [one, two] = ['one', 'two'].map((a) => path.join(root, `${++n}-${a}`)) as [string, string], id = randomUUID(), at = (home: string, f = `${id}.jsonl`) => path.join(home, 'projects/-work-shop', f);
  fs.mkdirSync(at(one, id + '/tool-results'), { recursive: true });
  fs.writeFileSync(at(one), line('a') + line('b', 'assistant'), { mode: 0o600 });
  fs.writeFileSync(at(one, id + '/tool-results/x.txt'), 'long output');
  fs.mkdirSync(path.join(one, 'tasks', id), { recursive: true });
  fs.writeFileSync(path.join(one, 'tasks', id, '1.json'), '{}');
  return { one, two, id, at, read: (home: string) => fs.readFileSync(at(home), 'utf8') };
}

test('a conversation is copied whole, stays private, and goes back and forth', async () => {
  const { one, two, id, at, read } = accounts();
  await copyConversation(id, one, two);
  assert.equal(read(two), read(one));
  assert.equal(fs.statSync(at(two)).mode & 0o777, 0o600);
  assert.equal(fs.readFileSync(at(two, `${id}/tool-results/x.txt`), 'utf8'), 'long output');
  assert.ok(fs.existsSync(path.join(two, 'tasks', id, '1.json')), 'its plan');
  assert.deepEqual(fs.readdirSync(path.dirname(at(two))).sort(), [id, `${id}.jsonl`], 'nothing half done is left');
  fs.appendFileSync(at(two), line('c'));
  fs.appendFileSync(at(one), `${JSON.stringify({ type: 'last-prompt', uuid: 'note' })}\n`); // what Claude adds when it closes
  await copyConversation(id, two, one);
  assert.equal(read(one), read(two));
});

test('what was said only under the other account is never overwritten', async () => {
  const { one, two, id, at, read } = accounts();
  await copyConversation(id, one, two);
  fs.appendFileSync(at(two), line('only there'));
  fs.appendFileSync(at(one), line('only here'));
  const before = read(two);
  await assert.rejects(copyConversation(id, one, two), { code: 'not_possible', message: /also gone on under the other account/ });
  assert.equal(read(two), before);
});

test('a conversation that is not there, or an id that leads elsewhere', async () => {
  const { one, two } = accounts();
  await assert.rejects(copyConversation(randomUUID(), one, two), /has not stored/);
  await assert.rejects(copyConversation('../../x', one, two), /not the id/);
});

test('the other account resumes it under the same id, and says that this is meant', async () => {
  const { one, two, id } = accounts(), { query, log } = fakeQuery(fixture('claude-approvals')), cli = fakeCli();
  const from = new ClaudeAdapter({ cli: fakeCli(), configDir: one }), to = new ClaudeAdapter({ id: 'claude-two', cli, query, configDir: two });
  await to.start(new Recorder());
  await assert.rejects(to.adopt(id, new FakeAdapter()), /another Claude account/);
  cli.list = [{ sessionId: id, cwd: '/work/shop', status: 'idle' }];
  await assert.rejects(to.adopt(id, from), /open under that account already/);
  cli.list = [];
  await to.adopt(id, from);
  await to.attach(id, { cwd: '/work/shop' });
  assert.deepEqual([log.options.resume, log.options.extraArgs, log.options.env.CLAUDE_CONFIG_DIR], [id, { 'allow-account-switch': null }, two]);
  await to.stop();
});
