// The files with instructions for agents, in real Chrome with scripted agents. They lie in a folder of the check.
import fs from 'node:fs';
import path from 'node:path';
import { openDemo } from './chrome.ts';

const ui = await openDemo(), { folder, page, seen, gone, show, signIn, check, quiet, end } = ui;
const shot = async (name: string, p = page) => { await p.waitForTimeout(250); await ui.shot(name, p); };
const is = (a: unknown, b: unknown) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${JSON.stringify(a)} instead of ${JSON.stringify(b)}`); };
const until = async (what: string, f: () => unknown) => { for (let i = 0; i < 200; i++) { if (await f()) return; await new Promise((r) => setTimeout(r, 20)); } throw new Error(`waited for: ${what}`); };
const shop = path.join(folder, 'shop'), at = (f: string) => path.join(shop, f), read = (f: string) => fs.readFileSync(at(f), 'utf8');
const dialog = page.getByRole('dialog', { name: 'Instructions for agents' }), row = (name: string | RegExp) => dialog.getByRole('button', { name }), save = dialog.getByRole('button', { name: 'Save', exact: true });

try {
  fs.writeFileSync(at('AGENTS.md'), '# Shop\n\nRun `npm test` before you commit.\nNever change prices.\n');
  fs.writeFileSync(path.join(folder, '.claude/CLAUDE.md'), 'Answer in short sentences.\n');
  await signIn();

  await check('they open from the project, and say who reads what', async () => {
    await show('shop');
    await page.getByRole('button', { name: 'Instructions for agents', exact: true }).click();
    await seen(dialog.getByLabel('Text of AGENTS.md'));
    is(await dialog.getByLabel('Project').inputValue(), 'shop');
    is(await dialog.locator('.which strong').allTextContents(), ['CLAUDE.md', 'CLAUDE.local.md', 'AGENTS.md', 'CLAUDE.md', 'AGENTS.md', 'CLAUDE.md']);
    await seen(dialog.getByText(/^Read by Claude and Codex, not by Claude \(account2\)\. Many other agents/));
    await seen(dialog.getByText('Claude: Read as long as there is no CLAUDE.md.'));
    await seen(dialog.getByText(/have begun already, so a change reaches them only in a new conversation/));
  });
  await shot('guides-1');
  await check('a change is saved', async () => {
    const field = dialog.getByLabel('Text of AGENTS.md');
    await field.fill(`${read('AGENTS.md')}Ask before you add a package.\n`);
    await seen(row(/AGENTS\.md\s*Not saved/));
    await field.press('Meta+s');
    await seen(dialog.getByRole('status').getByText('Saved'));
    is(read('AGENTS.md').split('\n').length, 6);
  });
  await check('a new CLAUDE.md brings AGENTS.md in', async () => {
    await row(/^CLAUDE\.md\s*Not there yet/).first().click();
    await dialog.getByRole('button', { name: 'Create CLAUDE.md' }).click();
    is(await dialog.getByLabel('Text of CLAUDE.md').inputValue(), '@AGENTS.md\n');
    await shot('guides-2-new');
    await dialog.getByRole('button', { name: 'Create', exact: true }).click();
    await until('the file', () => fs.existsSync(at('CLAUDE.md')));
    await row(/^AGENTS\.md/).first().click();
    await seen(dialog.getByText('Claude and Claude (account2): CLAUDE.md brings it in.'));
  });
  await check('what was changed elsewhere is not overwritten', async () => {
    const field = dialog.getByLabel('Text of AGENTS.md'), before = read('AGENTS.md');
    await field.fill(before.replace('Never change prices.', 'Never change prices or taxes.'));
    fs.writeFileSync(at('AGENTS.md'), before.replace('# Shop', '# The shop'));
    await save.click();
    await seen(dialog.getByText('This file was changed elsewhere while you were writing.'));
    is(read('AGENTS.md').split('\n')[0], '# The shop');
    is(await save.isDisabled(), true);
    await shot('guides-3-changed');
    await dialog.getByRole('button', { name: 'Go on with my text' }).click();
    await field.fill(read('AGENTS.md').replace('Never change prices.', 'Never change prices or taxes.'));
    await save.click();
    await seen(dialog.getByRole('status').getByText('Saved'));
    is(read('AGENTS.md').includes('# The shop') && read('AGENTS.md').includes('taxes'), true);
  });
  await check('what was typed stays when the sheet closes', async () => {
    await row(/^CLAUDE\.md\s*Claude \(account2\)/).click();
    await dialog.getByRole('button', { name: 'Create CLAUDE.md' }).click();
    await dialog.getByLabel('Text of CLAUDE.md').fill('Be brief.');
    await page.keyboard.press('Escape');
    await gone(dialog);
    is(fs.existsSync(path.join(folder, '.claude-account2/CLAUDE.md')), false);
    await ui.more('Instructions for agents');
    await row(/^CLAUDE\.md\s*Claude \(account2\)\s*Not saved/).click();
    await dialog.getByRole('button', { name: 'Create', exact: true }).click();
    await until('the file', () => fs.existsSync(path.join(folder, '.claude-account2/CLAUDE.md')));
  });
  await check('a link says where it leads, and stays one', async () => {
    fs.rmSync(at('CLAUDE.md'));
    fs.symlinkSync('AGENTS.md', at('CLAUDE.md'));
    await page.evaluate(() => dispatchEvent(new Event('focus')));
    await row(/^CLAUDE\.md\s*Link to AGENTS\.md/).click();
    await seen(dialog.getByText('Read by Claude, Claude (account2) and Codex.', { exact: true }));
    await dialog.getByLabel('Text of CLAUDE.md').fill('One for both.\n');
    await save.click();
    await until('the file', () => read('AGENTS.md') === 'One for both.\n');
    is(fs.lstatSync(at('CLAUDE.md')).isSymbolicLink(), true);
    await page.emulateMedia({ colorScheme: 'dark' });
    await shot('guides-4-dark');
    await page.emulateMedia({ colorScheme: 'light' });
    await page.keyboard.press('Escape');
  });
  await check('phone: they can be read and changed there, too', async () => {
    const phone = await ui.phone(), sheet = phone.getByRole('dialog', { name: 'Instructions for agents' });
    await ui.more('Instructions for agents', phone);
    await sheet.getByLabel('Project').selectOption('shop');
    await sheet.getByRole('button', { name: /^AGENTS\.md/ }).first().click();
    await sheet.getByLabel('Text of AGENTS.md').fill('From the phone.\n');
    await sheet.getByRole('button', { name: 'Save', exact: true }).click();
    await until('the file', () => read('AGENTS.md') === 'From the phone.\n');
    await shot('guides-5-phone', phone);
    const wide = await sheet.evaluate((d) => d.scrollWidth - d.clientWidth);
    if (wide > 0) throw new Error(`${wide} too wide`);
    await phone.context().close();
  });
  await quiet();
} finally {
  await end();
}
