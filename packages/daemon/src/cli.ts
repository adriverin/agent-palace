// A plain command line for the daemon, until there is an interface.
import fs from 'node:fs';
import path from 'node:path';
import { knownAgents } from '@acc/adapter-acp';
import { apply, plan, settingsFile } from '@acc/adapter-claude';
import { chosenTask, codeOf, leftText, type Command, type Session } from '@acc/core';
import { Client } from './client.ts';
import { accounts, appHome, hookSocket, setAccount, setAgent, setUp } from './config.ts';
import type { Planned } from './hub.ts';
import type { Device, Link, Task } from './store.ts';
import { hasDesktop, linkText, openPage } from './system.ts';

const usage = `npm run acc -- <command>

  open [browser]                    the interface, signed in, in your usual browser or in another, such as "Google Chrome",
                                    or on Linux its command, such as firefox
  link                              a link that signs in any browser on this computer; it works once, within a minute
  list [--all]                      sessions; --all includes stored ones found elsewhere
  inbox                             what needs you
  launch <adapter> <folder> [prompt]   adapters: claude, codex, another Claude account, or an added agent
         [--ask | --automatic] [--model m] [--name n] [--task t] [--fork <session>]
  then <session> <adapter> <prompt> [--ok] [--model m] [--name n]   plans an agent that starts in the same folder
         when that one has finished, or at once if it has already; --ok waits for your word. Also after a planned one
  planned                           agents that start later, and after what
  start | unplan <planned>          start it now, or drop the plan
  send <session> <prompt> [--yes]   also resumes; --yes accepts the warning shown
  continue <session> <adapter> [prompt]   another agent goes on with the conversation, such as another Claude account
  watch <session>                   follow the conversation
  commands <session>                what it understands, such as /compact; type it as the prompt of send
  limits                            what is left of the plan of each account
  summary [project] [--new]         where every agent and project stands; --new writes the summary of that project again
  orchestrate <adapter> [prompt] [--project p]   an agent that directs the others, in one project or in all
  history <session>
  allow | allow-session | deny <session>    answer the oldest permission request
  answer <session> <text>...        answer the oldest question, one text per question
  permissions <session> ask | automatic    ask you about each step, or let Claude decide about routine ones
  interrupt | attach | release | forget <session>
  done <session>                    mark its work as done
  name | project <session> <text>
  task <session> [name]             puts it on a task of its project; without a name, on none
  kanvas <session> [task id]        correct its Kanvas task; without an id, it has none
  dismiss <session>                 clear its inbox items
  stored <adapter>                  past conversations that can be resumed
  agents                            other agents that can be added, such as Cursor or Gemini CLI
  agents add <agent> [command...]   the command only for one that is not in the list
  agents remove <agent>
  devices                           phones and other computers that may connect, with their ids
  devices remove <name or id>       cuts one off at once; to come back it needs a new code from the page
  accounts                          the Claude accounts in use; new ones in ~/.claude-… are found by themselves
  accounts add <folder>             one that is somewhere else, or that you took out before
  accounts remove <account>         the app leaves it out from its next start; its files stay as they are
  hooks [--full]                    whether your Claude terminals report here, and what installing would change
  hooks install | uninstall [account]  changes that account's Claude settings, or all of them

  <session> and <planned> are its code, such as UTG-02, or any unique part of its key or name.`;

const [command = 'help', ...rest] = process.argv.slice(2);
const valued = ['--model', '--name', '--task', '--fork', '--project'];
const options: Record<string, string> = {};
const args: string[] = [];
for (let i = 0; i < rest.length; i++) {
  const a = rest[i]!;
  if (valued.includes(a)) options[a] = rest[++i] ?? '';
  else if (['--all', '--ask', '--automatic', '--yes', '--full', '--new', '--ok'].includes(a)) options[a] = 'yes';
  else args.push(a);
}
if (command === 'help' || command === '--help') {
  console.log(usage);
  process.exit(0);
}

const fail = (message: string): never => {
  console.error(message);
  process.exit(1);
};
if (command === 'hooks' || command === 'agents' || command === 'accounts') {
  try {
    if (command === 'hooks') hooks(args[0], args[1]);
    else if (command === 'accounts') claudeAccounts(args[0], args[1]);
    else agents(rest); // as typed: options belong to the agent's command
  } catch (e) {
    fail((e as Error).message);
  }
  process.exit(0);
}

const c = await Client.local().catch(() => fail('The daemon is not running. Start it with: npm run daemon'));
type Snapshot = { adapters: any[]; sessions: { session: Session }[]; inbox: any[]; planned: Planned[]; links: Link[]; tasks: Task[]; briefs: Record<string, { body: any; madeAt: number; by: string }>; devices: Device[]; settings: { network: boolean } };
const snap: Snapshot = await c.call('snapshot');
const all = snap.sessions.map((s) => s.session);

const code = (of: Session | Planned) => codeOf(of, snap.tasks), isCode = (of: Session | Planned, part: string) => code(of) !== '' && code(of) === part.toUpperCase();
/** Its agent may have changed since it got its key. */
const who = (s: Session) => `${s.adapterId}/${s.nativeId}`;
function find(part = ''): Session {
  // The same code can be in use in several projects.
  const named = part ? all.filter((s) => isCode(s, part)) : [], hits = named.length ? named : part ? all.filter((s) => s.key.includes(part) || who(s).includes(part) || s.name.toLowerCase().includes(part.toLowerCase())) : [];
  return hits.length === 1 ? hits[0]! : fail(hits.length ? `"${part}" matches ${hits.length} sessions:\n${hits.map((h) => `  ${h.key}  ${h.name}`).join('\n')}` : `No session matches "${part}".`);
}
function findPlanned(part = ''): Planned {
  const hits = part ? snap.planned.filter((p) => isCode(p, part) || p.key.includes(part) || p.name.toLowerCase().includes(part.toLowerCase())) : [];
  return hits.length === 1 ? hits[0]! : fail(hits.length ? `"${part}" matches ${hits.length} planned agents:\n${hits.map((h) => `  ${h.key}  ${h.name}`).join('\n')}` : `No planned agent matches "${part}".`);
}
const ago = (t: number) => {
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m` : s < 86400 ? `${Math.floor(s / 3600)}h` : `${Math.floor(s / 86400)}d`;
};
const state = (s: Session) =>
  s.connection === 'live' ? `${s.execution.replace('_', ' ')}${s.evidence === 'inferred' ? '?' : ''} ${s.sinceExact ? '' : 'over '}${ago(s.since)}` : s.connection;
const short = (key: string) => key.replace(/\/(.{13}).*/, '/$1');
function table(rows: string[][]) {
  const widths = rows[0]?.map((_, i) => Math.max(...rows.map((r) => r[i]!.length))) ?? [];
  for (const r of rows) console.log(r.map((x, i) => x.padEnd(widths[i]!)).join('  ').trimEnd());
}
const oldest = (s: Session, question: boolean) => s.requests.find((r) => (r.kind === 'question') === question) ?? fail('It is not waiting for that.');

const commands: Record<string, () => Promise<void> | void> = {
  async open() {
    const { url } = await c.call('login_link'), [browser] = args;
    if (hasDesktop() && (await openPage(url, browser))) return;
    if (browser && hasDesktop()) fail(`There is no app called "${browser}".`);
    console.log(linkText(url));
  },
  async link() {
    console.log(linkText((await c.call('login_link')).url));
  },
  list() {
    for (const a of snap.adapters) if (!a.health.ok) console.log(`! ${a.id}: ${a.health.note}`);
    const shown = all.filter((s) => options['--all'] || s.connection !== 'stored' || s.origin === 'app').sort((a, b) => b.lastEventAt - a.lastEventAt);
    table(shown.map((s) => [short(who(s)), code(s), state(s), s.attached ? 'attached' : s.origin === 'app' ? 'app' : 'observed', s.taskState.replace('_', ' '), `${s.project}${s.branch ? `@${s.branch}` : ''}`, s.task || s.name]));
    if (!shown.length) console.log('No sessions.');
  },
  inbox() {
    for (const i of snap.inbox) {
      const r = i.request;
      console.log(`[${i.kind}] ${short(i.sessionKey)} ${i.title} (${ago(i.openedAt)})`);
      // Everything that would be approved, never shortened.
      for (const line of (r ? [r.command, r.detail] : [i.detail]).filter(Boolean).join('\n').split('\n')) if (line) console.log(`    ${line}`);
      if (r?.cwd) console.log(`    in ${r.cwd}`);
      for (const q of r?.questions ?? []) console.log(`    ${q.text} ${q.options.map((o: any) => o.label).join(' | ')}`);
      if (r?.sessionScope) console.log(`    allow-session covers: ${r.sessionScope}`);
      if (r?.sessionLabel) console.log(`    allow-session is its "${r.sessionLabel}". The agent decides what that covers, and it may last longer than this session`);
    }
    if (!snap.inbox.length) console.log('Nothing needs you.');
  },
  async launch() {
    const [adapter = '', cwd = '', ...prompt] = args;
    const { key } = await c.call('launch', {
      adapter, cwd: path.resolve(cwd), ...(prompt.length ? { prompt: prompt.join(' ') } : {}), ...(options['--ask'] ? { approvals: 'ask' } : options['--automatic'] ? { approvals: 'automatic' } : {}),
      ...(options['--model'] ? { model: options['--model'] } : {}), ...(options['--name'] ? { name: options['--name'] } : {}),
      ...(options['--task'] ? { task: options['--task'] } : {}), ...(options['--fork'] ? { forkOf: find(options['--fork']).nativeId } : {}),
    });
    console.log(key);
  },
  async then() {
    const [part = '', adapter = '', ...prompt] = args, planned = all.some((s) => s.key.includes(part) || s.name.toLowerCase().includes(part.toLowerCase())) ? undefined : snap.planned.length ? findPlanned(part) : undefined, before = planned ?? find(part);
    console.log((await c.call('plan', {
      adapter, cwd: before.cwd, project: before.project, task: before.task, prompt: prompt.join(' '), after: [before.key], now: true, starts: options['--ok'] ? 'ok' : 'itself',
      ...(options['--model'] ? { model: options['--model'] } : {}), ...(options['--name'] ? { name: options['--name'] } : {}),
    })).key);
  },
  planned() {
    const names = (key: string) => (key.startsWith('task:') ? `the task ${key.slice(key.indexOf('\n') + 1)}` : snap.planned.find((p) => p.key === key)?.name ?? (all.find((s) => s.key === key)?.name || key));
    table(snap.planned.map((p) => {
      const after = snap.links.filter((l) => l.kind === 'then' && l.to === p.key && !l.doneAt).map((l) => names(l.from));
      return [short(p.key), p.state === 'failed' ? `failed: ${p.error}` : p.state, p.project, p.name, after.length ? `after ${after.join(' and ')}` : 'when you say so', p.starts === 'ok' ? 'with your OK' : p.starts === 'agent' ? 'if the one before says so' : ''];
    }));
    if (!snap.planned.length) console.log('Nothing is planned.');
  },
  async start() {
    console.log((await c.call('start_planned', { key: findPlanned(args[0]).key })).key);
  },
  unplan: () => c.call('unplan', { key: findPlanned(args[0]).key }),
  async orchestrate() {
    const [adapter = '', ...prompt] = args;
    console.log((await c.call('launch', { adapter, cwd: '', directs: options['--project'] ?? '', ...(prompt.length ? { prompt: prompt.join(' ') } : {}), ...(options['--model'] ? { model: options['--model'] } : {}), ...(options['--name'] ? { name: options['--name'] } : {}) })).key);
  },
  async summary() {
    const only = args[0];
    if (options['--new']) {
      if (!only) fail('Name the project to summarise.');
      await c.call('summarise', { project: only });
      snap.briefs = (await c.call('snapshot')).briefs;
    }
    const open = all.filter((s) => s.directs === null && s.taskState !== 'done' && (s.connection !== 'stored' || s.origin === 'app') && (!only || s.project === only));
    for (const project of [...new Set(open.map((s) => s.project))].sort()) {
      const b = snap.briefs[`project:${project}`];
      console.log(`\n${project || 'No project'}${b ? `: ${b.body.headline} (${b.by}, ${ago(b.madeAt)} ago)\n${[b.body.status, ...b.body.watch.map((w: string) => `! ${w}`), ...b.body.next.map((n: string) => `> ${n}`)].map((l) => `  ${l}`).join('\n')}` : ''}`);
      for (const s of open.filter((x) => x.project === project)) {
        const own = snap.briefs[s.key]?.body, done = s.plan.filter((p) => p.state === 'done').length, now = s.plan.find((p) => p.state === 'doing');
        console.log(`  ${short(s.key)}  ${state(s)}  ${code(s)} ${s.name}\n      ${chosenTask(s, snap.tasks) || own?.goal || s.prompt || 'No task yet'}${s.plan.length ? `\n      ${done} of ${s.plan.length} steps done${now ? `, now: ${now.text}` : ''}` : ''}${own ? `\n      ${own.progress}` : ''}`);
      }
    }
    if (!open.length) console.log('No open agents.');
  },
  continue: () => c.call('continue_with', { key: find(args[0]).key, adapter: args[1] ?? '', text: args.slice(2).join(' ') || 'Go on where this stopped.' }),
  send: () => c.call('send', { key: find(args[0]).key, text: args.slice(1).join(' '), confirmed: !!options['--yes'] }),
  async commands() {
    const found: Command[] = await c.call('commands', { key: find(args[0]).key });
    table(found.map((x) => [`${x.name}${x.hint ? ` ${x.hint}` : ''}`.slice(0, 50), x.about.split('\n')[0]!.slice(0, 90)]));
    if (!found.length) console.log('It has not named any.');
  },
  async limits() {
    await c.call('limits');
    const { adapters }: Snapshot = await c.call('snapshot'), now = Date.now();
    table(adapters.filter((a) => a.usage).flatMap(({ id, usage: u }) => [
      ...u.limits.map((l: any) => [id, u.plan ?? '', l.name, leftText(l, now)]),
      ...(u.problem ? [[id, '', '', `${u.limits.length ? `${ago(u.at)} old: ` : ''}${u.problem}`]] : u.limits.length ? [] : [[id, u.plan ?? '', '', 'has no limits to show']]),
    ]));
  },
  attach: () => c.call('attach', { key: all.some((s) => s.key.includes(args[0]!)) ? find(args[0]).key : args[0], confirmed: !!options['--yes'] }),
  async watch() {
    const { key } = find(args[0]);
    c.onChange = (x) => {
      if (x.type === 'session' && x.session.key === key) console.log(`  -- ${state(x.session)}`);
      if (x.type !== 'event') return;
      const e = x.event;
      if (e.kind === 'message') console.log(`${e.role}: ${e.text}`);
      if (e.kind === 'tool' && e.status === 'started') console.log(`  > ${e.summary}`);
      if (e.kind === 'request') console.log(`  ? ${e.request.title}: ${e.request.command ?? e.request.files?.join(', ') ?? ''}`);
    };
    await c.call('watch', { key });
    await new Promise<void>((r) => (c.onClose = r));
  },
  async history() {
    for (const h of await c.call('history', { key: find(args[0]).key })) console.log(h.role === 'tool' ? `  > ${h.text}${h.status === 'failed' || h.status === 'declined' ? ` (${h.status})` : ''}` : `${h.role}: ${h.text}`);
  },
  async stored() {
    table((await c.call('stored', { adapter: args[0] })).map((s: any) => [s.key, ago(s.updatedAt ?? 0), s.cwd ?? '', (s.name ?? '').slice(0, 60)]));
  },
  async devices() {
    // A device chose its name itself, so nothing in it may steer the terminal.
    const known = snap.devices.map((d) => ({ ...d, name: d.name.replace(/\p{C}/gu, '') }));
    const rows = (l: Device[]) => l.map((d) => [d.id, d.name, `paired ${new Date(d.addedAt).toLocaleString('sv').slice(0, 16)}`, `last connected ${ago(d.seenAt)} ago`]);
    const [action, ...words] = args, which = words.join(' ');
    if (action === 'remove' && which) {
      // Two phones of the same kind have the same name. An id is never in doubt.
      const byId = known.filter((d) => d.id === which), hits = byId.length ? byId : known.filter((d) => d.name.toLowerCase() === which.toLowerCase());
      if (!hits.length) fail(`No device has the name or id "${which}". To see them all: npm run acc -- devices`);
      if (hits.length > 1) {
        table(rows(hits));
        fail(`${hits.length} devices are called "${which}", so none was removed. Name one by its id.`);
      }
      await c.call('remove_device', { id: hits[0]!.id });
      return console.log(`Removed ${hits[0]!.name} (${hits[0]!.id}). It is cut off, and needs a new code to come back.`);
    }
    if (action) fail(usage);
    table(rows(known));
    if (!known.length) console.log('No device may connect.');
    else if (!snap.settings.network) console.log('Access from the network is off, so none of them can connect now.');
  },
  answer() {
    const s = find(args[0]), r = oldest(s, true), given = args.slice(1);
    if (given.length !== r.questions!.length) return fail(`It asks ${r.questions!.length} question(s):\n${r.questions!.map((q) => `  ${q.text} ${q.options.map((o) => o.label).join(' | ')}`).join('\n')}`);
    return c.call('respond', { key: s.key, requestId: r.id, answer: { type: 'answers', answers: Object.fromEntries(r.questions!.map((q, i) => [q.id, [given[i]]])) } });
  },
  done: () => c.call('edit', { key: find(args[0]).key, taskState: 'done' }),
  async dismiss() {
    const { key } = find(args[0]);
    for (const i of snap.inbox) if (i.sessionKey === key && !i.request) await c.call('dismiss', { item: i.key });
  },
};
commands.permissions = () => c.call('approvals', { key: find(args[0]).key, to: args[1] ?? '' });
for (const m of ['interrupt', 'release', 'forget']) commands[m] = () => c.call(m, { key: find(args[0]).key });
for (const [command, f] of [['name', 'name'], ['task', 'task'], ['project', 'project'], ['kanvas', 'boardTask']] as const) commands[command] = () => c.call('edit', { key: find(args[0]).key, [f]: args.slice(1).join(' ') });
for (const [name, decision] of [['allow', 'allow'], ['allow-session', 'allow_session'], ['deny', 'deny']] as const) {
  commands[name] = async () => {
    const s = find(args[0]), r = oldest(s, false);
    await c.call('respond', { key: s.key, requestId: r.id, answer: { type: 'decision', decision } });
    console.log(`${name}: ${r.title} ${r.command ?? r.files?.join(', ') ?? ''}`);
  };
}

const run = Object.hasOwn(commands, command) ? commands[command]! : () => fail(usage);
try {
  await run();
  c.close();
} catch (e) {
  const code = (e as { code?: string }).code;
  fail(`${(e as Error).message}${code === 'needs_confirmation' ? '\nRepeat with --yes to go ahead.' : ''}`);
}

function agents([action, id = '', program, ...more]: string[]) {
  const installed = (name: string) => (name.includes('/') ? [name] : (process.env.PATH ?? '').split(':').map((d) => path.join(d, name))).some((f) => fs.existsSync(f));
  const again = 'It takes effect when you start the app again.';
  if (action === 'remove') {
    setAgent({ remove: id });
    return console.log(`Removed ${id}. ${again}`);
  }
  if (action === 'add' && id) {
    const agent = program ? { id, command: program, args: more } : (knownAgents.find((a) => a.id === id) ?? { id, command: '', args: [] });
    setAgent({ add: agent });
    console.log(`Added ${id}: ${[agent.command, ...agent.args].join(' ')}. ${again}`);
    return console.log(installed(agent.command) ? 'Sign in to it in a terminal first, if you have not yet.' : `"${agent.command}" is not installed, or not on your PATH.`);
  }
  if (action) fail(usage);
  const added = setUp().config.acp ?? [];
  table([...added, ...knownAgents.filter((k) => !added.some((a) => a.id === k.id))].map((a) => [a.id, added.some((x) => x.id === a.id) ? 'added' : '', installed(a.command) ? 'installed' : 'not installed', [a.command, ...a.args].join(' ')]));
}

function claudeAccounts(action?: string, which = '') {
  if (action === 'add' && which) return console.log(`Added ${setAccount({ add: which })}. If the app runs, it appears there within seconds.`);
  if (action === 'remove' && which) return console.log(`Took out ${setAccount({ remove: which })}. It takes effect when you start the app again.`);
  if (action) fail(usage);
  table(accounts().map((a) => [a.id, a.configDir ?? '~/.claude']));
}

/** Works while the app is stopped, too. Changes a file only when told to. */
function hooks(action: string | undefined, only: string | undefined) {
  if (action && action !== 'install' && action !== 'uninstall') fail(usage);
  const chosen = accounts().filter((a) => !only || a.id === only);
  if (!chosen.length) fail(`There is no Claude account called "${only}". Accounts: ${accounts().map((a) => a.id).join(', ')}`);
  for (const a of chosen) {
    const p = plan(settingsFile(a.configDir), hookSocket(appHome(), a.id));
    const say = (text: string) => console.log(`${a.id}: ${text}`);
    if (!fs.existsSync('/usr/bin/curl')) say('these hooks need /usr/bin/curl, which is not on this computer');
    if (p.disabled) say('all hooks are turned off by "disableAllHooks" in these settings, so nothing will be reported');
    if (action) {
      const copy = apply(p, action === 'install' ? p.installed : p.removed, path.join(appHome(), 'backups'));
      say(copy ? `${action}ed in ${p.file}\n  The previous version is in ${copy}` : `nothing to change in ${p.file}`);
    } else {
      say(`${{ installed: 'installed', missing: 'not installed', outdated: 'installed by another version' }[p.state]} in ${p.file}`);
      if (p.state === 'installed') continue;
      console.log('  Installing adds these commands to "hooks" there and leaves everything else as it is:');
      for (const { events, command } of p.adds) console.log(`\n  on ${events.join(', ')}:\n    ${command}`);
      console.log(options['--full'] ? `\n  The whole file afterwards:\n${p.installed}` : '\n  Add --full to see the whole file as it would be.\n');
    }
  }
}
