// One Codex thread, two clients: first two app connections, then the app and
// the real Codex terminal.
import fs from 'node:fs';
import path from 'node:path';
import { CodexClient, testThread, threadsIn } from './codex-client.ts';
import { Terminal } from './terminal.ts';
import { Report, sandbox, sleep, until, within } from './util.ts';

const report = new Report('Codex thread shared with another client');
const low = { effort: 'low' };

async function withThread(name: string, run: (c: CodexClient, id: string, cwd: string) => Promise<void>) {
  const cwd = sandbox(`shared-${name}`);
  const c = await CodexClient.connect(name);
  const id: string = (await c.call('thread/start', testThread(cwd))).thread.id;
  try {
    await within(75_000, run(c, id, cwd));
  } catch (e) {
    console.log(`        trace of ${name}:\n${c.trace(id)}`);
    throw e;
  } finally {
    // Only ever deletes the thread this case created.
    await c.call('thread/delete', { threadId: id }).catch((e) => report.log(`cleanup ${name}: ${e}`));
    c.close();
  }
}

await report.cases({
  clients: () => withThread('clients', async (a, id, cwd) => {
    await (await a.turn(id, 'Reply with only the word: ready', low)).finished();
    const b = await CodexClient.connect('second');
    try {
      await b.call('thread/resume', { threadId: id, excludeTurns: true });
      const t = await a.turn(id, 'Run exactly this shell command and nothing else: touch shared.txt', low);
      const [ra, rb] = await Promise.all([a.request(30_000), b.request(30_000)]);
      report.check('both clients get the approval', ra.id === rb.id, rb.params.command);
      b.respond(rb, { decision: 'accept' });
      await until('cleared', () => a.pending.length === 0, 10_000);
      report.check('answering in one clears the other', true);
      a.respond(ra, { decision: 'decline' });
      await t.finished();
      report.check('the first answer wins; a late one is ignored', fs.existsSync(path.join(cwd, 'shared.txt')));
      report.check('the second client sees the reply too', b.events('turn/completed', id).length > 0);
    } finally {
      b.close();
    }
  }),

  // A terminal started with `-c` runs a private server. The shared one can read
  // its history but does not have it loaded, so attaching would double-drive it.
  private: async () => {
    const cwd = sandbox('shared-private');
    const c = await CodexClient.connect('private');
    const t = new Terminal('private', cwd, ['codex', '-m', 'gpt-6-luna', '-c', 'check_for_update_on_startup=false', 'Reply with only the word: ready']);
    try {
      await until('reply on screen', () => /• ready/.test(t.screen()), 30_000);
      const found = (await threadsIn(c, cwd))[0];
      const loaded: string[] = (await c.call('thread/loaded/list')).data;
      report.check('a private terminal is recognisable as not attached', !!found && !loaded.includes(found.id), `source ${found?.source}, status ${found?.status.type}`);
    } finally {
      t.close();
      await sleep(500);
      for (const x of await threadsIn(c, cwd)) await c.call('thread/delete', { threadId: x.id }).catch((e) => report.log(`cleanup: ${e}`));
      c.close();
    }
  },

  // The realistic order: a session is already open in a terminal, then the app
  // attaches.
  terminal: async () => {
    const cwd = sandbox('shared-terminal');
    const c = await CodexClient.connect('terminal');
    const t = new Terminal('codex', cwd, ['codex', '-m', 'gpt-6-luna', 'Reply with only the word: ready']);
    const prompt = () => /Would you like to run|1\. Yes/i.test(t.screen());
    const file = (f: string) => fs.existsSync(path.join(cwd, f));
    let id = '';
    try {
      await within(70_000, (async () => {
        const found = await until('the terminal thread in the list', async () => {
          // "Update now" is preselected on this screen: never press Enter here.
          if (/Update now/.test(t.screen())) t.key('Escape');
          return (await threadsIn(c, cwd))[0];
        }, 25_000);
        id = found.id;
        const loaded: string[] = (await c.call('thread/loaded/list')).data;
        report.check('the app finds a session started in a terminal', loaded.includes(id), `source ${found.source}, loaded on the shared server: ${loaded.includes(id)}`);
        const r = await c.call('thread/resume', { threadId: id, excludeTurns: true });
        report.finding('approvals with your own Codex settings', `policy ${JSON.stringify(r.approvalPolicy)}, reviewer ${r.approvalsReviewer}`);
        await until('idle', async () => (await c.call('thread/read', { threadId: id })).thread.status.type === 'idle', 20_000);

        // Applies to this test thread only, from this turn on.
        const t1 = await c.turn(id, 'Run exactly this shell command and nothing else: touch from-app.txt', { ...low, approvalPolicy: 'untrusted', approvalsReviewer: 'user' });
        const a = await c.request(20_000);
        await sleep(1200);
        report.check('the terminal shows a turn started by the app', /from-app\.txt/.test(t.screen()));
        report.check('the terminal shows the same approval', prompt());
        c.respond(a, { decision: 'accept' });
        await t1.finished();
        await sleep(500);
        report.check('approving in the app clears the terminal prompt', file('from-app.txt') && !prompt());

        const from = c.log.length;
        await t.type('Run exactly this shell command and nothing else: touch from-terminal.txt');
        const b = await until('approval or end of turn', () => c.pending[0] ?? c.events('turn/completed', id, from)[0], 25_000);
        report.check('a prompt typed in the terminal reaches the app', c.events('turn/started', id, from).length > 0);
        if (b.id === undefined) return report.finding('approval for a terminal turn', 'none: the terminal applied its own settings again');
        await until('terminal prompt', prompt, 5000);
        t.key('y');
        await until('cleared in the app', () => c.pending.length === 0, 10_000);
        await until('turn end', () => c.events('turn/completed', id, from)[0], 20_000);
        report.check('approving in the terminal clears the app', file('from-terminal.txt'));
      })());
    } catch (e) {
      console.log(`        screen:\n${t.tail(24)}\n        trace:\n${c.trace(id)}`);
      throw e;
    } finally {
      t.close();
      await sleep(500);
      for (const x of await threadsIn(c, cwd)) await c.call('thread/delete', { threadId: x.id }).catch((e) => report.log(`cleanup: ${e}`));
      c.close();
    }
  },
});
process.exit(report.finish());
