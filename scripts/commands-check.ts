// Slash commands and what is left of each plan, in real Chrome with scripted agents.
import { openDemo } from './chrome.ts';

const ui = await openDemo(), { demo, keys, page, panel, dock, card, seen, gone, signIn, check, quiet, end } = ui;
/** Once the list has faded in. */
const shot = async (name: string) => { await page.waitForTimeout(250); await ui.shot(name); };
const session = (key: string) => demo.hub.sessions.get(key)!, limits = page.getByRole('region', { name: 'Limits' }), list = page.getByRole('listbox', { name: 'Commands' }), option = (name: string) => list.getByRole('option').filter({ hasText: name });
const chosen = () => list.getByRole('option', { selected: true }).locator('b').textContent();

try {
  await signIn();
  await check('what is left of each plan, by the limit that ends first, with its name', async () => {
    const line = (name: string) => limits.getByRole('listitem').filter({ hasText: name });
    await seen(line('Claude').first().getByText('Week 38% left', { exact: true }));
    await seen(line('Codex').getByText('Week 6% left', { exact: true }));
    await seen(line('Claude (account2)').getByText(/^used up until \d/));
    if ((await limits.locator('.meter.low').count()) !== 2 || (await limits.locator('.much.none').count()) !== 1) throw new Error('only the two that are nearly or fully used up stand out');
  });
  await shot('limits-1-short');
  await check('when that one is full again, the next one takes its place under its own name', async () => {
    const before = demo.hub.limits.usage.get('claude')!, claude = limits.getByRole('listitem').filter({ hasText: 'Claude' }).first(), week = { name: 'Week', used: 10 };
    demo.hub.limits.heard('claude', { limits: [{ name: '5 hours', used: 72 }, week], at: Date.now() });
    await seen(claude.getByText('5 hours 28% left', { exact: true }));
    demo.hub.limits.heard('claude', { limits: [{ name: '5 hours', used: 0 }, week], at: Date.now() });
    await seen(claude.getByText('Week 90% left', { exact: true }));
    demo.hub.limits.heard('claude', before);
    await seen(claude.getByText('Week 38% left', { exact: true }));
  });
  await check('opened, it shows every limit and when it is full again', async () => {
    await limits.getByRole('button', { name: 'Limits', exact: true }).click();
    await seen(limits.getByText(/^59% left, resets \d/));
    await seen(limits.getByText('Opus, week'));
    await seen(limits.getByText('Max', { exact: true }));
  });
  await shot('limits-2-open');
  await check('it follows by itself, and can be asked for', async () => {
    demo.claude.plan = { plan: 'max', limits: [{ name: '5 hours', used: 72.6 }] };
    await limits.getByRole('button', { name: 'Check the limits now' }).click();
    await seen(limits.getByText('27% left'));
    demo.hub.limits.heard('claude', { limits: [{ name: '5 hours', used: 80 }], at: Date.now() });
    await seen(limits.getByText('20% left'));
    demo.claude.plan = 'Not signed in';
    await limits.getByRole('button', { name: 'Check the limits now' }).click();
    await seen(limits.getByText(/Could not be read now: Not signed in/));
    await seen(limits.getByText('20% left'));
  });
  await check('it is remembered whether it was open', async () => {
    await page.reload();
    await seen(limits.getByText(/Could not be read/));
    await limits.getByRole('button', { name: 'Limits', exact: true }).click();
    await gone(limits.getByText(/Could not be read/));
  });

  await card('Find the refund rounding bug').click();
  const prompt = panel.getByLabel('Prompt');
  await check('/ shows what the agent understands, and the keys choose', async () => {
    await prompt.fill('/');
    await seen(option('/compact'));
    if ((await list.getByRole('option').count()) !== 3) throw new Error(await list.innerText());
    await prompt.press('ArrowDown');
    if ((await chosen()) !== '/usage') throw new Error(`chosen: ${await chosen()}`);
    await prompt.press('ArrowUp');
    await prompt.press('ArrowUp');
    return (await chosen()) === '/review';
  });
  await shot('commands-1-panel');
  await check('Enter completes the name, and only then sends it', async () => {
    const before = session(keys.finished);
    await prompt.fill('/us');
    await seen(option('/usage'));
    await prompt.press('Enter');
    if ((await prompt.inputValue()) !== '/usage ') throw new Error(await prompt.inputValue());
    await gone(list);
    await prompt.press('Enter');
    await seen(panel.getByRole('log').getByText('80% left.'));
    // It was no work, so the agent stands where it stood.
    const after = session(keys.finished);
    return after.said === before.said && after.lastTurn!.endedAt === before.lastTurn!.endedAt;
  });
  await check('a name that is typed in full is sent at once', async () => {
    await prompt.fill('/usage');
    await seen(option('/usage'));
    await prompt.press('Enter');
    await page.waitForFunction(() => document.querySelectorAll('.message.user').length >= 3 && !document.querySelector<HTMLTextAreaElement>('.composer textarea')!.value);
  });
  await check('Escape closes the list and nothing else', async () => {
    await prompt.fill('/re');
    await seen(list);
    await prompt.press('Escape');
    await gone(list);
    if ((await prompt.inputValue()) !== '/re') return false;
    await prompt.pressSequentially('v');
    if (await list.isVisible()) return false;
    await prompt.fill('');
    await prompt.fill('/');
    await seen(list);
    await prompt.fill('look into /etc');
    await gone(list);
    return panel.isVisible();
  });
  await check('a click chooses, and the field keeps the cursor', async () => {
    await prompt.fill('/rev');
    await option('/review').click();
    await page.keyboard.type('the tests');
    if ((await prompt.inputValue()) !== '/review the tests') throw new Error(await prompt.inputValue());
  });
  await check('the choice of an agent says what is left', async () => {
    const who = panel.getByLabel('Continue with');
    const all = await who.locator('option').allTextContents();
    if (!/^Claude · 5 hours: 20% left$/.test(all[0]!) || !all.includes('Codex · Week: 6% left') || !/^Claude \(account2\) · used up until/.test(all.at(-1)!)) throw new Error(all.join(' | '));
  });
  await check('for another account it offers what that one understands, for another kind nothing', async () => {
    await prompt.fill('/');
    await panel.getByLabel('Continue with').selectOption('claude-account2');
    await seen(list);
    await panel.getByLabel('Continue with').selectOption('codex');
    await gone(list);
    await prompt.fill('');
  });
  await page.keyboard.press('Escape');
  await check('an agent whose plan is used up says until when', async () => {
    await card('Compress images').click();
    await seen(panel.getByText(/^The plan of Claude \(account2\) is used up until .* Another agent can go on\.$/));
    await shot('limits-3-used-up');
    await panel.getByRole('button', { name: 'Close the conversation' }).click();
  });

  await check('the bar at the bottom offers them for one agent, with $ for skills, but not for several', async () => {
    const field = dock.getByLabel('Message', { exact: true });
    await dock.getByRole('button', { name: /^To: / }).click();
    await dock.getByRole('button', { name: 'Format the landing page' }).click();
    await field.fill('Describe it with $rel');
    await seen(option('$release-notes'));
    await shot('commands-2-bar');
    await field.press('Tab');
    if ((await field.inputValue()) !== 'Describe it with $release-notes ') throw new Error(await field.inputValue());
    await dock.getByRole('button', { name: /^To: / }).click();
    await dock.getByRole('button', { name: 'Everyone', exact: true }).click();
    await field.fill('/');
    await page.waitForTimeout(150);
    if (await list.isVisible()) return false;
    await field.fill('');
  });
  await check('a new agent can begin with a command, and each choice says what is left', async () => {
    await page.getByRole('button', { name: 'New agent' }).click();
    const d = page.getByRole('dialog');
    await seen(d.getByText('Week: 6% left', { exact: true }));
    await d.getByRole('radio', { name: 'Codex', exact: true }).check();
    await d.getByRole('button', { name: 'shop', exact: true }).click();
    await d.getByLabel('What should it do?').fill('/rev');
    await seen(option('/review'));
    await shot('commands-3-new');
    await page.keyboard.press('Escape');
    await gone(list);
    if (!(await d.isVisible())) throw new Error('the dialog closed with the list');
    await page.keyboard.press('Escape');
    await gone(d);
  });
  await check('dark', async () => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await limits.getByRole('button', { name: 'Limits', exact: true }).click();
    await card('Find the refund rounding bug').click();
    await prompt.fill('/');
    await seen(list);
    await shot('commands-4-dark');
  });
  await check('a phone shows both, too', async () => {
    const p = await ui.phone(), box = p.getByRole('region', { name: 'Limits' });
    await seen(box.getByText('Week 6% left', { exact: true }));
    await box.scrollIntoViewIfNeeded();
    if (process.argv.includes('--shots')) await p.screenshot({ path: `${process.argv[process.argv.indexOf('--shots') + 1]}/limits-4-phone.png` });
    await p.getByRole('region', { name: 'Agents' }).getByRole('button').filter({ hasText: 'Find the refund rounding bug' }).click();
    await p.getByLabel('Prompt').fill('/');
    await p.getByRole('listbox', { name: 'Commands' }).waitFor();
    await p.waitForTimeout(250);
    if (process.argv.includes('--shots')) await p.screenshot({ path: `${process.argv[process.argv.indexOf('--shots') + 1]}/commands-5-phone.png` });
    await p.getByRole('option').filter({ hasText: '/usage' }).tap();
    return (await p.getByLabel('Prompt').inputValue()) === '/usage ';
  });
  await quiet();
} finally {
  await end();
}
