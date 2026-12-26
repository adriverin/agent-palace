// Minimal JSON-RPC client for the shared Codex app-server daemon.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';
import { sandboxRoot, until } from './util.ts';

export type Msg = { id?: number | string; method?: string; params?: any; result?: any; error?: { code: number; message: string } };

const codexHome = process.env.CODEX_HOME ?? path.join(os.homedir(), '.codex');

export class CodexClient {
  label: string;
  /** Every notification and server request, in order. */
  log: Msg[] = [];
  private times: number[] = [];
  private t0 = Date.now();
  /** Server requests that nobody has answered yet. */
  pending: Msg[] = [];
  serverVersion = '';
  private ws!: WebSocket;
  private nextId = 0;
  private waiting = new Map<number | string, (m: Msg) => void>();

  constructor(label: string) {
    this.label = label;
  }

  static async connect(label: string): Promise<CodexClient> {
    const c = new CodexClient(label);
    const sock = fs.realpathSync(path.join(codexHome, 'app-server-control', 'app-server-control.sock'));
    // Local socket, so compression would only cost CPU.
    c.ws = new WebSocket(`ws+unix://${sock}:/`, { perMessageDeflate: false });
    await new Promise<void>((res, rej) => c.ws.once('open', res).once('error', rej));
    c.ws.on('message', (d) => c.receive(JSON.parse(d.toString())));
    const init = await c.call('initialize', {
      clientInfo: { name: `acc_poc_${label}`, title: 'Agent Control Centre PoC', version: '0.0.1' },
      capabilities: { experimentalApi: true, requestAttestation: false },
    });
    c.serverVersion = /\/(\d+\.\d+\.\d+)/.exec(init.userAgent)?.[1] ?? '?';
    c.write({ method: 'initialized' });
    return c;
  }

  private receive(m: Msg) {
    if (!m.method) {
      this.waiting.get(m.id!)?.(m);
      this.waiting.delete(m.id!);
      return;
    }
    this.log.push(m);
    this.times.push(Date.now() - this.t0);
    if (m.id !== undefined) this.pending.push(m);
    if (m.method === 'serverRequest/resolved') this.pending = this.pending.filter((p) => p.id !== m.params.requestId);
  }

  private write(m: Msg) {
    this.ws.send(JSON.stringify(m));
  }

  async call(method: string, params: unknown = {}): Promise<any> {
    const id = ++this.nextId;
    const reply = new Promise<Msg>((r) => this.waiting.set(id, r));
    this.write({ id, method, params });
    const m = await Promise.race([
      reply,
      new Promise<Msg>((r) => setTimeout(() => r({ error: { code: 0, message: 'no reply in 30s' } }), 30_000).unref()),
    ]);
    if (m.error) throw new Error(`${method}: ${m.error.message}`);
    return m.result;
  }

  respond(request: Msg, result: unknown) {
    this.pending = this.pending.filter((p) => p.id !== request.id);
    this.write({ id: request.id, result });
  }

  /** Notifications of one kind for a thread, from a position in the log. */
  events(method: string, threadId: string, from = 0): Msg[] {
    return this.log.slice(from).filter((m) => m.method === method && m.params?.threadId === threadId);
  }
  request(ms?: number) {
    return until(`${this.label}: server request`, () => this.pending[0], ms);
  }
  status(threadId: string): { type: string; activeFlags?: string[] } | undefined {
    return this.events('thread/status/changed', threadId).at(-1)?.params.status;
  }
  /** Starts a turn; `finished` resolves with its final state and agent text. */
  async turn(threadId: string, text: string, extra: object = {}) {
    const from = this.log.length;
    const { turn } = await this.call('turn/start', { threadId, input: [{ type: 'text', text, text_elements: [] }], ...extra });
    const finished = () =>
      until('turn/completed', () => this.events('turn/completed', threadId, from).find((m) => m.params.turn.id === turn.id), 45_000).then((m) => ({
        status: m.params.turn.status as string,
        text: this.events('item/completed', threadId, from).filter((e) => e.params.item.type === 'agentMessage').map((e) => e.params.item.text as string).join('\n'),
      }));
    return { id: turn.id as string, finished };
  }
  /** A question attached to a message. Codex raises no status flag for these. */
  asked(threadId: string, from = 0): { title: string; options: string[] } | undefined {
    return this.events('item/completed', threadId, from).find((m) => m.params.item.questions?.length)?.params.item.questions[0];
  }
  /** Compact event history, for explaining a failure. */
  trace(threadId: string): string {
    return this.log
      .map((m, i) => ({ ...m, at: (this.times[i]! / 1000).toFixed(1).padStart(5) }))
      .filter((m) => m.params?.threadId === threadId && !/delta|tokenUsage|moderation|readState/i.test(m.method!))
      .map((m) => `        ${m.at}s ${m.method} ${JSON.stringify(m.params.status ?? m.params.turn?.status ?? (m.params.item && { type: m.params.item.type, text: m.params.item.text?.slice(0, 80), command: m.params.item.command, status: m.params.item.status }) ?? '')}`)
      .join('\n');
  }
  close() {
    this.ws.close();
  }
}

const everySource = ['cli', 'vscode', 'exec', 'appServer', 'unknown'];

/** Threads whose folder is exactly `cwd`, which must be inside our sandbox. */
export async function threadsIn(c: CodexClient, cwd: string): Promise<any[]> {
  const { data } = await c.call('thread/list', { limit: 30, cwd, sourceKinds: everySource });
  return data.filter((t: any) => t.cwd === cwd && cwd.startsWith(sandboxRoot + path.sep));
}

/** Deletes threads left by an interrupted run: only ones inside our sandbox. */
export async function deleteLeftovers(c: CodexClient): Promise<number> {
  const { data } = await c.call('thread/list', { limit: 50, sourceKinds: everySource });
  const ours = data.filter((t: any) => typeof t.cwd === 'string' && t.cwd.startsWith(sandboxRoot + path.sep));
  for (const t of ours) await c.call('thread/delete', { threadId: t.id });
  return ours.length;
}

/**
 * Settings for test threads. `approvalsReviewer: user` matters: with
 * `auto_review` Codex decides approvals itself and no client is asked.
 */
export const testThread = (cwd: string) => ({
  cwd, model: 'gpt-6-luna', approvalPolicy: 'untrusted', approvalsReviewer: 'user', sandbox: 'workspace-write', serviceName: 'acc_poc',
});
