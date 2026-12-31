import type { CampusConfig } from '@acc/campus/world';
import type { AdapterHealth, AgentEvent, Capabilities, InboxItem, Session, Usage } from '@acc/core';
import { introduce, plain, type Code } from '@acc/core/channel';
import type { Board, Brief, Change, Device, Link, Planned, Position, Project, Settings, Task, TaskRef } from '@acc/daemon/hub';
import { returnToLast } from './address.ts';
import { setDraft } from './drafts.ts';
import type { Item } from './model.ts';

export interface Adapter {
  id: string;
  provider: string;
  /** Whether a launch can send every approval to the inbox. */
  canAsk: boolean;
  /** Has a mode of its own that lets routine steps pass. */
  canAutomatic: boolean;
  /** Can change the model of a conversation. Missing if the app behind this page is older. */
  canModel?: boolean;
  /** From when on another effort holds for an agent at work, if it can be changed without a prompt. Missing if the app behind this page cannot do that yet. */
  effortFrom?: 'step' | 'turn' | 'agent';
  /** Takes over whole conversations of its kind. Missing if the app behind this page cannot change agents yet. */
  adopts?: boolean;
  /** The model it writes summaries with, if it can. */
  summaries?: string;
  health: AdapterHealth;
  /** What is left of its plan. Missing if that is not known, or if the app behind this page is older. */
  usage?: Usage;
}
export interface State {
  /** `locked`: the server is there but does not accept our token. */
  link: 'connecting' | 'online' | 'offline' | 'locked';
  /** The files were updated while the app was running: this page can do more than the app behind it. */
  older?: boolean;
  /** Agents that start later stand on the board of their task. Missing if the app behind this page is older. */
  startsSubtasks?: boolean;
  /** One can talk about a project as a whole. */
  supportsChat?: boolean;
  campus?: CampusConfig;
  adapters: Adapter[];
  sessions: Map<string, Item>;
  inbox: Map<string, InboxItem>;
  layout: Map<string, Position>;
  links: Link[];
  /** Agents that start later. */
  planned: Map<string, Planned>;
  /** Kanvas boards by path. */
  boards: Map<string, Board>;
  /** By session. The one that took a task last comes last. */
  boardTasks: Map<string, TaskRef>;
  /** By the key of a session, or `project:` and its name. */
  briefs: Map<string, Brief>;
  settings: Settings;
  /** Why summaries for the cards cannot be written at the moment. */
  cardProblem: string;
  tasks: Task[];
  /** Those that the user added. The others are there because agents are. */
  projects: Project[];
  /** Projects can be added. */
  supportsProjects?: boolean;
  /** The history of a project can be asked for. */
  supportsHistory?: boolean;
  /** Files can go with a prompt. */
  supportsFiles?: boolean;
  /** The files with instructions can be edited. */
  supportsGuides?: boolean;
  /** A window of the system can open to choose them in. Only on macOS, and not from a phone. */
  choosesFolders?: boolean;
  choosesFiles?: boolean;
  devices: Device[];
  /** While this browser is not let in: the number that the Mac shows in its question, or why it was not let in. */
  door: { number?: string; said?: 'refused' | 'busy' | 'cannot' | 'code' };
}

export class CallError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

const tokenKey = 'acc-token', deviceKey = 'acc-device';
/** On the Mac itself, or on a device that came in over the network. */
export const here = ['127.0.0.1', 'localhost'].includes(location.hostname);
/** What goes before a letter in a shortcut on this keyboard. */
export const command = /Mac|iPhone|iPad/.test(navigator.userAgent) ? '⌘' : 'Ctrl+';
/** The server does not know this device, or no longer. */
const unknown = 4401;

function deviceName(): string {
  const ua = navigator.userAgent, mac = /Macintosh/.test(ua);
  return /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) || (mac && navigator.maxTouchPoints > 1) ? 'iPad' : /Android/.test(ua) ? (/Mobile/.test(ua) ? 'Android phone' : 'Android tablet') : mac ? 'Mac' : /Windows/.test(ua) ? 'Windows PC' : 'Browser';
}

/** Keeps a live copy of the daemon's state and reconnects by itself. */
export class Connection {
  onDelegated?: (pair: { from: string; to: string }) => void;
  onOpened: (item: InboxItem) => void = () => {};
  /** A card has started, and goes on under the key of its agent. Said just before the state changes. */
  onBecame: (from: string, to: string) => void = () => {};
  /** Which session a planned agent became, by its old key. */
  readonly became = new Map<string, string>();
  private state: State = { link: 'connecting', adapters: [], sessions: new Map(), inbox: new Map(), layout: new Map(), links: [], planned: new Map(), boards: new Map(), boardTasks: new Map(), briefs: new Map(), cardProblem: '', settings: { cardSummaries: false, cardMinutes: 15, autoSummaries: false, summariesBy: '', summaryModels: {}, network: false, handOver: true, planTasks: true, starting: {} }, tasks: [], projects: [], devices: [], door: {} };
  private listeners = new Set<() => void>();
  /** Several changes are being made that are one step. */
  private held = false;
  private watchers = new Map<string, Set<(e: AgentEvent) => void>>();
  private waiting = new Map<number, { res: (v: any) => void; rej: (e: Error) => void }>();
  private ws: WebSocket | null = null;
  private code: Code = plain;
  private id = 0;
  private retry = 500;

  getState = () => this.state;
  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => void this.listeners.delete(l);
  };
  private set(patch: Partial<State>) {
    this.state = { ...this.state, ...patch };
    if (!this.held) for (const l of this.listeners) l();
  }

  async start() {
    const [, what, code = ''] = /^#(login|pair)=(.+)$/.exec(location.hash) ?? [];
    if (what) history.replaceState(null, '', '/');
    if (!location.hash) returnToLast();
    // A link pasted into the address of a page that is open already does not load it again.
    addEventListener('hashchange', () => { if (/^#(login|pair)=/.test(location.hash)) location.reload(); });
    if (what === 'login') {
      const r = await fetch('/login', { method: 'POST', body: JSON.stringify({ code }) }).catch(() => null);
      if (r?.ok) localStorage.setItem(tokenKey, (await r.json()).token);
    }
    if (what === 'pair' && !here) {
      // Known already: then the code is only needed if the Mac has forgotten this device.
      if (localStorage.getItem(deviceKey)) this.spare = code;
      else if (!(await this.pair(code))) return this.set({ link: 'locked', door: { said: 'code' } });
    }
    // A phone drops its connections while it sleeps, and does not always notice.
    document.addEventListener('visibilitychange', () => { if (!document.hidden) this.wake(); });
    if (here && !localStorage.getItem(tokenKey) && !document.hidden) return this.askMac();
    this.connect();
  }

  /** Someone at the Mac has to agree. Being on it is not enough: agents are, too. */
  askMac = async () => {
    const number = String(1000 + (crypto.getRandomValues(new Uint32Array(1))[0]! % 9000));
    this.set({ link: 'locked', door: { number } });
    const r = await fetch('/ask', { method: 'POST', body: JSON.stringify({ number }) }).catch(() => null);
    if (!r?.ok) return this.set({ door: { said: r?.status === 403 ? 'refused' : r?.status === 429 ? 'busy' : 'cannot' } });
    localStorage.setItem(tokenKey, (await r.json()).token);
    this.set({ link: 'connecting', door: {} });
    this.connect();
  };

  /** For where a camera does not lead: a computer, or a page on the Home Screen of an iPhone, which shares nothing with Safari. */
  enter = async (link: string) => {
    const [, code] = /#pair=([\w-]+\.[\w-]+)\s*$/.exec(link) ?? [];
    if (!code || !(await this.pair(code))) return this.set({ door: { said: 'code' } });
    this.set({ link: 'connecting', door: {} });
    this.connect();
  };

  /** Trades the code from the screen of the Mac for a key of this device's own. */
  private async pair(link: string): Promise<boolean> {
    const [id = '', key = ''] = link.split('.'), ws = new WebSocket(`ws://${location.host}/ws`);
    return new Promise((done) => {
      const late = setTimeout(() => ws.close(), 10_000);
      ws.onclose = () => { clearTimeout(late); done(false); };
      introduce(ws, id, key).then((code) => {
        ws.onmessage = (m) => { localStorage.setItem(deviceKey, code.open(m.data)); done(true); };
        ws.send(code.seal(JSON.stringify({ name: deviceName() })));
      }).catch(() => ws.close());
    });
  }
  /** Lets this device be forgotten, here and on the Mac. */
  leave = async () => {
    await this.call('leave').catch(() => {}); // it ends the connection
    localStorage.removeItem(deviceKey);
    this.set({ link: 'locked', door: {} });
  };

  private wake() {
    const { ws } = this;
    if (this.state.link === 'offline') return void (this.retry = 500, this.connect());
    if (!ws) return;
    const dead = setTimeout(() => ws.close(), 3000);
    this.call('ping').then(() => clearTimeout(dead), () => {});
  }

  private connecting = false;
  private spare = '';
  private async connect() {
    if (this.connecting || this.ws) return;
    const known = localStorage.getItem(here ? tokenKey : deviceKey);
    if (!known) return this.set({ link: 'locked' });
    this.connecting = true;
    const url = `ws://${location.host}/ws`, ws = here ? new WebSocket(url, ['acc', known]) : new WebSocket(url);
    let opened = false;
    ws.onclose = async (e) => {
      if (this.ws === ws) this.ws = null;
      for (const w of this.waiting.values()) w.rej(new CallError('offline', 'The connection was lost. Check whether this went through.'));
      this.waiting.clear();
      // A refused token and a stopped server look the same from here, so ask.
      const locked = here ? !opened && (await fetch('/health').then((r) => r.ok, () => false)) : e.code === unknown;
      this.connecting = false;
      if (locked && !here) {
        localStorage.removeItem(deviceKey);
        const { spare } = this;
        this.spare = '';
        if (spare && (await this.pair(spare))) return void this.connect();
      }
      this.set({ link: locked ? 'locked' : 'offline' });
      if (!locked) setTimeout(() => void this.connect(), (this.retry = Math.min(this.retry * 2, 4000)));
    };
    if (here) await new Promise<void>((r) => (ws.onopen = () => r()));
    this.code = here ? plain : await (() => { const { id, key } = JSON.parse(known); return introduce(ws, id, key); })();
    ws.onmessage = (m) => this.receive(JSON.parse(this.code.open(m.data)));
    opened = true;
    this.ws = ws;
    const s = await this.call('snapshot').catch(() => null);
    if (!s) return;
    this.connecting = false;
    this.retry = 500;
    this.set({
      link: 'online', campus: s.campus, older: !s.planned, startsSubtasks: !!s.startsSubtasks, supportsChat: !!s.supportsChat, adapters: s.adapters,
      sessions: new Map(s.sessions.map((i: Item) => [i.session.key, i])), inbox: new Map(s.inbox.map((i: InboxItem) => [i.key, i])),
      layout: new Map(s.layout.map((p: Position) => [p.key, p])), links: s.links, planned: new Map((s.planned ?? []).map((p: Planned) => [p.key, p])),
      boards: new Map(s.boards.map((b: Board) => [b.path, b])), boardTasks: new Map(Object.entries(s.boardTasks)),
      briefs: new Map(Object.entries(s.briefs)), settings: s.settings, cardProblem: s.cardProblem ?? '', tasks: s.tasks, projects: s.projects ?? [], supportsProjects: !!s.projects, supportsHistory: !!s.supportsHistory, supportsFiles: !!s.supportsFiles, supportsGuides: !!s.supportsGuides, choosesFolders: !!s.choosesFolders, choosesFiles: !!s.choosesFiles, devices: s.devices,
    });
    for (const key of this.watchers.keys()) void this.call('watch', { key });
  }

  private receive(m: { id?: number; result?: unknown; error?: { code: string; message: string }; change?: Change; delegated?: { from: string; to: string } }) {
    if (m.delegated) return this.onDelegated?.(m.delegated);
    if (m.change) return this.apply(m.change);
    const w = this.waiting.get(m.id!);
    this.waiting.delete(m.id!);
    if (m.error) w?.rej(new CallError(m.error.code, m.error.message));
    else w?.res(m.result);
  }

  private apply(c: Change | { type: 'campus'; campus: CampusConfig }) {
    const { sessions, inbox, adapters, layout, links, planned, boards, boardTasks, briefs } = this.state;
    switch (c.type) {
      case 'campus':
        return this.set({ campus: c.campus });
      case 'session':
        return this.set({ sessions: new Map(sessions).set(c.session.key, { session: c.session, can: c.can }) });
      case 'forgotten': {
        const next = new Map(sessions), tasks = new Map(boardTasks), told = new Map(briefs);
        for (const m of [next, tasks, told]) m.delete(c.key);
        setDraft(c.key, '');
        return this.set({ sessions: next, boardTasks: tasks, briefs: told, links: links.filter((l) => l.from !== c.key && l.to !== c.key) });
      }
      case 'inbox_opened':
        this.set({ inbox: new Map(inbox).set(c.item.key, c.item) });
        return this.onOpened(c.item);
      case 'inbox_closed': {
        const next = new Map(inbox);
        next.delete(c.key);
        return this.set({ inbox: next });
      }
      case 'placed':
        return this.set({ layout: new Map([...layout, ...c.positions.map((p) => [p.key, p] as const)]) });
      case 'unplaced': {
        const next = new Map(layout);
        next.delete(c.key);
        return this.set({ layout: next });
      }
      case 'together':
        this.held = true;
        try {
          for (const x of c.changes) this.apply(x);
        } finally {
          this.held = false;
        }
        return this.set({});
      case 'linked':
        return this.set({ links: [...links.filter((l) => l.from !== c.link.from || l.to !== c.link.to), c.link] });
      case 'unlinked':
        return this.set({ links: links.filter((l) => l.from !== c.from || l.to !== c.to) });
      case 'planned':
        return this.set({ planned: new Map(planned).set(c.planned.key, c.planned) });
      case 'unplanned':
      case 'became': {
        if (c.type === 'became') { this.became.set(c.from, c.to); this.onBecame(c.from, c.to); }
        const next = new Map(planned), places = new Map(layout), old = c.type === 'became' ? c.from : c.key;
        for (const m of [next, places]) m.delete(old);
        if (c.type === 'unplanned') return this.set({ planned: next, layout: places });
        if (c.at) places.set(c.to, c.at);
        // All at once, so that its card is never seen twice or somewhere else.
        return this.set({ planned: next, layout: places, links: [...links.filter((l) => l.from !== old && l.to !== old), ...c.links] });
      }
      case 'board':
        return this.set({ boards: new Map(boards).set(c.board.path, c.board) });
      case 'board_task': {
        const next = new Map(boardTasks);
        next.delete(c.key);
        if (c.task) next.set(c.key, c.task);
        return this.set({ boardTasks: next });
      }
      case 'brief': {
        const next = new Map(briefs);
        if (c.brief) next.set(c.subject, c.brief);
        else next.delete(c.subject);
        return this.set({ briefs: next });
      }
      case 'settings':
        return this.set({ settings: c.settings });
      case 'card_problem':
        return this.set({ cardProblem: c.problem });
      case 'tasks':
        return this.set({ tasks: c.tasks });
      case 'projects':
        return this.set({ projects: c.projects });
      case 'devices':
        return this.set({ devices: c.devices });
      case 'adapters':
        return this.set({ adapters: c.adapters });
      case 'health':
        return this.set({ adapters: adapters.map((a) => (a.id === c.adapterId ? { ...a, health: c.health } : a)) });
      case 'usage':
        return this.set({ adapters: adapters.map((a) => (a.id === c.adapterId ? { ...a, usage: c.usage } : a)) });
      case 'event':
        for (const w of this.watchers.get(c.key) ?? []) w(c.event);
    }
  }

  call(method: string, params: object = {}): Promise<any> {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) return Promise.reject(new CallError('offline', 'Not connected. Nothing was sent.'));
    const id = ++this.id;
    return new Promise((res, rej) => {
      this.waiting.set(id, { res, rej });
      ws.send(this.code.seal(JSON.stringify({ id, method, params })));
    });
  }

  /** Follows the conversation of one session until the returned function is called. */
  watch(key: string, f: (e: AgentEvent) => void): () => void {
    const all = this.watchers.get(key) ?? new Set();
    this.watchers.set(key, all.add(f));
    if (all.size === 1) void this.call('watch', { key }).catch(() => {});
    return () => {
      all.delete(f);
      if (all.size) return;
      this.watchers.delete(key);
      void this.call('unwatch', { key }).catch(() => {});
    };
  }
}

export const connection = new Connection();
export type Can = Capabilities[keyof Capabilities];
export type { Session };
