// Drives adding projects, and the story of one, in real Chrome with scripted
// agents. `--shots <folder>` keeps screenshots.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { openDemo } from './chrome.ts';

/** What the window of macOS answers. */
let chosen: string | null = null;
const asked: string[] = [];
const { folder, demo, keys, page, panel, agents, projects, card, seen, gone, shot, signIn, show, dock, check, quiet, phone, end } = await openDemo({ choose: async (start) => (asked.push(start), chosen) });
const { hub } = demo, dialog = page.getByRole('dialog'), at = (...p: string[]) => path.join(folder, ...p), add = page.getByRole('button', { name: 'New project' });
const where = dialog.getByLabel('Folder', { exact: true }), confirm = dialog.getByRole('button', { name: 'Add project' });
const current = () => projects.locator('[aria-current=page] .of').textContent();

try {
  await signIn();
  await seen(card('Release the shop'));

  // --- adding one ---
  await check('new project: a folder is made for it, beside the others, and it opens there', async () => {
    await add.click();
    if (await where.inputValue() !== `${folder}/`) throw new Error(`it proposes ${await where.inputValue()}`);
    if (await confirm.isEnabled()) throw new Error('the folder with all projects could be added by mistake');
    await page.waitForTimeout(350);
    await shot('projects-1-begin');
    if (!(await page.evaluate(() => document.activeElement?.textContent === 'Choose…'))) throw new Error('the window of macOS is not one key away');
    await where.fill(at('newsletter'));
    await seen(dialog.getByText(`Makes the folder ${at('newsletter')}`));
    await seen(dialog.getByRole('switch', { name: 'Set up Git in it' }));
    await shot('projects-1-create');
    await confirm.click();
    await gone(dialog);
    await seen(agents.getByRole('heading', { name: 'Nothing open here' }));
    await seen(agents.getByText(at('newsletter')));
    await shot('projects-2-empty');
    return (await current()) === 'newsletter' && fs.existsSync(at('newsletter', '.git'));
  });
  await check('new project: its first agent starts in that folder', async () => {
    await agents.getByRole('button', { name: 'Start an agent' }).click();
    if (await dialog.getByLabel('Folder', { exact: true }).inputValue() !== at('newsletter')) throw new Error(await dialog.getByLabel('Folder', { exact: true }).inputValue());
    await page.keyboard.press('Escape');
    await gone(dialog);
    await dock.getByRole('textbox').fill('say It is empty so far.');
    await dock.getByRole('textbox').press('Enter');
    await seen(page.getByRole('region', { name: 'About newsletter' }).getByText('It is empty so far.', { exact: true }));
    await page.keyboard.press('Escape');
    return [...hub.sessions.values()].find((s) => s.chat)?.cwd === at('newsletter');
  });
  await check('new project: a folder that is there is chosen in the window of macOS', async () => {
    fs.mkdirSync(at('elsewhere', 'handbook'), { recursive: true });
    fs.writeFileSync(at('elsewhere', 'handbook', 'index.md'), '# Handbook');
    await add.click();
    chosen = null;
    await dialog.getByRole('button', { name: 'Choose…' }).click();
    await seen(dialog.getByRole('button', { name: 'Choose…' }));
    if (await where.inputValue() !== `${folder}/`) throw new Error('nothing was chosen');
    chosen = at('elsewhere', 'handbook');
    await dialog.getByRole('button', { name: 'Choose…' }).click();
    await seen(dialog.getByText('Nothing in the folder is changed.', { exact: false }));
    if (await dialog.getByRole('switch').count()) throw new Error('it offers to change a folder that is in use');
    await shot('projects-3-use');
    await confirm.click();
    await gone(dialog);
    return (await current()) === 'handbook' && !fs.existsSync(at('elsewhere', 'handbook', '.git')) && asked.join() === [folder, folder].join();
  });
  await check('new project: one that was just made in that window gets Git, like any new one', async () => {
    fs.mkdirSync(chosen = at('elsewhere', 'recipes'));
    await add.click();
    await dialog.getByRole('button', { name: 'Choose…' }).click();
    await seen(dialog.getByText('The project is called “recipes”', { exact: false }));
    await seen(dialog.getByRole('switch', { name: 'Set up Git in it' }));
    await confirm.click();
    await gone(dialog);
    return (await current()) === 'recipes' && fs.existsSync(at('elsewhere', 'recipes', '.git'));
  });
  await check('new project: what cannot be is said in the dialog, which stays open', async () => {
    fs.mkdirSync(at('elsewhere', 'shop'));
    await add.click();
    await where.fill(at('elsewhere', 'shop'));
    await confirm.click();
    await seen(dialog.getByRole('alert').getByText('There is a project “shop” already', { exact: false }));
    await where.fill(at('nowhere', 'x'));
    await seen(dialog.getByText('There is no such folder, and none to make it in.'));
    await page.keyboard.press('Escape');
    await gone(dialog);
  });
  await check('new project: the search offers to make what it did not find', async () => {
    await page.getByLabel('Search projects').fill('podcast');
    await projects.getByRole('button', { name: 'Create “podcast”' }).click();
    if (await where.inputValue() !== at('podcast')) return false;
    await page.keyboard.type('s');
    await seen(dialog.getByText(`Makes the folder ${at('podcasts')}`));
    await page.keyboard.press('Escape');
    await gone(dialog);
  });
  await check('an added project stays on the list without agents, until it is taken off', async () => {
    await page.reload();
    await show('newsletter');
    await agents.getByRole('button', { name: 'Take this project off the list' }).click();
    await gone(projects.getByRole('button', { name: 'newsletter' }));
    return (await current()) === 'All projects' && fs.existsSync(at('newsletter'));
  });
  await check('new project: on a phone it fits, without a window that would open on the Mac', async () => {
    const p = await phone(), sheet = p.getByRole('dialog');
    await p.getByRole('button', { name: /^Project: / }).tap();
    await p.getByRole('button', { name: 'New project' }).tap();
    await p.keyboard.type('from-the-phone');
    await seen(sheet.getByText('Makes the folder', { exact: false }));
    await p.waitForTimeout(350);
    await shot('projects-4-phone', p);
    if (await sheet.getByRole('button', { name: 'Choose…' }).count()) throw new Error('there is a button that opens a window elsewhere');
    if (await p.evaluate(() => document.documentElement.scrollWidth > innerWidth)) throw new Error('too wide');
    await sheet.getByRole('button', { name: 'Add project' }).tap();
    await seen(p.getByRole('heading', { name: 'Nothing open here' }));
  });

  // --- the story of one ---
  const day = 86_400_000, bar = page.locator('.topbar'), line = bar.getByRole('button', { name: 'Summary and history of shop' }), story = page.getByRole('dialog', { name: 'Story of shop' }), past = story.getByRole('region', { name: 'History' });
  const commit = (title: string, ago: number, by = 'Demo') => execFileSync('git', ['-c', `user.name=${by}`, '-c', 'user.email=demo@example.com', '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', title], { cwd: at('shop'), env: { ...process.env, GIT_COMMITTER_DATE: new Date(Date.now() - ago * day).toISOString() } });
  await check('the history: nothing of it shows until it is asked for, then what agents did and what was committed, by day', async () => {
    ['Read orders from the new API', 'Add a page for returns', 'Describe the refund rules'].forEach((t, i) => commit(t, 9 - i));
    hub['store'].openItem({ key: 'old', sessionKey: keys.finished!, kind: 'finished', title: 'Finished its turn', detail: 'Two of the 42 tests fail. Both are about refunds of orders with three lines.', openedAt: Date.now() - day });
    hub['store'].closeItem('old', 'seen');
    await show('shop');
    await seen(line.getByText('Summary and history', { exact: true }));
    await gone(story);
    await line.click();
    await seen(story.getByText('There is no summary yet.', { exact: false }));
    const today = past.getByRole('region', { name: 'Today' }), before = past.getByRole('region', { name: 'Yesterday' });
    await seen(today.getByRole('button', { name: /Find the refund rounding bug/ }).getByText('The refund total was wrong because of rounding.', { exact: false }));
    await seen(before.getByText('Two of the 42 tests fail.', { exact: false }));
    await seen(past.getByText('Describe the refund rules'));
    await seen(past.getByText(/^5 commits on fix\/refund-rounding since /));
    await shot('projects-5-history');
    if (await past.getByText('Demo').count()) throw new Error('it says who committed, though it was one person');
  });
  await check('the summary: written where one reads it, with how it came to this, and its first line stands in the bar', async () => {
    // A real one takes a while, and nobody has to wait for it in front of the panel.
    let go = () => {};
    const write = hub.summarise.bind(hub), until = new Promise<void>((r) => (go = r));
    hub.summarise = async (what) => (await until, write(what));
    await story.getByRole('button', { name: 'Summarise' }).click();
    await page.keyboard.press('Escape');
    await seen(line.getByText('Writing the summary', { exact: true }));
    await line.click();
    if (await story.getByRole('button', { name: 'Summarising' }).isEnabled()) throw new Error('it could be asked for twice');
    go();
    await seen(story.getByText('Under way', { exact: true }));
    await seen(story.getByRole('heading', { name: 'How it got here' }));
    await seen(story.getByText('It began with a first commit.'));
    await seen(story.getByText(/^Written by a scripted model/));
    await seen(line.getByText('Under way', { exact: true }));
    delete (hub as Partial<typeof hub>).summarise; // the one of the class again
    await shot('projects-6-story');
    const b = hub.briefs.get('project:shop')!;
    // As a real one writes it.
    hub.setBrief('project:shop', { ...b, body: { headline: 'Version 2.4 waits for one permission.', status: 'The refund bug is fixed and all 42 tests pass. The release is ready to publish, and the full test suite runs once more before that.', watch: ['The release agent asks to run npm publish, which cannot be taken back.', 'The full test suite is still running.'], next: ['Wait for the test suite, then allow the release.', 'Have the changelog updated for version 2.4.'],
      story: ['The shop sells through its own site and reads its orders from the payments API. In December, reading them moved to the new API, and customers got a page for returns.', 'With that page, refunds were made more often, and some were off by a cent. Each line of an order was rounded before they were added up. On 26 December this was traced to refund(), which now rounds once at the end. The rules were written down so that support can explain them.', 'Since then the work is about releasing version 2.4: the tests run again in full, and publishing is prepared.'] } });
    await seen(story.getByText('Version 2.4 waits for one permission.'));
    await shot('projects-7-story');
    await story.locator('.told').evaluate((e) => (e.scrollTop = e.scrollHeight));
    await shot('projects-8-story-end');
  });
  await check('the history: Escape closes it and nothing else, and a line of it leads to its agent', async () => {
    await page.keyboard.press('Escape');
    await gone(story);
    await card('Release the shop').click();
    await seen(panel);
    await line.click();
    await seen(story);
    await page.keyboard.press('Escape');
    await gone(story);
    if (!(await panel.isVisible())) throw new Error('the panel closed, too');
    await line.click();
    await past.getByRole('button', { name: /Find the refund rounding bug/ }).first().click();
    await gone(story);
    await seen(panel.getByLabel('Name').first());
    const name = await panel.getByLabel('Name').first().inputValue();
    await page.keyboard.press('Escape');
    if (name !== 'Find the refund rounding bug') throw new Error(name);
  });
  await check('the history: a long one comes in parts, and says who committed where several do', async () => {
    for (let n = 1; n <= 40; n++) commit(`Step ${n}`, 60 - n, n % 2 ? 'Demo' : 'Ada');
    await line.click();
    await seen(past.getByText('Step 40', { exact: true }));
    await seen(past.getByText('Ada').first());
    if (await past.getByText('Step 1', { exact: true }).count()) throw new Error('all at once');
    await past.getByRole('button', { name: 'Show earlier' }).click();
    await seen(past.getByText('Step 1', { exact: true }));
    await gone(past.getByRole('button', { name: 'Show earlier' }));
    await agents.click({ position: { x: 302, y: 200 } }); // beside the column
    await gone(story);
  });
  await check('the story: in a list it is the same line, and a narrow window keeps a sign for it', async () => {
    await page.getByRole('group', { name: 'View' }).getByRole('button', { name: 'List' }).click();
    await seen(line.getByText('Version 2.4 waits for one permission.'));
    if (await agents.getByText('The refund bug is fixed', { exact: false }).count()) throw new Error('it takes the place of the agents');
    await page.setViewportSize({ width: 1000, height: 800 });
    await gone(line.getByText('Version 2.4 waits for one permission.'));
    await line.click();
    await seen(story);
    await page.waitForTimeout(300);
    await shot('projects-9-narrow');
    const box = (await story.boundingBox())!;
    if (box.x < 0 || box.x + box.width > 1000 || box.y + box.height > 800) throw new Error(JSON.stringify(box));
    await page.keyboard.press('Escape');
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByRole('group', { name: 'View' }).getByRole('button', { name: 'Canvas' }).click();
  });
  await check('the story: on a phone it takes the screen, and gives it back', async () => {
    const p = await phone(), sheet = p.getByRole('dialog', { name: 'Story of shop' });
    await p.getByRole('button', { name: /^Project: / }).tap();
    await p.locator('.project-list').getByRole('button', { name: /^shop/ }).tap();
    await p.waitForTimeout(350);
    await shot('projects-10-phone', p);
    await p.getByRole('button', { name: 'Summary and history of shop' }).tap();
    await seen(sheet.getByText('How it got here'));
    await p.waitForTimeout(350);
    await shot('projects-11-phone', p);
    if (await sheet.locator('.told').evaluate((e) => e.scrollWidth > e.clientWidth)) throw new Error('too wide');
    await sheet.getByRole('button', { name: 'Close' }).tap();
    await gone(sheet);
  });
  await quiet();
} finally {
  await end();
}
