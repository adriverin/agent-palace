import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  NeedsConfirmation, NotPossible, unseen,
  type AdapterSink, type AgentEventBody, type Answer, type Can, type Capabilities, type Command, type Extras, type HistoryItem, type LaunchOptions, type ModelChoice, type Picture, type PromptImage, type ProviderAdapter, type SessionInfo, type StoredSession,
} from '@acc/core';
import { Rpc, RpcError, type Msg } from '@acc/core/rpc';
import type { AcpAgent } from './agents.ts';
import { startAgent, type AgentProcess } from './process.ts';
import { toOutcome, toRequest, Transcript, type Option } from './translate.ts';

export { knownAgents, type AcpAgent } from './agents.ts';

/** An agent process that is ready to take a session. */
interface Agent {
  rpc: Rpc;
  process: AgentProcess;
  capabilities: any;
  logins: { id: string; name?: string; description?: string }[];
}
interface Open {
  agent: Agent;
  cwd: string;
  talk: Transcript;
  /** It works on a prompt. */
  busy: boolean;
  stopping: NodeJS.Timeout | undefined;
  requests: Map<string, { m: Msg; options: Option[]; toolCallId: string }>;
  toldAt: number;
  /** What comes before its first prompt: the protocol has no place for instructions. */
  instructions: string;
  /** Null until it has said which commands it has. */
  commands: Command[] | null;
  /** What can be set for it, as the agent said last. */
  options: unknown;
}

const protocolVersion = 1;
const signInFirst = -32000;
const yes: Can = { ok: true };
const no = (why: string): Can => ({ ok: false, why });
const servers = ({ tools: t }: Extras) => (t ? [{ name: t.name, command: t.command, args: t.args, env: Object.entries(t.env).map(([name, value]) => ({ name, value })) }] : []);

/**
 * Any agent that speaks the Agent Client Protocol (https://agentclientprotocol.com).
 * Each session gets a process of its own, in its own folder. The protocol
 * cannot find sessions that run in other programs.
 */
export class AcpAdapter implements ProviderAdapter {
  readonly id: string;
  readonly provider = 'acp';
  readonly canAsk = false;
  readonly offersLate = true;
  private how: AcpAgent;
  /** What to call it in messages. */
  private name: string;
  private sink!: AdapterSink;
  private open = new Map<string, Open>();
  private opening = new Set<string>();
  private running = new Set<AgentProcess>();
  /** Sessions that this app had open last, so nobody else is expected to have them. */
  private ours = new Set<string>();
  private closed = new Map<string, { talk: Transcript; at: number }>();
  private known: any = null;
  /** What a session offered last. Without one, the agent does not say. */
  private offered: Command[] = [];
  private choice: ModelChoice[] = [];
  private healthy = false;
  private stopped = false;
  private retry: NodeJS.Timeout | undefined;
  private graceMs: number;

  constructor(how: AcpAgent, o: { graceMs?: number } = {}) {
    this.how = how;
    this.name = path.basename(how.command);
    this.id = how.id;
    this.graceMs = o.graceMs ?? 10_000;
  }

  async start(sink: AdapterSink, follow: string[] = []) {
    this.sink = sink;
    this.ours = new Set(follow);
    // In the background: some agents take seconds to start, and the others should not wait for them.
    void this.look();
    this.retry = setInterval(() => this.healthy || void this.look(), 60_000);
    this.retry.unref();
  }
  /** Starts the agent once to see whether it works and what it can do. */
  private look() {
    return this.briefly(os.homedir(), async () => {}).catch((e: Error) => this.setHealth(false, e.message));
  }
  async stop() {
    this.stopped = true;
    clearInterval(this.retry);
    for (const o of this.open.values()) clearTimeout(o.stopping);
    this.open.clear();
    await Promise.all([...this.running].map((p) => (p.close(), p.ended)));
  }

  private setHealth(ok: boolean, note = '', version = '') {
    this.healthy = ok;
    if (!this.stopped) this.sink.health({ ok, ...(note ? { note } : {}), ...(version ? { version } : {}) });
  }
  private emit(nativeId: string, body: AgentEventBody, raw?: unknown) {
    if (!this.stopped) this.sink.event({ ...body, nativeId, at: Date.now(), ...(raw === undefined ? {} : { raw }) });
  }

  // --- the agent process ------------------------------------------------

  private async begin(cwd: string): Promise<Agent> {
    if (this.stopped) throw new NotPossible('The app is closing.');
    const process = await startAgent(this.how, cwd).catch((e) => {
      this.setHealth(false, e.message);
      throw new NotPossible(e.message);
    });
    this.running.add(process);
    void process.ended.then(() => this.running.delete(process));
    const rpc = new Rpc(process, this.name);
    try {
      // Only what this app really does. Without these, the agent reads, writes and runs by itself.
      const r = await rpc.call('initialize', {
        protocolVersion, clientInfo: { name: 'agent-control-centre', title: 'Agent Control Centre', version: '0.1.0' },
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      }, 45_000);
      if (r?.protocolVersion !== protocolVersion) throw new Error(`It speaks version ${r?.protocolVersion} of the protocol, and this app version ${protocolVersion}.`);
      this.known = r.agentCapabilities ?? {};
      this.setHealth(true, '', String(r.agentInfo?.version ?? 'not reported'));
      return { rpc, process, capabilities: this.known, logins: r.authMethods ?? [] };
    } catch (e) {
      const last = process.lastWords();
      process.close();
      const message = `"${[this.name, ...this.how.args].join(' ')}" does not answer as an ACP agent. It may need an update. ${(e as Error).message}${last ? ` It said: ${last}` : ''}`;
      this.setHealth(false, message);
      throw new NotPossible(message);
    }
  }
  private async briefly<T>(cwd: string, use: (a: Agent) => Promise<T>): Promise<T> {
    const agent = await this.begin(cwd);
    try {
      return await use(agent);
    } finally {
      agent.process.close();
    }
  }
  /** Opens a session. Picks the configured login if the agent wants one; anything else needs its own terminal. */
  private async enter(a: Agent, method: string, params: object): Promise<any> {
    const call = () => a.rpc.call(method, params, 60_000);
    const refused = (e: unknown): e is RpcError => e instanceof RpcError && e.code === signInFirst;
    return call().catch(async (e) => {
      if (!refused(e)) throw e;
      const login = a.logins.find((l) => l.id === this.how.authenticate), first = `Sign in to ${this.name} in a terminal first.`;
      if (!login) throw new NotPossible(`${first} It said: ${e.message}`);
      await a.rpc.call('authenticate', { methodId: login.id }, 15_000).catch(() => { throw new NotPossible(`${first} ${login.description ?? e.message}`); });
      return call().catch((again) => { throw refused(again) ? new NotPossible(`${first} ${again.message}`) : again; });
    });
  }

  // --- sessions ---------------------------------------------------------

  private async session(cwd: string, enter: (a: Agent, listen: (id: string) => Open) => Promise<{ id: string; reply: any }>): Promise<string> {
    const agent = await this.begin(cwd);
    let id = '';
    const open: Open = { agent, cwd, talk: new Transcript(cwd), busy: false, stopping: undefined, requests: new Map(), toldAt: 0, instructions: '', commands: null, options: null };
    let replaying = true;
    agent.rpc.onServer = (m) => {
      if (m.method === 'session/update' && m.params?.update?.sessionUpdate === 'available_commands_update') this.offered = open.commands = toCommands(m.params.update.availableCommands);
      if (replaying && m.method === 'session/update') open.talk.apply(m.params?.update, true);
      else this.receive(id, open, m);
    };
    agent.rpc.onClose = () => this.lost(id, open);
    try {
      const entered = await enter(agent, () => open);
      id = entered.id;
      open.talk.end();
      replaying = false;
      this.open.set(id, open);
      this.ours.add(id);
      this.closed.delete(id);
      this.emit(id, { kind: 'info', info: { cwd, approvals: 'unknown', ...this.heardOptions(open, entered.reply?.configOptions) } });
      this.emit(id, { kind: 'connection', connection: 'live', attached: true });
      this.emit(id, { kind: 'execution', execution: 'idle' });
      if (open.talk.plan.length) this.emit(id, { kind: 'plan', steps: open.talk.plan });
      return id;
    } catch (e) {
      const last = agent.process.lastWords();
      agent.process.close();
      if (e instanceof NotPossible) throw e;
      throw new NotPossible([`${this.name}: ${(e as Error).message}`, e instanceof RpcError ? detailOf(e) : last].filter(Boolean).join(' '));
    }
  }

  async launch(o: LaunchOptions) {
    if (o.approvals === 'ask') throw new NotPossible('This agent decides by its own settings when to ask. Change them in its own configuration.');
    const id = await this.session(o.cwd, async (a) => {
      const place = { cwd: o.cwd, mcpServers: servers(o) };
      if (o.forkOf && !a.capabilities.sessionCapabilities?.fork) throw new NotPossible('This agent cannot copy a conversation.');
      let reply = await this.enter(a, o.forkOf ? 'session/fork' : 'session/new', { ...(o.forkOf ? { sessionId: o.forkOf } : {}), ...place });
      const id: string = reply.sessionId;
      // A copy starts without telling what was said before.
      if (o.forkOf && a.capabilities.loadSession) reply = { ...reply, ...(await a.rpc.call('session/load', { sessionId: id, ...place }, 60_000)) };
      if (o.model) {
        const { configId, value } = findModel(reply.configOptions, o.model);
        reply = { ...reply, ...(await a.rpc.call('session/set_config_option', { sessionId: id, configId, value })) };
      }
      else if (o.prefer?.model) reply = await this.preferred(a, id, reply, () => findModel(reply.configOptions, o.prefer!.model!));
      if (o.effort) reply = { ...reply, ...(await a.rpc.call('session/set_config_option', { sessionId: id, ...findEffort(reply.configOptions, o.effort) })) };
      else {
        const has = option(reply.configOptions, 'thought_level')?.choices.map((l) => l.value), level = o.prefer?.efforts?.find((l) => has?.includes(l));
        if (level) reply = await this.preferred(a, id, reply, () => findEffort(reply.configOptions, level));
      }
      return { id, reply };
    });
    if (o.instructions) this.need(id).instructions = o.instructions;
    if (o.prompt) await this.send(id, o.prompt, o.images);
    return id;
  }

  /** Sets what the user would like for new sessions. If that is not possible, the agent works as it would by itself. */
  private async preferred(a: Agent, sessionId: string, reply: any, find: () => { configId: string; value: string }): Promise<any> {
    try {
      return { ...reply, ...(await a.rpc.call('session/set_config_option', { sessionId, ...find() })) };
    } catch (e) {
      if (e instanceof NotPossible || e instanceof RpcError) return reply;
      throw e;
    }
  }

  async attach(id: string, o: Extras & { confirmed?: boolean; cwd?: string } = {}) {
    if (this.open.has(id)) return;
    if (!this.known) await this.briefly(o.cwd ?? os.homedir(), async () => {});
    const can = this.capabilities(id).attach;
    if (!can.ok) throw new NotPossible(can.why);
    if (can.confirm && !o.confirmed) throw new NeedsConfirmation(can.confirm);
    const { cwd } = o;
    if (!cwd) throw new NotPossible('The folder of this conversation is not known.');
    // Two processes on one conversation would each miss what the other does.
    if (this.opening.has(id)) throw new NotPossible('It is being opened already.');
    this.opening.add(id);
    try {
      await this.session(cwd, async (a) => ({ id, reply: await this.enter(a, a.capabilities.loadSession ? 'session/load' : 'session/resume', { sessionId: id, cwd, mcpServers: servers(o) }) }));
    } finally {
      this.opening.delete(id);
    }
  }

  async release(id: string) {
    const o = this.open.get(id);
    if (!o) return;
    this.leave(id, o);
    if (o.agent.capabilities.sessionCapabilities?.close) await o.agent.rpc.call('session/close', { sessionId: id }, 3000).catch(() => {});
    o.agent.process.close();
    this.emit(id, { kind: 'connection', connection: 'stored' });
  }
  private leave(id: string, o: Open) {
    clearTimeout(o.stopping);
    this.open.delete(id);
    this.closed.set(id, { talk: o.talk, at: Date.now() });
    if (this.closed.size > 20) this.closed.delete(this.closed.keys().next().value!);
  }
  /** The process ended without being asked to. */
  private lost(id: string, o: Open, why = `${this.name} stopped unexpectedly. ${o.agent.process.lastWords()}`.trim()) {
    if (this.open.get(id) !== o) return;
    for (const body of o.talk.end()) this.emit(id, body);
    this.leave(id, o);
    this.emit(id, { kind: 'connection', connection: 'disconnected', note: why });
  }

  private receive(id: string, o: Open, m: Msg) {
    const asks = m.id !== undefined;
    const mine = m.params?.sessionId === id;
    if (m.method === 'session/update' && mine) {
      const u = m.params.update;
      for (const body of o.talk.apply(u)) this.emit(id, body, m);
      if (u?.sessionUpdate === 'session_info_update' && u.title) this.emit(id, { kind: 'info', info: { name: u.title } }, m);
      if (u?.sessionUpdate === 'config_option_update') this.emit(id, { kind: 'info', info: this.heardOptions(o, u.configOptions) }, m);
      return this.stillThere(id, o, String(u?.sessionUpdate));
    }
    if (m.method === 'session/request_permission' && asks) {
      const { toolCall, options } = m.params;
      if (this.open.get(id) !== o || !o.busy || o.stopping) return o.agent.rpc.reply(m.id!, { outcome: { outcome: 'cancelled' } });
      for (const body of [...o.talk.flush(), ...(mine ? o.talk.tool(toolCall) : [])]) this.emit(id, body, m);
      const requestId = `${m.id}-${toolCall.toolCallId}`;
      o.requests.set(requestId, { m, options, toolCallId: toolCall.toolCallId });
      // It can also come from a subagent, whose tool calls are not part of this conversation.
      return this.emit(id, { kind: 'request', request: toRequest(requestId, (mine && o.talk.call(toolCall.toolCallId)) || toolCall, options, o.cwd) }, m);
    }
    if (asks) o.agent.rpc.refuse(m.id!, -32601, `${m.method} is not supported.`);
    else this.stillThere(id, o, String(m.method));
  }
  /** Thinking and small updates have no place here, but they do show that it is alive. */
  private stillThere(id: string, o: Open, type: string) {
    if (!o.busy || Date.now() - o.toldAt < 5000) return;
    o.toldAt = Date.now();
    this.emit(id, { kind: 'native', type });
  }

  private need(id: string): Open {
    const o = this.open.get(id);
    if (!o) throw new NotPossible('Attach to this session first.');
    return o;
  }

  async send(id: string, text: string, images: PromptImage[] = []) {
    const sees = !!this.need(id).agent.capabilities.promptCapabilities?.image;
    const seen = sees ? await Promise.all(images.map(async (i): Promise<Picture> => ({ type: i.type, data: await fs.readFile(i.path, 'base64') }))) : [];
    if (images.length && !sees) text = unseen(text);
    const o = this.need(id);
    if (o.busy) throw new NotPossible(oneAtATime);
    o.busy = true;
    this.emit(id, { kind: 'execution', execution: 'working' });
    for (const body of o.talk.typed(text, seen)) this.emit(id, body);
    const before = o.instructions ? [{ type: 'text', text: `<instructions>\n${o.instructions}\n</instructions>` }] : [];
    o.instructions = '';
    // The reply comes when the turn is over, however long that takes.
    void o.agent.rpc.call('session/prompt', { sessionId: id, prompt: [...before, { type: 'text', text }, ...seen.map((i) => ({ type: 'image', mimeType: i.type, data: i.data }))] }, 0).then(
      (r) => this.finish(id, o, outcomeOf(r?.stopReason)),
      (e: Error) => e instanceof RpcError && this.finish(id, o, { outcome: 'failed', error: [e.message, detailOf(e)].filter(Boolean).join(' ') }),
    );
  }
  private finish(id: string, o: Open, end: { outcome: 'completed' | 'interrupted' | 'failed'; error?: string }) {
    if (this.open.get(id) !== o) return;
    clearTimeout(o.stopping);
    o.stopping = undefined;
    o.busy = false;
    for (const body of o.talk.end()) this.emit(id, body);
    this.dropRequests(id, o);
    this.emit(id, { kind: 'execution', execution: 'idle' });
    this.emit(id, { kind: 'turn_ended', ...end });
  }
  private dropRequests(id: string, o: Open, reply = false) {
    for (const [requestId, { m }] of o.requests) {
      if (reply) o.agent.rpc.reply(m.id!, { outcome: { outcome: 'cancelled' } });
      this.emit(id, { kind: 'request_resolved', requestId });
    }
    o.requests.clear();
  }

  async respond(id: string, requestId: string, answer: Answer) {
    const o = this.need(id), r = o.requests.get(requestId);
    if (!r) throw new NotPossible('This request was already answered.');
    const outcome = toOutcome(r.options, answer);
    if (answer.type === 'decision' && answer.decision === 'deny') o.talk.rejected.add(r.toolCallId);
    o.agent.rpc.reply(r.m.id!, { outcome });
    o.requests.delete(requestId);
    this.emit(id, { kind: 'request_resolved', requestId });
  }

  async interrupt(id: string) {
    const o = this.need(id);
    if (!o.busy) throw new NotPossible('Nothing is running.');
    if (o.stopping) return;
    // The turn is over only when the agent says so. Some never do.
    o.stopping = setTimeout(() => {
      this.lost(id, o, 'It did not stop when asked to, so it was closed. Send a prompt to continue.');
      o.agent.process.close();
    }, this.graceMs);
    o.agent.rpc.notify('session/cancel', { sessionId: id });
    this.dropRequests(id, o, true);
  }

  async history(id: string, o: { limit?: number; cwd?: string } = {}): Promise<HistoryItem[]> {
    const limit = o.limit ?? 100, open = this.open.get(id), recent = this.closed.get(id);
    if (open) return open.talk.items.slice(-limit);
    if (recent && Date.now() - recent.at < 60_000) return recent.talk.items.slice(-limit);
    if (!o.cwd) throw new NotPossible('The folder of this conversation is not known.');
    const talk = await this.briefly(o.cwd, async (a) => {
      if (!a.capabilities.loadSession) throw new NotPossible('This agent does not give back earlier conversations.');
      const talk = new Transcript(o.cwd!);
      a.rpc.onServer = (m) => {
        if (m.method === 'session/update' && m.params?.sessionId === id) talk.apply(m.params.update, true);
        else if (m.id !== undefined) a.rpc.refuse(m.id, -32601, 'Only reading.');
      };
      await this.enter(a, 'session/load', { sessionId: id, cwd: o.cwd, mcpServers: [] });
      talk.end();
      return talk;
    });
    this.closed.set(id, { talk, at: Date.now() });
    return talk.items.slice(-limit);
  }
  /** Agents do not give back a single item, so it is only here as long as its conversation is. */
  async image(id: string, { item, n }: { item: string; n: number }) {
    return (this.open.get(id)?.talk ?? this.closed.get(id)?.talk)?.pictures.get(item)?.[n] ?? null;
  }

  async listStored(o: { limit?: number } = {}): Promise<StoredSession[]> {
    const limit = o.limit ?? 50;
    return this.briefly(os.homedir(), async (a) => {
      if (!a.capabilities.sessionCapabilities?.list) throw new NotPossible('This agent does not list its past conversations. Those that were started here stay in your list.');
      const all: StoredSession[] = [];
      let cursor: string | undefined;
      do {
        const page = await this.enter(a, 'session/list', cursor ? { cursor } : {});
        const found: any[] = page.sessions ?? [];
        all.push(...found.map((s) => ({ nativeId: s.sessionId, cwd: s.cwd, ...(s.title ? { name: s.title } : {}), ...(Date.parse(s.updatedAt) ? { updatedAt: Date.parse(s.updatedAt) } : {}) })));
        cursor = found.length ? page.nextCursor : undefined;
      } while (cursor && all.length < limit);
      return all.sort((x, y) => (y.updatedAt ?? 0) - (x.updatedAt ?? 0)).slice(0, limit);
    });
  }

  /** It takes them as ordinary text and acts on them itself. */
  async commands({ nativeId = '' }: { nativeId?: string }): Promise<Command[]> {
    return this.open.get(nativeId)?.commands ?? this.offered;
  }

  /** The agent only says it for a session, and opening one just to ask would leave an empty conversation behind. */
  async models({ nativeId = '' }: { nativeId?: string } = {}): Promise<ModelChoice[]> {
    const own = this.open.get(nativeId);
    return own ? toModels(own.options) : this.choice;
  }
  async setModel(id: string, model: string) {
    const o = this.need(id), { configId, value } = findModel(o.options, model);
    const reply = await o.agent.rpc.call('session/set_config_option', { sessionId: id, configId, value }).catch((e) => { throw e instanceof RpcError ? new NotPossible(`${this.name}: ${e.message}`) : e; });
    this.emit(id, { kind: 'info', info: { model: value, ...this.heardOptions(o, reply?.configOptions) } });
  }
  async setEffort(id: string, effort: string) {
    const o = this.need(id), { configId, value } = findEffort(o.options, effort);
    const reply = await o.agent.rpc.call('session/set_config_option', { sessionId: id, configId, value }).catch((e) => { throw e instanceof RpcError ? new NotPossible(`${this.name}: ${e.message}`) : e; });
    this.emit(id, { kind: 'info', info: { effort: value, ...this.heardOptions(o, reply?.configOptions) } });
  }
  private heardOptions(o: Open, options: unknown): SessionInfo {
    if (!Array.isArray(options)) return {};
    o.options = options;
    this.choice = toModels(options);
    return modelOf(options);
  }

  capabilities(id: string): Capabilities {
    const o = this.open.get(id);
    if (o) return { send: o.busy ? no(oneAtATime) : yes, steer: no(oneAtATime), respond: yes, interrupt: yes, attach: no('Already attached.') };
    const not = no('Attach first.');
    const back = !this.known || this.known.loadSession || this.known.sessionCapabilities?.resume;
    return { send: not, steer: not, respond: not, interrupt: not, attach: !back ? no('This agent cannot continue earlier conversations.') : this.ours.has(id) ? yes : { ok: true, confirm: maybeElsewhere } };
  }
}

const oneAtATime = 'It takes the next prompt when this turn is over. To redirect it now, interrupt it first.';
const maybeElsewhere = 'This app cannot see whether the conversation is open in another program. If it is, both would drive it at once. Continue only if it is closed everywhere else.';

const detailOf = (e: RpcError) => (typeof e.data === 'string' ? e.data : typeof (e.data as any)?.message === 'string' && (e.data as any).message !== e.message ? (e.data as any).message : '');

function outcomeOf(stopReason: unknown): { outcome: 'completed' | 'interrupted' | 'failed'; error?: string } {
  switch (stopReason) {
    case 'cancelled': return { outcome: 'interrupted' };
    case 'refusal': return { outcome: 'failed', error: 'The model refused to continue.' };
    case 'max_tokens': return { outcome: 'failed', error: 'It reached the token limit.' };
    case 'max_turn_requests': return { outcome: 'failed', error: 'It reached the limit of steps for one turn.' };
    default: return { outcome: 'completed' };
  }
}

const toCommands = (all: any): Command[] => (Array.isArray(all) ? all : []).filter((c) => typeof c?.name === 'string').map((c) => ({ name: `/${c.name.replace(/^\//, '')}`, about: String(c.description ?? ''), ...(c.input?.hint ? { hint: String(c.input.hint) } : {}) }));

type Choice = { value: string; name?: string; description?: string };
function option(options: any, category: 'model' | 'thought_level'): { id: string; current: string; choices: Choice[] } | null {
  const o = (Array.isArray(options) ? options : []).find((x: any) => x?.category === category && Array.isArray(x.options));
  return o ? { id: o.id, current: String(o.currentValue ?? ''), choices: o.options.flatMap((c: any) => c.options ?? [c]) } : null;
}
/** It only names the levels of the model that it uses now. */
const toModels = (options: unknown): ModelChoice[] => {
  const m = option(options, 'model'), level = option(options, 'thought_level');
  return (m?.choices ?? []).map((c) => ({ id: c.value, name: c.name || c.value, ...(c.description ? { about: c.description } : {}), ...(c.value === m!.current && level ? { efforts: level.choices.map((l) => l.value) } : {}) }));
};
const modelOf = (options: any): SessionInfo => {
  const m = option(options, 'model'), level = option(options, 'thought_level');
  return { ...(m?.current ? { model: m.current } : {}), effort: level?.current ?? '' };
};
function findEffort(options: any, wanted: string): { configId: string; value: string } {
  const l = option(options, 'thought_level'), hit = l?.choices.find((c) => c.value === wanted);
  if (!l || !hit) throw new NotPossible(l ? `It offers no effort "${wanted}", only ${l.choices.map((c) => c.value).join(', ')}.` : 'The effort of this agent can only be chosen in its own settings.');
  return { configId: l.id, value: hit.value };
}
function findModel(options: any, wanted: string): { configId: string; value: string } {
  const m = option(options, 'model'), w = wanted.toLowerCase();
  if (!m) throw new NotPossible('The model of this agent can only be chosen in its own settings.');
  const hit = m.choices.find((c) => c.value.toLowerCase() === w) ?? m.choices.find((c) => c.name?.toLowerCase() === w || c.value.toLowerCase().endsWith(`/${w}`));
  if (!hit) throw new NotPossible(`There is no model called "${wanted}". It offers ${m.choices.slice(0, 12).map((c) => c.value).join(', ')}${m.choices.length > 12 ? ` and ${m.choices.length - 12} more` : ''}.`);
  return { configId: m.id, value: hit.value };
}
