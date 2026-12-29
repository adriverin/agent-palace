// Where the things of the campus are on the screen, for the checks: worked out as the engine does it.
import type { Page } from 'playwright-core';
import { generate, type CampusConfig } from '@acc/campus/world';
import type { Viewpoint } from '@acc/campus/engine/types';
import { edge, T } from '../packages/campus/src/engine/map.ts';
import { Camera } from '../packages/campus/src/engine/camera.ts';

export function handsOn(page: Page, layout: () => CampusConfig) {
  /** Where the character came to rest last. */
  const viewpoint = () => page.evaluate(() => JSON.parse(localStorage.getItem('acc-campus-position')!) as Viewpoint);
  /** Where a tile is on the screen. */
  async function onScreen(x: number, y: number) {
    // The camera follows the last step and writes the position 250 ms after it stops.
    await page.waitForTimeout(1200);
    const v = await viewpoint(), world = generate(layout(), v.place), box = (await page.locator('.campus-world').boundingBox())!, covered = await page.locator('.side').count(), c = new Camera();
    const b = world.bounds;
    c.w = box.width; c.h = box.height; c.insets = { top: 56, bottom: 154, left: covered ? 296 : 0, right: 0 };
    c.land = { x: (b.x - edge / 3) * T, y: (b.y - edge / 3) * T, w: (b.w + (2 * edge) / 3) * T, h: (b.h + (2 * edge) / 3) * T };
    c.zoom = c.goal = v.zoom;
    // After a click the picture stays where it is, also if that is a little over the edge of the land.
    if (v.camera) { c.x = v.camera.x * T; c.y = v.camera.y * T; }
    // Otherwise the engine centres it ten pixels above the character's feet.
    else c.snap({ x: v.at.x * T, y: v.at.y * T - 10 });
    const o = c.origin();
    return { x: box.x + o.x + x * T * v.zoom, y: box.y + o.y + y * T * v.zoom };
  }
  /** Drags the picture until the place is in the open part. */
  async function locate(x: number, y: number) {
    for (let n = 0; ; n++) {
      const p = await onScreen(x, y), dx = p.x < 340 ? 380 - p.x : p.x > 1240 ? 1200 - p.x : 0, dy = p.y < 200 ? 240 - p.y : p.y > 740 ? 700 - p.y : 0;
      if ((!dx && !dy) || n > 5) return p;
      const by = (d: number, most: number) => Math.max(-most, Math.min(most, d));
      await page.mouse.move(860, 440); await page.mouse.down(); await page.mouse.move(860 + by(dx, 480) / 2, 440 + by(dy, 230) / 2); await page.mouse.move(860 + by(dx, 480), 440 + by(dy, 230)); await page.mouse.up();
    }
  }
  const click = async (x: number, y: number) => { const p = await locate(x, y); await page.mouse.click(p.x, p.y); };
  return { viewpoint, onScreen, locate, click };
}
