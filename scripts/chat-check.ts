// Drives the conversation about a project, the codes and the shape of the cards in
// real Chrome with scripted agents. `--shots <folder>` keeps screenshots.
import path from 'node:path';
import { canvas, overlaps } from './canvas.ts';
import { openDemo } from './chrome.ts';

const { folder, demo, keys, page, agents, panel, inbox, card, seen, gone, shot, signIn, show, tab, view, dock, check, quiet, phone, end } = await openDemo();
const { board, node, boxes, plans, fit } = canvas(page), { hub } = demo, shop = path.join(folder, 'shop');
const talk = page.getByRole('region', { name: 'About shop' }), message = dock.getByRole('textbox'), to = dock.getByRole('button', { name: /^To: / });
const chats = () => [...hub.sessions.values()].filter((s) => s.chat);

try {
  await signIn();
  await seen(card('Release the shop'));

  // --- codes ---
  await check('codes: subtasks and agents share the numbers of their task, and the board has its own', async () => {
    hub.addTask('shop', 'Rework the checkout', { about: 'Guests can order without an account' });
    const write = (name: string, prompt: string, after: string[] = []) => hub.chain.plan({ adapter: 'claude', cwd: shop, task: 'Rework the checkout', name, prompt, after, starts: 'ok' });
    const form = write('Design the delivery form', 'say The form is drawn.');
    write('Connect the payment provider', 'Cards first.', [form]);
    const on = (prompt: string) => hub.launch('claude', { cwd: shop, prompt, task: 'Rework the checkout' });
    const made = [await hub.chain.start(form), await on('say I checked it.'), await on('say The texts are listed.')];
    const codes = made.map((k) => hub.codeOf(hub.sessions.get(k)!));
    if (codes.join() !== 'RTC-01,RTC-03,RTC-04') throw new Error(codes.join());
    await show('shop');
    for (const c of codes) await seen(board.locator('.react-flow__node-card').getByText(c, { exact: true }));
    await seen(node('Run the full test suite').getByText('TEST-1', { exact: true }));
    await seen(board.getByText('RTC-02', { exact: true }));
  });
  await check('codes: one finds an agent by its code', async () => {
    await page.getByLabel('Search agents and tasks').fill('rtc-03');
    await page.waitForTimeout(300);
    const left = await board.locator('.react-flow__node-card').count();
    await page.getByLabel('Search agents and tasks').fill('');
    if (left !== 1) throw new Error(`${left} cards`);
  });

  // --- the shape of a card ---
  await check('cards: wider than high, all of one size, with nothing cut off or on top of another', async () => {
    const key = await hub.launch('claude', { cwd: shop, prompt: 'plan *Read the old form | *Draw the new one | Write the component for the address | Test it' });
    hub.setBrief(key, { madeAt: Date.now() + 1e6, by: 'Claude Haiku', body: { title: 'Rebuild the delivery form for guests', goal: 'Rebuild the delivery form so that guests can order without making an account first', progress: 'The new form is drawn; the component for the address is being written, with a check of the post code.', next: '', stage: 'building', of: { prompt: hub.sessions.get(key)!.prompt, said: '', busy: true } } });
    hub.edit(key, { name: '' }); // then its summary names it
    await seen(node('Rebuild the delivery form for guests'));
    await fit();
    const sizes = await board.locator('.react-flow__node-card').evaluateAll((all) => [...new Set(all.map((e) => `${(e as HTMLElement).offsetWidth}x${(e as HTMLElement).offsetHeight}`))]);
    if (sizes.join() !== '336x176') throw new Error(sizes.join());
    const full = await board.locator('.card').evaluateAll((all) => all.filter((c) => c.scrollHeight > c.clientHeight + 1 || c.scrollWidth > c.clientWidth + 1).map((c) => c.textContent!.slice(0, 40)));
    if (full.length) throw new Error(`too full: ${full}`);
    const over = overlaps({ ...await boxes(), ...await plans() });
    if (over.length) throw new Error(over.join());
    await shot('chat-1-cards');
  });

  // --- talking to a project ---
  await check('chat: the message bar is about the project in view, and proposes what to ask', async () => {
    await dock.getByRole('button', { name: 'To: shop' }).waitFor();
    await message.click();
    await seen(talk.getByRole('button', { name: 'What is happening right now?' }));
    await shot('chat-2-starters');
  });
  await check('chat: it answers above the bar, and is no card', async () => {
    const before = await board.locator('.react-flow__node-card').count();
    await message.fill('say **Two agents** are working.');
    await message.press('Enter');
    await seen(talk.getByText('Two agents', { exact: true }));
    await message.fill('say One waits for you.');
    await message.press('Enter');
    await seen(talk.getByText('One waits for you.', { exact: true }));
    await shot('chat-3-answer');
    if (chats().length !== 1 || chats()[0]!.directs !== 'shop') throw new Error(`${chats().length} conversations`);
    if (await board.locator('.react-flow__node-card').count() !== before) throw new Error('it became a card');
    await view('List');
    if (await card('One waits for you.').count()) throw new Error('it is in the list');
    await view('Canvas');
    return !chats()[0]!.name.includes('Orchestrator');
  });
  await check('chat: another model answers from the next message on', async () => {
    const answers = dock.getByRole('button', { name: /^Answers: / }), menu = dock.locator('.engine-menu'), models = menu.getByRole('region', { name: 'Model' });
    await answers.click();
    await seen(models.getByRole('button', { name: 'Opus 5.6', pressed: true }));
    if (await models.getByRole('button', { name: 'Opus 5.5' }).isVisible()) throw new Error('earlier models take up room');
    await page.waitForTimeout(250);
    await shot('chat-3-models');
    await models.getByRole('button', { name: 'Haiku 5.5' }).click();
    await gone(menu);
    if (chats()[0]!.model !== 'claude-opus-5-6') throw new Error('it changed before a message was sent');
    await message.fill('say In short: fine.');
    await message.press('Enter');
    await seen(talk.getByText('In short: fine.', { exact: true }));
    await dock.getByRole('button', { name: 'Answers: Claude, Haiku 5.5' }).waitFor();
    if (chats()[0]!.model !== 'claude-haiku-5-5') throw new Error(chats()[0]!.model);
  });
  await check('chat: another agent goes on with it, and a list that is open closes with Escape alone', async () => {
    await dock.getByRole('button', { name: /^Answers: / }).click();
    await dock.locator('.engine-menu').getByRole('button', { name: /^Codex/ }).click();
    await seen(dock.locator('.engine-menu').getByText('It gets the conversation as text', { exact: false }));
    await dock.locator('.engine-menu').getByRole('button', { name: 'GPT-6-Luna' }).waitFor();
    await shot('chat-3-agents');
    await page.keyboard.press('Escape');
    await gone(dock.locator('.engine-menu'));
    await seen(talk);
    await message.fill('say Codex here.');
    await message.press('Enter');
    await seen(talk.getByText('Codex here.', { exact: true }));
    const [c] = chats();
    if (chats().length !== 1 || c!.adapterId !== 'codex' || !c!.chat) throw new Error(`${chats().length}, ${c!.adapterId}`);
  });
  await check('chat: writing a file asks there, and nowhere else', async () => {
    await message.fill('edit reports/status.md');
    // The answer can be there a moment before the bar has heard that its prompt was taken, and until then it sends nothing.
    await dock.getByRole('button', { name: 'Send', exact: true }).click({ trial: true });
    await message.press('Enter');
    const allow = talk.getByRole('button', { name: 'Allow once' });
    await seen(allow);
    await shot('chat-4-permission');
    await allow.click();
    await gone(allow);
    return chats()[0]!.requests.length === 0;
  });
  await check('chat: folded, it is out of the way, and says when it has answered', async () => {
    await talk.getByRole('button', { name: 'Hide the conversation' }).click();
    await gone(talk);
    await hub.send(chats()[0]!.key, 'say The tests are green.');
    await seen(dock.locator('.writer-note').getByText('The tests are green.'));
    await page.getByRole('button', { name: 'Show the conversation' }).click();
    await seen(talk);
    await page.keyboard.press('Escape');
    await gone(talk);
    if (await dock.locator('.writer-note').getByText('The tests are green.').count()) throw new Error('it is still announced');
  });
  await check('chat: it opens at the side, with what it changed', async () => {
    await page.getByRole('button', { name: 'Show the conversation' }).click();
    await talk.getByRole('button', { name: 'Open at the side' }).click();
    await seen(panel.getByText('One waits for you.', { exact: true }));
    await gone(talk);
    await page.keyboard.press('Escape');
    await gone(panel);
  });
  await check('chat: a new conversation begins empty, and another project has its own', async () => {
    await page.getByRole('button', { name: 'Show the conversation' }).click();
    await talk.getByRole('button', { name: 'New conversation' }).click();
    await seen(talk.getByRole('button', { name: 'What is happening right now?' }));
    await show('website');
    await dock.getByRole('button', { name: 'To: website' }).waitFor();
    await message.fill('say The images are smaller.');
    await message.press('Enter');
    await seen(page.getByRole('region', { name: 'About website' }).getByText('The images are smaller.', { exact: true }));
    if (chats().find((s) => s.directs === 'website')?.adapterId !== 'codex') throw new Error('it does not begin with the agent that was chosen last');
    return chats().some((s) => s.directs === 'website') && chats().filter((s) => s.directs === 'shop' && s.taskState !== 'done').length === 0;
  });
  await check('chat: from its card one still writes to an agent', async () => {
    await show('shop');
    await agents.getByRole('button', { name: 'Write to Find the refund rounding bug' }).click();
    // An agent stays itself, so there are only its models.
    await dock.getByRole('button', { name: /^Answers: Claude/ }).click();
    if (await dock.locator('.engine-menu').getByRole('region', { name: 'Agent' }).count()) throw new Error('its agent could be changed here');
    await dock.locator('.engine-menu').getByRole('button', { name: 'Sonnet 5.6' }).click();
    await message.fill('say Straight to the agent');
    await message.press('Enter');
    await seen(dock.getByText('Sent to Find the refund rounding bug'));
    if (hub.sessions.get(keys.finished)!.model !== 'claude-sonnet-5-6') throw new Error(hub.sessions.get(keys.finished)!.model);
    return hub.sessions.get(keys.finished)!.said === 'Straight to the agent';
  });
  await check('chat: on a phone it fits', async () => {
    const p = await phone();
    await show('website', p);
    await p.getByRole('button', { name: /^Write a message/ }).tap();
    await p.getByRole('button', { name: 'Show the conversation' }).tap();
    const box = p.getByRole('region', { name: 'About website' });
    await box.waitFor();
    await p.waitForTimeout(300);
    const at = (await box.boundingBox())!, wide = await p.evaluate(() => document.documentElement.scrollWidth > innerWidth);
    await shot('chat-5-phone', p);
    if (wide || at.x < 0 || at.x + at.width > 390 || at.y < 0) throw new Error(JSON.stringify(at));
    const cut = await box.locator('header').evaluate((h) => { const all = [...h.querySelectorAll('strong, .status, .by, button')].map((e) => e.getBoundingClientRect()).filter((r) => r.width); return all.some((a, i) => all.slice(i + 1).some((b) => a.x < b.right - 1 && b.x < a.right - 1 && a.y < b.bottom - 1 && b.y < a.bottom - 1)); });
    if (cut) throw new Error('parts of its head lie over each other');
  });
  await quiet();
} finally {
  await end();
}
