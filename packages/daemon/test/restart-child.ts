// An app that is about to be killed. It fills the folder it is given and says what is in it, and then goes on working.
import path from 'node:path';
import { FakeAdapter } from '@acc/core/testing';
import { Hub, Store } from '../src/index.ts';

const dir = process.argv[2]!, store = new Store(path.join(dir, 'metadata.db'));
const claude = new FakeAdapter('claude', undefined, 'claude'), codex = new FakeAdapter('codex', undefined, 'codex');
claude.plan = { plan: 'max', limits: [{ name: '5 hours', used: 41, resetsAt: Date.now() + 3_600_000 }] };
const hub = new Hub(store, [claude, codex], { info: path.join(dir, 'daemon.json'), settle: 60_000 });
await hub.start();
hub.set({ cardSummaries: false, autoSummaries: true, planTasks: false });
await hub.addProject(dir);
hub.addTask('Shop', 'Accept vouchers', { about: 'Codes of twelve letters.' });
const start = (adapter: string, prompt: string, name: string) => hub.launch(adapter, { cwd: dir, project: 'Shop', task: 'Accept vouchers', prompt, name });
const done = await start('claude', 'say All of it works.', 'Check the codes'), busy = await start('claude', 'hang', 'Run the tests'), asks = await start('codex', 'ask', 'Write the form');
await start('codex', 'run make deploy', 'Release it'), await start('claude', 'fail', 'Draw the form');
claude.emit(busy.split('/')[1]!, { kind: 'plan', steps: [{ id: '1', text: 'Read', state: 'done' }, { id: '2', text: 'Run', state: 'doing' }] });
await hub.launch('claude', { cwd: dir, directs: 'Shop', name: 'Lead', prompt: 'hang' });
const next = hub.chain.plan({ adapter: 'codex', cwd: dir, project: 'Shop', task: 'Accept vouchers', name: 'Describe it', prompt: 'say Described.', after: [busy], starts: 'ok' });
hub.place([{ key: done, x: 32, y: 48 }, { key: next, x: 400, y: 48 }]);
hub.edit(done, { taskState: 'done' });
hub.briefs.set(done, { body: { goal: 'Check', status: 'Works' }, madeAt: 5, by: 'Haiku' } as never);
store.setBrief(done, hub.briefs.get(done)!);
hub.link(asks, done);
await hub.limits.refresh();
hub.campus.look(); // else it would give out the places a moment later
process.stdout.write(`${JSON.stringify({ snapshot: hub.snapshot(), keys: { done, busy, asks, next } })}\n`);
setInterval(() => {}, 1000);
