// What the checks of the canvas share: where the cards are, and dragging them.
import type { Page } from 'playwright-core';

export type Boxes = Record<string, number[]>;
type Point = { x: number; y: number };
export const middle = ([x, y, w, h]: number[]): Point => ({ x: x! + w! / 2, y: y! + h! / 2 });
export const inside = (a: number[], b: number[]) => a[0]! >= b[0]! && a[1]! >= b[1]! && a[0]! + a[2]! <= b[0]! + b[2]! && a[1]! + a[3]! <= b[1]! + b[3]!;
const meet = ([x, y, w, h]: number[], [x2, y2, w2, h2]: number[]) => x! < x2! + w2! - 1 && x2! < x! + w! - 1 && y! < y2! + h2! - 1 && y2! < y! + h! - 1;
export const overlaps = (all: Boxes) => Object.entries(all).flatMap(([a, p], i) => Object.entries(all).slice(i + 1).filter(([, q]) => meet(p, q)).map(([b]) => `${a} / ${b}`));
export const same = (a: Boxes, b: Boxes, but: string[] = []) => { for (const k of Object.keys(a)) if (!but.includes(k) && (!b[k] || a[k]!.some((v, i) => Math.abs(v - b[k]![i]!) > 1))) throw new Error(`${k} moved: ${a[k]} to ${b[k]}`); };

export function canvas(page: Page) {
  const board = page.locator('.board'), node = (text: string) => board.locator('.react-flow__node-card').filter({ hasText: text }), plan = (text: string) => board.locator('.react-flow__node-plan').filter({ hasText: text });
  const read = (kind: 'card' | 'plan' | 'frame', name: string): Promise<Boxes> => board.locator(`.react-flow__node-${kind}`).evaluateAll((all, name) => Object.fromEntries(all.map((e) => { const r = e.getBoundingClientRect(); return [e.querySelector(name)!.textContent!, [r.x, r.y, r.width, r.height].map(Math.round)] as const; })), name);
  const boxes = () => read('card', '.name'), plans = () => read('plan', '.name'), frames = () => read('frame', 'h4');
  /** `held`: runs while the card is still in the hand. */
  const drag = async (from: Point, to: Point, held?: () => Promise<unknown>) => {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    for (let i = 1; i <= 8; i++) await page.mouse.move(from.x + ((to.x - from.x) * i) / 8, from.y + ((to.y - from.y) * i) / 8);
    await held?.();
    await page.mouse.up();
    await page.waitForTimeout(150);
  };
  /** All cards in view, and standing still. */
  const fit = async () => { await board.getByRole('button', { name: /fit/i }).click(); await page.waitForTimeout(350); };
  /** What can be seen of it: the column with the projects lies over its left edge. */
  const space = async () => {
    const { x, y, width, height } = (await board.boundingBox())!, side = page.locator('.side'), over = (await side.count()) ? (await side.boundingBox())! : null, left = over ? Math.max(x, over.x + over.width) : x;
    return { x: left, y, width: x + width - left, height };
  };
  return { board, node, plan, boxes, plans, frames, drag, fit, space };
}
