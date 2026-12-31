import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import {
  NeedsConfirmation, NotPossible, toPicture,
  type AdapterSink, type AgentEventBody, type Answer, type Can, type Capabilities, type Command, type Extras, type HistoryItem, type LaunchOptions, type ModelChoice, type Picture, type PromptImage, type ProviderAdapter, type StoredSession, type Usage,
} from '@acc/core';
import { leftText } from '@acc/core/limits';
import { Rpc, RpcError, type Msg, type Transport } from '@acc/core/rpc';
import { codexHome, connectSocket, readPages } from './client.ts';
import { guides } from './guides.ts';
import { commands, findCommand, setEffort, setModel, type Outcome, type Settings, type Thread as Target } from './commands.ts';
import { testedVersion, type Model, type RateLimits, type Skill, type Thread, type ThreadStatus } from './protocol.ts';
import { imagesOf, requestKey, toApprovals, toExecution, toHistory, toLimits, toResponse, translate } from './translate.ts';

export { codexHome, connectSocket } from './client.ts';

interface Followed {
  turnId: string | null;
  /** Unanswered server requests, by our own id. */
  requests: Map<string, Msg & { answered?: boolean }>;
  /** Open items, for approvals that only name the item. */
  items: Map<string, any>;
  /** Until our own tools are there. Codex would begin the first turn without them. */
  tools?: Promise<void>;
  cwd: string;
  now: Settings;
  /** Tokens in its context, and how many fit. */
  context: { full: number; of: number | null } | null;
  /** The turn that runs only shortens the conversation. That is no work, so it does not count as a turn. */
  aside: boolean;
}

/** A question asked through `oneOff`. */
interface Asked {
  text: string;
  end: (error?: string) => void;
}

/** Settings for one thread, on top of the user's own. */
/** For a thread that Codex loads now. One that is loaded already would be copied to change them. */
const extras = ({ tools, instructions, effort }: Extras & { effort?: string }) => ({
  config: {
    // Off for most models, and without it a thread does not say how far it is.
    'tools.update_plan.enabled': true,
    ...(effort ? { model_reasoning_effort: effort } : {}),
    // The user agreed to these tools by launching with them, and one of them waits for other agents.
    ...(tools ? { mcp_servers: { [tools.name]: { command: tools.command, args: tools.args, env: tools.env, default_tools_approval_mode: 'approve', tool_timeout_sec: 1800 } } } : {}),
  },
  ...(instructions ? { developerInstructions: instructions } : {}),
});

/** Nothing that is too large to show, and nothing that never ends. */
const contentOf = async (file: string) => {
  const s = await fs.stat(file).catch(() => null);
  return s?.isFile() && s.size <= 20 * 1024 * 1024 ? fs.readFile(file, 'base64').catch(() => null) : null;
};
const input = (text: string, images: PromptImage[] = []): object[] => [{ type: 'text', text, text_elements: [] }, ...images.map((i) => ({ type: 'localImage', path: i.path }))];
const thousand = (n: number) => `${Math.round(n / 1000)}k`;
const yes: Can = { ok: true };

/**
 * Codex threads on the shared app-server. Threads outlive this process, so a
 * restart only has to follow them again.
 */
export class CodexAdapter implements ProviderAdapter {
  readonly id = 'codex';
  readonly provider = 'codex';
  readonly effortFrom = 'turn';
  oneOffModel = 'Codex';
  /** The smallest model that Codex offers, for `oneOff`. Without one it is the user's usual model. */
  private small: Promise<string | undefined> = Promise.resolve(undefined);
  private sink!: AdapterSink;
  private rpc: Rpc | null = null;
  private connecting: Promise<Rpc> | null = null;
  private stopped = false;
  private followed = new Map<string, Followed>();
  private asking = new Map<string, Asked>();
  /** What the server said last about the plan, by kind of use. */
  private limits = new Map<string, RateLimits>();
  /** By thread, how far its tool servers are. This can arrive ahead of the thread itself. */
  private servers = new Map<string, Map<string, string>>();
  private onServers = new Set<() => void>();
  /** Status of every thread the server has loaded, followed or not. */
  private seen = new Map<string, string>();
  private poll: NodeJS.Timeout | undefined;
  private connect: () => Promise<Transport>;
  private every: number;
  private patience: number;

  constructor(o: { connect?: () => Promise<Transport>; pollMs?: number; /** How long to wait for a word about the tools. */ patience?: number } = {}) {
    this.connect = o.connect ?? connectSocket;
    this.every = o.pollMs ?? 4000;
    this.patience = o.patience ?? 1500;
  }

  async start(sink: AdapterSink, follow: string[] = []) {
    this.sink = sink;
    for (const id of follow) this.track(id);
    await this.tick();
    if (!this.rpc) for (const id of this.followed.keys()) this.emit(id, { kind: 'connection', connection: 'disconnected', note: 'The Codex server is not reachable.' });
    this.poll = setInterval(() => void this.tick(), this.every);
  }
  async stop() {
    this.stopped = true;
    clearInterval(this.poll);
    this.rpc?.close();
  }

  private emit(nativeId: string, body: AgentEventBody, raw?: unknown) {
    this.sink.event({ ...body, nativeId, at: Date.now(), ...(raw === undefined ? {} : { raw }) });
  }

  // --- connection -------------------------------------------------------

  private async open(): Promise<Rpc> {
    if (this.rpc) return this.rpc;
    this.connecting ??= (async () => {
      const rpc = new Rpc(await this.connect(), 'the Codex server');
      rpc.onServer = (m) => this.receive(m);
      rpc.onClose = () => this.lost(rpc);
      const init = await rpc.call('initialize', {
        clientInfo: { name: 'agent_control_centre', title: 'Agent Control Centre', version: '0.1.0' },
        capabilities: { experimentalApi: true, requestAttestation: false },
      });
      rpc.notify('initialized');
      this.small = rpc.call('model/list', {}).then(({ data }) => {
        // They come with the newest first.
        const m = (data as Model[]).find((x) => !x.hidden && /luna/i.test(x.id));
        if (m) this.oneOffModel = m.displayName;
        return m?.id;
      }).catch(() => undefined);
      const version = /\/(\d+\.\d+\.\d+)/.exec(init.userAgent ?? '')?.[1] ?? 'unknown';
      this.rpc = rpc;
      this.sink.health({ ok: true, version, ...(version === testedVersion ? {} : { note: `Tested with ${testedVersion}. Run \`npm run check:codex\`.` }) });
      // After a lost connection, pick up where we were. Codex replays pending approvals.
      const loaded: string[] = this.followed.size ? (await rpc.call('thread/loaded/list')).data : [];
      await Promise.all([...this.followed.keys()].map((id) => this.followAgain(rpc, id, loaded.includes(id))));
      return rpc;
    })().finally(() => (this.connecting = null));
    return this.connecting;
  }

  private async followAgain(rpc: Rpc, id: string, loaded: boolean) {
    try {
      if (loaded) return await this.follow(rpc, id, true);
      // The server let go of it, so something else may have it open by now.
      this.followed.delete(id);
      this.emit(id, { kind: 'connection', connection: 'stored' });
    } catch (e) {
      this.followed.delete(id);
      this.emit(id, { kind: 'connection', connection: 'disconnected', note: (e as Error).message });
    }
  }

  private lost(rpc: Rpc) {
    if (this.rpc !== rpc) return;
    this.rpc = null;
    if (this.stopped) return;
    this.sink.health({ ok: false, note: 'Lost the connection to the Codex server. Retrying.' });
    for (const a of this.asking.values()) a.end('Lost the connection to the Codex server.');
    for (const [id, f] of this.followed) {
      f.requests.clear();
      this.emit(id, { kind: 'connection', connection: 'disconnected', note: 'Lost the connection to the Codex server.' });
    }
    for (const id of this.seen.keys()) if (!this.followed.has(id)) this.emit(id, { kind: 'connection', connection: 'stored' });
    this.seen.clear();
  }

  /** Reconnects if needed, then notices threads other clients have open. */
  private async tick() {
    if (this.stopped) return;
    try {
      const rpc = await this.open();
      const loaded = new Set<string>((await rpc.call('thread/loaded/list')).data);
      for (const id of [...this.seen.keys()]) {
        if (loaded.has(id)) continue;
        this.seen.delete(id);
        if (!this.followed.has(id)) this.emit(id, { kind: 'connection', connection: 'stored' });
      }
      for (const id of loaded) {
        if (this.followed.has(id) || this.asking.has(id)) continue;
        const { thread } = (await rpc.call('thread/read', { threadId: id })) as { thread: Thread };
        this.observe(thread);
      }
    } catch (e) {
      if (!this.rpc && !this.stopped) this.sink.health({ ok: false, note: (e as Error).message });
    }
  }

  /** A thread we can see but do not follow: report changes in its status. */
  private observe(t: Thread) {
    const now = JSON.stringify(t.status);
    const before = this.seen.get(t.id);
    if (before === now) return;
    this.seen.set(t.id, now);
    if (!before) {
      this.emit(t.id, { kind: 'info', info: this.info(t) });
      this.emit(t.id, { kind: 'connection', connection: 'live' });
    }
    this.emit(t.id, toExecution(t.status));
    // Turn results are only sent to followers, so infer this one.
    if (before && (JSON.parse(before) as ThreadStatus).type === 'active' && t.status.type === 'idle') this.emit(t.id, { kind: 'turn_ended', outcome: 'completed' });
  }

  private info(t: Thread) {
    const name = t.name ?? t.preview;
    return { cwd: t.cwd, ...(name ? { name } : {}), ...(t.model ? { model: t.model } : {}), ...(t.gitInfo?.branch ? { branch: t.gitInfo.branch } : {}), updatedAt: t.updatedAt * 1000 };
  }

  private receive(m: Msg) {
    if (m.method === 'account/rateLimits/updated') {
      this.learn([m.params.rateLimits]);
      return this.sink.usage?.(this.known());
    }
    const id = m.params?.threadId as string | undefined;
    const f = id ? this.followed.get(id) : undefined;
    const asked = id ? this.asking.get(id) : undefined;
    if (asked) {
      if (m.method === 'item/completed' && m.params.item.type === 'agentMessage') asked.text = m.params.item.text ?? '';
      if (m.method === 'turn/completed') asked.end(m.params.turn.status === 'completed' ? undefined : (m.params.turn.error?.message ?? 'Codex did not finish.'));
      return;
    }
    if (id && m.method === 'mcpServer/startupStatus/updated') {
      if (!this.servers.has(id)) this.servers.set(id, new Map());
      this.servers.get(id)!.set(m.params.name, m.params.status);
      for (const f of [...this.onServers]) f();
      return;
    }
    // Status changes of other threads are handled by polling.
    if (!id || !f || /delta$/i.test(m.method!)) return;
    const { turn, turnId, item } = m.params;
    if (m.method === 'turn/started') f.turnId = turn.id;
    else if (m.method === 'turn/completed') {
      f.turnId = null;
      f.items.clear();
    } else if (turnId && m.method!.startsWith('item/')) f.turnId = turnId;
    if (m.method === 'item/started') f.items.set(item.id, item);
    if (m.method === 'item/completed') f.items.delete(item.id);
    if (m.method === 'serverRequest/resolved') {
      for (const [requestId, r] of f.requests) {
        if (r.id !== m.params.requestId) continue;
        f.requests.delete(requestId);
        this.emit(id, { kind: 'request_resolved', requestId }, m);
      }
      return;
    }
    if (m.method === 'thread/settings/updated') {
      const t = m.params.threadSettings;
      f.now = settingsOf(t.model, t.effort, t.serviceTier, t.collaborationMode?.mode);
    }
    if (m.method === 'thread/tokenUsage/updated') f.context = { full: m.params.tokenUsage.last.totalTokens, of: m.params.tokenUsage.modelContextWindow };
    if (m.id !== undefined) f.requests.set(requestKey(m), m);
    for (const body of translate(m, (i) => f.items.get(i))) {
      if (!f.aside || (body.kind !== 'execution' && body.kind !== 'turn_ended')) this.emit(id, body, m);
      else if (body.kind === 'turn_ended' && body.outcome === 'failed') this.answer(id, body.error ?? 'Codex could not shorten the conversation.');
    }
    if (m.method === 'turn/completed') f.aside = false;
  }

  /** Keeps what an update leaves out. */
  private learn(all: RateLimits[]) {
    for (const r of all) {
      const key = r.limitId ?? '', given = Object.entries(r).filter(([, v]) => v !== null);
      this.limits.set(key, { ...(this.limits.get(key) ?? r), ...Object.fromEntries(given) });
    }
  }
  private known(): Usage {
    const all = [...this.limits.values()], plan = all.find((r) => r.planType)?.planType;
    return { ...(plan ? { plan } : {}), limits: toLimits(all), at: Date.now() };
  }
  async usage(): Promise<Usage> {
    const rpc = await this.open(), r = await rpc.call('account/rateLimits/read', { excludeResetCreditDetails: true });
    this.limits.clear();
    const by = Object.values(r.rateLimitsByLimitId ?? {}) as RateLimits[];
    this.learn(by.length ? by : [r.rateLimits]);
    return this.known();
  }

  // --- sessions ---------------------------------------------------------

  private track(id: string): Followed {
    let f = this.followed.get(id);
    if (!f) this.followed.set(id, (f = { turnId: null, requests: new Map(), items: new Map(), cwd: '', now: settingsOf(''), context: null, aside: false }));
    return f;
  }

  /** Ends when these tools are ready or will not be, and soon if Codex says nothing about them. */
  private equipped(id: string, name: string): Promise<void> {
    return new Promise((done) => {
      const end = () => { clearTimeout(silent); clearTimeout(slow); this.onServers.delete(look); done(); };
      const look = () => { const s = this.servers.get(id)?.get(name); if (s) clearTimeout(silent); if (s && s !== 'starting') end(); };
      const silent = setTimeout(end, this.patience), slow = setTimeout(end, 10_000);
      this.onServers.add(look);
      look();
    });
  }

  private announce(r: { thread: Thread; model: string; reasoningEffort?: string | null; serviceTier?: string | null; approvalsReviewer: unknown; approvalPolicy: unknown }) {
    const f = this.track(r.thread.id);
    f.cwd = r.thread.cwd;
    // It does not say whether plan mode is on, so what is known stays.
    f.now = settingsOf(r.model, r.reasoningEffort, r.serviceTier, f.now.mode);
    this.emit(r.thread.id, { kind: 'info', info: { ...this.info(r.thread), model: r.model, effort: r.reasoningEffort ?? '', approvals: toApprovals(r.approvalsReviewer, r.approvalPolicy) } });
    this.emit(r.thread.id, { kind: 'connection', connection: 'live', attached: true });
    this.emit(r.thread.id, toExecution(r.thread.status.type === 'notLoaded' ? { type: 'idle' } : r.thread.status));
  }

  /** `more` only where the thread is not open: overriding settings of an open one would fork it. */
  private async follow(rpc: Rpc, id: string, again = false, more?: Extras) {
    const isNew = !this.followed.has(id);
    // Before the call: a replayed approval can arrive ahead of its response.
    const f = this.track(id);
    f.requests.clear();
    try {
      if (more?.tools) this.servers.delete(id); // what it said about an earlier start
      const r = await rpc.call('thread/resume', { threadId: id, excludeTurns: true, ...(more ? extras(more) : {}) });
      if (more?.tools) f.tools = this.equipped(id, more.tools.name);
      const [turn] = (await rpc.call('thread/turns/list', { threadId: id, limit: 1, sortDirection: 'desc', itemsView: 'full' })).data;
      if (turn?.status === 'inProgress') f.turnId ??= turn.id;
      this.announce(r);
      if (turn && turn.status !== 'inProgress') this.catchUp(id, turn, !again);
      // A replayed request may have been emitted before "live" cleared it.
      for (const m of f.requests.values()) for (const body of translate(m, (i) => f.items.get(i))) this.emit(id, body, m);
    } catch (e) {
      if (isNew) this.followed.delete(id);
      throw e;
    }
  }

  /** The turn that ended while nobody here was listening. */
  private catchUp(id: string, turn: any, old: boolean) {
    const said = (turn.items as any[]).filter((i) => i.type === 'agentMessage' && i.text);
    const last = said.find((i) => i.questions?.length) ?? said.at(-1);
    const at = (turn.completedAt ?? turn.startedAt ?? 0) * 1000 || Date.now();
    const events = [...(last ? translate({ method: 'item/completed', params: { item: last } }) : []), ...translate({ method: 'turn/completed', params: { turn } })];
    for (const body of events) this.sink.event({ ...(body.kind === 'turn_ended' ? { ...body, old } : body), nativeId: id, at });
  }

  async launch(o: LaunchOptions) {
    const rpc = await this.open();
    const options = {
      cwd: o.cwd, ...(o.model ? { model: o.model } : {}), ...(o.approvals === 'ask' ? { approvalsReviewer: 'user', approvalPolicy: 'on-request' } : {}), ...extras(o), ...o.native,
    };
    const r = o.forkOf ? await rpc.call('thread/fork', { threadId: o.forkOf, excludeTurns: true, ...options }) : await rpc.call('thread/start', options);
    const id: string = r.thread.id;
    const f = this.track(id);
    if (o.tools) f.tools = this.equipped(id, o.tools.name);
    this.announce(r);
    if (o.prompt) await this.send(id, o.prompt, o.images);
    return id;
  }

  async attach(id: string, o: Extras & { confirmed?: boolean } = {}) {
    if (this.followed.has(id) && this.rpc) return;
    const rpc = await this.open();
    const loaded: string[] = (await rpc.call('thread/loaded/list')).data;
    if (!loaded.includes(id) && !o.confirmed) throw new NeedsConfirmation(maybeElsewhere);
    await this.follow(rpc, id, false, loaded.includes(id) ? undefined : o);
  }

  async release(id: string) {
    if (!this.followed.delete(id)) return;
    this.seen.delete(id);
    this.servers.delete(id);
    await this.rpc?.call('thread/unsubscribe', { threadId: id });
    this.emit(id, { kind: 'connection', connection: 'stored' });
  }

  private need(id: string): { rpc: Rpc; f: Followed } {
    const f = this.followed.get(id);
    if (!f) throw new NotPossible('Attach to this session first.');
    if (!this.rpc) throw new NotPossible('The Codex server is not reachable.');
    return { rpc: this.rpc, f };
  }

  private async skills(rpc: Rpc, cwd: string): Promise<Skill[]> {
    const { data } = await rpc.call('skills/list', { cwds: [cwd] });
    return (data as { skills: Skill[] }[]).flatMap((d) => d.skills).filter((s) => s.enabled);
  }
  async commands({ cwd }: { cwd: string }): Promise<Command[]> {
    const skills = await this.skills(await this.open(), cwd);
    return [...commands, ...skills.map((s) => ({ name: `$${s.name}`, about: s.interface?.shortDescription || s.shortDescription || s.description }))];
  }
  /** Something the app says in place of the agent. */
  private answer(id: string, text: string, role: 'user' | 'agent' = 'agent') {
    this.emit(id, { kind: 'message', id: `aside-${randomUUID()}`, role, text, aside: true });
  }

  /** Codex lists its models with the newest first. */
  private async offered(rpc: Rpc): Promise<Model[]> {
    return (await rpc.call('model/list', {})).data;
  }
  async models(): Promise<ModelChoice[]> {
    const rpc = await this.open(), [all, own] = await Promise.all([this.offered(rpc), rpc.call('config/read', { includeLayers: false }).then((r) => r.config, () => null)]);
    const usual = own?.model ?? all.find((m) => m.isDefault)?.model;
    return all.filter((m) => !m.hidden).map((m) => {
      const efforts = m.supportedReasoningEfforts.map((e) => e.reasoningEffort), named = own?.model_reasoning_effort;
      // What the user has set counts for every model that has this level.
      return { id: m.model, name: m.displayName, ...(m.description ? { about: m.description } : {}), ...(efforts.length ? { efforts, effort: named && efforts.includes(named) ? named : m.defaultReasoningEffort } : {}), ...(m.model === usual ? { usual: true as const } : {}) };
    });
  }
  /** Codex reports the change itself. A turn that runs is finished with the model it began with. */
  async setModel(id: string, model: string) {
    await setModel(this.target(id), model);
  }
  async setEffort(id: string, effort: string) {
    await setEffort(this.target(id), effort);
  }

  /** What a command can see and do of one thread. */
  private target(id: string): Target {
    const { rpc, f } = this.need(id);
    return {
      id, cwd: f.cwd, busy: !!f.turnId, now: f.now, context: f.context ? `${thousand(f.context.full)}${f.context.of ? ` of ${thousand(f.context.of)} tokens` : ' tokens'}` : '',
      models: () => this.offered(rpc),
      limits: async () => { const { limits } = await this.usage(); return limits.map((l) => `${l.name} ${leftText(l, Date.now())}`).join('; ') || 'no limits reported'; },
      call: async (method, params) => {
        // It can report the turn before it replies.
        const compacts = method === 'thread/compact/start';
        if (compacts) f.aside = true;
        return rpc.call(method, params).catch((e) => {
          if (compacts) f.aside = false;
          throw e instanceof RpcError ? new NotPossible(e.message) : e;
        });
      },
    };
  }
  private async command(id: string, text: string, run: (t: Target) => Promise<Outcome>) {
    const done = await run(this.target(id));
    if ('prompt' in done) return this.prompt(id, done.prompt);
    if ('works' in done) return done.unsaid ? this.emit(id, { kind: 'message', id: `aside-${randomUUID()}`, role: 'user', text }) : undefined;
    this.answer(id, text, 'user');
    if ('say' in done) this.answer(id, done.say);
  }

  async send(id: string, text: string, images: PromptImage[] = []) {
    const { f } = this.need(id), run = findCommand(text);
    await f.tools;
    delete f.tools;
    return run ? this.command(id, text.trim(), run) : this.prompt(id, text, images);
  }
  private async prompt(id: string, text: string, images: PromptImage[] = []) {
    const { rpc, f } = this.need(id), named = [...text.matchAll(/(?:^|\s)\$([\w:-]+)/g)].map((m) => m[1]);
    // Naming a skill is enough for people. Codex wants to know where it is, too.
    const skills = named.length ? (await this.skills(rpc, f.cwd).catch(() => [])).filter((s) => named.includes(s.name)) : [];
    const said = [...input(text, images), ...skills.map((s) => ({ type: 'skill', name: s.name, path: s.path }))];
    if (f.turnId) {
      try {
        await rpc.call('turn/steer', { threadId: id, expectedTurnId: f.turnId, input: said });
        return;
      } catch (e) {
        // The turn may have ended in between; then this is simply the next prompt.
        if (!(e instanceof RpcError)) throw e;
      }
    }
    const { turn } = await rpc.call('turn/start', { threadId: id, input: said });
    if (this.followed.has(id) && turn.status === 'inProgress') f.turnId ??= turn.id;
  }

  async respond(id: string, requestId: string, answer: Answer) {
    const { rpc, f } = this.need(id);
    const m = f.requests.get(requestId);
    if (!m || m.answered) throw new NotPossible('This request was already answered.');
    rpc.reply(m.id!, toResponse(m, answer));
    m.answered = true;
    // Codex confirms with `serverRequest/resolved`, which clears it.
  }

  async interrupt(id: string) {
    const { rpc, f } = this.need(id);
    const turnId = f.turnId ?? (await rpc.call('thread/turns/list', { threadId: id, limit: 1, sortDirection: 'desc' })).data?.find((t: any) => t.status === 'inProgress')?.id;
    if (!turnId) throw new NotPossible('Nothing is running.');
    await rpc.call('turn/interrupt', { threadId: id, turnId });
  }

  async history(id: string, o: { limit?: number } = {}): Promise<HistoryItem[]> {
    const rpc = await this.open();
    return toHistory((await readPages(rpc, 'thread/items/list', { threadId: id, sortDirection: 'desc' }, o.limit ?? 100)).reverse());
  }

  guides(folder?: string) {
    return guides(codexHome(), folder);
  }
  async image(id: string, { item, n }: { item: string; n: number }): Promise<Picture | null> {
    const rpc = await this.open();
    let cursor: unknown = null;
    // Most often it is one of the last. Codex has no way to ask for a single one.
    for (let page = 0; page < 40; page++) {
      const { data, nextCursor }: any = await rpc.call('thread/items/list', { threadId: id, sortDirection: 'desc', limit: 50, ...(cursor ? { cursor } : {}) });
      const hit = data.find((e: any) => String(e.item.id) === item);
      if (hit) {
        const at = imagesOf(hit.item)[n];
        return at ? toPicture('kept' in at ? at.kept : await contentOf(at.path)) : null;
      }
      if (!data.length || !(cursor = nextCursor)) break;
    }
    return null;
  }

  async listStored(o: { limit?: number } = {}): Promise<StoredSession[]> {
    const rpc = await this.open();
    return ((await readPages(rpc, 'thread/list', { sortKey: 'updated_at' }, o.limit ?? 50)) as Thread[]).map((t) => ({ nativeId: t.id, ...this.info(t) }));
  }

  async oneOff(prompt: string, schema: object, chosen?: string): Promise<unknown> {
    const rpc = await this.open();
    const model = chosen || await this.small;
    // Little thinking is enough for this, where the model has such a level.
    const levels = chosen ? (await this.models().catch(() => [])).find((m) => m.id === chosen)?.efforts : undefined;
    const { thread } = await rpc.call('thread/start', { ...(model ? { model } : {}), cwd: os.tmpdir(), ephemeral: true, sandbox: 'read-only', approvalPolicy: 'never', developerInstructions: 'Answer from the text you are given. Do not run commands or read files.' });
    let timer: NodeJS.Timeout | undefined;
    const answer = new Promise<string>((res, rej) => {
      const asked: Asked = { text: '', end: (error) => (error ? rej(new Error(error)) : res(asked.text)) };
      this.asking.set(thread.id, asked);
      timer = setTimeout(() => asked.end('Codex did not answer within two minutes.'), 120_000);
    });
    try {
      await Promise.race([rpc.call('turn/start', { threadId: thread.id, input: input(prompt), ...(levels && !levels.includes('low') ? {} : { effort: 'low' }), outputSchema: schema }), answer]);
      return JSON.parse(await answer);
    } finally {
      clearTimeout(timer);
      await rpc.call('thread/unsubscribe', { threadId: thread.id }).catch(() => {});
      this.asking.delete(thread.id);
    }
  }

  capabilities(id: string): Capabilities {
    if (!this.rpc) {
      const no: Can = { ok: false, why: 'The Codex server is not reachable.' };
      return { send: no, steer: no, respond: no, interrupt: no, attach: no };
    }
    if (this.followed.has(id)) return { send: yes, steer: yes, respond: yes, interrupt: yes, attach: { ok: false, why: 'Already attached.' } };
    const no: Can = { ok: false, why: 'Attach first.' };
    return { send: no, steer: no, respond: no, interrupt: no, attach: this.seen.has(id) ? yes : { ok: true, confirm: maybeElsewhere } };
  }
}

const settingsOf = (model: string, effort?: string | null, tier?: string | null, mode?: string): Settings => ({ model, effort: effort ?? null, tier: tier ?? null, mode: mode === 'plan' ? 'plan' : 'default' });
const maybeElsewhere = 'This session is not open on the shared Codex server. If a Codex terminal started with its own settings has it open, both would drive it at once. Continue only if it is closed everywhere else.';
