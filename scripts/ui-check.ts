// Drives the interface in real Chrome with scripted agents. `--shots <folder>` keeps screenshots.
// The canvas, tasks and devices have their own checks.
import fs from 'node:fs';
import path from 'node:path';
import { Store } from '@acc/daemon';
import { openDemo } from './chrome.ts';
import { startDemo } from './demo.ts';

const ui = await openDemo();
const { folder, file, keys, port, browser, page, inbox, agents, panel, entry, card, seen, gone, shot, signIn, show, tab, filter, check, quiet, end } = ui;
let { demo } = ui;
const session = (key: string) => demo.hub.sessions.get(key)!;

try {
  await check('without signing in, nothing is shown', async () => {
    const other = await (await browser.newContext()).newPage();
    await other.goto(`http://127.0.0.1:${port}/`);
    await other.getByText('This browser is not signed in').waitFor();
    return (await other.getByText('Release the shop').count()) === 0;
  });
  await check('a login link signs in and leaves no code in the address', async () => {
    await signIn();
    await seen(card('Release the shop package'));
    return !page.url().includes('login');
  });
  await tab('Notifications');
  await shot('1-overview');
  await check('the page title counts what is waiting', async () => page.waitForFunction(() => /^\(\d+\) /.test(document.title)));
  await check('a permission request shows the whole command, and what the session rule covers', async () => {
    const e = entry('Release the shop');
    await seen(e.getByText('npm publish --access public --tag next', { exact: true }));
    await seen(e.getByText('Bash(npm publish --access public --tag next)'));
  });
  await check('rejecting reaches the agent and clears the request', async () => {
    await entry('Release the shop').getByRole('button', { name: 'Reject' }).click();
    await gone(entry('Release the shop').getByRole('button', { name: 'Reject' }));
    return demo.claude.calls.at(-1)!.endsWith(' deny');
  });
  await check('a request says where, if that is not the folder of the agent', async () => {
    const [, id] = keys.permission.split('/'), away = (cwd: string) => demo.claude.emit(id!, { kind: 'request', request: { id: `req-${cwd}`, kind: 'permission', title: 'Run a command', command: `ls ${cwd}`, cwd, choices: ['allow', 'deny'] } });
    away(path.join(folder, 'shop'));
    await seen(entry('Release the shop').getByRole('button', { name: 'Reject' }));
    if (await entry('Release the shop').locator('.where').count()) return false;
    await entry('Release the shop').getByRole('button', { name: 'Reject' }).click();
    away('/etc');
    await seen(entry('Release the shop').getByText('in /etc', { exact: true }));
    await entry('Release the shop').getByRole('button', { name: 'Reject' }).click();
    await gone(entry('Release the shop').getByRole('button', { name: 'Reject' }));
  });
  await check('a file edit shows its changes, and can be allowed', async () => {
    const e = entry('Rename the charge handler');
    await seen(e.locator('.del', { hasText: 'oldName' }));
    await seen(e.locator('.add', { hasText: 'newName' }));
    await e.getByRole('button', { name: 'Allow once' }).click();
    await gone(e.getByRole('button', { name: 'Allow once' }));
    return demo.codex.calls.at(-1)!.endsWith(' allow');
  });
  await check('a question is answered from the inbox with one click', async () => {
    const e = entry('Set up storage');
    if (await e.getByRole('button', { name: 'Answer', exact: true }).isEnabled()) return false;
    await e.getByRole('button', { name: 'Postgres' }).click();
    await seen(card('You chose Postgres.'));
  });
  await check('a question asked in plain text is answered with a prompt', async () => {
    const e = entry('Format the landing page');
    await seen(card('Format the landing page').getByText('Waits for you: an answer'));
    await e.getByLabel('Your answer').fill('say Spaces it is');
    await e.getByRole('button', { name: 'Answer' }).click();
    await seen(card('Spaces it is'));
  });
  await check('an error shows its reason', async () => seen(entry('Compress images').getByText('Usage limit reached')));

  await check('opening an agent shows its conversation, formatted', async () => {
    await card('Find the refund rounding bug').click();
    await seen(panel.getByRole('table'));
    await seen(panel.getByText('All 42 tests pass.'));
    return (await panel.getByRole('link').count()) === 0; // a file path is not a web link
  });
  await shot('2-conversation');
  await check('a prompt and its answer appear, once each', async () => {
    await panel.getByLabel('Prompt').fill('say **Bold** answer');
    await panel.getByLabel('Prompt').press('Enter');
    await seen(panel.locator('strong', { hasText: 'Bold' }));
    // The field empties when the prompt was accepted, which can be a moment after the answer.
    await page.waitForFunction(() => document.querySelector<HTMLTextAreaElement>('.composer textarea')?.value === '');
    return (await panel.getByText('answer', { exact: false }).count()) === 2;
  });
  await check('the page itself never scrolls into emptiness, however long the conversation is', async () => {
    for (let i = 0; i < 12; i++) await demo.hub.send(keys.finished, `say Line ${i}\n\nand more\n\nand more`);
    await seen(panel.getByText('Line 11').last());
    await panel.getByRole('log').hover();
    for (let i = 0; i < 8; i++) await page.mouse.wheel(0, 900);
    await page.waitForTimeout(200);
    const at = await page.evaluate(() => [document.scrollingElement!, document.querySelector('.app')!].map((e) => { const y = e.scrollTop; e.scrollTop = 1e6; return [y, e.scrollTop]; }).flat());
    if (at.some(Boolean)) throw new Error(`it scrolls: ${at}`);
  });
  await check('text from an agent cannot load anything or run anything', async () => {
    await panel.getByLabel('Prompt').fill('say ![x](https://evil.example/a.png) <img src="https://evil.example/b.png" onerror="document.title=1"> [c](javascript:alert(1)) end');
    await panel.getByLabel('Prompt').press('Enter');
    await seen(panel.getByText('[image: x]'));
    return (await panel.locator('img').count()) === 0 && (await panel.locator('a').count()) === 0;
  });
  await check('names and tasks can be edited and are kept', async () => {
    await panel.getByLabel('Name').fill('Refund bug');
    await panel.getByLabel('Name').press('Enter');
    await panel.getByRole('button', { name: 'Details', exact: true }).click();
    await panel.getByLabel('Task', { exact: true }).fill('Check with finance');
    await panel.getByLabel('Task', { exact: true }).press('Enter');
    await seen(agents.getByRole('region', { name: 'Task Check with finance' }).getByText('Refund bug'));
    return session(keys.finished).name === 'Refund bug';
  });
  await check('a finished task leaves the open list', async () => {
    await panel.getByRole('button', { name: 'Mark as done' }).click();
    await gone(card('Refund bug'));
    await filter('Done');
    await seen(card('Refund bug'));
    // Empty now, it stays as long as it is in view, or nothing would say what is shown.
    const { sessions } = demo.hub, done = [...sessions.values()].filter((s) => s.taskState === 'done'), mark = (taskState: 'active' | 'done') => { for (const s of done) demo.hub.edit(s.key, { taskState }); };
    const pill = page.getByRole('group', { name: 'Show' }).getByRole('button', { name: /^Done/ });
    mark('active');
    await seen(agents.getByText('No agent is marked as done yet.'));
    if ((await pill.getAttribute('aria-pressed')) !== 'true') throw new Error('the filter in view is gone');
    await filter('All');
    await gone(pill);
    mark('done');
    await seen(pill);
  });
  await check('a working agent can be interrupted', async () => {
    await card('Run the full test suite').click();
    await seen(panel.getByText('running'));
    await seen(panel.getByRole('button', { name: 'Redirect' }));
    await panel.getByRole('button', { name: 'Interrupt' }).click();
    await gone(panel.getByRole('button', { name: 'Interrupt' }));
    return session(keys.working).lastTurn?.outcome === 'interrupted';
  });
  await check('an agent in a terminal can be read, and continued only as a copy', async () => {
    await card('Update dependencies').click();
    await seen(panel.getByText('One package is outdated.'));
    await panel.getByText('Bash: npm outdated').click();
    await seen(panel.getByText('react 19.2.0 19.3.1'));
    if (await panel.locator('.tool[open] .summary').evaluate((e) => e.scrollWidth > e.clientWidth)) return false; // cut off
    await seen(panel.getByText('open in a terminal'));
    await panel.getByLabel('Prompt').fill('say from the copy');
    await panel.getByRole('button', { name: 'Send to a copy' }).click();
    await seen(card('Copy of Update dependencies'));
    await seen(panel.getByText('from the copy', { exact: true }));
    await seen(panel.getByText('One package is outdated.'));
  });
  await check('a request from a terminal can be answered here', async () => {
    const e = entry('Remove the old build');
    await seen(e.getByText('rm -rf dist/old', { exact: true }));
    await seen(e.getByText('Its terminal asks this too'));
    await e.getByRole('button', { name: 'Allow once' }).click();
    await gone(e.getByRole('button', { name: 'Allow once' }));
    return demo.second.calls.at(-1) === 'respond req-rm allow';
  });
  await check('an idle terminal session is taken over only after agreeing to close it there', async () => {
    // Its question is plain text, and prompts cannot be sent to a terminal.
    await seen(entry('Choose a font').getByText('Should I use Inter?'));
    if (await entry('Choose a font').getByLabel('Your answer').count()) return false;
    await card('Choose a font').click();
    await panel.getByLabel('Prompt').fill('say Inter it is');
    await panel.getByRole('button', { name: 'Take over and send' }).click();
    await seen(panel.getByText('This closes Claude in its terminal'));
    await shot('4-take-over');
    if (session(keys.rests).attached) return false;
    await panel.getByRole('button', { name: 'Close it there and send' }).click();
    await seen(panel.getByText('Inter it is', { exact: true }));
    return session(keys.rests).attached;
  });
  await check('resuming a session that may be open elsewhere asks first', async () => {
    await card('Write the migration').click();
    await panel.getByLabel('Prompt').fill('say resumed');
    await panel.getByRole('button', { name: 'Resume and send' }).click();
    await seen(panel.getByText('It may be open somewhere else.'));
    if (session(keys.past).connection !== 'stored') return false;
    await panel.getByRole('button', { name: 'It is closed, resume it' }).click();
    await seen(panel.getByText('resumed', { exact: true }));
  });
  await check('used up on one account: one click goes on with another, on the same card', async () => {
    const e = entry('Compress images'), key = keys.failed, cards = demo.hub.sessions.size;
    await shot('4-limit');
    if (await e.getByRole('button', { name: 'Continue with Claude (account2)' }).count()) throw new Error('that is the one that cannot go on');
    await e.getByRole('button', { name: 'Continue with Claude', exact: true }).click();
    await gone(e.getByText('Usage limit reached'));
    await card('Compress images').click();
    await seen(panel.getByText('echo: Go on where this stopped.'));
    await seen(panel.getByText('fail', { exact: true })); // from before
    return session(key).adapterId === 'claude' && demo.hub.sessions.size === cards;
  });
  await check('the next prompt can go to an agent of another kind, which is told what was said', async () => {
    const who = panel.getByLabel('Continue with');
    await who.selectOption('claude-account2');
    await seen(panel.getByText('It gets the whole conversation.'));
    await who.selectOption('codex');
    await seen(panel.getByText('It is told what was said and done so far'));
    await panel.getByLabel('Prompt').fill('say from Codex');
    await shot('4-continue-with');
    await panel.getByRole('button', { name: 'Continue', exact: true }).click();
    await seen(panel.getByText('from Codex', { exact: true }));
    await seen(panel.getByText('echo: Go on where this stopped.'));
    const told = panel.getByText('What it was told of the conversation with Claude (account2) and Claude');
    await told.click();
    await seen(panel.getByText('USER: Go on where this stopped.'));
    await panel.getByRole('button', { name: 'Details', exact: true }).click();
    await seen(panel.getByText(/^Claude \(account2\), until just now; Claude, until just now$/));
    await shot('4-continued');
    await panel.getByRole('button', { name: 'Conversation', exact: true }).click();
    // The choice was for one prompt. Now it has the conversation, so it is the one that is written to.
    return (await who.inputValue()) === '' && (await who.locator('option').first().textContent()) === 'Codex · Week: 6% left' && session(keys.failed).name === 'Compress images';
  });
  await check('launching: folder suggestions, errors and the new conversation', async () => {
    await page.getByRole('button', { name: 'New agent', exact: true }).click();
    const d = page.getByRole('dialog');
    await d.getByLabel('Folder').fill(path.join(folder, 'web'));
    await page.locator(`#folders option[value="${path.join(folder, 'website')}"]`).waitFor({ state: 'attached' });
    await d.getByLabel('What should it do?').fill('run make build');
    await shot('3-launch');
    await d.getByRole('button', { name: 'Launch' }).click();
    await seen(d.getByText('Not a folder'));
    await d.getByLabel('Folder').fill(path.join(folder, 'website'));
    await d.getByRole('button', { name: 'Launch' }).click();
    await seen(panel.getByRole('region', { name: 'Request' }).getByText('make build', { exact: true }));
    await shot('4-request');
    await panel.getByRole('button', { name: 'Allow this session' }).click();
    await seen(panel.getByText('done', { exact: true }));
  });
  await check('launching: the model is chosen from a list, which belongs to the agent', async () => {
    await page.getByRole('button', { name: 'New agent', exact: true }).click();
    const d = page.getByRole('dialog'), model = d.getByLabel('Model', { exact: true }), all = () => model.locator('option').allTextContents();
    const listed = (name: string) => model.locator('option', { hasText: name }).first().waitFor({ state: 'attached' });
    await d.getByRole('radio', { name: 'Claude', exact: true }).check();
    await listed('Sonnet 5.6');
    if ((await model.inputValue()) !== '' || (await all()).join() !== 'Your default,Opus 5.6,Sonnet 5.6,Haiku 5.5,Opus 5.5,Another one…') throw new Error((await all()).join());
    if ((await model.locator('optgroup[label="Earlier models"] option').allTextContents()).join() !== 'Opus 5.5') throw new Error('the earlier one stands apart');
    await model.selectOption({ label: 'Haiku 5.5' });
    await seen(d.getByText('Fastest for quick answers'));
    // Accounts of one provider share their models, another agent does not know them.
    await d.getByRole('radio', { name: 'Claude (account2)' }).check();
    if ((await model.inputValue()) !== 'haiku') throw new Error('it should stay chosen for another account');
    await shot('5-model');
    await d.getByRole('radio', { name: 'Codex', exact: true }).check();
    await listed('GPT-6-Luna');
    if ((await model.inputValue()) !== '' || (await all()).some((x) => x.includes('Haiku'))) throw new Error((await all()).join());
    await model.selectOption({ label: 'GPT-6-Luna' });
    await d.getByLabel('Folder').fill(path.join(folder, 'website'));
    await d.getByLabel('What should it do?').fill('say chosen');
    await d.getByRole('button', { name: 'Launch' }).click();
    await seen(panel.getByText('chosen', { exact: true }));
    return [...demo.hub.sessions.values()].find((s) => s.said === 'chosen')!.model === 'gpt-6-luna';
  });
  await check('launching: a model that is not listed can be named', async () => {
    await page.getByRole('button', { name: 'New agent', exact: true }).click();
    const d = page.getByRole('dialog');
    await d.getByLabel('Model', { exact: true }).selectOption({ label: 'Another one…' });
    await d.getByLabel('Name of the model').fill('my-own-model');
    await d.getByLabel('Folder').fill(path.join(folder, 'website'));
    await d.getByLabel('What should it do?').fill('say named');
    await d.getByRole('button', { name: 'Launch' }).click();
    await seen(panel.getByText('named', { exact: true }));
    // It is not in the list, so it is shown as the agent calls it.
    await seen(panel.getByLabel('Model', { exact: true }));
    return [...demo.hub.sessions.values()].find((s) => s.said === 'named')!.model === 'my-own-model' && (await panel.getByLabel('Model', { exact: true }).locator('option').first().textContent()) === 'my-own-model';
  });
  await check('past conversations can be searched and opened', async () => {
    await ui.more('Past conversations');
    const d = page.getByRole('dialog');
    await d.getByLabel('Codex').check();
    await d.getByLabel('Search').fill('website');
    await seen(d.getByRole('listitem').filter({ hasText: 'website' }));
    await page.keyboard.press('Escape'); // clears the search field, as everywhere in Chrome
    await page.keyboard.press('Escape');
    await gone(d);
    return (await panel.count()) === 1; // Escape closed the dialog only
  });
  await check('the menu closes with Escape, and gives the keyboard back, also after what it opened', async () => {
    const more = page.getByRole('button', { name: 'More', exact: true }), settings = page.getByRole('button', { name: 'Settings', exact: true });
    const back = async (after: string) => { if (!(await more.evaluate((e) => e === document.activeElement))) throw new Error(`the keyboard is lost after ${after}`); };
    await more.click();
    await seen(settings);
    await page.waitForTimeout(250);
    await shot('4-more');
    await page.keyboard.press('Escape');
    await gone(settings);
    await back('Escape');
    if ((await panel.count()) !== 1) return false; // nothing else closed
    await ui.more('Settings');
    await page.keyboard.press('Escape');
    await gone(page.getByRole('dialog'));
    await back('a dialog');
  });
  await check('only filters with something in them are offered', async () => {
    const group = page.getByRole('group', { name: 'Show' }), names = async () => (await group.getByRole('button').allTextContents()).map((t) => t.trim());
    const all = await names();
    if (!all[0]!.startsWith('All') || all.some((t, i) => i > 0 && / 0$/.test(t))) throw new Error(all.join());
  });
  await check('search', async () => {
    await page.getByLabel('Search agents').fill('receipts');
    await gone(card('Update dependencies'));
    await seen(card('Set up storage for receipts'));
    await page.getByLabel('Search agents').fill('');
  });

  await check('when the background process stops, the page says so, and recovers by itself', async () => {
    const { worlds } = demo;
    await demo.hub.stop();
    await demo.server.close();
    await seen(page.getByRole('alert').filter({ hasText: 'Not connected' }));
    if (!(await page.locator('main').evaluate((m) => (m as HTMLElement).inert))) return false;
    demo = await startDemo({ folder, port, worlds, store: new Store(file) });
    await page.getByRole('alert').filter({ hasText: 'Not connected' }).waitFor({ state: 'hidden', timeout: 9000 });
    await card('Set up storage for receipts').click();
    await panel.getByLabel('Prompt').fill('say back again');
    await panel.getByLabel('Prompt').press('Enter');
    await seen(panel.getByText('back again', { exact: true }));
  });
  for (const [width, height, project, view] of [[1440, 900, 'All projects'], [1440, 900, 'shop', 'Canvas'], [1440, 900, 'shop', 'List'], [1100, 760, 'shop', 'Canvas'], [390, 800, 'shop'], [390, 800, 'All projects']] as const) {
    const name = `${width} px, ${project}${view ? ` as a ${view.toLowerCase()}` : ''}`;
    await check(`nothing overflows at ${name}`, async () => {
      // With a conversation open as well, where there is room for both.
      if (width === 390 && (await panel.count())) { await page.keyboard.press('Escape'); await gone(panel); }
      await page.setViewportSize({ width, height });
      // On a phone the column makes way for a menu. Until then, a click would go to what is about to leave.
      if (width === 390) await gone(page.locator('.side'));
      if (!(await panel.count())) await show(project);
      if (view && (await page.getByRole('group', { name: 'View' }).count())) await ui.view(view);
      await page.waitForTimeout(150);
      return page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('.card, .tile, .side, .side > .segments, .seek, .project-list, .entry, .panel, .topbar, .bar, .composer, .dock, .digest, .lead-card, .project > header, .bar-tools, .finder, .task, .task-head')].every((e) => e.scrollWidth <= e.clientWidth + 1));
    });
    await shot(`5-width-${name.replace(/\W+/g, '-')}`);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.keyboard.press('Escape');
  await check('Escape closes the conversation', async () => gone(panel));
  await demo.hub.send(keys.permission, 'run git push --force origin main');
  await demo.hub.send(keys.choose, 'choose');
  await seen(entry('git push --force'));
  await shot('6-dark');
  // One check stops the server on purpose.
  await quiet(/ERR_CONNECTION_REFUSED|WebSocket connection/);
} finally {
  await end(demo);
}
