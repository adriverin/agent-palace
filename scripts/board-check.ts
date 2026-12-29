// Drives the Kanvas parts, and an agent that speaks ACP, in real Chrome. The agent
// is a scripted process behind the real adapter. `--shots <folder>` keeps screenshots.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { AcpAdapter } from '@acc/adapter-acp';
import { openDemo } from './chrome.ts';
import { board } from './demo.ts';

// In place of Kanvas itself: only says which boards it has open.
let boards: object[] = [];
const kanvas = http.createServer((q, r) => r.end(q.url === '/api/boards' ? JSON.stringify({ kanvas: '0.5.0', boards }) : '')).listen(0, '127.0.0.1');
await new Promise((r) => kanvas.once('listening', r));
process.env.ACC_KANVAS = `http://127.0.0.1:${(kanvas.address() as { port: number }).port}`;

const store = fs.mkdtempSync(path.join(process.env.TMPDIR ?? '/tmp', 'acc-store-'));
const agent = new AcpAdapter({ id: 'opencode', command: process.execPath, args: [path.resolve(import.meta.dirname, '../packages/adapter-acp/test/agent.ts')], env: { STORE: path.join(store, 'store.json') } });
const { folder, demo, keys, page, agents, panel, inbox, entry, card, seen, gone, shot, signIn, show, tab, check, quiet, end } = await openDemo({ more: [agent] });
const shop = path.join(folder, 'shop'), file = path.join(shop, 'kanvas.json');
const save = (change: (tasks: any[]) => void) => { const b = structuredClone(board); change(b.tasks); fs.writeFileSync(`${file}.new`, JSON.stringify(b)); fs.renameSync(`${file}.new`, file); };
boards = [{ name: 'shop', title: 'Shop', path: file }];

try {
  await signIn();
  await tab('Notifications');
  await check('kanvas: a card shows its task on the board', async () => {
    for (const [name, id, title] of [['Run the full test suite', 'TEST-1', 'Run every test before the release'], ['Release the shop package', 'REL-1', 'Release version 2.4']] as const) {
      await seen(card(name).getByText(id, { exact: true }));
      await seen(card(name).getByText(title, { exact: true }));
    }
  });
  await check('kanvas: the task with its state, text and notes, and what it waits for', async () => {
    await card('Release the shop package').click();
    await panel.getByRole('button', { name: 'Details', exact: true }).click();
    await seen(panel.getByText('REL-1 Release version 2.4'));
    await seen(panel.getByText('Waits for TEST-1 Run every test before the release (in progress)'));
    await card('Run the full test suite').click();
    await panel.getByRole('button', { name: 'Details', exact: true }).click();
    await seen(panel.getByText('TEST-1 Run every test'));
    await seen(panel.getByText('Unit tests and the checkout in a browser.'));
    await seen(panel.getByText('Unit tests pass.'));
    await shot('board-1-task');
  });
  await check('kanvas: a link to the task while Kanvas runs', async () => {
    const link = panel.getByRole('link', { name: 'Open in Kanvas' });
    await link.waitFor({ timeout: 20_000 });
    return (await link.getAttribute('href')) === `${process.env.ACC_KANVAS}/shop/#TEST-1`;
  });
  await check('kanvas: a question on the board waits until the agent stops, and goes when it is answered', async () => {
    const ask = (...more: object[]) => save((t) => t[1].notes.push({ by: 'claude', at: '', text: 'Question: Which browsers count?' }, ...more));
    ask();
    await seen(panel.getByText('Question: Which browsers count?'));
    if (await inbox.getByText('Asks about TEST-1').count()) throw new Error('it is still working');
    await panel.getByRole('button', { name: 'Interrupt' }).click();
    await seen(entry('Which browsers count?').getByText('Asks about TEST-1 on the Kanvas board'));
    await seen(entry('Which browsers count?').getByRole('link', { name: 'Open in Kanvas' }));
    await shot('board-2-question');
    ask({ by: 'human', at: '', text: 'Chrome and Safari.' });
    await gone(inbox.getByText('Asks about TEST-1'));
  });
  await check('kanvas: the task can be corrected and removed', async () => {
    const field = panel.getByLabel('Kanvas task');
    await field.fill('NO-1');
    await field.press('Enter');
    await seen(panel.getByText('There is no task NO-1 on this board.'));
    await field.fill('');
    await field.press('Enter');
    await gone(panel.getByText('TEST-1 Run every test'));
    await field.fill('test-1');
    await field.press('Enter');
    await seen(card('Run the full test suite').getByText('TEST-1'));
  });
  await check('what is typed while a field is still being saved stays', async () => {
    const field = panel.getByLabel('Kanvas task'), key = [...demo.hub.sessions.values()].find((s) => s.name === 'Run the full test suite')!.key;
    for (let i = 0; i < 5; i++) {
      await field.fill('');
      await field.press('Enter');
      for (let n = 0; n < 1000 && demo.hub.boardTasks.has(key); n++) await new Promise((r) => setTimeout(r, 1));
      await field.fill('TEST-1');
      await page.waitForTimeout(30);
      if ((await field.inputValue()) !== 'TEST-1') throw new Error(`it was gone the ${i + 1}. time`);
      await field.press('Enter');
      await seen(card('Run the full test suite').getByText('TEST-1'));
    }
  });
  await check('kanvas: the canvas shows which agent waits for which', async () => {
    await page.keyboard.press('Escape');
    await show('shop');
    await page.locator('.react-flow__edge-path.needs').waitFor({ state: 'attached' });
    if ((await page.locator('.react-flow__edge-path.needs').count()) !== 1) return false;
    await page.locator('.board').getByRole('button', { name: /fit/i }).click();
    await page.waitForTimeout(400);
    await shot('board-3-canvas');
    save((t) => { t[1].state = 'done'; });
    await page.locator('.react-flow__edge-path.needed').waitFor({ state: 'attached' });
    await show();
  });
  const dialog = page.getByRole('dialog');
  await check('launching: a task that is ready can be chosen, and fills in the prompt', async () => {
    await page.getByRole('button', { name: 'New agent', exact: true }).click();
    await dialog.getByLabel('Codex').check();
    await dialog.getByLabel('Folder', { exact: true }).fill(path.join(folder, 'website'));
    await page.waitForTimeout(500);
    if (await dialog.getByRole('combobox', { name: 'Kanvas task' }).count()) throw new Error('that folder has no board');
    await dialog.getByLabel('Folder', { exact: true }).fill(shop);
    const choice = dialog.getByRole('combobox', { name: 'Kanvas task' });
    await choice.waitFor();
    if ((await choice.getByRole('option').allTextContents()).join() !== 'None,REL-1 Release version 2.4,DOC-1 Describe the refund rules,DOC-2 Update the changelog') throw new Error((await choice.getByRole('option').allTextContents()).join());
    await choice.selectOption('DOC-1');
    await choice.selectOption('DOC-2');
    if ((await dialog.getByLabel('What should it do?').inputValue()) !== 'Work on Kanvas task DOC-2: Update the changelog') return false;
    await shot('board-4-launch');
    await dialog.getByLabel('What should it do?').fill('say The changelog is up to date.');
    await dialog.getByRole('button', { name: 'Launch' }).click();
    await seen(panel.getByText('The changelog is up to date.'));
    await panel.getByRole('button', { name: 'Details', exact: true }).click();
    await seen(panel.getByText('DOC-2 Update the changelog'));
  });

  // --- an agent behind ACP ---
  await check('acp: launching does not promise to ask about every step', async () => {
    await page.getByRole('button', { name: 'New agent', exact: true }).click();
    await dialog.getByLabel('OpenCode').check();
    await dialog.getByText('Name and permissions').click();
    await seen(dialog.getByLabel('As in OpenCode itself'));
    if (await dialog.getByLabel('Ask me about every step').count()) throw new Error('it cannot promise that');
    await dialog.getByLabel('Folder', { exact: true }).fill(shop);
    await dialog.getByLabel('What should it do?').fill('run npm version minor');
    await dialog.getByLabel('Name').fill('Bump the version');
    await dialog.getByRole('button', { name: 'Launch' }).click();
  });
  await check('acp: its request comes to the inbox, with its own word for always', async () => {
    const request = entry('Bump the version');
    await seen(request.getByText('npm version minor', { exact: true }));
    await seen(request.getByText('The agent decides what “Always allow” covers. It may last longer than this session.'));
    await shot('board-5-acp');
    await request.getByRole('button', { name: 'Allow once' }).click();
    await seen(panel.getByText('done', { exact: true }));
  });
  await check('acp: a prompt can be written while it works, and sent when it is done', async () => {
    const field = panel.getByLabel('Prompt'), send = panel.getByRole('button', { name: 'Send', exact: true });
    await field.fill('hang');
    await field.press('Enter');
    await seen(panel.getByText('It takes the next prompt when this turn is over.'));
    await field.fill('what is next');
    await field.press('Enter');
    if (!(await send.isDisabled()) || (await field.inputValue()) !== 'what is next') throw new Error('the draft was lost or sent');
    await panel.getByRole('button', { name: 'Interrupt' }).click();
    await gone(panel.getByText('It takes the next prompt when this turn is over.'));
    await send.click();
    await seen(panel.getByText('You said: what is next'));
  });
  await check('acp: closed and resumed, with the whole conversation', async () => {
    await panel.getByRole('button', { name: 'Details', exact: true }).click();
    await panel.getByRole('button', { name: 'Close this agent' }).click();
    await seen(panel.getByRole('button', { name: 'Resume and send' }));
    await panel.getByRole('button', { name: 'Conversation', exact: true }).click();
    await seen(panel.getByText('You said: what is next'));
    await panel.getByLabel('Prompt').fill('still there');
    await panel.getByRole('button', { name: 'Resume and send' }).click();
    await seen(panel.getByText('You said: still there'));
    if ((await panel.getByText('You said: what is next').count()) !== 1) throw new Error('shown twice');
  });
  await quiet();
} finally {
  kanvas.close();
  await end(demo);
  fs.rmSync(store, { recursive: true, force: true });
}
void keys;
