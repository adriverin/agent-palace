// Drives what stands above the single agent, in real Chrome: the message bar,
// orchestrators, summaries and settings. `--shots <folder>` keeps screenshots.
import path from 'node:path';
import type { Control } from '../packages/daemon/src/control.ts';
import { openDemo } from './chrome.ts';

const { folder, demo, keys, page, agents, panel, entry, card, seen, gone, shot, signIn, show, tab, view, dock, filter, more, check, quiet, end } = await openDemo();
const session = (key: string) => demo.hub.sessions.get(key)!;
const to = dock.getByRole('button', { name: /^To: / }), message = dock.getByRole('textbox'), send = dock.getByRole('button', { name: 'Send', exact: true });
const project = (name: string) => agents.getByRole('region', { name, exact: true });
const shop = path.join(folder, 'shop');

try {
  const planner = await demo.hub.launch('codex', { cwd: shop, prompt: 'plan *Read the code | Write the tests | Run them', name: 'Test the checkout', task: 'Cover the checkout with tests' });
  await signIn();
  await tab('Notifications');
  const weak = () => page.evaluate(() => {
    const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
    const rgb = (c: string) => { canvas.clearRect(0, 0, 1, 1); canvas.fillStyle = c; canvas.fillRect(0, 0, 1, 1); const [r, g, b, a] = canvas.getImageData(0, 0, 1, 1).data; return [r!, g!, b!, a! / 255]; };
    const light = ([r, g, b]: number[]) => { const f = (v: number) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * f(r!) + 0.7152 * f(g!) + 0.0722 * f(b!); };
    const behind = (e: Element): number[] => {
      const own: number[][] = [];
      for (let x: Element | null = e; x; x = x.parentElement) {
        const s = getComputedStyle(x), tint = /gradient/.test(s.backgroundImage) ? /(?:rgb|color|oklab|oklch)[^)]*\)/.exec(s.backgroundImage)?.[0] : undefined, c = rgb(tint ?? s.backgroundColor);
        if (c[3]! > 0) own.push(c);
        if (c[3] === 1) break;
      }
      return own.reverse().reduce((under, c) => [0, 1, 2].map((i) => c[i]! * c[3]! + (under[i] ?? 255) * (1 - c[3]!)), [255, 255, 255]);
    };
    const bad = new Set<string>();
    for (const e of document.querySelectorAll('.app *')) {
      if (![...e.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim()) || e.closest(':disabled, .hidden, svg') || !(e as HTMLElement).offsetParent) continue;
      const a = light(rgb(getComputedStyle(e).color)), b = light(behind(e)), ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      if (ratio < 4.5) bad.add(`${ratio.toFixed(1)} ${e.className || e.tagName} "${e.textContent!.trim().slice(0, 30)}"`);
    }
    return [...bad];
  });
  const readable = async () => {
    const all: string[] = [];
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme });
      await page.waitForTimeout(500);
      // On a busy Mac the colours may still be changing.
      await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => {}))));
      all.push(...(await weak()).map((x) => `${colorScheme} ${x}`));
    }
    await page.emulateMedia({ colorScheme: 'light' });
    if (all.length) throw new Error(all.join('\n'));
  };
  await check('a whole card has the colour of its state, and text on it is readable, in light and dark', async () => {
    const colours = () => page.evaluate(() => Object.fromEntries(['need', 'work', 'review', 'limit'].map((k) => [k, getComputedStyle(document.querySelector(`.tile.${k} .card`)!).backgroundColor])));
    for (const k of ['need', 'work', 'review', 'limit']) await seen(page.locator(`.tile.${k}`));
    const all = Object.values(await colours());
    if (new Set(all).size !== 4) throw new Error(all.join(' '));
    await readable();
  });
  await check('a card shows what the agent is after and how far its plan is', async () => {
    const c = agents.getByRole('region', { name: 'Task Cover the checkout with tests' }).getByRole('button').filter({ hasText: 'Test the checkout' });
    await seen(c.getByText('1 of 3'));
    await seen(c.getByText('Write the tests'));
    demo.codex.emit(planner.split('/')[1]!, { kind: 'plan', steps: [{ id: '0', text: 'Read the code', state: 'done' }, { id: '1', text: 'Write the tests', state: 'done' }, { id: '2', text: 'Run them', state: 'doing' }] });
    await seen(c.getByText('2 of 3'));
  });
  await check('a project says how its agents are split, and filters count them', async () => {
    await seen(project('shop').getByText('1 waits for you'));
    await seen(project('shop').getByText('2 working'));
    await filter('Working');
    await gone(card('Release the shop'));
    await seen(card('Run the full test suite'));
    await seen(project('shop').getByText('1 waits for you')); // still the whole project
    await filter('All');
  });

  // --- the message bar ---
  await check('the message bar: ⌘K, choosing one agent, and sending', async () => {
    await page.keyboard.press('Meta+k');
    if (!(await message.evaluate((e) => e === document.activeElement))) return false;
    await page.keyboard.type('say From the bar');
    await agents.getByRole('button', { name: 'Write to Find the refund rounding bug' }).click(); // until someone is chosen, it would be about the projects as a whole
    await shot('control-1-bar');
    await message.press('Enter');
    await seen(dock.getByText('Sent to Find the refund rounding bug'));
    await seen(card('From the bar'));
    return (await message.inputValue()) === '' && session(keys.finished).said === 'From the bar';
  });
  await check('the message bar: a button on a card chooses that agent; its question is answered', async () => {
    await agents.getByRole('button', { name: 'Write to Set up storage for receipts' }).click();
    if ((await message.getAttribute('placeholder')) !== 'Answer its question') return false;
    await message.fill('Postgres');
    await send.click();
    await seen(card('You chose Postgres.'));
    return demo.claude.calls.at(-1)!.includes('Postgres');
  });
  await check('the message bar: a whole project, and it says who cannot get it and why', async () => {
    await project('shop').getByRole('button', { name: 'Write to everyone in shop' }).click();
    await seen(dock.getByText('Reaches 3 of 4. Not Release the shop package (waits for your permission).'));
    await message.fill('say Got it');
    await shot('control-2-everyone');
    await send.click();
    await seen(dock.getByText(/^Sent to .*/));
    return [planner, keys.working, keys.finished].every((k) => session(k).said === 'Got it') && session(keys.permission).requests.length === 1;
  });
  await check('the message bar: only conversations about projects and orchestrators can be chosen in it', async () => {
    await dock.getByRole('button', { name: 'To: All projects' }).waitFor();
    await to.click();
    const offered = await dock.locator('.picker').getByRole('button').allInnerTexts();
    await page.keyboard.press('Escape');
    if (offered.length !== 2 || !offered[0]!.startsWith('All projects') || !offered[1]!.startsWith('New orchestrator')) throw new Error(offered.join());
  });
  await check('the message bar: what does not arrive stays, for those who did not get it', async () => {
    const real = demo.codex.send.bind(demo.codex);
    demo.codex.send = async () => { throw new Error('The server is busy.'); };
    await dock.getByRole('button', { name: 'To: All projects' }).waitFor(); // several are never kept for the next message
    await project('shop').getByRole('button', { name: 'Write to everyone in shop' }).click();
    await message.fill('say Again');
    await send.click();
    await seen(dock.getByText('Test the checkout: The server is busy.'));
    demo.codex.send = real;
    if ((await message.inputValue()) !== 'say Again' || !(await to.getAttribute('aria-label'))!.endsWith('Test the checkout')) return false;
    // The others have it already.
    const again = demo.claude.send.bind(demo.claude);
    let twice = 0;
    demo.claude.send = async (...a) => { twice++; return again(...a); };
    await send.click();
    await seen(dock.getByText('Sent to Test the checkout'));
    demo.claude.send = again;
    return !twice && session(planner).said === 'Again' && session(keys.finished).said === 'Again';
  });
  await check('the message bar: what needs a decision is opened, and the text goes along', async () => {
    // It was chosen while it could still get a message.
    await message.fill('say later');
    await page.evaluate((key) => localStorage.setItem('acc-to', JSON.stringify([key])), [...demo.hub.sessions.values()].find((s) => s.name === 'Write the migration')!.key);
    await page.reload();
    await dock.getByRole('button', { name: 'Open', exact: true }).click();
    await seen(panel.getByRole('button', { name: 'Resume and send' }));
    const moved = (await panel.getByLabel('Prompt').inputValue()) === 'say later' && (await message.inputValue()) === '';
    await panel.getByLabel('Prompt').fill('');
    await page.keyboard.press('Escape');
    return moved;
  });

  // --- summaries ---
  await check('a project is summarised: as a whole and for each agent', async () => {
    await project('shop').getByRole('button', { name: 'Summarise' }).click();
    await seen(project('shop').getByText('Under way', { exact: true }));
    await seen(project('shop').getByText('4 agents are at work.'));
    await seen(project('shop').getByText('Look at the results'));
    await seen(project('shop').getByText(/^By a scripted model/));
    await seen(card('Run the full test suite').getByText('Run the full test suite is under way.'));
    await seen(card('Find the refund rounding bug').getByText('Find the refund rounding bug is under way.'));
    await shot('control-3-summary');
    await demo.hub.send(keys.working, 'say More');
    await seen(project('shop').getByText('1 moved on since', { exact: false }));
  });
  await check('on a canvas, the first line of the summary stands in the bar, and a failed one can be closed', async () => {
    await show('shop');
    await seen(page.locator('.topbar').getByText('Under way', { exact: true }));
    const story = page.getByRole('dialog', { name: 'Story of shop' });
    await page.locator('.topbar').getByText('Under way', { exact: true }).click();
    await seen(story.getByText('4 agents are at work.'));
    const { hub } = demo, bar = (await page.locator('.topbar').boundingBox())!.height;
    hub.summarise = () => Promise.reject(new Error('The limit is reached until 21:14.'));
    await story.getByRole('button', { name: 'Update summary' }).click();
    const failed = page.getByRole('alert').filter({ hasText: 'The limit is reached' });
    await seen(failed);
    await shot('control-3-failed');
    delete (hub as Partial<typeof hub>).summarise; // the one of the class again
    if ((await page.locator('.topbar').boundingBox())!.height !== bar) throw new Error('the bar grew');
    await failed.getByRole('button', { name: 'Close this message' }).click();
    await gone(failed);
    await page.keyboard.press('Escape');
    await gone(story);
    await show();
  });
  await check('one agent is summarised in its panel, next to its plan', async () => {
    await card('Test the checkout').click();
    await panel.getByText('2 of 3').click();
    await seen(panel.getByRole('listitem').filter({ hasText: 'Run them' }));
    await panel.getByRole('button', { name: 'Update summary' }).click();
    await seen(panel.getByText('The first half of Test the checkout is there', { exact: false })); // the longer text
    await shot('control-4-panel');
    // The card has the summary already. Above the conversation, it would only take its place.
    await panel.getByRole('button', { name: 'Conversation', exact: true }).click();
    await gone(panel.getByText('The first half of Test the checkout is there', { exact: false }));
    const [all, head, log] = await panel.evaluate((e) => [e, e.querySelector(':scope > header')!, e.querySelector('.conversation')!].map((x) => x.getBoundingClientRect().height));
    const scrolls = await panel.locator(':scope > header').evaluate((e) => e.scrollHeight > e.clientHeight + 1);
    if (scrolls || head! > 120 || log! < all! * 0.6) throw new Error(`of ${all}px the header takes ${head} and the conversation ${log}${scrolls ? ', and the header scrolls' : ''}`);
    await page.keyboard.press('Escape');
  });
  await check('an agent can be told to stop asking for routine steps, and to ask again', async () => {
    const key = await demo.hub.launch('claude', { cwd: shop, prompt: 'run npm test', name: 'Check the release' });
    const e = entry('Check the release');
    await e.getByRole('button', { name: 'Stop asking for routine steps' }).click();
    await seen(e.getByText('This one still needs you'));
    if (session(key).approvals !== 'automatic' || session(key).requests.length !== 1) return false;
    await shot('control-9-relaxed');
    await e.getByRole('button', { name: 'Allow once' }).click();
    await card('Check the release').click();
    await panel.getByRole('button', { name: 'Details', exact: true }).click();
    const who = panel.getByRole('group', { name: 'Permissions' });
    await seen(who.locator('button[aria-pressed=true]', { hasText: 'Automatic' }));
    await shot('control-10-permissions');
    await who.getByRole('button', { name: 'Ask me' }).click();
    await seen(who.locator('button[aria-pressed=true]', { hasText: 'Ask me' }));
    await page.keyboard.press('Escape');
    const { approvals } = session(key);
    await demo.claude.release(key.split('/')[1]!); // the checks after this one count agents
    await demo.hub.forget(key);
    return approvals === 'user';
  });
  await check('cards: short summaries take the place of long texts, and can be switched off', async () => {
    const prompt = `say ${'The nightly export writes to both queues now, and two tests that expected one call were adapted. '.repeat(3)}`, key = await demo.hub.launch('claude', { cwd: shop, prompt, name: 'Move the export' });
    const c = card('Move the export'), summaries = page.getByRole('dialog').getByRole('switch', { name: 'Card summaries' });
    await seen(c.getByText('The nightly export writes', { exact: false }));
    if (await c.locator('.short').count()) throw new Error('a summary that nobody asked for');
    await shot('control-11-texts');
    const often = page.getByRole('dialog').getByRole('combobox', { name: 'Card summaries while an agent works' });
    const set = async (on: boolean) => { await more('Settings'); await summaries.setChecked(on); if (on) { await often.selectOption('Every 30 minutes'); await page.waitForTimeout(100); if (demo.hub.settings.cardMinutes !== 30 || (await often.inputValue()) !== '30') throw new Error('the interval was not kept'); } else await often.waitFor({ state: 'hidden' }); await page.waitForTimeout(100); await shot('control-12-settings'); await page.keyboard.press('Escape'); };
    await set(true);
    await seen(c.getByText('Finish Move the export', { exact: true }));
    await seen(c.getByText('Move the export is under way.'));
    if (!(await c.locator('.goal').getAttribute('title'))!.startsWith('You wrote:\nsay The nightly export') || !(await c.locator('.short').getAttribute('title'))!.includes('a scripted model')) throw new Error('the original is not at hand');
    await shot('control-13-short');
    // At work, it also says how far it is and what it does at the moment.
    await demo.hub.send(key, 'hang');
    await seen(c.locator('.goal').getByText('hang', { exact: true })); // the prompt itself, until the next summary
    await demo.hub.summarise({ key });
    await seen(c.locator('.steps').getByText('Building npm test'));
    await seen(c.getByText('Finish Move the export', { exact: true }));
    await shot('control-14-working');
    await show('shop');
    const cut = await page.locator('.board .card').evaluateAll((all) => all.flatMap((card) => [...card.querySelectorAll<HTMLElement>('.goal, .news')].filter((e) => { const line = parseFloat(getComputedStyle(e).lineHeight); return e.clientHeight % line > 2 && line - (e.clientHeight % line) > 2; }).map((e) => `${e.className}: ${e.clientHeight} px`)));
    if (cut.length) throw new Error(`half a line: ${cut.join()}`);
    await show();
    await set(false);
    const { length } = demo.claude.calls;
    await demo.hub.send(key, prompt.replace('nightly', 'weekly'));
    await seen(c.getByText('The weekly export writes', { exact: false }));
    await page.waitForTimeout(1700);
    if (demo.claude.calls.slice(length).some((x) => x.startsWith('oneOff'))) throw new Error('it was asked though it is off');
    await demo.claude.release(key.split('/')[1]!); // the checks after this one count agents
    await demo.hub.forget(key);
  });
  await check('settings: an (i) says more without changing the setting, and the name of a setting still switches it', async () => {
    await more('Settings');
    const d = page.getByRole('dialog'), plan = d.getByRole('switch', { name: 'Agents can plan tasks' }), about = d.getByRole('button', { name: 'About Agents can plan tasks' }), text = d.getByText('Agents plan in their own project', { exact: false });
    const was = await plan.isChecked(), named = (name: string) => d.locator('.switch').filter({ hasText: name });
    if (await text.isVisible()) throw new Error('it shows before anyone asks');
    await about.click();
    await seen(text);
    await shot('control-4-info');
    const box = (await text.boundingBox())!, from = (await about.boundingBox())!;
    if (Math.abs(box.y - from.y) > 120 || box.x > from.x || box.x + box.width < from.x) throw new Error('it is not where it was asked for');
    await text.click();
    await about.click();
    await gone(text);
    await about.press('Enter');
    await seen(text);
    await page.keyboard.press('Escape');
    await gone(text);
    if (await plan.isChecked() !== was) throw new Error('reading it changed the setting');
    await named('Agents can plan tasks').click({ position: { x: 24, y: 22 } });
    await page.waitForTimeout(150);
    if (await plan.isChecked() === was) throw new Error('its name does not switch it');
    await plan.setChecked(was);
    await named('Summaries by').click({ position: { x: 24, y: 22 } });
    if (await d.locator('.info-text:popover-open').count()) throw new Error('the name of a choice opens its (i)');
    await page.waitForTimeout(100);
    await page.keyboard.press('Escape');
    await gone(d);
  });
  await check('settings: who writes summaries, and whether by themselves', async () => {
    await more('Settings');
    const d = page.getByRole('dialog');
    await d.getByRole('switch', { name: 'Automatic project summaries' }).check();
    await d.getByLabel('Summaries by', { exact: true }).selectOption('codex');
    await page.waitForTimeout(100);
    return demo.hub.settings.autoSummaries && demo.hub.settings.summariesBy === 'codex';
  });
  await check('settings: with which model, for each provider that can come to write', async () => {
    const d = page.getByRole('dialog'), codex = d.getByLabel('Model for summaries by Codex'), claude = d.getByLabel('Model for summaries by Claude'), chosen = () => JSON.stringify(demo.hub.settings.summaryModels);
    if (await claude.count()) throw new Error('Claude writes none now');
    await codex.locator('option', { hasText: 'GPT-6-Luna' }).waitFor({ state: 'attached' });
    await codex.selectOption({ label: 'GPT-6-Luna' });
    await page.waitForTimeout(150);
    if (chosen() !== '{"codex":{"id":"gpt-6-luna","name":"GPT-6-Luna"}}') throw new Error(chosen());
    await d.getByLabel('Summaries by', { exact: true }).selectOption('');
    await claude.locator('option', { hasText: 'Sonnet 5.6' }).waitFor({ state: 'attached' });
    await claude.selectOption({ label: 'Sonnet 5.6' });
    await shot('control-4-writers');
    await codex.selectOption('');
    await page.waitForTimeout(150);
    if (chosen() !== '{"claude":{"id":"sonnet","name":"Sonnet 5.6"}}') throw new Error(chosen());
    await d.getByLabel('Summaries by', { exact: true }).selectOption('codex');
    await page.waitForTimeout(100);
    await page.keyboard.press('Escape');
  });

  // --- orchestrators ---
  await check('an orchestrator is started from the page and stands on top', async () => {
    await agents.getByRole('button', { name: 'New orchestrator' }).click();
    const d = page.getByRole('dialog');
    await seen(d.getByText('Can never give a permission.'));
    await d.getByRole('button', { name: 'All projects' }).click();
    await d.getByLabel('What should it do?').fill('say I will look after it.');
    await shot('control-5-start');
    await d.getByRole('button', { name: 'Start', exact: true }).click();
    await seen(panel.getByText('I will look after it.', { exact: true }));
    await page.keyboard.press('Escape');
    await seen(project('Orchestrator').getByText('Directs all projects'));
    return (await agents.getByRole('button', { name: 'New orchestrator' }).count()) === 0;
  });
  await check('what it does is visible: who it directs, and which prompts came from it', async () => {
    const control = (await demo.hub.control(demo.claude.given!.tools!.env.ACC_TICKET!)) as Control;
    await control.prompt(planner.split('/')[1]!.slice(-8), 'say Tests are green');
    await seen(project('Orchestrator').getByRole('button', { name: 'Open Test the checkout' }));
    control.report({ project: 'shop', headline: 'Everything is ready', status: 'The tests are green.', watch: ['The release waits for you.'] });
    await seen(project('shop').getByText('Everything is ready'));
    await seen(project('shop').getByText(/^By Orchestrator/));
    await card('Test the checkout').click();
    const said = panel.locator('.message.relayed').last();
    await seen(said.getByText('Orchestrator'));
    if ((await said.textContent())!.includes('[From')) return false;
    await page.keyboard.press('Escape');
    await seen(entry('Release the shop').getByRole('button', { name: 'Allow once' })); // still for the user alone
    await shot('control-6-orchestrator');
  });
  await check('a message to it is one step away, and it is one of those that the bar offers', async () => {
    await project('Orchestrator').getByRole('button', { name: 'Write', exact: true }).click();
    await message.fill('say Working on it');
    await message.press('Enter');
    await seen(project('Orchestrator').getByText('Working on it'));
    await to.click();
    const offered = dock.locator('.picker').getByRole('list', { name: 'Orchestrators' }).getByRole('button');
    await seen(offered);
    const right = (await offered.count()) === 1 && (await offered.innerText()).includes('Directs all projects');
    await page.keyboard.press('Escape');
    return right;
  });
  await check('the message bar: in a project only its own orchestrators, also after one of another was chosen', async () => {
    const offered = async () => { await to.click(); const all = await dock.locator('.picker').getByRole('list', { name: 'Orchestrators' }).getByRole('button').allInnerTexts(); await page.keyboard.press('Escape'); return all.map((t) => t.split('\n')[0]).join(); };
    const launch = (directs: string, name: string) => demo.hub.launch('claude', { cwd: '', directs, name, prompt: 'say Ready.' });
    const mine = await launch('shop', 'Lead of shop');
    await show('shop');
    await dock.getByRole('button', { name: 'To: Lead of shop' }).waitFor();
    const inShop = await offered();
    await show();
    const inAll = await offered();
    // Chosen where all are, and then another project comes into view.
    await to.click();
    await dock.locator('.picker').getByRole('button', { name: /^Orchestrator,/ }).click();
    await show('shop');
    await dock.getByRole('button', { name: 'To: Lead of shop' }).waitFor();
    demo.hub.edit(mine, { taskState: 'done' });
    await dock.getByRole('button', { name: 'To: shop' }).waitFor();
    const none = await offered();
    await show();
    if (inShop !== 'Lead of shop' || inAll.split(',').sort().join() !== 'Lead of shop,Orchestrator' || none !== 'New orchestrator') throw new Error([inShop, inAll, none].join(' | '));
  });
  await check('on the canvas, a line leads from it to those it directed', async () => {
    await show('shop');
    await page.locator('.react-flow__edge-path.lead').first().waitFor({ state: 'attached' });
    await page.locator('.board').getByRole('button', { name: /fit/i }).click();
    await page.waitForTimeout(350);
    await shot('control-7-canvas');
    await show();
  });
  await check('with nothing waiting, the notifications say so and the page is calm', async () => {
    for (const i of [...demo.hub.inbox.values()]) if (i.request) await demo.hub.respond(i.sessionKey, i.request.id, i.request.kind === 'question' ? { type: 'answers', answers: { [i.request.questions![0]!.id]: ['x'] } } : { type: 'decision', decision: 'deny' }); else demo.hub.dismiss(i.key);
    for (const i of [...demo.hub.inbox.values()]) demo.hub.dismiss(i.key);
    await seen(page.getByRole('region', { name: 'Notifications' }).getByText('Nothing waits for you.', { exact: false }));
    if ((await page.getByRole('button', { name: /^Notifications/ }).textContent()) !== 'Notifications') throw new Error('it still counts something');
    await seen(agents.getByRole('heading', { name: /is working|have finished/ }));
    await shot('control-8-calm');
  });
  await check('text is readable on the calm page too, in light and dark', readable);
  await quiet();
} finally {
  await end();
}
