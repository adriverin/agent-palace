// What one does to talk to an agent, in real Chrome with scripted agents.
import { openDemo } from './chrome.ts';

const ui = await openDemo(), { demo, keys, page, panel, dock, card, seen, gone, signIn, check, quiet, end } = ui;
/** Once lists and sheets have faded in. */
const shot = async (name: string, p = page) => { await p.waitForTimeout(250); await ui.shot(name, p); };
const message = dock.getByLabel('Message', { exact: true });
const session = (key: string) => demo.hub.sessions.get(key)!, dialog = page.getByRole('dialog');
const is = (a: unknown, b: unknown) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${JSON.stringify(a)} instead of ${JSON.stringify(b)}`); };
/** Waits until something in the app is as it should be. */
const until = async (what: string, f: () => unknown) => { for (let i = 0; i < 200; i++) { if (f()) return; await new Promise((r) => setTimeout(r, 20)); } throw new Error(`waited for: ${what}`); };
const choices = (label: string, of = panel) => of.getByLabel(label, { exact: true }).locator('option').allTextContents();

try {
  await signIn();

  // --- effort ---
  await card('Find the refund rounding bug').click();
  const prompt = panel.getByLabel('Prompt');
  await check('agent, model and effort stand above the text', async () => {
    await seen(panel.getByLabel('Effort'));
    const at = async (label: string) => (await panel.getByLabel(label, { exact: true }).boundingBox())!;
    const [who, model, effort, text] = [await at('Continue with'), await at('Model'), await at('Effort'), await at('Prompt')];
    if (![who, model, effort].every((b) => b.y + b.height <= text.y)) throw new Error('not above');
    is(await choices('Effort'), ['Medium effort', 'Low effort', 'High effort', 'Extra high effort', 'Max effort']);
  });
  await shot('talk-1-effort');
  await check('another model has other levels', async () => {
    await panel.getByLabel('Model', { exact: true }).selectOption('haiku');
    is(await choices('Effort'), ['Its default effort', 'Low effort', 'High effort']);
    await panel.getByLabel('Model', { exact: true }).selectOption('claude-opus-5-5');
    await gone(panel.getByLabel('Effort'));
    await panel.getByLabel('Model', { exact: true }).selectOption('');
  });
  await check('it holds from the next prompt on, and stays', async () => {
    await panel.getByLabel('Effort').selectOption('high');
    await prompt.fill('say with more thought');
    await prompt.press('Enter');
    await until('the new level', () => session(keys.finished).effort === 'high');
    await page.waitForFunction(() => document.querySelector<HTMLSelectElement>('.composer select[aria-label=Effort]')!.selectedOptions[0]!.textContent === 'High effort');
  });
  await check('an agent without such a setting shows no list', async () => {
    const all = demo.codex.offers;
    demo.codex.offers = all.map(({ efforts: _, effort: __, ...m }) => m);
    await page.reload();
    await card('Format the landing page').click();
    await seen(panel.getByLabel('Model', { exact: true }));
    if (await panel.getByLabel('Effort').count()) throw new Error('there is one');
    demo.codex.offers = all;
    await page.reload();
  });
  // --- an empty context ---
  const cleared = panel.locator('.cut'), ask = page.getByRole('alertdialog', { name: 'Clear the context' });
  await check('the context is cleared only after a question', async () => {
    await card('Find the refund rounding bug').click();
    await panel.getByRole('button', { name: 'Clear context' }).click();
    await seen(ask.getByText('This cannot be undone.'));
    await shot('talk-7-clear');
    await ask.getByRole('button', { name: 'Cancel' }).click();
    is(session(keys.finished).earlier, []);
    await prompt.fill('/cle');
    await seen(panel.getByRole('option', { name: /\/clear/ }));
    await prompt.fill('/clear');
    await prompt.press('Enter');
    await ask.getByRole('button', { name: 'Clear context' }).click();
    await seen(cleared);
    if (await prompt.inputValue()) throw new Error('the command is still there');
  });
  await check('what was said stays above a line, and the agent goes on below it', async () => {
    await seen(panel.getByText('say with more thought'));
    await prompt.fill('say all new');
    await prompt.press('Enter');
    await seen(panel.getByText('all new', { exact: true }));
    const [line, before, after] = await Promise.all([cleared, panel.getByText('say with more thought'), panel.getByText('all new', { exact: true })].map(async (l) => (await l.boundingBox())!.y));
    if (!(before! < line! && line! < after!)) throw new Error(`${before} ${line} ${after}`);
    const s = session(keys.finished);
    is([s.name, s.effort, s.earlier.length], ['Find the refund rounding bug', 'high', 1]);
  });
  await shot('talk-8-cleared');
  await check('one at work is interrupted for it, also from its details and from the message bar', async () => {
    await prompt.fill('hang');
    await prompt.press('Enter');
    await until('work', () => session(keys.finished).execution === 'working');
    await panel.getByRole('button', { name: 'Details' }).click();
    await panel.getByRole('group', { name: 'Details' }).getByRole('button', { name: 'Clear context' }).click();
    await seen(ask.getByText('It is at work, and this interrupts it.'));
    await shot('talk-9-details');
    await ask.getByRole('button', { name: 'Clear context' }).click();
    await until('a second time', () => session(keys.finished).earlier.length === 2);
    await gone(ask);
    await panel.getByRole('button', { name: 'Conversation', exact: true }).click();
    await seen(cleared.nth(1));
    is(await panel.getByRole('button', { name: 'Clear context' }).count(), 0);
  });
  await check('the message bar has the same above its text', async () => {
    await page.keyboard.press('Escape');
    await message.click();
    const effort = dock.getByLabel('Effort');
    await seen(effort);
    if ((await effort.boundingBox())!.y > (await message.boundingBox())!.y) throw new Error('not above');
    await effort.selectOption('max');
    await message.fill('say it is all fine');
  });
  await shot('talk-2-dock');
  await check('a conversation about a project begins with that effort', async () => {
    await message.press('Enter');
    await until('the conversation', () => [...demo.hub.sessions.values()].some((s) => s.chat && s.effort === 'max'));
  });
  await check('there, too, /clear asks first', async () => {
    const chat = () => [...demo.hub.sessions.values()].find((s) => s.chat)!;
    await until('its answer', () => chat().said === 'it is all fine');
    await message.fill('/clear');
    await seen(dock.locator('button.send:enabled'));
    await message.press('Enter');
    await seen(dock.getByText('This cannot be undone.'));
    await shot('talk-10-dock-clear');
    await dock.getByRole('button', { name: 'Clear context' }).click();
    await until('an empty one', () => chat().earlier.length === 1);
    await seen(page.getByRole('region', { name: /^About/ }).locator('.cut'));
    is(await message.inputValue(), '');
  });
  await page.keyboard.press('Escape');
  await check('a new agent can be given an effort, and one that starts later', async () => {
    await page.getByRole('button', { name: 'New agent', exact: true }).first().click();
    await dialog.getByLabel('Effort').selectOption('xhigh');
    await dialog.getByLabel('What should it do?').fill('say ready');
    await dialog.getByLabel('Folder').first().fill(`${ui.folder}/shop`);
    await shot('talk-3-new-agent');
    await dialog.getByRole('button', { name: 'Later' }).click();
    await dialog.getByRole('button', { name: 'Plan it' }).click();
    await until('the card', () => [...demo.hub.chain.planned.values()].some((p) => p.effort === 'xhigh'));
    await card('say ready').click();
    is(await panel.getByLabel('Effort').inputValue(), 'xhigh');
    await panel.getByLabel('Model', { exact: true }).selectOption('haiku');
    await until('a level that the model has', () => [...demo.hub.chain.planned.values()].every((p) => !p.effort));
    await panel.getByLabel('Effort').selectOption('high');
    await until('the level', () => [...demo.hub.chain.planned.values()].some((p) => p.effort === 'high'));
  });
  await shot('talk-4-later');
  await check('it starts with that', async () => {
    await panel.getByRole('button', { name: 'Send and start' }).click();
    await until('the agent', () => [...demo.hub.sessions.values()].some((s) => s.name === 'say ready' && s.effort === 'high' && s.model === 'claude-haiku-5-5'));
  });
  await check('phone: they stand above the text too, and fit', async () => {
    const phone = await ui.phone('dark');
    await phone.getByRole('button').filter({ hasText: 'Find the refund rounding bug' }).first().click();
    const p = phone.getByRole('complementary'), effort = (await p.getByLabel('Effort').boundingBox())!, text = (await p.getByLabel('Prompt').boundingBox())!;
    await shot('talk-5-phone', phone);
    if (effort.y > text.y || effort.x + effort.width > 390) throw new Error(JSON.stringify(effort));
    await phone.keyboard.press('Escape');
    await phone.getByRole('form', { name: 'Message agents' }).getByLabel('Message', { exact: true }).click();
    await shot('talk-6-phone-dock', phone);
    await phone.context().close();
  });
  await quiet();
} finally {
  await end();
}
