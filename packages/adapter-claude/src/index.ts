import { randomUUID } from 'node:crypto';
import { realpathSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { query, type EffortLevel, type Options, type PermissionResult, type Query, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import {
  NeedsConfirmation, NotPossible,
  type AdapterSink, type AgentEventBody, type Answer, type Can, type Capabilities, type Command, type Extras, type LaunchOptions, type ModelChoice, type PromptImage, type ProviderAdapter, type Usage,
} from '@acc/core';
import { claudeCli, claudeEnv, toExecution, type ClaudeCli, type LiveAgent } from './cli.ts';
import { applied, Compaction, heardLimits, isAside, toCommands, toModels, toUsage } from './commands.ts';
import { guides } from './guides.ts';
import { listen, toAsk, translateHook, type Held, type Hook } from './hooks.ts';
import { pictureOf } from './history.ts';
import { copyConversation } from './move.ts';
import { Plan } from './plan.ts';
import { toApprovals, toRequest, toResult, translate, type Ask } from './translate.ts';

export * from './install.ts';
export { claudeCli, claudeEnv, type LiveAgent } from './cli.ts';

/** What Claude calls them. In auto mode it checks each step itself and holds back risky ones. */
const modes = { ask: 'default', automatic: 'auto' } as const;

interface Owned {
  q: Query;
  cwd: string;
  queue: SDKUserMessage[];
  wake: () => void;
  requests: Map<string, Ask & { resolve: (r: PermissionResult) => void }>;
  busy: boolean;
  /** Whose results are to come, in this order: those of turns, and those of commands that are no work (see `isAside`). */
  due: ('turn' | 'aside')[];
  /** We asked it to end, so ending is not an error. */
  closing: boolean;
  ended: Promise<void>;
}

/** A session in another Claude process, and what its hooks told us. */
interface Other extends LiveAgent {
  mode?: string;
  model?: string;
  effort?: { level?: string };
}

/** A request of such a session that can be answered here or there, whoever is first. */
interface Pending extends Held {
  sessionId: string;
  ask: Ask;
  toolId: string | undefined;
  subagent: boolean;
  at: number;
}

const yes: Can = { ok: true };
/** Links are followed, so that none leads out of the folder. */
const within = (folder: string, file: unknown): boolean => {
  try {
    return typeof file === 'string' && path.isAbsolute(file) && realpathSync(file).startsWith(`${realpathSync(folder)}/`);
  } catch {
    return false; // not there
  }
};
const inTerminal = 'This session is open in another Claude process. Two processes on one conversation would corrupt it. Answer it there, or continue from a copy.';
const takeOver = 'This closes Claude in its terminal and continues the conversation here. Text typed there but not sent, commands it left running in the background and options it was started with are lost.';
/** Older news than this from the session list no longer counts against a hook. */
const settling = 1000;

/**
 * One Claude account. Sessions launched here run as child processes and end
 * with the app; their conversations stay on disk and are resumed on demand.
 * Sessions running elsewhere are observed by asking Claude for its list and,
 * where our hooks are installed, by what those report.
 */
export class ClaudeAdapter implements ProviderAdapter {
  readonly id: string;
  readonly provider = 'claude';
  readonly effortFrom = 'step';
  readonly oneOffModel = 'Claude Haiku';
  /** Where this account keeps its conversations. */
  private home: string;
  /** Conversations that came from another account since the app started. */
  private adopted = new Set<string>();
  private sink!: AdapterSink;
  private env: Record<string, string>;
  private cli: ClaudeCli;
  private query: typeof query;
  private every: number;
  private owned = new Map<string, Owned>();
  private others = new Map<string, Other>();
  private pending = new Map<string, Pending>();
  /** Tool calls in progress, to match a request to its call. */
  private started = new Map<string, { sessionId: string; call: string }>();
  private plans = new Map<string, Plan>();
  /** Questions asked through `oneOff`. They are no sessions of the user. */
  private asking = new Set<string>();
  /** Claude processes that only tell us something, and never get a prompt. */
  private brief = new Set<Query>();
  /** Its commands by folder. They hardly ever change, and asking takes a moment. */
  private listed = new Map<string, { at: number; commands: Promise<Command[]> }>();
  /** Its models, which belong to the account and not to a folder. */
  private offered: { at: number; models: Promise<ModelChoice[]> } | null = null;
  private used: Usage | null = null;
  /** When a hook last told us about a session. */
  private heardAt = new Map<string, number>();
  private socket: string | undefined;
  private stopListening: (() => Promise<void>) | undefined;
  private hookProblem = '';
  private timer: NodeJS.Timeout | undefined;
  private polling = false;
  private hurry = false;
  private stopped = false;
  private version = '';

  constructor(o: { id?: string; configDir?: string; cli?: ClaudeCli; query?: typeof query; pollMs?: number; /** Where our hooks report. */ socket?: string } = {}) {
    this.id = o.id ?? 'claude';
    this.home = o.configDir ?? path.join(os.homedir(), '.claude');
    this.env = claudeEnv(o.configDir);
    this.cli = o.cli ?? claudeCli(this.env);
    this.query = o.query ?? query;
    this.every = o.pollMs ?? 10_000;
    this.socket = o.socket;
  }

  async start(sink: AdapterSink) {
    this.sink = sink;
    if (this.socket) {
      this.stopListening = await listen(this.socket, (h, from, held) => this.heard(h, from, held)).catch((e) => {
        this.hookProblem = `Cannot hear from Claude terminals: ${e.message}`;
        return undefined;
      });
    }
    await this.poll();
    this.again();
  }
  async stop() {
    this.stopped = true;
    clearTimeout(this.timer);
    // The prompts in the terminals stay and can be answered there.
    for (const p of this.pending.values()) p.reply();
    for (const q of this.brief) q.close();
    await Promise.all([this.stopListening?.(), ...[...this.owned.keys()].map((id) => this.close(id))]);
  }

  private emit(nativeId: string, body: AgentEventBody, raw?: unknown) {
    if (!this.stopped) this.sink.event({ ...body, nativeId, at: Date.now(), ...(raw === undefined ? {} : { raw }) });
  }

  // --- sessions running elsewhere ---------------------------------------

  // Not setInterval: a slow machine must not pile up polls.
  private again() {
    clearTimeout(this.timer);
    if (this.stopped) return;
    // Only the list shows that a request was answered in the terminal, so look more often at first.
    const fresh = [...this.pending.values()].some((p) => Date.now() - p.at < 120_000);
    const wait = Math.min(this.every, this.hurry ? 1000 : fresh ? 3000 : Infinity);
    this.hurry = false;
    this.timer = setTimeout(() => void this.poll().finally(() => this.again()), wait);
  }
  private soon() {
    this.hurry = true;
    if (!this.polling) this.again();
  }

  private async poll() {
    const asked = Date.now();
    this.polling = true;
    let list: LiveAgent[];
    try {
      this.version ||= await this.cli.version();
      list = await this.cli.agents();
      this.sink.health({ ok: true, version: this.version, ...(this.hookProblem ? { note: this.hookProblem } : {}) });
    } catch (e) {
      // Keep the last known list: a failed check says nothing about the sessions.
      return this.sink.health({ ok: false, note: `Could not list Claude sessions: ${(e as Error).message.split('\n')[0]}` });
    } finally {
      this.polling = false;
    }
    const known = this.others;
    /** A hook told us something after this list was made. */
    const newer = (id: string) => (this.heardAt.get(id) ?? 0) + settling > asked;
    const now = new Map<string, Other>(), answered = new Set<string>();
    for (const a of list) {
      const id = a.sessionId, before = known.get(id);
      if (this.owned.has(id) || this.asking.has(id) || (newer(id) && !before)) continue;
      // Goes by the list alone: a hook of another tool call says nothing about this one.
      if (a.status !== 'waiting') answered.add(id);
      now.set(id, { ...before, ...a, ...(newer(id) && before?.status ? { status: before.status, waitingFor: before.waitingFor } : {}) } as Other);
    }
    for (const [id, a] of known) if (!now.has(id) && !this.owned.has(id) && newer(id)) now.set(id, a);
    // Before reporting anything: what can be done with a session depends on this.
    this.others = now;
    for (const id of known.keys()) if (!now.has(id) && !this.owned.has(id)) this.gone(id);
    for (const [id, a] of now) {
      const before = known.get(id);
      if (!before) this.appeared(id, a);
      // Nothing to say, except that it can be taken over or no longer can.
      else if (before.terminal !== a.terminal) this.emit(id, { kind: 'info', info: { cwd: a.cwd } });
      if (answered.has(id)) this.settle((p) => p.sessionId === id && p.at + 3000 < asked);
      if (before?.status === a.status && before?.waitingFor === a.waitingFor) continue;
      this.emit(id, toExecution(a), a);
      // The list has no turn results, so infer this one.
      if (before?.status && before.status !== 'idle' && a.status === 'idle') this.emit(id, { kind: 'turn_ended', outcome: 'completed' });
    }
    for (const id of this.heardAt.keys()) if (!now.has(id) && !newer(id)) this.heardAt.delete(id);
  }

  private appeared(id: string, a: Other) {
    this.emit(id, { kind: 'info', info: { cwd: a.cwd, ...(a.name ? { name: a.name } : {}) } });
    this.emit(id, { kind: 'connection', connection: 'live' }, a);
  }
  private gone(id: string) {
    this.others.delete(id);
    this.settle((p) => p.sessionId === id);
    this.forgetCalls(id);
    this.plans.delete(id);
    this.emit(id, { kind: 'connection', connection: 'stored' });
  }

  private forgetCalls(id: string) {
    for (const [toolId, t] of this.started) if (t.sessionId === id) this.started.delete(toolId);
  }

  /** A hook ran in some session of this account. */
  private heard(h: Hook, from: string, held?: Held) {
    const id = h.session_id;
    // Hooks also run in our own sessions, which report everything already.
    if (this.stopped || this.owned.has(id) || this.asking.has(id)) return held?.reply();
    this.heardAt.set(id, Date.now());
    if (h.hook_event_name === 'SessionEnd') return this.others.has(id) ? this.gone(id) : undefined;

    let a = this.others.get(id);
    if (!a) {
      this.others.set(id, (a = { sessionId: id, cwd: h.cwd }));
      this.appeared(id, a);
      this.soon(); // for its name, and whether it can be taken over
    }
    const info = {
      ...(h.session_title && h.session_title !== a.name ? { name: h.session_title } : {}),
      ...(h.model && h.model !== a.model && !h.agent_id ? { model: h.model } : {}),
      ...(h.effort?.level && h.effort.level !== a.effort?.level && !h.agent_id ? { effort: h.effort.level } : {}),
      ...(h.permission_mode && h.permission_mode !== a.mode ? { approvals: toApprovals(h.permission_mode) } : {}),
    };
    if (h.session_title) a.name = h.session_title;
    if (h.model && !h.agent_id) a.model = h.model;
    if (h.effort && !h.agent_id) a.effort = h.effort;
    if (h.permission_mode) a.mode = h.permission_mode;
    if (Object.keys(info).length) this.emit(id, { kind: 'info', info });

    if (held) return this.hold(h, from, held);
    const call = JSON.stringify([h.tool_name, h.tool_input]);
    if (h.hook_event_name === 'PreToolUse') this.started.set(h.tool_use_id!, { sessionId: id, call });
    else if (h.tool_use_id) {
      this.started.delete(h.tool_use_id);
      this.settle((p) => p.toolId === h.tool_use_id);
    }
    const { status, events } = translateHook(h);
    // The turn is over or a new one began, so nothing it asked can still be open.
    if (events.some((e) => e.kind === 'turn_ended') || h.hook_event_name === 'UserPromptSubmit') {
      this.settle((p) => p.sessionId === id && !p.subagent);
      this.forgetCalls(id);
    }
    if (status === 'busy') this.status(id, status);
    for (const e of events) this.emit(id, e, h);
    const steps = this.planOf(id).hook(h);
    if (steps) this.emit(id, { kind: 'plan', steps }, h);
    if (status === 'idle') this.status(id, status);
  }

  private status(id: string, status: string | undefined) {
    const a = this.others.get(id);
    if (!a || a.status === status) return;
    a.status = status;
    delete a.waitingFor;
    if (status) this.emit(id, toExecution(a));
  }

  private hold(h: Hook, from: string, held: Held) {
    // Only a terminal shows its own prompt as well. A script would hang here for
    // good instead of being refused, so leave it alone.
    if (from !== 'cli') return held.reply();
    const id = h.session_id, requestId = randomUUID(), ask = toAsk(h), call = JSON.stringify([h.tool_name, h.tool_input]);
    const toolId = [...this.started].findLast(([, t]) => t.sessionId === id && t.call === call)?.[0];
    this.pending.set(requestId, { ...held, sessionId: id, ask, toolId, subagent: !!h.agent_id, at: Date.now() });
    held.onGone(() => {
      if (!this.settle((_, x) => x === requestId)) return;
      // Refused in the terminal, or the hook ran out of time and the prompt is still there: look.
      this.status(id, undefined);
      this.soon();
    });
    this.emit(id, { kind: 'request', request: { ...toRequest(requestId, ask), cwd: h.cwd } }, h);
    this.soon();
  }

  /** Closes requests that were answered elsewhere. Returns how many. */
  private settle(which: (p: Pending, requestId: string) => boolean): number {
    const all = [...this.pending].filter(([requestId, p]) => which(p, requestId));
    for (const [requestId, p] of all) {
      this.pending.delete(requestId);
      p.reply();
      this.emit(p.sessionId, { kind: 'request_resolved', requestId });
    }
    return all.length;
  }

  // --- our own sessions -------------------------------------------------

  private planOf(id: string): Plan {
    let p = this.plans.get(id);
    if (!p) this.plans.set(id, (p = new Plan()));
    return p;
  }

  private async open(id: string, cwd: string, { tools, instructions, reads }: Extras, extra: Partial<Options>) {
    // Later changes to a plan only name the number of a step, so its beginning is needed.
    const [binary, before] = await Promise.all([this.cli.binary(), extra.resume ? this.cli.history(extra.resume, 5000).catch(() => []) : []]);
    this.plans.set(id, new Plan(before.findLast((i) => i.plan)?.plan));
    const s: Owned = { cwd, queue: [], wake: () => {}, requests: new Map(), busy: false, due: [], closing: false, q: undefined!, ended: undefined! };
    s.q = this.query({
      prompt: this.input(s),
      options: {
        cwd,
        // Newer models plan without writing it down unless they are given the tools for it.
        env: { ...this.env, CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS: '1', CLAUDE_CODE_ENABLE_TODO_TOOLS: '1' },
        pathToClaudeCodeExecutable: binary,
        // Without this the SDK uses a bare prompt instead of Claude Code's own.
        systemPrompt: { type: 'preset', preset: 'claude_code', ...(instructions ? { append: instructions } : {}) },
        ...(tools ? { mcpServers: { [tools.name]: { command: tools.command, args: tools.args, env: tools.env, alwaysLoad: true } } } : {}),
        // Launching with these tools was the user's consent to them.
        // Nor is the user asked whether it may look at what they gave it themselves.
        canUseTool: (tool, input, { signal, ...options }) => ((tools && tool.startsWith(`mcp__${tools.name}__`)) || (reads && tool === 'Read' && within(reads, input.file_path)) ? Promise.resolve({ behavior: 'allow' }) : this.ask(id, s, { tool, input, options }, signal)),
        ...extra,
      },
    });
    this.owned.set(id, s);
    this.others.delete(id);
    this.emit(id, { kind: 'info', info: { cwd } });
    this.emit(id, { kind: 'connection', connection: 'live', attached: true });
    // The process reports its first state only after the first prompt.
    this.emit(id, { kind: 'execution', execution: 'idle' });
    s.ended = this.read(id, s);
    void this.tellEffort(id);
  }

  /** Claude does not mention it with its answers. The user's settings, the session and the model all have a say in it. */
  private async tellEffort(id: string, wanted?: string) {
    const s = this.owned.get(id), now = s && (await inTime(applied(s.q)).catch(() => undefined)), effort = now ? now.effort ?? '' : wanted;
    if (effort !== undefined && this.owned.get(id) === s && !s?.closing) this.emit(id, { kind: 'info', info: { effort } });
  }

  private async *input(s: Owned): AsyncGenerator<SDKUserMessage> {
    while (!s.closing) {
      const next = s.queue.shift();
      if (next) yield next;
      else await new Promise<void>((r) => (s.wake = r));
    }
  }

  private async read(id: string, s: Owned) {
    let error = '', answered = false;
    const compaction = new Compaction();
    try {
      for await (const m of s.q) {
        const aside = s.due[0] === 'aside';
        for (const body of translate(m)) {
          if (!aside) this.emit(id, body, m);
          else if (body.kind === 'message') {
            answered = true;
            this.emit(id, { ...body, aside: true }, m);
          } else if (body.kind === 'turn_ended') {
            if (body.outcome === 'failed' && !answered) this.emit(id, { kind: 'message', id: `${m.uuid}:0`, role: 'agent', text: body.error ?? 'Claude could not do this.', aside: true }, m);
          } else if (body.kind !== 'execution' || body.execution === 'idle') this.emit(id, body, m);
        }
        const step = compaction.message(m);
        if (step) this.emit(id, step, m);
        if (m.type === 'rate_limit_event') this.heardUsage(heardLimits(this.used, m.rate_limit_info));
        if (m.type === 'result') {
          answered = false;
          s.due.shift();
          if (aside) void this.tellEffort(id); // it may have been /effort or /model
          // Claude says that it works only once, so also if the command came first.
          if (aside && s.due[0] === 'turn') this.emit(id, { kind: 'execution', execution: 'working' });
        }
        if (m.type === 'system' && m.subtype === 'session_state_changed') {
          s.busy = m.state !== 'idle';
          if (!s.busy && !s.queue.length) s.due = [];
        }
        const steps = this.planOf(id).message(m);
        if (steps) this.emit(id, { kind: 'plan', steps });
      }
    } catch (e) {
      error = (e as Error).message;
    }
    if (this.owned.get(id) === s) {
      this.owned.delete(id);
      this.plans.delete(id);
    }
    s.requests.clear();
    // Whatever state it reported last is void now that the process is gone.
    this.emit(id, s.closing ? { kind: 'connection', connection: 'stored' } : { kind: 'connection', connection: 'disconnected', note: `The Claude process ended${error ? `: ${error}` : ''}. The next prompt resumes the conversation.` });
  }

  private ask(id: string, s: Owned, ask: Ask, signal: AbortSignal): Promise<PermissionResult> {
    const requestId = ask.options.requestId ?? randomUUID();
    return new Promise((resolve) => {
      s.requests.set(requestId, { ...ask, resolve });
      signal.addEventListener('abort', () => {
        if (s.requests.delete(requestId)) this.emit(id, { kind: 'request_resolved', requestId });
        resolve({ behavior: 'deny', message: 'Interrupted.' });
      });
      this.emit(id, { kind: 'request', request: { ...toRequest(requestId, ask), cwd: s.cwd } }, ask);
    });
  }

  private async close(id: string) {
    const s = this.owned.get(id);
    if (!s) return;
    s.closing = true;
    s.wake();
    s.q.close();
    await s.ended;
  }

  /**
   * Asks what it would ask in a terminal. There Claude starts in auto mode unless
   * the user's settings name another one, but not when it is started by a program:
   * then it asks about every step. Where auto mode is not available, it asks too.
   */
  private async usual(cwd: string): Promise<Partial<Options>> {
    const own = await this.cli.ownMode(cwd).catch(() => 'not readable');
    return own ? {} : { permissionMode: modes.automatic };
  }

  async launch(o: LaunchOptions) {
    const id = randomUUID();
    await this.open(id, o.cwd, o, {
      sessionId: id,
      ...(o.forkOf ? { resume: o.forkOf, forkSession: true } : {}),
      ...(o.model ? { model: o.model } : {}),
      // One that is only preferred can be named, too: Claude leaves it out by itself where the model has no levels.
      ...(o.effort || o.prefer?.efforts?.length ? { effort: (o.effort || o.prefer!.efforts![0]) as EffortLevel } : {}),
      ...(o.approvals && o.approvals !== 'native' ? { permissionMode: modes[o.approvals] } : await this.usual(o.cwd)),
      ...(o.native as Partial<Options>),
    });
    if (o.prompt) await this.send(id, o.prompt, o.images);
    return id;
  }

  /**
   * Resumes a stored conversation in a process of our own. One that is idle in
   * a terminal is closed there first, once the user has agreed to that.
   */
  async attach(id: string, o: Extras & { cwd?: string; confirmed?: boolean; approvals?: 'ask' | 'automatic'; effort?: string } = {}) {
    if (this.owned.has(id)) return;
    if (!o.cwd) throw new NotPossible('The folder of this session is unknown.');
    // Ask again now: the last poll may be seconds old.
    const a = (await this.cli.agents()).find((x) => x.sessionId === id);
    const { mode, model } = this.others.get(id) ?? {};
    if (a) {
      if (!a.terminal || !a.pid || a.status !== 'idle') throw new NotPossible(inTerminal);
      if (!o.confirmed) throw new NeedsConfirmation(takeOver);
      if (!(await this.cli.end(a.pid))) throw new NotPossible('Claude did not close in its terminal. Close it there, then try again.');
    }
    if (this.owned.has(id)) return;
    await this.open(id, o.cwd, o, {
      resume: id,
      // Never ask less than it did in the terminal.
      ...(a && mode ? { permissionMode: ['default', 'plan', 'acceptEdits', 'auto'].includes(mode) ? (mode as Options['permissionMode'] & string) : 'default' }
        // Claude forgets the mode when its process ends.
        : !a && o.approvals ? { permissionMode: modes[o.approvals] } : await this.usual(o.cwd)),
      ...(a && model ? { model } : {}),
      // It goes on with the same model by itself, but not with the same effort.
      ...(o.effort ? { effort: o.effort as EffortLevel } : {}),
      // Claude notes whose conversation it is. This says that the change is meant.
      ...(this.adopted.has(id) ? { extraArgs: { 'allow-account-switch': null } } : {}),
    });
  }
  async adopt(id: string, from: ProviderAdapter) {
    if (!(from instanceof ClaudeAdapter)) throw new NotPossible('Claude can only take over conversations of another Claude account.');
    if (this.owned.has(id) || (await this.cli.agents()).some((a) => a.sessionId === id)) throw new NotPossible('This conversation is open under that account already. Close it there first.');
    await copyConversation(id, from.home, this.home);
    this.adopted.add(id);
  }
  release(id: string) {
    return this.close(id);
  }

  private need(id: string): Owned {
    const s = this.owned.get(id);
    if (!s) throw new NotPossible(this.others.has(id) ? inTerminal : 'Attach to this session first.');
    return s;
  }

  /** Also steers: a prompt sent while Claude works is read at its next step. */
  async send(id: string, text: string, images: PromptImage[] = []) {
    this.need(id);
    const seen = await Promise.all(images.map(async (i) => ({ type: 'image' as const, source: { type: 'base64' as const, media_type: i.type as 'image/png', data: await fs.readFile(i.path, 'base64') } })));
    const s = this.need(id);
    // It would continue under a new session id that nothing here knows about.
    if (/^\/(clear|new|reset)\b/.test(text.trim())) throw new NotPossible('To clear the context, send /clear with nothing behind it.');
    const uuid = randomUUID(), aside = isAside(text);
    // A prompt becomes part of the turn that runs, a command waits for its end.
    if (aside) s.due.push(...(s.busy && !s.due.length ? ['turn' as const] : []), 'aside');
    else if (s.due.at(-1) !== 'turn') s.due.push('turn');
    s.queue.push({ type: 'user', uuid, message: { role: 'user', content: seen.length ? [{ type: 'text', text }, ...seen] : text }, parent_tool_use_id: null });
    s.wake();
    this.emit(id, { kind: 'message', id: `${uuid}:0`, role: 'user', text, ...(aside ? { aside } : {}), ...(seen.length ? { images: seen.length } : {}) });
  }

  /** Runs Claude without giving it a prompt, so this uses nothing of the plan and leaves no conversation behind. */
  private async briefly<T>(cwd: string, options: Partial<Options>, ask: (q: Query) => Promise<T>): Promise<T> {
    const id = randomUUID(), binary = await this.cli.binary();
    let end = () => {};
    const silence = new Promise<void>((r) => (end = r));
    this.asking.add(id);
    const q = this.query({
      prompt: (async function* (): AsyncGenerator<SDKUserMessage> { await silence; })(),
      options: { sessionId: id, persistSession: false, cwd, env: this.env, pathToClaudeCodeExecutable: binary, strictMcpConfig: true, ...options },
    });
    this.brief.add(q);
    try {
      return await inTime(ask(q));
    } finally {
      this.brief.delete(q);
      end();
      q.close();
      setTimeout(() => this.asking.delete(id), 30_000).unref();
    }
  }

  async commands({ cwd, nativeId }: { cwd: string; nativeId?: string }): Promise<Command[]> {
    const own = nativeId && this.owned.get(nativeId);
    if (own) return toCommands(await inTime(own.q.supportedCommands()));
    const known = this.listed.get(cwd);
    if (known && Date.now() - known.at < 300_000) return known.commands;
    // It needs the project's settings and plugins, but opening the list must not run the hooks for a new session.
    const commands = this.briefly(cwd, { settings: { disableAllHooks: true }, settingsDelivery: 'initialize' }, async (q) => toCommands(await q.supportedCommands()));
    this.listed.set(cwd, { at: Date.now(), commands });
    commands.catch(() => this.listed.delete(cwd));
    return commands;
  }

  /** With the user's own settings, because those can limit the choice. */
  async models({ nativeId = '' }: { nativeId?: string } = {}): Promise<ModelChoice[]> {
    if (this.offered && Date.now() - this.offered.at < 300_000) return this.offered.models;
    const own = this.owned.get(nativeId);
    if (own && !own.closing) return toModels(await inTime(own.q.supportedModels()));
    // A session cannot say what one without a choice would get: it says what it has itself.
    const models = this.briefly(os.tmpdir(), { settings: { disableAllHooks: true }, settingsDelivery: 'initialize' }, async (q) => toModels(await q.supportedModels(), await applied(q).catch(() => undefined)));
    const now = (this.offered = { at: Date.now(), models });
    models.catch(() => { if (this.offered === now) this.offered = null; });
    return models;
  }

  /** Claude reads it before its next step. It names the model itself at the beginning of the next turn. */
  async setModel(id: string, model: string) {
    const { q } = this.need(id);
    await q.setModel(model).catch((e: Error) => { throw new NotPossible(`Claude did not change the model: ${e.message}`); });
    const known = (await this.models({ nativeId: id }).catch(() => [])).find((m) => m.id === model);
    this.emit(id, { kind: 'info', info: { model: known?.reported ?? model } });
    await this.tellEffort(id);
  }
  /** Also from its next step on. Claude lowers it by itself where the model or the organisation has a limit, so ask what became of it. */
  async setEffort(id: string, effort: string) {
    await this.need(id).q.applyFlagSettings({ effortLevel: effort as EffortLevel }).catch((e: Error) => { throw new NotPossible(`Claude did not change the effort: ${e.message}`); });
    await this.tellEffort(id, effort);
  }

  async usage(): Promise<Usage> {
    const ask = (q: Query) => q.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true });
    const own = [...this.owned.values()].find((s) => !s.closing);
    return (this.used = toUsage(own ? await inTime(ask(own.q)) : await this.briefly(os.tmpdir(), { tools: [], settingSources: [] }, ask)));
  }
  private heardUsage(u: Usage | null) {
    if (!u || this.stopped) return;
    this.used = u;
    this.sink.usage?.(u);
  }

  async respond(id: string, requestId: string, answer: Answer) {
    const p = this.pending.get(requestId);
    if (p) return this.respondElsewhere(p, requestId, answer);
    const s = this.need(id);
    const r = s.requests.get(requestId);
    if (!r) throw new NotPossible('This request was already answered.');
    const result = toResult(r, answer); // throws before anything is lost
    s.requests.delete(requestId);
    r.resolve(result);
    this.emit(id, { kind: 'request_resolved', requestId });
  }

  private async respondElsewhere(p: Pending, requestId: string, answer: Answer) {
    const result = toResult(p.ask, answer);
    // Claude ignores a late answer without a word, so make sure that it still asks.
    if (Date.now() - p.at > 3000) {
      const a = (await this.cli.agents().catch(() => [])).find((x) => x.sessionId === p.sessionId);
      if (a && a.status !== 'waiting') this.settle((_, x) => x === requestId);
    }
    if (!this.pending.delete(requestId)) throw new NotPossible('This was already answered in the terminal.');
    p.reply(result);
    this.heardAt.set(p.sessionId, Date.now());
    this.emit(p.sessionId, { kind: 'request_resolved', requestId });
    this.status(p.sessionId, 'busy');
  }

  async setApprovals(id: string, to: 'ask' | 'automatic') {
    const { q } = this.need(id);
    const now = await q.setPermissionMode(modes[to]).catch((e: Error) => { throw new NotPossible(`Claude did not switch: ${e.message}`); });
    const mode = now?.mode ?? modes[to];
    this.emit(id, { kind: 'info', info: { approvals: toApprovals(mode) } });
    if (mode !== modes[to]) throw new NotPossible(to === 'automatic' ? 'Claude did not switch. Its auto mode may not be available for this model.' : 'Claude did not switch.');
  }

  async interrupt(id: string) {
    await this.need(id).q.interrupt();
  }

  history(id: string, o: { limit?: number } = {}) {
    return this.cli.history(id, o.limit ?? 100);
  }
  keepsFor() {
    return this.cli.keeps();
  }
  guides(folder?: string) {
    return guides(this.home, folder);
  }
  async image(id: string, { item, n }: { item: string; n: number }) {
    // Claude writes a prompt down a moment after it has taken it.
    for (let i = 0; ; i++) {
      const found = await pictureOf(this.home, id, item, n);
      if (found || i === 5 || !this.owned.has(id)) return found;
      await new Promise((r) => setTimeout(r, 400));
    }
  }
  listStored(o: { limit?: number } = {}) {
    return this.cli.stored(o.limit ?? 50);
  }

  async oneOff(prompt: string, schema: object, model = 'haiku'): Promise<unknown> {
    const id = randomUUID(), stop = new AbortController(), timer = setTimeout(() => stop.abort(), 120_000);
    this.asking.add(id);
    try {
      const q = this.query({
        prompt,
        options: {
          sessionId: id, persistSession: false, cwd: os.tmpdir(), env: this.env, pathToClaudeCodeExecutable: await this.cli.binary(), abortController: stop,
          // Nothing but the question: no tools, hooks, project files or servers.
          model, tools: [], settingSources: [], strictMcpConfig: true, systemPrompt: 'You write short, factual summaries.',
          outputFormat: { type: 'json_schema', schema: schema as Record<string, unknown> },
        },
      });
      for await (const m of q) {
        if (m.type !== 'result') continue;
        if (m.subtype === 'success' && !m.is_error && m.structured_output) return m.structured_output;
        throw new Error(m.subtype === 'success' ? m.result || 'Claude gave no answer.' : m.errors.join('\n') || m.subtype);
      }
      throw new Error('Claude gave no answer.');
    } catch (e) {
      throw stop.signal.aborted ? new Error('Claude did not answer within two minutes.') : e;
    } finally {
      clearTimeout(timer);
      // The list of sessions can still name it for a moment.
      setTimeout(() => this.asking.delete(id), 30_000).unref();
    }
  }

  capabilities(id: string): Capabilities {
    if (this.owned.has(id)) return { send: yes, steer: yes, respond: yes, interrupt: yes, attach: { ok: false, why: 'Already attached.' } };
    const a = this.others.get(id);
    const no: Can = { ok: false, why: a ? inTerminal : 'Attach first.' };
    return {
      send: no, steer: no, interrupt: no,
      respond: [...this.pending.values()].some((p) => p.sessionId === id) ? yes : no,
      attach: !a ? yes : a.terminal && a.status === 'idle' ? { ok: true, confirm: takeOver } : no,
    };
  }
}

/** Claude answers these questions at once, or not at all. */
async function inTime<T>(answer: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, no) => (timer = setTimeout(() => no(new Error('Claude did not answer in time.')), 20_000)));
  return Promise.race([answer, late]).finally(() => clearTimeout(timer));
}
