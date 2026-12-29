import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { Recorder } from '@acc/core/testing';
import type { LiveAgent } from '../src/cli.ts';
import { claudeEnv, inTerminal } from '../src/cli.ts';
import { pictureOf } from '../src/history.ts';
import { ClaudeAdapter } from '../src/index.ts';
import { Plan } from '../src/plan.ts';
import { sessionPermission, toApprovals, toHistory, translate } from '../src/translate.ts';
import { fakeCli, fakeQuery, fixture, type Line } from './fakes.ts';

async function setup(lines: Line[] = [], o: { agents?: LiveAgent[]; crash?: string } = {}) {
  const { query, log } = fakeQuery(lines, o.crash), cli = fakeCli(o.agents), rec = new Recorder();
  const adapter = new ClaudeAdapter({ query, cli, pollMs: 10 });
  await adapter.start(rec);
  return { adapter, rec, cli, log };
}

test('replay: approve, reject and write a file', async () => {
  const { adapter, rec, log } = await setup(fixture('claude-approvals'));
  const id = await adapter.launch({ cwd: '/work/project', approvals: 'ask' });
  const s = () => rec.sessions.get(id)!;
  assert.equal(log.options.sessionId, id);
  assert.equal(log.options.permissionMode, 'default');
  const seen: unknown[] = [];
  for (const [n, how] of (['allow', 'deny', 'allow'] as const).entries()) {
    await adapter.send(id, `prompt ${n}`);
    const r = await rec.until('request', () => s().requests[0]);
    seen.push(r.command ?? r.files);
    assert.equal(s().execution, 'waiting_permission');
    await adapter.respond(id, r.id, { type: 'decision', decision: how });
    await assert.rejects(adapter.respond(id, r.id, { type: 'decision', decision: 'allow' }), /already answered/);
    await rec.until('turn end', () => s().execution === 'idle' && s().lastTurn);
  }
  assert.deepEqual(seen, ['touch approved.txt', 'touch rejected.txt', ['/work/project/notes.txt']]);
  assert.deepEqual(log.results.map((r) => r.behavior), ['allow', 'deny', 'allow']);
  assert.deepEqual(rec.opened.map((i) => i.kind), ['permission', 'finished', 'permission', 'finished', 'permission', 'finished']);
  assert.equal(s().approvals, 'user');
  assert.equal(s().project, 'project');
  await adapter.stop();
});

test('replay: a formal question is waiting for input, observed', async () => {
  const { adapter, rec, log } = await setup(fixture('claude-question'));
  const id = await adapter.launch({ cwd: '/work/project', prompt: 'ask me' });
  const r = await rec.until('question', () => rec.sessions.get(id)!.requests[0]);
  assert.equal(rec.sessions.get(id)!.execution, 'waiting_input');
  assert.equal(rec.sessions.get(id)!.evidence, 'observed');
  assert.equal(log.options.permissionMode, 'auto', 'as in a terminal');
  await assert.rejects(adapter.respond(id, r.id, { type: 'decision', decision: 'allow' }), /needs answers/);
  await adapter.respond(id, r.id, { type: 'answers', answers: { [r.questions![0]!.id]: ['Spaces'] } });
  await rec.until('turn end', () => rec.sessions.get(id)!.execution === 'idle');
  assert.deepEqual((log.results[0] as any).updatedInput.answers, { 'Tabs or spaces?': 'Spaces' });
  await adapter.stop();
});

test('replay: an interrupted turn ends idle with nothing to do', async () => {
  const { adapter, rec } = await setup(fixture('claude-interrupt'));
  const id = await adapter.launch({ cwd: '/work/project', prompt: 'sleep' });
  await rec.until('tool', () => rec.events.some((e) => e.kind === 'tool'));
  await adapter.interrupt(id);
  await rec.until('idle', () => rec.sessions.get(id)!.lastTurn && rec.sessions.get(id)!.execution === 'idle');
  assert.equal(rec.sessions.get(id)!.lastTurn!.outcome, 'interrupted');
  assert.deepEqual(rec.opened, []);
  await adapter.stop();
});

test('a dead process overrides "working", and the next prompt can resume it', async () => {
  const { adapter, rec } = await setup(fixture('claude-interrupt').slice(0, 4), { crash: 'exited with code 137' });
  const id = await adapter.launch({ cwd: '/work/project', prompt: 'go' });
  const s = await rec.until('end', () => rec.sessions.get(id)!.connection === 'disconnected' && rec.sessions.get(id)!);
  assert.equal(s.execution, 'unknown');
  assert.match(s.connectionNote, /137/);
  assert.equal(adapter.capabilities(id).attach.ok, true);
  await adapter.stop();
});

test('a session open in a terminal is observed, and never resumed', async () => {
  const agent: LiveAgent = { sessionId: 'x', cwd: '/work/project', status: 'busy' };
  const { adapter, rec, cli, log } = await setup([], { agents: [agent] });
  assert.equal(adapter.capabilities('x').attach.ok, false);
  const s = () => rec.sessions.get('x')!;
  assert.equal(s().execution, 'working');
  await assert.rejects(adapter.attach('x', { cwd: '/work/project' }), { code: 'not_possible' });
  await assert.rejects(adapter.send('x', 'hi'), { code: 'not_possible' });
  assert.ok(!log.options, 'no process was started');
  cli.list = [{ ...agent, status: 'waiting', waitingFor: 'permission prompt' }];
  await rec.until('waiting', () => s().execution === 'waiting_permission');
  cli.fail = true;
  await rec.until('failed poll', () => rec.lastHealth?.ok === false);
  assert.equal(s().execution, 'waiting_permission', 'a failed check changes nothing');
  cli.fail = false;
  cli.list = [{ ...agent, status: 'idle' }];
  await rec.until('idle', () => s().execution === 'idle');
  cli.list = [];
  await rec.until('stored', () => s().connection === 'stored');
  assert.deepEqual(rec.opened.map((i) => i.kind), ['attention', 'finished']);
  await adapter.attach('x', { cwd: '/work/project' });
  const options = log.options as any;
  assert.deepEqual([options.resume, options.sessionId], ['x', undefined]);
  await adapter.stop();
});

test('what can be done is already right when a terminal session is first reported', async () => {
  const { query } = fakeQuery([]), rec = new Recorder(), seen: boolean[] = [];
  const adapter = new ClaudeAdapter({ query, cli: fakeCli([{ sessionId: 'x', cwd: '/w', status: 'idle' }]) });
  await adapter.start({ health: () => {}, event: (e) => (rec.event(e), seen.push(adapter.capabilities('x').attach.ok)) });
  assert.ok(seen.length && seen.every((ok) => !ok));
  await adapter.stop();
});

test('"allow for this session" never widens to accepting every edit', () => {
  const ask = fixture('claude-approvals').filter((l) => l.kind === 'canUseTool');
  const touch = sessionPermission(ask[0]!.options)!;
  assert.equal(touch.scope, 'Bash(touch approved.txt)');
  assert.deepEqual(touch.updates.map((u) => [u.type, u.destination]), [['addRules', 'session']]);
  assert.equal(sessionPermission(ask[2]!.options)!.scope, 'every file edit in this session');
  assert.equal(sessionPermission({ ...ask[0]!.options, suppressAlwaysAllowRule: true }), null);
});

test('plan limits and API errors are failures; subagent messages are not the session talking', () => {
  const result = { type: 'result', subtype: 'success', is_error: true, result: 'Usage limit reached', uuid: 'u' } as any;
  assert.deepEqual(translate(result), [{ kind: 'turn_ended', outcome: 'failed', error: 'Usage limit reached', turnId: 'u' }]);
  const sub = { type: 'assistant', parent_tool_use_id: 'p', message: { content: [{ type: 'text', text: 'Which one?' }] } } as any;
  assert.deepEqual(translate(sub), [{ kind: 'native', type: 'assistant' }]);
});

test('prompts that would switch to another conversation are refused', async () => {
  const { adapter } = await setup(fixture('claude-question'));
  const id = await adapter.launch({ cwd: '/work/project' });
  await assert.rejects(adapter.send(id, '/clear'), { code: 'not_possible' });
  await adapter.stop();
});

test('the environment is clean and account-specific', () => {
  const before = { ...process.env };
  Object.assign(process.env, { CLAUDECODE: '1', CLAUDE_CODE_X: '1', CLAUDE_AGENT_SDK_VERSION: '1', CLAUDE_CONFIG_DIR: '/other', ANTHROPIC_API_KEY: 'k' });
  try {
    const env = claudeEnv();
    assert.deepEqual(Object.keys(env).filter((k) => /CLAUDE|ANTHROPIC/.test(k)), []);
    assert.equal(claudeEnv('/mine').CLAUDE_CONFIG_DIR, '/mine');
  } finally {
    process.env = before;
  }
});

test('history leaves out entries the user never typed', () => {
  const m = (type: string, content: unknown) => ({ type, uuid: 'u', message: { content }, parent_tool_use_id: null });
  const h = toHistory([m('user', 'hi'), m('user', '<system-reminder>x'), m('user', [{ type: 'text', text: '[Request interrupted by user for tool use]' }]), m('assistant', [{ type: 'tool_use', name: 'Bash', input: { command: 'ls' } }, { type: 'text', text: 'done' }])]);
  assert.deepEqual(h.map((x) => `${x.role}: ${x.text}`), ['user: hi', 'tool: Bash: ls', 'agent: done']);
  const [t] = toHistory([m('assistant', [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'ls' } }]), m('user', [{ type: 'tool_result', tool_use_id: 't1', is_error: true, content: 'no such file' }])]);
  assert.deepEqual([t!.id, t!.status, t!.output], ['t1', 'failed', 'no such file']);
});

const says = (...content: object[]) => ({ kind: 'message', message: { type: 'assistant', uuid: 'a', parent_tool_use_id: null, message: { content } } }) as Line;
const gets = (tool_use_id: string, content: string, tool_use_result?: object) => ({ kind: 'message', message: { type: 'user', uuid: 'u', parent_tool_use_id: null, message: { content: [{ type: 'tool_result', tool_use_id, content }] }, tool_use_result } }) as Line;
const use = (id: string, name: string, input: object) => ({ type: 'tool_use', id, name, input });

test('its plan is followed, whichever tools it keeps it with', async () => {
  const { adapter, rec } = await setup([
    says(use('1', 'TaskCreate', { subject: 'Read' }), use('2', 'TaskCreate', { subject: 'Write' })),
    gets('1', 'Task #7 created successfully: Read', { task: { id: '7', subject: 'Read' } }),
    gets('2', 'Task #8 created successfully: Write'),
    says(use('3', 'TaskUpdate', { taskId: '7', status: 'completed' }), use('4', 'TaskUpdate', { task_id: '8', status: 'in_progress' })),
  ]);
  const id = await adapter.launch({ cwd: '/work/project', prompt: 'go' }), plan = () => rec.sessions.get(id)!.plan.map((p) => `${p.state} ${p.text}`);
  await rec.until('the plan', () => plan().join() === 'done Read,doing Write');
  await adapter.stop();
  const p = new Plan();
  assert.deepEqual(p.use('9', 'TodoWrite', { todos: [{ content: 'One', status: 'in_progress' }] }), [{ id: '0', text: 'One', state: 'doing' }]);
  assert.equal(p.use('9', 'Bash', { command: 'ls' }), null);
  assert.deepEqual(new Plan([{ id: '7', text: 'Read', state: 'todo' }]).use('9', 'TaskUpdate', { taskId: '7', status: 'deleted' }), []);
});

test('its plan is found in a stored conversation', () => {
  const m = (type: string, content: object[], uuid = type) => ({ type, uuid, message: { content }, parent_tool_use_id: null });
  const items = toHistory([
    m('assistant', [use('1', 'TaskCreate', { subject: 'Read' })]), m('user', [{ type: 'tool_result', tool_use_id: '1', content: 'Task #1 created successfully: Read' }]),
    m('assistant', [use('2', 'TaskUpdate', { taskId: '1', status: 'completed' })]), m('user', [{ type: 'tool_result', tool_use_id: '2', content: 'Updated task #1 status' }]),
  ]);
  assert.deepEqual(items.findLast((i) => i.plan)!.plan, [{ id: '1', text: 'Read', state: 'done' }]);
});

test('extra tools are allowed by launching with them, and come back when it is resumed', async () => {
  const { adapter, log } = await setup();
  const extras = { instructions: 'Lead.', tools: { name: 'agents', command: 'node', args: ['x'], env: { KEY: '1' } } };
  const id = await adapter.launch({ cwd: '/work/project', ...extras });
  const seen = () => [log.options.systemPrompt.append, log.options.mcpServers.agents.env];
  assert.deepEqual(seen(), ['Lead.', { KEY: '1' }]);
  const may = (tool: string) => Promise.race([log.options.canUseTool(tool, {}, { signal: new AbortController().signal }).then((r: any) => r.behavior), new Promise((r) => setTimeout(r, 20, 'asks'))]);
  assert.deepEqual([await may('mcp__agents__list_agents'), await may('mcp__other__x'), await may('Bash')], ['allow', 'asks', 'asks']);
  await adapter.release(id);
  await adapter.attach(id, { cwd: '/work/project', ...extras });
  assert.equal(log.options.resume, id);
  assert.deepEqual(seen(), ['Lead.', { KEY: '1' }]);
  await adapter.stop();
});

test('who decides can be switched, and is kept when the conversation is resumed', async () => {
  const { adapter, rec, log } = await setup();
  const id = await adapter.launch({ cwd: '/work/project', approvals: 'automatic' }), decides = () => rec.sessions.get(id)!.approvals;
  assert.equal(log.options.permissionMode, 'auto');
  await adapter.setApprovals(id, 'ask');
  assert.equal(decides(), 'user');
  await adapter.setApprovals(id, 'automatic');
  assert.equal(decides(), 'automatic');
  assert.deepEqual(log.modes, ['default', 'auto']);
  log.stays = 'default';
  await assert.rejects(adapter.setApprovals(id, 'automatic'), /did not switch/);
  assert.equal(decides(), 'user', 'what is shown is what applies');
  await adapter.release(id);
  await adapter.attach(id, { cwd: '/work/project', approvals: 'automatic' });
  assert.equal(log.options.permissionMode, 'auto');
  await adapter.release(id);
  await adapter.attach(id, { cwd: '/work/project' });
  assert.equal(log.options.permissionMode, 'auto', 'nobody chose: as in a terminal');
  await adapter.release(id);
  await adapter.attach(id, { cwd: '/work/project', approvals: 'ask' });
  assert.equal(log.options.permissionMode, 'default');
  await adapter.stop();
  assert.deepEqual(['auto', 'bypassPermissions', 'default', 'acceptEdits', 'plan', 'dontAsk', undefined].map(toApprovals), ['automatic', 'automatic', 'user', 'user', 'user', 'unknown', 'unknown']);
});

test('a new agent asks what Claude would ask in a terminal', async () => {
  const mode = async (ownMode: () => Promise<string | null>, o: object = {}) => {
    const { adapter, cli, log } = await setup();
    cli.ownMode = ownMode;
    await adapter.launch({ cwd: '/work/project', ...o });
    await adapter.stop();
    return log.options.permissionMode;
  };
  assert.equal(await mode(async () => null), 'auto', 'its own start there, if no setting says otherwise');
  assert.equal(await mode(async () => null, { approvals: 'native' }), 'auto');
  assert.equal(await mode(async () => 'plan'), undefined, 'the user set a mode, so Claude picks that one itself');
  assert.equal(await mode(async () => { throw new Error('broken'); }), undefined, 'in doubt it asks');
  assert.equal(await mode(async () => null, { approvals: 'ask' }), 'default');
});

test('a single question leaves no session behind and runs nothing of the project', async () => {
  let options: any;
  const cli = fakeCli(), rec = new Recorder(), results = [{ type: 'result', subtype: 'success', structured_output: { ok: 1 } }, { type: 'result', subtype: 'success', is_error: true, result: 'Usage limit reached' }];
  const adapter = new ClaudeAdapter({ cli, pollMs: 5, query: ((q: any) => { options = q.options; cli.list = [{ sessionId: options.sessionId, cwd: '/tmp', status: 'busy' }]; return (async function* () { await new Promise((r) => setTimeout(r, 30)); yield results.shift(); })(); }) as any });
  await adapter.start(rec);
  assert.deepEqual(await adapter.oneOff('?', { type: 'object' }), { ok: 1 });
  assert.equal(options.model, 'haiku');
  assert.deepEqual([options.persistSession, options.tools, options.settingSources, options.strictMcpConfig], [false, [], [], true]);
  await assert.rejects(adapter.oneOff('?', {}, 'sonnet'), /Usage limit reached/);
  assert.equal(options.model, 'sonnet');
  assert.equal(rec.sessions.size, 0);
  await adapter.stop();
});

test('images: the prompt brings them, those of its steps can be shown, and the user is not asked about their own files', async () => {
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', home = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-claude-')), given = path.join(home, 'files'), file = path.join(given, 'x', 'a.png');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.from(png, 'base64'));
  fs.writeFileSync(path.join(home, 'other.txt'), '');
  fs.symlinkSync(path.join(home, 'other.txt'), path.join(given, 'link.txt'));
  const { query, log } = fakeQuery([{ kind: 'message', message: { type: 'system', subtype: 'status' } }]), rec = new Recorder(), adapter = new ClaudeAdapter({ query, cli: fakeCli(), pollMs: 10, configDir: home });
  await adapter.start(rec);
  const id = await adapter.launch({ cwd: '/work/project', prompt: 'look', images: [{ path: file, type: 'image/png' }], reads: given });
  const image = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: png } };
  await rec.until('the prompt', () => log.prompts.length);
  assert.deepEqual(log.prompts[0], [{ type: 'text', text: 'look' }, image]);
  const said = rec.events.find((e) => e.kind === 'message')!;
  assert.deepEqual([said.kind === 'message' && said.images, said.kind === 'message' && said.text], [1, 'look']);

  const may = (tool: string, file_path: string) => Promise.race([log.options.canUseTool(tool, { file_path }, { signal: new AbortController().signal }).then((r: any) => r.behavior), new Promise((r) => setTimeout(r, 20, 'asks'))]);
  assert.deepEqual(await Promise.all([may('Read', file), may('Edit', file), may('Read', path.join(home, 'other.txt')), may('Read', `${given}/../other.txt`), may('Read', path.join(given, 'link.txt'))]), ['allow', 'asks', 'asks', 'asks', 'asks']);

  const m = (type: string, uuid: string, content: object[]) => ({ type, uuid, message: { content }, parent_tool_use_id: null });
  const all = [
    m('user', 'one', [{ type: 'text', text: 'look' }, image]), m('assistant', 'two', [{ type: 'tool_use', id: 'toolu_1', name: 'Read', input: { file_path: '/work/shot.png' } }]),
    m('user', 'three', [{ type: 'tool_result', tool_use_id: 'toolu_1', content: [image, { type: 'text', text: 'and more' }] }]), m('user', 'four', [{ type: 'tool_result', tool_use_id: 'toolu_2', content: 'no image' }]),
  ];
  assert.deepEqual(toHistory(all).map((i) => [i.id, i.images, i.output]), [['one:0', 1, undefined], ['toolu_1', 1, 'and more']]);
  assert.deepEqual(translate(all[2] as never), [{ kind: 'tool', toolId: 'toolu_1', name: '', summary: '', status: 'completed', output: 'and more', images: 1 }]);
  fs.mkdirSync(path.join(home, 'projects', '-work'), { recursive: true });
  fs.writeFileSync(path.join(home, 'projects', '-work', `${id}.jsonl`), all.map((l) => JSON.stringify(l)).join('\n'));
  const shown = async (item: string, n = 0) => (await pictureOf(home, id, item, n))?.data === png;
  assert.deepEqual([await shown('one:0'), await shown('toolu_1'), await shown('one:1'), await shown('one:0', 1), await shown('toolu_2'), await shown('../x')], [true, true, false, false, false, false]);
  assert.equal((await adapter.image(id, { item: 'toolu_1', n: 0 }))?.type, 'image/png');
  await adapter.stop();
  fs.rmSync(home, { recursive: true, force: true });
});

test('which agents have a terminal, as macOS and Linux say it', () => {
  assert.deepEqual([...inTerminal('  101 ttys003\n  102 ??\n')], [101]);
  assert.deepEqual([...inTerminal('    101 pts/3\n    102 ?\n    103 tty1\n')], [101, 103]);
});
