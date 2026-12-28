// One sample of the dashboard, taken at most once per frame. No clock, network or drawing here.
import type { Signal } from '@acc/campus/engine/types';
import type { AgentView, Counts, Doing, PlaceView, Scene } from '@acc/campus/scene';
import { headquarters, officeId, roomId, type World } from '@acc/campus/world/types';
import type { Session } from '@acc/core';
import type { Planned } from '@acc/daemon/hub';
import type { State } from './connection.ts';
import { agentName, briefOf, bucket, counts, goal, isChat, isLead, modelName, news, onBoard, plannedStatus, progress, projectBrief, shortName, status, type Item } from './model.ts';

type Source = Pick<State, 'campus' | 'sessions' | 'planned' | 'inbox' | 'links' | 'tasks' | 'boards' | 'boardTasks' | 'briefs' | 'adapters'>;
export interface Frame {
  state: Source;
  scene: Scene;
  signals: Signal[];
  members: Map<string, AgentView[]>;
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
function person(of: Item | Planned, state: Source, needs: Needs): AgentView {
  const s = 'session' in of ? of.session : of;
  const harness = state.adapters.find((a) => a.id === s.adapterId)?.provider ?? s.adapterId.split('-')[0]!;
  const common = { key: s.key, name: s.name || 'Untitled', code: shortName(s, state), harness, harnessName: agentName(s.adapterId), model: modelName([], s.model) };
  if (!('session' in of)) {
    const { label, tone } = plannedStatus(of, state.links, state);
    return { ...common, role: 'worker', goal: short(of.prompt), line: short(of.error), mood: tone === 'idle' ? 'planned' : tone,
      status: of.imported ? `${label}, imported` : label, needs, doing: null, progress: null };
  }
  const { session } = of, brief = briefOf(session, state.briefs), steps = progress(session);
  const { tone, label } = status(session, 0), mood = bucket(session) === 'done' ? 'done' : tone;
  return { ...common, role: isChat(of) ? 'guide' : isLead(of) ? 'manager' : 'worker',
    goal: short(goal(session, onBoard(session.key, state.boards, state.boardTasks), brief)), line: short(news(session, brief)),
    mood, status: mood === 'done' ? 'Done' : label, doing: mood === 'work' ? doing(session) : null,
    needs, progress: steps && { done: steps.done, total: steps.total } };
}

export const urgency = (a: AgentView) => a.needs ? order[a.needs] : a.mood === 'work' ? 4 : 5;
/** Who directs or talks waits for the user like the others, but is no part of the work, as on the dashboard. In an office, there is nobody else. */
function place(id: string, name: string, objective: string, all: AgentView[], office: boolean): PlaceView {
  const counts: Counts = {}, active: string[] = [], issues: PlaceView['issues'] = [], work = all.filter((a) => office || a.role === 'worker');
  for (const a of all.toSorted((a, b) => urgency(a) - urgency(b))) if (a.needs) issues.push({ agent: a.key, text: a.line || a.status });
  for (const a of work.toSorted((a, b) => urgency(a) - urgency(b))) {
    counts[a.mood] = (counts[a.mood] ?? 0) + 1;
    if ((a.needs || a.mood === 'work') && active.length < 3) active.push(a.name);
  }
  return { id, name, objective, counts, active, issues, progress: office || !work.length ? null : { done: counts.done ?? 0, total: work.length } };
}

// Compare only small views we remade. Even a new snapshot may say exactly the same thing.
function keep<T>(old: T | undefined, next: T): T {
  return old && JSON.stringify(old) === JSON.stringify(next) ? old : next;
}

export function sample(state: Source, world: Pick<World, 'buildings'>, last?: Frame): Frame {
  const old = last?.state, agents = new Map<string, AgentView>(), places = new Map<string, PlaceView>();
  const members = new Map<string, AgentView[]>(), signals: Signal[] = [], waits = waiting(state);
  const same = old && old.tasks === state.tasks && old.adapters === state.adapters && old.boards === state.boards;
  function add(key: string, of: Item | Planned, unchanged: boolean) {
    const prev = last?.scene.agents.get(key), needs = waits.get(key) ?? null;
    const a = same && unchanged && prev?.needs === needs ? prev : keep(prev, person(of, state, needs));
    agents.set(key, a);
    if (!last || a === prev) return;
    // The notification can come a moment after the change of the agent that it is about.
    const kind = !prev ? 'arrived' : a.mood !== prev.mood && a.mood === 'good' ? 'finished' : a.mood !== prev.mood && a.mood === 'fail' ? 'failed' : a.needs && a.needs !== 'error' && !prev.needs ? 'asked' : null;
    if (kind) signals.push({ kind, agent: key });
  }
  for (const [key, item] of state.sessions) {
    if (counts(item.session)) add(key, item, old?.sessions.get(key) === item && old.briefs.get(key) === state.briefs.get(key) && old.boardTasks.get(key) === state.boardTasks.get(key));
  }
  // A planned card can depend on another agent or even on a whole task.
  for (const [key, p] of state.planned) add(key, p, old?.planned === state.planned && old.links === state.links && old.sessions === state.sessions);
  if (old && old.links !== state.links) {
    const was = new Set(old.links.filter((l) => l.kind === 'lead').map((l) => l.from + '\n' + l.to));
    for (const { kind, from, to } of state.links) if (kind === 'lead' && !was.has(from + '\n' + to)) signals.push({ kind: 'delegate', from, to });
  }
  function group({ id, name }: { id: string; name: string }, objective: string, all: AgentView[], office = false) {
    const prev = last?.scene.places.get(id), before = last?.members.get(id);
    const unchanged = before?.length === all.length && all.every((a, i) => a === before[i]);
    members.set(id, unchanged ? before : all);
    places.set(id, unchanged && prev?.name === name && prev.objective === objective ? prev : keep(prev, place(id, name, objective, all, office)));
  }
  const tasks = new Map(state.tasks.map((t) => [t.project + '\n' + t.prefix, t]));
  // A finished agent gives up its desk in a full room. It still counts
  // towards the task's progress, just as on the dashboard.
  const seated = new Set<string>(), retired = new Map<string, AgentView[]>();
  for (const b of world.buildings) for (const r of b.rooms) for (const d of r.desks) if (d.agent) seated.add(d.agent);
  for (const a of agents.values()) if (a.mood === 'done' && !seated.has(a.key)) {
    const s = state.sessions.get(a.key)!.session;
    const task = state.tasks.find((t) => t.project === s.project && t.name === s.task);
    const id = s.directs === null && task ? roomId(s.project, task.prefix) : officeId(s.directs || null);
    if (!retired.has(id)) retired.set(id, []);
    retired.get(id)!.push(a);
  }
  for (const b of world.buildings) {
    const all: AgentView[] = [];
    for (const r of b.rooms) {
      const here = r.desks.flatMap((d) => d.agent ? agents.get(d.agent) ?? [] : []);
      if (retired.has(r.id)) here.push(...retired.get(r.id)!);
      group(r, (r.kind === 'task' && tasks.get(b.project + '\n' + r.prefix)?.about) || '', here, r.kind !== 'task');
      all.push(...here);
    }
    group(b, (b.id !== headquarters && projectBrief(b.project, state.briefs)?.body.headline) || '', all, b.id === headquarters);
  }
  const equal = <T>(a: Map<string, T>, b: ReadonlyMap<string, T>) => a.size === b.size && [...a].every(([k, v]) => b.get(k) === v);
  const scene = last && equal(agents, last.scene.agents) && equal(places, last.scene.places) ? last.scene : { agents, places };
  return { state, scene, signals, members };
}
