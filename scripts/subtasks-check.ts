// Drives agents that start later in real Chrome with scripted agents: a card is an agent that has not started,
// and its description is its prompt. `--shots <folder>` keeps screenshots.
import path from 'node:path';
import type { Control } from '../packages/daemon/src/control.ts';
import type { Helper } from '../packages/daemon/src/helper.ts';
import { canvas, overlaps } from './canvas.ts';
import { openDemo } from './chrome.ts';

const { folder, demo, page, agents, inbox, panel, seen, gone, shot, signIn, show, tab, view, filter, check, quiet, phone, end } = await openDemo();
const { board, node, plan, boxes, plans, fit } = canvas(page), { hub } = demo, shop = path.join(folder, 'shop'), dialog = page.getByRole('dialog'), film = 'Miss Fortune guide';
const card = (title: string) => agents.getByRole('article', { name: title, exact: true }), lane = agents.getByRole('region', { name: `Task ${film}` }), column = (name: string) => lane.getByRole('region', { name, exact: true });
const session = (name: string) => [...hub.sessions.values()].find((s) => s.name === name), planned = (name: string) => [...hub.chain.planned.values()].find((p) => p.name === name);
const until = async (what: string, f: () => unknown) => { for (let i = 0; i < 80; i++) { if (f()) return; await page.waitForTimeout(50); } throw new Error(`never: ${what}`); };
const is = (what: string, was: unknown, wanted: unknown) => { if (JSON.stringify(was) !== JSON.stringify(wanted)) throw new Error(`${what}: ${JSON.stringify(was)}, not ${JSON.stringify(wanted)}`); };
const prompt = panel.getByLabel('Prompt', { exact: true }), send = panel.getByRole('button', { name: 'Send and start' });
/** One that hangs has now finished. */
const finish = (key: string, text: string) => {
  const id = hub.sessions.get(key)!.nativeId;
  demo.claude.emit(id, { kind: 'message', role: 'agent', text });
  demo.claude.emit(id, { kind: 'execution', execution: 'idle' });
  demo.claude.emit(id, { kind: 'turn_ended', outcome: 'completed' });
};
const still = () => dialog.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished.then(() => undefined))));
const add = async (title: string, about: string) => {
  if (await board.count()) await fit();
  await agents.getByRole('button', { name: `New agent on ${film}` }).click();
  await dialog.getByRole('button', { name: 'Later', exact: true }).click();
  await dialog.getByLabel('Name').fill(title);
  await dialog.getByLabel('What should it do?').fill(about);
};
const long = 'say The three guides agree on the first six levels.\nRead three guides for the current patch and compare them level by level.\nWrite down the sources, and what they disagree about.';

try {
  hub.addTask('shop', film, { about: 'A video of ten minutes that takes a new player to the top.' });
  await signIn();
  await show('shop');

  await check('an agent that starts later is written as a card, with its name and its prompt. Nothing starts', async () => {
    const before = hub.sessions.size;
    await add('Research the climb', long);
    await seen(dialog.getByRole('heading', { name: 'New agent' }));
    is('when', await dialog.getByRole('button', { name: 'Later', exact: true }).getAttribute('aria-pressed'), 'true');
    await still();
    await shot('subtasks-1-new');
    await dialog.getByRole('button', { name: 'Plan it' }).click();
    await gone(dialog);
    await seen(card('Research the climb').getByText('Not started'));
    await seen(card('Research the climb').getByText('MFG-01', { exact: true }));
    await seen(card('Research the climb').getByText('Read three guides', { exact: false }));
    is('prompt', planned('Research the climb')!.prompt, long);
    is('agents', hub.sessions.size, before);
  });
  await check('one that follows another is written the same way, and says what it waits for', async () => {
    await add('Write the story', 'hang');
    await dialog.getByRole('button', { name: 'After others' }).click();
    await dialog.getByLabel('Wait for').selectOption({ label: 'Research the climb' });
    is('by itself', await dialog.getByLabel('Start by itself').isChecked(), true);
    await still();
    await shot('subtasks-2-after');
    await dialog.getByRole('button', { name: 'Plan it' }).click();
    await gone(dialog);
    await seen(card('Write the story').getByText('Waits for Research the climb'));
    await board.locator('.react-flow__edge-path.then').first().waitFor({ state: 'attached' });
    await fit();
    await shot('subtasks-3-canvas');
    const over = overlaps({ ...await boxes(), ...await plans() });
    if (over.length) throw new Error(over.join());
    const full = await board.locator('.planned .card').evaluateAll((all) => all.filter((c) => c.scrollHeight > c.clientHeight + 1).map((c) => c.textContent!.slice(0, 40)));
    if (full.length) throw new Error(`too full: ${full}`);
  });
  await check('its card opens as a conversation: the prompt is in the field, and changes to it are kept', async () => {
    await card('Research the climb').locator('.card').click();
    await seen(panel.getByText('Not started'));
    is('field', await prompt.inputValue(), long);
    is('card is marked', await card('Research the climb').locator('.card').getAttribute('aria-pressed'), 'true');
    await page.waitForTimeout(300);
    await shot('subtasks-4-panel');
    await prompt.fill(`${long}\nName the patch.`);
    await until('it is kept', () => planned('Research the climb')!.prompt.endsWith('Name the patch.'));
    // Closed at once after a change, that is kept, too.
    await prompt.fill(`${long}\nName the patch and its date.`);
    await panel.getByRole('button', { name: 'Close', exact: true }).click();
    await gone(panel);
    await until('the last words', () => planned('Research the climb')!.prompt.endsWith('its date.'));
    is('started', session('Research the climb'), undefined);
    // An empty one is no prompt.
    await card('Research the climb').locator('.card').click();
    await prompt.fill(' ');
    is('send', await send.isDisabled(), true);
    await prompt.fill(`${long}\nName the patch and its date.`);
  });
  await check('its agent and model are chosen there, and the state of the address survives a reload', async () => {
    await panel.getByLabel('Agent', { exact: true }).selectOption('codex');
    await until('Codex', () => planned('Research the climb')!.adapterId === 'codex');
    await panel.getByLabel('Agent', { exact: true }).selectOption('claude');
    await panel.getByLabel('Model', { exact: true }).selectOption({ label: 'Sonnet 5.6' });
    await until('its model', () => planned('Research the climb')!.model === 'sonnet');
    await panel.getByLabel('Name', { exact: true }).fill('Research the climb to the top');
    await panel.getByLabel('Name', { exact: true }).press('Enter');
    await seen(card('Research the climb to the top'));
    await page.reload();
    await seen(panel.getByText('Not started'));
    is('field', (await prompt.inputValue()).endsWith('its date.'), true);
  });
  await check('sending it starts the agent, in the same card and the same panel, and what waits for it follows by itself', async () => {
    await seen(plan('Research the climb to the top'));
    await page.waitForTimeout(400);
    const at = (await plans())['Research the climb to the top']!;
    await send.click();
    await seen(panel.getByText('The three guides agree', { exact: false }).last());
    await gone(send);
    const s = session('Research the climb to the top')!;
    is('prompt, model, code and who wrote it', [s.prompt.startsWith('say The three guides'), s.model !== '', hub.codeOf(s), s.startedBy], [true, true, 'MFG-01', '']);
    await seen(node('Research the climb to the top'));
    const now = (await boxes())['Research the climb to the top']!;
    if (Math.abs(now[0]! - at[0]!) + Math.abs(now[1]! - at[1]!) > 4) throw new Error(`${at} to ${now}`);
    is('cards with its name', await card('Research the climb to the top').count(), 1);
    await until('the next one', () => session('Write the story'));
    await seen(card('Write the story').getByText('Working'));
    await shot('subtasks-5-started');
    await page.keyboard.press('Escape');
    await gone(panel);
  });
  await check('Start on a card does the same in one click', async () => {
    await add('Choose the music', 'say Three songs suit it.');
    await dialog.getByRole('button', { name: 'Plan it' }).click();
    await gone(dialog);
    await card('Choose the music').getByRole('button', { name: 'Start: Choose the music' }).click();
    await seen(card('Choose the music').getByText('Three songs suit it.'));
    await seen(card('Choose the music').getByText('Finished'));
    is('panel', await panel.count(), 0);
  });

  await check('ask me first: when the one before has finished, the card says that it can start and waits for the user', async () => {
    hub.chain.plan({ adapter: 'claude', cwd: shop, project: 'shop', task: film, name: 'Record the voice', prompt: 'say It is recorded.', after: [session('Write the story')!.key] });
    await card('Record the voice').locator('.card').click();
    await panel.getByLabel('Ask me first').click();
    await until('the choice', () => planned('Record the voice')!.starts === 'ok');
    await seen(card('Record the voice').getByText('after your OK'));
    await page.waitForTimeout(250);
    await shot('subtasks-6-modes');
    finish(session('Write the story')!.key, 'The story is written.');
    await seen(card('Record the voice').getByText('Can start'));
    await page.waitForTimeout(400);
    is('started', session('Record the voice'), undefined);
    await tab('Notifications');
    const ask = inbox.getByRole('listitem').filter({ hasText: '“Record the voice” can start' });
    await page.keyboard.press('Escape');
    await gone(panel);
    await ask.getByRole('button', { name: 'Open it' }).click();
    is('field', await prompt.inputValue(), 'say It is recorded.');
    await prompt.press('Meta+ArrowDown');
    await prompt.press('Enter');
    is('Enter alone', [await prompt.inputValue(), session('Record the voice')], ['say It is recorded.\n', undefined]);
    await prompt.press('Meta+Enter');
    await seen(panel.getByText('It is recorded.', { exact: true }));
    await gone(ask);
    await tab('Projects');
    await page.keyboard.press('Escape');
  });
  await check('the agent before decides: it is asked, and starts the next one with a note', async () => {
    const work = await hub.launch('claude', { cwd: shop, project: 'shop', task: film, prompt: 'hang', name: 'Cut the video' }), helper = (await hub.control(demo.claude.given!.tools!.env.ACC_TICKET!)) as Helper;
    await until('its tools', () => hub.canStart(work));
    hub.chain.plan({ adapter: 'claude', cwd: shop, project: 'shop', task: film, name: 'Publish it', prompt: 'say It is out.', after: [work] });
    await card('Publish it').locator('.card').click();
    await panel.getByLabel('Cut the video decides').click();
    await seen(card('Publish it').getByText('if Cut the video says so'));
    await page.keyboard.press('Escape');
    finish(work, 'It is cut.');
    await seen(card('Publish it').getByText(/Cut the video (decides|did not start it)/));
    await helper.start({ note: 'Seven minutes long' });
    await until('it started', () => session('Publish it'));
    await seen(card('Publish it').getByText('It is out.'));
  });
  await check('an orchestrator starts one by its code', async () => {
    await add('Write the title', 'say Climb with Miss Fortune');
    await dialog.getByRole('button', { name: 'Plan it' }).click();
    await gone(dialog);
    const code = hub.codeOf(planned('Write the title')!), lead = await hub.launch('claude', { cwd: '', directs: 'shop', name: 'Lead' }), control = (await hub.control(demo.claude.given!.tools!.env.ACC_TICKET!)) as Control;
    is('what it sees', control.tasks.list().tasks.find((t) => t.task === film)!.subtasks.find((s) => s.code === code), { id: planned('Write the title')!.key.slice(-8), code, title: 'Write the title', status: 'todo', agent: 'claude', description: 'say Climb with Miss Fortune', blocked_by: [], starts: 'when the user presses Start on its card, or an orchestrator starts it' });
    await control.startPlanned(code);
    await seen(card('Write the title').getByText('Finished'));
    is('its code', hub.codeOf(session('Write the title')!), code);
    hub.edit(lead, { taskState: 'done' });
  });

  await check('Kanban: the column follows from the agent; dropping a card on “In progress” starts it, and only the user says done', async () => {
    await add('Draw the thumbnail', 'hang');
    await dialog.getByRole('button', { name: 'Plan it' }).click();
    await gone(dialog);
    await page.getByRole('button', { name: 'Kanban' }).click();
    await seen(column('To do').getByRole('article', { name: 'Draw the thumbnail' }));
    await seen(column('In review').getByRole('article', { name: 'Choose the music' }));
    await shot('subtasks-7-kanban');
    // All in view: scrolling while a card is in the hand would pick up another one.
    await page.setViewportSize({ width: 1440, height: 2400 });
    // Not something that one can say: it has done nothing yet.
    await column('To do').getByRole('article', { name: 'Draw the thumbnail' }).dragTo(column('Done'));
    await page.waitForTimeout(200);
    is('started', session('Draw the thumbnail'), undefined);
    await column('To do').getByRole('article', { name: 'Draw the thumbnail' }).dragTo(column('In progress'));
    await seen(column('In progress').getByRole('article', { name: 'Draw the thumbnail' }).getByText('Working'));
    finish(session('Draw the thumbnail')!.key, 'It is drawn.');
    await seen(column('In review').getByRole('article', { name: 'Draw the thumbnail' }));
    await column('In review').getByRole('article', { name: 'Draw the thumbnail' }).dragTo(column('Done'));
    await seen(column('Done').getByRole('article', { name: 'Draw the thumbnail' }));
    await seen(lane.getByLabel('1 of 8 done'));
    is('state', session('Draw the thumbnail')!.taskState, 'done');
    await column('Done').getByRole('article', { name: 'Draw the thumbnail' }).dragTo(column('In review'));
    await seen(column('In review').getByRole('article', { name: 'Draw the thumbnail' }));
    await page.setViewportSize({ width: 1440, height: 900 });
    await shot('subtasks-8-kanban');
  });
  await check('the list keeps a card at its place when it starts, and the filter finds those that have not', async () => {
    await view('List');
    const order = () => lane.getByRole('article').evaluateAll((all) => all.map((a) => a.querySelector('.ident')!.textContent));
    hub.chain.plan({ adapter: 'claude', cwd: shop, project: 'shop', task: film, name: 'Answer comments', prompt: 'say Answered' }), hub.chain.plan({ adapter: 'codex', cwd: shop, project: 'shop', task: film, name: 'Plan the next one', prompt: 'say Planned' });
    await seen(card('Plan the next one'));
    const before = await order();
    is('in the order of their numbers', before, before.toSorted());
    await filter('Not started');
    is('cards', await lane.getByRole('article').count(), 2);
    await shot('subtasks-9-list');
    await filter('All');
    await card('Answer comments').getByRole('button', { name: /^Start/ }).click();
    await seen(card('Answer comments').getByText('Finished'));
    is('order', await order(), before);
  });
  await check('a card can wait for something, and be removed, in its panel', async () => {
    await view('Canvas');
    await fit();
    await card('Plan the next one').locator('.card').click();
    await panel.getByLabel('Wait for').selectOption({ label: 'Run the full test suite' });
    await seen(card('Plan the next one').getByText('Waits for Run the full test suite'));
    await panel.getByRole('button', { name: 'Do not wait for Run the full test suite' }).click();
    await seen(card('Plan the next one').getByText('Not started'));
    await panel.getByRole('button', { name: 'Remove this card' }).click();
    await panel.getByRole('button', { name: 'Really remove it' }).click();
    await gone(panel);
    await gone(plan('Plan the next one'));
    is('started', session('Plan the next one'), undefined);
  });
  await check('a task with cards that have not started asks before it is removed, and takes them with it', async () => {
    hub.addTask('shop', 'Old idea');
    hub.chain.plan({ adapter: 'claude', cwd: shop, project: 'shop', task: 'Old idea', name: 'Try it', prompt: 'say tried' });
    await agents.getByRole('button', { name: 'Edit the task Old idea' }).click();
    await dialog.getByRole('button', { name: 'Remove task' }).click();
    await seen(dialog.getByRole('alert').filter({ hasText: 'the agent on it that has not started' }));
    await still();
    await shot('subtasks-10-remove');
    await dialog.getByRole('button', { name: 'Confirm removal' }).click();
    await gone(dialog);
    await until('its card is gone', () => !planned('Try it'));
  });

  await check('dark, and on a phone: the card opens with its prompt, and sending starts it', async () => {
    hub.chain.plan({ adapter: 'claude', cwd: shop, project: 'shop', task: film, name: 'Translate it', prompt: 'say Translated into Spanish.\nKeep the names of the abilities in English.', after: [session('Cut the video')!.key], starts: 'ok' });
    await page.emulateMedia({ colorScheme: 'dark' });
    await fit();
    await card('Translate it').locator('.card').click();
    await page.waitForTimeout(400);
    await shot('subtasks-11-dark');
    await page.keyboard.press('Escape');
    await page.emulateMedia({ colorScheme: 'light' });
    const p = await phone();
    await show('shop', p);
    await p.getByRole('article', { name: 'Translate it' }).locator('.card').tap();
    const side = p.getByRole('complementary');
    is('field', (await side.getByLabel('Prompt', { exact: true }).inputValue()).startsWith('say Translated'), true);
    await p.waitForTimeout(300);
    await shot('subtasks-12-phone', p);
    if (await p.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)) throw new Error('the page slides sideways');
    await side.getByRole('button', { name: 'Send and start' }).tap();
    await seen(side.getByText('Translated into Spanish.', { exact: false }).last());
    await shot('subtasks-13-phone-started', p);
    await p.close();
  });
  await check('an app that was not started again after the update: the page says so', async () => {
    const all = hub.snapshot.bind(hub);
    (hub as { snapshot: unknown }).snapshot = () => { const { startsSubtasks: _, ...rest } = all(); return rest; };
    await page.reload();
    await seen(page.getByRole('status').filter({ hasText: 'once Control Centre is started again' }));
    is('offered', await page.getByRole('button', { name: 'Kanban' }).count(), 0);
    hub.snapshot = all;
    await page.reload();
    await seen(page.getByRole('button', { name: 'Kanban' }));
  });
  await quiet();
} finally {
  await end();
}
