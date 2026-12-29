// The campus as a file: out of this app, and into it. In words in docs/campus-format.md.
//
// On the way out, what is private must not get into it. On the way in, it is data from a stranger: every
// field is looked at and copied by itself, what does not fit is refused, and nothing in it can start an
// agent, give a permission or name a folder.
import { randomUUID } from 'node:crypto';
import { knownAgents } from '@acc/adapter-acp';
import {
  buildingId, configFormat, farthest, fileFormat, fileVersion, castle, hues, maxName, plotDistance, sizes, theMap, townId, settle, wellFormed, type BuildingPlace, type CampusCheck, type CampusConfig, type CampusExport, type CampusExportOptions, type CampusFile, type CampusLevel, type CampusMap, type CampusRecord,
  type DeskPlace, type FileAgent, type FileBuilding, type FileMessage, type FileProject, type FileTown, type FileTask, type TownPlace,
} from '@acc/campus/world';
import { NotPossible, readFiles, readPassed, readSigned, type HistoryItem, type Session } from '@acc/core';
import { asRead, asSeen } from './alike.ts';
import { projectSubject, type AgentBrief, type Brief, type ProjectBrief } from './briefs.ts';
import { atWork, circles, firstLine, taskKey } from './chain.ts';
import type { Hub } from './hub.ts';
import { badName } from './projects.ts';
import { cleaner, owner, type Found, type Private } from './secrets.ts';
import type { Link, Planned } from './store.ts';
import { begin, visible } from './unseen.ts';

/** In bytes. What a page can send at once is 4 MB, so a whole file has to stay below that. */
export const limits = { prompt: 20_000, prompts: 900_000, agent: 40_000, all: 1_800_000, file: 3_900_000 };
/** Far more than anybody has on one dashboard, and little enough to be checked and brought in within a moment. */
export const most = { projects: 100, tasks: 1000, towns: 100, buildings: 1101, agents: 3000, links: 6000, messages: 5000 };
/** Of names that come from elsewhere, such as those of tasks and agents. */
const longName = 200;
const noProject = 'No project';

const bytes = (s: string) => Buffer.byteLength(s);
const cut = (s: string, max: number) => (bytes(s) <= max ? s : `${visible(Buffer.from(s).subarray(0, max - 14).toString().replace(/\uFFFD+$/, '')).text}\n[shortened]`);
const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const some = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** The keys of each object in the order of the alphabet, so that the same content is the same text. */
export function tidy<T>(x: T): T {
  if (Array.isArray(x)) return x.map(tidy) as T;
  if (!x || typeof x !== 'object') return x;
  return Object.fromEntries(Object.entries(x).filter(([, v]) => v !== undefined).sort(([a], [b]) => byText(a, b)).map(([k, v]) => [k, tidy(v)])) as T;
}

/** Every adapter here by its kind and a number, such as `claude#2`. The names of accounts stay here. */
function kinds(hub: Hub): Map<string, string> {
  const count = new Map<string, number>();
  return new Map(hub.providers().map(({ id, provider }) => {
    const known = provider !== 'acp' ? provider : knownAgents.some((a) => a.id === id) ? id : 'other', kind = /^[a-z][a-z0-9-]*$/.test(known) ? known : 'other', n = (count.get(kind) ?? 0) + 1;
    count.set(kind, n);
    return [id, n > 1 ? `${kind}#${n}` : kind];
  }));
}

// --- out --------------------------------------------------------------------

/** `given`: whose names and folders must not get out, instead of those of the user. Only for tests. */
export async function exportCampus(hub: Hub, { level, projects: wanted, keepNames = false }: CampusExportOptions, given?: Private): Promise<CampusExport> {
  const who = given ?? await owner();
  hub.campus.look();
  const { config } = hub.campus, kind = kinds(hub), found: Found = new Map(), left: string[] = [], full = level !== 'blueprint';
  const shown = (project: string) => project || noProject;
  for (const p of wanted ?? []) if (!config.towns.some((t) => shown(t.project) === shown(p))) throw new NotPossible(`There is no project “${p}” on the campus.`);
  const selected = config.towns.filter((t) => !wanted || wanted.some((p) => shown(p) === shown(t.project)));
  const towns = selected.filter((t) => !t.hidden && !t.closed);
  const names = towns.map((t) => t.project).sort(byText), projectsByTown = new Map(towns.map((t) => [t.id, t.project]));
  const buildings = config.buildings.filter((b) => !b.closed && !b.hidden && (b.id === castle || projectsByTown.has(b.town)));
  const living = new Map(buildings.map((b) => [b.id, b]));
  const hidden = selected.filter((t) => t.hidden).length, closed = selected.filter((t) => t.closed && !t.hidden).length;
  const away = config.buildings.filter((b) => b.hidden && !b.closed && projectsByTown.has(b.town)).length;
  const finished = config.buildings.filter((b) => b.closed && b.prefix && selected.some((t) => t.id === b.town)).length;
  if (hidden) left.push(`${some(hidden, 'hidden project')} and everything in ${hidden === 1 ? 'it' : 'them'}.`);
  if (away) left.push(`${some(away, 'hidden task')} and everybody in ${away === 1 ? 'it' : 'them'}.`);
  if (closed) left.push(`${some(closed, 'closed project')}.`);
  if (finished) left.push(`${some(finished, 'closed task')}.`);

  // Two names can look the same once they are clean, and each thing in the file needs one of its own.
  const apart = (used: Set<string>, name: string) => {
    let own = name === '*' ? 'Project' : name;
    for (let n = 2; used.has(asRead(own)); n++) own = `${name} ${n}`;
    used.add(asRead(own));
    return own;
  };

  // Where projects are, by every path under which an agent may have known them.
  // Of a project that is not in the file, not even the name gets out this way.
  const words = [...kind].filter(([id, k]) => id !== k), titled = (clean: (s: string) => string) => (s: string, max = longName) => begin(clean(s).replace(/\s+/g, ' ').trim(), max).trim() || 'Untitled';
  // The names first: what stands for a folder has the name that the project has in the file, and that is a clean one.
  const usedNames = new Set<string>(), naming = titled(cleaner({ ...who, words }, found)), called = new Map(names.map((p) => [p, apart(usedNames, naming(shown(p), longName - 5))]));
  const place = (project: string) => (names.includes(project) ? `{project:${called.get(project)!}}` : '{folder}'), folders = new Map<string, string>();
  for (const s of hub.sessions.values()) if (s.cwd && s.directs === null) folders.set(s.cwd, place(s.project));
  for (const p of hub.chain.planned.values()) if (p.cwd) folders.set(p.cwd, place(p.project));
  for (const p of hub.projects.values()) folders.set(p.folder, place(p.name));
  const clean = cleaner({ ...who, folders, words }, found), title = titled(clean);

  const projects = names.map((name): FileProject => {
    const brief = level === 'snapshot' ? hub.briefs.get(projectSubject(name))?.body as ProjectBrief | undefined : undefined;
    const tasks = [...hub.tasks.values()].filter((t) => t.project === name && t.prefix && living.has(buildingId(name, t.prefix))).sort((a, b) => byText(a.prefix, b.prefix));
    const used = new Set<string>(), as = called.get(name)!;
    return { name: as, folder: `{project:${as}}`, tasks: tasks.map((t): FileTask => ({ prefix: t.prefix, name: apart(used, title(t.name, longName - 5)), ...(t.about ? { about: cut(clean(t.about), limits.prompt) } : {}) })), ...(brief ? { summary: { headline: clean(brief.headline), status: clean(brief.status) } } : {}) };
  });

  // Include standing workers too. A missing desk is meaningful in a full building.
  const ids = new Map<string, string>(), agents: { a: FileAgent; key: string | null }[] = [], sits = new Map<string, FileBuilding['desks']>(), number = new Map<string, number>();
  const seated = new Set(config.desks.map((d) => d.agent)), standing: DeskPlace[] = [];
  for (const a of hub.campus.entities().agents) if (!seated.has(a.key)) {
    standing.push({ building: a.project === null ? castle : buildingId(a.project, a.prefix), agent: a.key, spot: -1 });
  }
  for (const d of [...config.desks, ...standing]) {
    const b = living.get(d.building);
    if (!b) continue;
    const s = d.agent === null ? undefined : hub.sessions.get(d.agent), p = d.agent === null ? undefined : hub.chain.planned.get(d.agent), x = s ?? p;
    if (!x && !d.kept) continue;
    const main = b.id === castle, at = main ? '' : called.get(projectsByTown.get(b.town)!)!, office = !b.prefix;
    const role = d.kept?.role ?? (!office ? 'worker' : s?.chat ? 'guide' : 'manager'), nth = office ? (number.get(`${b.id}${role}`) ?? 0) + 1 : x!.number;
    if (office) number.set(`${b.id}${role}`, nth);
    const id = `${main ? '*' : at}/${office ? `${role}-${nth}` : hub.codeOf(x!)}`, name = d.kept?.name || x?.name || '';
    const agent: FileAgent = { id, project: at, task: b.prefix, number: nth, role, agent: d.kept?.agent ?? kind.get(x!.adapterId) ?? 'other', ...(keepNames && name ? { name: title(name), ...(x?.standIn ? { standIn: true as const } : {}) } : {}) };
    if (d.agent !== null) ids.set(d.agent, id);
    agents.push({ a: agent, key: office ? null : d.agent });
    if (d.spot >= 0) sits.set(b.id, [...(sits.get(b.id) ?? []), { at: d.spot, agent: id }]);
  }
  if (!keepNames && agents.length) left.push('The names of agents, which are often the beginning of a prompt. They are called by their codes.');
  const without = [...hub.sessions.values()].filter((s) => s.directs === null && s.taskState === 'done' && names.includes(s.project) && !ids.has(s.key) && s.origin === 'app').length;
  if (without) left.push(`${some(without, 'agent that is', 'agents that are')} done and gave up ${without === 1 ? 'its' : 'their'} desk.`);

  if (full) {
    const links = [...hub.links.values()].filter((l) => l.kind === 'then'), budget = { prompts: limits.prompts, talk: limits.all };
    const end = (key: string): string | undefined => {
      const [, project, name] = /^task:([^\n]*)\n([\s\S]+)$/.exec(key) ?? [], t = name === undefined ? undefined : hub.tasks.get(`${project}\n${name}`);
      return t ? living.has(buildingId(t.project, t.prefix)) ? `task:${called.get(t.project)!}/${t.prefix}` : undefined : ids.get(key);
    };
    let short = 0, unread = 0, lead = 0;
    // One after the other: each may read a long file.
    for (const { a, key } of agents) {
      if (!key) { lead++; continue; }
      const s = hub.sessions.get(key), p = hub.chain.planned.get(key), after = links.filter((l) => l.to === key).flatMap((l) => end(l.from) ?? []).sort(byText);
      const items = s ? await hub.history(key, 5000).catch(() => []) : [], first = items.find((i) => i.role === 'user' && said(i) && !said(i).startsWith('/'));
      if (s && !items.length && s.prompt) unread++;
      const prompt = clean(p ? p.prompt : first ? said(first) : s?.prompt ?? ''), room = Math.max(0, Math.min(limits.prompt, budget.prompts)), kept = room > 100 ? cut(prompt, room) : '';
      if (kept !== prompt) short++;
      budget.prompts -= bytes(kept);
      const model = p?.model ?? s?.model, approvals = p ? p.approvals : s?.approvals === 'user' ? 'ask' : s?.approvals === 'automatic' ? 'automatic' : 'native', tools = toolsIn(items);
      Object.assign(a, { ...(kept ? { prompt: kept } : {}), ...(model ? { model: clean(model) } : {}), ...(approvals !== 'native' ? { approvals } : {}), ...(after.length ? { after } : {}), ...(p ? { starts: p.starts, passOn: p.passOn } : {}), ...(tools.length ? { tools: tools.map(clean) } : {}) });
      if (level !== 'snapshot') continue;
      const brief = hub.briefs.get(key) as Brief<AgentBrief> | undefined, talk: FileMessage[] = [];
      Object.assign(a, { state: stateOf(s), ...(s?.plan.length ? { progress: s.plan.map((x) => ({ text: clean(x.text), state: x.state === 'todo' ? 'open' : x.state })) } : {}), ...(brief ? { summary: { goal: clean(brief.body.goal), progress: clean(brief.body.progress), next: clean(brief.body.next) } } : {}) });
      // The latest say most about how things stand, so if it is too much, the oldest go.
      let free = Math.min(limits.agent, budget.talk), lost = 0;
      for (const i of items.toReversed()) {
        // Of a tool only what it was asked, not what came back: that is where whole files are.
        const text = clean(i.role === 'tool' ? i.text : said(i)), size = bytes(text);
        if (!text) continue;
        if (lost || size > free) { lost++; continue; }
        free -= size;
        budget.talk -= size;
        talk.unshift({ role: i.role, text });
      }
      if (lost) short++;
      if (talk.length) a.conversation = talk;
    }
    if (lead) left.push(`What ${some(lead, 'orchestrator')} and conversations about a project were told and said.`);
    if (unread) left.push(`The conversations of ${some(unread, 'agent')}, which the provider does not have any more. Of ${unread === 1 ? 'its prompt' : 'their prompts'} there is only the beginning.`);
    if (short) left.push(`Parts of what ${some(short, 'agent')} said or ${short === 1 ? 'was' : 'were'} told, because it was too long.`);
    if (level === 'snapshot' && agents.some((x) => x.a.conversation?.some((m) => m.role === 'tool'))) left.push('What tools gave back, such as the content of files.');
  }

  const file: CampusFile = {
    format: fileFormat, version: fileVersion, level, seed: title(config.seed, 60), ...(level === 'snapshot' ? { limits: { agent: limits.agent, all: limits.all } } : {}), projects,
    towns: towns.map((t): FileTown => ({
      project: called.get(t.project)!, plot: { ...t.plot! }, dice: t.dice, style: t.style, hue: t.hue, landmark: t.landmark, scenery: t.scenery, ...(t.label ? { label: title(t.label, maxName) } : {}),
    })),
    buildings: buildings.map((b): FileBuilding => ({
      project: b.id === castle ? '*' : called.get(projectsByTown.get(b.town)!)!, task: b.prefix, plot: { ...b.plot! }, dice: b.dice,
      style: b.style, hue: b.hue, size: b.size, motif: b.motif, ...(b.label ? { label: title(b.label, maxName) } : {}), desks: sits.get(b.id) ?? [],
    })),
    agents: agents.map((x) => x.a).sort((x, y) => byText(x.id, y.id)),
  };
  const [much] = tooMuch(file);
  if (much) throw new NotPossible(`This is too much for one file. ${much} Export fewer projects at once.`);
  // Every text goes through `clean` on its way here. This is for the day when somebody forgets one.
  const text = JSON.stringify(file);
  if (who.home && who.home.length > 1 && text.includes(who.home)) throw new NotPossible('The file would have had something private in it, so it was not made. This is a mistake in the app.');
  if (bytes(text) > limits.file) throw new NotPossible('This is too much for one file. Export fewer projects at once, or without the conversations.');
  const secrets = found.get('secret') ?? 0, unseen = found.get('unseen') ?? 0, people = found.get('person') ?? 0, places = found.get('folder') ?? 0;
  if (secrets) left.unshift(`${some(secrets, 'key, token or password was', 'keys, tokens or passwords were')} masked. Look through the file for others before you share it.`);
  if (unseen) left.push(`${some(unseen, 'character that does', 'characters that do')} not show. An agent would have read ${unseen === 1 ? 'it' : 'them'} all the same.`);
  if (people) left.push(`${some(people, 'name or address of you or this computer was', 'names and addresses of people and this computer were')} masked.`);
  if (places) left.push(`${some(places, 'folder')} on this computer ${places === 1 ? 'was' : 'were'} replaced by a name such as {project:shop}.`);
  return { file: tidy(file), left };
}
/** Without the marks that say who sent it, and what others passed on: that is with them. */
const said = (i: HistoryItem) => (i.role === 'user' ? readFiles(readPassed(readSigned(i.text).text).text).text : i.text).trim();
function stateOf(s: Session | undefined): NonNullable<FileAgent['state']> {
  if (!s) return 'planned';
  if (s.taskState === 'done' && !atWork(s)) return 'done';
  if (s.connection === 'live' && s.execution !== 'idle' && s.execution !== 'unknown') return s.execution === 'working' ? 'working' : s.execution === 'failed' ? 'failed' : 'waiting';
  return s.taskState === 'needs_review' ? 'finished' : 'idle';
}
/** The names at the beginning of what tools were asked, as in `Bash: npm test`. */
const toolsIn = (items: HistoryItem[]) => [...new Set(items.flatMap((i) => (i.role === 'tool' ? /^([A-Za-z][\w-]{1,80})(?=:\s)|^(mcp__[\w-]{1,80})/.exec(i.text)?.[0] ?? [] : [])))].sort(byText).slice(0, 100);

// --- what is in one ---------------------------------------------------------

/** Reads one value after the other and notes what is wrong. */
class Reader {
  problems: string[] = [];
  /** How many characters that nobody sees were taken out, and from how many texts. */
  hidden = 0;
  from = 0;
  wrong(what: string) {
    if (this.problems.length < 20 && !this.problems.includes(what)) this.problems.push(what);
  }
  object(v: unknown, at: string): Record<string, unknown> {
    if (v && typeof v === 'object' && !Array.isArray(v)) return v as Record<string, unknown>;
    this.wrong(`${at} is not what it should be.`);
    return {};
  }
  list<T>(v: unknown, at: string, max: number, each: (x: unknown, at: string) => T): T[] {
    if (!Array.isArray(v)) return this.wrong(`${at} must be a list.`), [];
    if (v.length > max) return this.wrong(`${at} has ${v.length} entries. ${max} is the most.`), [];
    return v.map((x, i) => each(x, `${at} ${i + 1}`));
  }
  /** One line without anything in it that does not show, or that would turn around how it reads. */
  name(v: unknown, at: string, max = longName, empty = false): string {
    if (typeof v !== 'string') return this.wrong(`${at} must be text.`), '';
    if (!empty && !v.trim()) this.wrong(`${at} is empty.`);
    if (v.length > max) this.wrong(`${at} is too long.`);
    if (!v.isWellFormed()) this.wrong(`${at} has half a character in it.`);
    if (/[\n\t]/.test(v) || visible(v).text !== v) this.wrong(`${at} has characters in it that do not show.`);
    return v.slice(0, max);
  }
  /** Several lines. What does not show is taken out. */
  text(v: unknown, at: string, max: number): string {
    if (typeof v !== 'string') return this.wrong(`${at} must be text.`), '';
    if (bytes(v) > max) this.wrong(`${at} is too long.`);
    if (!v.isWellFormed()) this.wrong(`${at} has half a character in it.`);
    const { text, hidden } = visible(v);
    this.hidden += hidden;
    this.from += Number(hidden > 0);
    // Hundreds of empty lines are nothing that people write. They push what follows out of sight, and are slow to search.
    return text.replace(/\n{11,}/g, '\n'.repeat(10));
  }
  whole(v: unknown, at: string, min: number, max: number): number {
    if (typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max) return v;
    this.wrong(`${at} must be a whole number from ${min} to ${max}.`);
    return min;
  }
  oneOf<T extends string>(v: unknown, at: string, all: readonly T[]): T {
    if (all.includes(v as T)) return v as T;
    this.wrong(`${at} must be one of: ${all.join(', ')}.`);
    return all[0]!;
  }
  /** From an open list: one that is not known here looks plain, but is no mistake. `constructor` is something that every object in JavaScript has, so looking it up in a list would find that. */
  word(v: unknown, at: string): string {
    if (typeof v === 'string' && /^[a-z][a-z0-9-]{0,40}$/.test(v) && !(v in {})) return v;
    this.wrong(`${at} is not a word that can stand there.`);
    return 'plain';
  }
  yes(v: unknown, at: string): boolean {
    if (v !== undefined && typeof v !== 'boolean') this.wrong(`${at} must be true or false.`);
    return v === true;
  }
}
const prefixes = /^[A-Z][A-Z0-9]{0,5}$/;
const agentKinds = /^[a-z][a-z0-9-]{0,40}(#[1-9]\d?)?$/;

/** Copies what belongs in a file, field by field, and says what is wrong with the rest. What it does not know it leaves out. */
export function readFile(given: unknown): { file: CampusFile; problems: string[]; hidden: { characters: number; texts: number } } {
  const r = new Reader(), none: CampusFile = { format: fileFormat, version: fileVersion, level: 'blueprint', seed: '', projects: [], towns: [], buildings: [], agents: [] };
  const fail = (why: string) => ({ file: none, problems: [why], hidden: { characters: 0, texts: 0 } });
  const f = given as Record<string, unknown> | null;
  if (!f || typeof f !== 'object' || f.format !== fileFormat) return fail('This is not the file of a campus.');
  if (typeof f.version !== 'number' || !Number.isInteger(f.version) || f.version < 1) return fail('This file does not say its version.');
  if (f.version === 1) return fail('Version 1 campus files use rooms. This app needs a version 2 file with towns.');
  if (f.version > fileVersion) return fail('This file was made by a newer version of this app.');
  if (bytes(JSON.stringify(f)) > limits.file + 100_000) return fail('This file is too large.');
  const level = r.oneOf<CampusLevel>(f.level, 'The level', ['blueprint', 'template', 'snapshot']), full = level !== 'blueprint';

  const projects = r.list(f.projects, 'Project', most.projects, (x, at): FileProject => {
    const p = r.object(x, at), name = r.name(p.name, `The name of ${at.toLowerCase()}`), about = p.summary === undefined ? undefined : r.object(p.summary, `The summary of ${name}`);
    if (name === '*') r.wrong('A project cannot be called “*”.');
    return {
      name, folder: `{project:${name}}`, tasks: r.list(p.tasks, `Task of ${name}`, most.tasks, (y, at): FileTask => {
        const t = r.object(y, at), prefix = typeof t.prefix === 'string' && prefixes.test(t.prefix) ? t.prefix : (r.wrong(`${at} has no prefix such as UTG.`), 'X');
        return { prefix, name: r.name(t.name, `The name of ${at.toLowerCase()}`), ...(t.about === undefined ? {} : { about: r.text(t.about, `What ${at.toLowerCase()} is about`, limits.prompt + 100) }) };
      }),
      ...(about ? { summary: { headline: r.text(about.headline, 'A headline', 5000), status: r.text(about.status, 'A summary', 20_000) } } : {}),
    };
  });
  const total = projects.reduce((n, p) => n + p.tasks.length, 0);
  if (total > most.tasks) return fail(`It has ${total} tasks, and ${most.tasks} is the most for one file. Leave out some projects.`);
  const place = (b: Record<string, unknown>, at: string) => {
    const plot = r.object(b.plot, `The plot of ${at.toLowerCase()}`);
    return {
      project: r.name(b.project, `The project of ${at.toLowerCase()}`),
      plot: { col: r.whole(plot.col, 'A column', -farthest, farthest), row: r.whole(plot.row, 'A row', -2 * farthest, 2 * farthest) },
      dice: r.whole(b.dice, 'The dice', 0, 2 ** 32 - 1), style: r.word(b.style, 'A style'), hue: r.whole(b.hue, 'A colour', 0, hues - 1),
      ...(b.label === undefined ? {} : { label: r.name(b.label, 'The name on a sign', maxName) }),
    };
  };
  const towns = r.list(f.towns, 'Town', most.towns, (x, at): FileTown => {
    const t = r.object(x, at);
    return { ...place(t, at), landmark: r.word(t.landmark, 'A landmark'), scenery: r.word(t.scenery, 'A scenery') };
  });
  const buildings = r.list(f.buildings, 'Building', most.buildings, (x, at): FileBuilding => {
    const b = r.object(x, at);
    if (b.task !== '' && !(typeof b.task === 'string' && prefixes.test(b.task))) r.wrong(`${at} has no task.`);
    return {
      ...place(b, at), task: typeof b.task === 'string' ? b.task : '', size: r.whole(b.size, 'A building size', 0, sizes.length - 1), motif: r.word(b.motif, 'The kind of a room'),
      desks: r.list(b.desks, `Desk of ${at.toLowerCase()}`, sizes.at(-1)!, (z, at) => {
        const d = r.object(z, at);
        return { at: r.whole(d.at, `The place of ${at.toLowerCase()}`, 0, 9999), agent: r.name(d.agent, `Who sits at ${at.toLowerCase()}`, 2 * longName) };
      }),
    };
  });
  const agents = r.list(f.agents, 'Agent', most.agents, (x, at): FileAgent => {
    const a = r.object(x, at), id = r.name(a.id, `The id of ${at.toLowerCase()}`, 2 * longName), role = r.oneOf(a.role, `The role of ${id}`, ['worker', 'manager', 'guide']);
    const agent = typeof a.agent === 'string' && agentKinds.test(a.agent) ? a.agent : (r.wrong(`${id} does not say what kind of agent it is, such as claude.`), 'other'), short = (v: unknown, what: string) => r.text(v, `${what} of ${id}`, 5000);
    const has = <T>(k: string, allowed: boolean, read: (v: unknown) => T) => (allowed && a[k] !== undefined ? { [k]: read(a[k]) } : {});
    return {
      id, project: r.name(a.project, `The project of ${id}`, longName, true), task: r.name(a.task, `The task of ${id}`, 6, true), number: r.whole(a.number, `The number of ${id}`, 1, 99_999), role, agent,
      ...has('name', true, (v) => r.name(v, `The name of ${id}`)), ...(r.yes(a.standIn, '“standIn”') ? { standIn: true } : {}),
      ...has('prompt', full, (v) => r.text(v, `The prompt of ${id}`, limits.prompt + 100)),
      ...has('model', full, (v) => { if (typeof v === 'string' && /^[\w.:/[\]{}@ -]{1,120}$/.test(v)) return v; r.wrong(`The model of ${id} is not a name.`); return ''; }),
      ...has('approvals', full, (v) => r.oneOf(v, `“approvals” of ${id}`, ['native', 'ask', 'automatic'])), ...has('starts', full, (v) => r.oneOf(v, `“starts” of ${id}`, ['itself', 'ok', 'agent'])),
      ...has('passOn', full, (v) => r.yes(v, '“passOn”')), ...has('after', full, (v) => r.list(v, `What ${id} comes after`, 200, (y, at) => r.name(y, at, 2 * longName + 5))), ...has('tools', full, (v) => r.list(v, `Tool of ${id}`, 100, (y, at) => r.name(y, at))),
      ...has('state', level === 'snapshot', (v) => r.oneOf(v, `The state of ${id}`, ['planned', 'working', 'waiting', 'finished', 'failed', 'idle', 'done'])),
      ...has('progress', level === 'snapshot', (v) => r.list(v, `Step of ${id}`, 500, (y, at) => { const s = r.object(y, at); return { text: short(s.text, 'A step'), state: r.oneOf(s.state, `The state of ${at.toLowerCase()}`, ['open', 'doing', 'done']) }; })),
      ...has('summary', level === 'snapshot', (v) => { const s = r.object(v, `The summary of ${id}`); return { goal: short(s.goal, 'The goal'), progress: short(s.progress, 'The progress'), next: short(s.next, 'The next step') }; }),
      ...has('conversation', level === 'snapshot', (v) => r.list(v, `Message of ${id}`, most.messages, (y, at): FileMessage => { const m = r.object(y, at); return { role: r.oneOf(m.role, `The sender of ${at.toLowerCase()}`, ['user', 'agent', 'tool']), text: r.text(m.text, at, limits.agent + 100) }; })),
    };
  });
  const file: CampusFile = { format: fileFormat, version: fileVersion, level, seed: r.name(f.seed, 'The seed', 60), projects, towns, buildings, agents };
  for (const why of tooMuch(file)) r.wrong(`${why} Leave out some projects.`);
  if (!r.problems.length) fitting(file, r);
  return { file, problems: r.problems, hidden: { characters: r.hidden, texts: r.from } };
}

/** What there is more of than one file can have, in sentences. Of projects, buildings and agents there is one list each, but the rest is spread over many. */
function tooMuch({ projects, towns, buildings, agents }: CampusFile): string[] {
  const n = { projects: projects.length, tasks: projects.reduce((n, p) => n + p.tasks.length, 0), towns: towns.length, buildings: buildings.length, agents: agents.length, links: agents.reduce((n, a) => n + (a.after?.length ?? 0), 0) };
  const called = { projects: 'projects', tasks: 'tasks', towns: 'towns', buildings: 'buildings', agents: 'agents', links: 'links between agents' };
  return (Object.keys(n) as (keyof typeof n)[]).filter((k) => n[k] > most[k]).map((k) => `It has ${n[k]} ${called[k]}, and ${most[k]} is the most for one file.`);
}

/** Whether what it says fits together: everybody in one place that is there, and nobody in the same one. */
function fitting({ projects, towns, buildings, agents }: CampusFile, r: Reader) {
  const twice = <T>(all: T[], key: (x: T) => string, what: (x: T) => string) => { const seen = new Set<string>(); for (const x of all) { if (seen.has(key(x))) r.wrong(`${what(x)} is there twice.`); seen.add(key(x)); } return seen; };
  const names = twice(projects, (p) => p.name, (p) => `The project “${p.name}”`), living = twice(towns, (t) => t.project, (t) => `The town of “${t.project}”`);
  twice(projects.flatMap((p) => p.tasks.map((t) => ({ p, t }))), ({ p, t }) => `${p.name}\n${t.prefix}`, ({ p, t }) => `The task ${t.prefix} of “${p.name}”`);
  twice(projects.flatMap((p) => p.tasks.map((t) => ({ p, t }))), ({ p, t }) => `${p.name}\n${asRead(t.name)}`, ({ p, t }) => `The task “${t.name}” of “${p.name}”`);
  const work = new Set(projects.flatMap((p) => p.tasks.map((t) => `${p.name}\n${t.prefix}`)));
  const built = twice(buildings, (b) => b.project === '*' && !b.task ? castle : buildingId(b.project, b.task), (b) => `The building of “${b.project}” for ${b.task || 'the hall'}`);
  const stands = new Map<string, string>();
  for (const { project, plot } of towns) {
    const other = stands.get(`${plot.col},${plot.row}`);
    if (other !== undefined) r.wrong(`The towns of “${other}” and “${project}” stand on the same plot.`);
    stands.set(`${plot.col},${plot.row}`, project);
    if (!names.has(project)) r.wrong(`The town of “${project}” has no project.`);
    if (plotDistance(plot) > farthest) r.wrong(`The town of “${project}” stands too far out.`);
  }
  if (!built.has(castle)) r.wrong('The castle is missing.');
  for (const p of projects) {
    if (!living.has(p.name)) r.wrong(`The town of “${p.name}” is missing.`);
    if (!built.has(buildingId(p.name, ''))) r.wrong(`The town hall of “${p.name}” is missing.`);
    for (const t of p.tasks) if (!built.has(buildingId(p.name, t.prefix))) r.wrong(`The task ${t.prefix} of “${p.name}” has no building.`);
  }
  const byId = new Map(agents.map((a) => [a.id, a])), seated = new Set<string>();
  twice(agents, (a) => a.id, (a) => `The agent ${a.id}`);
  twice(agents.filter((a) => a.role === 'worker'), (a) => `${a.project}\n${a.task}\n${a.number}`, (a) => `The number of ${a.id}`);
  for (const a of agents) {
    if (a.role === 'worker' ? !work.has(`${a.project}\n${a.task}`) : a.task || (a.project && !names.has(a.project))) r.wrong(`${a.id} has no task or project that is in the file.`);
    for (const from of a.after ?? []) if (!byId.has(from) && !(from.startsWith('task:') && work.has(from.slice(5).replace(/\/(?=[^/]*$)/, '\n')))) r.wrong(`${a.id} comes after ${from}, which is not in the file.`);
  }
  for (const b of buildings) {
    const main = b.project === '*';
    if (plotDistance(b.plot) > farthest) r.wrong(`The building of “${b.project}” stands too far out.`);
    if (!main && !names.has(b.project)) r.wrong(`The building of “${b.project}” has no project.`);
    if (b.task && !work.has(`${b.project}\n${b.task}`)) r.wrong(`“${b.project}” does not have the task ${b.task}.`);
    for (const d of b.desks) {
      const a = byId.get(d.agent);
      if (!a || a.task !== b.task || a.project !== (main ? '' : b.project) || (a.role === 'worker') !== !!b.task) r.wrong(`${d.agent} does not belong in the building where it sits.`);
      if (seated.has(d.agent)) r.wrong(`${d.agent} sits at two desks.`);
      seated.add(d.agent);
    }
  }
  if (!r.problems.length) for (const p of wellFormed(toConfig('x', towns, buildings, agents, { project: (n) => n, key: (id) => id }))) r.wrong(p);
}

/** A worker gets a local key. A manager's place is reserved until the user starts one. */
function toConfig(seed: string, places: FileTown[], from: FileBuilding[], agents: FileAgent[], as: { project: (name: string) => string; key: (id: string) => string | null }, taskName: (project: string, prefix: string) => string = (_, p) => p): CampusConfig {
  const byId = new Map(agents.map((a) => [a.id, a])), buildings: BuildingPlace[] = [], desks: DeskPlace[] = [];
  const towns = places.map((t): TownPlace => {
    const project = as.project(t.project);
    return { ...t, project, id: townId(project) };
  });
  for (const { project: source, task: prefix, desks: seats, ...look } of from) {
    const main = source === '*', project = main ? '*' : as.project(source), building = main ? castle : buildingId(project, prefix);
    const name = prefix ? taskName(source, prefix) : main ? 'Castle' : 'Town hall';
    buildings.push({ ...look, id: building, town: main ? theMap : townId(project), prefix, name });
    for (const { at: spot, agent } of seats) {
      const a = byId.get(agent)!, key = as.key(agent);
      desks.push({ building, spot, agent: key, ...(key === null && a.role !== 'worker' ? { kept: { role: a.role, agent: a.agent, name: a.name ?? '' } } : {}) });
    }
  }
  const order = (a: { id: string }, b: { id: string }) => byText(a.id, b.id);
  return { format: configFormat, seed, towns: towns.sort(order), buildings: buildings.sort(order), desks: desks.sort((a, b) => byText(a.building, b.building) || a.spot - b.spot) };
}

// --- in ---------------------------------------------------------------------

/** Every project that is here in any way, by how its name reads and by how it looks. */
function projectsHere(hub: Hub) {
  const all = new Set([...hub.campus.config.towns.map((b) => b.project), ...hub.projects.keys(), ...[...hub.tasks.values(), ...hub.sessions.values(), ...hub.chain.planned.values()].map((x) => x.project)]);
  return { read: new Set([...all].map(asRead)), seen: new Map([...all].map((n) => [asSeen(n), n])) };
}
const taskNames = (file: CampusFile) => { const all = new Map(file.projects.flatMap((p) => p.tasks.map((t) => [`${p.name}\n${t.prefix}`, t.name]))); return (project: string, prefix: string) => all.get(`${project}\n${prefix}`) ?? prefix; };

/** What is in a file, what has to be decided, and what is wrong with it. Changes nothing. */
export function check(hub: Hub, given: unknown): CampusCheck {
  const { file, problems, hidden } = readFile(given);
  if (problems.length) return { problems, level: file.level, projects: [], agents: [], models: [], notes: [], preview: null };
  const here = [...kinds(hub)], well = new Set(hub.providers().filter((p) => p.ok).map((p) => p.id)), workers = file.agents.filter((a) => a.role === 'worker'), notes: string[] = [];
  const count = <T>(all: T[], key: (x: T) => string) => [...Map.groupBy(all, key)].sort(([a], [b]) => byText(a, b));
  const seats = file.agents.length - workers.length, own = workers.filter((a) => a.starts && a.starts !== 'ok').length, free = workers.filter((a) => a.approvals === 'automatic').length, empty = workers.filter((a) => !a.prompt).length, talk = workers.filter((a) => a.conversation?.length).length;
  if (workers.length) notes.push(`${some(workers.length, 'agent')} will arrive as ${workers.length === 1 ? 'a planned card' : 'planned cards'}. Nothing starts until you start it.`);
  if (hidden.characters) notes.push(`${some(hidden.characters, 'character')} that nobody would see ${hidden.characters === 1 ? 'was' : 'were'} taken out of ${some(hidden.texts, 'text')}. That is a way to hide instructions to an agent, so think about where this file comes from.`);
  if (own) notes.push(`${some(own, 'card')} would start by ${own === 1 ? 'itself' : 'themselves'} when what comes before ${own === 1 ? 'it' : 'them'} has finished. Here you will be asked first.`);
  if (free) notes.push(`${some(free, 'agent')} worked without asking for permission. Here the settings of the agent itself decide.`);
  if (empty) notes.push(`${some(empty, 'card has', 'cards have')} no prompt. Write one before you start ${empty === 1 ? 'it' : 'them'}.`);
  if (seats) notes.push(`${some(seats, 'desk is', 'desks are')} kept free for orchestrators and conversations about a project. You start those yourself.`);
  if (talk) notes.push(`${some(talk, 'conversation')} can be read, but no agent is told of ${talk === 1 ? 'it' : 'them'}.`);
  if (file.agents.some((a) => a.tools?.length)) notes.push('The file names tools that agents used. They are not installed by this.');
  if (hub.campus.config.towns.length) notes.push('Its towns will stand together as one district, next to those that are here.');
  const { read, seen } = projectsHere(hub), crowd = new Map(count(file.agents, (a) => a.project).map(([p, all]) => [p, all.length])), offered = new Set<string>();
  const projects = file.projects.map((p) => {
    const twin = seen.get(asSeen(p.name)), taken = read.has(asRead(p.name)), base = p.name.replace(/[/\\:]/g, '-').replace(/^\.+/, '') || 'project';
    if (twin !== undefined && !taken) notes.push(`“${p.name}” looks like your project “${twin}”, but is written with other letters. Give it a name that you can tell apart.`);
    let suggested = base;
    for (let n = 2; seen.has(asSeen(suggested)) || read.has(asRead(suggested)) || offered.has(asRead(suggested)); n++) suggested = `${base} ${n}`;
    offered.add(asRead(suggested));
    return { name: p.name, tasks: p.tasks.length, agents: crowd.get(p.name) ?? 0, taken, suggested };
  });
  return {
    problems: [], level: file.level, notes, projects,
    agents: count(workers, (a) => a.agent).map(([id, all]) => ({ id, count: all.length, suggested: (here.find(([key, k]) => k === id && well.has(key)) ?? here.find(([key, k]) => k.split('#')[0] === id.split('#')[0] && well.has(key)))?.[0] ?? null })),
    models: count(workers.filter((a) => a.model), (a) => `${a.model}\n${a.agent}`).map(([, all]) => ({ id: all[0]!.model!, agent: all[0]!.agent, count: all.length })),
    preview: toConfig(file.seed, file.towns, file.buildings, file.agents, { project: (n) => n, key: (id) => id }, taskNames(file)),
  };
}

/** The marks of `signature.ts`, which say who sent a prompt or what others passed on. */
const marks = /\[(?=\s{0,9}(?:From the (?:orchestrator|agent)|Passed on from|End of what was passed on|The conversation so far|End of the conversation so far)\b)/gi;
/**
 * A prompt from a file as what it is: somebody's text. Only this app puts such marks into a prompt, so there they are
 * not true. All signatures go, however many there are, and any other mark loses its bracket, which makes it plain text.
 * Nothing is cut out of the middle: what is left could then be a mark again.
 */
function unsigned(prompt: string): string {
  let text = prompt.trim();
  for (let s = readSigned(text); s.as; s = readSigned(text)) text = s.text.trim();
  return text.replace(marks, '(');
}

/** Everything of it, or nothing. */
export async function bringIn(hub: Hub, given: unknown, map: CampusMap): Promise<{ projects: string[]; planned: number }> {
  const { file, problems } = readFile(given);
  if (problems.length) throw new NotPossible(problems[0]!);
  const own = <T>(of: Record<string, T> | undefined, key: string): T | undefined => (of && typeof of === 'object' && Object.hasOwn(of, key) ? of[key] : undefined);

  // First what the user decided, before anything is changed.
  const chosen = new Map<string, { name: string; folder: string }>(), used = new Set<string>(), { read } = projectsHere(hub);
  for (const p of file.projects) {
    const to = own(map?.projects, p.name);
    if (!to) continue;
    if (typeof to.name !== 'string' || typeof to.folder !== 'string') throw new NotPossible(`Say what “${p.name}” is to be called here, and in which folder it is.`);
    const name = to.name.replace(/\s+/g, ' ').trim(), bad = name === '*' || name.length > longName ? 'This name cannot be used.' : badName(name);
    if (bad) throw new NotPossible(`“${name}”: ${bad}`);
    if (read.has(asRead(name)) || used.has(asRead(name))) throw new NotPossible(`There is a project “${name}” already. Choose another name for “${p.name}”.`);
    if (!to.folder.trim()) throw new NotPossible(`Choose a folder for “${name}”.`);
    used.add(asRead(name));
    chosen.set(p.name, { name, folder: hub.folder(to.folder) });
  }
  if (!chosen.size) throw new NotPossible('Choose at least one project to import.');
  const adapters = new Set(hub.providers().map((p) => p.id)), workers = file.agents.filter((a) => a.role === 'worker' && chosen.has(a.project)), who = new Map<string, string>();
  for (const kind of new Set(workers.map((a) => a.agent))) {
    const id = own(map.agents, kind);
    if (typeof id !== 'string' || !adapters.has(id)) throw new NotPossible(`Choose which agent here takes the place of ${kind}.`);
    who.set(kind, id);
  }
  const model = await models(hub, workers, who, (m) => own(map.models, m));

  // From here on nothing waits, so nobody can come in between, and it is all or nothing.
  hub.campus.look();
  const now = Date.now(), meanwhile = projectsHere(hub);
  if ([...chosen.values()].some((c) => meanwhile.read.has(asRead(c.name)))) throw new NotPossible('Meanwhile there is a project of this name. Choose another one.');
  const key = new Map(workers.map((a) => [a.id, `next/${randomUUID()}`])), names = taskNames(file), here = (p: string) => chosen.get(p)!.name;
  const cards = workers.map((a, i): Planned => {
    const prompt = unsigned(a.prompt ?? ''), task = names(a.project, a.task), name = a.name?.trim() || firstLine(prompt) || `${task} ${a.number}`;
    return {
      key: key.get(a.id)!, adapterId: who.get(a.agent)!, cwd: chosen.get(a.project)!.folder, project: here(a.project), task, number: a.number, name, ...(a.standIn || !a.name ? { standIn: true } : {}), prompt, model: model.get(a.id) ?? '',
      // Never more than the user's own settings allow, and never by itself, whatever the file says.
      approvals: a.approvals === 'ask' && hub.canAsk(who.get(a.agent)!) ? 'ask' : 'native', starts: 'ok', imported: true, passOn: a.passOn ?? true, createdAt: now + i, by: '', state: 'waiting', error: '',
    };
  });
  const all = workers.flatMap((a) => [...new Set(a.after ?? [])].flatMap((from): Link[] => {
    const [, project = '', prefix = ''] = /^task:([\s\S]*)\/([^/]+)$/.exec(from) ?? [], start = key.get(from) ?? (chosen.has(project) ? taskKey(here(project), names(project, prefix)) : null);
    return start ? [{ from: start, to: key.get(a.id)!, kind: 'then', since: now }] : [];
  }));
  // What waits for itself would never start.
  const closing = new Set(circles(cards, all)), links = all.filter((l) => !closing.has(l));
  const towns = file.towns.filter((t) => chosen.has(t.project)), buildings = file.buildings.filter((b) => b.project === '*' || chosen.has(b.project));
  const coming = toConfig(file.seed, towns, buildings, file.agents, { project: here, key: (id) => key.get(id) ?? null }, names), next = settle(hub.campus.config, coming);

  hub.asOne(() => {
    hub.listProjects([...chosen.values()].map((c, i) => ({ ...c, createdAt: now + i })));
    hub.saveTasks(file.projects.flatMap((p) => (chosen.has(p.name) ? p.tasks.map((t, i) => ({ project: here(p.name), name: t.name, about: t.about ?? '', prefix: t.prefix, createdAt: now + i, imported: true as const })) : [])));
    hub.chain.arrive(cards, links);
    for (const a of workers) if (file.level === 'snapshot') {
      const { id, state, progress, summary, conversation, tools } = a;
      hub.store.saveRecord(key.get(id)!, { id, ...(state ? { state } : {}), ...(progress ? { progress } : {}), ...(summary ? { summary } : {}), ...(conversation ? { conversation } : {}), ...(tools ? { tools } : {}) } satisfies CampusRecord);
    }
    hub.campus.set(next);
  });
  return { projects: [...chosen.values()].map((c) => c.name), planned: cards.length };
}

/** The model for each agent: what the user chose, if the agent here has it. Asking for the list costs nothing of a plan. */
async function models(hub: Hub, workers: FileAgent[], who: Map<string, string>, chosen: (model: string) => unknown): Promise<Map<string, string>> {
  const lists = new Map<string, Awaited<ReturnType<Hub['models']>>>(), all = new Map<string, string>();
  for (const a of workers) {
    const want = a.model ? chosen(a.model) : '', adapter = who.get(a.agent)!;
    if (typeof want !== 'string' || !want.trim()) continue;
    if (!lists.has(adapter)) lists.set(adapter, await hub.models({ adapter }).catch(() => []));
    const hit = lists.get(adapter)!.find((m) => m.id === want.trim() || m.reported === want.trim());
    if (hit) all.set(a.id, hit.id);
  }
  return all;
}
