// The app is killed at work, and started again: what is on the page is what was there before, and whoever was
// interrupted goes on with one press. The app is a process of its own here (`--app`), because this one lives on.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { chromium, type Page } from 'playwright-core';
import { FakeProvider } from '@acc/core/testing';
import { Store } from '@acc/daemon';
import { fill, startDemo } from './demo.ts';

const value = (name: string) => { const at = process.argv.indexOf(name); return at < 0 ? undefined : process.argv[at + 1]; };
if (value('--app')) await app(value('--app')!, Number(value('--port')));
else await check();

/** What the providers have is in a file, because they outlive the app. Their agents do not. */
async function app(folder: string, port: number) {
  const file = path.join(folder, 'providers.json'), before: [string, any][][] | undefined = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : undefined;
  const worlds = [0, 1, 2].map((n) => { const w = new FakeProvider(); for (const [id, s] of before?.[n] ?? []) w.sessions.set(id, { ...s, running: false, pending: null }); return w; });
  const demo = await startDemo({ folder, port, worlds, store: new Store(path.join(folder, 'metadata.db')), settle: 150 });
  if (!before) await fill(demo, folder);
  fs.writeFileSync(file, JSON.stringify(worlds.map((w) => [...w.sessions])));
  console.log((await (await demo.client()).call('login_link')).url);
}

async function check() {
  const folder = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'acc-restart-'))), shots = value('--shots');
  const free = net.createServer().listen(0, '127.0.0.1');
  await once(free, 'listening');
  const { port } = free.address() as net.AddressInfo;
  free.close();
  const start = async () => {
    const child = spawn(process.execPath, [import.meta.filename, '--app', folder, '--port', String(port)], { stdio: ['ignore', 'pipe', 'inherit'] });
    const [url] = await once(createInterface(child.stdout), 'line') as [string];
    return { child, url };
  };
  let { child, url } = await start(), failed = 0;
  const browser = await chromium.launch({ channel: 'chrome' }), context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'light' });
  context.setDefaultTimeout(5000);
  const problems: string[] = [];
  const open = async (to: string) => { const p = await context.newPage(); p.on('pageerror', (e) => problems.push(e.message)); await p.goto(to); return p; };
  const step = async (what: string, f: () => Promise<unknown>) => {
    try { await f(); console.log(`ok   ${what}`); } catch (e) { failed++; if (shots && !page.isClosed()) await page.screenshot({ path: path.join(shots, `restart-failed-${failed}.png`) }); console.log(`FAIL ${what}\n       ${(e as Error).message.split('\n').slice(0, 12).join('\n       ')}`); }
  };
  const shot = async (p: Page, name: string) => { if (shots) { await p.waitForTimeout(400); await p.screenshot({ path: path.join(shots, `${name}.png`) }); } };
  const button = (p: Page, name: string | RegExp) => p.getByRole('button', { name }).first(), prompt = (p: Page) => p.getByRole('complementary').getByLabel('Prompt', { exact: true });
  const message = (p: Page) => p.getByRole('form', { name: 'Message agents' }).getByRole('textbox'), view = (p: Page) => p.evaluate(() => document.querySelector<HTMLElement>('.react-flow__viewport')!.style.transform);
  const card = (p: Page, name: string) => p.getByRole('region', { name: 'Agents' }).getByRole('article', { name, exact: true });
  let page = await open(url), at = '', hash = '';

  await step('one works: a project, a filter, the place on the canvas, an open agent, and messages that are not sent yet', async () => {
    await page.getByRole('navigation', { name: 'Projects' }).getByRole('button', { name: /^shop/ }).click();
    await card(page, 'Run the full test suite').locator('.card').click();
    await prompt(page).fill('Only the tests of the checkout, please.');
    await message(page).fill('What is left to do?');
    await page.getByRole('group', { name: 'Show' }).getByRole('button', { name: /^Working/ }).click();
    await card(page, 'Release the shop package').waitFor({ state: 'hidden' });
    await button(page, 'Zoom out').click();
    await page.waitForTimeout(600);
    at = await view(page);
    hash = new URL(page.url()).hash;
    assert.match(hash, /p=shop&s=claude/);
    await button(page, 'New agent').click();
    await page.getByLabel('What should it do?').fill('Write to the customers.');
    await page.keyboard.press('Escape');
    // The browser writes this down a moment later.
    await page.waitForTimeout(300);
  });
  await step('killed: the page says that the app is gone', async () => {
    child.kill('SIGKILL');
    await once(child, 'close');
    await page.getByRole('alert').getByText('Not connected, so this may be out of date').waitFor();
    await page.close();
  });
  await step('started again: the same project, agent, filter and place, and nothing of what was typed is lost', async () => {
    ({ child, url } = await start());
    page = await open(url);
    await card(page, 'Run the full test suite').waitFor({ state: 'hidden' }); // nobody works any more
    assert.equal(new URL(page.url()).hash, hash);
    assert.equal(await prompt(page).inputValue(), 'Only the tests of the checkout, please.');
    assert.equal(await message(page).inputValue(), 'What is left to do?');
    assert.equal(await page.getByRole('group', { name: 'Show' }).getByRole('button', { pressed: true }).count(), 1);
    await page.getByRole('group', { name: 'Show' }).getByRole('button', { name: /^All/ }).click();
    await card(page, 'Run the full test suite').waitFor();
    assert.equal(await view(page), at);
    await button(page, 'New agent').click();
    // It is filled in a moment after the dialog has opened.
    await page.getByLabel('What should it do?').and(page.locator(':not(:placeholder-shown)')).waitFor();
    assert.equal(await page.getByLabel('What should it do?').inputValue(), 'Write to the customers.');
    await page.getByLabel('What should it do?').fill('');
    await page.keyboard.press('Escape');
  });
  await step('who was at work says that it was interrupted, on its card and in the notifications', async () => {
    await card(page, 'Run the full test suite').getByText('Waits for you: interrupted').waitFor();
    await page.getByRole('group', { name: 'In this column' }).getByRole('button', { name: /^Notifications/ }).click();
    const entry = page.getByRole('region', { name: 'Notifications' }).getByRole('listitem').filter({ hasText: 'Run the full test suite' });
    await entry.getByText('Interrupted when the app stopped').waitFor();
    await page.getByRole('complementary').getByText('not finished').waitFor(); // the step that it was at
    await shot(page, 'restart-1');
    await page.emulateMedia({ colorScheme: 'dark' });
    await shot(page, 'restart-1-dark');
    await page.emulateMedia({ colorScheme: 'light' });
  });
  await step('one press lets it go on', async () => {
    await page.getByRole('region', { name: 'Notifications' }).getByRole('listitem').filter({ hasText: 'Run the full test suite' }).getByRole('button', { name: 'Go on' }).click();
    await card(page, 'Run the full test suite').getByText('Waits for you: interrupted').waitFor({ state: 'hidden' });
    await page.getByRole('complementary').getByText('Go on where this stopped.').first().waitFor();
    assert.equal(await prompt(page).inputValue(), 'Only the tests of the checkout, please.', 'what was begun is still there');
  });
  await step('no errors in the browser', async () => assert.deepEqual(problems, []));

  await browser.close();
  child.kill('SIGKILL');
  await once(child, 'close');
  fs.rmSync(folder, { recursive: true, force: true });
  console.log(failed ? `${failed} failed` : 'All passed');
  process.exit(failed ? 1 : 0);
}
