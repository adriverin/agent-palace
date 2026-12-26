// A Claude session running in a terminal, seen and answered from outside
// through HTTP hooks. Hooks come from --settings, so nothing global changes.
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import type { AddressInfo } from 'node:net';
import { agentEnv, Report, sandbox, sleep, until, within } from './util.ts';
import { Terminal } from './terminal.ts';

const report = new Report('Claude terminal session via hooks');
const token = crypto.randomBytes(24).toString('hex');

type Hook = { event: string; body: any; answered: boolean; dropped: boolean; reply: (output: unknown) => void };
const hooks: Hook[] = [];
/** Events held open until the test answers; everything else returns at once. */
const held = (e: string, body: any) =>
  e === 'PermissionRequest' || (e === 'PreToolUse' && body.tool_name === 'AskUserQuestion' && holdPreToolUseIn.has(body.cwd));
const holdPreToolUseIn = new Set<string>();

const server = http.createServer((req, res) => {
  if (req.headers.authorization !== `Bearer ${token}`) return void res.writeHead(401).end();
  let raw = '';
  req.on('data', (d) => (raw += d)).on('end', () => {
    const body = JSON.parse(raw);
    const h: Hook = {
      event: body.hook_event_name, body, answered: false, dropped: false,
      reply(output) {
        h.answered = true;
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(output));
      },
    };
    res.on('close', () => (h.dropped = !h.answered));
    hooks.push(h);
    if (!held(h.event, body)) h.reply({});
  });
});
await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/hook`;

const find = (cwd: string, event: string, from: number) => hooks.slice(from).find((h) => h.event === event && h.body.cwd === cwd);
const decide = (decision: object) => ({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision } });

function inTerminal(name: string, run: (s: { t: Terminal; cwd: string; next: (event: string, from: number, ms?: number) => Promise<Hook> }) => Promise<void>) {
  return async () => {
    const cwd = fs.realpathSync(sandbox(`hooks-${name}`));
    const entry = [{ hooks: [{ type: 'http', url, timeout: 120, headers: { Authorization: 'Bearer $ACC_TOKEN' }, allowedEnvVars: ['ACC_TOKEN'] }] }];
    const settings = path.join(cwd, 'acc-settings.json');
    fs.writeFileSync(settings, JSON.stringify({ hooks: Object.fromEntries(['UserPromptSubmit', 'PreToolUse', 'PermissionRequest', 'PostToolUse', 'Stop'].map((e) => [e, entry])) }));
    const t = new Terminal(name, cwd, ['claude', '--model', 'haiku', '--permission-mode', 'manual', '--settings', settings], { ACC_TOKEN: token });
    try {
      await within(75_000, (async () => {
        await until('terminal ready', () =>
          (JSON.parse(execFileSync('claude', ['agents', '--json'], { env: agentEnv(), encoding: 'utf8' })) as any[]).some((s) => s.cwd === cwd && s.status === 'idle'), 20_000);
        await sleep(1000);
        await run({ t, cwd, next: (event, from, ms = 25_000) => until(`${event} hook`, () => find(cwd, event, from), ms) });
      })());
    } catch (e) {
      console.log(`        screen of ${name}:\n${t.tail(24)}\n        hooks: ${hooks.filter((h) => h.body.cwd === cwd).map((h) => h.event).join(', ')}`);
      throw e;
    } finally {
      t.close();
    }
  };
}
const ask = 'Use the AskUserQuestion tool to ask me one question: tabs or spaces? Then reply with only my choice.';
const answers = (input: any) => {
  const q = input.questions[0];
  return { ...input, answers: { [q.question]: q.options.find((o: any) => /space/i.test(o.label))?.label ?? 'Spaces' } };
};
const questionShown = (t: Terminal) => /Tabs/i.test(t.screen().split('\n').slice(-22).join('\n')) && /Enter to select|Type something|Esc to cancel/i.test(t.screen());
const promptShown = (t: Terminal) => /Do you want|❯ 1\. Yes/.test(t.screen());

await report.cases({
  permissions: inTerminal('permissions', async ({ t, cwd, next }) => {
    const has = (f: string) => fs.existsSync(path.join(cwd, f));

    let from = hooks.length;
    await t.type('Run exactly this Bash command: touch from-app.txt');
    let h = await next('PermissionRequest', from);
    report.check('the approval reaches the app', h.body.tool_input.command === 'touch from-app.txt', h.body.tool_input.command);
    await sleep(2000);
    const both = promptShown(t);
    report.check('the terminal shows the approval as well', both, both ? '' : `screen:\n${t.tail()}`);
    h.reply(decide({ behavior: 'allow', updatedInput: h.body.tool_input }));
    await until('file', () => has('from-app.txt'), 15_000);
    report.check('approving in the app runs the command', true);
    await next('Stop', from);
    await sleep(500);
    report.check('the terminal prompt closes by itself', !promptShown(t));
    report.check('activity is reported live', !!find(cwd, 'UserPromptSubmit', from) && !!find(cwd, 'PostToolUse', from));

    from = hooks.length;
    await t.type('Run exactly this Bash command once: touch refused.txt   If refused, just say so and stop.');
    h = await next('PermissionRequest', from);
    h.reply(decide({ behavior: 'deny', message: 'Rejected by the user. Do not retry.' }));
    await next('Stop', from);
    report.check('rejecting in the app blocks the command', !has('refused.txt'));

    {
      from = hooks.length;
      await t.type('Run exactly this Bash command: touch from-terminal.txt');
      h = await next('PermissionRequest', from);
      await until('terminal prompt', () => promptShown(t), 5000);
      await sleep(700);
      t.key('Enter');
      await until('file', () => has('from-terminal.txt'), 15_000);
      report.check('approving in the terminal still works', true);
      await next('Stop', from);
      report.finding('the app\'s open request after a terminal answer', h.dropped ? 'was dropped, so the inbox can clear it' : 'stayed open, so clear it on the PostToolUse hook');
    }
  }),

  // PermissionRequest also fires for questions, and leaves the terminal usable.
  question: inTerminal('question', async ({ t, cwd, next }) => {
    const from = hooks.length;
    await t.type(ask);
    const h = await until('the question or end of turn', () => find(cwd, 'PermissionRequest', from) ?? find(cwd, 'Stop', from), 40_000);
    report.check('the question reaches the app', h.body.tool_name === 'AskUserQuestion', h.event === 'Stop' ? `agent wrote text instead: ${String(h.body.last_assistant_message).slice(0, 60)}` : h.body.tool_input.questions[0].question);
    if (h.event === 'Stop') return;
    await sleep(1500);
    report.check('the terminal shows the question as well', questionShown(t));
    h.reply(decide({ behavior: 'allow', updatedInput: answers(h.body.tool_input) }));
    const stop = await next('Stop', from);
    report.check('answering in the app reaches the agent', /space/i.test(stop.body.last_assistant_message ?? ''), String(stop.body.last_assistant_message).slice(0, 60));
  }),

  // The documented route for questions. It works, but blocks the terminal.
  'question-blocking': inTerminal('question-blocking', async ({ t, cwd, next }) => {
    holdPreToolUseIn.add(cwd);
    const from = hooks.length;
    await t.type(ask);
    const p = await until('PreToolUse for the question', () => hooks.slice(from).find((h) => h.body.cwd === cwd && h.event === 'PreToolUse' && h.body.tool_name === 'AskUserQuestion'), 40_000);
    await sleep(1500);
    report.finding('while PreToolUse holds the question, the terminal', questionShown(t) ? 'also shows it' : 'does not show it, so it is blocked');
    p.reply({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow', updatedInput: answers(p.body.tool_input) } });
    const stop = await next('Stop', from);
    report.check('answering through PreToolUse works too', /space/i.test(stop.body.last_assistant_message ?? ''), String(stop.body.last_assistant_message).slice(0, 60));
  }),
});
server.closeAllConnections();
server.close();
process.exit(report.finish());
