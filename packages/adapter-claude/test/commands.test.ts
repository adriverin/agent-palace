import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { AgentEventBody, Usage } from '@acc/core';
import { Recorder } from '@acc/core/testing';
import { claudeCli, claudeEnv } from '../src/cli.ts';
import { Compaction, heardLimits, toCommands, toUsage } from '../src/commands.ts';
import { ClaudeAdapter } from '../src/index.ts';
import { toHistory, translate } from '../src/translate.ts';
import { fakeCli, fakeQuery, type Line } from './fakes.ts';

async function setup(lines: Line[] = []) {
  const { query, log } = fakeQuery(lines), said: Usage[] = [], rec = Object.assign(new Recorder(), { usage: (u: Usage) => void said.push(u) });
  const adapter = new ClaudeAdapter({ query, cli: fakeCli(), pollMs: 10 });
  await adapter.start(rec);
  return { adapter, rec, log, said };
}
let n = 0;
const message = (m: object): Line => ({ kind: 'message', message: { uuid: `m${++n}`, parent_tool_use_id: null, ...m } });
const state = (state: string) => message({ type: 'system', subtype: 'session_state_changed', state });
const words = (text: string) => message({ type: 'assistant', message: { model: '<synthetic>', content: [{ type: 'text', text }] } });
const result = (o: object = {}) => message({ type: 'result', subtype: 'success', is_error: false, result: '', ...o });

test('a command that is no work: shown with its answer, and nothing else changes', async () => {
  const { adapter, rec } = await setup([
    state('running'), result({ is_error: true, result: 'Usage limit reached' }), state('idle'),
    state('running'), words('80% left. More?'), result(), state('idle'),
    state('running'), result({ is_error: true, result: 'Unknown model' }), state('idle'),
    state('running'), words('Done.'), result(), state('idle'),
  ]);
  const id = await adapter.launch({ cwd: '/work', prompt: 'build it' }), s = () => rec.sessions.get(id)!;
  await rec.until('the failure', () => s().execution === 'failed');
  await adapter.send(id, '/usage');
  await rec.until('the answer', () => rec.events.some((e) => e.kind === 'message' && e.text.startsWith('80%') && e.aside));
  await adapter.send(id, '/model nonsense');
  // Claude may only say it in the result.
  await rec.until('the error', () => rec.events.some((e) => e.kind === 'message' && e.text === 'Unknown model' && e.aside));
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual([s().execution, s().lastTurn?.error, s().prompt, s().question], ['failed', 'Usage limit reached', 'build it', null]);
  assert.deepEqual(rec.opened.map((i) => i.kind), ['failed'], 'no news about the work');
  // Commands that give work are like any prompt.
  await adapter.send(id, '/code-review high');
  await rec.until('the turn', () => s().execution === 'idle');
  assert.deepEqual([s().prompt, s().lastTurn?.outcome, s().taskState], ['/code-review high', 'completed', 'needs_review']);
  await adapter.stop();
});

test('a command and a prompt right after it: only the prompt counts', async () => {
  const { adapter, rec } = await setup([state('running'), words('80% left.'), result(), words('Built.'), result(), state('idle')]);
  const id = await adapter.launch({ cwd: '/work' });
  await Promise.all([adapter.send(id, '/usage'), adapter.send(id, 'build it')]);
  await rec.until('the turn', () => rec.sessions.get(id)!.lastTurn);
  assert.deepEqual(rec.events.flatMap((e) => (e.kind === 'message' && e.role === 'agent' ? [[e.text, !!e.aside]] : [])), [['80% left.', true], ['Built.', false]]);
  assert.equal(rec.events.filter((e) => e.kind === 'turn_ended').length, 1);
  assert.ok(rec.states.includes('working'), 'although Claude said that only before the command');
  await adapter.stop();
});

test('shortening the conversation is one step, whoever wanted it', () => {
  const c = new Compaction(), all = (...ms: object[]) => ms.flatMap((m) => c.message(m as any) ?? []) as Extract<AgentEventBody, { kind: 'tool' }>[];
  const begins = { type: 'system', subtype: 'status', status: 'compacting', uuid: 'a' };
  const good = all(begins, { type: 'system', subtype: 'status', status: null, compact_result: 'success', uuid: 'b' }, { type: 'system', subtype: 'compact_boundary', uuid: 'c', compact_metadata: { trigger: 'manual', pre_tokens: 31_200, post_tokens: 9000 } }, { type: 'result', uuid: 'd' });
  assert.deepEqual(good.map((e) => [e.toolId, e.status, e.output]), [['compact-a', 'started', undefined], ['compact-a', 'completed', '31k tokens before, 9k after']]);
  assert.deepEqual(all(begins, { type: 'system', subtype: 'status', status: null, compact_result: 'failed', compact_error: 'Not enough messages.', uuid: 'b' }).map((e) => [e.status, e.output]), [['started', undefined], ['failed', 'Not enough messages.']]);
  assert.equal(all(begins, { type: 'result', uuid: 'd' }).at(-1)!.status, 'failed', 'interrupted');
});

test('the list: what Claude offers here, without what makes no sense, and without running hooks', async () => {
  const { adapter, log } = await setup(), command = (name: string, o: object = {}) => ({ name, description: `Does ${name}`, argumentHint: '', ...o });
  log.commands = [command('usage', { aliases: ['cost'] }), command('fix', { argumentHint: '<issue>' }), command('clear'), command('color'), command('_internal'), command('old', { description: '(removed) Use /new' })];
  const wanted = [{ name: '/usage', about: 'Does usage', also: ['/cost'] }, { name: '/fix', about: 'Does fix', hint: '<issue>' }];
  assert.deepEqual(toCommands(log.commands), wanted);
  assert.deepEqual(await adapter.commands({ cwd: '/work' }), wanted);
  await adapter.commands({ cwd: '/work' });
  assert.equal(log.all.length, 1, 'remembered for a while');
  assert.deepEqual([log.options.cwd, log.options.settings, log.options.persistSession, log.closed], ['/work', { disableAllHooks: true }, false, 1]);
  assert.deepEqual(log.prompts, [], 'no prompt, so nothing of the plan');
  const id = await adapter.launch({ cwd: '/work' });
  log.commands = [command('later')];
  assert.deepEqual((await adapter.commands({ cwd: '/work', nativeId: id })).map((c) => c.name), ['/later'], 'one that runs is asked itself');
  assert.equal(log.all.length, 2);
  await adapter.stop();
});

test('models: the list of the account, and another one for a conversation that runs', async () => {
  const { adapter, rec, log } = await setup();
  log.models = [
    { value: 'default', resolvedModel: 'claude-opus-5-6', displayName: 'Default (recommended)', description: 'Opus 5.6' }, { value: 'opus', resolvedModel: 'claude-opus-5-6', displayName: 'Opus 5.6', description: 'For complex work' },
    { value: 'claude-opus-5-5', resolvedModel: 'claude-opus-5-5', displayName: 'Opus 5.5', description: '', overflow: true },
  ];
  const wanted = [{ id: 'opus', name: 'Opus 5.6', about: 'For complex work', reported: 'claude-opus-5-6' }, { id: 'claude-opus-5-5', name: 'Opus 5.5', earlier: true }];
  assert.deepEqual(await adapter.models(), wanted, 'without the default, which the settings of the user can change');
  await adapter.models();
  assert.deepEqual([log.all.length, log.closed, log.prompts, log.options.settings, log.options.settingSources], [1, 1, [], { disableAllHooks: true }, undefined]);
  const id = await adapter.launch({ cwd: '/work', model: 'claude-opus-5-5' });
  assert.equal(log.options.model, 'claude-opus-5-5');
  await adapter.setModel(id, 'opus');
  assert.deepEqual([log.model, rec.sessions.get(id)!.model], [['opus'], 'claude-opus-5-6'], 'called as Claude itself reports it');
  await adapter.setModel(id, 'not-listed');
  assert.equal(rec.sessions.get(id)!.model, 'not-listed');
  await assert.rejects(adapter.setModel(id, 'refused'), /did not change the model: not allowed here/);
  assert.equal(rec.sessions.get(id)!.model, 'not-listed');
  await assert.rejects(adapter.setModel('unknown', 'opus'), /Attach/);
  await adapter.stop();
});

test('effort: the levels that a model has, and the one that is really in use', async () => {
  const { adapter, rec, log } = await setup();
  log.models = [
    { value: 'default', resolvedModel: 'claude-opus-5-6', displayName: 'Default (recommended)', description: 'Opus 5.6', supportedEffortLevels: ['low'] }, { value: 'opus', resolvedModel: 'claude-opus-5-6', displayName: 'Opus 5.6', description: '', supportedEffortLevels: ['low', 'high', 'max'] },
    { value: 'haiku', resolvedModel: 'claude-haiku-5-5', displayName: 'Haiku 5.5', description: '' },
  ];
  log.applied = { model: 'claude-opus-5-6', effort: 'high' };
  assert.deepEqual((await adapter.models()).map((m) => [m.id, m.usual, m.efforts, m.effort]), [['opus', true, ['low', 'high', 'max'], 'high'], ['haiku', undefined, undefined, undefined]]);
  const id = await adapter.launch({ cwd: '/work', effort: 'max' }), effort = () => rec.sessions.get(id)!.effort;
  assert.equal(log.options.effort, 'max');
  await rec.until('what Claude makes of it', () => effort() === 'high');
  await adapter.setEffort(id, 'low');
  assert.deepEqual([log.flags, effort()], [[{ effortLevel: 'low' }], 'low']);
  await adapter.launch({ cwd: '/work', prefer: { efforts: ['medium'] } });
  assert.equal(log.options.effort, 'medium', 'where the app does not know the model, Claude decides whether it can');
  await assert.rejects(adapter.setEffort(id, 'refused'), /did not change the effort: not allowed here/);
  assert.equal(effort(), 'low');
  // A model without one.
  log.applied = { model: 'claude-haiku-5-5', effort: null };
  await adapter.setModel(id, 'haiku');
  assert.equal(effort(), '');
  await adapter.release(id);
  await adapter.attach(id, { cwd: '/work', effort: 'low' });
  assert.equal(log.options.effort, 'low', 'Claude forgets it when its process ends');
  await adapter.stop();
});

test('limits: as Claude reports them, and as it mentions them with an answer', async () => {
  const reset = '2026-12-26T14:00:00Z', at = Date.parse(reset);
  const usage = { subscription_type: 'pro', rate_limits_available: true, rate_limits: { five_hour: { utilization: 22, utilization_precise: 21.6, resets_at: reset }, seven_day: { utilization: 100, utilization_precise: 99.7, resets_at: null }, seven_day_opus: null, model_scoped: [{ display_name: 'Opus', utilization: 5, resets_at: reset }] } } as any;
  const u = toUsage(usage);
  assert.deepEqual([u.plan, u.limits], ['pro', [{ name: '5 hours', used: 21.6, resetsAt: at }, { name: 'Week', used: 100 }, { name: 'Opus, week', used: 5, resetsAt: at }]]);
  assert.deepEqual(toUsage({ subscription_type: null, rate_limits_available: false, rate_limits: null } as any).limits, [], 'billed in another way');

  const info = { status: 'allowed', unifiedWindows: { five_hour: { utilization: 0.24, resetsAt: at / 1000 }, seven_day: { utilization: 0.02 } } } as any;
  assert.deepEqual(heardLimits(u, info)!.limits.map((l) => [l.name, l.used]), [['5 hours', 24], ['Week', 2], ['Opus, week', 5]]);
  assert.deepEqual(heardLimits(null, { status: 'rejected', rateLimitType: 'five_hour', resetsAt: at / 1000 })!.limits, [{ name: '5 hours', used: 100, resetsAt: at }]);
  for (const nothing of [{ status: 'allowed' as const }, undefined]) assert.equal(heardLimits(u, nothing), null);

  const { adapter, rec, log, said } = await setup([state('running'), message({ type: 'rate_limit_event', rate_limit_info: info }), result(), state('idle')]);
  await assert.rejects(adapter.usage(), /not signed in/);
  log.usage = usage;
  assert.equal((await adapter.usage()).limits.length, 3);
  assert.deepEqual([log.options.tools, log.options.settingSources, log.options.persistSession, log.prompts], [[], [], false, []]);
  await adapter.launch({ cwd: '/work', prompt: 'go' });
  await rec.until('the limits', () => said[0]);
  assert.equal(said[0]!.limits.length, 3, 'keeps what was not mentioned');
  await adapter.stop();
});

test('a stored conversation shows commands as they were typed, and a summary as what it is', () => {
  const said = (uuid: string, content: unknown) => ({ type: 'user', uuid, message: { role: 'user', content }, parent_tool_use_id: null });
  const items = toHistory([
    said('a', '<command-name>/usage</command-name>\n            <command-message>usage</command-message>\n            <command-args></command-args>'),
    said('b', '<command-message>code-review</command-message>\n<command-name>/code-review</command-name>\n<command-args>high --fix</command-args>'),
    said('c', '<local-command-stdout>Compacted </local-command-stdout>'),
    said('d', 'This session is being continued from a previous conversation that ran out of context. The summary below covers it.'),
  ]);
  assert.deepEqual(items.map((i) => [i.id, i.role, i.text.split('\n')[0]]), [['b:0', 'user', '/code-review high --fix'], ['d:0', 'agent', '*Claude shortened the conversation and goes on with this summary.*']]);
  assert.deepEqual(translate({ type: 'system', subtype: 'session_title_changed', title: 'Refunds' } as any), [{ kind: 'info', info: { name: 'Refunds' } }]);
});

test('a conversation that Claude shortened is still shown from its beginning', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-shortened-')), id = '11111111-1111-4111-8111-111111111111', folder = path.join(home, 'projects/-work');
  const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, common = { sessionId: id, isSidechain: false, cwd: '/work', timestamp: '2026-12-26T12:00:00.000Z' };
  const said = (n: number, type: string, text: string) => ({ ...common, type, uuid: uuid(n), parentUuid: [1, 11, 21].includes(n) ? null : uuid(n - 1), message: { role: type, content: [{ type: 'text', text }] } });
  const cut = (n: number) => ({ ...common, type: 'system', subtype: 'compact_boundary', uuid: uuid(n), parentUuid: null, logicalParentUuid: uuid(n - 8), content: 'Conversation compacted', compactMetadata: { trigger: 'auto', preTokens: 9 } });
  const summary = (n: number) => ({ ...said(n, 'user', 'This session is being continued from a previous conversation that ran out of context. The summary.'), parentUuid: uuid(n - 1), isCompactSummary: true });
  const lines = [said(1, 'user', 'first'), said(2, 'assistant', 'one'), cut(10), summary(11), said(12, 'user', 'second'), said(13, 'assistant', 'two'), cut(20), summary(21), said(22, 'user', 'third'), said(23, 'assistant', 'three')];
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, `${id}.jsonl`), lines.map((l) => JSON.stringify(l)).join('\n'));
  const read = async (limit: number) => (await claudeCli(claudeEnv(home)).history(id, limit)).map((i) => i.text.split('\n')[0]!.replace(/^\*.*/, 'summary'));
  assert.deepEqual(await read(100), ['first', 'one', 'summary', 'second', 'two', 'summary', 'third', 'three']);
  assert.deepEqual(await read(3), ['summary', 'third', 'three']);
  assert.deepEqual(await read(5), ['second', 'two', 'summary', 'third', 'three'], 'no further back than asked');
  fs.rmSync(home, { recursive: true });
});

test('conversations can be read after the Node that runs the app was deleted by an upgrade', async (t) => {
  const own = process.execPath;
  t.after(() => { process.execPath = own; });
  process.execPath = '/nowhere/Cellar/node/1.0.0/bin/node';
  const env = { ...claudeEnv(), PATH: `${path.dirname(own)}:${process.env.PATH}` };
  assert.equal(typeof (await claudeCli(env).keeps()), 'number');
});
