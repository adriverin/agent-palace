// One sample of the dashboard, taken at most once per frame. No network or drawing here. How somebody stands, and
// whom it waits for, is said by standing.ts in the same words as on the dashboard. Here it only gets a look.
import type { Signal } from '@acc/campus/engine/types';
import type { AgentView, Counts, Doing, Mood, PlaceView, Scene } from '@acc/campus/scene';
import { sizes } from '@acc/campus/world';
import { buildingId, castle, townId } from '@acc/campus/world/types';
import type { Session } from '@acc/core';
import type { Planned } from '@acc/daemon/hub';
import type { State } from './connection.ts';
import { agentName, before, briefOf, bucket, counts, goal, inWords, isChat, isLead, modelName, news, onBoard, progress, projectBrief, shortName, standing, taskBrief, visible, type Item, type Standing } from './model.ts';

type Source = Pick<State, 'campus' | 'sessions' | 'planned' | 'inbox' | 'links' | 'tasks' | 'boards' | 'boardTasks' | 'briefs' | 'adapters'>;
export interface Frame {
  state: Source;
  scene: Scene;
  signals: Signal[];
  members: Map<string, AgentView[]>;
  /** Including workers without a desk. */
  home: Map<string, string>;
  /** At this time something changes by itself, because the limit of a plan passes. */
  until: number | null;
}

// Claude writes "Bash: npm test", Codex only "npm test", and others a title of their own.
const steps: [RegExp, Doing][] = [
  [/^(?:.*(?:&&|;) *)?(?:\w+=\S+ )*(?:npx |uv run |poetry run |python3? -m )?(?:(?:npm|pnpm|yarn|bun|cargo|go|dotnet|swift|gradle|\.\/gradlew|mvn|deno|make|mix)(?: -\S+| run)* (?:test|check)\b|(?:pytest|vitest|jest|rspec|unittest|phpunit|playwright test|node --test)\b)/, 'testing'],
  [/^(?:TodoWrite|Task(?:Create|Update|List)|Plan\b|Update[_ ]plan|E(?:nter|xit)PlanMode)/i, 'planning'],
  [/^(?:Read|View|Open|WebFetch|Fetch|NotebookRead|cat|head|tail|less|sed -n|git (?:show|diff|log|status))\b/i, 'reading'],
  [/^(?:Grep|Glob|Search|WebSearch|Find|List|rg|fd|ls|tree)\b/i, 'searching'],
  [/^(?:Edit|Write|MultiEdit|NotebookEdit|Update|Patch|Create|apply_patch)/i, 'typing'],
];
const plain = (text: string) => text.replace(/\s+/g, ' ').trim();
/** From its latest step. Until it takes one, that is what was said last, and then it thinks. */
export function doing({ activity, prompt, said }: Pick<Session, 'activity' | 'prompt' | 'said'>): Doing {
  const step = plain(activity).slice(0, 60);
  if (!step || [prompt, said].some((text) => plain(text).startsWith(step)) || /^(?:Think|Reason)/i.test(step)) return 'thinking';
  const what = activity.replace(/^(?:Bash|Shell|Execute): /i, '');
  return steps.find(([is]) => is.test(what))?.[1] ?? 'running';
}

const short = (text: string) => text.length > 220 ? text.slice(0, 219).trimEnd() + '…' : text;
type Needs = AgentView['needs'];
const order = { error: 0, permission: 1, question: 2, start: 3 };
/** Who needs the user, from the open notifications as on the dashboard. What was dismissed needs nobody any more, even if its figure still looks failed. */
function waiting({ inbox, sessions, planned }: Source): Map<string, Needs> {
  const all = new Map<string, Needs>();
  for (const { kind, key, sessionKey } of inbox.values()) {
    if (kind === 'finished') continue;
    // This one is about what comes after the session.
    const next = kind === 'next' ? key.slice(key.indexOf('#next ') + 6) : '', asks = sessions.get(sessionKey)?.session.execution === 'waiting_permission';
    const needs = next ? (planned.get(next)?.state === 'ready' ? 'start' : 'error') : kind === 'failed' || kind === 'disconnected' ? 'error' : kind === 'permission' || (kind === 'attention' && asks) ? 'permission' : 'question';
    const who = next || sessionKey, had = all.get(who);
    if (!had || order[needs] < order[had]) all.set(who, needs);
  }
  return all;
}
const looks: Record<Standing['kind'], Mood> = { fail: 'fail', need: 'need', limit: 'limit', work: 'work', wait: 'waits', good: 'good', idle: 'idle', planned: 'planned', off: 'off', done: 'off' };
/** Who has not started sits there and does not work, whatever it waits for. Nobody knows how one is whose connection was lost, so that is for the user to look at. */
const moodOf = (of: Item | Planned, { kind }: Standing): Mood => ('session' in of ? (kind === 'off' && of.session.connection === 'disconnected' ? 'fail' : looks[kind]) : kind === 'wait' ? 'planned' : looks[kind]);
function person(of: Item | Planned, state: Source, needs: Needs, at: Standing): AgentView {
  const s = 'session' in of ? of.session : of;
  const harness = state.adapters.find((a) => a.id === s.adapterId)?.provider ?? s.adapterId.split('-')[0]!;
  const common = { key: s.key, name: s.name || 'Untitled', code: shortName(s, state), harness, harnessName: agentName(s.adapterId), model: modelName([], s.model) };
  if (!('session' in of)) {
    return { ...common, role: 'worker', goal: short(of.prompt), line: short(of.error), mood: moodOf(of, at), ...(at.kind === 'wait' ? { held: true as const } : {}),
      status: of.imported ? `${inWords(at)}, imported` : inWords(at), needs, doing: null, progress: null };
  }
  const { session } = of, brief = briefOf(session, state.briefs), steps = progress(session);
  const mood = moodOf(of, at);
  return { ...common, role: isChat(of) ? 'guide' : isLead(of) ? 'manager' : 'worker',
    goal: short(goal(session, onBoard(session.key, state.boards, state.boardTasks), brief)), line: short(news(session, brief)),
    mood, status: inWords(at), doing: mood === 'work' ? doing(session) : null,
    needs, progress: steps && { done: steps.done, total: steps.total } };
}

export const urgency = (a: AgentView) => a.needs ? order[a.needs] : a.mood === 'work' ? 4 : 5;
/** Who directs or talks waits for the user like the others, but is no part of the work, as on the dashboard. In an office, there is nobody else. */
function place(id: string, name: string, objective: string, all: AgentView[], office: boolean, done: number, standing: number): PlaceView {
  const counts: Counts = {}, active: string[] = [], issues: PlaceView['issues'] = [], work = all.filter((a) => office || a.role === 'worker');
  for (const a of all.toSorted((a, b) => urgency(a) - urgency(b))) if (a.needs) issues.push({ agent: a.key, text: a.line || a.status });
  for (const a of work.toSorted((a, b) => urgency(a) - urgency(b))) {
    const as = a.held ? 'waits' : a.mood;
    counts[as] = (counts[as] ?? 0) + 1;
    if ((a.needs || a.mood === 'work') && active.length < 3) active.push(a.name);
  }
  return { id, name, objective, counts, active, issues, standing, progress: office || !(work.length + done) ? null : { done, total: work.length + done } };
}

// Compare only small views we remade. Even a new snapshot may say exactly the same thing.
function keep<T>(old: T | undefined, next: T): T {
  return old && JSON.stringify(old) === JSON.stringify(next) ? old : next;
}

export function sample(state: Source, last?: Frame, now = Date.now()): Frame {
  const old = last?.state, agents = new Map<string, AgentView>(), places = new Map<string, PlaceView>();
  const members = new Map<string, AgentView[]>(), signals: Signal[] = [], waits = waiting(state);
  let until: number | null = null;
  const same = old && old.tasks === state.tasks && old.adapters === state.adapters && old.boards === state.boards;
  // Group from the dashboard, not from the desks of the currently drawn world.
  const tasks = new Map(state.tasks.map((t) => [t.project + '\n' + t.name, t]));
  const byId = new Map(state.tasks.map((t) => [buildingId(t.project, t.prefix), t]));
  const home = new Map<string, string>(), done = new Map<string, number>();
  // Only the largest building can be full. In another one, who has no desk gets one in a moment.
  const full = new Set(state.campus?.buildings.flatMap((b) => (b.size === sizes.length - 1 ? [b.id] : []))), seated = new Map(state.campus?.desks.map((d) => [d.agent, d.building]));
  const stands = (a: AgentView) => { const at = home.get(a.key)!; return full.has(at) && seated.get(a.key) !== at; };
  const taskOf = (s: Session | Planned) => tasks.get(s.project + '\n' + s.task);
  const record = (id: string, a: AgentView) => {
    if (!members.has(id)) members.set(id, []);
    members.get(id)!.push(a);
  };
  function add(key: string, of: Item | Planned, unchanged: boolean) {
    const prev = last?.scene.agents.get(key), needs = waits.get(key) ?? null;
    const s = 'session' in of ? of.session : of;
    // What it waits for can change although it does not itself.
    const waitsStill = prev?.mood === 'waits' || prev?.mood === 'limit' || old?.links !== state.links || before(key, state.links).length > 0 || ('directs' in s && s.directs !== null);
    let a = prev;
    if (!a || !same || !unchanged || waitsStill || a.needs !== needs) {
      const at = standing(s, state, now);
      if (at.waits?.for === 'limit' && at.waits.until) until = Math.min(until ?? Infinity, at.waits.until);
      // A plan that is used up needs time and not the user, until it is full again.
      a = keep(prev, person(of, state, at.kind === 'limit' ? null : needs, at));
    }
    agents.set(key, a);
    const directs = 'directs' in s ? s.directs : null;
    const project = directs ?? s.project, town = directs === '' ? undefined : townId(project);
    const id = !town ? castle : buildingId(project, directs === null ? taskOf(s)?.prefix ?? '?' : '');
    home.set(key, id);
    record(id, a);
    if (town) record(town, a);
    if (!last || a === prev) return;
    // The notification can come a moment after the change of the agent that it is about.
    const kind = !prev ? 'arrived' : a.mood !== prev.mood && a.mood === 'good' ? 'finished' : a.mood !== prev.mood && a.mood === 'fail' ? 'failed' : a.needs && a.needs !== 'error' && !prev.needs ? 'asked' : null;
    if (kind) signals.push({ kind, agent: key, ...(town ? { town } : {}) });
  }
  for (const [key, item] of state.sessions) {
    const s = item.session;
    if (counts(s) && s.directs === null && bucket(s) === 'done') {
      const task = taskOf(s);
      for (const id of [townId(s.project), ...(task ? [buildingId(s.project, task.prefix)] : [])]) done.set(id, (done.get(id) ?? 0) + 1);
    }
    if (visible(s, 'open', '')) add(key, item, old?.sessions.get(key) === item && old.briefs.get(key) === state.briefs.get(key) && old.boardTasks.get(key) === state.boardTasks.get(key));
  }
  // A planned card can depend on another agent or even on a whole task.
  for (const [key, p] of state.planned) add(key, p, old?.planned === state.planned && old.links === state.links && old.sessions === state.sessions);
  if (old && old.links !== state.links) {
    const was = new Set(old.links.filter((l) => l.kind === 'lead').map((l) => l.from + '\n' + l.to));
    for (const { kind, from, to } of state.links) if (kind === 'lead' && !was.has(from + '\n' + to)) signals.push({ kind: 'delegate', from, to });
  }
  function group(id: string, name: string, objective: string, office = false) {
    const all = members.get(id) ?? [], prev = last?.scene.places.get(id), before = last?.members.get(id);
    const unchanged = before?.length === all.length && all.every((a, i) => a === before[i]);
    members.set(id, unchanged ? before : all);
    const finished = done.get(id) ?? 0, standing = all.filter(stands).length;
    const same = unchanged && prev?.name === name && prev.objective === objective && prev.standing === standing && (prev.progress?.done ?? 0) === finished;
    places.set(id, same ? prev : keep(prev, place(id, name, objective, all, office, finished, standing)));
  }
  for (const t of state.campus?.towns ?? []) if (!t.closed) {
    group(t.id, t.label ?? (t.project || 'No project'), projectBrief(t.project, state.briefs)?.body.headline ?? '');
  }
  for (const b of state.campus?.buildings ?? []) if (!b.closed) {
    const task = byId.get(b.id);
    group(b.id, b.label ?? task?.name ?? b.name, (task && (taskBrief(state, task.project, task.name)?.body.headline || task.about)) ?? '', !b.prefix);
  }
  const equal = <T>(a: Map<string, T>, b: ReadonlyMap<string, T>) => a.size === b.size && [...a].every(([k, v]) => b.get(k) === v);
  const scene = last && equal(agents, last.scene.agents) && equal(places, last.scene.places) ? last.scene : { agents, places };
  return { state, scene, signals, members, home, until };
}
