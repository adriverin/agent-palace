// How agents stand, at one look: every state in its own colour, sign and words, the same ones
// everywhere, and counts that show only those. `--shots <folder>` keeps screenshots.
import path from 'node:path';
import fs from 'node:fs';
import { openDemo } from './chrome.ts';

const ui = await openDemo();
const { demo, page, folder, projects, agents, seen, gone, shot, signIn, show, view, filter, check, quiet, end, phone } = ui;
const { hub, claude, codex, second } = demo, cwd = path.join(folder, 'studio');
fs.mkdirSync(cwd);
const id = (key: string) => key.slice(key.indexOf('/') + 1), two = (n: number) => String(n).padStart(2, '0');
const launch = (name: string, prompt: string, task = 'Upload the video', adapter = 'claude') => hub.launch(adapter, { cwd, project: 'studio', name, task, prompt });
const plan = (name: string, after: string[], o: object = {}) => hub.chain.plan({ adapter: 'codex', cwd, project: 'studio', task: 'Upload the video', name, prompt: `${name}, please.`, after, ...o });

const works = await launch('Cut the video', 'hang'); // UTV-01
const asks = await launch('Pick the music', 'run rm -rf old'); // 02
await launch('Write the title', 'ask'); // 03
const fails = await launch('Render in 4K', 'hang', 'Upload the video', 'codex'); // 04
codex.emit(id(fails), { kind: 'turn_ended', outcome: 'failed', error: 'The disk is full: 12 GB are missing.' });
codex.emit(id(fails), { kind: 'execution', execution: 'idle' });
const limited = await launch('Translate the subtitles', 'hang', 'Upload the video', 'claude-account2'); // 05
// From the demo's own numbers: worked out again a moment later, it can be the next minute.
if (!second.plan || typeof second.plan === 'string') throw new Error('The demo has no numbers for this account.');
const reset = new Date(second.plan.limits.find((l) => l.used === 100)!.resetsAt!), minute = two(reset.getMinutes());
second.emit(id(limited), { kind: 'turn_ended', outcome: 'failed', error: `You've hit your 5-hour limit · resets ${reset.getHours() % 12 || 12}:${minute}${reset.getHours() < 12 ? 'am' : 'pm'} (Europe/Zurich)` });
second.emit(id(limited), { kind: 'execution', execution: 'idle' });
await launch('Draw the thumbnail', 'say Three drafts are ready.'); // 06
const rests = await launch('Check the sound', 'say Fine.');
hub.edit(rests, { taskState: 'active' });
const closed = await launch('Find a slot', 'say Friday at six.');
hub.edit(closed, { taskState: 'active' });
await claude.release(id(closed));
hub.edit(await launch('Record the voice', 'say Recorded.'), { taskState: 'done' });
plan('Publish it', [works]);
plan('Tell the list', [asks]);
plan('Measure the first day', []);
const lead = await hub.launch('claude', { cwd, directs: 'studio', name: 'Producer', prompt: 'hang' });
hub.link(lead, works, 'lead');
claude.emit(id(lead), { kind: 'tool', name: 'x', toolId: 'w', summary: 'mcp__control_centre__wait_for_agents', status: 'started' });

const card = (name: string) => agents.getByRole('article', { name, exact: true }), says = (name: string, words: string | RegExp) => seen(card(name).locator('.status').getByText(words, { exact: typeof words === 'string' }));
const expected: [string, string, string | RegExp][] = [
  ['Cut the video', 'work', 'Working'], ['Pick the music', 'need', 'Waits for you: permission'], ['Write the title', 'need', 'Waits for you: an answer'], ['Render in 4K', 'fail', 'Failed'],
  ['Translate the subtitles', 'limit', new RegExp(`^Plan used up until \\d\\d:${minute}`)], ['Draw the thumbnail', 'good', 'Finished'], ['Check the sound', 'idle', 'Idle'], ['Find a slot', 'off', 'Not connected'],
  ['Publish it', 'wait', 'Waits for UTV-01'], ['Tell the list', 'wait', 'Waits for UTV-02, which waits for you'], ['Measure the first day', 'planned', 'Not started'],
];
const everywhere = async () => { for (const [name, , words] of expected) await says(name, words); };

try {
  await signIn();
  await show('studio');
  await check('on the canvas, each state has its own words', everywhere);
  await shot('states-1-canvas');
  await check('and its own colour and sign', async () => {
    const looks = await Promise.all(expected.map(async ([name, kind]) => card(name).locator('.avatar').first().evaluate((el, kind) => [el.classList.contains(kind), getComputedStyle(el).getPropertyValue('--tone'), el.querySelector('.mark')!.innerHTML] as const, kind)));
    if (!looks.every(([is]) => is)) throw new Error(JSON.stringify(looks.map(([is], n) => [expected[n]![0], is])));
    const kinds = new Map(expected.map(([, kind], n) => [kind, looks[n]!]));
    // Grey is for those of whom nobody expects anything.
    const colours = [...kinds].filter(([k]) => !['idle', 'off', 'planned'].includes(k)).map(([, l]) => l[1]);
    return new Set([...kinds.values()].map((l) => l[2])).size === kinds.size && new Set(colours).size === colours.length;
  });
  await check('an orchestrator says for whom it waits', async () => seen(card('Producer').getByText('Waits for UTV-01')));
  await check('and is violet, as no other card is', async () => {
    const colours = await page.evaluate(() => {
      const el = Object.assign(document.createElement('i'), { style: 'background: var(--lead-card)' });
      document.body.append(el);
      const violet = getComputedStyle(el).backgroundColor;
      el.remove();
      return [...document.querySelectorAll('.stage .tile')].filter((t) => getComputedStyle(t.querySelector('.card')!).backgroundColor === violet).map((t) => t.getAttribute('aria-label'));
    });
    if (colours.join() !== 'Producer') throw new Error(`violet: ${colours.join()}`);
  });
  await check('the reason of a failure stands on the card', async () => seen(card('Render in 4K').getByText('The disk is full: 12 GB are missing.')));
  const counts = (where: string) => page.getByRole('group', { name: `How it stands in ${where}` });
  await check('the project in the list on the left counts them, and a click shows only those', async () => {
    const inList = projects.getByRole('group', { name: 'How it stands in studio' });
    if ((await inList.getByRole('button').evaluateAll((all) => all.map((b) => b.getAttribute('aria-label')!.replace(' in studio', '')))).join(', ') !== '1 failed, 2 wait for you, 1 at the plan limit, 1 working, 2 wait for others, 1 finished') return false;
    await inList.getByRole('button', { name: /^2 wait for others/ }).click();
    await seen(card('Publish it'));
    await gone(card('Cut the video'));
    await shot('states-2-filtered');
    await filter('All');
    await seen(card('Cut the video'));
  });
  await view('List');
  await check('in the list the words are the same, and a task counts, too', async () => {
    await everywhere();
    await counts('Upload the video').getByRole('button', { name: /^1 failed/ }).click();
    await seen(card('Render in 4K'));
    await gone(card('Cut the video'));
  });
  await check('what is filtered is still so after a reload', async () => {
    await page.reload();
    await seen(card('Render in 4K'));
    if (await card('Cut the video').count()) return false;
    await counts('Upload the video').getByRole('button', { name: /^1 failed/ }).click();
    await seen(card('Cut the video'));
  });
  await shot('states-3-list');
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot('states-3-list-dark');
  await view('Canvas');
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await shot('states-1-canvas-dark');
  await show();
  await shot('states-4-overview-dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await shot('states-4-overview');
  await check('on a phone, too', async () => {
    const p = await phone();
    await show('studio', p);
    for (const [name, , words] of expected) await seen(p.getByRole('article', { name, exact: true }).locator('.status').getByText(words, { exact: typeof words === 'string' }));
    await shot('states-5-phone', p);
    // Another project is seen from its beginning, however far down one was.
    const top = p.getByRole('main');
    await top.evaluate((e) => { e.scrollTop = e.scrollHeight; });
    if (await top.evaluate((e) => e.scrollTop < 100)) throw new Error('there was nothing to scroll');
    await show('shop', p);
    const at = await top.evaluate((e) => e.scrollTop);
    if (at) throw new Error(`it is seen from ${at}`);
    await p.close();
  });
  await check('the notifications do not say that a failed agent waits for the user', async () => {
    const list = page.getByRole('region', { name: 'Notifications' }), under = (title: string) => list.locator('h2').filter({ hasText: title }).locator('xpath=following-sibling::ul[1]');
    await ui.tab('Notifications');
    await seen(under('Stopped').getByText('Render in 4K'));
    await seen(under('Stopped').getByText('Translate the subtitles'));
    await seen(under('Waits for you').getByText('Pick the music'));
    if (await under('Waits for you').getByText('Render in 4K').count()) return false;
    await ui.tab('Projects');
  });
  await check('once the plan is full again, it waits for the user, who lets it go on with one press', async () => {
    second.plan = { limits: [] };
    await hub.limits.refresh();
    second.emit(id(limited), { kind: 'execution', execution: 'working' });
    second.emit(id(limited), { kind: 'turn_ended', outcome: 'failed', error: 'Usage limit reached.' });
    second.emit(id(limited), { kind: 'execution', execution: 'idle' });
    await show('studio');
    await says('Translate the subtitles', 'Plan used up');
    const past = Date.now() - 60_000, s = hub.sessions.get(limited)!;
    hub.sessions.set(limited, { ...s, lastTurn: { ...s.lastTurn!, endedAt: past - 60_000, error: `Usage limit reached. It resets at ${String(new Date(past).getHours()).padStart(2, '0')}:${String(new Date(past).getMinutes()).padStart(2, '0')}.` } });
    hub.edit(limited, { name: 'Translate the subtitles' });
    await says('Translate the subtitles', 'Waits for you: the plan is full again');
    // The numbers of the next window arrive, and no longer have the time that has passed. The notification keeps its button.
    second.plan = { limits: [{ name: '5 hours', used: 0, resetsAt: Date.now() + 5 * 3_600_000 }] };
    await hub.limits.refresh();
    hub.sessions.set(limited, { ...hub.sessions.get(limited)!, lastTurn: { ...s.lastTurn!, endedAt: past - 60_000, error: 'Usage limit reached.' } });
    hub.edit(limited, { name: 'Translate the subtitles' });
    await ui.tab('Notifications');
    const entry = page.getByRole('region', { name: 'Notifications' }).locator('.entry.attention').filter({ hasText: 'Translate the subtitles' });
    await seen(entry.getByText('Waits for you: the plan is full again'));
    await seen(entry.getByRole('button', { name: 'Go on', exact: true }));
    await ui.tab('Projects');
    await card('Translate the subtitles').getByRole('button', { name: /go on$/ }).click();
    await says('Translate the subtitles', 'Finished');
  });
  await quiet();
} finally {
  await end();
}
