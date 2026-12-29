// Files and images that go with a prompt, and those that an agent looks at, in real Chrome with scripted agents.
import fs from 'node:fs';
import path from 'node:path';
import type { Locator } from 'playwright-core';
import { readFiles } from '@acc/core/signature';
import { openDemo } from './chrome.ts';

let window: string[] = [];
const ui = await openDemo({ chooseFiles: async () => window }), { demo, keys, folder, page, panel, dock, card, seen, gone, signIn, check, quiet, end } = ui;
const shot = async (name: string, p = page) => { await p.waitForTimeout(250); await ui.shot(name, p); };
const session = (key: string) => demo.hub.sessions.get(key)!, dialog = page.getByRole('dialog'), prompt = panel.getByLabel('Prompt');
const is = (a: unknown, b: unknown) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${JSON.stringify(a)} instead of ${JSON.stringify(b)}`); };
const until = async (what: string, f: () => unknown) => { for (let i = 0; i < 200; i++) { if (await f()) return; await new Promise((r) => setTimeout(r, 20)); } throw new Error(`waited for: ${what}`); };
const chips = (of: Locator) => of.locator('ul.files:not(.given)'), names = (of: Locator) => chips(of).locator('.name').allTextContents();
/** What the browser gives a page when files are dropped or pasted. */
const carrying = (files: { name: string; type: string; data: Buffer }[], text: Record<string, string> = {}, p = page) => p.evaluateHandle(({ files, text }) => {
  const d = new DataTransfer();
  for (const f of files) d.items.add(new File([Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0))], f.name, { type: f.type }));
  for (const [type, s] of Object.entries(text)) d.setData(type, s);
  return d;
}, { files: files.map((f) => ({ ...f, data: f.data.toString('base64') })), text });
const paste = async (field: Locator, ...what: Parameters<typeof carrying>) => { const data = await carrying(...what); await field.evaluate((el, clipboardData) => el.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true })), data); };
const drop = async (on: Locator, ...what: Parameters<typeof carrying>) => { const dataTransfer = await carrying(...what); await on.dispatchEvent('dragenter', { dataTransfer }); await on.dispatchEvent('dragover', { dataTransfer }); return () => on.dispatchEvent('drop', { dataTransfer }); };
const last = async (key: string) => (await demo.hub.history(key)).findLast((i) => i.role === 'user')!;

try {
  await signIn();
  await seen(card('Find the refund rounding bug'));
  const screen = await page.screenshot(), image = { name: 'image.png', type: 'image/png', data: screen };
  demo.claude.screen = { type: 'image/png', data: screen.toString('base64') };
  const shop = path.join(folder, 'shop');

  // --- in a conversation ---
  await card('Find the refund rounding bug').click();
  await check('a screenshot from the clipboard becomes a chip with a small view', async () => {
    await paste(prompt, [image]);
    await until('it to arrive', async () => demo.hub.files && (await chips(panel).locator('progress').count()) === 0);
    const [name] = await names(panel);
    if (!/^Screenshot \d\d\.\d\d\.\d\d\.png$/.test(name!)) throw new Error(name);
    await seen(chips(panel).locator('img'));
  });
  await check('text that comes with a picture of itself stays text', async () => {
    await paste(prompt, [image], { 'text/plain': 'a cell', 'text/html': '<b>a cell</b>' });
    is((await names(panel)).length, 1);
  });
  await check('files can be dropped anywhere on the panel, and the place shows it', async () => {
    const put = await drop(panel.getByRole('log'), [{ name: 'orders of may.csv', type: 'text/csv', data: Buffer.from('a,b\n'.repeat(400_000)) }]);
    await seen(page.locator('.panel.dropping'));
    await shot('files-1-drop');
    await put();
    await gone(page.locator('.panel.dropping'));
    await until('all of it', async () => (await chips(panel).locator('progress').count()) === 0 && (await names(panel)).length === 2);
  });
  await check('a path in the project folder is found while one types', async () => {
    await panel.getByRole('button', { name: 'Add files', exact: true }).click();
    await panel.getByLabel('Path of a file').fill('refund');
    await seen(panel.getByRole('list', { name: 'Files found' }).getByRole('button', { name: /^refund\.ts/ }));
    await shot('files-2-path');
    await panel.getByLabel('Path of a file').press('Enter');
    is((await names(panel))[2], 'refund.ts');
  });
  await check('the window of macOS gives paths, and one can be taken back', async () => {
    window = [path.join(shop, 'notes.txt'), path.join(shop, 'README.md')];
    await panel.getByRole('button', { name: 'Add files', exact: true }).click();
    await panel.getByRole('button', { name: 'Link files on this Mac…' }).click();
    await until('both', async () => (await names(panel)).length === 5);
    await panel.getByRole('button', { name: 'Remove README.md' }).click();
    is((await names(panel)).slice(2), ['refund.ts', 'notes.txt']);
  });
  await shot('files-3-chips');
  await check('they stay when one looks at something else', async () => {
    await page.keyboard.press('Escape');
    await card('Format the landing page').click();
    is(await panel.getByRole('list', { name: 'Files' }).count(), 0);
    await card('Find the refund rounding bug').click();
    is((await names(panel)).length, 4);
  });
  await check('they are sent, and stand in the conversation', async () => {
    await prompt.fill('say I see what you mean.');
    await prompt.press('Enter');
    await until('the answer', () => session(keys.finished).said === 'I see what you mean.');
    const said = await last(keys.finished), { files } = readFiles(said.text);
    is([said.images, files.length, files[0]!.seen, files[1]!.seen ?? false], [1, 4, true, false]);
    is(fs.statSync(files[1]!.path).size, 1_600_000);
    const mine = panel.locator('.message.user').last();
    await seen(mine.locator('.pictures img'));
    is(await mine.locator('.files .name').allTextContents(), ['orders of may.csv', 'refund.ts', 'notes.txt']);
    is(await mine.locator('p.plain').textContent(), 'say I see what you mean.');
    is(await panel.locator('.composer').getByRole('list', { name: 'Files' }).count(), 0);
  });
  await shot('files-4-sent');

  // --- what an agent looked at ---
  await check('an image that the agent looked at is shown once its step is unfolded, and large on a click', async () => {
    await prompt.fill('look');
    await prompt.press('Enter');
    const step = panel.locator('details.tool').filter({ hasText: 'screenshot' });
    await seen(step.getByText('image', { exact: true }));
    is(await step.locator('img').count(), 0);
    await step.locator('summary').click();
    await seen(step.locator('img'));
    await shot('files-5-step');
    await step.getByRole('button', { name: 'Show Image large' }).click();
    const large = page.getByRole('dialog', { name: 'Image' });
    await seen(large.locator('img'));
    await shot('files-6-large');
    await page.keyboard.press('Escape');
    await gone(large);
    await seen(panel); // Escape closed only the image
  });
  await check('the page cannot get another file', async () => {
    const c = await demo.client(), file = path.join(shop, 'secret.png');
    fs.writeFileSync(file, screen);
    const key = keys.finished, tries = [c.call('preview', { path: file }), c.call('image', { key, item: file, n: 0 }), c.call('image', { key, item: '../../etc/passwd', n: 0 })];
    is(await Promise.all(tries), [null, null, null]);
    c.close();
  });
  await page.reload();
  await check('all of it is still there after the page was loaded again', async () => {
    await card('Find the refund rounding bug').click();
    await seen(panel.locator('.message.user .pictures img'));
    await page.emulateMedia({ colorScheme: 'dark' });
    await shot('files-7-dark');
    await page.emulateMedia({ colorScheme: 'light' });
    await page.keyboard.press('Escape');
  });

  // --- in the message bar ---
  await check('the message bar takes them too, also without a word', async () => {
    await page.getByRole('button', { name: /^Message/ }).first().click().catch(() => {});
    await dock.getByRole('button', { name: /^To: / }).click();
    await dock.getByRole('list', { name: 'website' }).getByRole('button', { name: /^Format the landing page/ }).click();
    const field = dock.getByLabel('Message', { exact: true });
    await paste(field, [image]);
    await until('it to arrive', async () => (await chips(dock).locator('progress').count()) === 0 && (await names(dock)).length === 1);
    await shot('files-8-dock');
    await dock.getByRole('button', { name: 'Send', exact: true }).click();
    await until('it to be sent', async () => (await last(keys.ask)).images === 1);
    await until('the bar to be empty', async () => (await dock.getByRole('list', { name: 'Files' }).count()) === 0);
  });

  // --- with a new agent ---
  await check('a new agent starts with files', async () => {
    await page.getByRole('button', { name: 'New agent', exact: true }).click();
    await dialog.getByLabel('Folder').first().fill(shop);
    await dialog.getByLabel('What should it do?').fill('say Looks fine.');
    const put = await drop(dialog.getByLabel('What should it do?'), [image]);
    await shot('files-9-new-drop');
    await put();
    await until('it to arrive', async () => (await names(dialog)).length === 1 && (await chips(dialog).locator('progress').count()) === 0);
    await dialog.getByRole('button', { name: 'Add files', exact: true }).click();
    await dialog.getByLabel('Path of a file').fill('README.md');
    await dialog.getByLabel('Path of a file').press('Enter');
    await shot('files-10-new');
    await dialog.getByRole('button', { name: 'Launch', exact: true }).click();
    await seen(panel.getByText('Looks fine.', { exact: true }));
    await seen(panel.locator('.message.user .pictures img'));
    await page.keyboard.press('Escape');
  });
  await check('one that starts later keeps them on its card', async () => {
    await page.getByRole('button', { name: 'New agent', exact: true }).click();
    await dialog.getByLabel('Folder').first().fill(shop);
    await dialog.getByLabel('What should it do?').fill('say Read them.');
    await dialog.getByRole('button', { name: 'Later', exact: true }).click();
    await paste(dialog.getByLabel('What should it do?'), [image]);
    await until('it to arrive', async () => (await names(dialog)).length === 1 && (await chips(dialog).locator('progress').count()) === 0);
    await dialog.getByRole('button', { name: 'Plan it' }).click();
    await gone(dialog);
    const planned = () => [...demo.hub.chain.planned.values()].find((p) => p.prompt === 'say Read them.');
    is(planned()!.files!.length, 1);
    await page.reload();
    await card('say Read them.').click();
    await seen(chips(panel).locator('img'));
    await panel.getByRole('button', { name: 'Add files', exact: true }).click();
    await panel.getByLabel('Path of a file').fill('README.md');
    await panel.getByLabel('Path of a file').press('Enter');
    await until('the card to have both', () => planned()!.files!.length === 2);
    await shot('files-11-later');
    await panel.getByRole('button', { name: /^Remove Screenshot/ }).click();
    await until('the card to have one', () => planned()!.files!.length === 1);
    await panel.getByRole('button', { name: 'Send and start' }).click();
    await seen(panel.getByText('Read them.', { exact: true }));
    is(await panel.locator('.message.user .files .name').allTextContents(), ['README.md']);
    is(await panel.locator('.composer').getByRole('list', { name: 'Files' }).count(), 0);
    await page.keyboard.press('Escape');
  });

  // --- from a phone, over its encrypted connection ---
  await check('phone: a photo is added and sent', async () => {
    const phone = await ui.phone('dark'), p = phone.getByRole('complementary');
    await phone.getByRole('button').filter({ hasText: 'Find the refund rounding bug' }).first().click();
    await p.getByRole('button', { name: 'Add files', exact: true }).click();
    is(await p.getByRole('button', { name: 'Link files on this Mac…' }).count(), 0);
    await shot('files-12-phone-add', phone);
    await p.getByLabel('Files to add').setInputFiles([{ name: 'IMG_1.png', mimeType: 'image/png', buffer: screen }, { name: 'big.bin', mimeType: 'application/octet-stream', buffer: Buffer.alloc(3_000_000, 7) }]);
    await until('both to arrive', async () => (await names(p)).length === 2 && (await chips(p).locator('progress').count()) === 0);
    await shot('files-13-phone-chips', phone);
    await p.getByLabel('Prompt').fill('say From the phone.');
    await p.getByRole('button', { name: 'Send', exact: true }).click();
    await until('the answer', () => session(keys.finished).said === 'From the phone.');
    const { files } = readFiles((await last(keys.finished)).text);
    is(fs.statSync(files[1]!.path).size, 3_000_000);
    is(fs.readFileSync(files[0]!.path).equals(screen), true);
    await seen(p.locator('.message.user').last().locator('img'));
    await shot('files-14-phone-sent', phone);
    await phone.context().close();
  });
  await quiet();
} finally {
  await end();
}
