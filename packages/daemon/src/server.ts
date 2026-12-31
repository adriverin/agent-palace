import { randomBytes, timingSafeEqual } from 'node:crypto';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type WebSocket } from 'ws';
import type { Answer, Starting, TaskState } from '@acc/core';
import { plain } from '@acc/core/channel';
import type { CampusLevel } from '@acc/campus/world';
import { readEdits } from './campus.ts';
import { Control } from './control.ts';
import type { Helper } from './helper.ts';
import type { Hub, More, Plan, Position, Scope, Task } from './hub.ts';
import { Network, type NetworkOptions } from './network.ts';
import { networkPort } from './system.ts';
import { BadRequest, reply, sendPage, talk, type Method } from './wire.ts';

export interface Server {
  port: number;
  /** Clients get answers only after this, so that none sees a half-loaded state. */
  ready(): void;
  network: Network;
  close(): Promise<void>;
}

const text = (p: any, name: string): string => {
  if (typeof p?.[name] !== 'string') throw new BadRequest(`"${name}" must be text.`);
  return p[name];
};
const optional = (p: any, name: string): Record<string, string> => (p?.[name] === undefined ? {} : { [name]: text(p, name) });
const limit = (p: any) => (Number.isInteger(p?.limit) && p.limit > 0 ? Math.min(p.limit, 1000) : undefined);
const oneOf = <T extends string>(p: any, name: string, all: readonly T[]): T => {
  if (!all.includes(p?.[name])) throw new BadRequest(`"${name}" must be one of: ${all.join(', ')}.`);
  return p[name];
};

function answer(p: any): Answer {
  const a = p?.answer;
  if (a?.type === 'decision') return { type: 'decision', decision: oneOf(a, 'decision', ['allow', 'allow_session', 'deny']), ...optional(a, 'message') };
  const ok = a?.type === 'answers' && a.answers && typeof a.answers === 'object' && Object.values(a.answers).every((v) => Array.isArray(v) && v.every((x) => typeof x === 'string'));
  if (!ok) throw new BadRequest('"answer" is not valid.');
  return { type: 'answers', answers: a.answers };
}

const point = (p: any): { x: number; y: number } => {
  if (!Number.isFinite(p?.x) || !Number.isFinite(p?.y)) throw new BadRequest('A place is not valid.');
  return { x: p.x, y: p.y };
};
const place = (p: any) => (p?.at === undefined ? {} : { at: point(p.at) });
function positions(p: any): Position[] {
  if (p?.positions === undefined) return [];
  const ok = Array.isArray(p.positions) && p.positions.length <= 5000 && p.positions.every((x: any) => typeof x?.key === 'string' && Number.isFinite(x.x) && Number.isFinite(x.y));
  if (!ok) throw new BadRequest('"positions" is not valid.');
  return p.positions.map(({ key, x, y }: Position) => ({ key, x, y }));
}
const taskPlaces = (p: any): Pick<Task, 'project' | 'name' | 'x' | 'y'>[] => {
  if (p?.tasks === undefined) return [];
  if (!Array.isArray(p.tasks) || p.tasks.length > 1000) throw new BadRequest('"tasks" is not valid.');
  return p.tasks.map((t: any) => ({ project: text(t, 'project'), name: text(t, 'name'), ...point(t) }));
};
const subject = (p: any) => (p?.project === undefined ? { key: text(p, 'key') } : { project: text(p, 'project'), ...optional(p, 'task') });
const texts = (p: any, name: string): string[] => {
  if (!Array.isArray(p?.[name]) || !p[name].every((x: unknown) => typeof x === 'string')) throw new BadRequest(`"${name}" must be a list of texts.`);
  return p[name];
};
const number = (p: any, name: string) => (typeof p?.[name] === 'number' && Number.isFinite(p[name]) ? p[name] as number : undefined);
const scope = (p: any) => oneOf<Scope>(p, 'scope', ['uncommitted', 'branch']);

const list = (p: any, name: string) => (p?.[name] === undefined ? {} : { [name]: texts(p, name) });
/** A model for each provider that writes summaries. One without an id goes back to the usual one. */
const models = (p: any): { summaryModels?: Record<string, { id: string; name: string }> } => {
  if (!p?.summaryModels || typeof p.summaryModels !== 'object') return {};
  const short = (v: unknown) => (typeof v === 'string' ? v.trim().slice(0, 100) : '');
  return { summaryModels: Object.fromEntries(Object.entries<any>(p.summaryModels).slice(0, 20).flatMap(([provider, m]) => (short(m?.id) ? [[provider, { id: short(m.id), name: short(m.name) || short(m.id) }]] : []))) };
};
/** For each agent that is named, what its new ones start with. What is empty is not set any more. */
const starting = (p: any): { starting?: Record<string, Starting> } => {
  if (!p?.starting || typeof p.starting !== 'object') return {};
  const short = (v: unknown) => (typeof v === 'string' ? v.trim().slice(0, 100) : '');
  return { starting: Object.fromEntries(Object.entries<any>(p.starting).slice(0, 50).map(([id, v]) => { const model = short(v?.model), effort = short(v?.effort); return [id, { ...(model ? { model } : {}), ...(effort ? { effort } : {}) }]; })) };
};
const flag = (p: any, name: string): Record<string, boolean> => (typeof p?.[name] === 'boolean' ? { [name]: p[name] } : {});
/** What goes with a prompt. */
const more = (p: any): More => ({ ...optional(p, 'effort'), ...list(p, 'files') });
const planned = (p: any): Partial<Plan> => ({
  ...optional(p, 'adapter'), ...optional(p, 'prompt'), ...optional(p, 'cwd'), ...optional(p, 'project'), ...optional(p, 'task'), ...optional(p, 'name'), ...optional(p, 'model'), ...optional(p, 'effort'), ...list(p, 'files'), ...list(p, 'after'), ...flag(p, 'passOn'), ...flag(p, 'now'), ...place(p),
  ...(p?.approvals === undefined ? {} : { approvals: oneOf(p, 'approvals', ['native', 'ask', 'automatic']) }), ...(p?.starts === undefined ? {} : { starts: oneOf(p, 'starts', ['itself', 'ok', 'agent']) }),
});

const methods = (hub: Hub): Record<string, Method> => ({
  snapshot: () => {
    hub.limits.opened();
    return hub.snapshot();
  },
  /** What is left of each plan is part of the snapshot. This asks for the latest. */
  limits: () => hub.limits.refresh(),
  commands: (p) => hub.commands(p.key === undefined ? { adapter: text(p, 'adapter'), cwd: text(p, 'cwd') } : { key: text(p, 'key') }),
  models: (p) => hub.models(p.key === undefined ? { adapter: text(p, 'adapter') } : { key: text(p, 'key') }),
  launch: async (p) => ({
    key: await hub.launch(text(p, 'adapter'), {
      cwd: text(p, 'cwd'), ...optional(p, 'prompt'), ...optional(p, 'name'), ...optional(p, 'model'), ...optional(p, 'effort'), ...optional(p, 'task'), ...optional(p, 'project'), ...optional(p, 'boardTask'), ...optional(p, 'forkOf'), ...optional(p, 'directs'), ...list(p, 'files'),
      ...(p.approvals === undefined ? {} : { approvals: oneOf(p, 'approvals', ['native', 'ask', 'automatic']) }),
    }),
  }),
  /** To the project as a whole; '' for all of them. The agent only matters for the first message. */
  ask_project: async (p) => ({ key: await hub.ask(text(p, 'project'), text(p, 'text'), text(p, 'adapter'), p.confirmed === true, optional(p, 'model').model, more(p)) }),
  attach: (p) => hub.attach(text(p, 'key'), p.confirmed === true),
  track: (p) => hub.track(text(p, 'key')),
  release: (p) => hub.release(text(p, 'key')),
  send: (p) => hub.send(text(p, 'key'), text(p, 'text'), p.confirmed === true, optional(p, 'model').model, more(p)),
  continue_with: (p) => hub.continueWith(text(p, 'key'), text(p, 'adapter'), text(p, 'text'), optional(p, 'model').model, more(p)),
  respond: (p) => hub.respond(text(p, 'key'), text(p, 'requestId'), answer(p)),
  approvals: (p) => hub.setApprovals(text(p, 'key'), oneOf(p, 'to', ['ask', 'automatic'])),
  set_effort: (p) => hub.setEffort(text(p, 'key'), text(p, 'effort')),
  interrupt: (p) => hub.interrupt(text(p, 'key')),
  clear: (p) => hub.clear(text(p, 'key'), p.confirmed === true),
  history: (p) => hub.history(text(p, 'key'), limit(p), 'marked'),
  /** An image that stands in this conversation. */
  image: (p) => hub.image(text(p, 'key'), text(p, 'item'), number(p, 'n') ?? 0),
  /** A piece of a file that the user adds, in base64. The first one has its name and size, the others its id. */
  upload: (p) => hub.files.put({ ...optional(p, 'id'), ...optional(p, 'name'), ...(number(p, 'size') === undefined ? {} : { size: number(p, 'size')! }), at: number(p, 'at') ?? 0, data: text(p, 'data') }),
  unupload: (p) => hub.files.remove(text(p, 'path')),
  /** One that was added and is not sent yet. */
  preview: (p) => hub.files.preview(text(p, 'path')),
  /** CLAUDE.md, AGENTS.md and the like. One is named by its place in this list, not by a path. */
  guides: (p) => hub.guides(text(p, 'project')),
  save_guide: (p) => hub.saveGuide(text(p, 'project'), text(p, 'id'), text(p, 'text'), text(p, 'was')),
  /** Files in this folder, to pick from while one types. */
  files: (p) => hub.filesIn(text(p, 'cwd'), text(p, 'typed')),
  folders: (p) => hub.folders(text(p, 'typed')),
  stored: (p) => hub.stored(text(p, 'adapter'), limit(p)),
  board: (p) => hub.board(text(p, 'cwd')),
  board_task: (p) => hub.taskDetail(text(p, 'key')),
  edit: (p) => hub.edit(text(p, 'key'), {
    ...optional(p, 'name'), ...optional(p, 'project'), ...optional(p, 'task'), ...optional(p, 'boardTask'),
    ...(p.taskState === undefined ? {} : { taskState: oneOf<TaskState>(p, 'taskState', ['active', 'needs_review', 'done']) }),
    ...place(p),
  }),
  place: (p) => hub.place(positions(p), taskPlaces(p), p.fresh === true),
  add_task: (p) => ({ name: hub.addTask(text(p, 'project'), text(p, 'name'), { ...optional(p, 'about'), ...place(p) }) }),
  rename_task: (p) => ({ name: hub.editTask(text(p, 'project'), text(p, 'name'), text(p, 'to'), optional(p, 'about').about) }),
  remove_task: (p) => hub.removeTask(text(p, 'project'), text(p, 'name')),
  /** What adding this folder would do. */
  folder_state: (p) => ({ state: hub.folderState(text(p, 'folder')) }),
  add_project: async (p) => ({ name: await hub.addProject(text(p, 'folder'), flag(p, 'git').git) }),
  remove_project: (p) => hub.removeProject(text(p, 'name')),
  plan: (p) => ({ key: hub.chain.plan({ ...planned(p), adapter: text(p, 'adapter'), prompt: text(p, 'prompt'), cwd: text(p, 'cwd') }) }),
  replan: (p) => hub.chain.replan(text(p, 'key'), planned(p)),
  unplan: (p) => hub.chain.unplan(text(p, 'key')),
  /** `prompt`: as the user sees it and sends it, if they had it before them. */
  start_planned: async (p) => ({ key: await hub.chain.start(text(p, 'key'), optional(p, 'prompt').prompt, list(p, 'files').files) }),
  then: (p) => hub.chain.then(text(p, 'from'), text(p, 'to'), { ...optional(p, 'prompt'), ...flag(p, 'passOn'), ...flag(p, 'now') }),
  unlink: (p) => hub.unlink(text(p, 'from'), text(p, 'to')),
  changes: (p) => hub.changes(text(p, 'key'), scope(p)),
  diff: (p) => hub.diff(text(p, 'key'), scope(p), text(p, 'path'), optional(p, 'from').from),
  summarise: (p) => hub.summarise(subject(p)),
  /** What happened in it: the results of its agents and the commits. With `task`, only the results of those on it. */
  project_history: (p) => hub.pastOf(text(p, 'project'), limit(p), optional(p, 'task').task),
  settings: (p) => hub.set({ ...optional(p, 'summariesBy'), ...models(p), ...starting(p), ...flag(p, 'cardSummaries'), ...(number(p, 'cardMinutes') === undefined ? {} : { cardMinutes: number(p, 'cardMinutes') }), ...flag(p, 'autoSummaries'), ...flag(p, 'handOver'), ...flag(p, 'planTasks') }),
  campus_edit: (p) => hub.campus.edit(readEdits(p.edits)),
  /** What a snapshot said about this agent, to read. */
  campus_record: (p) => hub.campus.record(text(p, 'key')),
  campus_export: (p) => hub.exportCampus({ level: oneOf<CampusLevel>(p, 'level', ['blueprint', 'template', 'snapshot']), ...list(p, 'projects'), ...flag(p, 'keepNames') }),
  campus_check: (p) => hub.checkCampus(p.file),
  campus_import: (p) => hub.importCampus(p.file, p.map),
  dismiss: (p) => hub.dismiss(text(p, 'item')),
  forget: (p) => hub.forget(text(p, 'key')),
  /** A phone that wakes up asks whether its connection is still there. */
  ping: () => null,
});

/** How an agent says when a subtask starts, once what it waits for has finished. */
const startWords = { by_itself: 'itself', ask_user: 'ok', agent_before_decides: 'agent' } as const;
/** Both roles can add to a project plan. Never accept an existing card key here. */
const planning = (c: Control | Helper): Record<string, Method> => ({
  list_tasks: (p) => c.tasks.list(optional(p, 'project').project),
  create_task: (p) => c.tasks.create(optional(p, 'project').project, text(p, 'task'), optional(p, 'description').description),
  create_subtask: (p) => c.tasks.subtask(optional(p, 'project').project, text(p, 'task'), {
    title: text(p, 'title'), about: optional(p, 'description').description, ...optional(p, 'agent'), ...optional(p, 'model'), ...optional(p, 'effort'),
    ...(p.blocked_by === undefined ? {} : { after: texts(p, 'blocked_by') }), ...(p.starts === undefined ? {} : { starts: startWords[oneOf(p, 'starts', ['by_itself', 'ask_user', 'agent_before_decides'])] }),
  }),
});

/** All that the project's own conversation can reach: it looks, and it can add to the plan. */
const looks = (c: Control): Record<string, Method> => ({
  ...planning(c),
  list_agents: () => c.list(),
  read_agent: (p) => c.read(text(p, 'id'), number(p, 'messages')),
});
/** All that the tools of an orchestrator can reach. */
const controls = (c: Control, gone: AbortSignal): Record<string, Method> => ({
  ...looks(c),
  send_prompt: (p) => c.prompt(text(p, 'id'), text(p, 'text')),
  answer_question: (p) => c.answer(text(p, 'id'), texts(p, 'answers')),
  interrupt_agent: (p) => c.interrupt(text(p, 'id')),
  start_agent: (p) => c.start({ prompt: text(p, 'prompt'), ...optional(p, 'name'), ...optional(p, 'folder'), ...optional(p, 'project'), ...optional(p, 'agent'), ...optional(p, 'model'), ...optional(p, 'effort'), ...optional(p, 'task'), ...list(p, 'after'), ...(p.kanvas_task === undefined ? {} : { kanvasTask: text(p, 'kanvas_task') }) }),
  start_next: (p) => c.startPlanned(text(p, 'id'), optional(p, 'note').note),
  wait_for_agents: (p) => c.wait(p.ids === undefined ? undefined : texts(p, 'ids'), number(p, 'minutes'), gone),
  report_project: (p) => c.report({ headline: text(p, 'headline'), status: text(p, 'status'), ...optional(p, 'project'), ...(p.watch === undefined ? {} : { watch: texts(p, 'watch') }), ...(p.next === undefined ? {} : { next: texts(p, 'next') }) }),
});

/** And those of any other agent. */
const helps = (h: Helper): Record<string, Method> => ({
  ...planning(h),
  next_agents: () => h.list(),
  start_next: (p) => h.start({ ...optional(p, 'id'), ...optional(p, 'note') }),
  start_agent: (p) => h.create({ prompt: text(p, 'prompt'), ...optional(p, 'name'), ...optional(p, 'agent'), ...optional(p, 'model'), ...optional(p, 'effort'), ...optional(p, 'task'), ...optional(p, 'note'), ...flag(p, 'now') }),
});

export interface ServerOptions {
  port: number;
  token: string;
  web?: string;
  /**
   * Asks the person at this Mac whether a browser that shows this number may come in. Fails if it cannot ask. Missing on
   * Linux, where any program can press the buttons of a window: there only a link from the terminal lets a browser in.
   */
  ask?: (number: string) => Promise<boolean>;
  /** Lets the person at this Mac choose a folder in a window of the system. Null if they chose none. */
  choose?: (start: string, gone: AbortSignal) => Promise<string | null>;
  /** The same for files. None if they chose none. */
  chooseFiles?: (start: string, gone: AbortSignal) => Promise<string[]>;
  network?: Pick<NetworkOptions, 'listen' | 'names' | 'awake'> & { port?: number };
}
/** After a refusal. Nobody should be asked until they give in. */
const pause = 20_000;

/**
 * This Mac only; for others there is network.ts. Any web page can reach a local
 * port, so three checks: the token, the Host header (DNS rebinding) and the Origin
 * header.
 *
 * A browser gets the token by trading in a code that works once, or on macOS after a
 * person at this Mac let it in. An agent can reach this port too, so just being here is not
 * enough: it could give itself permissions. The token is kept in local storage and
 * not in a cookie, because cookies are sent to every port on this machine, including
 * servers that an agent may have started.
 */
export async function serve(hub: Hub, o: ServerOptions): Promise<Server> {
  /** Unused login codes and when they expire. */
  const codes = new Map<string, number>();
  const server = http.createServer((req, res) => void answerHttp(req, res).catch(() => reply(res, 400, {})));
  let asking = false, refusedAt = 0;
  const body = async (req: IncomingMessage) => {
    let text = '';
    for await (const chunk of req) if ((text += chunk).length > 1000) throw new BadRequest('Too long.');
    return JSON.parse(text);
  };

  async function answerHttp(req: IncomingMessage, res: ServerResponse) {
    // One address for the page, because a browser keeps by address what lets it in. This Mac takes its own name on the network for itself.
    if (req.url === '/' && req.method === 'GET' && [`^localhost:${port()}$`, `^[a-z0-9-]+\\.local:${port()}$`].some((h) => new RegExp(h, 'i').test(req.headers.host ?? ''))) return void res.writeHead(302, { location: `http://127.0.0.1:${port()}/` }).end();
    if (!localHost(req)) return reply(res, 403, {});
    if (req.url === '/health') return reply(res, 200, { app: 'agent-control-centre' });
    if (req.url === '/login' && req.method === 'POST') {
      if (!sameOrigin(req)) return reply(res, 403, {});
      const { code } = await body(req), expires = codes.get(code) ?? 0;
      codes.delete(code);
      return expires > Date.now() ? reply(res, 200, { token: o.token }) : reply(res, 401, {});
    }
    if (req.url === '/ask' && req.method === 'POST') {
      if (!sameOrigin(req)) return reply(res, 403, {});
      const { number } = await body(req);
      if (!o.ask || !/^\d{4}$/.test(number)) return reply(res, 404, {});
      if (asking || Date.now() - refusedAt < pause) return reply(res, 429, {});
      asking = true;
      const yes = await o.ask(number).catch((e: Error) => void console.error(e.message)).finally(() => (asking = false));
      if (yes === undefined) return reply(res, 500, {});
      if (!yes) refusedAt = Date.now();
      return yes ? reply(res, 200, { token: o.token }) : reply(res, 403, {});
    }
    return sendPage(req, res, o.web);
  }

  const wss = new WebSocketServer({ noServer: true, maxPayload: 4 * 1024 * 1024, handleProtocols: () => 'acc' });
  const port = () => (server.address() as AddressInfo).port;
  const localHost = (req: IncomingMessage) => [`127.0.0.1:${port()}`, `localhost:${port()}`].includes(req.headers.host ?? '');
  const sameOrigin = (req: IncomingMessage) => [`http://127.0.0.1:${port()}`, `http://localhost:${port()}`].includes(req.headers.origin ?? '');
  const expected = Buffer.from(o.token);
  /** The user, or an agent with the key that it got. */
  const who = (req: IncomingMessage): 'user' | Promise<Control | Helper> | null => {
    if (!localHost(req) || (req.headers.origin && !sameOrigin(req))) return null;
    // Browsers cannot set headers on a WebSocket, so theirs comes as a second protocol name.
    const token = req.headers.authorization?.replace(/^Bearer /, '') ?? req.headers['sec-websocket-protocol']?.split(/, ?/)[1] ?? '', given = Buffer.from(token);
    return given.length === expected.length && timingSafeEqual(given, expected) ? 'user' : hub.control(token);
  };

  let ready!: () => void;
  const whenReady = new Promise<void>((r) => (ready = r));
  const common = methods(hub);
  const network = () => net;
  let choosing: AbortController | undefined;
  const api: Record<string, Method> = {
    ...common,
    snapshot: async (p) => ({ ...((await common.snapshot!(p)) as object), choosesFolders: !!o.choose, choosesFiles: !!o.chooseFiles }),
    // Who comes in from the network is decided at this Mac alone.
    network: async (p) => {
      if (typeof p.on !== 'boolean') throw new BadRequest('"on" must be true or false.');
      await (p.on ? network().open() : network().close());
      hub.set({ network: p.on });
    },
    invite: () => network().invite(),
    /** The window opens on this Mac, so a phone cannot ask for it. */
    choose_folder: async (p) => {
      if (!o.choose) throw new BadRequest('There is no window to choose a folder in on this system. Type its path.');
      choosing?.abort(); // only one at a time, and the last one counts
      const mine = (choosing = new AbortController()), { start = '' } = optional(p, 'start');
      // One that is not there yet will stand in the folder above it. Without either, the window opens where it was last.
      const at = [start, path.dirname(start)].map((f) => { try { return hub.folder(f); } catch { return ''; } }).find(Boolean) ?? '';
      return { folder: await o.choose(at, mine.signal) };
    },
    choose_files: async (p) => {
      if (!o.chooseFiles) throw new BadRequest('There is no window to choose files in on this system. Type their paths.');
      choosing?.abort();
      const mine = (choosing = new AbortController());
      return { files: await o.chooseFiles((() => { try { return hub.folder(optional(p, 'start').start ?? ''); } catch { return ''; } })(), mine.signal) };
    },
    remove_device: (p) => hub.removeDevice(text(p, 'id')),
    login_link: () => {
      const code = randomBytes(24).toString('base64url');
      codes.set(code, Date.now() + 60_000);
      return { url: `http://127.0.0.1:${port()}/#login=${code}` };
    },
  };

  server.on('upgrade', (req, socket, head) => {
    socket.on('error', () => {});
    if (req.url !== '/ws') return refuse(socket);
    // Accept only once ready: a message sent before anyone listens would be lost.
    void whenReady.then(() => {
      const from = who(req);
      if (!from) return refuse(socket);
      wss.handleUpgrade(req, socket, head, from === 'user' ? (ws) => (ws.on('error', () => ws.terminate()), talk(ws, hub, api, plain)) : (ws) => agent(ws, from));
    });
  });
  const refuse = (socket: Duplex) => void socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');

  /** Only answers calls: it is not told what happens elsewhere. */
  function agent(ws: WebSocket, control: Promise<Control | Helper>) {
    const gone = new AbortController();
    ws.on('close', () => gone.abort());
    ws.on('error', () => ws.terminate());
    ws.on('message', async (data) => {
      let id: unknown = null;
      const send = (m: object) => ws.readyState === ws.OPEN && ws.send(JSON.stringify(m));
      try {
        const m = JSON.parse(data.toString()), c = await control, all = c instanceof Control ? (c.chat ? looks(c) : controls(c, gone.signal)) : helps(c);
        id = m.id ?? null;
        if (!Object.hasOwn(all, m.method)) throw new BadRequest(`Not available to an agent: ${m.method}`);
        send({ id, result: (await all[m.method]!(m.params ?? {})) ?? null });
      } catch (e) {
        send({ id, error: { code: (e as { code?: string }).code ?? 'failed', message: (e as Error).message } });
      }
    });
  }

  await new Promise<void>((res, rej) => server.once('error', rej).listen(o.port, '127.0.0.1', res));
  const net = new Network(hub, { api: common, ...(o.web ? { web: o.web } : {}), ...o.network, port: o.network?.port ?? networkPort(port()) });
  return {
    port: port(),
    ready: () => {
      ready();
      // The app is more important than its door to the network.
      if (hub.settings.network) void net.open().catch((e: Error) => console.error(e.message));
    },
    network: net,
    close: async () => {
      choosing?.abort();
      await net.close();
      for (const c of wss.clients) c.terminate();
      await new Promise<void>((r) => server.close(() => r()));
    },
  };
}
