// What one does to talk to an agent, in real Chrome with scripted agents.
import type { Locator } from 'playwright-core';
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
    const [who, effort, text] = [(await ui.answers(panel).boundingBox())!, await at('Effort'), await at('Prompt')];
    if (![who, effort].every((b) => b.y + b.height <= text.y)) throw new Error('not above');
    is(await choices('Effort'), ['Low effort', 'Medium effort', 'High effort', 'Extra high effort', 'Max effort']);
  });
  await shot('talk-1-effort');
  await check('another model has other levels', async () => {
    await ui.choose(panel, 'Model', 'Haiku 5.5');
    is(await choices('Effort'), ['Its own effort', 'Low effort', 'High effort']);
    await ui.choose(panel, 'Model', 'Opus 5.5');
    await gone(panel.getByLabel('Effort'));
    await ui.choose(panel, 'Model', 'Opus 5.6');
  });
  await check('it holds from the next prompt on, and stays', async () => {
    await panel.getByLabel('Effort').selectOption('high');
    await prompt.fill('say with more thought');
    await prompt.press('Enter');
    await until('the new level', () => session(keys.finished).effort === 'high');
    await page.waitForFunction(() => document.querySelector<HTMLSelectElement>('.composer select[aria-label=Effort]')!.selectedOptions[0]!.textContent === 'High effort');
  });
  await check('one at work changes its effort at once, without a message', async () => {
    // The field is emptied once the prompt before has gone. Until then nothing else can be sent.
    await until('the answer before', () => session(keys.finished).said === 'with more thought');
    await page.waitForFunction(() => document.querySelector<HTMLTextAreaElement>('.composer textarea')!.value === '');
    await prompt.fill('hang');
    await prompt.press('Enter');
    await until('work', () => session(keys.finished).execution === 'working');
    await panel.getByLabel('Effort').selectOption('low');
    await until('the new level', () => session(keys.finished).effort === 'low');
    await seen(panel.getByText(/^Low effort /));
    is([session(keys.finished).execution, session(keys.finished).prompt], ['working', 'hang']);
    await shot('talk-14-effort-at-work');
    await panel.getByLabel('Effort').selectOption('high');
    await until('the level before', () => session(keys.finished).effort === 'high');
    await panel.getByRole('button', { name: 'Interrupt' }).click();
    await until('its end', () => session(keys.finished).execution !== 'working');
    await gone(panel.getByText(/^High effort /));
  });
  await check('an agent without such a setting shows no list', async () => {
    const all = demo.codex.offers;
    demo.codex.offers = all.map(({ efforts: _, effort: __, ...m }) => m);
    await page.reload();
    await card('Format the landing page').click();
    await ui.offers(panel, 'Model');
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
  await check('the message bar and the conversation look the same', async () => {
    const look = (at: Locator) => at.locator('xpath=descendant-or-self::*[contains(concat(" ", @class, " "), " writer ")]').evaluate((w) => ['', '.send', '.attach', 'textarea', '.engine-now', '.writer-row'].map((q) => {
      const s = getComputedStyle(q ? w.querySelector(q)! : w);
      return [q, s.borderRadius, s.padding, s.fontSize, s.lineHeight, ...(q === '.send' || q === '.attach' ? [s.width, s.height, s.backgroundColor] : [])].join(' ');
    }));
    is(await look(panel), await look(dock));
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
  await check('there, too, one at work changes its effort at once', async () => {
    const chat = () => [...demo.hub.sessions.values()].find((s) => s.chat)!;
    await message.fill('hang');
    await message.press('Enter');
    await until('work', () => chat().execution === 'working');
    await dock.getByLabel('Effort').selectOption('low');
    await until('the new level', () => chat().effort === 'low');
    await seen(dock.getByText(/^New effort /));
    is([chat().execution, await message.inputValue()], ['working', '']);
    await demo.hub.interrupt(chat().key);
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
    await ui.choose(panel, 'Model', 'Haiku 5.5');
    await until('a level that the model has', () => [...demo.hub.chain.planned.values()].every((p) => !p.effort));
    await panel.getByLabel('Effort').selectOption('high');
    await until('the level', () => [...demo.hub.chain.planned.values()].some((p) => p.effort === 'high'));
  });
  await shot('talk-4-later');
  await check('it starts with that', async () => {
    await panel.getByRole('button', { name: 'Send and start' }).click();
    await until('the agent', () => [...demo.hub.sessions.values()].some((s) => s.name === 'say ready' && s.effort === 'high' && s.model === 'claude-haiku-5-5'));
  });
  // --- what new agents start with ---
  const settings = async (p = page) => { await p.getByRole('button', { name: 'More', exact: true }).click(); await p.getByRole('button', { name: 'Settings', exact: true }).click(); };
  const picked = (l: Locator) => l.evaluate((x) => (x as HTMLSelectElement).selectedOptions[0]!.textContent);
  await check('the settings have a model and an effort for the new agents of each account, medium at first', async () => {
    await page.keyboard.press('Escape');
    await settings();
    for (const [name, own] of [['Claude', 'Opus 5.6, its own choice'], ['Codex', 'GPT-6.3-Astra, its own choice'], ['Claude (account2)', 'Opus 5.6, its own choice']]) {
      await page.waitForFunction((l) => (document.querySelector<HTMLSelectElement>(`select[aria-label="${l}"]`)?.options.length ?? 0) > 0, `Effort of new agents: ${name}`);
      is([await picked(dialog.getByLabel(`Model of new agents: ${name}`, { exact: true })), await picked(dialog.getByLabel(`Effort of new agents: ${name}`, { exact: true }))], [own, 'Medium effort']);
    }
    await dialog.getByLabel('Effort of new agents: Claude', { exact: true }).scrollIntoViewIfNeeded();
    await shot('talk-15-settings');
    await dialog.getByLabel('Model of new agents: Claude', { exact: true }).selectOption('sonnet');
    await until('the model', () => demo.hub.settings.starting.claude?.model === 'sonnet');
    await seen(dialog.locator('select[aria-label="Effort of new agents: Claude"]:enabled'));
    await dialog.getByLabel('Effort of new agents: Claude', { exact: true }).selectOption('high');
    await until('both', () => JSON.stringify(demo.hub.settings.starting) === '{"claude":{"model":"sonnet","effort":"high"}}');
    await page.keyboard.press('Escape');
  });
  await check('a new agent shows them as chosen, each level once, and starts with them', async () => {
    await page.getByRole('button', { name: 'New agent', exact: true }).first().click();
    await seen(dialog.getByLabel('Effort'));
    is([await picked(dialog.getByLabel('Model', { exact: true })), await picked(dialog.getByLabel('Effort'))], ['Sonnet 5.6', 'High effort']);
    is(await choices('Effort', dialog), ['Low effort', 'Medium effort', 'High effort', 'Extra high effort', 'Max effort']);
    is((await dialog.getByLabel('Model', { exact: true }).locator('option').allTextContents()).join(), 'Opus 5.6,Sonnet 5.6,Haiku 5.5,Opus 5.5,Other…');
    await shot('talk-16-new-agent-set');
    await dialog.getByLabel('Model', { exact: true }).selectOption('haiku');
    is(await choices('Effort', dialog), ['Low effort', 'High effort']);
    await dialog.getByLabel('Model', { exact: true }).selectOption('');
    await dialog.getByLabel('What should it do?').fill('say as set');
    await dialog.getByLabel('Folder').first().fill(`${ui.folder}/shop`);
    await dialog.getByRole('button', { name: 'Launch', exact: true }).click();
    await until('the agent', () => [...demo.hub.sessions.values()].some((s) => s.name === 'say as set' && s.model === 'claude-sonnet-5-6' && s.effort === 'high'));
  });
  await check('phone: the settings and the form for a new agent fit', async () => {
    const phone = await ui.phone(), sheet = phone.getByRole('dialog');
    await settings(phone);
    const effort = sheet.getByLabel('Effort of new agents: Claude', { exact: true });
    await seen(effort);
    await sheet.getByLabel('Effort of new agents: Claude (account2)', { exact: true }).scrollIntoViewIfNeeded();
    await shot('talk-17-phone-settings', phone);
    const b = (await effort.boundingBox())!;
    if (b.x < 0 || b.x + b.width > 390 || (await sheet.evaluate((d) => d.scrollWidth > d.clientWidth))) throw new Error(JSON.stringify(b));
    await phone.keyboard.press('Escape');
    await phone.getByRole('button', { name: 'New agent', exact: true }).first().click();
    await seen(sheet.getByLabel('Effort'));
    await shot('talk-18-phone-new-agent', phone);
    is(await picked(sheet.getByLabel('Effort')), 'High effort');
    await phone.context().close();
  });
  demo.hub.set({ starting: { claude: {} } });
  // --- a large text ---
  const high = async (l = dialog.getByLabel('What should it do?')) => (await l.boundingBox())!.height;
  await check('the field for a new agent grows with its text, up to a limit', async () => {
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'New agent', exact: true }).click();
    const field = dialog.getByLabel('What should it do?'), first = await high();
    await field.fill('A line of the prompt\n'.repeat(9));
    const more = await high();
    await field.fill('A line of the prompt\n'.repeat(80));
    const most = await high();
    if (!(more > first + 40 && most > more && most <= 900 * 0.41)) throw new Error(`${first} ${more} ${most}`);
  });
  await check('it can be dragged, and made large', async () => {
    const field = dialog.getByLabel('What should it do?'), before = await high(), handle = (await dialog.getByRole('separator', { name: 'Height of the field' }).boundingBox())!;
    await page.mouse.move(handle.x + handle.width / 2, handle.y + 7);
    await page.mouse.down();
    await page.mouse.move(handle.x + handle.width / 2, handle.y - 93, { steps: 5 });
    await page.mouse.up();
    if (Math.abs((await high()) - (before - 100)) > 3) throw new Error(`${before} to ${await high()}`);
    await dialog.getByRole('separator', { name: 'Height of the field' }).press('ArrowDown');
    if (Math.abs((await high()) - (before - 76)) > 3) throw new Error(`key: ${await high()}`);
    await dialog.getByRole('button', { name: 'Larger field' }).click();
    if ((await high()) < 540 || (await field.boundingBox())!.width < 800) throw new Error(`large: ${JSON.stringify(await field.boundingBox())}`);
    await shot('talk-11-large');
    await field.press('Escape');
    await seen(dialog.getByRole('button', { name: 'Larger field' }));
    await page.emulateMedia({ colorScheme: 'dark' });
    await shot('talk-12-grown-dark');
    await page.emulateMedia({ colorScheme: 'light' });
  });
  await check('the same for an agent that starts later', async () => {
    await dialog.getByRole('button', { name: 'Later', exact: true }).click();
    await dialog.getByLabel('Name').fill('A long one');
    await dialog.getByLabel('Folder').first().fill(`${ui.folder}/shop`);
    await dialog.getByRole('button', { name: 'Plan it' }).click();
    await card('A long one').click();
    const before = await high(prompt), handle = (await panel.getByRole('separator', { name: 'Height of the field' }).boundingBox())!;
    await page.mouse.move(handle.x + 100, handle.y + 7);
    await page.mouse.down();
    await page.mouse.move(handle.x + 100, handle.y - 53, { steps: 5 });
    await page.mouse.up();
    if (Math.abs((await high(prompt)) - (before + 60)) > 3) throw new Error(`${before} to ${await high(prompt)}`);
    await panel.getByRole('button', { name: 'Larger field' }).click();
    if ((await high(prompt)) < 540) throw new Error('not large');
    await shot('talk-13-later-large');
    await panel.getByRole('button', { name: 'Smaller field' }).click();
    await page.keyboard.press('Escape');
  });
  await check('phone: they stand above the text too, and fit', async () => {
    const phone = await ui.phone('dark');
    await phone.getByRole('button').filter({ hasText: 'Find the refund rounding bug' }).first().click();
    const p = phone.getByRole('complementary'), effort = (await p.getByLabel('Effort').boundingBox())!, text = (await p.getByLabel('Prompt').boundingBox())!;
    await shot('talk-5-phone', phone);
    if (effort.y > text.y || effort.x + effort.width > 390) throw new Error(JSON.stringify(effort));
    await phone.keyboard.press('Escape');
    await phone.getByRole('button', { name: /^Write a message/ }).click();
    await phone.getByRole('form', { name: 'Message agents' }).getByLabel('Message', { exact: true }).click();
    await shot('talk-6-phone-dock', phone);
    await phone.context().close();
  });
  await quiet();
} finally {
  await end();
}
