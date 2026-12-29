// A scripted provider. Lets the daemon and the interface be built and tested
// without an agent or any plan usage.
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { inboxChanges, type InboxItem } from './inbox.ts';
import { readFiles, readPassed, readSigned } from './signature.ts';
import { applyEvent, newSession, type Session } from './state.ts';
import { NeedsConfirmation, NotPossible, type AdapterHealth, type AdapterSink, type AgentEvent, type AgentEventBody, type Answer, type Capabilities, type Command, type Execution, type Guides, type HistoryItem, type LaunchOptions, type ModelChoice, type Picture, type PromptImage, type ProviderAdapter, type Step, type StoredSession, type Usage } from './types.ts';

interface Fake {
  cwd: string;
  history: HistoryItem[];
  /** Survives a restart of the app, as a Codex thread does. */
  running: boolean;
  pending: string | null;
  /** By the item that they belong to. No map, so that a world can be written to a file. */
  pictures?: Record<string, Picture[]>;
}

const rename = '- export const oldName = 1;\n+ export const newName = 1;';

/** The provider's side: outlives any one adapter, so restarts can be tested. */
export class FakeProvider {
  sessions = new Map<string, Fake>();
}

export class FakeAdapter implements ProviderAdapter {
  readonly id: string;
  readonly provider: string;
  readonly oneOffModel = 'a scripted model';
  calls: string[] = [];
  /** What it was asked about itself, which can happen at any time. */
  asked: string[] = [];
  /** What the last launch or resumption was given. */
  given: LaunchOptions | null = null;
  /** Sessions open in another program. When idle, they can be taken over. */
  elsewhere = new Set<string>();
  /** What is left of its plan. A text is why it cannot say. */
  plan: Omit<Usage, 'at'> | string | null = null;
  /** What it sees when it looks at the screen. */
  screen: Picture = { type: 'image/png', data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==' };
  guides?: (folder?: string) => Promise<Guides>;
  /** The models that were named for a summary, '' for none. */
  wrote: string[] = [];
  known: Command[] = [{ name: '/compact', about: 'Shorten the conversation to a summary' }, { name: '/usage', about: 'Show what is left of the plan', also: ['/cost'] }, { name: '/review', about: 'Look for mistakes in what is not committed', hint: '[what to review]' }];
  offers: ModelChoice[] = [{ id: 'big', name: 'Big', about: 'For hard work', reported: 'fake-1', usual: true, efforts: ['low', 'medium', 'high', 'max'], effort: 'medium' }, { id: 'small', name: 'Small', about: 'For quick answers', reported: 'fake-2', efforts: ['low', 'high'], effort: 'low' }, { id: 'old', name: 'Old', earlier: true }];
  private last = new Map<string, Execution>();
  private sink!: AdapterSink;
  private world: FakeProvider;
  private attached = new Set<string>();
  private clock = 0;
  private automatic = new Set<string>();
  /** Like the real ones: Claude has such a mode, Codex is not switched from here. */
  setApprovals?: (id: string, to: 'ask' | 'automatic') => Promise<void>;
  /** Also like the real ones: only Claude has several accounts. */
  adopt?: (id: string, from: ProviderAdapter) => Promise<void>;

  constructor(id = 'fake', world = new FakeProvider(), provider = 'fake') {
    this.id = id;
    this.provider = provider;
    this.world = world;
    if (provider === 'claude') this.adopt = async (id, from) => {
      this.calls.push(`adopt ${id}`);
      const s = (from as FakeAdapter).get(id);
      this.world.sessions.set(id, { ...s, history: [...s.history], running: true, pending: null });
    };
    if (provider !== 'codex') this.setApprovals = async (id, to) => {
      if (!this.attached.has(id)) throw new NotPossible('Attach to this session first.');
      this.decide(id, to === 'automatic');
    };
  }
  private decide(id: string, automatic: boolean) {
    if (automatic) this.automatic.add(id);
    else this.automatic.delete(id);
    this.emit(id, { kind: 'info', info: { approvals: automatic ? 'automatic' : 'user' } });
  }
  async start(sink: AdapterSink, follow: string[]) {
    this.sink = sink;
    sink.health({ ok: true, version: 'fake' });
    for (const id of follow) if (this.world.sessions.get(id)?.running) await this.attach(id);
  }
  async stop() {
    this.attached.clear();
  }
  emit(nativeId: string, body: AgentEventBody) {
    // Strictly increasing, so that two turns never share an end time.
    this.clock = Math.max(this.clock + 1, Date.now());
    if (body.kind === 'execution') this.last.set(nativeId, body.execution);
    this.sink.event({ ...body, nativeId, at: this.clock });
  }
  private get(id: string): Fake {
    const s = this.world.sessions.get(id);
    if (!s) throw new Error(`no such session: ${id}`);
    return s;
  }
  async launch(o: LaunchOptions) {
    this.given = o;
    const id = randomUUID();
    this.world.sessions.set(id, { cwd: o.cwd, history: o.forkOf ? [...this.get(o.forkOf).history] : [], running: true, pending: null });
    this.attached.add(id);
    this.emit(id, { kind: 'info', info: { cwd: o.cwd, model: this.reported(o.model), effort: o.effort ?? this.offer(this.reported(o.model))?.effort ?? '' } });
    this.decide(id, o.approvals === 'automatic');
    this.emit(id, { kind: 'connection', connection: 'live', attached: true });
    this.emit(id, { kind: 'execution', execution: 'idle' });
    if (o.prompt) await this.send(id, o.prompt, o.images);
    return id;
  }
  async attach(id: string, o: Partial<LaunchOptions> & { confirmed?: boolean } = {}) {
    this.given = { cwd: '', ...o };
    const s = this.get(id);
    const can = this.capabilities(id).attach;
    if (!can.ok) throw new NotPossible(can.why);
    if (can.confirm && !o.confirmed) throw new NeedsConfirmation(can.confirm);
    this.elsewhere.delete(id);
    this.attached.add(id);
    if (o.approvals) this.decide(id, o.approvals === 'automatic');
    if (o.effort) this.emit(id, { kind: 'info', info: { effort: o.effort } });
    this.emit(id, { kind: 'connection', connection: 'live', attached: true });
    this.emit(id, { kind: 'execution', execution: s.pending ? 'waiting_permission' : 'idle' });
    if (s.pending) this.ask(id, s.pending);
  }
  async release(id: string) {
    this.attached.delete(id);
    this.emit(id, { kind: 'connection', connection: 'stored' });
  }
  private ask(id: string, command: string) {
    const common = { id: `req-${command}`, cwd: this.get(id).cwd };
    const edit = /^edit (.+)/.exec(command);
    if (command === 'choose') {
      const questions = [{ id: 'q', text: 'Which database should I use?', options: [{ label: 'SQLite', description: 'One file, no server' }, { label: 'Postgres', description: 'Needs a server' }] }];
      this.emit(id, { kind: 'request', request: { ...common, kind: 'question', title: questions[0]!.text, questions, choices: [] } });
    } else if (edit) {
      this.emit(id, { kind: 'request', request: { ...common, kind: 'permission', title: 'Edit files', files: [edit[1]!], detail: rename, choices: ['allow', 'deny'] } });
    } else {
      this.emit(id, { kind: 'request', request: { ...common, kind: 'permission', title: 'Run a command', command, choices: ['allow', 'allow_session', 'deny'], sessionScope: `Bash(${command})` } });
    }
  }
  private show(id: string, item: string, all: Picture[]) {
    if (all.length) (this.get(id).pictures ??= {})[item] = all;
  }
  async image(id: string, { item, n }: { item: string; n: number }) {
    return this.get(id).pictures?.[item]?.[n] ?? null;
  }
  private say(id: string, role: 'user' | 'agent', text: string, aside = false, images: PromptImage[] = []) {
    const message = { id: randomUUID(), role, text, ...(images.length ? { images: images.length } : {}) };
    this.show(id, message.id, images.map((i) => ({ type: i.type, data: fs.readFileSync(i.path, 'base64') })));
    this.get(id).history.push(message);
    this.emit(id, { kind: 'message', ...message, ...(aside ? { aside } : {}) });
  }
  private end(id: string, text: string) {
    this.say(id, 'agent', text);
    this.emit(id, { kind: 'execution', execution: 'idle' });
    this.emit(id, { kind: 'turn_ended', outcome: 'completed' });
  }
  /**
   * `run <command>` and `edit <file>` ask for approval, `choose` asks a formal
   * question, `ask` asks in plain text, `hang` keeps working, `fail` fails,
   * `plan <a> | <b>` makes a plan and keeps working on its first open step (`*`
   * marks those that are done), `look` takes a screenshot, and `say <text>` answers with that text. `/usage`
   * is no work, as with the real ones.
   */
  async send(id: string, prompt: string, images: PromptImage[] = []) {
    const s = this.get(id), { text } = readFiles(readPassed(readSigned(prompt).text).text);
    if (!this.attached.has(id)) throw new NotPossible('Attach to this session first.');
    if (text.trim() === '/usage') return this.say(id, 'user', text, true), this.say(id, 'agent', '80% left.', true);
    this.emit(id, { kind: 'execution', execution: 'working' });
    this.say(id, 'user', prompt, false, images);
    if (text.startsWith('plan ')) {
      const steps = text.slice(5).split('|').map((t, n): Step => ({ id: String(n), text: t.replace('*', '').trim(), state: t.includes('*') ? 'done' : 'todo' }));
      const next = steps.find((x) => x.state === 'todo');
      if (next) next.state = 'doing';
      return this.emit(id, { kind: 'plan', steps });
    }
    if (text === 'hang') {
      const tool = { id: randomUUID(), role: 'tool', text: 'npm test', status: 'started' } as const;
      s.history.push(tool);
      return this.emit(id, { kind: 'tool', toolId: tool.id, name: 'shell', summary: tool.text, status: 'started' });
    }
    if (text === 'look') {
      const tool = { id: randomUUID(), role: 'tool', text: 'screenshot', status: 'completed', output: '[image]', images: 1 } as const;
      s.history.push(tool);
      this.show(id, tool.id, [this.screen]);
      this.emit(id, { kind: 'tool', toolId: tool.id, name: 'screenshot', summary: tool.text, status: 'started' });
      this.emit(id, { kind: 'tool', toolId: tool.id, name: '', summary: '', status: tool.status, output: tool.output, images: 1 });
      return this.end(id, 'I looked at it.');
    }
    if (text === 'fail') {
      this.emit(id, { kind: 'turn_ended', outcome: 'failed', error: 'Usage limit reached. It resets at 18:00.' });
      return this.emit(id, { kind: 'execution', execution: 'idle' });
    }
    if (text.startsWith('say ')) return this.end(id, text.slice(4));
    if (text === 'ask') return this.end(id, 'Tabs or spaces?');
    if (this.automatic.has(id) && text.startsWith('run ')) {
      const tool = { id: randomUUID(), role: 'tool', text: text.slice(4), status: 'completed' } as const;
      s.history.push(tool);
      this.emit(id, { kind: 'tool', toolId: tool.id, name: 'shell', summary: tool.text, status: tool.status });
      return this.end(id, 'done');
    }
    if (text === 'choose' || /^(run|edit) /.test(text)) {
      s.pending = text.replace(/^run /, '');
      this.emit(id, { kind: 'execution', execution: 'waiting_permission' });
      return this.ask(id, s.pending);
    }
    this.end(id, `echo: ${text}`);
  }
  async respond(id: string, requestId: string, answer: Answer) {
    this.calls.push(`respond ${requestId} ${answer.type === 'decision' ? answer.decision : JSON.stringify(answer.answers)}`);
    const s = this.get(id), command = s.pending;
    s.pending = null;
    this.emit(id, { kind: 'request_resolved', requestId });
    this.emit(id, { kind: 'execution', execution: 'working' });
    if (command && command !== 'choose' && !command.startsWith('edit ')) {
      const tool = { id: randomUUID(), role: 'tool', text: command, status: answer.type === 'decision' && answer.decision === 'deny' ? 'declined' : 'completed' } as const;
      s.history.push(tool);
      this.emit(id, { kind: 'tool', toolId: tool.id, name: 'shell', summary: tool.text, status: tool.status });
    }
    this.end(id, answer.type === 'answers' ? `You chose ${Object.values(answer.answers).flat().join(', ')}.` : answer.decision === 'deny' ? 'Understood, I left it alone.' : 'done');
  }
  async interrupt(id: string) {
    this.get(id).pending = null;
    this.emit(id, { kind: 'execution', execution: 'idle' });
    this.emit(id, { kind: 'turn_ended', outcome: 'interrupted' });
  }
  /** For how many days it keeps a conversation. Set by tests. */
  keepsFor?: () => Promise<number>;
  async history(id: string, o: { limit?: number } = {}) {
    return this.get(id).history.slice(-(o.limit ?? 100));
  }
  async commands({ cwd }: { cwd: string }): Promise<Command[]> {
    this.asked.push(`commands ${cwd}`);
    return this.known;
  }
  /** Without a choice it is the first one, as if the user's settings said so. */
  private reported(model = this.offers[0]?.id ?? 'fake-1') {
    return this.offers.find((m) => m.id === model)?.reported ?? model;
  }
  private offer = (model: string) => this.offers.find((m) => m.id === model || m.reported === model);
  async models(): Promise<ModelChoice[]> {
    this.asked.push('models');
    return this.offers;
  }
  async setModel(id: string, model: string) {
    if (!this.attached.has(id)) throw new NotPossible('Attach to this session first.');
    this.calls.push(`model ${model}`);
    this.emit(id, { kind: 'info', info: { model: this.reported(model), effort: this.offer(model)?.effort ?? '' } });
  }
  async setEffort(id: string, effort: string) {
    if (!this.attached.has(id)) throw new NotPossible('Attach to this session first.');
    this.calls.push(`effort ${effort}`);
    this.emit(id, { kind: 'info', info: { effort } });
  }
  async usage(): Promise<Usage> {
    this.asked.push('usage');
    if (typeof this.plan === 'string') throw new Error(this.plan);
    return { limits: [], ...this.plan, at: Date.now() };
  }
  async listStored(): Promise<StoredSession[]> {
    return [...this.world.sessions].map(([nativeId, s]) => ({ nativeId, cwd: s.cwd }));
  }
  /** One line for each agent in the question. */
  async oneOff(question: string, _schema?: object, model = ''): Promise<unknown> {
    this.calls.push(`oneOff ${question}`);
    this.wrote.push(model);
    const agents = [...question.matchAll(/<agent id="(\w+)" name="([^"]*)"(?![^>]* known="yes")/g)].map((m) => ({ id: m[1], title: `About ${m[2]}`, goal: `Finish ${m[2]}`, progress: `${m[2]} is under way.`, text: `${m[2]} was asked for. The first half of ${m[2]} is there, and the second one follows. Nothing is in the way.`, next: 'Go on.', stage: 'building' }));
    const tasks = [...question.matchAll(/^(T\d+) is "([^"]*)"/gm)].map((m) => ({ id: m[1], headline: `${m[2]} is under way`, status: `${agents.length} agents are on ${m[2]}.`, watch: [], next: [] }));
    return { agents, ...(tasks.length ? { tasks } : {}), ...(question.includes('For the project as a whole') ? { project: { headline: 'Under way', status: `${agents.length} agents are at work.`, watch: [], next: ['Look at the results'], ...(question.includes('- story:') ? { story: ['It began with a first commit.', `Then ${(question.match(/^\S+ (?:agent|commit)\b/gm) ?? []).length} steps followed.`] } : {}) } } : {}) };
  }
  capabilities(id: string): Capabilities {
    const ok = { ok: true } as const;
    const can = this.attached.has(id) ? ok : ({ ok: false, why: 'Attach first.' } as const);
    const attach = this.elsewhere.has(id)
      ? this.last.get(id) === 'idle' ? { ok: true, confirm: 'This closes Claude in its terminal and continues the conversation here.' } as const : { ok: false, why: 'This session is open in a terminal. Answer it there, or continue from a copy.' } as const
      : this.world.sessions.get(id)?.running ? ok : { ok: true, confirm: 'It may be open somewhere else.' } as const;
    return { send: can, steer: can, respond: this.elsewhere.has(id) ? ok : can, interrupt: can, attach };
  }
}

/** A sink that keeps sessions and inbox the way the daemon does. For adapter tests. */
export class Recorder implements AdapterSink {
  sessions = new Map<string, Session>();
  events: AgentEvent[] = [];
  opened: InboxItem[] = [];
  states: string[] = [];
  lastHealth: AdapterHealth | null = null;
  event(e: AgentEvent) {
    this.events.push(e);
    const prev = this.sessions.get(e.nativeId) ?? newSession('t', e.nativeId, 'external', e.at);
    const next = applyEvent(prev, e);
    if (next.execution !== prev.execution) this.states.push(next.execution);
    if (!(e.kind === 'turn_ended' && e.old)) this.opened.push(...inboxChanges(prev, next, e.at).open);
    this.sessions.set(e.nativeId, next);
  }
  health(h: AdapterHealth) {
    this.lastHealth = h;
  }
  /** Waits for something to become true, for code that runs in steps. */
  async until<T>(what: string, get: () => T | undefined | null | false): Promise<T> {
    for (let i = 0; i < 400; i++) {
      const v = get();
      if (v) return v;
      await new Promise((r) => setTimeout(r, 5));
    }
    throw new Error(`timed out waiting for ${what}`);
  }
}
