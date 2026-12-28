// Real Claude and Codex through the real interface: launch, approve, redirect,
// answer, and the same conversation after a reload. About a minute.
import fs from 'node:fs';
import path from 'node:path';
import { chromium, type Page } from 'playwright-core';
import { liveDaemon } from './live.ts';

const base = path.resolve(import.meta.dirname, '..', '.sandbox', `live-ui-${process.pid}`);
const live = liveDaemon(base);
let failed = 0;
const check = (what: string, ok: boolean, seen: unknown = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : `  saw: ${JSON.stringify(seen)}`}`);
};
const keys: string[] = [];
const c = await live.boot();
const browser = await chromium.launch({ channel: 'chrome' });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
context.setDefaultTimeout(25_000);
const messages = (p: Page) => p.getByRole('log').locator('.message, .tool').evaluateAll((all) => all.map((e) => `${e.className.replace('message ', '')}: ${e.textContent!.replace(/^(You|Agent)/, '').trim()}`));

async function drive(agent: 'Claude' | 'Codex', model: string) {
  const page = await context.newPage();
  try {
    await steps(page, agent, model);
  } catch (e) {
    check(`${agent}: ${(e as Error).message.split('\n').slice(0, 4).join(' ')}`, false, { status: await page.locator('.panel .status').allTextContents(), messages: await messages(page), requests: await page.locator('.pinned').allTextContents() });
  }
}

async function steps(page: Page, agent: 'Claude' | 'Codex', model: string) {
  const cwd = path.join(base, agent);
  fs.mkdirSync(cwd);
  await page.goto((await c.call('login_link')).url);
  const panel = page.getByRole('complementary');
  const settled = () => page.waitForFunction(() => ['Finished', 'Idle', 'Waits for you: an answer', 'Failed'].includes(document.querySelector('.panel .status > span')?.textContent ?? ''), undefined, { timeout: 40_000 });
  const say = async (text: string) => { await panel.getByLabel('Prompt').fill(text); await panel.getByLabel('Prompt').press('Enter'); };

  await page.getByRole('button', { name: 'New agent', exact: true }).click();
  const d = page.getByRole('dialog');
  await d.getByRole('radio', { name: agent, exact: true }).check();
  await d.getByLabel('Folder', { exact: true }).fill(cwd);
  await d.locator(`option[value="${model}"]`).waitFor({ state: 'attached' });
  await d.getByLabel('Model').selectOption(model);
  await d.getByText('Name and permissions').click();
  await d.getByLabel('Ask me about every step').check();
  // Outside the folder, so that Codex has to ask whatever its sandbox allows.
  const target = path.join(base, 'home', `${agent}.txt`);
  await d.getByLabel('What should it do?').fill(`Run this shell command${agent === 'Codex' ? ' with escalated permissions, because it writes outside the sandbox' : ''}: touch ${target}   Then reply only: created`);
  await d.getByRole('button', { name: 'Launch' }).click();
  await panel.getByRole('region', { name: 'Request' }).getByText(`touch ${target}`, { exact: true }).waitFor();
  keys.push(new URLSearchParams(new URL(page.url()).hash.slice(1)).get('s')!);
  const key = keys.at(-1)!;
  await panel.getByRole('button', { name: 'Allow once' }).click();
  await panel.locator('.message.agent', { hasText: /created/i }).waitFor();
  await settled();
  check(`${agent}: a permission given in the interface lets the command run`, fs.existsSync(target));

  await say('Run exactly this shell command in the foreground: sleep 8   Then reply only: first');
  await panel.locator('.tool', { hasText: 'sleep 8' }).waitFor();
  await say('Change of plan: when the command ends, reply only with the word second instead.');
  await panel.locator('.message.agent', { hasText: /second/i }).waitFor();
  await settled();
  check(`${agent}: redirecting a running turn works`, true);

  await say('Ask me one question: tabs or spaces? Use plain text, no tools, and end with a question mark.');
  await panel.getByText('Waits for you: an answer').waitFor();
  await page.getByRole('button', { name: /^Notifications/ }).click();
  check(`${agent}: a question in plain text reaches the inbox`, (await page.getByRole('region', { name: 'Notifications' }).getByRole('listitem').filter({ has: page.getByLabel('Your answer') }).count()) >= 1);

  const before = await messages(page);
  await page.reload();
  await panel.locator('.message').first().waitFor();
  await page.waitForTimeout(500);
  const after = await messages(page);
  check(`${agent}: the conversation is the same after a reload`, JSON.stringify(before) === JSON.stringify(after), { before, after });
  await c.call('release', { key });
  await panel.getByRole('button', { name: agent === 'Claude' ? 'Resume and send' : /and send/ }).waitFor();
  check(`${agent}: after closing it here, the interface offers to resume it`, true);
  await page.close();
}

const started = Date.now();
await Promise.all([drive('Claude', 'haiku'), drive('Codex', 'gpt-6-luna')]);
await browser.close();
c.close();
await live.cleanUp(keys);
console.log(`${failed ? `${failed} failed` : 'All passed'} in ${Math.round((Date.now() - started) / 1000)}s`);
process.exit(failed ? 1 : 0);
