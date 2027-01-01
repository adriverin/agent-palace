// The cards beside what the pointer is on, in the campus: what stands on them, what their buttons do, and when they come and go.
// With scripted agents. Pass --shots <folder> to keep pictures, and --only <words> to run only the checks with these words in their name.
import assert from 'node:assert/strict';
import type { Locator } from 'playwright-core';
import { generate, townId, theMap, type CampusConfig } from '@acc/campus/world';
import { handsOn } from './campus-hands.ts';
import { openDemo } from './chrome.ts';

const { demo, keys, page, browser, listen, check: run, quiet, end, signIn, shot, panel, show, seen, gone } = await openDemo();
const at = process.argv.indexOf('--only'), only = at < 0 ? '' : process.argv[at + 1]!;
const check = async (what: string, f: () => Promise<unknown>) => { if (what.includes(only)) await run(what, () => f().catch(async (e) => { await shot('failed'); throw e; })); };
const layout = (): CampusConfig => demo.hub.campus.config, world = (project: string) => generate(layout(), townId(project));
const { onScreen, locate } = handsOn(page, layout);
const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true }), dialog = page.getByRole('dialog');
const over = page.locator('.campus-card'), about = (name: string) => page.getByRole('region', { name: `About ${name}` }), trail = page.getByRole('navigation', { name: 'Where you are' });
const session = (key: string) => demo.hub.sessions.get(key)!, wait = (ms: number) => page.waitForTimeout(ms);
/** Goes to an agent and gives the place of its seat on the screen. */
async function to(key: string) {
  await away();
  const s = demo.hub.sessions.get(key) ?? demo.hub.chain.planned.get(key)!;
  await page.keyboard.press('/');
  await dialog.getByLabel('Find a project, task or agent').fill(s.name);
  await dialog.getByRole('button', { name: `Walk to`, exact: false }).first().waitFor();
  await page.keyboard.press('Enter');
  await page.locator('dialog').waitFor({ state: 'detached' });
  await wait(500);
  const spot = demo.hub.campus.config.desks.find((d) => d.agent === key)!, desk = world(s.project).buildings.flatMap((b) => b.desks).find((d) => d.agent === key)!;
  assert(spot && desk, 'it has a desk');
  // Its head. Lower down, the label of a neighbour can lie beside it.
  return locate(desk.seat.x + 0.5, desk.seat.y - 0.5);
}
/** Off everything. */
const away = async () => { await page.mouse.move(700, 20); await gone(over); };
const point = async (p: { x: number; y: number }) => { await page.mouse.move(p.x - 3, p.y - 3); await page.mouse.move(p.x, p.y); };
const until = async (what: () => unknown, ms = 4000) => { for (const end = Date.now() + ms; !what(); await wait(30)) if (Date.now() > end) throw new Error(`waited for ${what}`); };

try {
  await signIn();
  await show('shop');
  await button('Game Visualisation').click();
  await seen(trail);

  await check('pointing at an agent shows its card after a moment, and it goes with the pointer or Escape', async () => {
    const p = await to(keys.finished), card = about('Find the refund rounding bug');
    await point(p);
    assert.equal(await over.count(), 0);
    await seen(card);
    for (const text of ['Finished', 'Claude', 'fix/refund-rounding', 'Asked']) await seen(card.getByText(text, { exact: false }));
    await shot('card-finished');
    await away();
    await point(p);
    await seen(card);
    await page.keyboard.press('Escape');
    await gone(over);
    // The same one does not come back by itself.
    await page.mouse.move(p.x + 2, p.y + 2);
    await wait(700);
    assert.equal(await over.count(), 0);
  });

  await check('the card stays while the pointer is on its way to it and on it; it goes once the agent is marked as done, with a way back', async () => {
    const p = await to(keys.finished), card = about('Find the refund rounding bug');
    await point(p);
    await seen(card);
    const box = (await over.boundingBox())!, done = card.getByRole('button', { name: 'Mark as done' }), b = (await done.boundingBox())!;
    assert(box.x > p.x || box.x + box.width < p.x, 'it does not cover what it is about');
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 25 });
    await wait(900);
    await done.click();
    await until(() => session(keys.finished).taskState === 'done');
    // At once, although the pointer has not moved.
    await gone(over);
    const undo = page.locator('.campus-notice').getByRole('button', { name: 'Undo' });
    await seen(undo);
    await shot('card-done');
    // The next one can be pointed at straight away.
    const next = await to(keys.working);
    await point(next);
    await seen(over);
    await away();
    demo.hub.edit(keys.finished, { taskState: 'needs_review' });
    await gone(undo);
    await point(await to(keys.finished));
    await done.click();
    await undo.click();
    await until(() => session(keys.finished).taskState === 'needs_review');
    await gone(undo);
    await point(await to(keys.finished));
    await seen(done);
    await away();
  });

  /** Two seconds later the card is still there, and the pointer is on it. */
  const stays = async (name: string) => {
    await wait(2000);
    assert.equal(await about(name).count(), 1, `the card of ${name} is still there`);
    const p = await page.evaluate(() => (window as unknown as { spot: { x: number; y: number } }).spot), b = (await over.boundingBox())!;
    assert(p.x >= b.x && p.x <= b.x + b.width && p.y >= b.y && p.y <= b.y + b.height, `the pointer is on it: ${JSON.stringify({ p, b })}`);
    assert(b.y >= 0 && b.y + b.height <= 900 - 90, `it fits: ${JSON.stringify(b)}`);
  };
  const press = async (of: Locator) => { const b = (await of.boundingBox())!, x = b.x + b.width / 2, y = b.y + b.height / 2; await page.mouse.move(x, y, { steps: 15 }); await wait(400); await page.mouse.down(); await page.mouse.up(); };

  const follow = () => page.evaluate(() => { const w = window as unknown as { spot: object }; addEventListener('pointermove', (e) => (w.spot = { x: e.clientX, y: e.clientY }), true); });

  await check('More, Less and the pencil leave the card open, under the pointer', async () => {
    await follow();
    const shop = session(keys.finished), name = 'Write the long manual';
    for (const [lines, what] of [[14, 'there is room for all of it'], [90, 'it is higher than the page']] as const) {
      const id = demo.hub.chain.plan({ cwd: shop.cwd, project: 'shop', name, task: 'Write the manual', adapter: 'claude', prompt: Array.from({ length: lines }, (_, i) => `Line ${i + 1} of the manual.`).join('\n'), after: [] });
      await until(() => layout().desks.some((d) => d.agent === id));
      const card = about(name);
      await point(await to(id));
      await seen(card);
      const small = (await over.boundingBox())!;
      await press(card.getByRole('button', { name: 'More' }));
      await seen(card.getByRole('button', { name: 'Less' }));
      await stays(name);
      assert((await over.boundingBox())!.height > small.height + 80, what);
      await shot(`card-more-${lines}`);
      await card.getByRole('button', { name: 'Less' }).scrollIntoViewIfNeeded();
      await press(card.getByRole('button', { name: 'Less' }));
      await seen(card.getByRole('button', { name: 'More' }));
      await stays(name);
      await press(card.getByRole('button', { name: 'Rename the agent' }));
      await stays(name);
      await page.keyboard.press('Escape');
      await stays(name);
      await away();
      demo.hub.chain.unplan(id);
      await until(() => !layout().desks.some((d) => d.agent === id));
    }
  });

  await check('More, Less and the pencil do the same on the card of a building, also for all that waits in it', async () => {
    await follow();
    const task = 'Load test', { cwd } = session(keys.finished), all: string[] = [];
    demo.hub.addTask('shop', task, { about: Array.from({ length: 12 }, (_, i) => `Goal ${i + 1} of the test.`).join('\n') });
    for (let i = 1; i <= 7; i++) all.push(await demo.hub.launch('claude', { cwd, project: 'shop', task, name: `Load ${i}`, prompt: 'ask' }));
    await until(() => all.every((k) => session(k).execution !== 'working' && layout().desks.some((d) => d.agent === k)));
    await page.getByRole('group', { name: 'Zoom' }).getByRole('button', { name: 'Town' }).click();
    const b = world('shop').buildings.find((x) => x.name === task)!, card = about(task);
    await away();
    await point(await locate(b.rect.x + b.rect.w / 2, b.rect.y + b.rect.h / 2));
    await seen(card);
    const waits = card.locator('.campus-waiting li');
    await press(card.getByRole('button', { name: '4 more' }));
    await stays(task);
    assert.equal(await waits.count(), 7);
    await shot('card-building-more');
    await press(card.getByRole('button', { name: 'Less' }));
    await stays(task);
    assert.equal(await waits.count(), 3);
    await press(card.getByRole('button', { name: 'More', exact: true }));
    await stays(task);
    await press(card.getByRole('button', { name: 'Rename the task' }));
    await stays(task);
    await page.keyboard.press('Escape');
    await stays(task);
    await away();
    for (const k of all) demo.hub.edit(k, { taskState: 'done' });
  });

  await check('a request shows all that would be allowed, and Allow once answers it', async () => {
    const p = await to(keys.permission), card = about('Release the shop package');
    await point(p);
    await seen(card);
    await seen(card.getByText('npm publish --access public --tag next', { exact: true }));
    await seen(card.getByText(/^Waits for you: permission/));
    await shot('card-permission');
    await page.emulateMedia({ colorScheme: 'dark' });
    await shot('card-permission-dark');
    await page.emulateMedia({ colorScheme: 'light' });
    const allow = card.getByRole('button', { name: 'Allow once' }), b = (await allow.boundingBox())!;
    await page.mouse.move(b.x + 9, b.y + 9, { steps: 20 });
    await allow.click();
    await until(() => !session(keys.permission).requests.length);
    await gone(card.getByRole('button', { name: 'Allow once' }));
    await away();
  });

  await check('one at work can be interrupted, and then told to go on', async () => {
    const p = await to(keys.working), card = about('Run the full test suite');
    await point(p);
    await seen(card.getByText('Working'));
    await shot('card-working');
    const stop = card.getByRole('button', { name: 'Interrupt' });
    await stop.hover();
    await stop.click();
    await until(() => session(keys.working).execution !== 'working');
    await shot('card-interrupted');
    await away();
  });

  await check('one that has not started has a desk and a card with Start, which goes on as the card of the agent', async () => {
    const shop = session(keys.finished), id = demo.hub.chain.plan({ cwd: shop.cwd, project: 'shop', name: 'Translate the manual', task: 'Write the manual', adapter: 'claude', prompt: 'say Translated.', after: [] });
    await until(() => layout().desks.some((d) => d.agent === id));
    const p = await to(id), card = about('Translate the manual');
    await point(p);
    await seen(card.getByText('Not started'));
    await seen(card.getByText('say Translated.'));
    await shot('card-planned');
    const start = card.getByRole('button', { name: 'Start', exact: true });
    await start.hover();
    await start.click();
    await until(() => !demo.hub.chain.planned.has(id));
    await seen(card.getByText('Finished'));
    await shot('card-started');
    await away();
  });

  await check('an agent that starts later, added at a free desk, sits there at once, and Start on its card brings it to life', async () => {
    // At the desk that one stands by.
    demo.hub.addTask('shop', 'Paint the van', {});
    await until(() => layout().buildings.some((b) => b.town === townId('shop') && b.name === 'Paint the van'));
    await page.keyboard.press('/');
    await dialog.getByLabel('Find a project, task or agent').fill('Paint the van');
    await dialog.getByRole('button', { name: 'Walk to', exact: false }).first().waitFor();
    await page.keyboard.press('Enter');
    await gone(dialog);
    await seen(trail.getByRole('button', { name: 'Paint the van', exact: true }));
    await trail.getByRole('button', { name: 'New agent' }).click();
    await dialog.getByRole('button', { name: 'Later' }).click();
    await dialog.getByLabel('What should it do?').fill('say Painted.');
    await dialog.getByRole('button', { name: 'Plan it' }).click();
    await gone(dialog);
    const made = () => [...demo.hub.chain.planned].find(([, p]) => p.prompt === 'say Painted.')?.[0];
    await until(made);
    const id = made()!;
    // Nobody had to ask for a desk, and its card says that it does not work.
    await until(() => layout().desks.some((d) => d.agent === id), 1000);
    const desk = layout().desks.find((d) => d.agent === id)!, { rect, seat } = world('shop').buildings.flatMap((b) => b.desks.map((d) => ({ ...d, rect: b.rect }))).find((d) => d.agent === id)!;
    assert(seat.x >= rect.x && seat.x < rect.x + rect.w);
    assert.equal(layout().buildings.find((b) => b.id === desk.building)?.name, 'Paint the van');
    const p = await locate(seat.x + 0.5, seat.y - 0.5), card = over.getByRole('region');
    await point(p);
    await seen(card.getByText('Not started'));
    await seen(card.getByText('Untitled'));
    await shot('card-later');
    await card.getByRole('button', { name: 'Start', exact: true }).click();
    await seen(card.getByText('Finished'));
    const key = [...demo.hub.sessions.values()].find((s) => s.prompt === 'say Painted.')!.key;
    assert.deepEqual([layout().desks.find((d) => d.agent === key), layout().desks.some((d) => d.agent === id)], [{ ...desk, agent: key }, false]);
    await away();
  });

  await check('a question can be answered on the card, and typing neither closes it nor moves the character', async () => {
    await show('payments-api');
    const p = await to(keys.choose), card = about('Set up storage for receipts'), was = await page.evaluate(() => localStorage.getItem('acc-campus-position'));
    await point(p);
    await seen(card);
    await shot('card-question');
    const field = card.getByPlaceholder(/Something else|Your answer/).first();
    await field.click();
    await page.keyboard.type('wasd e n g');
    await page.mouse.move(700, 20);
    await wait(1000);
    assert.equal(await field.inputValue(), 'wasd e n g');
    assert.equal(await page.evaluate(() => localStorage.getItem('acc-campus-position')), was);
    await field.fill('');
    await card.getByRole('button', { name: 'Open' }).click();
    await gone(over);
    await seen(panel);
    await page.keyboard.press('Escape');
    await gone(panel);
  });

  await check('a building shows its task, who is in it and what waits, and gets another name by a double-click', async () => {
    await show('shop');
    demo.hub.editTask('shop', 'Ship version 2.4', 'Ship version 2.4', 'Everything on the list, and the notes for it.');
    const of = () => demo.hub.tasks.get('shop\nShip version 2.4') ?? demo.hub.tasks.get('shop\nShip version 3')!, prefix = of().prefix, place = () => layout().buildings.find((b) => b.prefix === prefix && b.town === townId('shop'))!, plot = place().plot;
    await page.getByRole('group', { name: 'Zoom' }).getByRole('button', { name: 'Town' }).click();
    const b = world('shop').buildings.find((x) => x.prefix === prefix)!, p = await locate(b.rect.x + b.rect.w / 2, b.rect.y + b.rect.h / 2), card = over.getByRole('region');
    await point(p);
    await seen(about('Ship version 2.4'));
    for (const t of ['Everything on the list', 'Not written yet', prefix]) await seen(card.getByText(t));
    await shot('card-building');
    await card.getByText('Ship version 2.4', { exact: true }).first().dblclick();
    const name = card.getByRole('textbox', { name: 'Name of the task' });
    await name.fill('Something else');
    await page.keyboard.press('Escape');
    await gone(name);
    await seen(about('Ship version 2.4'));
    await card.getByRole('button', { name: 'Rename the task' }).click();
    await name.fill('Ship version 3');
    await page.keyboard.press('Enter');
    await seen(about('Ship version 3'));
    assert.deepEqual([of().name, of().prefix, place().plot], ['Ship version 3', prefix, plot]);
    // Another task has this name already, and what was typed is still there.
    await card.getByRole('button', { name: 'Rename the task' }).click();
    await name.fill('Refund total is off by a cent');
    await page.keyboard.press('Enter');
    await seen(card.getByText(/has a task .* already/));
    await page.keyboard.press('Escape');
    await away();
  });

  await check('the panel of a building has its summary and its history, and its name is changed in it', async () => {
    await show('shop');
    const task = 'Refund total is off by a cent', prefix = demo.hub.tasks.get(`shop\n${task}`)!.prefix, plot = () => layout().buildings.find((b) => b.prefix === prefix && b.town === townId('shop'))!.plot, was = plot();
    await to(keys.finished);
    // Pointing at its name in the trail shows its card, too. From there it goes on to the history.
    await trail.getByRole('button', { name: task, exact: true }).hover();
    await seen(about(task));
    await over.getByRole('button', { name: 'Summarise' }).click();
    const sum = over.locator('.fact').filter({ hasText: 'Summary' });
    await seen(sum.getByText(/^by a scripted model/));
    await shot('card-trail');
    await over.getByRole('button', { name: 'History' }).click();
    const sheet = page.getByRole('dialog', { name: task }), past = sheet.getByRole('region', { name: 'History' }), line = past.getByRole('button', { name: /Find the refund rounding bug/ }).first();
    await seen(line);
    await seen(past.getByRole('heading', { name: 'Today' }));
    assert.equal(await past.locator('.commit').count(), 0);
    demo.hub.setBrief(`task:shop\n${task}`, { ...demo.hub.briefs.get(`task:shop\n${task}`)!, body: { headline: 'The rounding is right again, and one test is missing.', status: 'Refunds are now rounded once, at the end, and not for each line. That was the cent. All 42 tests pass. A test for three lines with a third of a cent each is still missing.', watch: ['The fix is on a branch and not merged.'], next: ['Write the missing test.', 'Merge the branch.'] } });
    await seen(sheet.getByText('Merge the branch.'));
    await sheet.evaluate((e) => (e.scrollTop = 0));
    await shot('panel-building');
    await page.emulateMedia({ colorScheme: 'dark' });
    await shot('panel-building-dark');
    await page.emulateMedia({ colorScheme: 'light' });
    await sheet.getByRole('button', { name: 'Rename the task' }).click();
    const name = sheet.getByRole('textbox', { name: 'Name of the task' });
    await name.fill('Something else');
    await page.keyboard.press('Escape');
    await gone(name);
    await seen(sheet);
    await sheet.getByRole('heading', { level: 2 }).getByText(task).dblclick();
    await name.fill('Refunds to the cent');
    await page.keyboard.press('Enter');
    const renamed = page.getByRole('dialog', { name: 'Refunds to the cent' });
    await seen(renamed.getByText('Merge the branch.'));
    assert.deepEqual([demo.hub.tasks.get('shop\nRefunds to the cent')?.prefix, plot()], [prefix, was]);
    demo.hub.editTask('shop', 'Refunds to the cent', task);
    await line.click();
    await gone(dialog);
    await seen(panel);
    await panel.getByRole('button', { name: 'Close the conversation' }).click();
    await gone(panel);
  });

  await check('the panel of a town has the summary and history of its project, with the commits, newest first', async () => {
    await show('shop');
    await seen(trail.getByRole('button', { name: 'shop', exact: true }));
    await trail.getByRole('button', { name: 'shop', exact: true }).hover();
    await over.getByRole('button', { name: 'Summary and history of shop' }).click();
    const sheet = page.getByRole('dialog', { name: 'shop' }), past = sheet.getByRole('region', { name: 'History' });
    await seen(past.locator('.commit').first());
    await seen(past.getByText(/commits? on /));
    const times = (await demo.hub.pastOf('shop', 90)).steps.map((s) => s.at);
    assert.deepEqual(times, times.toSorted((a, b) => b - a));
    await shot('panel-town');
    await page.keyboard.press('Escape');
    await gone(dialog);
  });

  await check('on the map a town shows its project, and Go in leads there', async () => {
    await show();
    await page.waitForFunction((p) => JSON.parse(localStorage.getItem('acc-campus-position') ?? '{}').place === p, theMap);
    await page.getByRole('group', { name: 'Zoom' }).getByRole('button', { name: 'Map' }).click();
    const t = generate(layout()).towns.find((t) => t.project === 'shop')!, p = await locate(t.rect.x + t.rect.w / 2, t.rect.y + t.rect.h / 2);
    await point(p);
    const card = about('shop');
    await seen(card);
    await shot('card-town');
    const go = card.getByRole('button', { name: 'Go in' });
    await go.hover();
    await go.click();
    await gone(over);
    await seen(trail.getByRole('button', { name: 'shop', exact: true }));
  });

  await check('the small map says the name of what the pointer is on: the prefix and the task in a town, the project on the map', async () => {
    const map = page.locator('.campus-hud .mini-map'), tag = page.locator('.map-tag'), long = 'Move all orders of the last ten years to the new payments service';
    demo.hub.addTask('shop', long, {});
    await until(() => layout().buildings.some((b) => b.town === townId('shop') && b.name === long));
    const of = demo.hub.tasks.get(`shop\n${long}`)!, all = () => world('shop').buildings;
    await show('shop');
    await seen(trail.getByRole('button', { name: 'shop', exact: true }));
    await map.locator('g').nth(all().length - 1).waitFor({ state: 'attached' });
    await map.locator('g').nth(all().findIndex((b) => b.prefix === of.prefix)).hover();
    await seen(tag.getByText(long));
    assert.equal(await tag.innerText().then((t) => t.startsWith(of.prefix)), true);
    const { cut, right, low } = await tag.evaluate((e) => ({ cut: e.lastElementChild!.scrollWidth > e.lastElementChild!.clientWidth, right: e.getBoundingClientRect().right, low: e.getBoundingClientRect().top }));
    assert(cut && right <= 1440 && low > 60, JSON.stringify({ cut, right, low }));
    await shot('map-tag-town');
    await away();
    await gone(tag);
    await show();
    await page.waitForFunction((p) => JSON.parse(localStorage.getItem('acc-campus-position') ?? '{}').place === p, theMap);
    await map.locator('g').nth(generate(layout()).towns.findIndex((t) => t.project === 'website')).hover();
    await seen(tag.getByText('website', { exact: true }));
    await shot('map-tag');
    await away();
    demo.hub.removeTask('shop', long);
  });

  await check('the question mark explains the signs as well as the keys', async () => {
    await button('Keys and signs').click();
    for (const text of ['Plan used up', 'Not started', 'Waits for you']) await seen(dialog.getByText(text, { exact: true }));
    await shot('signs');
    await page.emulateMedia({ colorScheme: 'dark' });
    await shot('signs-dark');
    await page.emulateMedia({ colorScheme: 'light' });
    await page.keyboard.press('Escape');
    await gone(dialog);
  });

  await check('across a row of desks no card comes up, and an open one does not change on the way', async () => {
    await show('payments-api');
    const p = await to(keys.edit), desks = world('payments-api').buildings.flatMap((b) => b.desks).filter((d) => d.agent), own = desks.find((d) => d.agent === keys.edit)!, next = desks.find((d) => d.seat.y === own.seat.y && d !== own)!;
    const q = { x: p.x + (next.seat.x - own.seat.x) * 32, y: p.y }, side = Math.sign(q.x - p.x);
    await page.evaluate(() => {
      const w = window as unknown as { seen: string[] };
      w.seen = [];
      new MutationObserver(() => { const now = document.querySelector('.campus-card section')?.getAttribute('aria-label') ?? ''; if (now !== (w.seen.at(-1) ?? '')) w.seen.push(now); }).observe(document.querySelector('.campus')!, { childList: true, subtree: true });
    });
    const names = () => page.evaluate(() => (window as unknown as { seen: string[] }).seen);
    for (let i = 0; i < 3; i++) for (const to of [q, p]) await page.mouse.move(to.x, to.y, { steps: 14 });
    await page.mouse.move(700, 20, { steps: 5 });
    await wait(500);
    assert.deepEqual(await names(), []);
    // From the one on the far side to its card, over the other one.
    const [far, near] = side > 0 ? [p, q] : [q, p], [first, other] = [far, near].map((at) => session((at === p ? own : next).agent!).name);
    await point(far);
    await seen(about(first!));
    const box = (await over.boundingBox())!, to_ = { x: box.x + 40, y: box.y + 60 };
    await page.mouse.move(near.x, near.y, { steps: 12 });
    await page.mouse.move(to_.x, to_.y, { steps: 12 });
    await wait(700);
    assert.deepEqual(await names(), [`About ${first}`]);
    // Whoever rests on the other one means that.
    await page.mouse.move(near.x, near.y);
    await seen(about(other!));
    await away();
  });

  await check('with a finger, the first tap shows the card and the second one opens it', async () => {
    const pad = await (await browser.newContext({ viewport: { width: 1180, height: 820 }, hasTouch: true, colorScheme: 'dark' })).newPage();
    pad.setDefaultTimeout(4000);
    listen(pad);
    await pad.goto((await (await demo.client()).call('login_link')).url);
    await show('shop', pad);
    await pad.getByRole('button', { name: 'Game Visualisation' }).click();
    await seen(pad.locator('.campus-hint'));
    const hands = handsOn(pad, layout), desk = world('shop').buildings.flatMap((b) => b.desks).find((d) => d.agent === keys.finished)!;
    await pad.locator('.campus-world').focus();
    await pad.keyboard.press('/');
    await pad.getByRole('dialog').getByLabel('Find a project, task or agent').fill('Find the refund rounding bug');
    await pad.keyboard.press('Enter');
    const p = await hands.onScreen(desk.seat.x + 0.5, desk.seat.y - 0.5), its = pad.getByRole('region', { name: 'About Find the refund rounding bug' });
    await pad.touchscreen.tap(p.x, p.y);
    await seen(its);
    await wait(700);
    await shot('card-finger', pad);
    await seen(its);
    assert.equal(await pad.getByRole('complementary').count(), 0);
    await its.getByRole('button', { name: 'Close' }).tap();
    await gone(its);
    await wait(400);
    await pad.touchscreen.tap(p.x, p.y);
    await seen(its);
    await wait(500);
    await pad.touchscreen.tap(p.x, p.y);
    await seen(pad.getByRole('complementary'));
    await gone(its);
    await pad.close();
  });

  await quiet();
} finally {
  await end();
}
