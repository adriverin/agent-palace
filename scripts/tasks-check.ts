// Drives projects, their tasks, the width of the right panel and the guide in real
// Chrome with scripted agents. `--shots <folder>` keeps screenshots.
import fs from 'node:fs';
import path from 'node:path';
import { Client } from '@acc/daemon';
import { canvas, inside, middle, overlaps } from './canvas.ts';
import { openDemo } from './chrome.ts';

const { folder, demo, keys, page, agents, panel, card, seen, gone, shot, signIn, show, view, projects, filter, more, dock, check, quiet, end } = await openDemo();
const { board, node, boxes, frames, drag, fit } = canvas(page), dialog = page.getByRole('dialog');
const task = (key: string) => demo.hub.sessions.get(key)!.task, names = (project: string) => [...demo.hub.tasks.values()].filter((t) => t.project === project).map((t) => t.name).sort().join();
const head = (name: string) => board.locator('.react-flow__node-frame').filter({ has: page.getByRole('heading', { name, exact: true }) });
const current = () => projects.locator('[aria-current=page] .of').textContent();
/** The cards that stand in the frame of a task. */
const within = async (name: string) => { await page.waitForTimeout(400); const f = (await frames())[name]!; return Object.entries(await boxes()).filter(([, b]) => inside(b, f)).map(([n]) => n).sort().join(); };

const about = 'One page for customers: what is new in 2.4, what they have to do, and what we fixed. No names of tickets. Ask support for the three questions they hear most, and answer those first.';

try {
  await signIn();
  await seen(card('Release the shop'));

  // --- projects ---
  await check('projects: a list at the side, that says how many agents are there and how many wait', async () => {
    const all = await projects.locator('button:not(.tally *)').allTextContents();
    if (all.join() !== 'All projects,3payments-api4,1shop3,2website4') throw new Error(all.join());
    await projects.getByRole('button', { name: 'shop, 1 waiting for you' }).waitFor();
  });
  await check('projects: the browser’s back button and a link to a project work', async () => {
    await show('shop');
    await seen(node('Run the full test suite'));
    if (await node('Compress images').count()) throw new Error('that one belongs to the website');
    await show('website');
    await seen(node('Compress images'));
    await page.goBack();
    await seen(node('Run the full test suite'));
    const other = await page.context().newPage();
    await other.goto(page.url());
    await other.locator('.react-flow__node-card').filter({ hasText: 'Run the full test suite' }).waitFor();
    await other.close();
  });

  // --- a new agent goes where one looks ---
  const newAgent = page.getByRole('button', { name: 'New agent', exact: true });
  const proposed = async () => { const r = [await dialog.locator('.chips [aria-pressed=true], .task-path').textContent(), path.basename(await dialog.getByLabel('Folder', { exact: true }).inputValue()), await dialog.getByLabel('Task', { exact: false }).first().inputValue()]; await page.keyboard.press('Escape'); await gone(dialog); return r.join(); };
  await check('new agent: it belongs to the project in view, and only over all projects another can be chosen', async () => {
    const all: string[] = [], choice = dialog.getByRole('group', { name: 'Project' });
    for (const p of ['shop', 'website']) { await show(p); await newAgent.click(); await seen(dialog); if (await choice.count()) throw new Error(`a choice in ${p}`); all.push(await proposed()); }
    await show();
    await newAgent.click();
    await seen(choice);
    all.push(await proposed());
    await agents.getByRole('button', { name: 'New agent in payments-api' }).click();
    all.push(await proposed());
    await card('Release the shop').click();
    await show();
    if (all.join(' ') !== 'shop,shop, website,website, website,website, payments-api,payments-api,') throw new Error(all.join(' '));
  });

  // --- tasks ---
  await check('tasks: agents with the same one stand in its card', async () => {
    await show('shop');
    await seen(head('Ship version 2.4'));
    if ((await within('Ship version 2.4')) !== 'Release the shop package' || (await within('Refund total is off by a cent')) !== 'Find the refund rounding bug') throw new Error(await within('Ship version 2.4'));
  });
  await check('tasks: pointing at the name shows its summary, or offers to write one; a press keeps it open', async () => {
    const name = head('Refund total is off by a cent').getByRole('button', { name: 'Refund total is off by a cent', exact: true }), story = page.getByRole('dialog', { name: 'About the task Refund total is off by a cent' });
    await name.hover();
    await seen(story.getByText('No summary yet.'));
    await story.getByRole('button', { name: 'Summarise' }).click();
    await seen(story.getByText('Refund total is off by a cent is under way'));
    await seen(story.getByText(/agents? are on Refund total/));
    await shot('tasks-3-about');
    await page.mouse.move(700, 880);
    await gone(story);
    await name.click();
    await page.mouse.move(700, 880);
    await page.waitForTimeout(500);
    await seen(story);
    await page.keyboard.press('Escape');
    await gone(story);
  });
  await check('tasks: a new one can be made before anyone works on it', async () => {
    await page.getByRole('button', { name: 'New task' }).click();
    if (await dialog.getByRole('checkbox').count() || await dialog.getByRole('button', { name: 'Create task' }).isEnabled()) return false;
    await dialog.getByLabel('Task title').fill('Write the release notes');
    await dialog.getByLabel('Description').fill(about);
    await page.waitForTimeout(350);
    await shot('tasks-create');
    await dialog.getByRole('button', { name: 'Create task' }).click();
    await gone(dialog);
    const made = head('Write the release notes');
    await seen(made.getByText('New agent'));
    // What it is about has the room, and the rest stands below it. Measured at one moment, since the canvas may still be moving.
    await seen(made.getByText(about));
    const [text, foot, all] = (await made.evaluate((e) => [e.querySelector('.about > span')!, e.querySelector('footer')!, e].map((x) => x.getBoundingClientRect().toJSON()))) as [DOMRect, DOMRect, DOMRect];
    if (text.height < 3 * foot.height || foot.height > all.height / 5 || text.y + text.height > foot.y) throw new Error(`text ${text.height}, below it ${foot.height}, of ${all.height}`);
    await fit();
    if (overlaps(await frames()).length) throw new Error(overlaps(await frames()).join());
    await shot('tasks-1-new');
    return names('shop') === 'General,Refund total is off by a cent,Ship version 2.4,Write the release notes';
  });
  await check('tasks: the description is editable and stays separate from the first agent’s prompt', async () => {
    const made = head('Write the release notes');
    await made.getByRole('button', { name: 'New agent on Write the release notes' }).click();
    const context = dialog.getByRole('region', { name: 'Task context' }), prompt = dialog.getByLabel('What should it do?');
    await seen(context.getByText(about));
    if (await prompt.inputValue()) throw new Error('The description became a prompt');
    await prompt.fill('Draft an outline');
    await dialog.getByLabel(/^Task optional/).fill('Another task');
    await gone(context);
    if (await prompt.inputValue() !== 'Draft an outline') throw new Error('Changing tasks replaced the prompt');
    await page.keyboard.press('Escape');
    await gone(dialog);
    await made.getByText(about).click();
    await dialog.getByLabel('Description').fill('');
    await dialog.getByRole('button', { name: 'Save' }).click();
    await gone(dialog);
    await shot('tasks-1-undescribed');
    await made.getByRole('button', { name: 'Add description' }).click();
    await dialog.getByLabel('Description').fill(about);
    await dialog.getByRole('button', { name: 'Save' }).click();
    await gone(dialog);
    await seen(made.getByText(about));
    return demo.hub.tasks.get('shop\nWrite the release notes')!.about === about;
  });
  await check('tasks: an agent is dragged into one, and the one that takes it lights up', async () => {
    const room = middle((await frames())['Write the release notes']!);
    await drag(middle((await boxes())['Run the full test suite']!), room, async () => { await page.locator('.react-flow__node.frame.over').waitFor(); await shot('tasks-2-drag'); });
    await seen(head('Write the release notes'));
    if (task(keys.working) !== 'Write the release notes') throw new Error(`it is on “${task(keys.working)}”`);
    await gone(page.locator('.react-flow__node.frame.over'));
    return (await within('Write the release notes')) === 'Run the full test suite';
  });
  await check('tasks: several agents share one, and one can be dragged out again', async () => {
    await drag(middle((await boxes())['Find the refund rounding bug']!), middle((await boxes())['Release the shop package']!));
    await page.waitForTimeout(200);
    if ((await within('Ship version 2.4')) !== 'Find the refund rounding bug,Release the shop package') throw new Error(await within('Ship version 2.4'));
    if (overlaps(await frames()).length || overlaps(await boxes()).length) throw new Error('something overlaps');
    await seen(head('Refund total is off by a cent').getByText('New agent'));
    await fit();
    await shot('tasks-3-shared');
    const space = (await board.boundingBox())!;
    await page.mouse.move(space.x + space.width - 20, space.y + space.height / 2);
    await page.mouse.wheel(0, 260);
    await page.waitForTimeout(400);
    await drag(middle((await boxes())['Find the refund rounding bug']!), { x: space.x + space.width / 2, y: Math.max(...Object.values(await frames()).map((f) => f[1]! + f[3]!)) + 130 });
    if (task(keys.finished) !== 'General') throw new Error(`it is on “${task(keys.finished)}”`);
    // The task for all that has no other: always there, and nothing can wait for the whole of it.
    if (await agents.getByRole('button', { name: 'Plan what comes after General' }).count()) throw new Error('something could wait for itself');
    if (!(await within('General')).includes('Find the refund rounding bug')) throw new Error(await within('General'));
    await head('General').getByRole('button', { name: 'Edit the task General' }).click();
    await seen(dialog.getByText('so it cannot be removed', { exact: false }));
    if (await dialog.getByRole('button', { name: 'Remove task' }).count()) throw new Error('it could be removed');
    await page.waitForTimeout(350);
    await shot('tasks-3-general');
    await page.keyboard.press('Escape');
    await gone(dialog);
    await fit();
    return (await within('Ship version 2.4')) === 'Release the shop package' && overlaps(await frames()).length === 0;
  });
  await check('tasks: a task moves with its agents, and stays there after a reload', async () => {
    await fit();
    const at = (await frames())['Ship version 2.4']!, before = await boxes();
    const x = at[0]! + 60, y = at[1]! + 20;
    await drag({ x, y }, { x: x - 90, y: y - 60 });
    const now = (await frames())['Ship version 2.4']!, cards = await boxes();
    if (now[0] === at[0] && now[1] === at[1]) throw new Error('it did not move');
    if (cards['Release the shop package']![0] === before['Release the shop package']![0]) throw new Error('its agent stayed behind');
    const saved = JSON.stringify([...demo.hub.layout.values()]);
    await page.reload();
    await seen(head('Ship version 2.4'));
    await page.waitForTimeout(300);
    return JSON.stringify([...demo.hub.layout.values()]) === saved && (await within('Ship version 2.4')) === 'Release the shop package';
  });
  await check('tasks: renaming and choosing its agents in one place', async () => {
    await agents.getByRole('button', { name: 'Edit the task Ship version 2.4' }).click();
    await dialog.getByLabel('Task title').fill('Ship version 2.5');
    await dialog.getByRole('checkbox', { name: /Find the refund/ }).check();
    await shot('tasks-4-edit');
    await dialog.getByRole('button', { name: 'Save' }).click();
    await gone(dialog);
    await seen(head('Ship version 2.5'));
    return task(keys.permission) === 'Ship version 2.5' && task(keys.finished) === 'Ship version 2.5' && !names('shop').includes('2.4');
  });
  await check('tasks: an agent is added to one from its card', async () => {
    await agents.getByRole('button', { name: 'New agent on Ship version 2.5' }).click();
    await dialog.getByLabel('What should it do?').fill('say The version number is set.');
    await dialog.getByText('Name and permissions').click();
    await dialog.getByLabel('Name').fill('Set the version');
    if (!(await dialog.getByLabel(/^As in .* itself/).isChecked())) throw new Error('it should ask what it asks in its own app');
    await shot('tasks-5-add');
    await dialog.getByRole('button', { name: 'Launch' }).click();
    await seen(panel.getByText('The version number is set.', { exact: true }));
    const made = [...demo.hub.sessions.values()].find((s) => s.name === 'Set the version')!;
    await page.keyboard.press('Escape');
    await gone(panel);
    return made.project === 'shop' && made.task === 'Ship version 2.5';
  });
  await check('tasks: one message reaches everyone on it', async () => {
    await agents.getByRole('button', { name: 'Write to everyone on Ship version 2.5' }).click();
    await dock.getByRole('button', { name: 'To: Everyone on Ship version 2.5' }).waitFor();
    await dock.getByRole('textbox').fill('say Noted');
    await dock.getByRole('textbox').press('Enter');
    await seen(dock.getByText(/^Sent to/));
    return demo.hub.sessions.get(keys.finished)!.said === 'Noted' && demo.hub.sessions.get(keys.working)!.said !== 'Noted';
  });
  await check('tasks: the list and all projects show the same tasks', async () => {
    const box = (name: string) => agents.getByRole('region', { name: `Task ${name}` });
    await view('List');
    await seen(box('Ship version 2.5').getByText('Set the version'));
    await seen(box('Refund total is off by a cent').getByText('New agent'));
    await shot('tasks-6-list');
    await show();
    await seen(box('Ship version 2.5').getByText('Set the version'));
    // Only what is worked on: this page is for the whole picture.
    await show('shop');
    await view('Canvas');
  });
  await check('tasks: the same name in another project is another task', async () => {
    await show('website');
    await page.getByRole('button', { name: 'New task' }).click();
    await dialog.getByLabel('Task title').fill('Ship version 2.5');
    if (await dialog.getByRole('checkbox').count()) throw new Error('creation must not offer agents');
    await dialog.getByRole('button', { name: 'Create task' }).click();
    await gone(dialog);
    await seen(head('Ship version 2.5'));
    await agents.getByRole('button', { name: 'Edit the task Ship version 2.5' }).click();
    await dialog.getByRole('checkbox', { name: /Compress images/ }).check();
    await dialog.getByRole('button', { name: 'Save' }).click();
    await gone(dialog);
    const here = await within('Ship version 2.5');
    await show('shop');
    await seen(head('Ship version 2.5'));
    if (here !== 'Compress images') throw new Error(here);
    return (await within('Ship version 2.5')) === 'Find the refund rounding bug,Release the shop package,Set the version';
  });
  await check('tasks: when it is done it leaves the canvas with its agents; removing one keeps them', async () => {
    await agents.getByRole('button', { name: 'Edit the task Write the release notes' }).click();
    await seen(dialog.getByText('Still at work: Run the full test suite.', { exact: false }));
    await dialog.getByRole('button', { name: 'Mark as done' }).click();
    await gone(dialog);
    await page.waitForTimeout(200);
    if (!(await node('Run the full test suite').count())) throw new Error('an agent at work went out of sight');
    await demo.hub.interrupt(keys.working);
    await gone(head('Write the release notes'));
    if (demo.hub.sessions.get(keys.working)!.taskState !== 'done') return false;
    await filter('Done');
    await seen(node('Run the full test suite'));
    await filter('All');
    await agents.getByRole('button', { name: 'Edit the task Ship version 2.5' }).click();
    await dialog.getByRole('button', { name: 'Remove task' }).click();
    await gone(head('Ship version 2.5'));
    await seen(node('Release the shop package'));
    return task(keys.permission) === 'General' && names('website') === 'General,Ship version 2.5';
  });
  await check('a folder that is new becomes a project of its own', async () => {
    const dir = path.join(folder, 'mobile-app');
    fs.mkdirSync(dir);
    await show();
    await newAgent.click();
    await dialog.getByLabel('Folder', { exact: true }).fill(dir);
    await dialog.getByLabel('What should it do?').fill('say hello');
    await dialog.getByRole('button', { name: 'Launch' }).click();
    await panel.waitFor();
    await projects.getByRole('button', { name: 'mobile-app', exact: true }).waitFor();
    await page.waitForTimeout(200);
    return [...demo.hub.sessions.values()].some((s) => s.project === 'mobile-app' && s.cwd === dir);
  });

  // --- the width of the right panel ---
  const handle = page.getByRole('separator', { name: 'Width of this panel' }), width = async () => Math.round((await panel.boundingBox())!.width);
  const pull = async (by: number) => { const h = (await handle.boundingBox())!, x = h.x + h.width / 2, y = h.y + 200; await drag({ x, y }, { x: x - by, y }); };
  await check('the right panel is dragged wider and narrower, and stays so after a reload', async () => {
    await show('shop');
    await fit();
    await node('Release the shop package').locator('.card').click();
    await panel.waitFor();
    const start = await width();
    await pull(-120);
    const small = await width();
    if (Math.abs(start - 120 - small) > 2) throw new Error(`${start} to ${small}`);
    await page.reload();
    await panel.waitFor();
    if ((await width()) !== small) throw new Error(`${await width()} after a reload`);
    await pull(2000);
    const large = await width();
    await shot('tasks-7-wide');
    if ((await agents.boundingBox())!.width < 299) throw new Error('nothing is left of the canvas');
    await pull(-2000);
    if (large <= start || (await width()) !== 360) throw new Error(`${large}, then ${await width()}`);
  });
  await check('changes keep a width of their own, the keys work too, and a double-click resets it', async () => {
    await panel.getByRole('button', { name: 'Changes', exact: true }).click();
    await page.waitForTimeout(150);
    const own = await width();
    if (own <= 360) throw new Error(`${own} for changes`);
    await panel.getByRole('button', { name: 'Conversation', exact: true }).click();
    await handle.focus();
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowLeft');
    if ((await width()) !== 360 + 64) throw new Error(`${await width()} with the keys`);
    await handle.dblclick();
    await page.waitForTimeout(150);
    if ((await width()) <= 440 - 1) throw new Error(`${await width()} after the reset`);
    await page.keyboard.press('Escape');
    await gone(panel);
  });

  await check('How it works explains the ideas, and leads to the keys and signs, which are not in it', async () => {
    await more('How it works');
    for (const t of ['Projects', 'Tasks', 'Agents', 'Starting later:', 'An orchestrator']) await seen(dialog.getByText(t, { exact: true }));
    await seen(dialog.getByText('Terminals of other agents,', { exact: true }));
    await seen(dialog.getByText('npm run doctor', { exact: true }));
    const signs = ['Waits for you', 'Working', 'Finished', 'Failed', 'Idle'];
    if (await dialog.locator('kbd, .states').count()) throw new Error('keys or signs are in it');
    await shot('tasks-8-guide');
    const lines = () => dialog.locator('li').allTextContents(), ideas = await lines();
    await dialog.getByRole('button', { name: 'Keys and signs' }).click();
    for (const t of signs) await seen(dialog.getByText(t, { exact: true }));
    await seen(dialog.getByText('⌘K', { exact: true }));
    if ((await lines()).some((l) => ideas.includes(l))) throw new Error('something stands in both');
    await shot('tasks-9-signs');
    await page.keyboard.press('Escape');
    await gone(dialog);
  });
  await check('agents that start later: a shared goal, what follows what, and progress across views', async () => {
    await show('mobile-app');
    const before = demo.hub.sessions.size;
    await page.getByRole('button', { name: 'New task' }).click();
    await dialog.getByLabel('Task title').fill('Guest checkout');
    await dialog.getByLabel('Description').fill('Let customers order without an account.');
    await dialog.getByRole('button', { name: 'Create task' }).click();
    await gone(dialog);
    const add = async (title: string, about: string, after?: string) => {
      await agents.getByRole('button', { name: 'New agent on Guest checkout' }).click();
      await seen(dialog.getByRole('region', { name: 'Task context' }).getByText(/without an account/));
      await dialog.getByRole('button', { name: 'Later', exact: true }).click();
      await dialog.getByLabel('Name').fill(title);
      if (await dialog.getByLabel('What should it do?').inputValue()) throw new Error('the goal of the task became a prompt');
      await dialog.getByLabel('What should it do?').fill(about);
      if (after) {
        await dialog.getByRole('button', { name: 'After others' }).click();
        await dialog.getByLabel('Wait for').selectOption({ label: after });
      }
      await dialog.getByRole('button', { name: 'Plan it' }).click();
      await gone(dialog);
      await seen(agents.getByRole('article', { name: title }));
    };
    await add('Design the form', 'say It asks for the email and the address.');
    await add('Build checkout', 'hang', 'Design the form');
    await fit();
    await board.locator('.react-flow__edge-path.then').waitFor({ state: 'attached' });
    await seen(board.getByText(/^Waits for [A-Z\d]+-\d+/));
    await shot('tasks-9-graph');
    if (demo.hub.sessions.size !== before) throw new Error('something started');
    await page.getByRole('button', { name: 'Kanban' }).click();
    const lane = agents.getByRole('region', { name: 'Task Guest checkout' }), at = (column: string, title: string) => lane.getByRole('region', { name: column }).getByRole('article', { name: title });
    await seen(at('To do', 'Build checkout'));
    await at('To do', 'Design the form').getByRole('button', { name: /^Start/ }).click();
    await seen(at('In review', 'Design the form'));
    await seen(at('In progress', 'Build checkout'));
    await at('In review', 'Design the form').getByRole('button', { name: 'Mark Design the form as done' }).click();
    await seen(at('Done', 'Design the form'));
    await add('Test guest orders', 'say Receipts arrive.', 'Build checkout');
    await shot('tasks-10-kanban');
    await page.reload();
    await seen(at('In progress', 'Build checkout'));
    await view('List');
    await seen(lane.getByText(/^Waits for /));
    await seen(lane.getByLabel('1 of 3 done'));
  });
  await check('launching sends only the explicit prompt, and leaving it blank starts an idle agent', async () => {
    const lane = agents.getByRole('region', { name: 'Task Guest checkout' }), before = new Set(demo.hub.sessions.keys());
    const start = async (prompt: string) => {
      await lane.getByRole('button', { name: 'New agent on Guest checkout' }).click();
      if (prompt) await dialog.getByLabel('What should it do?').fill(prompt);
      await dialog.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished.then(() => undefined))));
      await shot('tasks-launch-context');
      await dialog.getByRole('button', { name: 'Launch' }).click();
      await seen(panel);
      await page.keyboard.press('Escape');
      await gone(panel);
    };
    await start('say Review the form only.');
    await start('');
    const [first, second] = [...demo.hub.sessions.values()].filter((s) => !before.has(s.key));
    return first!.prompt === 'say Review the form only.' && !second!.prompt && second!.execution === 'idle';
  });
  await check('an agent adds a plan to the open board and the user can disable planning', async () => {
    await show('mobile-app');
    await demo.hub.launch('claude', { cwd: path.join(folder, 'mobile-app'), name: 'Planner', prompt: 'hang' });
    const agent = await Client.connect({ port: demo.server.port, token: demo.claude.given!.tools!.env.ACC_TICKET! });
    try {
      const { task } = await agent.call('create_task', { task: 'Order receipts', description: 'Email a receipt for every order.' });
      const { id } = await agent.call('create_subtask', { task, title: 'Write the template', description: 'say The template is written.' });
      await agent.call('create_subtask', { task, title: 'Send a sample', description: 'say Sent', blocked_by: [id], starts: 'ask_user' });
      const lane = agents.getByRole('region', { name: 'Task Order receipts' });
      await seen(lane.getByText(/^Waits for [A-Z\d]+-\d+/));
      await lane.getByRole('button', { name: 'Start: Write the template' }).click();
      await seen(lane.getByRole('article', { name: 'Send a sample' }).getByText('Waits for you: to start'));
      await seen(lane.getByLabel('0 of 2 done'));
      await more('Settings');
      await dialog.getByRole('switch', { name: 'Agents can plan tasks' }).click();
      await page.waitForFunction(() => !document.querySelector('dialog input[role="switch"]:disabled'));
      await page.keyboard.press('Escape');
      await gone(dialog);
      return !demo.hub.settings.planTasks && demo.hub.settings.handOver;
    } finally {
      agent.close();
    }
  });
  await quiet();
} finally {
  await end();
}
