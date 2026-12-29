// What the checks in Chrome share: scripted agents, a signed-in page and names for its parts.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium, devices, type Locator, type Page } from 'playwright-core';
import type { ProviderAdapter } from '@acc/core';
import { Store, type ServerOptions } from '@acc/daemon';
import { fill, startDemo } from './demo.ts';

const at = process.argv.indexOf('--shots');
const shots = at < 0 ? undefined : process.argv[at + 1];

export async function openDemo(o: { more?: ProviderAdapter[]; ask?: ServerOptions['ask']; choose?: ServerOptions['choose']; chooseFiles?: ServerOptions['chooseFiles'] } = {}) {
  const folder = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'acc-ui-')));
  const file = path.join(folder, 'metadata.db');
  const demo = await startDemo({ folder, store: new Store(file), settle: 150, ...o });
  const keys = await fill(demo, folder);
  const { port } = demo.server;
  // A phone finds the Mac by its name on the network, or by the one that it has in Tailscale.
  const browser = await chromium.launch({ channel: 'chrome', args: ['--host-resolver-rules=MAP my-mac.local 127.0.0.1, MAP my-mac.tailnet.example 127.0.0.1'] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'light' });
  context.setDefaultTimeout(4000);
  const page = await context.newPage();
  const problems: string[] = [], outside: string[] = [];
  const listen = (p: Page) => {
    p.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
    p.on('pageerror', (e) => problems.push(e.message));
    p.on('request', (r) => { if (!r.url().startsWith('blob:') && !['127.0.0.1', 'my-mac.local', 'my-mac.tailnet.example'].includes(new URL(r.url()).hostname)) outside.push(r.url()); });
  };
  listen(page);
  const inbox = page.getByRole('region', { name: 'Notifications' }), agents = page.getByRole('region', { name: 'Agents' });
  const projects = page.getByRole('navigation', { name: 'Projects' });
  let failed = 0;
  const all = {
    folder, file, demo, keys, port, browser, page, listen, inbox, agents, panel: page.getByRole('complementary'),
    entry: (text: string) => inbox.getByRole('listitem').filter({ hasText: text }),
    card: (text: string) => agents.getByRole('button').filter({ hasText: text }),
    seen: (l: Locator) => l.first().waitFor(),
    gone: (l: Locator) => l.first().waitFor({ state: 'hidden' }),
    async shot(name: string, p = page) {
      if (!shots) return;
      // Nothing half faded in. What moves without an end, such as the dots of an agent at work, is not waited for.
      await p.evaluate(async () => {
        const moving = () => document.getAnimations().filter((a) => a.playState === 'running' && a.effect?.getComputedTiming().endTime !== Infinity);
        for (let n = 0, all = moving(); n < 5 && all.length; n++, all = moving()) await Promise.allSettled(all.map((a) => a.finished));
      });
      await p.screenshot({ path: path.join(shots, `${name}.png`) });
    },
    projects,
    /** What the column at the side shows. */
    tab: async (name: 'Projects' | 'Notifications', p = page) => p.getByRole('group', { name: 'In this column' }).getByRole('button', { name: new RegExp(`^${name}`) }).click(),
    /** Goes to a project, or to all of them: in the list at the side, or in the one that drops down. The column shows the same as before. */
    async show(project = 'All projects', p = page) {
      const list = p.getByRole('navigation', { name: 'Projects' }), back = await p.getByRole('button', { name: /^Notifications/, pressed: true }).count();
      if (back) await all.tab('Projects', p);
      else if (!(await list.isVisible())) await p.getByRole('button', { name: /^Project: / }).click();
      await list.getByRole('button', { name: new RegExp(`^${project}(,|$)`) }).click();
      if (back) await all.tab('Notifications', p);
    },
    /** Canvas or list, for a project. */
    view: async (v: 'Canvas' | 'List') => page.getByRole('group', { name: 'View' }).getByRole('button', { name: v }).click(),
    filter: (name: string) => page.getByRole('group', { name: 'Show' }).getByRole('button', { name: new RegExp(`^${name}`) }).click(),
    /** Something in the menu at the top right. */
    async more(name: string, p = page) {
      await p.getByRole('button', { name: 'More', exact: true }).click();
      await p.locator('.more').getByRole('button', { name, exact: true }).click();
    },
    dock: page.getByRole('form', { name: 'Message agents' }),
    /** The button above a field: who answers, and with which model. */
    answers: (at: Locator) => at.getByRole('button', { name: /^Answers: / }),
    /** All that its menu offers, once this is among it. What is chosen comes with a mark. */
    async offers(at: Locator, part: 'Agent' | 'Model', known?: string | RegExp): Promise<string[]> {
      await all.answers(at).click();
      const rows = at.getByRole('region', { name: part, exact: true }).getByRole('button', { includeHidden: true });
      await (known ? rows.filter({ hasText: known }) : rows).first().waitFor({ state: 'attached' });
      const found = await rows.evaluateAll((l) => l.map((b) => `${b.getAttribute('aria-pressed') === 'true' ? '✓' : ''}${[...b.querySelectorAll('.of')].map((x) => [...x.childNodes].map((n) => n.textContent).join(': ')).join()}`));
      await all.answers(at).click();
      return found;
    },
    async choose(at: Locator, part: 'Agent' | 'Model', name: string) {
      await all.answers(at).click();
      const row = at.getByRole('region', { name: part, exact: true }).getByRole('button', { includeHidden: true }).filter({ hasText: new RegExp(`^${name.replace(/[()]/g, '\\$&')}(Used up)?$`) });
      await row.waitFor({ state: 'attached' });
      if (!(await row.isVisible())) await at.getByText('Earlier models').click();
      await row.click();
      // After an agent it stays open for the model.
      if (part === 'Agent') await all.answers(at).click();
    },
    signIn: async () => page.goto((await (await demo.client()).call('login_link')).url),
    /** A link that lets a phone in. */
    async invite(): Promise<string> {
      const mac = await demo.client();
      if (!demo.hub.settings.network) await mac.call('network', { on: true });
      return (await mac.call('invite')).links[0];
    },
    /** A phone that opened such a link. */
    async phone(colorScheme: 'light' | 'dark' = 'light'): Promise<Page> {
      const { defaultBrowserType: _, ...iphone } = devices['iPhone 14'];
      const p = await (await browser.newContext({ ...iphone, colorScheme })).newPage();
      p.setDefaultTimeout(4000);
      listen(p);
      await p.goto(await all.invite());
      await p.getByRole('button', { name: /^Project: / }).waitFor();
      return p;
    },
    async check(what: string, f: () => Promise<unknown>) {
      try {
        if ((await f()) === false) throw new Error('not as expected');
        console.log(`ok   ${what}`);
      } catch (e) {
        failed++;
        console.log(`FAIL ${what}\n       ${(e as Error).message.split('\n').slice(0, 14).join('\n       ')}`);
      }
    },
    /** `expected`: errors in the console that a check causes on purpose. */
    async quiet(expected?: RegExp) {
      await all.check('no outside address was contacted', async () => { if (outside.length) throw new Error(outside.join()); });
      await all.check('no errors in the browser console', async () => {
        const real = problems.filter((p) => !expected?.test(p));
        if (real.length) throw new Error(real.join('\n'));
      });
    },
    async end(running = demo) {
      await browser.close();
      await running.hub.stop();
      await running.server.close();
      fs.rmSync(folder, { recursive: true, force: true });
      console.log(failed ? `${failed} failed` : 'All passed');
      process.exitCode = failed ? 1 : 0;
      setTimeout(() => process.exit(), 1000).unref();
    },
  };
  return all;
}
