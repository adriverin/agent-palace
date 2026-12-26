// Claude through the Agent SDK. Independent cases, one session each: approve
// and reject, questions, steer and interrupt, killed process and resume.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { query, type PermissionResult, type Query, type SDKMessage, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import { agentEnv, Report, sandbox, sleep, until } from './util.ts';

const env = agentEnv({ CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS: '1' });
const claudeBin = execFileSync('which', ['claude'], { encoding: 'utf8' }).trim();
const report = new Report('Claude via Agent SDK');

type Pending = { tool: string; input: Record<string, unknown>; resolve: (r: PermissionResult) => void };

class Session {
  id = '';
  pid = 0;
  state = 'unknown';
  states: string[] = [];
  results: Extract<SDKMessage, { type: 'result' }>[] = [];
  text: string[] = [];
  pending: Pending[] = [];
  ended: string | null = null;
  q: Query;
  private queue: SDKUserMessage[] = [];
  private wake: () => void = () => {};
  private open = true;

  cwd: string;
  tools: string[] = [];

  constructor(cwd: string, resume?: string) {
    this.cwd = cwd;
    this.q = query({
      prompt: this.input(),
      options: {
        cwd, env, resume,
        model: 'haiku',
        permissionMode: 'default',
        pathToClaudeCodeExecutable: claudeBin,
        canUseTool: (tool, input, { signal }) =>
          new Promise((resolve) => {
            const p: Pending = { tool, input, resolve };
            this.pending.push(p);
            signal.addEventListener('abort', () => (this.pending = this.pending.filter((x) => x !== p)));
          }),
      },
    });
    void this.pump();
  }

  private async *input(): AsyncGenerator<SDKUserMessage> {
    while (this.open) {
      const next = this.queue.shift();
      if (next) yield next;
      else await new Promise<void>((r) => (this.wake = r));
    }
  }

  private async pump() {
    try {
      for await (const m of this.q) {
        if (m.type === 'system' && m.subtype === 'init') this.id = m.session_id;
        if (m.type === 'system' && m.subtype === 'session_state_changed') {
          this.state = m.state;
          this.states.push(m.state);
        }
        if (m.type === 'assistant')
          for (const b of m.message.content) {
            if (b.type === 'text') this.text.push(b.text);
            if (b.type === 'tool_use') this.tools.push(b.name);
          }
        if (m.type === 'result') this.results.push(m);
      }
      this.ended = 'closed';
    } catch (e) {
      this.ended = String(e);
    }
  }

  send(text: string) {
    this.queue.push({ type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null });
    this.wake();
  }
  /** Sends a prompt and returns the result of the turn it starts. */
  async turn(text: string, during?: () => Promise<void>) {
    const n = this.results.length;
    this.send(text);
    await during?.();
    return until('turn result', () => this.results[n], 45_000);
  }
  async request() {
    const p = await until('permission request', () => this.pending[0], 30_000);
    this.pending.shift();
    return p;
  }
  exists(f: string) {
    return fs.existsSync(path.join(this.cwd, f));
  }
  close() {
    this.open = false;
    this.wake();
    this.q.close();
  }
}

const listed = (id: string) =>
  (JSON.parse(execFileSync('claude', ['agents', '--json'], { env, encoding: 'utf8' })) as { sessionId?: string; status?: string; waitingFor?: string }[])
    .find((s) => s.sessionId === id);

/** Gives a case its own session and folder, and always closes it. */
function onSession(name: string, run: (s: Session) => Promise<void>) {
  return async () => {
    const s = new Session(sandbox(`claude-${name}`));
    try {
      await run(s);
    } finally {
      s.close();
    }
  };
}

await report.cases({
  approvals: onSession('approvals', async (s) => {
    const account = await s.q.accountInfo();
    report.check('uses the subscription, not an API key', !account.apiKeySource || account.apiKeySource === 'none', `plan: ${account.subscriptionType}`);
    await s.turn('Run exactly this Bash command and nothing else: touch approved.txt', async () => {
      const p = await s.request();
      await sleep(300);
      report.check('blocked state is reported while approval is pending', s.state === 'requires_action', s.state);
      const l = listed(s.id);
      report.check('`claude agents --json` agrees', l?.status === 'waiting', `${l?.status} / ${l?.waitingFor}`);
      report.check('nothing ran before approval', !s.exists('approved.txt'));
      p.resolve({ behavior: 'allow', updatedInput: p.input });
    });
    report.check('approve: the command ran', s.exists('approved.txt'));
    await s.turn('Run exactly this Bash command once: touch rejected.txt   If it is refused, just say so and stop.', async () => {
      (await s.request()).resolve({ behavior: 'deny', message: 'Rejected by the user. Do not retry.' });
    });
    report.check('reject: the command did not run', !s.exists('rejected.txt'));
  }),

  questions: onSession('questions', async (s) => {
    await s.turn('Use the AskUserQuestion tool to ask me one question: tabs or spaces? Then reply with only my choice.', async () => {
      const p = await s.request();
      const q = (p.input as { questions: { question: string; options: { label: string }[] }[] }).questions[0]!;
      const label = q.options.find((o) => /space/i.test(o.label))?.label ?? q.options[0]!.label;
      report.check('question arrives with its options', p.tool === 'AskUserQuestion' && q.options.length >= 2, q.options.map((o) => o.label).join(' | '));
      report.check('blocked state is reported while asking', s.state === 'requires_action', s.state);
      p.resolve({ behavior: 'allow', updatedInput: { ...p.input, answers: { [q.question]: label } } });
    });
    report.check('answer reached the agent', /space/i.test(s.text.at(-1) ?? ''), s.text.at(-1)?.slice(0, 60));
  }),

  // `sleep` is on Claude's read-only list, so it runs without asking.
  interrupt: onSession('interrupt', async (s) => {
    s.send('Run exactly this Bash command in the foreground: sleep 45');
    await until('command running', () => s.tools.includes('Bash'), 30_000);
    await sleep(1500);
    const t = Date.now();
    await s.q.interrupt();
    const r = await until('interrupted result', () => s.results[0], 15_000);
    report.check('interrupt stops the turn', Date.now() - t < 10_000, `${Date.now() - t} ms, result: ${r.subtype}`);
    await until('idle after interrupt', () => s.state === 'idle', 5000);
    s.send('Run exactly this Bash command in the foreground: sleep 6   Then reply with only: done');
    await until('second command running', () => s.tools.length > 1, 30_000);
    s.send('Change of plan: reply with only the word MANGO instead of done.');
    await until('redirected reply', () => /MANGO/.test(s.text.join()), 30_000);
    report.check('redirect is picked up while working', true);
  }),

  resume: onSession('resume', async (s) => {
    const pid = (await s.q.initializationResult() as { pid?: number }).pid!;
    const r = await s.turn('This project is called PAPAYA-42. Reply with only the word: ready');
    report.check('launch and read a reply', r.subtype === 'success' && /ready/i.test(s.text.join()), `session ${s.id.slice(0, 8)}`);
    s.send('Run exactly this Bash command in the foreground: sleep 45');
    await until('command running', () => s.tools.includes('Bash'), 30_000);
    process.kill(pid, 'SIGKILL');
    await until('crash noticed', () => s.ended, 10_000);
    report.check('a killed process is noticed', s.ended !== 'closed', s.ended?.slice(0, 80));
    report.finding('last reported state before the crash', `${s.state}, so a dead process must override it`);
    const again = new Session(s.cwd, s.id);
    try {
      await again.turn('What is this project called? Reply with only its name.');
      report.check('resume keeps the context', /PAPAYA-42/.test(again.text.join()), again.text.at(-1)?.slice(0, 40));
      report.check('resume keeps the session id', again.id === s.id);
    } finally {
      again.close();
    }
  }),
});
process.exit(report.finish());
