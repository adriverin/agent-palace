// Drives the canvas and the review of changes in real Chrome. `--shots <folder>` keeps screenshots.
import fs from 'node:fs';
import path from 'node:path';
import { openDemo } from './chrome.ts';
import { canvas, inside, middle, overlaps, same } from './canvas.ts';

const { folder, demo, keys, page, agents, panel, entry, card, seen, gone, shot, signIn, show, tab, check, quiet, end } = await openDemo();
const changes = page.getByRole('region', { name: 'Changes' });

try {
  await signIn();
  await tab('Notifications');
  await check('changes: what this agent edited comes first, with its lines, and a line can be mentioned', async () => {
    await card('Find the refund rounding bug').click();
    await panel.getByRole('button', { name: 'Changes' }).click();
    const own = changes.locator('section').filter({ hasText: 'Edited by this agent' }), other = changes.locator('section').filter({ hasText: 'Also changed in this folder' });
    await seen(own.getByText('src/refund.ts'));
    await seen(own.locator('.line.add', { hasText: 'return round(total);' }));
    await seen(own.locator('.line.del', { hasText: 'round(l.price * l.count)' }));
    await seen(other.getByText('notes.txt'));
    await shot('canvas-1-changes');
    await own.getByRole('button', { name: 'Mention line 7' }).click();
    return (await panel.getByLabel('Prompt').inputValue()) === 'src/refund.ts:7 ';
  });
  await check('changes: the whole branch, and a refresh after an edit', async () => {
    await changes.getByRole('button', { name: 'Since main (1 commit)' }).click();
    await seen(changes.getByText('test/refund.test.ts'));
    fs.appendFileSync(path.join(folder, 'shop/notes.txt'), 'And about shipping\n');
    await changes.getByRole('button', { name: 'Refresh' }).click();
    await seen(changes.locator('.line.add', { hasText: 'And about shipping' }));
    await panel.getByLabel('Prompt').fill('');
  });
  await check('changes: outside a repository it says so', async () => {
    fs.renameSync(path.join(folder, 'website/.git'), path.join(folder, 'website/git-away'));
    await card('Compress images').click();
    await panel.getByRole('button', { name: 'Changes' }).click();
    await seen(changes.getByText('This folder is not in a Git repository.'));
    fs.renameSync(path.join(folder, 'website/git-away'), path.join(folder, 'website/.git'));
    await page.keyboard.press('Escape');
    await gone(panel);
  });

  // --- canvas ---
  const { board, node, boxes, frames, drag, fit, space: open } = canvas(page);
  const openIn = (project: string) => [...demo.hub.sessions.values()].filter((s) => s.project === project && s.taskState !== 'done');
  await check('canvas: each project has its own, with a card for every open agent, without overlap', async () => {
    for (const project of ['shop', 'payments-api', 'website']) {
      await show(project);
      await seen(node(openIn(project)[0]!.name));
      await page.waitForTimeout(250);
      const all = await boxes(), over = overlaps(all);
      if (over.length) throw new Error(over.join());
      if (Object.keys(all).sort().join() !== openIn(project).map((s) => s.name).sort().join()) throw new Error(`${project}: ${Object.keys(all)}`);
      await shot(`canvas-2-${project}`);
    }
    return demo.hub.layout.size === demo.hub.sessions.size;
  });
  await check('canvas: a dragged card stays where it was put, also after a reload', async () => {
    const before = await boxes(), at = middle(before['Update dependencies']!), space = await open();
    await drag(middle(before['Compress images']!), { x: at.x, y: space.y + space.height - 60 });
    const after = await boxes();
    if (after['Compress images']![1]! <= before['Update dependencies']![1]! + 50) throw new Error('it did not move');
    same(before, after, ['Compress images']);
    await fit();
    const kept = await boxes();
    await page.reload();
    await seen(node('Update dependencies'));
    await page.waitForTimeout(250);
    same(kept, await boxes());
  });
  await check('canvas: a card dropped on another one moves beside it', async () => {
    const before = await boxes();
    await drag(middle(before['Compress images']!), middle(before['Update dependencies']!));
    const after = await boxes(), over = overlaps(after);
    if (over.length) throw new Error(over.join());
    same(before, after, ['Compress images']);
  });
  await check('canvas: a copy is linked to its original; lines can be drawn, changed and removed', async () => {
    await demo.hub.launch('claude-account2', { cwd: path.join(folder, 'website'), prompt: 'say from the copy', name: 'A copy', forkOf: keys.terminal.split('/')[1]! });
    await seen(node('A copy'));
    await fit();
    const lines = board.locator('.react-flow__edge');
    if ((await lines.count()) !== 1) throw new Error(`${await lines.count()} lines at first`);
    await seen(board.getByText('copy', { exact: true }));
    const all = await boxes(), from = all['Format the landing page']!;
    await node('Format the landing page').hover();
    await drag({ x: from[0]! + from[2]!, y: from[1]! + from[3]! / 2 }, middle(all['Choose a font']!));
    const line = () => [...demo.hub.links.values()].find((l) => l.from === keys.ask && l.to === keys.failed), sheet = page.getByRole('dialog', { name: 'After Format the landing page' });
    await seen(sheet.getByText('Choose a font runs in a terminal, so nothing can be sent to it from here.', { exact: false }));
    await sheet.getByRole('button', { name: 'Cancel' }).click();
    await gone(sheet);
    await node('Format the landing page').hover();
    await drag({ x: from[0]! + from[2]!, y: from[1]! + from[3]! / 2 }, middle(all['Compress images']!));
    await sheet.getByRole('textbox').fill('Use the same font there.');
    await shot('canvas-3-line');
    await sheet.getByRole('button', { name: 'Connect' }).click();
    await lines.nth(1).waitFor({ state: 'attached' });
    if (line()?.kind !== 'then' || line()!.prompt !== 'Use the same font there.') throw new Error(JSON.stringify(line()));
    const press = () => board.locator('.react-flow__edge:has(.then) .react-flow__edge-interaction').dispatchEvent('click');
    await press();
    await board.getByRole('button', { name: 'Change' }).click();
    await sheet.getByRole('textbox').fill('Use Inter there.');
    await sheet.getByRole('button', { name: 'Save' }).click();
    await gone(sheet);
    if (line()!.prompt !== 'Use Inter there.') throw new Error(line()!.prompt);
    await board.getByRole('button', { name: 'Remove link' }).click();
    await page.waitForTimeout(100);
    return demo.hub.links.size === 1;
  });
  await check('canvas: opening an agent of another project goes to its canvas, and closing it leaves the view as it was', async () => {
    await show('shop');
    await seen(node('Run the full test suite'));
    await entry('Compress images').getByTitle('Open the conversation').click();
    await panel.waitFor();
    await page.waitForTimeout(500);
    const b = (await boxes())['Compress images']!, space = await open();
    if (!inside(b, [space.x, space.y, space.width, space.height])) throw new Error('not in view');
    await page.keyboard.press('Escape');
    await gone(panel);
    await show('shop');
    await fit();
    const before = await boxes();
    await node('Find the refund rounding bug').locator('.card').click();
    await panel.waitFor();
    await page.waitForTimeout(500);
    if (Math.abs((await boxes())['Release the shop package']![0]! - before['Release the shop package']![0]!) < 5) throw new Error('the view did not have to move, so this shows nothing');
    await page.keyboard.press('Escape');
    await gone(panel);
    await page.waitForTimeout(500);
    same(before, await boxes());
  });
  await check('canvas: scrolling never ends where nothing can be seen, also after a reload', async () => {
    const inView = async () => {
      const space = await open();
      return Object.values(await boxes()).filter((b) => b[0]! < space.x + space.width && b[0]! + b[2]! > space.x && b[1]! < space.y + space.height && b[1]! + b[3]! > space.y).length;
    };
    for (const [x, y] of [[0, 900], [0, -900], [900, 0], [-900, 0], [900, 900]] as const) {
      await board.hover();
      for (let i = 0; i < 12; i++) await page.mouse.wheel(x, y);
      await page.waitForTimeout(600);
      if (!(await inView())) throw new Error(`nothing in view after scrolling by ${x}, ${y}`);
    }
    // Where an older version may have left it.
    await page.evaluate(() => localStorage.setItem('acc-viewports', JSON.stringify({ shop: { x: -9000, y: -9000, zoom: 1 } })));
    await page.reload();
    await seen(board.locator('.tile'));
    await page.waitForTimeout(600);
    return (await inView()) > 0;
  });
  await check('canvas: with a single agent it follows the pointer all the way, and an agent can be dragged beyond the edge', async () => {
    fs.mkdirSync(path.join(folder, 'solo'));
    await demo.hub.launch('claude', { cwd: path.join(folder, 'solo'), prompt: 'say hi', name: 'All alone' });
    await show('solo');
    await seen(node('All alone'));
    const place = async () => (await boxes())['All alone']!;
    for (const [x, y] of [[450, 0], [-450, 0], [0, 250], [0, -250]] as const) {
      await fit();
      const from = await place(), space = await open();
      const a = { x: space.x + (x < 0 ? space.width - 40 : 40), y: space.y + (y < 0 ? space.height - 110 : 70) };
      await page.mouse.move(a.x, a.y);
      await page.mouse.down();
      await page.mouse.move(a.x + x, a.y + y, { steps: 12 });
      const held = await place();
      await page.mouse.up();
      await page.waitForTimeout(400);
      const left = await place();
      for (const now of [held, left]) if (Math.abs(now[0]! - from[0]! - x) > 2 || Math.abs(now[1]! - from[1]! - y) > 2) throw new Error(`dragged by ${x}, ${y}, but it moved by ${now[0]! - from[0]!}, ${now[1]! - from[1]!}`);
    }
    await fit();
    const from = demo.hub.layout.get(openIn('solo')[0]!.key)!.x, at = middle(await place()), space = await open();
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    await page.mouse.move(space.x + space.width - 12, at.y, { steps: 12 });
    await page.waitForTimeout(500);
    await page.mouse.up();
    await page.waitForTimeout(400);
    const by = demo.hub.layout.get(openIn('solo')[0]!.key)!.x - from, reach = space.x + space.width - 12 - at.x;
    if (by < reach + 100) throw new Error(`the canvas did not move along: ${by} of ${reach}`);
    await show('shop');
  });
  await check('canvas: it grows with what is on it, and always fits on the screen', async () => {
    /** How far the view can be moved from one end to the other, on the scale of the cards. */
    const range = async () => {
      const place = () => board.locator('.react-flow__viewport').evaluate((v) => { const m = new DOMMatrix(getComputedStyle(v).transform); return { x: m.e, y: m.f, zoom: m.a }; });
      const far = async (x: number, y: number) => { const { x: left, y: top } = await open(); await page.mouse.move(left + 5, top + 200); for (let i = 0; i < 6; i++) await page.mouse.wheel(x, y); await page.waitForTimeout(350); return place(); };
      const left = await far(9000, 0), right = await far(-9000, 0), up = await far(0, 9000), down = await far(0, -9000);
      return [(right.x - left.x) / left.zoom, (down.y - up.y) / up.zoom] as const;
    };
    await show('solo');
    await fit();
    const [width, height] = await range(), [first] = openIn('solo'), { x, y } = demo.hub.layout.get(first!.key)!;
    for (const name of ['Second', 'Third']) await demo.hub.launch('claude', { cwd: path.join(folder, 'solo'), prompt: 'say hi', name, task: `Task of ${name}` });
    await seen(node('Third'));
    const key = (name: string) => openIn('solo').find((s) => s.name === name)!.key;
    demo.hub.place([{ key: key('Second'), x: x + 3200, y }, { key: key('Third'), x, y: y + 9600 }]);
    await page.waitForTimeout(200);
    await fit();
    const [wider, higher] = await range();
    if (wider < width + 3200 || higher < height + 9600) throw new Error(`from ${width} x ${height} to ${wider} x ${higher}`);
    // Also when it opens for the first time.
    await page.evaluate(() => localStorage.removeItem('acc-viewports'));
    await page.reload();
    await seen(node('Third'));
    await page.waitForTimeout(500);
    const space = await open(), all = Object.entries(await boxes()), out = all.filter(([, b]) => !inside(b, [space.x, space.y, space.width, space.height]));
    if (all.length !== 3 || out.length) throw new Error(`not in view: ${out.map(([n]) => n).join()} of ${all.length}`);
    await show('shop');
  });
  await check('canvas: a new agent does not move the others', async () => {
    await fit();
    const before = await boxes();
    await demo.hub.launch('codex', { cwd: path.join(folder, 'shop'), prompt: 'say hello', name: 'A new one' });
    await seen(node('A new one'));
    await page.waitForTimeout(200);
    const after = await boxes();
    same(before, after);
    return overlaps(after).length === 0 && overlaps(await frames()).length === 0;
  });
  await check('canvas: tidying up can be undone', async () => {
    const places = () => openIn('shop').map((s) => ({ ...demo.hub.layout.get(s.key)! })), before = places();
    // Cards of a task stand in rows and columns, so the upper one goes to the free place below the other.
    const all = await boxes(), [upper, lower] = [all['Run the full test suite']!, all['A new one']!].sort((a, b) => a[1]! - b[1]!);
    await drag(middle(upper!), { x: middle(lower!).x, y: middle(lower!).y + lower![3]! * 1.05 });
    const moved = places(), unchanged = () => JSON.stringify(places()) === JSON.stringify(moved);
    if (JSON.stringify(before) === JSON.stringify(moved)) throw new Error('it did not move');
    await board.getByRole('button', { name: 'Tidy up' }).click();
    await board.getByRole('button', { name: 'Undo tidy up' }).waitFor();
    await page.waitForTimeout(400);
    await shot('canvas-4-tidy');
    if (overlaps(await boxes()).length || unchanged()) return false;
    await board.getByRole('button', { name: 'Undo tidy up' }).click();
    await board.getByRole('button', { name: 'Tidy up', exact: true }).waitFor();
    return unchanged();
  });
  await check('canvas: the column lies over it, so that nothing moves when it closes or opens, also beside an agent', async () => {
    const turn = async (name: RegExp) => { await page.getByRole('button', { name }).click(); await page.waitForTimeout(500); };
    const all = async () => ({ ...await boxes(), panel: (await panel.count()) ? Object.values((await panel.boundingBox())!) : [0], itself: Object.values((await board.boundingBox())!) });
    for (const beside of [false, true]) {
      if (beside) await node('Run the full test suite').locator('.card').click();
      await page.waitForTimeout(500);
      const before = await all(), view = await open();
      if (beside) await shot('canvas-5-column-beside');
      await turn(/^Hide projects/);
      same(before, await all());
      if ((await open()).width !== view.width + 296) throw new Error('nothing more of it can be seen');
      if (beside) await shot('canvas-5-no-column-beside');
      await turn(/^Show projects/);
      same(before, await all());
    }
    await page.keyboard.press('Escape');
    await gone(panel);
    // Everything is still clear of it when the user asks to see everything.
    await fit();
    const view = await open(), hidden = Object.entries(await boxes()).filter(([, b]) => !inside(b, [view.x, view.y, view.width, view.height]));
    if (hidden.length) throw new Error(`under the column: ${hidden.map(([n]) => n)}`);
  });
  await check('canvas: pointing at cards makes no new layers, so the column over them never flickers', async () => {
    const cdp = await page.context().newCDPSession(page), counts = new Set<number>(), all = Object.values(await boxes()).map(middle);
    await page.mouse.move(700, 890);
    await page.waitForTimeout(500);
    cdp.on('LayerTree.layerTreeDidChange', (e) => { if (e.layers) counts.add(e.layers.length); });
    await cdp.send('LayerTree.enable');
    for (const p of all) { await page.mouse.move(p.x, p.y, { steps: 3 }); await page.waitForTimeout(120); }
    await cdp.detach();
    if (counts.size !== 1) throw new Error(`layers: ${[...counts].join()}`);
  });
  await check('canvas: with a conversation or changes open, the controls stay reachable', async () => {
    await node('Run the full test suite').locator('.card').click();
    for (const tab of ['Changes', 'Conversation']) {
      await panel.getByRole('button', { name: tab, exact: true }).click();
      await page.waitForTimeout(400);
      if (tab === 'Changes') await shot('canvas-5-beside-changes');
      const space = await open();
      for (const b of ['All', 'Canvas', 'List', 'New task']) await page.locator('.topbar').getByRole('button', { name: new RegExp(`^${b}`) }).click({ trial: true });
      for (const b of [board.getByRole('button', { name: 'Tidy up' }), node('Run the full test suite')]) {
        const at = (await b.boundingBox())!;
        if (at.x < space.x || at.x + at.width > space.x + space.width) throw new Error(`cut off beside ${tab}: ${JSON.stringify(at)}`);
      }
    }
  });
  await check('canvas: dark mode', async () => {
    await page.keyboard.press('Escape');
    await page.emulateMedia({ colorScheme: 'dark' });
    await fit();
    await shot('canvas-6-dark');
  });
  await quiet();
} finally {
  await end();
}
