// Drives the list of projects, planned agents and the lines between agents in real
// Chrome with scripted agents. `--shots <folder>` keeps screenshots.
import type { Helper } from '../packages/daemon/src/helper.ts';
import { canvas, inside, middle, overlaps, type Boxes } from './canvas.ts';
import { openDemo } from './chrome.ts';

const { demo, keys, page, agents, inbox, panel, projects, entry, card, seen, gone, shot, signIn, show, tab, view, filter, more, check, quiet, phone, end } = await openDemo();
const { board, node, plan, boxes, plans, frames, drag, fit } = canvas(page), dialog = page.getByRole('dialog'), { hub } = demo;
const planned = (name: string) => [...hub.chain.planned.values()].find((p) => p.name === name), session = (name: string) => [...hub.sessions.values()].find((s) => s.name === name);
const lines = (of: 'then' | 'went' | 'stuck') => board.locator(`.react-flow__edge-path.${of}`);
const button = (name: string | RegExp) => dialog.getByRole('button', { name, exact: typeof name === 'string' });
const until = async (what: string, f: () => unknown) => { for (let i = 0; i < 80; i++) { if (f()) return; await page.waitForTimeout(50); } throw new Error(`never: ${what}`); };
/** One that hangs has now finished. */
const finish = (key: string, text: string) => {
  const id = hub.sessions.get(key)!.nativeId;
  demo.claude.emit(id, { kind: 'message', role: 'agent', text });
  demo.claude.emit(id, { kind: 'execution', execution: 'idle' });
  demo.claude.emit(id, { kind: 'turn_ended', outcome: 'completed' });
};
const edge = ([x, y, w, h]: number[]) => ({ x: x! + w!, y: y! + h! / 2 });
/** From the dot of one card to somewhere. */
const connect = async (name: string, to: { x: number; y: number }) => { const all: Boxes = { ...await boxes(), ...await plans() }; await page.mouse.move(...Object.values(middle(all[name]!)) as [number, number]); await drag(edge(all[name]!), to); };

try {
  await signIn();
  await seen(card('Release the shop'));

  // --- the list of projects ---
  await check('projects: a long list scrolls by itself, and a search finds one in it', async () => {
    for (let i = 1; i <= 30; i++) hub.addTask(`project-${String(i).padStart(2, '0')}`, 'Later');
    await projects.getByRole('button', { name: 'project-30' }).waitFor();
    const list = await projects.evaluate((e) => [e.scrollHeight, e.clientHeight, e.scrollWidth, e.clientWidth] as const);
    await shot('next-1-long-list');
    if (list[0] <= list[1] || list[2] > list[3]) throw new Error(`${list}`);
    const search = page.getByLabel('Search projects'), names = async () => (await projects.getByRole('button').allTextContents()).join();
    await search.fill('T-3');
    if ((await names()) !== 'project-30') throw new Error(await names());
    await shot('next-1-search');
    await search.fill('nothing like it');
    await seen(projects.getByText('No project has this name.'));
    await search.press('Escape');
    if ((await search.inputValue()) || !(await names()).startsWith('All projects')) throw new Error('Escape did not end the search');
    await search.fill('project-30');
    await search.press('Enter');
    if (await search.inputValue()) throw new Error('the search is still there');
    await page.getByRole('heading', { name: 'project-30', level: 2 }).waitFor();
    await show('shop');
    for (let i = 1; i <= 30; i++) hub.removeTask(`project-${String(i).padStart(2, '0')}`, 'Later');
    await gone(projects.getByRole('button', { name: 'project-30' }));
  });
  await check('projects: the column closes, stays closed after a reload, and the list drops down instead', async () => {
    await show('shop');
    const width = async () => (await agents.boundingBox())!.width;
    await page.getByRole('button', { name: 'List', exact: true }).click();
    const before = await width();
    await page.getByRole('button', { name: 'Hide projects and notifications' }).click();
    await gone(projects);
    if (await width() < before + 290) throw new Error('a list did not win room');
    await page.getByRole('button', { name: 'Canvas', exact: true }).click();
    await page.reload();
    const menu = page.getByRole('button', { name: 'Project: shop' });
    await menu.click();
    await seen(projects);
    await page.waitForTimeout(250);
    await shot('next-2-menu');
    await page.keyboard.press('Escape');
    await gone(projects);
    await show('website');
    await gone(projects);
    await seen(node('Compress images'));
    await page.getByRole('button', { name: /^Show projects and notifications, \d+ waiting for you$/ }).click();
    await seen(projects);
    // The same with the keyboard.
    await page.getByRole('button', { name: 'Hide projects and notifications' }).press('Enter');
    await gone(projects);
    if (!(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')?.startsWith('Show projects')))) throw new Error('the way back is not next');
    await page.keyboard.press('Enter');
    await seen(projects);
    await page.keyboard.press('Meta+b');
    await gone(projects);
    await page.keyboard.press('Meta+b');
    await seen(projects);
    await show('shop');
  });
  await check('projects and notifications are two tabs; the count is always there, and the choice is kept', async () => {
    await gone(inbox);
    await seen(page.getByRole('button', { name: /^Notifications ?\d+ waiting for you$/ }));
    await tab('Notifications');
    await seen(entry('Release the shop package'));
    await gone(projects);
    await shot('next-2-notifications');
    await page.reload();
    await seen(entry('Release the shop package'));
    await tab('Projects');
    await seen(projects);
    await gone(inbox);
  });

  // --- what comes next ---
  await check('next: planned with the plus of a card, it stands beside it and waits', async () => {
    await node('Run the full test suite').getByRole('button', { name: 'What comes after Run the full test suite' }).click();
    await seen(dialog.getByRole('heading', { name: 'What comes next' }));
    await seen(dialog.getByRole('list', { name: 'It waits for' }).getByText('Run the full test suite'));
    await dialog.getByLabel('What should it do?').fill('say The report is written.');
    await dialog.getByText('Folder, name and permissions').click();
    await dialog.getByLabel('Name').fill('Write the report');
    await shot('next-3-dialog');
    await button('Plan it').click();
    await gone(dialog);
    await seen(plan('Write the report').getByText('Waits for Run the full test suite'));
    await lines('then').first().waitFor({ state: 'attached' });
    await page.waitForTimeout(350);
    if (session('Write the report')) throw new Error('it did not wait');
    const a = (await boxes())['Run the full test suite']!, b = (await plans())['Write the report']!, over = overlaps({ ...await boxes(), ...await plans() });
    if (b[0]! <= a[0]! || Math.abs(b[1]! - a[1]!) > 4 || over.length) throw new Error(`${a} and ${b}, over each other: ${over}`);
  });
  await check('next: it starts by itself, in the same place, and knows what was said before', async () => {
    const at = (await plans())['Write the report']!;
    finish(keys.working, 'All **42** tests pass.');
    await seen(node('Write the report').getByText('Finished'));
    await gone(plan('Write the report'));
    await lines('went').first().waitFor({ state: 'attached' });
    const now = (await boxes())['Write the report']!;
    if (Math.abs(now[0]! - at[0]!) + Math.abs(now[1]! - at[1]!) > 4) throw new Error(`${at} to ${now}`);
    await node('Write the report').locator('.card').click();
    await seen(panel.getByText('The report is written.', { exact: true }));
    await panel.getByText('Passed on from Run the full test suite').click();
    await seen(panel.getByText('All **42** tests pass.'));
    await shot('next-4-passed-on');
    await panel.getByRole('button', { name: 'Details', exact: true }).click();
    await seen(panel.getByRole('button', { name: 'After Run the full test suite' }));
    await page.keyboard.press('Escape');
    await gone(panel);
  });
  await check('next: a line that is dropped on an empty place asks what goes there', async () => {
    await fit();
    const space = (await board.boundingBox())!, all = { ...await boxes(), ...await frames() }, low = Math.max(...Object.values(all).map((b) => b[1]! + b[3]!));
    // Zoomed out, there is room below.
    if (low > space.y + space.height - 200) for (let i = 0; i < 3; i++) await board.getByRole('button', { name: 'Zoom Out' }).click();
    await page.waitForTimeout(300);
    const to = { x: space.x + space.width / 2, y: space.y + space.height - 130 };
    await connect('Release the shop package', to);
    await dialog.getByLabel('What should it do?').fill('say announced');
    await dialog.getByText('Folder, name and permissions').click();
    await dialog.getByLabel('Name').fill('Announce it');
    await dialog.getByLabel('Task', { exact: false }).first().fill('');
    await dialog.getByLabel('Ask me first').check();
    await button('Plan it').click();
    await seen(plan('Announce it').getByText('Held up by Release the shop package'));
    await page.waitForTimeout(400);
    await shot('next-5-dropped');
    if (overlaps({ ...await boxes(), ...await plans() }).length) throw new Error('it lies over another card');
    return planned('Announce it')!.starts === 'ok';
  });
  await check('next: several lines to one: it waits for all of them, a whole task too', async () => {
    await fit();
    await connect('Find the refund rounding bug', middle((await plans())['Announce it']!));
    await until('a second line', () => hub.chain.before(planned('Announce it')!.key).length === 2);
    const f = (await frames())['Ship version 2.4']!, plus = board.locator('.react-flow__node-frame').filter({ hasText: 'Ship version 2.4' }).getByRole('button', { name: 'What comes after Ship version 2.4' }).last();
    await plus.hover();
    const at = (await plus.boundingBox())!;
    if (!inside([at.x, at.y, at.width, at.height], [f[0]! - 5, f[1]!, f[2]! + 40, f[3]!])) throw new Error('its dot is not at its side');
    await drag({ x: at.x + at.width / 2, y: at.y + at.height / 2 }, middle((await plans())['Announce it']!));
    await until('a third line', () => hub.chain.before(planned('Announce it')!.key).length === 3);
    await shot('next-6-several');
    // They finish one after the other. The task has when its only agent has.
    await tab('Notifications');
    await entry('Release the shop package').getByRole('button', { name: 'Allow once' }).click();
    await entry('“Announce it” can start').waitFor();
    return !session('Announce it') && planned('Announce it')!.state === 'ready';
  });
  await check('next: “Ask me first” asks in the inbox, and starts it from there', async () => {
    const ask = entry('“Announce it” can start');
    await seen(plan('Announce it').getByText('Can start'));
    await shot('next-7-ask');
    await tab('Projects');
    await projects.getByRole('button', { name: /^shop, 1 waiting for you$/ }).waitFor();
    await tab('Notifications');
    await ask.getByRole('button', { name: 'Start it' }).click();
    await gone(ask);
    await seen(node('Announce it'));
    return session('Announce it')!.prompt === 'say announced';
  });
  await check('next: a card is changed, and removed', async () => {
    await agents.getByRole('button', { name: 'Plan what comes after Refund total is off by a cent' }).click();
    await dialog.getByLabel('What should it do?').fill('say first idea');
    await dialog.getByLabel('Wait until it has finished something new').check();
    await button('Plan it').click();
    await gone(dialog);
    await plan('first idea').locator('.card').click();
    await panel.getByLabel('Prompt', { exact: true }).fill('say second idea');
    await seen(plan('second idea').getByText('Waits for more from Refund total is off by a cent'));
    await panel.getByRole('button', { name: /^Do not wait for/ }).click();
    await seen(plan('second idea').getByText('Not started'));
    await panel.getByRole('button', { name: 'Remove this card' }).click();
    await panel.getByRole('button', { name: 'Really remove it' }).click();
    await gone(plan('second idea'));
    return hub.chain.planned.size === 0;
  });
  await check('next: cutting a line starts nothing, and what would wait for itself is refused', async () => {
    const work = await hub.launch('claude', { cwd: hub.sessions.get(keys.working)!.cwd, prompt: 'hang', name: 'Build it' });
    const b = hub.chain.plan({ adapter: 'codex', cwd: hub.sessions.get(work)!.cwd, prompt: 'say b', name: 'Step B', after: [work] }), c = hub.chain.plan({ adapter: 'claude', cwd: hub.sessions.get(work)!.cwd, prompt: 'say c', name: 'Step C', after: [b] });
    await seen(plan('Step C'));
    await fit();
    await connect('Step C', middle((await plans())['Step B']!));
    await seen(board.getByText(/would wait for each other/));
    await shot('next-8-refused');
    const line = board.locator('.react-flow__edge').filter({ has: page.locator('.then') });
    if ((await line.count()) !== 2) throw new Error(`${await line.count()} lines`);
    await line.first().locator('.react-flow__edge-interaction').dispatchEvent('click');
    await board.getByRole('button', { name: 'Remove link' }).click();
    await seen(plan('Step B').getByText('Not started'));
    finish(work, 'Built');
    await page.waitForTimeout(400);
    if (session('Step B')) throw new Error('it started all the same');
    await plan('Step B').getByRole('button', { name: 'Start: Step B' }).click();
    await until('C after B', () => session('Step C'));
    return !planned('Step C') && !!c;
  });

  // --- the agent before it starts the next one ---
  await check('hand over: the agent before it decides, with a note', async () => {
    const work = await hub.launch('claude', { cwd: hub.sessions.get(keys.working)!.cwd, prompt: 'hang', name: 'Look for bugs' });
    const helper = (await hub.control(demo.claude.given!.tools!.env.ACC_TICKET!)) as Helper;
    await until('its tools', () => hub.canStart(work));
    await node('Look for bugs').getByRole('button', { name: 'What comes after Look for bugs' }).click();
    await dialog.getByLabel('What should it do?').fill('say fixed');
    await dialog.getByLabel('Look for bugs decides').check();
    await dialog.getByText('Folder, name and permissions').click();
    await dialog.getByLabel('Name').fill('Fix them');
    await shot('next-9-decides');
    await button('Plan it').click();
    await seen(plan('Fix them').getByText('if Look for bugs says so'));
    await helper.start({ note: 'Two in cart.ts' });
    finish(work, 'I found two.');
    await until('it started', () => session('Fix them'));
    await node('Fix them').locator('.card').click();
    await panel.getByText('Passed on from Look for bugs').first().click();
    await seen(panel.getByText('Two in cart.ts', { exact: false }));
    await page.keyboard.press('Escape');
    await gone(panel);
  });
  await check('hand over: an agent plans one of its own, and the settings can forbid it', async () => {
    const work = await hub.launch('claude', { cwd: hub.sessions.get(keys.working)!.cwd, prompt: 'hang', name: 'Do the first half' });
    const helper = (await hub.control(demo.claude.given!.tools!.env.ACC_TICKET!)) as Helper;
    await helper.create({ prompt: 'say the second half is done', name: 'Do the second half' });
    await seen(plan('Do the second half').getByText('Waits for Do the first half'));
    finish(work, 'Half done.');
    await seen(node('Do the second half'));
    await node('Do the second half').locator('.card').click();
    await seen(panel.getByText('Do the first half', { exact: false }));
    await shot('next-10-from-agent');
    await page.keyboard.press('Escape');
    await more('Settings');
    await dialog.getByRole('switch', { name: 'Agents can start the next one' }).or(dialog.getByLabel('Agents can start the next one')).first().click();
    await until('the setting', () => !hub.settings.handOver);
    await page.waitForTimeout(150);
    await page.keyboard.press('Escape');
    return !hub.canStart(work);
  });

  await check('list and filter show what is planned, and it can be found', async () => {
    hub.chain.plan({ adapter: 'codex', cwd: hub.sessions.get(keys.working)!.cwd, prompt: 'Look at the vouchers', name: 'Vouchers', task: 'Ship version 2.4', after: [], starts: 'ok' });
    await view('List');
    const box = agents.getByRole('region', { name: 'Task Ship version 2.4' });
    await seen(box.getByText('Vouchers', { exact: true }));
    await filter('Not started');
    await gone(card('Run the full test suite'));
    await seen(box.getByText('Vouchers', { exact: true }));
    await shot('next-11-list');
    await filter('All');
    await show();
    await seen(agents.getByLabel('0 of 2 done').first());
    await show('shop');
    await view('Canvas');
  });

  // --- on a phone ---
  await check('phone: the list of projects drops down, and the next agent is planned from a conversation', async () => {
    const p = await phone();
    await show('shop', p);
    await gone(p.getByRole('navigation', { name: 'Projects' }));
    await p.getByRole('button', { name: /Find the refund/ }).first().tap();
    await p.getByRole('complementary').getByRole('button', { name: 'Details', exact: true }).tap();
    await p.getByRole('complementary').getByRole('button', { name: 'What comes next' }).tap();
    const d = p.getByRole('dialog');
    await d.getByLabel('What should it do?').fill('say checked on the phone');
    await p.waitForTimeout(300);
    const wide = await d.evaluate((e) => e.scrollWidth > e.clientWidth + 1);
    if (wide) throw new Error('the dialog slides sideways');
    if (process.argv.includes('--shots')) await p.screenshot({ path: `${process.argv[process.argv.indexOf('--shots') + 1]}/next-12-phone.png` });
    await d.getByRole('button', { name: 'Plan it' }).tap();
    // The one before has finished already, and that counts.
    await until('it started', () => [...hub.sessions.values()].some((s) => s.prompt === 'say checked on the phone'));
    await p.close();
  });
  await check('an app that was not started again after an update: the page says so, and does the rest', async () => {
    const all = hub.snapshot.bind(hub);
    (hub as { snapshot: unknown }).snapshot = () => { const { planned: _, ...rest } = all(); return rest; };
    await page.reload();
    await seen(page.getByRole('status').filter({ hasText: 'There is a new version.' }));
    await seen(node('Find the refund rounding bug'));
    await page.getByRole('button', { name: 'New agent' }).click();
    await seen(dialog.getByLabel('What should it do?'));
    if (await dialog.getByText('When does it start?').count()) throw new Error('it offers what the app cannot do');
    await page.keyboard.press('Escape');
    hub.snapshot = all;
    await page.reload();
    await seen(node('Find the refund rounding bug'));
    return (await page.getByText('There is a new version.').count()) === 0;
  });
  await quiet();
} finally {
  await end();
}
