// A second click must not decide what nobody has read yet. Panels and lists change under the pointer
// after a first click, so each check here double-clicks where a button comes up only then.
import assert from 'node:assert/strict';
import type { Locator, Page } from 'playwright-core';
import { openDemo } from './chrome.ts';

const { demo, keys, folder, page, browser, check, quiet, end, signIn, panel, tab, show, seen, gone, listen } = await openDemo();
type Point = { x: number; y: number };
type Box = Point & { width: number; height: number };
const allowed = () => demo.claude.calls.filter((c) => c.endsWith(' allow')).length;
const centre = async (l: Locator): Promise<Point> => { const b = (await l.boundingBox())!; return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
const agent = (name: string, prompt = 'run npm run deploy') => demo.hub.launch('claude', { cwd: folder, project: 'twice', name, prompt });
const plan = (name: string) => demo.hub.chain.plan({ cwd: folder, project: 'twice', name, adapter: 'claude', prompt: `say ${name}` });
/** Whatever the page was told to do has been done after this. */
const settled = (p = page) => p.waitForTimeout(700);
/** A double-click with the hand: the button is down for a while, and the server has time to answer in between. */
const twice = (at: Point, p = page) => p.mouse.dblclick(at.x, at.y, { delay: 60 });
const taps = async (p: Page, at: Point, n: number) => { for (let i = 0; i < n; i++) { if (i) await p.waitForTimeout(130); await p.touchscreen.tap(at.x, at.y); } };
/** What a click at this point would reach. */
const under = (at: Point, p = page) => p.evaluate(({ x, y }) => { const b = document.elementFromPoint(x, y)?.closest('button'); return b?.textContent || b?.getAttribute('aria-label') || ''; }, at);

const board = (p: Page) => p.locator('.board'), cardOf = (p: Page, name: string) => board(p).locator('.react-flow__node').filter({ hasText: name }).first();
/** Moves the canvas until the middle of a card is there. */
async function bring(p: Page, name: string, to: Point) {
  const c = cardOf(p, name);
  for (let i = 0; i < 12; i++) {
    const at = await centre(c), x = at.x - to.x, y = at.y - to.y;
    if (Math.abs(x) < 6 && Math.abs(y) < 6) return;
    await p.mouse.move(700, 400);
    await p.mouse.wheel(x, y);
    await p.waitForTimeout(250);
  }
  throw new Error(`${name} cannot be moved to ${to.x}, ${to.y}`);
}
/** Where a button of its panel is, once that is open. */
async function placeOf(p: Page, name: string, button: string) {
  await cardOf(p, name).getByRole('button').filter({ hasText: name }).first().click();
  return measure(p, button);
}
async function measure(p: Page, button: string) {
  const b = p.getByRole('complementary').getByRole('button', { name: button, exact: true });
  await b.waitFor();
  await p.waitForTimeout(400);
  const at = await centre(b);
  await p.keyboard.press('Escape');
  await p.getByRole('complementary').waitFor({ state: 'detached' });
  return at;
}
/** Goes to the campus and moves the map until somebody at a desk is where their panel will ask. Gives that place. */
async function enter(p: Page, name: string): Promise<Point> {
  const map = p.locator('.campus canvas').first(), find = p.getByRole('dialog');
  if (!await map.isVisible()) await p.getByRole('button', { name: 'Game Visualisation' }).click();
  await map.waitFor();
  await p.getByRole('navigation', { name: 'Where you are' }).waitFor();
  const jump = async () => {
    await p.keyboard.press('/');
    await find.getByLabel('Find a project, task or agent').fill(name);
    await find.getByRole('listitem').first().waitFor();
    await p.keyboard.press('Enter');
    await p.locator('.campus-hint').getByText(/^Talk to/).waitFor();
    await settled(p);
  };
  await jump();
  await p.keyboard.press('e');
  const to = await measure(p, 'Allow once');
  // With the panel the map has moved. This brings the place back to the middle.
  await jump();
  // They sit beside the place where one stands, which is the middle of what the columns and the message bar leave free.
  const [box, side, bar] = await Promise.all([map, p.locator('.side'), p.getByRole('form', { name: 'Message agents' })].map(async (l) => (await l.boundingBox())!)) as [Box, Box, Box];
  const mid = { x: (side.x + side.width + box.x + box.width) / 2, y: (box.y + bar.y) / 2 };
  for (const x of [-32, 32, -24, 24, -40, 40]) {
    await p.mouse.move(mid.x + x, mid.y);
    await p.waitForTimeout(100);
    if (!await p.locator('.campus').evaluate((e) => [...e.querySelectorAll('canvas')].some((c) => c.style.cursor === 'pointer'))) continue;
    await p.mouse.move(mid.x, mid.y - 200);
    await p.mouse.down();
    await p.mouse.move(to.x - x, mid.y - 200 + to.y - mid.y, { steps: 10 });
    await p.waitForTimeout(200);
    await p.mouse.up();
    await settled(p);
    return to;
  }
  throw new Error('nobody found to click on');
}

try {
  await signIn();
  await seen(page.getByRole('navigation', { name: 'Projects' }));

  await check('the entry that moves up in Notifications is not allowed by the second click', async () => {
    await agent('Deploy one');
    await agent('Deploy two');
    await tab('Notifications');
    const all = page.locator('.inbox .entry').filter({ hasText: /Deploy (one|two)/ }), button = all.first().getByRole('button', { name: 'Allow once' });
    await seen(all.nth(1));
    await button.scrollIntoViewIfNeeded();
    await settled();
    const at = await centre(button), before = allowed();
    await twice(at);
    await settled();
    assert.equal(allowed(), before + 1);
    assert.equal(await under(at), 'Allow once', 'no other entry moved up, so this shows nothing');
    // Whoever has read it can go on at once, without moving the pointer.
    await page.mouse.click(at.x, at.y);
    await settled();
    assert.equal(allowed(), before + 2);
  });

  await check('a double-click on a card of the canvas does not allow what its panel asks', async () => {
    await agent('Deploy three');
    await show('twice');
    const to = await placeOf(page, 'Deploy three', 'Allow once'), before = allowed();
    await bring(page, 'Deploy three', to);
    await twice(to);
    await settled();
    assert.equal(allowed(), before);
    assert.equal(await under(to), 'Allow once', 'the button is somewhere else, so this shows nothing');
    await page.mouse.click(to.x, to.y);
    await settled();
    assert.equal(allowed(), before + 1);
    await page.keyboard.press('Escape');
  });

  await check('nor does it start an agent, and the keyboard still does', async () => {
    await plan('Start me later');
    const to = await placeOf(page, 'Start me later', 'Send and start'), planned = () => demo.hub.snapshot().planned.filter((p) => p.name === 'Start me later').length;
    await bring(page, 'Start me later', to);
    await twice(to);
    await settled();
    assert.equal(planned(), 1);
    assert.equal(await under(to), 'Send and start', 'the button is somewhere else, so this shows nothing');
    await panel.getByRole('button', { name: 'Send and start' }).focus();
    await page.keyboard.press('Enter');
    await settled();
    assert.equal(planned(), 0);
    await page.keyboard.press('Escape');
  });

  await check('a card is not removed by a double-click on the first of its two steps', async () => {
    await plan('Keep me');
    await cardOf(page, 'Keep me').getByRole('button').filter({ hasText: 'Keep me' }).first().click();
    const remove = panel.getByRole('button', { name: 'Remove this card' });
    await remove.scrollIntoViewIfNeeded();
    await twice(await centre(remove));
    await settled();
    assert.equal(demo.hub.snapshot().planned.filter((p) => p.name === 'Keep me').length, 1);
    await panel.getByRole('button', { name: 'Really remove it' }).click();
    await gone(panel);
    assert.equal(demo.hub.snapshot().planned.filter((p) => p.name === 'Keep me').length, 0);
  });

  await check('a question is answered by one click, and a text can still be selected with two', async () => {
    await agent('Choose one', 'choose');
    await agent('Choose two', 'choose');
    const all = page.locator('.inbox .entry').filter({ hasText: /Choose (one|two)/ }), open = async () => demo.hub.snapshot().inbox.filter((i) => i.request?.kind === 'question' && /^Choose/.test(demo.hub.sessions.get(i.sessionKey)!.name)).length;
    await tab('Notifications');
    await seen(all.nth(1));
    const answer = all.first().locator('button.answer').first();
    await answer.scrollIntoViewIfNeeded();
    await settled();
    const at = await centre(answer), text = await under(at);
    assert.equal(await open(), 2);
    await twice(at);
    await settled();
    assert.equal(await open(), 1);
    assert.equal(await under(at), text, 'no other question moved up, so this shows nothing');
    const own = all.first().getByLabel('Your answer');
    await own.fill('Something');
    await own.dblclick();
    assert.equal(await own.evaluate((e: HTMLInputElement) => e.value.slice(e.selectionStart!, e.selectionEnd!)), 'Something');
    await own.press('Enter');
    await settled();
    assert.equal(await open(), 0);
  });

  await check('a double-click hands over one conversation in Notifications, not the one that moves up as well', async () => {
    await agent('Fail one', 'fail');
    await agent('Fail two', 'fail');
    await tab('Notifications');
    const all = page.locator('.inbox .entry').filter({ hasText: /Fail (one|two)/ }), button = all.first().getByRole('button', { name: /^Continue with Codex/ });
    const handed = () => demo.hub.snapshot().sessions.filter((s) => s.session.project === 'twice' && s.session.adapterId === 'codex').length;
    await seen(all.nth(1));
    await button.scrollIntoViewIfNeeded();
    await settled();
    const at = await centre(button), before = handed();
    await twice(at);
    await settled();
    assert.equal(handed(), before + 1);
    assert.equal(await under(at), 'Continue with Codex', 'no other entry moved up, so this shows nothing');
    await tab('Projects');
  });

  await check('a double-click on Send does not agree to close a terminal', async () => {
    const live = () => demo.hub.sessions.get(keys.rests)!.attached;
    await tab('Notifications');
    await page.locator('.inbox .entry').filter({ hasText: 'Choose a font' }).locator('button.from').click();
    await panel.getByLabel('Prompt').fill('Take the second one');
    // In a panel that is this narrow, the button that agrees comes up where the arrow was.
    const edge = panel.getByRole('separator', { name: 'Width of this panel' }), e = (await edge.boundingBox())!;
    await page.mouse.move(e.x + e.width / 2, 300);
    await page.mouse.down();
    await page.mouse.move(1440 - 470, 300, { steps: 5 });
    await page.mouse.up();
    await settled();
    const send = (await panel.getByRole('button', { name: 'Take over and send' }).boundingBox())!, at = { x: send.x + 5, y: send.y + send.height / 2 };
    await twice(at);
    await settled();
    await seen(panel.getByRole('alertdialog'));
    assert.equal(live(), false);
    assert.equal(await under(at), 'Close it there and send', `the button is somewhere else, so this shows nothing: ${JSON.stringify([at, await panel.getByRole('button', { name: 'Close it there and send' }).boundingBox()])}`);
    await panel.getByRole('button', { name: 'Cancel' }).click();
    await edge.dblclick();
    await page.keyboard.press('Escape');
    await gone(panel);
  });

  await check('on the campus, a double-click on somebody at a desk allows nothing', async () => {
    await agent('Deploy four');
    await page.keyboard.press('Escape');
    await tab('Projects');
    await show('twice');
    const to = await enter(page, 'Deploy four'), before = allowed();
    await twice(to);
    await settled();
    assert.equal(allowed(), before);
    assert.equal(await under(to), 'Allow once', 'the button is somewhere else, so this shows nothing');
    await page.mouse.click(to.x, to.y);
    await settled();
    assert.equal(allowed(), before + 1);
  });

  for (const counts of [true, false]) await check(`with a finger, neither a tap that opens a card or a panel nor the next one allows anything${counts ? '' : ', also if the browser does not count them'}`, async () => {
    const wide = await (await browser.newContext({ viewport: { width: 1180, height: 820 }, hasTouch: true, colorScheme: 'light' })).newPage(), name = counts ? 'Deploy five' : 'Deploy six';
    wide.setDefaultTimeout(4000);
    listen(wide);
    if (!counts) await wide.addInitScript(() => {
      const real = Object.getOwnPropertyDescriptor(UIEvent.prototype, 'detail')!.get!;
      Object.defineProperty(UIEvent.prototype, 'detail', { get(this: UIEvent) { return Math.min(1, real.call(this)); } });
    });
    await wide.goto((await (await demo.client()).call('login_link')).url);
    await agent(name);
    await show('twice', wide);
    let to = await placeOf(wide, name, 'Allow once');
    const before = allowed();
    await bring(wide, name, to);
    const none = async (n: number) => {
      await taps(wide, to, n);
      await settled(wide);
      assert.equal(allowed(), before, `after ${n}`);
      assert.equal(await under(to, wide), 'Allow once', 'the button is somewhere else, so this shows nothing');
    };
    await none(2);
    await wide.keyboard.press('Escape');
    // In the campus the first tap shows the card, which asks as well, and the second one opens the panel as soon as the finger is up, which is before the click.
    to = await enter(wide, name);
    await taps(wide, to, 1);
    await seen(wide.locator('.campus-card').getByRole('button', { name: 'Allow once' }));
    await settled(wide);
    assert.equal(allowed(), before, 'after the card');
    await none(1);
    await wide.keyboard.press('Escape');
    to = await enter(wide, name);
    await none(3);
    await taps(wide, to, 1);
    await settled(wide);
    assert.equal(allowed(), before + 1);
    await wide.close();
  });
  await quiet();
} finally {
  await end();
}
