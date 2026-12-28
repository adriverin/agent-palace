// The campus with the real generator, daemon and engine, and only scripted agents. Pass --shots <folder> to keep pictures.
// Each run invents another campus. If one fails, --seed <what it printed last> gives the same one again.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from 'playwright-core';
import type { CampusConfig, CampusFile } from '@acc/campus/world';
import { hues } from '@acc/campus/engine/colours';
import { openDemo } from './chrome.ts';

const { demo, folder, keys, page, browser, check, quiet, end, signIn, shot, panel, card, dock, show, tab, entry, projects, seen, gone, listen, phone } = await openDemo();
const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true });
const map = page.locator('.campus canvas').first(), hint = page.locator('.campus-hint'), trail = page.getByRole('navigation', { name: 'Where you are' });
const dialog = page.getByRole('dialog'), key = (s: string) => page.keyboard.press(s), message = dock.getByRole('textbox');
/** Where the character came to rest last. */
const position = () => page.evaluate(() => JSON.parse(localStorage.getItem('acc-campus-position')!).at as { x: number; y: number });
const moved = (from: { x: number; y: number }) => page.waitForFunction((a) => { const b = JSON.parse(localStorage.getItem('acc-campus-position')!).at; return a.x !== b.x || a.y !== b.y; }, from);
const layout = (): CampusConfig => demo.hub.campus.config;
const find = async (q: string) => {
  await key('/');
  await dialog.getByLabel('Find a project, task or agent').fill(q);
  await seen(dialog.getByRole('listitem'));
};
const close = async () => { await key('Escape'); await page.locator('dialog').waitFor({ state: 'detached' }); };
const enter = async () => { await key('g'); await seen(trail); };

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

  await check('the first time, it shows all buildings and where somebody waits', async () => {
    const other = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'light' })).newPage();
    listen(other);
    await other.goto((await (await demo.client()).call('login_link')).url);
    await other.getByRole('button', { name: 'Game Visualisation' }).click();
    await seen(other.getByRole('group', { name: 'Zoom' }).getByRole('button', { name: 'Campus', pressed: true }));
    await other.waitForTimeout(600);
    await shot('campus-first', other);
    await other.close();
  });

  await check('keys walk only while nobody types, reads or has something open', async () => {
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
    await trail.getByRole('button', { name: 'Campus', exact: true }).click();
    await moved(at);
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
    await find('Out of usage');
    await seen(dialog.getByRole('listitem').getByText(/· Done$/));
    assert.equal(await dialog.locator('.status.fail').count(), 0);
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
    await find('TEST-1');
    await key('Enter');
    await seen(hint.getByText('Talk to TEST-1'));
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

  await check('E in a room shows its task with the actions that the dashboard has', async () => {
    // One without agents. Beside somebody, E talks to them, and where one lands in a room is different in each campus.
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

  await check('the project list leads to a building, and the cards then show the same project', async () => {
    await show('website');
    await seen(trail.getByText('website'));
    await seen(hint.getByText('About website'));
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
    await find('payments-api');
    await key('Enter');
    await seen(trail.getByText('payments-api'));
    await page.waitForTimeout(600);
    await seen(shown('website'));
    await message.fill('');
    // The conversation about the website is open now, and that is what it is still about.
    await page.waitForTimeout(300);
    await seen(shown('website'));
    await key('Escape');
    await message.blur();
    await seen(shown('payments-api'));
  });

  await check('arrow keys scroll a panel that was reached with Tab, and walk again from the campus', async () => {
    await find('Failed before');
    await key('Enter');
    await seen(hint.getByText(/^Talk to/));
    await key('e');
    await seen(panel);
    // Nobody is in the way outside.
    let at = await position();
    await trail.getByRole('button', { name: 'Campus', exact: true }).click();
    await moved(at);
    const inside = () => page.evaluate(() => !!document.activeElement?.closest('.panel') && !document.activeElement.matches('input, textarea, select, [role="separator"]'));
    for (let i = 0; i < 60 && !await inside(); i++) await key('Tab');
    assert(await inside(), 'Tab does not lead into the panel');
    const press = async () => { await page.keyboard.down('ArrowDown'); await page.waitForTimeout(250); await page.keyboard.up('ArrowDown'); };
    at = await position();
    await press();
    await page.waitForTimeout(800);
    assert.deepEqual(await position(), at);
    await page.locator('.campus-world').focus();
    await press();
    await moved(at);
    // On the way, Tab came by the message bar, which unfolds the conversation.
    if (await page.locator('.talk').count()) await key('Escape');
    await key('Escape');
    await gone(panel);
  });

  await check('a new project gets a building, and the others keep their plots and desks', async () => {
    const before = structuredClone(layout()), target = path.join(folder, 'spectra');
    fs.mkdirSync(target);
    await button('New project').click();
    await dialog.getByLabel('Folder', { exact: true }).fill(target);
    await button('Add project').click();
    await gone(dialog);
    await page.locator('.mini-map title').filter({ hasText: 'spectra' }).waitFor({ state: 'attached' });
    const after = layout();
    for (const b of before.buildings) assert.deepEqual(after.buildings.find((x) => x.id === b.id), b);
    assert.deepEqual(after.desks, before.desks);
  });

  await check('a building gets another sign and place without a change to its project, and both can be undone', async () => {
    const spectra = () => layout().buildings.find((b) => b.project === 'spectra')!, before = structuredClone(spectra());
    await button('Campus settings').click();
    await dialog.getByLabel('Building or room').selectOption({ label: 'spectra' });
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
    const of = (name: string) => layout().buildings.find((b) => b.project === name)!, before = structuredClone(of('spectra')), other = structuredClone(of('website')), elsewhere = await demo.client();
    const move = (id: string, plot: typeof before.plot) => elsewhere.call('campus_edit', { edits: [{ type: 'move', id, plot }] });
    await button('Campus settings').click();
    await dialog.getByLabel('Building or room').selectOption({ label: 'spectra' });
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

  await check('an agent gets another free desk of its room, and undo brings it back', async () => {
    const of = [...demo.hub.sessions.values()].find((s) => s.name === 'Release the shop package')!.key, seat = () => layout().desks.find((d) => d.agent === of)!, before = structuredClone(seat());
    await find('Ship version 2.4');
    await key('Enter');
    await trail.getByRole('button', { name: 'About Ship version 2.4' }).click();
    await shot('campus-room');
    await dialog.getByRole('button', { name: /^Move .*Release the shop package to another desk$/ }).click();
    await dialog.locator('.campus-plan .free').first().click();
    assert.match(await dialog.getByRole('combobox', { name: 'Desk', exact: true }).locator('option:checked').innerText(), /^Row \d+, desk \d+ from the left$/);
    await shot('campus-desk');
    await button('Apply').click();
    await seen(button('Undo the change to Release the shop package'));
    assert.equal(seat().room, before.room);
    assert.notDeepEqual(seat(), before);
    await button('Undo the change to Release the shop package').click();
    await gone(button(/^Undo/));
    assert.deepEqual(seat(), before);
    // The settings of the room have it, too, below the rest.
    await dialog.getByLabel('Building or room').selectOption({ label: 'shop' });
    await dialog.getByLabel('Building or room').selectOption({ label: 'shop › Ship version 2.4' });
    await seen(dialog.getByLabel('Name on the sign'));
    await seen(dialog.getByLabel('Another desk for'));
    await close();
  });

  await check('a project that needs two houses is one project everywhere', async () => {
    const plan = (task: string, name: string) => demo.hub.chain.plan({ cwd: folder, project: 'huge', task, name, adapter: 'claude', prompt: 'say hello' });
    const further = (all: { id: string }[]) => all.filter((x) => x.id.includes('huge') && x.id.endsWith('\n2')), look = () => { demo.hub.campus.look(); return layout(); };
    // Until there is a second house, and a room that goes on in it.
    let tasks = 0, more = 0;
    while (!further(look().buildings).length && tasks < 40) plan(`Part ${++tasks}`, `Agent ${tasks}`);
    while (!further(look().rooms).length && more < 40) plan('Part 1', `More ${++more}`);
    const all = tasks + more, houses = look().buildings.filter((b) => b.project === 'huge'), away = layout().rooms.find((r) => r.building === houses[1]!.id && !r.id.endsWith('\n2'))!, split = further(layout().rooms)[0]!;
    assert.equal(houses.length, 2);
    await page.waitForFunction((n) => document.querySelectorAll('.mini-map g').length === n, layout().buildings.length);
    // The search has one entry for the project and one for the task, with everybody counted.
    await find('huge');
    const entries = dialog.getByRole('listitem'), first = entries.first();
    await seen(first.getByText(`Project · ${all} not started`));
    assert.equal(await entries.filter({ hasText: 'Project ·' }).count(), 1);
    await dialog.getByLabel('Find a project, task or agent').fill('Part 1');
    assert.equal(await entries.filter({ hasNot: page.locator('.dot') }).filter({ has: page.locator('strong').getByText('Part 1', { exact: true }) }).count(), 1);
    await dialog.getByLabel('Find a project, task or agent').fill('huge');
    await key('Enter');
    await seen(trail.getByRole('button', { name: 'huge', exact: true }));
    // Its sheet lists the rooms of both houses, and leads to one in the second.
    await trail.getByRole('button', { name: 'About huge', exact: true }).click();
    await seen(dialog.getByText(`${all} not started`, { exact: true }));
    assert.equal(await dialog.locator('.destinations li').count(), tasks + 1); // and the office
    await shot('campus-two-houses');
    await dialog.getByRole('button', { name: `Jump to ${away.name}`, exact: true }).click();
    await gone(dialog);
    await seen(trail.getByRole('button', { name: away.name, exact: true }));
    assert(await trail.getByRole('button', { name: 'huge', exact: true }).isVisible(), 'the path has another name for the second house');
    await seen(projects.locator('[aria-current]').filter({ hasText: 'huge' }));
    // Both parts of a room have the same sheet.
    const inside = [...demo.hub.snapshot().planned].filter((p) => p.project === 'huge' && p.task === 'Part 1');
    const there = layout().desks.find((d) => d.room === split.id && d.agent)!, who = inside.find((p) => p.key === there.agent)!;
    await find(who.name);
    await key('Enter');
    await seen(trail.getByRole('button', { name: 'About Part 1', exact: true }));
    await trail.getByRole('button', { name: 'About Part 1', exact: true }).click();
    assert.equal(await dialog.locator('.destinations li').count(), inside.length);
    await close();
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
