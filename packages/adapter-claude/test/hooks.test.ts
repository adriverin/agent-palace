import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, test, type TestContext } from 'node:test';
import { Recorder } from '@acc/core/testing';
import type { LiveAgent } from '../src/cli.ts';
import { apply, ClaudeAdapter, plan, withHooks, without } from '../src/index.ts';
import { fakeCli, fakeQuery } from './fakes.ts';

// With a space and a quote, because the real folder has a space.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acc h'k "));
after(() => fs.rmSync(dir, { recursive: true }));
let n = 0;

async function setup(t: TestContext, agents: LiveAgent[] = [], pollMs = 10_000) {
  const socket = path.join(dir, `${n++}.sock`), cli = fakeCli(agents), rec = new Recorder(), { query, log } = fakeQuery([]);
  const adapter = new ClaudeAdapter({ query, cli, pollMs, socket });
  await adapter.start(rec);
  t.after(() => adapter.stop());
  const post = (body: object, from = 'cli') => {
    const req = http.request({ socketPath: socket, method: 'POST', headers: { 'x-from': from } });
    const reply = new Promise<any>((ok) => {
      req.on('response', async (res) => {
        let s = '';
        for await (const c of res) s += c;
        ok(s ? JSON.parse(s).hookSpecificOutput.decision : null);
      });
      req.on('error', () => ok('cut off'));
    });
    req.end(JSON.stringify({ session_id: 'x', cwd: '/work/project', permission_mode: 'default', ...body }));
    return { reply, drop: () => req.destroy() };
  };
  const hook = async (event: string, more: object = {}, from?: string) => {
    assert.equal(await post({ hook_event_name: event, ...more }, from).reply, null);
    await new Promise((r) => setTimeout(r, 5));
  };
  const bash = (command: string, id = 't1') => ({ tool_name: 'Bash', tool_input: { command }, tool_use_id: id });
  const s = () => rec.sessions.get('x')!;
  /** Claude asks before it runs a command. */
  const ask = async (command: string, from?: string) => {
    await hook('PreToolUse', bash(command));
    const held = post({ hook_event_name: 'PermissionRequest', ...bash(command), tool_use_id: undefined, permission_suggestions: [{ type: 'addRules', behavior: 'allow', destination: 'localSettings', rules: [{ toolName: 'Bash', ruleContent: command }] }] }, from);
    return { ...held, request: from ? undefined : await rec.until('request', () => s().requests[0]) };
  };
  return { adapter, rec, cli, log, post, hook, ask, bash, s };
}

test('a terminal session is followed through its hooks, from start to end', async (t) => {
  const { hook, bash, s, rec } = await setup(t);
  await hook('SessionStart', { source: 'startup', model: 'claude-haiku-4-5', session_title: 'Fix login' });
  assert.deepEqual([s().connection, s().execution, s().name, s().project, s().attached], ['live', 'idle', 'Fix login', 'project', false]);
  await hook('UserPromptSubmit', { prompt: 'fix it' });
  assert.equal(s().execution, 'working');
  await hook('PreToolUse', bash('npm test'));
  assert.equal(s().activity, 'Bash: npm test');
  await hook('PostToolUse', { ...bash('npm test'), tool_response: { stdout: 'ok', stderr: '' } });
  await hook('PreToolUse', { ...bash('ls', 'sub'), agent_id: 'a', model: 'other' });
  assert.equal(s().activity, 'Bash: npm test', 'a subagent is not the session');
  await hook('Stop', { last_assistant_message: 'It is fixed.' });
  assert.deepEqual([s().execution, s().activity, s().lastTurn?.outcome, s().model, s().approvals], ['idle', 'It is fixed.', 'completed', 'claude-haiku-4-5', 'user']);
  await hook('SessionEnd', { reason: 'other' });
  assert.equal(s().connection, 'stored');
  assert.deepEqual(rec.opened.map((i) => i.kind), ['finished']);
  assert.deepEqual(rec.events.filter((e) => e.kind === 'tool').map((e) => e.kind === 'tool' && [e.toolId, e.status, e.output]), [['t1', 'started', undefined], ['t1', 'completed', 'ok']]);
});

test('a permission request is held until it is answered here', async (t) => {
  const { adapter, ask, hook, s, rec } = await setup(t, [{ sessionId: 'x', cwd: '/work/project', status: 'busy', pid: 7, terminal: true }]);
  const first = await ask('touch a');
  assert.deepEqual([s().execution, first.request!.command, first.request!.sessionScope], ['waiting_permission', 'touch a', 'Bash(touch a)']);
  assert.deepEqual([adapter.capabilities('x').respond.ok, adapter.capabilities('x').send.ok], [true, false]);
  await adapter.respond('x', first.request!.id, { type: 'decision', decision: 'allow_session' });
  assert.deepEqual(await first.reply, { behavior: 'allow', updatedInput: { command: 'touch a' }, updatedPermissions: [{ type: 'addRules', behavior: 'allow', destination: 'session', rules: [{ toolName: 'Bash', ruleContent: 'touch a' }] }] });
  assert.equal(s().execution, 'working');
  await assert.rejects(adapter.respond('x', first.request!.id, { type: 'decision', decision: 'allow' }), { code: 'not_possible' });
  await hook('PostToolUse', { tool_use_id: 't1' });

  const second = await ask('touch b');
  await adapter.respond('x', second.request!.id, { type: 'decision', decision: 'deny', message: 'no' });
  assert.deepEqual(await second.reply, { behavior: 'deny', message: 'no' });
  assert.deepEqual(rec.opened.map((i) => i.kind), ['permission', 'permission'], 'never listed twice');
});

test('a question is answered with the chosen label', async (t) => {
  const { adapter, post, rec, s } = await setup(t);
  const input = { questions: [{ question: 'Tabs or spaces?', options: [{ label: 'Tabs' }, { label: 'Spaces' }] }] };
  const { reply } = post({ hook_event_name: 'PermissionRequest', tool_name: 'AskUserQuestion', tool_input: input });
  const r = await rec.until('question', () => s()?.requests[0]);
  assert.equal(s().execution, 'waiting_input');
  await adapter.respond('x', r.id, { type: 'answers', answers: { 'Tabs or spaces?': ['Spaces'] } });
  assert.deepEqual(await reply, { behavior: 'allow', updatedInput: { ...input, answers: { 'Tabs or spaces?': 'Spaces' } } });
});

test('a request that was answered in the terminal disappears here', async (t) => {
  const { ask, hook, s, rec } = await setup(t);
  const allowed = await ask('touch a');
  await hook('PostToolUse', { tool_use_id: 'another' });
  assert.equal(s().requests.length, 1, 'another tool call proves nothing');
  await hook('PostToolUse', { tool_use_id: 't1' });
  assert.equal(await allowed.reply, null);
  assert.equal(s().requests.length, 0);

  const refused = await ask('touch b');
  refused.drop(); // what Claude does when the prompt is refused
  await rec.until('gone', () => !s().requests.length);
  await hook('Interrupt', { source: 'user', reason: 'permission_denied' });
  assert.deepEqual([s().execution, s().lastTurn?.outcome], ['idle', 'interrupted']);
});

test('a slow command allowed in the terminal: the session list settles it, and a late answer is refused', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const agent = { sessionId: 'x', cwd: '/work/project', status: 'waiting', waitingFor: 'permission prompt' };
  const { adapter, ask, cli, s, rec } = await setup(t, [agent], 10);
  const first = await ask('sleep 60');
  t.mock.timers.tick(10_000);
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(s().requests.length, 1, 'still waiting');
  cli.list = [{ ...agent, status: 'busy' }];
  await rec.until('settled', () => !s().requests.length);
  assert.equal(await first.reply, null);
  assert.equal(s().execution, 'working');

  // The same, but noticed only when the user answers here.
  const slow = await setup(t, [agent]);
  const second = await slow.ask('sleep 60');
  t.mock.timers.tick(10_000);
  slow.cli.list = [{ ...agent, status: 'busy' }];
  await assert.rejects(slow.adapter.respond('x', second.request!.id, { type: 'decision', decision: 'allow' }), /already answered in the terminal/);
  assert.equal(await second.reply, null);
  await adapter.stop();
});

test('scripts are never made to wait, and our own sessions are not reported twice', async (t) => {
  const { adapter, ask, post, s, rec } = await setup(t);
  assert.equal(await (await ask('touch a', 'sdk-cli')).reply, null);
  assert.equal(s().requests.length, 0);
  const id = await adapter.launch({ cwd: '/work/project' });
  const before = rec.events.length;
  assert.equal(await post({ session_id: id, hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: {} }).reply, null);
  assert.equal(await post({ session_id: id, hook_event_name: 'Stop' }).reply, null);
  assert.equal(rec.events.length, before);
});

test('stopping the app hands open requests back to the terminal', async (t) => {
  const { adapter, ask } = await setup(t);
  const { reply } = await ask('touch a');
  await adapter.stop();
  assert.ok([null, 'cut off'].includes(await reply), 'no decision');
});

test('a list made before a hook does not undo what the hook said', async (t) => {
  const { cli, hook, s, rec } = await setup(t, [{ sessionId: 'x', cwd: '/work/project', status: 'busy' }], 10);
  await hook('Stop', { last_assistant_message: 'Done.' });
  await new Promise((r) => setTimeout(r, 60)); // several polls that still say "busy"
  assert.equal(s().execution, 'idle');
  cli.list = [];
  await hook('SessionEnd');
  assert.equal(s().connection, 'stored');
  assert.deepEqual(rec.opened.map((i) => i.kind), ['finished']);
});

test('taking over: only when idle, only when agreed, and never with fewer questions than before', async (t) => {
  const agent: LiveAgent = { sessionId: 'x', cwd: '/work/project', status: 'busy', pid: 7, terminal: true };
  const { adapter, cli, hook, log, s } = await setup(t, [agent]);
  await hook('UserPromptSubmit', { prompt: 'hi', model: 'claude-haiku-4-5' });
  assert.equal(adapter.capabilities('x').attach.ok, false);
  await assert.rejects(adapter.attach('x', { cwd: '/work/project', confirmed: true }), { code: 'not_possible' });
  cli.list = [{ ...agent, status: 'idle' }];
  await hook('Stop');
  assert.match((adapter.capabilities('x').attach as any).confirm, /closes Claude in its terminal/);
  await assert.rejects(adapter.attach('x', { cwd: '/work/project' }), { code: 'needs_confirmation' });
  assert.deepEqual(cli.ended, []);
  cli.list = [{ ...agent, status: 'idle', terminal: false }];
  await assert.rejects(adapter.attach('x', { cwd: '/work/project', confirmed: true }), { code: 'not_possible' }, 'inside another program');
  cli.list = [{ ...agent, status: 'idle' }];
  await adapter.attach('x', { cwd: '/work/project', confirmed: true });
  assert.deepEqual(cli.ended, [7]);
  assert.deepEqual([log.options.resume, log.options.permissionMode, log.options.model, s().attached], ['x', 'default', 'claude-haiku-4-5', true]);
});

test('installing adds to the settings, and uninstalling restores them exactly', () => {
  const file = path.join(dir, 'settings.json'), backups = path.join(dir, 'backups');
  const mine = { model: 'opus', hooks: { Stop: [{ hooks: [{ type: 'command', command: 'say done' }] }], Setup: [] }, theme: 'dark' };
  const text = JSON.stringify(mine, null, 4); // other indent, no final newline
  fs.writeFileSync(file, text, { mode: 0o640 });
  const p = plan(file, '/a/b.sock');
  assert.equal(p.state, 'missing');
  const copy = apply(p, p.installed, backups)!;
  assert.equal(fs.readFileSync(copy, 'utf8'), text);
  assert.equal(fs.statSync(file).mode & 0o777, 0o640);
  const now = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepEqual([now.model, now.theme, now.hooks.Stop[0], now.hooks.Stop.length], ['opus', 'dark', mine.hooks.Stop[0], 2]);
  assert.equal(plan(file, '/a/b.sock').state, 'installed');
  assert.equal(plan(file, '/other.sock').state, 'outdated');
  assert.equal(apply(plan(file, '/a/b.sock'), plan(file, '/a/b.sock').installed, backups), null, 'a second time changes nothing');
  assert.throws(() => apply(p, p.installed, backups), /changed in the meantime/);
  apply(plan(file, '/a/b.sock'), plan(file, '/a/b.sock').removed, backups);
  assert.equal(fs.readFileSync(file, 'utf8'), text);

  const none = plan(path.join(dir, 'none.json'), '/a/b.sock');
  assert.equal(none.state, 'missing');
  assert.deepEqual(without(withHooks({ disableAllHooks: true }, '/a')), { disableAllHooks: true });
  fs.writeFileSync(file, '{ // comment\n}');
  assert.throws(() => plan(file, '/a'), /not valid JSON/);
});

test('the installed commands reach the app, and are silent when it is not running', async (t) => {
  const { adapter, rec, s } = await setup(t);
  const socket = path.join(dir, `${n - 1}.sock`), hooks = withHooks({}, socket).hooks!;
  const run = (event: string, body: object) => new Promise<{ code: unknown; out: string }>((ok) => {
    const p = execFile('/bin/sh', ['-c', hooks[event]![0]!.hooks![0]!.command!], { env: { PATH: '/nowhere', CLAUDE_CODE_ENTRYPOINT: 'cli', http_proxy: 'http://127.0.0.1:9' } }, (e, out, err) => ok({ code: e?.code ?? 0, out: out + err }));
    p.stdin!.end(JSON.stringify({ session_id: 'x', cwd: '/w', hook_event_name: event, ...body }));
  });
  assert.deepEqual(await run('Stop', { last_assistant_message: 'x'.repeat(3_000_000) }), { code: 0, out: '' });
  await rec.until('stop', () => s()?.lastTurn);
  const asked = run('PermissionRequest', { tool_name: 'Bash', tool_input: { command: 'ls' } });
  const r = await rec.until('request', () => s().requests[0]);
  await adapter.respond('x', r.id, { type: 'decision', decision: 'allow' });
  assert.equal(JSON.parse((await asked).out).hookSpecificOutput.decision.behavior, 'allow');
  await adapter.stop();
  for (const e of ['Stop', 'PermissionRequest']) assert.deepEqual(await run(e, {}), { code: 0, out: '' });
});

test('the plan of a terminal session comes with its hooks', async (t) => {
  const { hook, s } = await setup(t);
  await hook('PostToolUse', { tool_name: 'TaskCreate', tool_input: { subject: 'Read' }, tool_use_id: 'a', tool_response: { task: { id: '1', subject: 'Read' } } });
  await hook('PostToolUse', { tool_name: 'TaskUpdate', tool_input: { taskId: '1', status: 'in_progress' }, tool_use_id: 'b', tool_response: { success: true } });
  await hook('PostToolUse', { tool_name: 'TaskCreate', tool_input: { subject: 'Of a helper' }, tool_use_id: 'c', tool_response: { task: { id: '2' } }, agent_id: 'sub' });
  assert.deepEqual(s().plan, [{ id: '1', text: 'Read', state: 'doing' }]);
});
