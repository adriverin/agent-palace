// Drives the ways in from elsewhere in real Chrome: another browser on this Mac, and a
// phone on the network. The phone is Chrome with the size, touch and user agent of an
// iPhone. The network is this Mac only. `--shots <folder>` keeps screenshots.
import path from 'node:path';
import type { Locator, Page } from 'playwright-core';
import { askOnMac } from '../packages/daemon/src/ask.ts';
import { openDemo } from './chrome.ts';

/** What the Mac asked, and what is answered. */
const asked: string[] = [];
let answer: (yes: boolean | null) => void = () => {};
/** What macOS reports when a button is pressed, or when it can show no window. The script around it is the real one. */
const pressed = (yes: boolean | null) => (yes ? 'set said to {button returned:"Allow", gave up:false}' : yes === false ? 'error "User canceled." number -128' : 'error "No user interaction allowed." number -1713');
const at = process.argv.indexOf('--shots'), shots = at < 0 ? undefined : process.argv[at + 1];
const d = await openDemo({ ask: (number) => (asked.push(number), new Promise((r) => { answer = (yes) => r(askOnMac(number, pressed(yes))); })) });
const { demo, keys, port, browser, page, seen, gone, signIn, check, quiet, end } = d;
const shot = async (p: Page, name: string) => { if (shots) await p.screenshot({ path: path.join(shots, `${name}.png`) }); };
const until = async (what: string, f: () => unknown) => { for (let i = 0; i < 60; i++) { if (await f()) return; await new Promise((r) => setTimeout(r, 50)); } throw new Error(`waited for: ${what}`); };

try {
  // --- another browser on the Mac ---
  const other = await (await browser.newContext()).newPage();
  other.setDefaultTimeout(4000);
  await check('another browser: the plain address asks on the Mac first, with a number to compare', async () => {
    await other.goto(`http://127.0.0.1:${port}/`);
    await until('the question', () => asked.length);
    await seen(other.getByText(asked[0]!, { exact: true }));
    await shot(other, 'devices-1-question');
    return /^\d{4}$/.test(asked[0]!) && (await other.getByText('Release the shop').count()) === 0;
  });
  await check('another browser: allowed once, it stays signed in', async () => {
    answer(true);
    await seen(other.getByText('Release the shop package'));
    await other.reload();
    await seen(other.getByText('Release the shop package'));
    return asked.length === 1 && !other.url().includes('login');
  });
  await check('another browser: if the Mac cannot ask, it says what to do instead', async () => {
    const lost = await (await browser.newContext()).newPage();
    asked.length = 0;
    await lost.goto(`http://127.0.0.1:${port}/`);
    await until('the question', () => asked.length === 1);
    answer(null);
    await seen(lost.getByText('open the link that it shows in this browser', { exact: false }));
    await shot(lost, 'devices-1-cannot');
  });
  await check('another browser: refused, it sees nothing and cannot ask again and again', async () => {
    const third = await (await browser.newContext()).newPage();
    await third.goto(`http://localhost:${port}/`); // goes to the same address
    await until('the second question', () => asked.length === 2);
    answer(false);
    await seen(third.getByText('This browser was not let in.'));
    await third.getByRole('button', { name: 'Ask again' }).click();
    await seen(third.getByText('Try again in half a minute.', { exact: false }));
    return asked.length === 2 && third.url().startsWith(`http://127.0.0.1:${port}/`);
  });

  // --- letting a phone in ---
  await signIn();
  await seen(d.card('Release the shop'));
  const sheet = page.getByRole('dialog', { name: 'Open on phone' });
  let link = '';
  await check('phone: nothing listens on the network until it is switched on; then there is a code', async () => {
    if (await fetch(`http://127.0.0.1:${demo.server.network.port}/health`).then(() => true, () => false)) throw new Error('it is open already');
    await d.more('Open on phone');
    await shot(page, 'devices-2-off');
    await sheet.getByRole('switch').click();
    await seen(sheet.getByRole('img', { name: 'Code to scan' }));
    await page.waitForTimeout(300);
    await shot(page, 'devices-3-code');
    // Read with the code reader of macOS, as a camera would.
    const picture = (await sheet.getByRole('img', { name: 'Code to scan' }).screenshot()).toString('base64');
    link = await page.evaluate(async (data) => {
      const image = await createImageBitmap(new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], { type: 'image/png' }));
      const [code] = await new (window as unknown as { BarcodeDetector: new (o: object) => { detect(i: ImageBitmap): Promise<{ rawValue: string }[]> } }).BarcodeDetector({ formats: ['qr_code'] }).detect(image);
      return code?.rawValue ?? '';
    }, picture);
    if (!/^http:\/\/my-mac\.tailnet\.example:\d+\/#pair=[\w-]+\.[\w-]+$/.test(link)) throw new Error(`the code says “${link}”`);
    await sheet.getByRole('button', { name: 'Same Wi-Fi' }).click();
    await seen(sheet.getByText(/^http:\/\/my-mac\.local:\d+\/$/));
    await shot(page, 'devices-3-wifi');
    await sheet.getByRole('button', { name: 'Tailscale' }).click();
    await seen(sheet.getByText(/^http:\/\/my-mac\.tailnet\.example:\d+\/$/));
  });
  await check('phone: through Tailscale it gets in from elsewhere', async () => {
    const q = await (await browser.newContext()).newPage();
    d.listen(q);
    await q.goto(link);
    await seen(q.getByText('Release the shop package'));
    await q.reload();
    await seen(q.getByText('Release the shop package'));
    await demo.hub.removeDevice([...demo.hub.devices.keys()][0]!);
    await seen(q.getByText('This device is not connected yet.'));
    // As after switching it off and on: the codes above are used or replaced.
    await seen(sheet.getByRole('img', { name: 'Code to scan' }));
    await q.close();
  });
  const p = await d.phone().catch((e: Error) => { throw new Error(`the phone did not get in: ${e.message}`); });
  const sent: string[] = [];
  await check('phone: the code lets it in once, and leaves nothing in the address', async () => {
    const q = await (await browser.newContext()).newPage();
    await q.goto(link);
    // The phone above came in with a newer code, which ended this one.
    await seen(q.getByText('This code was used already or is too old.'));
    await shot(q, 'devices-4-old-code');
    if (p.url().includes('pair')) throw new Error(p.url());
    await seen(sheet.getByText('iPhone', { exact: false }));
    await shot(page, 'devices-5-devices');
    await page.keyboard.press('Escape');
    return demo.hub.devices.size === 1;
  });
  await check('phone: what it sends and receives cannot be read on the way', async () => {
    p.on('websocket', (w) => { const keep = (f: { payload: string | Buffer }) => void sent.push(f.payload.toString()); w.on('framesent', keep); w.on('framereceived', keep); });
    await p.reload();
    await seen(p.getByText('Release the shop package'));
    if (sent.length < 3) throw new Error(`only ${sent.length} messages seen`);
    const readable = sent.filter((m) => /shop|snapshot|npm|token|key"/i.test(m));
    if (readable.length) throw new Error(readable[0]!.slice(0, 200));
  });

  // --- using it ---
  const go = (project?: string) => d.show(project, p);
  const fits = () => p.evaluate(() => {
    const wide = [...document.querySelectorAll('body *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && r.right > innerWidth + 1 && !e.closest('.pills, pre, table, .path') && getComputedStyle(e).position !== 'absolute'; });
    if (document.documentElement.scrollWidth > innerWidth || wide.length) throw new Error(`too wide: ${wide.slice(0, 3).map((e) => e.className || e.tagName).join(', ')}`);
    const slides = [...document.querySelectorAll('main, dialog, .body, .conversation, .changes, .details, .panel > header, .pinned, .stage, .picker')].filter((e) => e.scrollWidth > e.clientWidth + 1);
    if (slides.length) throw new Error(`slides sideways: ${slides.map((e) => `${e.className || e.tagName} ${e.scrollWidth} > ${e.clientWidth}`)}`);
    const small = [...document.querySelectorAll<HTMLElement>('button, input:not([type=checkbox], [type=radio]), textarea, select')].filter((e) => { const r = e.getBoundingClientRect(); return e.checkVisibility() && r.height && !e.closest('.diff') && (r.height < 34 || r.width < 34); });
    if (small.length) throw new Error(`hard to touch: ${small.slice(0, 4).map((e) => `${e.getAttribute('aria-label') ?? e.textContent} ${Math.round(e.getBoundingClientRect().height)}`).join(', ')}`);
    const zooms = [...document.querySelectorAll<HTMLElement>('input:not([type=checkbox], [type=radio]), textarea, select')].filter((e) => parseFloat(getComputedStyle(e).fontSize) < 16);
    if (zooms.length) throw new Error(`Safari would zoom in: ${zooms.map((e) => e.getAttribute('aria-label') ?? e.className)}`);
  });
  await check('phone: what needs you comes first, and a permission is given with one touch', async () => {
    await fits();
    await shot(p, 'devices-6-home');
    const e = p.getByRole('region', { name: 'Notifications' }).getByRole('listitem').filter({ hasText: 'Release the shop' });
    await e.getByRole('button', { name: 'Allow once' }).tap();
    await gone(e.getByRole('button', { name: 'Allow once' }));
    return demo.claude.calls.at(-1)!.endsWith(' allow');
  });
  await check('phone: a project with its tasks, and an agent on the whole screen', async () => {
    await go('shop');
    await seen(p.getByRole('region', { name: 'Task Ship version 2.4' }));
    if (await p.getByRole('region', { name: 'Notifications' }).count()) return false;
    await fits();
    await shot(p, 'devices-7-project');
    await p.getByRole('button', { name: /Find the refund/ }).first().tap();
    const agent = p.getByRole('complementary');
    await seen(agent.getByText('All 42 tests pass.'));
    await fits();
    const box = (await agent.boundingBox())!;
    if (box.width !== 390 || box.y !== 0) throw new Error(JSON.stringify(box));
    await agent.getByLabel('Prompt').fill('say From the sofa');
    await agent.getByRole('button', { name: 'Send' }).tap();
    await seen(agent.getByText('From the sofa', { exact: true }));
    await shot(p, 'devices-8-agent');
    await agent.getByRole('button', { name: 'Changes' }).tap();
    await seen(agent.getByText('src/refund.ts').first());
    await p.waitForTimeout(200);
    await fits();
    await agent.getByRole('button', { name: 'Details' }).tap();
    await seen(agent.getByRole('group', { name: 'Permissions' }));
    await fits();
    await shot(p, 'devices-9-details');
    // Whoever writes a prompt wants to see the answer.
    await agent.getByLabel('Prompt').fill('say From the details');
    await agent.getByRole('button', { name: 'Send' }).tap();
    await seen(agent.getByRole('log').getByText('From the details', { exact: true }));
    return demo.hub.sessions.get(keys.finished)!.said === 'From the details';
  });
  await check('phone: the gesture for back leads to the project, and then to all of them', async () => {
    await p.goBack();
    await gone(p.getByRole('complementary'));
    await seen(p.getByRole('region', { name: 'Task Ship version 2.4' }));
    await p.goBack();
    await seen(p.getByRole('region', { name: 'Notifications' }));
  });
  await check('phone: a new agent in the project in view, and a new task', async () => {
    const dialog = p.getByRole('dialog');
    await go('payments-api');
    await p.getByRole('button', { name: 'New agent', exact: true }).tap();
    await p.waitForTimeout(350);
    await fits();
    await shot(p, 'devices-9-launch');
    if ((await dialog.locator('.task-path').textContent()) !== 'payments-api' || await dialog.getByRole('group', { name: 'Project' }).count()) return false;
    await dialog.getByLabel('What should it do?').fill('say Started from the phone');
    await dialog.getByRole('button', { name: 'Launch' }).tap();
    await seen(p.getByRole('complementary').getByText('Started from the phone', { exact: true }));
    await p.getByRole('button', { name: 'Back' }).tap();
    await p.getByRole('button', { name: 'New task' }).tap();
    await p.waitForTimeout(350);
    await fits();
    await dialog.getByLabel('Task title').fill('Accept vouchers');
    await dialog.getByRole('button', { name: 'Create task' }).tap();
    const task = p.getByRole('region', { name: 'Task Accept vouchers' });
    await seen(task);
    await task.getByRole('button', { name: 'New agent on Accept vouchers' }).tap();
    await dialog.getByRole('button', { name: 'Later', exact: true }).tap();
    await dialog.getByLabel('Name').fill('Validate voucher codes');
    await dialog.getByLabel('What should it do?').fill('say Codes are checked.');
    await fits();
    await dialog.getByRole('button', { name: 'Plan it' }).tap();
    await seen(task.getByText('0/1', { exact: true }));
    await task.getByRole('button', { name: 'Start: Validate voucher codes' }).tap();
    await seen(task.getByRole('article', { name: 'Validate voucher codes' }).getByText('Finished'));
    await fits();
    await seen(page.getByRole('region', { name: 'Agents' }));
    return [...demo.hub.sessions.values()].some((s) => s.task === 'Accept vouchers' && s.prompt === 'say Codes are checked.');
  });
  await check('phone: the last card is not hidden by the message bar, and search opens over the filters', async () => {
    await p.locator('main').evaluate((m) => m.scrollTo(0, 1e6));
    const last = (await p.locator('.tile, .task').last().boundingBox())!, bar = (await p.getByRole('button', { name: /^Write a message/ }).boundingBox())!;
    if (last.y + last.height > bar.y) throw new Error(`${last.y + last.height} under ${bar.y}`);
    await p.locator('main').evaluate((m) => m.scrollTo(0, 0));
    await p.getByLabel('Search agents').fill('migration');
    await p.waitForTimeout(350);
    if ((await p.getByLabel('Search agents').boundingBox())!.width < 300) throw new Error(`no room to type: ${JSON.stringify(await p.evaluate(() => { const f = document.querySelector('.find')!; return [f.getBoundingClientRect().width, f.parentElement!.getBoundingClientRect().width, getComputedStyle(f).flex, f.matches(':focus-within')]; }))}`);
    await fits();
    await shot(p, 'devices-10-search');
    await seen(p.getByRole('button', { name: /Write the migration/ }));
    await gone(p.getByRole('button', { name: /^Rename the charge handler/ }));
    await p.getByLabel('Search agents').fill('');
  });
  await check('phone: the guide, the settings, and no invitations from there', async () => {
    for (const name of ['How it works', 'Settings']) {
      await d.more(name, p);
      await p.waitForTimeout(350);
      await fits();
      await shot(p, `devices-10-${name.toLowerCase().replaceAll(' ', '-')}`);
      await p.getByRole('dialog').getByRole('button', { name: 'Close' }).tap();
      await gone(p.getByRole('dialog'));
    }
    await p.getByRole('button', { name: 'More', exact: true }).tap();
    await seen(p.getByRole('button', { name: 'Settings' }));
    await fits();
    await shot(p, 'devices-10-more');
    const invites = await p.getByRole('button', { name: 'Open on phone' }).count();
    await p.getByRole('button', { name: 'More', exact: true }).tap();
    return invites === 0;
  });

  await check('phone: no field is behind the keyboard, which covers the page', async () => {
    // Chrome has no keyboard here. So this says what Safari says when one comes: less can be seen, and the page is as high as before.
    const height = 664, keys = 320;
    const keyboard = (covers: number, pushed = 0) => p.evaluate(([height, top]) => {
      const v = window.visualViewport!;
      Object.defineProperties(v, { height: { configurable: true, value: height }, offsetTop: { configurable: true, value: top } });
      v.dispatchEvent(new Event('resize'));
    }, [height - covers, pushed] as const);
    const above = async (what: string, field: Locator, pushed = 0) => {
      await p.waitForTimeout(450);
      const b = (await field.boundingBox())!;
      if (b.y < pushed || b.y + b.height > height - keys + pushed) throw new Error(`${what}: from ${b.y} to ${b.y + b.height}, seen until ${height - keys + pushed}`);
    };
    const dialog = p.getByRole('dialog');
    await go('payments-api');
    const bar = p.getByRole('form', { name: 'Message agents' }).getByRole('textbox'), bubble = p.getByRole('button', { name: /^Write a message/ });
    if (await bar.isVisible()) throw new Error('the bar is there before one writes');
    const lead = await demo.hub.launch('claude', { cwd: '', directs: 'payments-api', name: 'Lead', prompt: 'say Ready.' });
    await bubble.locator('.badge').waitFor();
    const [face, sign] = await bubble.locator('svg').evaluateAll((all) => all.map((e) => e.getBoundingClientRect().width));
    await shot(p, 'devices-12-bubble');
    if (!(sign! <= face! / 2)) throw new Error(`the sign of its state hides the orchestrator: ${sign} of ${face}`);
    demo.hub.edit(lead, { taskState: 'done' });
    await gone(bubble.locator('.badge'));
    await bubble.tap();
    if (!(await bar.evaluate((e) => e === document.activeElement))) throw new Error('one cannot write at once');
    await keyboard(keys);
    await above('message bar', bar);
    await shot(p, 'devices-12-keyboard-bar');
    await bar.fill('Not yet');
    await p.locator('.topbar').tap({ position: { x: 200, y: 4 } });
    await keyboard(0);
    // What was begun is kept, and the button says so.
    await gone(bar);
    await p.getByRole('button', { name: 'Write a message. Not sent yet.' }).tap();
    if ((await bar.inputValue()) !== 'Not yet' || (await bar.boundingBox())!.height < 20) throw new Error('the message is lost');
    await bar.fill('');
    await p.locator('.topbar').tap({ position: { x: 200, y: 4 } });
    await seen(bubble);
    await p.getByRole('button', { name: 'New agent', exact: true }).tap();
    const prompt = dialog.getByLabel('What should it do?'), task = dialog.getByLabel(/^Task optional/);
    await prompt.focus();
    await keyboard(keys);
    await above('prompt', prompt);
    await shot(p, 'devices-12-keyboard-prompt');
    await prompt.fill('One line\n'.repeat(30));
    await above('long prompt', prompt);
    // To the next one, while the keyboard stays.
    await task.evaluate((e: HTMLElement) => e.focus({ preventScroll: true }));
    await above('task', task);
    await keyboard(keys, 60);
    await above('task, with the page pushed up', task, 60);
    await prompt.fill('');
    await keyboard(0);
    await p.waitForTimeout(350);
    const sheet = (await dialog.boundingBox())!;
    if (Math.abs(sheet.y + sheet.height - height) > 1) throw new Error(`the sheet ends at ${sheet.y + sheet.height}`);
    await dialog.getByRole('button', { name: 'Close' }).tap();
    await p.getByRole('button', { name: /Write the migration/ }).first().tap();
    const answer = p.getByRole('complementary').getByRole('textbox').last();
    await answer.focus();
    await keyboard(keys);
    await above('conversation', answer);
    await answer.blur();
    // From here on it says the truth again.
    await p.evaluate(() => { const v = window.visualViewport as unknown as Record<string, unknown>; delete v.height; delete v.offsetTop; window.visualViewport!.dispatchEvent(new Event('resize')); });
    await p.getByRole('button', { name: 'Back' }).tap();
  });

  await check('phone: everything also fits on the smallest ones', async () => {
    for (const width of [375, 320]) {
      await p.setViewportSize({ width, height: 640 });
      for (const name of ['All projects', 'shop', 'payments-api']) {
        await go(name);
        await p.waitForTimeout(150);
        await fits().catch((e: Error) => { throw new Error(`${name} at ${width} px: ${e.message}`); });
        if (name !== 'All projects' && !(await p.getByRole('heading', { name: new RegExp(`^Project: ${name}(,|$)`) }).isVisible())) throw new Error(`no title at ${width} px`);
      }
      await p.getByRole('button', { name: /Write the migration/ }).first().tap();
      await p.getByRole('complementary').waitFor();
      await fits().catch((e: Error) => { throw new Error(`an agent at ${width} px: ${e.message}`); });
      await shot(p, `devices-13-agent-${width}`);
      await p.getByRole('button', { name: 'Back' }).tap();
      await p.getByRole('button', { name: 'New agent', exact: true }).tap();
      await p.waitForTimeout(350);
      await fits().catch((e: Error) => { throw new Error(`a new agent at ${width} px: ${e.message}`); });
      await p.getByRole('dialog').getByRole('button', { name: 'Close' }).tap();
      await shot(p, `devices-13-project-${width}`);
    }
    await p.setViewportSize({ width: 390, height: 664 });
  });

  // --- and out again ---
  await check('phone: it comes back by itself when the network was off for a moment', async () => {
    const mac = await demo.client();
    await mac.call('network', { on: false });
    await seen(p.getByText('Not connected to your computer.', { exact: false }));
    await shot(p, 'devices-11-offline');
    await mac.call('network', { on: true });
    await p.getByText('Not connected to your computer.', { exact: false }).waitFor({ state: 'hidden', timeout: 12_000 });
  });
  await check('phone: removed on the Mac, it is out at once and stays out', async () => {
    await d.more('Open on phone');
    await sheet.getByRole('button', { name: /^Remove / }).click();
    await seen(p.getByText('This device is not connected yet.'));
    await p.reload();
    await seen(p.getByText('This device is not connected yet.'));
    await shot(p, 'devices-12-out');
    return (await p.getByText('Release the shop').count()) === 0;
  });
  await check('phone: where a camera does not lead, the link can be pasted', async () => {
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: `http://127.0.0.1:${port}` });
    await sheet.getByRole('button', { name: 'Copy link' }).click();
    await seen(sheet.getByRole('button', { name: 'Copied' }));
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    await p.getByLabel('Link').fill('http://my-mac.local/#pair=wrong.0000');
    await p.getByRole('button', { name: 'Connect' }).tap();
    await seen(p.getByText('This code was used already or is too old.'));
    await fits();
    await p.getByLabel('Link').fill(copied);
    await p.getByRole('button', { name: 'Connect' }).tap();
    await seen(p.getByRole('button', { name: /^Project: / }));
    return demo.hub.devices.size === 1;
  });
  // One check closes the network on purpose.
  await quiet(/ERR_CONNECTION_REFUSED|WebSocket connection/);
} finally {
  await end();
}
