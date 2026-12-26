// Codex through the shared app-server daemon. Independent cases, one thread
// each: approve and reject, questions, steer and interrupt, lost connection.
import fs from 'node:fs';
import path from 'node:path';
import { CodexClient, deleteLeftovers, testThread } from './codex-client.ts';
import { Report, sandbox, sleep, until, within } from './util.ts';

const report = new Report('Codex via the shared daemon');
const mode = (m: 'default' | 'plan') => ({
  collaborationMode: { mode: m, settings: { model: 'gpt-6-luna', reasoning_effort: 'low', developer_instructions: null } },
});

/** Gives a case its own connection, thread and folder, and always cleans up. */
function onThread(name: string, run: (s: { c: CodexClient; id: string; exists: (f: string) => boolean; reconnect: () => Promise<CodexClient> }) => Promise<void>) {
  return async () => {
    const cwd = sandbox(`codex-${name}`);
    let c = await CodexClient.connect(name);
    const id: string = (await c.call('thread/start', testThread(cwd))).thread.id;
    const reconnect = async () => {
      c.close();
      await sleep(1000);
      return (c = await CodexClient.connect(`${name}-again`));
    };
    try {
      await within(55_000, run({ c, id, exists: (f) => fs.existsSync(path.join(cwd, f)), reconnect }));
    } catch (e) {
      console.log(`        trace of ${name}:\n${c.trace(id)}`);
      throw e;
    } finally {
      // Only ever deletes the thread this case created.
      await c.call('thread/delete', { threadId: id }).catch((e) => report.log(`cleanup ${name}: ${e}`));
      c.close();
    }
  };
}

const janitor = await CodexClient.connect('janitor');
const left = await deleteLeftovers(janitor);
if (left) report.log(`deleted ${left} test thread(s) left by an earlier run`);
janitor.close();

await report.cases({
  account: async () => {
    const c = await CodexClient.connect('account');
    const { account } = await c.call('account/read', { refreshToken: false });
    report.check('uses the ChatGPT plan, not an API key', account?.type === 'chatgpt', `plan: ${account?.planType}, daemon ${c.serverVersion}`);
    c.close();
  },

  approvals: onThread('approvals', async ({ c, id, exists }) => {
    const t1 = await c.turn(id, 'Run exactly this shell command and nothing else: touch approved.txt', mode('default'));
    const a = await c.request(30_000);
    await sleep(300);
    report.check('blocked state is reported while approval is pending', !!c.status(id)?.activeFlags?.includes('waitingOnApproval'), JSON.stringify(c.status(id)));
    report.check('nothing ran before approval', !exists('approved.txt'), a.params.command);
    c.respond(a, { decision: 'accept' });
    await t1.finished();
    report.check('approve: the command ran', exists('approved.txt'));
    const t2 = await c.turn(id, 'Run exactly this shell command once: touch rejected.txt   If it is refused, just say so and stop.', mode('default'));
    c.respond(await c.request(30_000), { decision: 'decline' });
    await t2.finished();
    report.check('reject: the command did not run', !exists('rejected.txt'));
  }),

  questions: onThread('questions', async ({ c, id }) => {
    const from = c.log.length;
    const t = await c.turn(id, 'Ask me one question, tabs or spaces, and wait for my answer. Do not run any command.', mode('default'));
    await until('question or end of turn', () => c.asked(id, from) || c.events('turn/completed', id, from)[0], 45_000);
    const q = c.asked(id, from);
    report.finding('how the question arrived', q ? `structured, inside a message: ${q.options.join(' | ')}` : 'plain text only');
    await sleep(1500);
    report.finding('status while waiting for the answer', `${JSON.stringify(c.status(id))} (nothing says "waiting for input")`);
    const busy = c.status(id)?.type === 'active';
    if (busy) await c.call('turn/steer', { threadId: id, expectedTurnId: t.id, input: [{ type: 'text', text: 'Spaces', text_elements: [] }] });
    const answer = busy ? await t.finished() : await (await c.turn(id, 'Spaces. Reply with only my choice.', mode('default'))).finished();
    report.check('answer reached the agent', /space/i.test(answer.text), busy ? 'sent mid-turn' : 'sent as the next prompt');
  }),

  interrupt: onThread('interrupt', async ({ c, id }) => {
    const t = await c.turn(id, 'Run exactly this shell command in the foreground: sleep 45', mode('default'));
    c.respond(await c.request(30_000), { decision: 'accept' });
    await sleep(1000);
    const s = await c.call('turn/steer', { threadId: id, expectedTurnId: t.id, input: [{ type: 'text', text: 'When finished, also say MANGO.', text_elements: [] }] });
    report.check('redirect is accepted mid-turn', s.turnId === t.id);
    const t0 = Date.now();
    await c.call('turn/interrupt', { threadId: id, turnId: t.id });
    report.check('interrupt stops the turn', (await t.finished()).status === 'interrupted' && Date.now() - t0 < 10_000, `${Date.now() - t0} ms`);
  }),

  reconnect: onThread('reconnect', async ({ c, id, exists, reconnect }) => {
    const r = await (await c.turn(id, 'This project is called PAPAYA-42. Reply with only the word: ready', mode('default'))).finished();
    report.check('launch and read a reply', r.status === 'completed' && /ready/i.test(r.text), `thread ${id.slice(0, 8)}`);
    await c.turn(id, 'Run exactly this shell command and nothing else: touch after-reconnect.txt', mode('default'));
    await c.request(30_000);
    c = await reconnect();
    const re = await c.call('thread/resume', { threadId: id, excludeTurns: true });
    report.check('the agent survives losing its client', re.thread.status.type === 'active', JSON.stringify(re.thread.status));
    const again = await c.request(10_000);
    report.check('the pending approval is delivered again', /after-reconnect/.test(again.params.command ?? ''));
    c.respond(again, { decision: 'accept' });
    await until('file', () => exists('after-reconnect.txt'), 20_000);
    await until('idle', () => c.status(id)?.type === 'idle', 30_000);
    const w = await (await c.turn(id, 'What is this project called? Reply with only its name.', mode('default'))).finished();
    report.check('resume keeps the context', /PAPAYA-42/.test(w.text), w.text.slice(0, 40));
  }),
});
process.exit(report.finish());
