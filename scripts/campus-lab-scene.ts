// An invented organisation for the lab and the benchmark: projects, tasks, agents, and what they do. The
// places come from the real `allocate` and `generate`, so what one sees is what a campus will look like.
import type { AgentView, Counts, Doing, Mood, PlaceView, Scene } from '../packages/campus/src/scene/types.ts';
import { allocate, emptyConfig, generate, headquarters, officeId, roomId, buildingId, type CampusConfig, type World } from '../packages/campus/src/world/index.ts';

const names = ['Shop', 'Atlas', 'Lattice QCD', 'Payments', 'Harbour', 'Weather model', 'Museum guide', 'Compiler', 'Greenhouse', 'Night train', 'Ledger', 'Telescope', 'Recipes', 'Bridge club', 'Volcano watch', 'Tax return', 'Podcast', 'Chess engine', 'River map', 'Observatory'];
const tasks = [['UTG', 'Unit tests for the gateway'], ['AUT', 'Authentication'], ['UIX', 'UI and UX of the checkout'], ['DOC', 'Documentation'], ['MIG', 'Move to PostgreSQL 18'], ['PER', 'Make the start faster'], ['API', 'Public interface'], ['BUG', 'Reports from users'], ['REL', 'Release 2.0'], ['SEC', 'Security review']];
const jobs = ['Write tests for the session store', 'Find out why the login is slow', 'Draw the empty states', 'Explain the retry rules', 'Move the invoices table', 'Read the flame graph', 'Describe every endpoint', 'Reproduce report 418', 'Write the change log', 'Check the headers'];
const said = ['Editing src/session/store.ts', 'All 42 tests pass. Two were flaky, and I made them wait for the socket.', 'Reading docs/retry.md', 'Searching for “timeout” in packages/', 'Running npm test', 'The index is missing on invoices.customer_id, which explains the slow query.', 'Comparing two ways to split the module'];
const models: Record<string, string[]> = { claude: ['Opus 5.6', 'Sonnet 5.6', 'Haiku 5.5'], codex: ['GPT-5.3 Codex', 'GPT-5.3'], gemini: ['Gemini 3 Pro'], opencode: ['GLM 5'] };
const doings: Doing[] = ['typing', 'reading', 'searching', 'running', 'testing', 'thinking', 'planning'];
const words: Record<Mood, string> = { need: 'Needs permission', work: 'Working', good: 'Finished', idle: 'Waiting for you', fail: 'Failed', off: 'Away', planned: 'Not started', done: 'Done' };

/** The same numbers for the same seed, so that two pictures can be compared. */
export function dice(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
/** `one`: only one agent needs the user, as when one has to find it. `rest`: nobody works. */
export type Case = 'mixed' | 'one' | 'rest';

export interface Made { config: CampusConfig; world: World; scene: Scene; projects: string[] }
export function invent(projects: number, agents: number, kind: Case = 'mixed', seed = 5): Made {
  const r = dice(seed), pick = <X>(l: readonly X[]): X => l[Math.floor(r() * l.length)]!;
  const list = Array.from({ length: projects }, (_, i) => names[i % names.length]! + (i >= names.length ? ` ${1 + Math.floor(i / names.length)}` : ''));
  // Some projects are much larger than others.
  const weight = list.map((_, i) => 0.3 + r() * (i % 4 === 0 ? 3 : 1)), sum = weight.reduce((a, b) => a + b, 0);
  const all: { key: string; project: string | null; prefix: string; view: AgentView }[] = [], taskList: { project: string; prefix: string; name: string; createdAt: number }[] = [];
  const mood = (): Mood => {
    const n = r();
    if (kind === 'rest') return n < 0.7 ? 'idle' : n < 0.85 ? 'done' : 'off';
    if (kind === 'one') return n < 0.55 ? 'work' : n < 0.8 ? 'idle' : n < 0.9 ? 'good' : 'done';
    return n < 0.06 ? 'need' : n < 0.52 ? 'work' : n < 0.66 ? 'good' : n < 0.8 ? 'idle' : n < 0.84 ? 'fail' : n < 0.89 ? 'off' : n < 0.95 ? 'planned' : 'done';
  };
  const add = (project: string | null, prefix: string, role: AgentView['role'], number: number) => {
    const harness = pick(['claude', 'claude', 'claude', 'codex', 'codex', 'gemini', 'opencode']), m = role === 'worker' ? mood() : r() < 0.5 && kind !== 'rest' ? 'work' : 'idle', key = `${project ?? '*'}/${prefix}-${number}/${role}`, total = 3 + Math.floor(r() * 6);
    const needs = m === 'need' ? pick(['permission', 'permission', 'question'] as const) : m === 'fail' ? 'error' as const : m === 'planned' && r() < 0.4 ? 'start' as const : null;
    all.push({ key, project, prefix, view: {
      key, code: role === 'worker' ? `${prefix}-${String(number).padStart(2, '0')}` : role === 'manager' ? 'Orchestrator' : 'Guide', name: role === 'worker' ? pick(jobs) : role === 'manager' ? `Leads ${project ?? 'everything'}` : `Knows ${project ?? 'everything'}`,
      harness, harnessName: { claude: 'Claude', codex: 'Codex', gemini: 'Gemini CLI', opencode: 'OpenCode' }[harness]! + (r() < 0.2 ? ' (account2)' : ''), model: pick(models[harness]!), role, goal: pick(jobs), line: pick(said),
      mood: m, status: needs === 'question' ? 'Has a question' : words[m], doing: m === 'work' ? pick(doings) : null, needs, progress: r() < 0.6 ? { done: m === 'done' || m === 'good' ? total : Math.floor(r() * total), total } : null,
    } });
  };
  add(null, '', 'manager', 1);
  add(null, '', 'guide', 1);
  list.forEach((project, i) => {
    let left = Math.max(1, Math.round((weight[i]! / sum) * (agents - 2)));
    if (left > 3) { add(project, '', 'manager', 1); left--; }
    if (left > 8) { add(project, '', 'guide', 1); left--; }
    const many = Math.min(tasks.length, Math.max(1, Math.round(left / (4 + r() * 4)))), first = Math.floor(r() * tasks.length), own = Array.from({ length: many }, (_, k) => tasks[(first + k) % tasks.length]!), numbers = own.map(() => 0);
    own.forEach(([prefix, name], k) => taskList.push({ project, prefix: prefix!, name: name!, createdAt: i * 100 + k }));
    for (let k = 0; k < left; k++) { const t = r() < 0.4 ? 0 : k % many; add(project, own[t]![0]!, 'worker', ++numbers[t]!); }
  });
  if (kind === 'one') { const w = all.filter((a) => a.view.role === 'worker'), one = w[Math.floor(w.length * 0.61)]!; Object.assign(one.view, { mood: 'need', needs: 'permission', status: words.need, doing: null, line: 'Wants to run: rm -rf build' }); }
  const config = allocate(emptyConfig(`lab ${seed}`), {
    projects: list.map((name, i) => ({ name, createdAt: i * 100 })), tasks: taskList,
    agents: all.map((a, i) => ({ key: a.key, project: a.project, prefix: a.prefix, createdAt: i, done: a.view.mood === 'done' })),
  });
  const agentsNow = new Map(all.map((a) => [a.key, a.view]));
  return { config, world: generate(config), scene: { agents: agentsNow, places: places(all, taskList, list) }, projects: list };
}

const about = ['Every payment twice? Never again', 'Faster on old phones', 'So that a new colleague can begin on the first day', 'Before the contract ends in March', 'What 14 people asked for'];
function places(all: { key: string; project: string | null; prefix: string; view: AgentView }[], tasks: { project: string; prefix: string; name: string }[], projects: string[]): Map<string, PlaceView> {
  const out = new Map<string, PlaceView>(), place = (id: string, name: string, objective: string, who: typeof all) => {
    const counts: Counts = {};
    for (const { view: { mood } } of who) counts[mood] = (counts[mood] ?? 0) + 1;
    out.set(id, { id, name, objective, active: who.filter((a) => a.view.mood === 'work').slice(0, 3).map((a) => a.view.line), counts, progress: who.length ? { done: (counts.done ?? 0) + (counts.good ?? 0), total: who.length } : null, issues: who.filter((a) => a.view.needs).map((a) => ({ agent: a.key, text: a.view.status })) });
  };
  projects.forEach((p, i) => place(buildingId(p), p, about[i % about.length]!, all.filter((a) => a.project === p)));
  place(headquarters, 'Headquarters', 'All projects', all.filter((a) => a.project === null));
  for (const p of [null, ...projects]) place(officeId(p), 'Office', '', all.filter((a) => a.project === p && !a.prefix));
  tasks.forEach((t, i) => place(roomId(t.project, t.prefix), t.name, about[(i * 3) % about.length]!, all.filter((a) => a.project === t.project && a.prefix === t.prefix)));
  return out;
}

/** A few agents do something else. All that did not change stays the same object, as on the real page. */
export function change(scene: Scene, many: number, r: () => number): { scene: Scene; changed: { key: string; mood: Mood }[] } {
  const agents = new Map(scene.agents), keys = [...agents.keys()], changed: { key: string; mood: Mood }[] = [];
  for (let i = 0; i < many; i++) {
    const a = agents.get(keys[Math.floor(r() * keys.length)]!)!;
    if (a.role !== 'worker' || a.mood === 'planned' || a.mood === 'done') continue;
    const n = r(), mood: Mood = n < 0.7 ? 'work' : n < 0.82 ? 'good' : n < 0.9 ? 'idle' : n < 0.96 ? 'need' : 'fail';
    agents.set(a.key, { ...a, mood, status: words[mood], doing: mood === 'work' ? doings[Math.floor(r() * doings.length)]! : null, needs: mood === 'need' ? 'permission' : mood === 'fail' ? 'error' : null, line: said[Math.floor(r() * said.length)]! });
    if (mood !== a.mood) changed.push({ key: a.key, mood });
  }
  return { scene: { agents, places: scene.places }, changed };
}
