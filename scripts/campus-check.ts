// The campus with the real generator, daemon and engine, and only scripted agents. Pass --shots <folder> to keep pictures.
// Each run invents another campus. If one fails, --seed <what it printed last> gives the same one again.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from 'playwright-core';
import { generate, theMap, townId, type CampusConfig, type CampusFile } from '@acc/campus/world';
import type { Viewpoint } from '@acc/campus/engine/types';
import { edge, T } from '../packages/campus/src/engine/map.ts';
import { Camera } from '../packages/campus/src/engine/camera.ts';
import { hues } from '@acc/campus/engine/colours';
import { openDemo } from './chrome.ts';

const { demo, folder, keys, page, browser, check, quiet, end, signIn, shot, panel, card, dock, show, tab, entry, projects, seen, gone, listen, phone } = await openDemo();
const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true });
const map = page.locator('.campus canvas').first(), hint = page.locator('.campus-hint'), trail = page.getByRole('navigation', { name: 'Where you are' });
const dialog = page.getByRole('dialog'), key = (s: string) => page.keyboard.press(s), message = dock.getByRole('textbox');
/** Where the character came to rest last. */
const viewpoint = () => page.evaluate(() => JSON.parse(localStorage.getItem('acc-campus-position')!) as Viewpoint);
const position = async () => (await viewpoint()).at;
const moved = (from: { x: number; y: number }) => page.waitForFunction((a) => { const b = JSON.parse(localStorage.getItem('acc-campus-position')!).at; return a.x !== b.x || a.y !== b.y; }, from);
const layout = (): CampusConfig => demo.hub.campus.config;
const find = async (q: string) => {
  await key('/');
  await dialog.getByLabel('Find a project, task or agent').fill(q);
  await seen(dialog.getByRole('listitem'));
};
const close = async () => { await key('Escape'); await page.locator('dialog').waitFor({ state: 'detached' }); };
const enter = async () => { await key('g'); await seen(trail); };

/** Where a tile is on the screen, worked out as the engine does it. */
async function onScreen(x: number, y: number) {
  // The camera follows the last step and writes the position 250 ms after it stops.
  await page.waitForTimeout(1200);
  const v = await viewpoint(), world = generate(layout(), v.place), box = (await page.locator('.campus-world').boundingBox())!, covered = await page.locator('.side').count(), c = new Camera();
  const b = world.bounds;
  c.w = box.width; c.h = box.height; c.insets = { top: 56, bottom: 128, left: covered ? 296 : 0, right: 0 };
  c.land = { x: (b.x - edge / 3) * T, y: (b.y - edge / 3) * T, w: (b.w + (2 * edge) / 3) * T, h: (b.h + (2 * edge) / 3) * T };
  c.zoom = c.goal = v.zoom;
  c.free = v.camera ? { x: v.camera.x * T, y: v.camera.y * T } : null;
  // The engine centres the picture ten pixels above the character's feet.
  c.snap({ x: v.at.x * T, y: v.at.y * T - 10 });
  const o = c.origin();
  return { x: box.x + o.x + x * T * v.zoom, y: box.y + o.y + y * T * v.zoom };
}
/** Drags the picture until the place is in the open part. */
async function locate(x: number, y: number) {
  for (let n = 0; ; n++) {
    const p = await onScreen(x, y), dx = p.x < 340 ? 380 - p.x : p.x > 1240 ? 1200 - p.x : 0, dy = p.y < 200 ? 240 - p.y : p.y > 740 ? 700 - p.y : 0;
    if ((!dx && !dy) || n > 5) return p;
    const by = (d: number, most: number) => Math.max(-most, Math.min(most, d));
    await page.mouse.move(860, 440); await page.mouse.down(); await page.mouse.move(860 + by(dx, 480) / 2, 440 + by(dy, 230) / 2); await page.mouse.move(860 + by(dx, 480), 440 + by(dy, 230)); await page.mouse.up();
  }
}
const click = async (x: number, y: number) => { const p = await locate(x, y); await page.mouse.click(p.x, p.y); };

const world = (project: string) => generate(layout(), townId(project));
const jump = async (q: string, how = 'Enter') => { await find(q); await key(how); };
const crumb = (name: string) => trail.getByRole('button', { name, exact: true });
const notice = page.locator('.campus-notice');
const there = (place: string) => page.waitForFunction((p) => JSON.parse(localStorage.getItem('acc-campus-position') ?? '{}').place === p, place);
const says = (what: string | RegExp) => hint.getByText(what).waitFor({ timeout: 12000 });
const again = process.argv.indexOf('--seed');
if (again > 0) demo.hub.campus.edit([{ type: 'reseed', seed: process.argv[again + 1]! }]);

const loaded: string[] = [];
page.on('request', (r) => loaded.push(new URL(r.url()).pathname));
// What the engine takes from the graphics card, to see that it gives it back; and how often something draws.
await page.addInitScript(() => {
  const w = window as unknown as { contexts: WebGL2RenderingContext[]; frames: number };
  w.contexts = [];
  w.frames = 0;
  const get = HTMLCanvasElement.prototype.getContext, frame = window.requestAnimationFrame;
  HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...a: unknown[]) {
    const c = (get as (...a: unknown[]) => unknown).apply(this, a);
    if (a[0] === 'webgl2' && c && !w.contexts.includes(c as WebGL2RenderingContext)) w.contexts.push(c as WebGL2RenderingContext);
    return c;
  } as typeof get;
  window.requestAnimationFrame = (f) => { w.frames++; return frame.call(window, f); };
});
const graphics = () => page.evaluate(() => { const { contexts, frames } = window as unknown as { contexts: WebGL2RenderingContext[]; frames: number }; return { all: contexts.length, held: contexts.filter((c) => !c.isContextLost()).length, frames }; });

try {
  await signIn();
  await seen(card('Release the shop'));

  await check('the campus loads on demand, and Back returns to the same cards, drafts and tab', async () => {
    await show('shop');
    await card('Find the refund rounding bug').click();
    await panel.getByLabel('Prompt').fill('Keep this for the agent');
    await message.fill('Keep this for the project');
    await panel.getByRole('button', { name: 'Details', exact: true }).click();
    assert(!loaded.some((s) => s.startsWith('/campus')));
    await button('Game Visualisation').click();
    await seen(map);
    assert(page.url().includes('view=campus'));
    await seen(panel.getByRole('button', { name: 'Details', pressed: true }));
    assert.equal(await message.inputValue(), 'Keep this for the project');
    await shot('campus-panel');
    await page.goBack();
    await gone(map);
    await seen(card('Release the shop'));
    assert.equal(await panel.getByLabel('Prompt').inputValue(), 'Keep this for the agent');
    assert.equal(await message.inputValue(), 'Keep this for the project');
    await message.fill('');
    await message.blur();
    await enter();
    assert.equal(loaded.filter((s) => s === '/campus.js').length, 1);
    // First the conversation above the message bar, then the panel, as over the cards.
    await key('Escape');
    await seen(panel);
    await key('Escape');
    await gone(panel);
  });

  await check('the first time, it shows all towns and where somebody waits', async () => {
    const other = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'light' })).newPage();
    listen(other);
    await other.goto((await (await demo.client()).call('login_link')).url);
    await other.getByRole('button', { name: 'Game Visualisation' }).click();
    await seen(other.getByRole('group', { name: 'Zoom' }).getByRole('button', { name: 'Map', pressed: true }));
    await other.waitForTimeout(600);
    await shot('campus-first', other);
    await other.close();
  });

  await check('keys walk only while nobody types, reads or has something open', async () => {
    await there(townId('shop'));
    let at = await position();
    await key('n');
    await moved(at);
    await seen(hint.getByText(/^Talk to/));
    at = await position();
    await message.focus();
    await page.keyboard.type('wasd/gn1');
    await key('ArrowUp');
    assert.equal(await message.inputValue(), 'wasd/gn1');
    await message.fill('');
    await page.locator('.campus-world').focus();
    await key('?');
    await seen(dialog.getByText('Campus keys'));
    await page.keyboard.down('ArrowDown');
    await page.waitForTimeout(250);
    await page.keyboard.up('ArrowDown');
    await close();
    await page.waitForTimeout(300);
    assert.deepEqual(await position(), at);
    // Nobody is in the way outside.
    await trail.getByRole('button', { name: 'Map', exact: true }).click();
    await there(theMap);
    await crumb('Map').click();
    await page.waitForTimeout(600);
    at = await position();
    await page.keyboard.down('ArrowDown');
    await page.waitForTimeout(400);
    await page.keyboard.up('ArrowDown');
    await moved(at);
    assert((await position()).y > at.y);
    await shot('campus-outside');
    await key('Meta+b');
    await gone(projects);
    await key('Meta+b');
    await seen(projects);
    await key('Meta+k');
    assert(await message.evaluate((el) => el === document.activeElement));
    await page.locator('.campus-world').focus();
  });

  await check('what needs the user is counted, listed and one key away', async () => {
    const urgent = page.locator('.campus-actions .urgent');
    const n = Number.parseInt(await urgent.innerText(), 10);
    await urgent.click();
    await seen(dialog.getByText('Waiting for you'));
    assert.equal(await dialog.getByRole('listitem').count(), n);
    assert.equal(await page.locator('.mini-map .pending').count(), 3);
    await shot('campus-waiting');
    await close();
  });

  await check('a notification that was dismissed needs nobody here either', async () => {
    const urgent = page.locator('.campus-actions .urgent'), n = Number.parseInt(await urgent.innerText(), 10), reads = (count: number) => urgent.filter({ hasText: new RegExp(`^${count}\\D`) });
    await demo.hub.launch('claude', { cwd: folder, project: 'website', name: 'Failed before', prompt: 'fail' });
    await seen(reads(n + 1));
    await tab('Notifications');
    await entry('Failed before').getByRole('button', { name: 'Dismiss' }).click();
    await gone(entry('Failed before'));
    await tab('Projects');
    await seen(reads(n));
    await urgent.click();
    assert.equal(await dialog.getByRole('listitem').filter({ hasText: 'Failed before' }).count(), 0);
    await close();
    // It still looks as it is.
    await find('Failed before');
    await seen(dialog.getByRole('listitem').locator('.status.fail'));
    // In a field for searching, the first Escape only empties it.
    await dialog.getByLabel('Find a project, task or agent').fill('');
    await close();
  });

  await check('one that failed and is marked as done is done and needs nobody, although its program is still connected', async () => {
    const urgent = page.locator('.campus-actions .urgent'), n = Number.parseInt(await urgent.innerText(), 10), reads = (count: number) => urgent.filter({ hasText: new RegExp(`^${count}\\D`) });
    const failed = await demo.hub.launch('codex', { cwd: folder, project: 'website', name: 'Out of usage', prompt: 'fail' });
    await seen(reads(n + 1));
    await find('Out of usage');
    await seen(dialog.getByRole('listitem').locator('.status.fail'));
    // Opened from the list, because it may not have a desk to jump to yet.
    await dialog.getByRole('listitem').getByRole('button', { name: /^Open/ }).click();
    await panel.getByRole('button', { name: 'Mark as done' }).click();
    await seen(reads(n));
    const { connection, execution } = demo.hub.sessions.get(failed)!;
    assert.deepEqual([connection, execution], ['live', 'failed']);
    await key('Escape');
    await gone(panel);
    await key('/');
    await dialog.getByLabel('Find a project, task or agent').fill('Out of usage');
    await seen(dialog.getByText('Nothing is called that.'));
    assert(!layout().desks.some((d) => d.agent === failed));
    await shot('campus-done');
    await dialog.getByLabel('Find a project, task or agent').fill('');
    await close();
    await tab('Notifications');
    assert.equal(await entry('Out of usage').count(), 0);
    await tab('Projects');
  });

  await check('search finds an agent by its code, jumps there, and a reload stays there', async () => {
    await find('REL-1');
    await key('Enter');
    await gone(dialog);
    await seen(hint.getByText('Talk to REL-1'));
    await gone(panel);
    await seen(trail.getByText('Ship version 2.4'));
    await seen(projects.locator('[aria-current]').filter({ hasText: 'shop' }));
    await page.waitForTimeout(400);
    const at = await position();
    await page.reload();
    await seen(hint.getByText('Talk to REL-1'));
    assert.deepEqual(await position(), at);
    await shot('campus-agent');
  });

  await check('walk to a desk, open it with E, and allow something once', async () => {
    await jump('Compress images');
    await there(townId('website'));
    await says(/^Talk to/);
    await find('REL-1');
    await key('Shift+Enter');
    await hint.getByText('Talk to REL-1').waitFor({ timeout: 15000 });
    await key('e');
    const allow = panel.getByRole('button', { name: 'Allow once', exact: true });
    await allow.click();
    await gone(allow);
    assert(demo.claude.calls.some((c) => c.endsWith(' allow')));
    await key('Escape');
    await gone(panel);
    await seen(map);
    assert(page.url().includes('view=campus'));
  });

  await check('E in a building shows its task with the actions that the dashboard has', async () => {
    // One without agents. Beside somebody, E talks to them, and where one lands in a building is different in each campus.
    demo.hub.addTask('shop', 'Write the manual', { about: 'For those who send something back.' });
    await find('Write the manual');
    await seen(dialog.getByRole('listitem').filter({ hasText: 'Write the manual' }));
    await key('Enter');
    await seen(hint.getByText('About Write the manual'));
    await key('e');
    for (const name of ['Add subtask', 'Add an agent', 'Edit task', 'Customise']) await seen(dialog.getByRole('button', { name }));
    await dialog.getByRole('button', { name: 'Edit task' }).click();
    await seen(dialog.getByRole('textbox', { name: /description/i }));
    await close();
  });

  await check('the project list leads to a town, and the cards then show the same project', async () => {
    await show('website');
    await seen(trail.getByText('website'));
    await there(townId('website'));
    await key('g');
    await gone(trail);
    await seen(card('Compress images'));
    await gone(card('Release the shop'));
    await enter();
    await seen(trail.getByText('website'));
  });

  await check('the page keeps the project of a message that was begun, and follows the character once it is gone', async () => {
    const shown = (name: string) => projects.locator('[aria-current]').filter({ hasText: name });
    await message.fill('Not sent yet');
    await key('Escape');
    await message.blur();
    const to = (await dock.innerText()).split('\n')[0];
    await jump('payments-api');
    await seen(crumb('payments-api'));
    await seen(shown('payments-api'));
    assert.equal((await dock.innerText()).split('\n')[0], to);
    assert.equal(await message.inputValue(), 'Not sent yet');
    await message.fill('');
    await key('Escape');
    await message.blur();
    await seen(dock.getByText(/payments-api/));
  });

  await check('arrow keys scroll a panel that was reached with Tab, and walk again from the campus', async () => {
    await find('Failed before');
    await key('Enter');
    await seen(hint.getByText(/^Talk to/));
    await key('e');
    await seen(panel);
    // Nobody is in the way outside.
    let at = await position();
    await trail.getByRole('button', { name: 'Map', exact: true }).click();
    await there(theMap);
    await crumb('Map').click();
    await page.waitForTimeout(600);
    const inside = () => page.evaluate(() => !!document.activeElement?.closest('.panel') && !document.activeElement.matches('input, textarea, select, [role="separator"]'));
    for (let i = 0; i < 60 && !await inside(); i++) await key('Tab');
    assert(await inside(), 'Tab does not lead into the panel');
    const press = async () => { await page.keyboard.down('ArrowDown'); await page.waitForTimeout(250); await page.keyboard.up('ArrowDown'); };
    at = await position();
    await press();
    // The camera follows the last step and writes the position 250 ms after it stops.
  await page.waitForTimeout(1200);
    assert.deepEqual(await position(), at);
    await page.locator('.campus-world').focus();
    await press();
    await moved(at);
    // On the way, Tab came by the message bar, which unfolds the conversation.
    if (await page.locator('.talk').count()) await key('Escape');
    await key('Escape');
    await gone(panel);
  });

  await check('a click on the vacant site adds a town, and the others keep their plots and desks', async () => {
    const before = structuredClone(layout()), target = path.join(folder, 'spectra');
    fs.mkdirSync(target);
    await show();
    await there(theMap);
    const v = generate(layout()).vacant!;
    await click(v.stand.x + 0.5, v.stand.y + 0.5);
    await says('Add a project');
    await page.waitForFunction(({ x, y }) => {
      const v: Viewpoint = JSON.parse(localStorage.getItem('acc-campus-position')!);
      return !v.camera && Math.hypot(v.at.x - x - 0.5, v.at.y - y - 0.5) < 0.2;
    }, v.stand);
    await click(v.sign.x + 0.5, v.sign.y - 1);
    await seen(dialog.getByText('New project'));
    await dialog.getByLabel('Folder', { exact: true }).fill(target);
    await button('Add project').click();
    await gone(dialog);
    await seen(crumb('spectra'));
    await there(townId('spectra'));
    await says('Add a task');
    await show();
    await there(theMap);
    const { plot } = generate(layout()).towns.find((t) => t.project === 'spectra')!;
    assert(v.sign.x >= plot.x && v.sign.x < plot.x + plot.w && v.sign.y >= plot.y && v.sign.y < plot.y + plot.h);
    const after = layout();
    for (const t of before.towns) assert.deepEqual(after.towns.find((x) => x.id === t.id), t);
    for (const b of before.buildings) assert.deepEqual(after.buildings.find((x) => x.id === b.id), b);
    assert.deepEqual(after.desks, before.desks);
  });

  await check('a town gets another sign and place without a change to its project, and both can be undone', async () => {
    const spectra = () => layout().towns.find((b) => b.project === 'spectra')!, before = structuredClone(spectra());
    await button('Campus settings').click();
    await dialog.getByLabel('Town or building').selectOption({ label: 'spectra' });
    await dialog.getByLabel('Name on the sign').fill('Spectroscope');
    // The colours are those that the engine paints with.
    const colours = dialog.getByRole('group', { name: 'Colour' }).getByRole('button'), hue = (before.hue + 1) % hues.length;
    assert.deepEqual(await colours.locator('circle').evaluateAll((all) => all.map((c) => Number.parseInt(c.getAttribute('fill')!.slice(1), 16))), hues);
    await colours.nth(hue).click();
    await button('Apply').click();
    await seen(button('Undo the change to spectra'));
    assert.equal(spectra().hue, hue);
    await page.locator('.mini-map title').filter({ hasText: 'Spectroscope' }).waitFor({ state: 'attached' });
    await dialog.locator('.campus-plan .free').first().click();
    assert.match(await dialog.getByLabel('Place').inputValue(), /"move"/);
    await shot('campus-settings');
    await button('Apply').click();
    await seen(button('Undo the change to Spectroscope'));
    assert.notDeepEqual(spectra().plot, before.plot);
    assert.equal(spectra().label, 'Spectroscope');
    await button('Undo the change to Spectroscope').click();
    await button('Undo the change to spectra').click();
    await gone(button(/^Undo/));
    assert.deepEqual(spectra(), before);
    await close();
  });

  await check('undo is still there after a look at the cards, and a step that is not possible any more does not stop the others', async () => {
    const of = (name: string) => layout().towns.find((b) => b.project === name)!, before = structuredClone(of('spectra')), other = structuredClone(of('website')), elsewhere = await demo.client();
    const move = (id: string, plot: typeof before.plot) => elsewhere.call('campus_edit', { edits: [{ type: 'move', id, plot: plot! }] });
    await button('Campus settings').click();
    await dialog.getByLabel('Town or building').selectOption({ label: 'spectra' });
    await dialog.getByLabel('Name on the sign').fill('Spectroscope');
    await button('Apply').click();
    await seen(button('Undo the change to spectra'));
    await dialog.locator('.campus-plan .free').first().click();
    await button('Apply').click();
    await seen(button('Undo the change to Spectroscope'));
    await close();
    await key('g');
    await gone(trail);
    await enter();
    // Meanwhile, somebody else takes the plot that it came from.
    await move(other.id, before.plot);
    await button('Campus settings').click();
    await button('Undo the change to Spectroscope').click();
    await seen(dialog.getByRole('alert').getByText(/cannot be undone any more\. This plot is not free/));
    await button('Undo the change to spectra').click();
    await gone(button(/^Undo/));
    assert.equal(of('spectra').label, undefined);
    await close();
    await move(other.id, other.plot);
    await move(before.id, before.plot);
  });

  await check('an agent gets another free desk in its building, and undo brings it back', async () => {
    const of = [...demo.hub.sessions.values()].find((s) => s.name === 'Release the shop package')!.key, seat = () => layout().desks.find((d) => d.agent === of)!, before = structuredClone(seat());
    await find('Ship version 2.4');
    await key('Enter');
    await trail.getByRole('button', { name: 'About Ship version 2.4' }).click();
    await shot('campus-building');
    await dialog.getByRole('button', { name: /^Move .*Release the shop package to another desk$/ }).click();
    await dialog.locator('.campus-plan .free').first().click();
    assert.match(await dialog.getByRole('combobox', { name: 'Desk', exact: true }).locator('option:checked').innerText(), /^Row \d+, desk \d+ from the left$/);
    await shot('campus-desk');
    await button('Apply').click();
    await seen(button('Undo the change to Release the shop package'));
    assert.equal(seat().building, before.building);
    assert.notDeepEqual(seat(), before);
    await button('Undo the change to Release the shop package').click();
    await gone(button(/^Undo/));
    assert.deepEqual(seat(), before);
    // The settings of the building have it, too, below the rest.
    await dialog.getByLabel('Town or building').selectOption({ label: 'shop' });
    await dialog.getByLabel('Town or building').selectOption({ label: 'shop › Ship version 2.4' });
    await seen(dialog.getByLabel('Name on the sign'));
    await seen(dialog.getByLabel('Another desk for'));
    await dialog.getByLabel('Name on the sign').fill('Shipping office');
    await button('Apply').click();
    await seen(button('Undo the change to Ship version 2.4'));
    assert.equal(world('shop').buildings.find((b) => b.id === before.building)?.name, 'Shipping office');
    await button('Undo the change to Ship version 2.4').click();
    await gone(button(/^Undo/));
    await close();
  });

  await check('the town, the column and the address agree, also after Back and Forward', async () => {
    await crumb('Map').click();
    await there(theMap);
    await seen(projects.locator('[aria-current]').filter({ hasText: 'All projects' }));
    const t = generate(layout()).towns.find((t) => t.project === 'website')!;
    await click(t.rect.x + t.rect.w / 2, t.rect.y + t.rect.h / 2);
    await there(t.id);
    await seen(projects.locator('[aria-current]').filter({ hasText: t.project }));
    assert.equal(new URLSearchParams(page.url().split('#')[1]).get('p'), t.project);
    await page.goBack();
    await there(theMap);
    await page.goForward();
    await there(t.id);
    await shot('campus-town');
    const exit = world(t.project).exits[0]!;
    await click(exit.x + exit.w / 2, exit.y + exit.h / 2);
    await says('Go into website');
    await key('e');
    await there(t.id);
    await show();
    await there(theMap);
  });

  await check('the text list leads through towns and buildings to the same agent panel', async () => {
    await crumb('About all projects').click();
    await dialog.getByRole('button', { name: /^shop/ }).click();
    const first = () => dialog.locator('.buttons button').first().innerText();
    assert.equal(await first(), 'New task');
    await dialog.getByRole('button', { name: /^Ship version/ }).click();
    assert.equal(await first(), 'Add an agent');
    await dialog.getByRole('button', { name: /REL-1 .*Release the shop package/ }).first().click();
    await seen(panel);
    await seen(crumb('REL-1'));
    await key('Escape');
    await gone(panel);
    await crumb('REL-1').click();
    await seen(page.getByRole('button', { name: 'Desk', pressed: true }));
    await crumb('Ship version 2.4').click();
    await seen(page.getByRole('button', { name: 'Building', pressed: true }));
    await crumb('shop').click();
    await seen(crumb('About shop'));
  });

  await check('a task loses its building when the last agent leaves, but progress still counts it', async () => {
    await jump('Find the refund');
    await says(/^Talk to/);
    await key('e');
    await button('Mark as done').click();
    await seen(notice.getByText(/Refund total is off by a cent/));
    await key('Escape');
    await gone(panel);
    assert(!world('shop').buildings.some((b) => b.name === 'Refund total is off by a cent'));
    await crumb('About shop').click();
    await seen(dialog.getByRole('progressbar', { name: '1 of 3 done' }));
    assert.equal(await dialog.getByText('Refund total is off by a cent').count(), 0);
    await close();
  });

  const hidden = notice.getByText('website is hidden'), tick = (name: string) => dialog.getByRole('checkbox', { name: new RegExp(`^${name}`) });
  const hide = async () => {
    await show('website');
    await crumb('About website').click();
    await button('Hide from campus').click();
    await tick('website').check();
    await seen(hidden);
    await there(theMap);
    await close();
  };
  await check('hiding a town leaves its project and its requests alone, and N still opens them', async () => {
    const count = () => page.locator('.campus-actions .urgent').innerText(), before = await count();
    const town = () => generate(layout()).towns.find((t) => t.project === 'website'), was = town();
    await hide();
    assert.equal(town(), undefined);
    assert.equal(await count(), before);
    await shot('campus-hidden');
    await button('Close this message').click();
    await gone(hidden);
    await show('website');
    await seen(hidden);
    await button('Show it again').click();
    await there(townId('website'));
    assert.deepEqual(town(), was);
    await hide();
    await show('shop');
    await there(townId('shop'));
    await jump('Compress images');
    await seen(panel);
    await seen(crumb('shop'));
    await key('Escape');
    await gone(panel);
    let sawPanel = false, crossed = false;
    for (let i = 0; i < parseInt(before) + 1; i++) {
      await key('n');
      await page.waitForTimeout(550);
      if (await panel.isVisible()) {
        assert([keys.ask, keys.failed].includes(new URLSearchParams(page.url().split('#')[1]).get('s')!));
        sawPanel = true;
        await key('Escape');
        await gone(panel);
      }
      if (await crumb('payments-api').isVisible()) crossed = true;
      if (crossed && sawPanel) break;
    }
    assert(crossed && sawPanel, 'N must reach both the other town and the hidden one');
    // The place where it was hidden also brings it back.
    await button('Campus settings').click();
    await button('Hide from campus').click();
    await tick('website').uncheck();
    await close();
    assert.deepEqual(town(), was);
    await show('website');
    await there(townId('website'));
  });

  await check('one list hides projects and tasks, finds them, and shows all of them again', async () => {
    const before = JSON.stringify(layout()), names = () => world('shop').buildings.map((b) => b.name);
    await show('shop');
    await there(townId('shop'));
    await button('Campus settings').click();
    await button('Hide from campus').click();
    const list = dialog.getByRole('region', { name: 'Hide from campus' }), task = names().find((n) => n.startsWith('Ship version'))!;
    await tick(task).check();
    await seen(list.getByText('1 hidden', { exact: true }));
    assert(!names().includes(task));
    await seen(list.getByText(/^1 of \d tasks hidden$/));
    await tick('website').check();
    await seen(list.getByText('2 hidden', { exact: true }));
    // The tasks of a hidden project are hidden with it, and have nothing of their own to choose.
    assert(await list.getByRole('listitem').filter({ has: page.getByRole('checkbox', { name: /^website/ }) }).getByRole('checkbox', { disabled: true }).first().isChecked());
    await shot('campus-hide-list');
    const find = list.getByLabel('Find a project or task');
    await find.fill(task);
    await seen(tick('shop'));
    await gone(tick('website'));
    await find.fill('');
    await button('Show all').click();
    await seen(list.getByText('Nothing is hidden', { exact: true }));
    assert.equal(JSON.stringify(layout()), before);
    assert.equal(await list.getByRole('checkbox', { checked: true }).count(), 0);
    // A task alone: whoever is in it can still be opened, and its own sheet leads back to the list.
    await tick(task).check();
    await close();
    await jump(task);
    await seen(dialog.getByText('Hidden from the campus'));
    await button('Hide from campus').click();
    await tick(task).uncheck();
    await close();
    assert.equal(JSON.stringify(layout()), before);
    await show('website');
    await there(townId('website'));
  });

  const task = 'Launch party', building = () => world('spectra').buildings.find((b) => b.name === task)!;
  await check('a click on the vacant site in a town makes a task there with two desks', async () => {
    await show('spectra');
    await there(townId('spectra'));
    const v = world('spectra').vacant!;
    await click(v.sign.x + 0.5, v.sign.y - 1);
    await seen(dialog.getByText('New task'));
    await page.keyboard.type(task);
    await button('Create task').click();
    await says('Add an agent to Launch party');
    const b = building();
    assert.equal(b.desks.length, 2);
    assert(v.sign.x >= b.plot.x && v.sign.x < b.plot.x + b.plot.w && v.sign.y >= b.plot.y && v.sign.y < b.plot.y + b.plot.h);
    await shot('campus-add');
  });

  await check('E at a free desk offers the right project and task, and Launch seats the agent there', async () => {
    const first = building().desks[0]!;
    await key('e');
    await seen(dialog.getByText('spectra › Launch party'));
    await page.keyboard.type('say The guest list is ready.');
    await button('Launch').click();
    await seen(panel);
    const id = new URLSearchParams(page.url().split('#')[1]).get('s');
    assert(id && demo.hub.sessions.has(id));
    assert.equal(building().desks.find((d) => d.id === first.id)?.agent, id);
    await key('Escape');
    await gone(panel);
  });

  await check('a click plans an agent at the chosen desk, and growth keeps earlier placements', async () => {
    const plan = async () => {
      const before = building(), d = before.desks.filter((d) => !d.agent).at(-1)!;
      await key('4');
      await seen(page.getByRole('button', { name: 'Desk', pressed: true }));
      await click(d.at.x + 1.5, d.at.y + 0.5);
      await seen(dialog.getByText('spectra › Launch party'));
      const prompt = `Prepare invitations for desk ${d.id}`;
      await dialog.getByLabel('What should it do?').fill(prompt);
      await button('Later').click();
      await button('Plan it').click();
      await gone(dialog);
      const who = demo.hub.snapshot().planned.find((p) => p.prompt === prompt)!;
      const after = building();
      assert.equal(after.desks.find((x) => x.id === d.id)?.agent, who.key);
      for (const old of before.desks.filter((x) => x.agent)) assert.equal(after.desks.find((x) => x.id === old.id)?.agent, old.agent);
      assert.deepEqual(after.plot, before.plot);
    };
    await plan();
    assert.equal(building().desks.length, 6);
    await plan();
  });

  await check('one building grows to 12 then 20 desks and lists even those without one', async () => {
    const more = (n: number) => {
      for (let i = 1; i <= n; i++) demo.hub.chain.plan({ cwd: path.join(folder, 'spectra'), project: 'spectra', task, name: `Guest ${demo.hub.chain.planned.size}`, adapter: 'claude', prompt: 'say hello' });
      demo.hub.campus.look();
      return building().desks.length;
    };
    assert.equal(more(6 - building().desks.filter((d) => d.agent).length), 12);
    assert.equal(more(6), 20);
    assert.equal(more(10), 20);
    await crumb('About Launch party').click();
    await seen(dialog.getByText(/2 have no desk/));
    const rows = dialog.locator('.destinations li');
    assert.equal(await rows.count(), 22);
    assert.equal(await dialog.getByRole('button', { name: /^Jump to/ }).count(), 20);
    await shot('campus-full');
    const away = demo.hub.snapshot().planned.find((a) => a.project === 'spectra' && !layout().desks.some((d) => d.agent === a.key))!;
    const row = rows.filter({ hasText: away.name });
    assert.equal(await row.getByRole('button', { name: /^Jump to/ }).count(), 0);
    await close();
    await show('shop');
    await there(townId('shop'));
    await find(away.name);
    await seen(dialog.getByTitle('Open', { exact: true }));
    await key('Enter');
    await seen(panel);
    assert.equal(await panel.getAttribute('aria-label'), away.name);
    await seen(crumb('shop'));
    await key('Escape');
    await gone(panel);
  });

  await check('a project that closes while its town is in view leaves an explanation on the map', async () => {
    const cwd = path.join(folder, 'solo');
    fs.mkdirSync(cwd);
    const only = await demo.hub.launch('claude', { cwd, name: 'Only one', prompt: 'say Done.' });
    await show('solo');
    await there(townId('solo'));
    await (await demo.client()).call('edit', { key: only, taskState: 'done' });
    await seen(notice.getByText('Nothing is open in solo'));
    await there(theMap);
    await notice.getByRole('button', { name: 'Add a task' }).click();
    await seen(dialog.getByText('New task'));
    await close();
  });

  const begin = (project: string, task: string, name: string, cwd: string) => { fs.mkdirSync(cwd, { recursive: true }); return demo.hub.launch('claude', { cwd, project, task, name, prompt: 'say Done.' }); };
  const finish = (...all: string[]) => { for (const key of all) demo.hub.edit(key, { taskState: 'done' }); };
  /** Clicks a free desk, as somebody does who wants an agent right there. */
  const sitDown = async (project: string, task: string) => {
    await find(task);
    // The building of a new task comes a moment after its first agent.
    await seen(button(`Walk to ${task}`));
    await key('Enter');
    await there(townId(project));
    const { at, id } = world(project).buildings.find((b) => b.name === task)!.desks.filter((d) => !d.agent).at(-1)!;
    await key('4');
    await seen(page.getByRole('button', { name: 'Desk', pressed: true }));
    await click(at.x + 1.5, at.y + 0.5);
    await seen(dialog.locator('.task-path'));
    return id;
  };
  /** Presses Launch, and says where the new agent is. */
  const launched = async (made: string[]) => {
    await button('Launch').click();
    await seen(panel);
    const s = demo.hub.sessions.get(new URLSearchParams(page.url().split('#')[1]).get('s')!)!;
    made.push(s.key);
    await key('Escape');
    await gone(panel);
    return s;
  };
  const chosen = () => dialog.getByRole('group', { name: 'Project' }).getByRole('button', { pressed: true }).allInnerTexts();

  await check('of two projects in one folder, the one counts that was chosen, and not the one that was at work there last', async () => {
    const shared = path.join(folder, 'shared'), made = [await begin('older', 'Old plan', 'First here', shared), await begin('newer', 'New plan', 'Last here', shared)];
    const desk = await sitDown('older', 'Old plan');
    await seen(dialog.getByText('older › Old plan'));
    const first = await launched(made);
    assert.deepEqual([first.project, first.task, first.cwd], ['older', 'Old plan', shared]);
    assert.equal(layout().desks.find((d) => d.agent === first.key)?.building, world('older').buildings.find((b) => b.desks.some((d) => d.id === desk))!.id);
    // A part of a task is in the project of that task.
    await crumb('About Old plan').click();
    await button('Add subtask to Old plan').click();
    await page.keyboard.type('Second part');
    await button('Add subtask').click();
    await gone(dialog);
    const part = demo.hub.snapshot().planned.find((p) => p.name === 'Second part')!;
    assert.deepEqual([part.project, part.task], ['older', 'Old plan']);
    demo.hub.chain.unplan(part.key);
    // The same over the cards.
    await begin('newer', 'New plan', 'Last here again', shared).then((k) => made.push(k));
    await key('g');
    await gone(trail);
    await show('older');
    await button('New agent').click();
    assert.deepEqual(await chosen(), ['older']);
    assert.equal((await launched(made)).project, 'older');
    await button('New agent').click();
    const others = dialog.getByRole('group', { name: 'Project' });
    await others.getByRole('button', { name: 'newer', exact: true }).click();
    assert.deepEqual(await chosen(), ['newer']);
    // Another folder that one writes there says another project, and the one from before says this one again.
    const where = dialog.getByLabel('Folder', { exact: true });
    await where.fill(demo.hub.folderOf('shop')!);
    assert.notDeepEqual(await chosen(), ['newer']);
    await where.fill(shared);
    assert.deepEqual(await chosen(), ['newer']);
    await others.getByRole('button', { name: 'older', exact: true }).click();
    assert.deepEqual(await chosen(), ['older']);
    await others.getByRole('button', { name: 'newer', exact: true }).click();
    assert.equal((await launched(made)).project, 'newer');
    await enter();
    finish(...made);
  });

  await check('at a desk of the work without a project, an agent gets no project either, now and later', async () => {
    const made = [await begin('', 'Odd jobs', 'Nowhere', path.join(folder, 'scratch'))];
    await sitDown('', 'Odd jobs');
    await seen(dialog.getByText('No project › Odd jobs'));
    const now = await launched(made);
    assert.deepEqual([now.project, now.task], ['', 'Odd jobs']);
    await sitDown('', 'Odd jobs');
    await dialog.getByLabel('What should it do?').fill('say Later.');
    await button('Later').click();
    await button('Plan it').click();
    await gone(dialog);
    const later = demo.hub.snapshot().planned.find((p) => p.prompt === 'say Later.')!;
    assert.deepEqual([later.project, later.task], ['', 'Odd jobs']);
    made.push(await demo.hub.chain.start(later.key));
    assert.equal(demo.hub.sessions.get(made.at(-1)!)!.project, '');
    demo.hub.campus.look();
    assert(!layout().towns.some((t) => t.project === 'scratch'), 'there is a town with the name of the folder');
    // A copy is where the first one is.
    const first = [...demo.hub.sessions.values()].find((s) => s.name === 'Update dependencies')!, { project, task } = first;
    demo.hub.edit(first.key, { project: '' });
    await find('Update dependencies');
    await dialog.getByRole('button', { name: /^Open .*Update dependencies$/ }).click();
    await panel.getByLabel('Prompt').fill('say from the copy');
    await panel.getByRole('button', { name: 'Send to a copy' }).click();
    await seen(panel.getByText('from the copy', { exact: true }));
    const copy = [...demo.hub.sessions.values()].find((s) => s.name === 'Copy of Update dependencies')!;
    made.push(copy.key);
    assert.equal(copy.project, '');
    await key('Escape');
    await gone(panel);
    demo.hub.edit(first.key, { project, task });
    finish(...made);
  });

  await check('a change that one has begun stays when others change the same place, or close its town meanwhile', async () => {
    const cwd = path.join(folder, 'fleeting'), made = [await begin('fleeting', 'Errand', 'Passing through', cwd)], sign = dialog.getByLabel('Name on the sign'), which = dialog.getByLabel('Town or building');
    const place = () => which.locator('option:checked').innerText();
    await show('fleeting');
    await there(townId('fleeting'));
    await button('Campus settings').click();
    await which.selectOption({ label: 'fleeting › Errand' });
    await sign.fill('Unsent draft');
    // One more agent, and the building gets larger.
    made.push(await begin('fleeting', 'Errand', 'One more', cwd));
    await page.waitForFunction(() => document.querySelectorAll('dialog .campus-plan').length > 0);
    await page.waitForTimeout(400);
    assert.equal(world('fleeting').buildings.find((b) => b.name === 'Errand')!.desks.length, 6);
    assert.deepEqual([await place(), await sign.inputValue()], ['fleeting › Errand', 'Unsent draft']);
    finish(...made);
    await seen(dialog.getByText('The building of “Errand” has closed', { exact: false }));
    await shot('campus-closed');
    assert.deepEqual([await place(), await sign.inputValue()], ['fleeting › Errand (closed)', 'Unsent draft']);
    await button('Apply').click();
    await seen(button('Undo the change to Errand'));
    // The town itself, and nothing that was chosen before.
    await which.selectOption({ label: 'shop' });
    made.push(await begin('fleeting', 'Errand', 'Back again', cwd));
    await which.selectOption({ label: 'fleeting' });
    await sign.fill('Second draft');
    finish(...made);
    await seen(dialog.getByText('The town of “fleeting” has closed', { exact: false }));
    assert.deepEqual([await place(), await sign.inputValue()], ['fleeting (closed)', 'Second draft']);
    await button('Apply').click();
    await seen(button('Undo the change to fleeting'));
    await close();
    // Both signs are there when it opens again.
    made.push(await begin('fleeting', 'Errand', 'Back once more', cwd));
    demo.hub.campus.look();
    assert.equal(generate(layout()).towns.find((t) => t.project === 'fleeting')?.name, 'Second draft');
    assert.equal(world('fleeting').buildings.find((b) => b.prefix)?.name, 'Unsent draft');
    // Whoever only reads about a place is told, too, when that goes.
    await show('fleeting');
    await there(townId('fleeting'));
    await crumb('About Second draft').click();
    await seen(dialog.getByText('Back once more').or(dialog.getByText('Unsent draft')));
    finish(...made);
    await seen(dialog.getByText('“fleeting” has closed', { exact: false }));
    await shot('campus-closed-sheet');
    await close();
  });

  await check('names of any length leave all of a dialog within reach', async () => {
    const long = 'Q'.repeat(100), task = 'T'.repeat(76), made = [await begin(long, task, 'N'.repeat(80), path.join(folder, 'long')), await begin(long, task, 'Beside it', path.join(folder, 'long'))];
    /** What is wider than the dialog, or can only be seen by moving it sideways. */
    const fits = async (name: string) => {
      await page.waitForTimeout(350);
      await shot(`campus-long-${name}`);
      const wide = await dialog.evaluate((d) => {
        const box = d.getBoundingClientRect(), out = [...d.querySelectorAll('*')].filter((e) => { const r = e.getBoundingClientRect(); return !e.closest('svg') && r.width > 0 && (r.right > box.right + 1 || r.left < box.left - 1); });
        return [...(d.scrollWidth > d.clientWidth ? [`${d.scrollWidth} wide in ${d.clientWidth}`] : []), ...out.map((e) => `${e.tagName} ${e.className} ${e.textContent?.slice(0, 40)}`)];
      });
      assert.deepEqual(wide, [], name);
    };
    await page.setViewportSize({ width: 1000, height: 720 });
    try {
      await show(long);
      await there(townId(long));
      await crumb(`About ${long}`).click();
      await fits('town');
      await dialog.getByRole('button', { name: 'New agent' }).click();
      await fits('agent');
      await close();
      await crumb(`About ${long}`).click();
      await button('New task').click();
      await fits('new-task');
      await close();
      await crumb(`About ${long}`).click();
      await dialog.getByRole('button', { name: new RegExp(`^${task}`) }).click();
      await fits('building');
      await button('Add an agent').click();
      await fits('desk');
      await dialog.getByText('Folder, task, name and permissions').click();
      await button('After others').click();
      await fits('desk-after');
      await close();
      for (const [name, press] of [['subtask', `Add subtask to ${task}`], ['edit-task', 'Edit task'], ['customise', 'Customise']] as const) {
        await jump(task);
        await crumb(`About ${task}`).click();
        await button(press).click();
        await fits(name);
        if (name !== 'customise') { await close(); continue; }
        await dialog.getByLabel('Name on the sign').fill('S'.repeat(40));
        await button('Apply').click();
        const undo = button(`Undo the change to ${task}`);
        await seen(undo);
        await dialog.getByLabel('Another desk for').selectOption({ index: 1 });
        await fits('undo');
        await undo.click();
        await gone(undo);
        await button('Export').click();
        await dialog.getByLabel('Projects').selectOption(long);
        await fits('export');
        await close();
      }
      await crumb('About ' + task).click();
      await dialog.locator('.link').click();
      await dialog.locator('.link').click();
      await fits('map');
      await close();
      await find('Beside it');
      await dialog.getByLabel('Find a project, task or agent').fill('q');
      await fits('search');
      await dialog.getByLabel('Find a project, task or agent').fill('');
      await close();
      await jump('Town hall');
      await page.waitForTimeout(500);
      await crumb('About Town hall').click();
      await dialog.getByRole('button', { name: 'Start an orchestrator' }).click();
      await fits('orchestrator');
      await close();
    } finally { await page.setViewportSize({ width: 1440, height: 900 }); }
    finish(...made);
  });

  // The flag of England is written with the same kind of characters that can hide a text, and is harmless.
  const tags = (s: string) => [...s].map((c) => String.fromCodePoint(0xe0000 + c.charCodeAt(0))).join(''), flag = `\u{1f3f4}${tags('gbeng')}\u{e007f}`;
  const foreign = `say Tidy up the folder. ${flag}${'\n'.repeat(70)}And one more thing.${tags('AB')}`;
  await check('a campus file can be read before it is shared, and comes back as cards that have not started', async () => {
    const running = demo.hub.sessions.size, calls = demo.claude.calls.length + demo.codex.calls.length;
    await button('Campus settings').click();
    await button('Export').click();
    await dialog.getByRole('radio', { name: /^Template/ }).check();
    await dialog.getByLabel('Projects').selectOption('shop');
    await button('Make the file').click();
    const text = dialog.getByLabel('The file');
    await text.waitFor({ state: 'attached' });
    const json = await text.inputValue(), file: CampusFile = JSON.parse(json);
    assert.equal(file.version, 2);
    assert.equal(file.level, 'template');
    assert(!json.includes(folder), 'a folder of this computer is in the file');
    await shot('campus-export');
    await button('Import').click();
    const choose = (s: string) => dialog.getByLabel('Campus file').setInputFiles({ name: 'campus.json', mimeType: 'application/json', buffer: Buffer.from(s) });
    for (const wrong of ['no JSON', '{}']) {
      await choose(wrong);
      await seen(dialog.getByRole('alert'));
    }
    // As a stranger could write it: harmless at first, more far below, and a part that no font draws.
    const long = file.agents.find((a) => a.prompt && !a.after?.length)!;
    Object.assign(long, { name: 'Tidy up', prompt: foreign });
    await choose(JSON.stringify(file));
    const copy = path.join(folder, 'shop-copy');
    fs.mkdirSync(copy);
    await dialog.getByLabel('Name here').fill('shop-copy');
    await dialog.getByLabel('Folder here').fill(copy);
    await shot('campus-import');
    await dialog.getByRole('button', { name: 'Import', exact: true }).last().click();
    await seen(dialog.getByText(/Nothing has started/));
    assert.equal(demo.hub.sessions.size, running);
    assert.equal(demo.claude.calls.length + demo.codex.calls.length, calls);
    const planned = demo.hub.snapshot().planned.filter((p) => p.project === 'shop-copy');
    assert(planned.length > 0 && planned.every((p) => p.starts === 'ok'));
    await button('Go there').click();
    await gone(dialog);
    await seen(trail.getByText('shop-copy'));
  });

  await check('a card that came with a file is read before it starts, wherever Start is pressed', async () => {
    const it = () => demo.hub.snapshot().planned.find((p) => p.name === 'Tidy up'), running = demo.hub.sessions.size, prompt = panel.getByLabel('Prompt'), send = panel.getByRole('button', { name: 'Send and start' });
    const start = page.getByRole('region', { name: 'Agents' }).getByRole('article', { name: 'Tidy up' }).getByRole('button', { name: /^Start/ });
    /** It is open instead, with all of its prompt, and the button that sends it comes after that. */
    const opened = async () => {
      await seen(panel.getByText('This prompt came with a campus file'));
      await seen(panel.getByText('It has 2 characters in it that you cannot see'));
      assert.equal(await prompt.inputValue(), foreign);
      assert(await prompt.evaluate((e) => e.clientHeight > 1000 && e.scrollHeight <= e.clientHeight), 'a part of the prompt is out of sight');
      assert(await prompt.evaluate((e) => e.getBoundingClientRect().top < innerHeight / 2), 'the prompt is not what one sees first');
      assert((await send.boundingBox())!.y > (await prompt.boundingBox())!.y + (await prompt.boundingBox())!.height);
      assert(it() && demo.hub.sessions.size === running, 'it has started');
    };
    const shut = async () => { await key('Escape'); await gone(panel); };
    // The import takes out what does not show, and leaves the flag, which is no reason for a warning.
    assert.match(it()!.prompt, /And one more thing\.$/);
    assert(it()!.prompt.includes(flag));
    await key('g');
    await gone(trail);
    await show('shop-copy');
    await start.click();
    await seen(panel.getByText('This prompt came with a campus file'));
    assert.equal(await panel.getByText('that you cannot see').count(), 0, 'it warns of a flag');
    await shut();
    // If something hidden gets into such a card in another way, the panel says so.
    const other = { ...it()!, prompt: foreign };
    demo.hub.chain.planned.set(other.key, other);
    demo.hub.tell({ type: 'planned', planned: other });
    for (const name of ['Canvas', 'List', 'Kanban']) {
      await page.getByRole('group', { name: 'View' }).getByRole('button', { name }).click();
      await start.click();
      await opened();
      await shot(`campus-imported-${name.toLowerCase()}`);
      await shut();
    }
    const card = page.getByRole('article', { name: 'Tidy up' });
    await card.dragTo(page.locator('.task-columns').filter({ has: card }).getByRole('region', { name: 'In progress' }));
    await opened();
    await shut();
    await page.getByRole('group', { name: 'View' }).getByRole('button', { name: 'Canvas' }).click();
    const done = [...demo.hub.sessions.values()].find((s) => s.lastTurn?.outcome === 'completed' && s.taskState === 'needs_review')!;
    await (await demo.client()).call('then', { from: done.key, to: it()!.key, now: true });
    await tab('Notifications');
    await entry('“Tidy up” can start').getByRole('button', { name: /^Start it/ }).click();
    await opened();
    await shut();
    await tab('Projects');
    await enter();
    await find('Tidy up');
    await key('Enter');
    await hint.getByText(/^Open/).waitFor();
    await key('e');
    await opened();
    await shot('campus-imported');
    await send.click();
    await gone(panel.getByText('This prompt came with a campus file'));
    const now = [...demo.hub.sessions.values()].find((s) => s.name === 'Tidy up')!;
    assert.equal(now.prompt, foreign.replace(/\s+/g, ' ')); // on one line, as on its card
    await key('Escape');
    await gone(panel);
  });

  await check('two towns of a file, one of them under another name, arrive as they were', async () => {
    const running = demo.hub.sessions.size, was = structuredClone(layout()), at = (name: string) => { const to = path.join(folder, name); fs.mkdirSync(to); return to; };
    demo.hub.campus.edit([{ type: 'rename', id: townId('website'), name: 'The front window' }, { type: 'recolour', id: townId('shop'), hue: (was.towns.find((t) => t.project === 'shop')!.hue + 3) % hues.length }]);
    await button('Campus settings').click();
    await button('Export').click();
    await dialog.getByRole('radio', { name: /^Template/ }).check();
    await button('Make the file').click();
    const text = dialog.getByLabel('The file');
    await text.waitFor({ state: 'attached' });
    // As if it came from elsewhere: only one of the two has a name that is here, too.
    const json = (await text.inputValue()).replaceAll('website', 'studio');
    await button('Import').click();
    await dialog.getByLabel('Campus file').setInputFiles({ name: 'two.json', mimeType: 'application/json', buffer: Buffer.from(json) });
    const all = dialog.locator('.campus-mapping'), pair: [string, string, string][] = [['shop', 'corner shop', 'shop'], ['studio', 'studio', 'website']];
    await seen(all);
    for (const box of await all.all()) {
      const from = (await box.getByRole('checkbox').locator('xpath=..').innerText()).split('\n')[0]!, to = pair.find(([name]) => name === from);
      if (!to) { await box.getByRole('checkbox').uncheck(); continue; }
      assert.equal(await box.getByText('so this one needs another name').count(), from === 'shop' ? 1 : 0);
      if (from !== to[1]) await box.getByLabel('Name here').fill(to[1]);
      else assert.equal(await box.getByLabel('Name here').inputValue(), from);
      await box.getByLabel('Folder here').fill(at(to[1]));
    }
    await shot('campus-import-two');
    await dialog.getByRole('button', { name: 'Import', exact: true }).last().click();
    await seen(dialog.getByText(/^corner shop, studio are here now, with \d+ cards? to start/));
    await shot('campus-import-done');
    assert.equal(demo.hub.sessions.size, running);
    await button('Go there').click();
    await gone(dialog);
    await there(townId('corner shop'));
    const looks = ({ hue, style, landmark, scenery, label }: CampusConfig['towns'][number]) => ({ hue, style, landmark, scenery, label });
    for (const [, name, from] of pair) {
      const now = layout(), town = (project: string) => now.towns.find((t) => t.project === project && !t.closed)!;
      assert.deepEqual(looks(town(name)), looks(town(from)));
      const houses = (project: string) => now.buildings.filter((b) => b.town === townId(project) && !b.closed).map(({ name, prefix, motif, style, hue, plot }) => ({ name, prefix, motif, style, hue, plot })).sort((a, b) => a.prefix.localeCompare(b.prefix));
      assert.deepEqual(houses(name), houses(from));
      const cards = demo.hub.snapshot().planned.filter((p) => p.project === name);
      assert(cards.length > 0 && cards.every((p) => p.cwd === path.join(folder, name) && now.desks.some((d) => d.agent === p.key)));
      await show(name);
      await there(townId(name));
      await page.waitForTimeout(600);
      await shot(`campus-imported-${name.replace(' ', '-')}`);
      await key('3');
      await page.waitForTimeout(600);
      await shot(`campus-imported-${name.replace(' ', '-')}-near`);
    }
    // All others are where they were.
    for (const t of was.towns) assert.deepEqual(layout().towns.find((x) => x.id === t.id)?.plot, t.plot);
    await show();
    await there(theMap);
    await page.waitForTimeout(600);
    await shot('campus-imported-map');
  });

  await check('dark, narrow and without motion: a planned card opens beside the campus', async () => {
    await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 1000, height: 760 });
    await find('shop-copy');
    await dialog.getByRole('listitem').filter({ has: page.locator('.status.planned') }).first().getByRole('button', { name: /^Open/ }).click();
    await seen(panel.getByRole('button', { name: 'Send and start' }));
    await seen(panel.getByText(/only you can start it/));
    await seen(map);
    await shot('campus-dark');
    await key('Escape');
    await gone(panel);
    return page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
  });

  await check('an agent opened from Notifications is where the character goes', async () => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await tab('Notifications');
    await entry('Rename the charge handler').getByText('Rename the charge handler').first().click();
    await seen(panel);
    await seen(trail.getByText('payments-api'));
    await key('Escape');
    await gone(panel);
  });

  await check('leaving stops the engine and frees its memory, each time', async () => {
    for (let i = 0; i < 4; i++) {
      await key('g');
      await gone(trail);
      await enter();
    }
    assert.equal((await graphics()).held, 1);
    await key('g');
    await gone(trail);
    await page.waitForTimeout(500);
    const { all, held, frames } = await graphics();
    assert(all >= 5, `only ${all} seen`);
    assert.equal(held, 0);
    assert.equal(await page.locator('canvas').count(), 0);
    await page.waitForTimeout(500);
    assert((await graphics()).frames - frames < 10, 'something still draws');
  });

  await check('an app from before the campus, and a phone, show the dashboard as it was', async () => {
    const old: Page = await page.context().newPage();
    listen(old);
    await old.routeWebSocket('**/ws', (ws) => {
      const server = ws.connectToServer();
      ws.onMessage((m) => server.send(m));
      server.onMessage((m) => {
        const o = JSON.parse(String(m));
        if (o.change?.type === 'campus') return;
        delete o.result?.campus;
        ws.send(JSON.stringify(o));
      });
    });
    await old.goto((await (await demo.client()).call('login_link')).url);
    const small = await phone();
    for (const p of [old, small]) {
      await p.getByRole('button').filter({ hasText: 'Compress images' }).first().waitFor();
      await p.keyboard.press('g');
      assert.equal(await p.getByRole('button', { name: 'Game Visualisation' }).count(), 0);
      assert.equal(await p.locator('.campus').count(), 0);
    }
    await old.close();
  });
  await quiet();
} finally {
  console.log(`Campus seed: ${layout().seed}`);
  await end();
}
