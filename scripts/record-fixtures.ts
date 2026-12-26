// Records real provider traffic for the adapter tests. Uses a little of your
// Claude and Codex plan limits. Run it after a provider update to see what changed.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { deleteSession, query } from '@anthropic-ai/claude-agent-sdk';
import WebSocket from 'ws';
import { removeEmptyTranscriptFolder } from './cleanup.ts';

const root = path.resolve(import.meta.dirname, '..');
const sandbox = (name: string) => {
  const dir = path.join(root, '.sandbox', `fixture-${name}`);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  return dir;
};

type Step = { prompt: string; answers?: ('allow' | 'deny' | 'choose')[]; interruptAfterTool?: boolean };
const scenarios: Record<string, Step[]> = {
  approvals: [
    { prompt: 'Run exactly this shell command and nothing else: touch approved.txt', answers: ['allow'] },
    { prompt: 'Run exactly this shell command once: touch rejected.txt   If it is refused, just say so and stop.', answers: ['deny'] },
    { prompt: 'Create the file notes.txt containing the word hello, using your file editing tool and not the shell.', answers: ['allow'] },
  ],
  question: [{ prompt: 'Ask me one multiple-choice question with your question tool: tabs or spaces? Then reply with only my choice.', answers: ['choose'] }],
  interrupt: [{ prompt: 'Run exactly this shell command in the foreground: sleep 45', answers: ['allow'], interruptAfterTool: true }],
};

/** Removes anything personal and anything the adapters never read. */
function scrub(line: unknown, cwd: string): string {
  return JSON.stringify(line, (k, v) => (k === 'signature' || k === 'thinking' ? '' : v))
    .replaceAll(cwd, '/work/project').replaceAll(os.homedir(), '/home/user').replaceAll(os.userInfo().username, 'user');
}
const save = (name: string, lines: unknown[], cwd: string) => {
  fs.writeFileSync(path.join(root, 'fixtures', `${name}.jsonl`), lines.map((l) => scrub(l, cwd)).join('\n') + '\n');
  console.log(`${name}: ${lines.length} lines`);
};

async function claude(name: string, steps: Step[]) {
  const cwd = sandbox(`claude-${name}`);
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDECODE|CLAUDE_CODE_.*|CLAUDE_PID|CLAUDE_EFFORT|ANTHROPIC_API_KEY)$/.test(k)));
  const lines: unknown[] = [];
  let step = -1, answered = 0, interrupted = false, next: () => void = () => {};
  async function* prompts() {
    for (const s of steps) {
      step++; answered = 0;
      const done = new Promise<void>((r) => (next = r));
      yield { type: 'user' as const, message: { role: 'user' as const, content: s.prompt }, parent_tool_use_id: null };
      await done;
    }
  }
  const q = query({
    prompt: prompts(),
    options: {
      cwd, env: { ...env, CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS: '1' }, model: 'haiku', permissionMode: 'default',
      pathToClaudeCodeExecutable: execFileSync('which', ['claude'], { encoding: 'utf8' }).trim(),
      canUseTool: async (tool, input, { signal: _, ...options }) => {
        lines.push({ kind: 'canUseTool', tool, input, options });
        await new Promise((r) => setTimeout(r, 300));
        const how = steps[step]!.answers?.[answered++] ?? 'deny';
        lines.push({ kind: 'answer', how });
        if (how === 'deny') return { behavior: 'deny', message: 'Rejected by the user. Do not retry.' };
        const qs = (input as any).questions;
        return { behavior: 'allow', updatedInput: how === 'choose' && qs ? { ...input, answers: { [qs[0].question]: qs[0].options.at(-1).label } } : input };
      },
    },
  });
  for await (const m of q) {
    const a = m as any;
    if (a.type === 'system' && a.subtype === 'init') {
      const { type, subtype, session_id, model, permissionMode, claude_code_version } = a;
      lines.push({ kind: 'message', message: { type, subtype, session_id, cwd, model, permissionMode, claude_code_version } });
    } else if (a.type === 'rate_limit_event') lines.push({ kind: 'message', message: { type: a.type } });
    else lines.push({ kind: 'message', message: a });
    if (a.type === 'assistant' && steps[step]?.interruptAfterTool && !interrupted && a.message.content.some((b: any) => b.type === 'tool_use')) {
      interrupted = true;
      setTimeout(() => { lines.push({ kind: 'interrupt' }); void q.interrupt(); }, 1500);
    }
    if (a.type === 'result') {
      const last = step === steps.length - 1;
      setTimeout(() => (last ? q.close() : next()), 400);
    }
  }
  save(`claude-${name}`, lines, cwd);
  // The conversation created above, nothing else.
  await deleteSession((lines.find((l: any) => l.message?.session_id) as any).message.session_id);
  removeEmptyTranscriptFolder(cwd);
}

async function codex(name: string, steps: Step[]) {
  const cwd = sandbox(`codex-${name}`);
  const sock = fs.realpathSync(path.join(process.env.CODEX_HOME ?? path.join(os.homedir(), '.codex'), 'app-server-control', 'app-server-control.sock'));
  const ws = new WebSocket(`ws+unix://${sock}:/`, { perMessageDeflate: false });
  await new Promise((r, j) => ws.once('open', r).once('error', j));
  const lines: unknown[] = [];
  const waiting = new Map<number, (m: any) => void>();
  let id = 0, threadId = '', step = 0, answered = 0, turnDone: () => void = () => {}, turnId = '';
  const send = (m: object) => ws.send(JSON.stringify(m));
  const call = (method: string, params: object) => new Promise<any>((r, j) => { const i = ++id; waiting.set(i, (m) => (m.error ? j(new Error(m.error.message)) : r(m.result))); send({ id: i, method, params }); });
  ws.on('message', (d) => {
    const m = JSON.parse(d.toString());
    if (!m.method) return void (waiting.get(m.id)?.(m), waiting.delete(m.id));
    if (m.params?.threadId !== threadId || /^mcpServer\/startup|tokenUsage|moderation/.test(m.method)) return;
    lines.push({ kind: 'message', message: m });
    if (m.method === 'turn/completed') setTimeout(turnDone, 400);
    if (m.id === undefined) return;
    setTimeout(() => {
      const how = steps[step]!.answers?.[answered++] ?? 'deny';
      const qs = m.params.questions;
      const result = qs ? { answers: { [qs[0].id]: { answers: [qs[0].options.at(-1).label] } } } : { decision: how === 'deny' ? 'decline' : 'accept' };
      lines.push({ kind: 'answer', how, id: m.id, result });
      send({ id: m.id, result });
      if (steps[step]!.interruptAfterTool) setTimeout(() => { lines.push({ kind: 'interrupt' }); void call('turn/interrupt', { threadId, turnId }); }, 1000);
    }, 300);
  });
  await call('initialize', { clientInfo: { name: 'acc_fixtures', title: 'Agent Control Centre fixtures', version: '0.1.0' }, capabilities: { experimentalApi: true, requestAttestation: false } });
  send({ method: 'initialized' });
  const started = await call('thread/start', { cwd, model: 'gpt-6-luna', approvalPolicy: 'untrusted', approvalsReviewer: 'user', sandbox: 'workspace-write' });
  threadId = started.thread.id;
  try {
    for (const s of steps) {
      step = steps.indexOf(s); answered = 0;
      const done = new Promise<void>((r) => (turnDone = r));
      turnId = (await call('turn/start', { threadId, input: [{ type: 'text', text: s.prompt, text_elements: [] }], effort: 'low' })).turn.id;
      await Promise.race([done, new Promise((_, j) => setTimeout(() => j(new Error(`${name}: turn did not end`)), 40_000).unref())]);
    }
    const items = await call('thread/items/list', { threadId, limit: 50, sortDirection: 'asc' });
    lines.push({ kind: 'items', items });
    save(`codex-${name}`, lines, cwd);
  } finally {
    await call('thread/delete', { threadId }); // the thread created above, nothing else
    ws.close();
  }
}

const jobs = Object.entries(scenarios).flatMap(([n, s]) => [claude(n, s), codex(n, s)]);
const failed = (await Promise.allSettled(jobs)).filter((r) => r.status === 'rejected');
for (const f of failed) console.error(String((f as PromiseRejectedResult).reason));
process.exit(failed.length ? 1 : 0);
