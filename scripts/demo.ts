// The interface with scripted agents: no provider, no plan usage, nothing saved.
// Prompts that do something: `run <command>`, `edit <file>`, `choose`, `ask`,
// `hang`, `fail`, `plan <a> | <b>` and `say <text>`.
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { AgentEventBody, HistoryItem, ProviderAdapter } from '@acc/core';
import { guides as claudeGuides } from '../packages/adapter-claude/src/guides.ts';
import { guides as codexGuides } from '../packages/adapter-codex/src/guides.ts';
import { FakeAdapter, FakeProvider } from '@acc/core/testing';
import { Client, Hub, serve, Store, type ServerOptions } from '@acc/daemon';
import { hasDesktop, openPage } from '../packages/daemon/src/system.ts';

const report = `The refund total was wrong because of rounding.

- \`refund()\` rounded each line before adding them up
- Orders with three or more lines could be off by a cent

| Order | Before | After |
|---|---|---|
| 3 lines | 29.98 | 29.99 |

\`\`\`ts
const total = round(sum(lines.map((l) => l.price * l.count)));
\`\`\`

All 42 tests pass. See [refund.ts](/shop/src/refund.ts).`;

const refund = `import { round, sum } from './math.ts';

export function refund(order: Order): number {
  if (order.state !== 'returned') return 0;
  return sum(order.lines.map((l) => round(l.price * l.count)));
}

export function describe(order: Order): string {
  return \`Refund for order \${order.id}\`;
}
`;

/** A Kanvas board for the shop: one task waits for another, and two are ready. */
export const board = {
  title: 'Shop', tasks: [
    { id: 'FIX-1', title: 'Round refunds once', state: 'done', deps: [] },
    { id: 'TEST-1', title: 'Run every test before the release', state: 'doing', deps: ['FIX-1'], desc: 'Unit tests and the checkout in a browser.', notes: [{ by: 'claude', at: '2026-01-05T09:00:00Z', text: 'Unit tests pass.' }] },
    { id: 'REL-1', title: 'Release version 2.4', state: 'todo', deps: ['TEST-1'] },
    { id: 'DOC-1', title: 'Describe the refund rules', state: 'todo', deps: [] },
    { id: 'DOC-2', title: 'Update the changelog', state: 'todo', deps: [] },
  ],
};

/** What is left of each plan: enough, nearly nothing of one limit, and nothing. */
const plans = (hours = 3_600_000, now = Date.now()) => ({
  claude: { plan: 'max', limits: [{ name: '5 hours', used: 41, resetsAt: now + 2.2 * hours }, { name: 'Week', used: 62, resetsAt: now + 70 * hours }, { name: 'Opus, week', used: 12, resetsAt: now + 70 * hours }] },
  codex: { plan: 'plus', limits: [{ name: '5 hours', used: 8, resetsAt: now + 4 * hours }, { name: 'Week', used: 94, resetsAt: now + 30 * hours }] },
  second: { plan: 'pro', limits: [{ name: '5 hours', used: 100, resetsAt: now + 1.5 * hours }, { name: 'Week', used: 35, resetsAt: now + 100 * hours }] },
});

const levels = ['low', 'medium', 'high', 'xhigh', 'max'];
/** As the real ones name them, with the one first that is used without a choice. */
const models = {
  claude: [
    { id: 'opus', name: 'Opus 5.6', about: 'For complex work and everyday tasks', reported: 'claude-opus-5-6', usual: true as const, efforts: levels, effort: 'medium' }, { id: 'sonnet', name: 'Sonnet 5.6', about: 'Most efficient for simpler tasks', reported: 'claude-sonnet-5-6', efforts: levels },
    { id: 'haiku', name: 'Haiku 5.5', about: 'Fastest for quick answers', reported: 'claude-haiku-5-5', efforts: ['low', 'high'] }, { id: 'claude-opus-5-5', name: 'Opus 5.5', about: 'For complex work and everyday tasks', earlier: true as const },
  ],
  codex: [{ id: 'gpt-6.3-astra', name: 'GPT-6.3-Astra', about: 'Our most capable and intuitive model.', usual: true as const, efforts: [...levels, 'ultra'], effort: 'high' }, { id: 'gpt-6-luna', name: 'GPT-6-Luna', about: 'Fast and affordable model for easier tasks.', efforts: levels, effort: 'medium' }],
};

export async function startDemo(o: { port?: number; store?: Store; folder: string; worlds?: FakeProvider[]; more?: ProviderAdapter[]; ask?: ServerOptions['ask']; choose?: ServerOptions['choose']; chooseFiles?: ServerOptions['chooseFiles']; network?: ServerOptions['network']; settle?: number; /** Let the scripted model write on the cards. The checks look for what the agents say. */ cards?: boolean }) {
  const worlds = o.worlds ?? [new FakeProvider(), new FakeProvider(), new FakeProvider()];
  const [claude, codex, second] = ['claude', 'codex', 'claude-account2'].map((id, i) => new FakeAdapter(id, worlds[i], id.split('-')[0])) as [FakeAdapter, FakeAdapter, FakeAdapter];
  Object.assign(claude, { plan: plans().claude, offers: models.claude });
  Object.assign(codex, { plan: plans().codex, offers: models.codex, known: [...codex.known, { name: '$pdf', about: 'Read and write PDF files' }, { name: '$release-notes', about: 'Write notes from the commits' }] });
  Object.assign(second, { plan: plans().second, offers: models.claude });
  // The real rules, but never the real files of the user.
  claude.guides = (f) => claudeGuides(path.join(o.folder, '.claude'), f);
  second.guides = (f) => claudeGuides(path.join(o.folder, '.claude-account2'), f);
  codex.guides = (f) => codexGuides(path.join(o.folder, '.codex'), f);
  for (const f of ['.claude', '.claude-account2', '.codex']) fs.mkdirSync(path.join(o.folder, f), { recursive: true });
  const hub = new Hub(o.store ?? new Store(':memory:'), [claude, codex, second, ...(o.more ?? [])], { info: path.join(o.folder, 'daemon.json'), ...(o.settle === undefined ? {} : { settle: o.settle }) });
  const token = 'demo';
  // The same each time it is switched on, as in the real app.
  const free = net.createServer().listen(0, '127.0.0.1');
  await once(free, 'listening');
  const { port } = free.address() as net.AddressInfo;
  free.close();
  const server = await serve(hub, { port: o.port ?? 0, token, web: process.env.ACC_WEB ?? path.resolve(import.meta.dirname, '../packages/web/dist'),
    // Only this Mac can reach it, also when it acts as if it was on a network.
    network: o.network ?? { port, listen: '127.0.0.1', names: async () => ({ near: ['my-mac.local', '127.0.0.1'], tailscale: ['my-mac.tailnet.example'] }) }, ...(o.ask ? { ask: o.ask } : {}), ...(o.choose ? { choose: o.choose } : {}), ...(o.chooseFiles ? { chooseFiles: o.chooseFiles } : {}) });
  await hub.start();
  if (!o.cards) hub.set({ cardSummaries: false });
  server.ready();
  return { hub, server, claude, codex, second, worlds, client: () => Client.connect({ port: server.port, token }) };
}
export type Demo = Awaited<ReturnType<typeof startDemo>>;

/** A workspace with one agent in every state. Returns the session keys by role. */
export async function fill({ hub, claude, codex, second }: Demo, folder: string) {
  const git = (dir: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=Demo', '-c', 'user.email=demo@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: dir });
  const write = (dir: string, file: string, text: string) => (fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }), fs.writeFileSync(path.join(dir, file), text));
  const repo = (name: string, branch: string) => {
    const dir = path.join(folder, name);
    fs.mkdirSync(dir, { recursive: true });
    git(dir, 'init', '-q', '-b', 'main');
    write(dir, 'README.md', `# ${name}\n`);
    if (name === 'shop') {
      write(dir, 'src/refund.ts', refund);
      write(dir, 'kanvas.json', JSON.stringify(board, null, 2));
    }
    git(dir, 'add', '-A');
    git(dir, 'commit', '-qm', 'Start');
    if (branch !== 'main') git(dir, 'switch', '-qc', branch);
    return dir;
  };
  const shop = repo('shop', 'fix/refund-rounding'), api = repo('payments-api', 'main'), site = repo('website', 'redesign');
  const keys = {
    permission: await hub.launch('claude', { cwd: shop, prompt: 'run npm publish --access public --tag next', name: 'Release the shop package', task: 'Ship version 2.4', boardTask: 'REL-1' }),
    edit: await hub.launch('codex', { cwd: api, prompt: 'edit src/handlers/charge.ts', name: 'Rename the charge handler' }),
    choose: await hub.launch('claude', { cwd: api, prompt: 'choose', name: 'Set up storage for receipts' }),
    ask: await hub.launch('codex', { cwd: site, prompt: 'ask', name: 'Format the landing page' }),
    working: await hub.launch('claude', { cwd: shop, prompt: 'hang', name: 'Run the full test suite', boardTask: 'TEST-1' }),
    failed: await hub.launch('claude-account2', { cwd: site, prompt: 'fail', name: 'Compress images' }),
    finished: await hub.launch('claude', { cwd: shop, prompt: `say ${report}`, name: 'Find the refund rounding bug', task: 'Refund total is off by a cent' }),
    past: await hub.launch('codex', { cwd: api, prompt: 'say The migration is ready.', name: 'Write the migration' }),
  };
  // A fix that is half committed, next to a file that someone else left there.
  write(shop, 'test/refund.test.ts', "test('three lines', () => assert.equal(refund(order), 29.99));\n");
  git(shop, 'add', '-A');
  git(shop, 'commit', '-qm', 'Test refunds of three lines');
  write(shop, 'src/refund.ts', refund.replace('  return sum(order.lines.map((l) => round(l.price * l.count)));', '  // Round once, at the end: rounding each line adds up to a cent.\n  const total = sum(order.lines.map((l) => l.price * l.count));\n  return round(total);'));
  write(shop, 'notes.txt', 'Ask finance about vouchers\n');
  (claude as unknown as { world: FakeProvider }).world.sessions.get(keys.finished.split('/')[1]!)!.history.splice(1, 0, { id: 'edit', role: 'tool', text: 'Edit: src/refund.ts', status: 'completed', files: [path.join(shop, 'src/refund.ts')], detail: '- round(l.price * l.count)\n+ l.price * l.count' });
  // One in a terminal, which can only be watched.
  const id = randomUUID();
  const seen = (b: AgentEventBody) => second.emit(id, b);
  second.elsewhere.add(id);
  const history: HistoryItem[] = [{ id: '1', role: 'user', text: 'Update the dependencies' }, { id: '2', role: 'tool', text: 'Bash: npm outdated', status: 'failed', detail: 'List outdated packages', output: 'react  19.2.0  19.3.1' }, { id: '3', role: 'agent', text: 'One package is outdated.' }];
  (second as unknown as { world: FakeProvider }).world.sessions.set(id, { cwd: site, history, running: true, pending: null });
  seen({ kind: 'info', info: { cwd: site, name: 'Update dependencies', approvals: 'automatic' } });
  seen({ kind: 'connection', connection: 'live' });
  seen({ kind: 'execution', execution: 'working' });
  // Two whose hooks report: one asks for permission, one has finished.
  const terminal = (cwd: string, name: string, text: string) => {
    const nativeId = randomUUID();
    second.elsewhere.add(nativeId);
    (second as unknown as { world: FakeProvider }).world.sessions.set(nativeId, { cwd, history: [{ id: '1', role: 'user', text }], running: true, pending: null });
    second.emit(nativeId, { kind: 'info', info: { cwd, name, approvals: 'user' } });
    second.emit(nativeId, { kind: 'connection', connection: 'live' });
    return nativeId;
  };
  const asks = terminal(api, 'Remove the old build', 'Remove the old build folder');
  second.emit(asks, { kind: 'execution', execution: 'working' });
  second.emit(asks, { kind: 'request', request: { id: 'req-rm', kind: 'permission', title: 'Run a command', command: 'rm -rf dist/old', detail: 'Delete the old build', cwd: api, choices: ['allow', 'allow_session', 'deny'], sessionScope: 'Bash(rm -rf dist/old)' } });
  const rests = terminal(site, 'Choose a font', 'Which font suits the headings?');
  second.emit(rests, { kind: 'execution', execution: 'working' });
  second.emit(rests, { kind: 'message', role: 'agent', text: 'Two would work. Should I use Inter?' });
  second.emit(rests, { kind: 'turn_ended', outcome: 'completed' });
  second.emit(rests, { kind: 'execution', execution: 'idle' });
  const stored = keys.past.split('/')[1]!;
  await codex.release(stored);
  (codex as unknown as { world: FakeProvider }).world.sessions.get(stored)!.running = false;
  return { ...keys, terminal: `claude-account2/${id}`, asks: `claude-account2/${asks}`, rests: `claude-account2/${rests}` };
}

const names = 'atlas beacon compass delta eclipse fjord galaxy harbour iris jetstream kepler lagoon meridian nebula orion prism quasar relay solstice tide uplink vector willow xenon yard zenith aurora'.split(' ');
const teams: [task: string, about: string, ...agents: string[]][] = [
  ['Data pipeline', 'Bring all readings into one table, once an hour.', 'Read the sensors', 'Check the ranges', 'Merge the batches', 'Archive old readings', 'Handle missing hours'],
  ['Forecast', 'Predict the next day with an error below five per cent.', 'Estimate the noise', 'Fit the curve', 'Compare three models', 'Plot the residuals'],
  ['Field guide', 'Explain the instrument to a new student.', 'Draw the map', 'Label the stations', 'Write the examples', 'Check the references'],
  ['Sign in', 'Let people in with a link instead of a password.', 'Implement the sign-in page', 'Send the link by mail', 'Test expired links'],
  ['Release 3', 'Ship what is on the list, and nothing else.', 'Update the changelog', 'Run every test', 'Tag the release', 'Watch the first hour'],
  ['Speed', 'Open in less than a second.', 'Measure the first page', 'Load pictures later', 'Shrink the bundle'],
  ['Design', 'One look for all pages.', 'Choose the colours', 'Redraw the icons', 'Check the contrast', 'Clean up the forms', 'Write the style guide'],
  ['Bugs', 'What users reported this week.', 'Fix the wrong total', 'Find the lost message', 'Stop the double click', 'Explain error 41'],
  ['Simulation', 'Reproduce figure 4 of the paper.', 'Port the solver', 'Check energy conservation', 'Sweep the parameters', 'Write up the result'],
];
const doings = ['Read: src/index.ts', 'Edit: src/index.ts', 'Bash: npm test', 'Grep: TODO', 'Bash: npm run build', 'TodoWrite', 'Edit: README.md', 'pytest -q', 'WebSearch: how others do it'];

/** With `fill`, thirty projects and more than three hundred agents whose states change now and then. The same each time. Gives a function that ends the changes. */
export async function many({ hub, claude, codex, second }: Demo, folder: string) {
  const changing: { key: string; id: string; adapter: FakeAdapter }[] = [];
  const step = (who: (typeof changing)[number], n: number) => who.adapter.emit(who.id, { kind: 'tool', name: 'tool', toolId: `step-${n}`, summary: doings[n % doings.length]!, status: 'started' });
  const start = async (adapter: FakeAdapter, o: Parameters<Hub['launch']>[1]) => { const key = await hub.launch(adapter.id, o); return { key, id: key.slice(key.indexOf('/') + 1), adapter }; };
  for (const [n, project] of names.entries()) {
    const cwd = path.join(folder, project);
    fs.mkdirSync(cwd, { recursive: true });
    // Between two and five tasks, and in a few projects many more agents than in the others.
    for (let i = 0; i < 2 + (n * 7) % 4; i++) {
      const [task, about, ...agents] = teams[(n + i * 2) % teams.length]!;
      hub.addTask(project, task, { about });
      const all = n % 9 === 4 ? agents.flatMap((a) => [a, `${a} again`]) : agents;
      let before = '';
      for (const [j, name] of all.entries()) {
        const kind = (n * 5 + i * 3 + j * 2) % 13, adapter = [claude, codex, claude, second][(i + j + n) % 4]!, model = (j + n) % 3 === 0 && adapter !== codex ? 'sonnet' : undefined;
        const o = { cwd, project, name, task, ...(model ? { model } : {}) };
        if (kind === 5 && before) { hub.chain.plan({ cwd, project, name, task, adapter: adapter.id, prompt: `${name}, and say what you found.`, after: [before] }); continue; }
        const who = await start(adapter, { ...o, prompt: kind === 0 && i === 0 ? ['choose', 'run npm run deploy', 'ask'][n % 3]! : kind === 1 && n % 5 === 0 ? 'fail' : kind < 5 ? `say ${name}: done, ready for a look.` : kind === 12 ? '' : j % 2 ? `plan *Look around | *Make a plan | ${name} | Test it` : 'hang' });
        before = who.key;
        if (kind === 3 || kind === 4) hub.edit(who.key, { taskState: 'done' });
        if (kind > 5 && kind < 12) { changing.push(who); step(who, n + i + j); }
      }
    }
    if (n % 5 === 0) await start(claude, { cwd, name: `Lead of ${project}`, directs: project, prompt: 'say Everybody has something to do.' });
    // Checks of new folders go on in the background. Not too many at once.
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  await start(claude, { cwd: folder, name: 'Orchestrator', directs: '', prompt: 'hang' });
  let tick = 0;
  const timer = setInterval(() => {
    const who = changing[(++tick * 31) % changing.length]!, s = hub.sessions.get(who.key);
    if (s?.connection !== 'live' || s.taskState === 'done' || !['working', 'idle'].includes(s.execution)) return;
    if (s.execution === 'idle') who.adapter.emit(who.id, { kind: 'execution', execution: 'working' });
    else if (tick % 4 === 0) { who.adapter.emit(who.id, { kind: 'execution', execution: 'idle' }); return void who.adapter.emit(who.id, { kind: 'turn_ended', outcome: 'completed' }); }
    step(who, tick);
  }, 700);
  return () => clearInterval(timer);
}

if (import.meta.main) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-demo-'));
  const demo = await startDemo({ folder });
  await fill(demo, folder);
  if (process.argv.includes('--many')) await many(demo, folder);
  const { url } = await (await demo.client()).call('login_link');
  if (process.argv.includes('--open') && hasDesktop()) void openPage(url);
  console.log(`Demo with scripted agents. Nothing is saved. Stop it with Ctrl+C.\n${url}`);
  process.on('SIGINT', () => (fs.rmSync(folder, { recursive: true, force: true }), process.exit(0)));
}
