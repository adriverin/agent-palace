# The engine of the campus

The engine draws the campus and moves the character through it. It gets a world (where everything stands) and a scene (who does what) and knows nothing about sessions, the daemon or React. What the page can ask of it is in `packages/campus/src/engine/types.ts`.

## Try it

```
node scripts/campus-lab.ts --open     a page of its own with invented agents
node scripts/campus-lab-check.ts      plays with the engine in Chrome and checks what it does, half a minute
node scripts/campus-bench.ts          measures it against the targets, about 85 seconds
node scripts/campus-change-check.ts   changes the world while one walks through it, half a minute
node scripts/campus-lab-shots.ts .sandbox/shots small-room      takes pictures, here only those with this name
node scripts/campus-lab-art.ts art.png '^mark-'                 all drawings whose name fits, as one picture
node --test packages/campus/test/engine.test.ts                 what can be tested without a browser
```

The pictures are taken in still mode, so the same state gives the same file, byte for byte. To see what a change of the drawing does, take them before and after and compare.

The lab uses the real `allocate` and `generate`, the same security policy as the real page, and nothing of yours. The address says what to show: `?projects=30&agents=500&live`, with `dark` or `light`, `still` for less motion, `case=one` (only one agent waits for you), `case=rest` (nobody works) and `seed=7`.

Keys: WASD or arrows walk, Shift runs, E or Enter opens what is near. The keys to walk go by their place on the keyboard, so that they lie together on every layout. E goes by its letter, because the hint on the screen says “E”. Click to walk somewhere or to open an agent, a room or a roof. Drag to look around, wheel or pinch to zoom, double-click to come closer. Only in the lab: 1 to 4 choose the level, N switches between day and night.

## Which library: none

Four ways were measured on this Mac (Chrome, 2880×1800 pixels, two runs each) with the same load: 48,000 squares of ground, 4,000 things that stand, 500 figures, and the security policy of the real page. *Own time* is what our code needs for one frame; at 60 frames a second there are 16.7 ms.

| | Size, compressed | Own time in a room | Own time, all in view | Ready | Nothing moves | 5 pictures a second |
|---|---|---|---|---|---|---|
| **WebGL2, own code** | 4 kB (2) | 0.1 ms | 0.1 ms | 38–55 ms | 0.1–0.2 % of a core | 1.9–2.2 % |
| Canvas 2D | 2 kB | 0.3–0.5 ms | 2.7–3.1 ms | 55–63 ms | 0.2–0.3 % | 2.2–3.1 % |
| PixiJS 8.24.0 | 419 kB (118) | 2.2–2.4 ms | 2.2–2.4 ms | 76–83 ms | 3.6–4.0 % | 6.2–7.6 % |
| Phaser 4.3.0 | 1585 kB (430) | does not start: it loads `data:` images, which the policy forbids | | | | |

So it is plain WebGL2: about 240 lines (`gl.ts`) in place of a library, and no new dependency. PixiJS would have worked, but it was slower here in every column, and its clock kept running while nothing moved. Our own program on the graphics card also gives three things that a library would not give directly: clean pixel edges at any zoom and not only at 2× or 3×, night as a change of colour in place of a second set of drawings, and water that moves without any work for the processor. The price is that we maintain those lines ourselves.

## How a picture is made

**The art** is made by code at start: 1,816 drawings from small programs in `art/`, with a pencil that knows points, boxes, balls and shading (`art/pixels.ts`). There are no image files, so nothing needs a licence. It takes about 80 ms.

**Atlas.** All drawings lie side by side in one picture of 2048 × 1216 pixels. A graphics card is fast at drawing many pieces of one picture and slow at changing pictures. With one atlas it never has to change, except for the words. For views from far away the card also keeps versions of half and a quarter of the size, or small things would flicker as in a badly sampled signal. That is why each drawing has 4 empty pixels around it.

**Batching.** Everything is a rectangle that shows a piece of the atlas: where, how large, which piece, which tint, how bright at night. That is 32 bytes. The whole list goes to the card with one order, and the card places the corners itself (*instancing*). For the processor an order costs about as much with 10 rectangles as with 10,000, so it is the number of orders that has to be small. A frame needs five or six, at every level.

**Culling** means not drawing what is out of view. The ground is cut into squares of 32 × 32 tiles that stay on the card until the ground changes, and only those in view are ordered. Things that stand are sorted by row and column, so the part in view is found by bisection. That is why it hardly matters how large the campus is.

**Reuse.** A large campus is hundreds of thousands of rectangles, and one agent more changes none of them, or those of one building. So `setWorld` gives the map from before to `buildMap`, which takes from it whatever would come out the same:

- a building, if its floor plan, its looks, its things and its tiles are the same,
- everything outdoors, if the land, the landmarks and the things on it are the same,
- each square of the ground, unless a tile in it or up to two tiles beside it has changed. Two, because the edges are drawn on the corners between tiles. If no square has changed, nothing is sent to the graphics card.

What comes out is the same as without a map from before; it is only faster. `generate` does likewise: worlds that follow each other **share** the parts that did not change. That is how it is known so quickly that something is the same. So **never write into a world**, not even into a copy of its outermost object: the change would also be in the worlds before and after it, and the engine might not draw it. To change something, change the config and call `generate` again.

**What covers what** follows from the order: row by row from the back to the front, as a painter does. So the character disappears behind a tree and stands before a fence.

**The ground** is laid with pieces that lie on the corners between tiles, not on the tiles. A piece only depends on the four tiles that meet there, so 16 pieces are enough for every shore and every path (this is called a dual grid).

**Roofs** follow the outline of the building, whatever it is: each tile looks for its nearest edge, and that decides which way it slopes and how it is lit. `Building.roofs` is therefore not used.

**Words** are written once at the resolution of the display and then moved like everything else, so they are as sharp as on the rest of the page. Where a card goes is a small problem of least cost (`labels.ts`): whatever should stay in sight has a weight, each card has a list of possible places, and the most urgent card chooses first and takes the place where it covers least.

- What weighs most is the sign of somebody who waits for you, then that person, then the others and their desks. From afar it is the roofs and the landmarks, because one remembers a place by them, and the pin of the character.
- A card that would cover too much becomes smaller, or is left out. Those who wait for you choose first, so they are the last to be left out.
- The large card of whoever is near, or under the pointer, opens over the others. It does not lie on the character if there is another place, the others stay where they are, and those that would look out from under it are hidden meanwhile.
- A card that the character walks behind turns pale.

The places depend on the zoom but not on the camera, so that nothing jumps while you walk. `stats().cards` says where each card is. The checks use that.

**Paths** are found with A*: from all tiles reached so far it goes on with the one for which the way so far plus the straight distance to the goal is shortest. That finds the shortest way without looking at the whole map. Paths count a little less than grass, so the character uses them as people do. No walk takes longer than 3.5 seconds, however large the campus is.

## Levels

`zoom` in `Viewpoint` is the number of CSS pixels for one pixel of the art. A tile has 16 of them.

| Level | Zoom | What one sees |
|---|---|---|
| `campus` | below 0.7 | roofs, and beside each its card: name and numbers if there is space for all, else one line with the name and how many wait. The whole card opens for the building that you stand at or point to |
| `building` | 0.7 to 1.5 | roofs open around the middle of the view; rooms with name, objective and numbers; agents with their code |
| `room` | 1.5 to 3 | only roofs near the character open; agents with code and model |
| `desk` | above 3 | what each one is doing, in words, with its steps |

Whoever is near or under the pointer has the whole card from `building` on. Whoever is selected has a tag that stands out, because the panel beside the campus says the rest. A state is never shown by colour alone: there is also the sign, and what the figure does.

A large project has a second house, and the page describes the project only once. The engine then divides the numbers by where everybody sits, so that the right roof calls for you (`viewOf` in `index.ts`).

## When it draws

Only when something changes. While you or the view move, 60 times a second. While you stand still and something is celebrated nearby (confetti, a letter from one agent to another, somebody on the way to a desk), 20 times. While you stand still and agents work in view, 4 times; if only a sign moves, twice. Otherwise not at all, and never while the page is hidden or the campus is out of view. Four is a compromise: even an empty picture of this size costs Chrome about 0.4 % of a core for each one a second.

## Measured

`scripts/campus-bench.ts` on 28 December 2026, on this Mac, Chrome at 1440 × 900 with 2 × 2 pixels each, 500 agents in 30 projects:

| | Measured | Target |
|---|---|---|
| Engine and generator | 153 kB | under 700 kB for all of `campus.js` |
| Ready | 185 ms, at most 188 ms | under 500 ms |
| Walking at room, building and campus level | 60 frames a second, none late, 0.8 to 1.4 ms own time | 60, under 8 ms |
| You stand still, agents work | 1.1 to 1.5 % of a core | under 3 % |
| The same in a room, while somebody nearby finishes every second | 8.5 % of one core on average, right at the target at times (19.8 % when confetti was still drawn 60 times a second) | under 10 % |
| All rest | 0.1 %, asleep | about 0 |
| 50 times to the dashboard and back | JavaScript 35.8 → 36.1 MB, graphics 141 → 141 MB | no growth |
| 1,000 agents in 40 projects | ready in 223 ms, 60 frames a second, 1.5 ms | none, beyond the plan |

These are from one run, except the row on somebody who finishes: that is from twelve windows of three seconds later that day, which gave 2.3 to 11.7 %, with 10.0 % in the middle. The benchmark takes only three short windows, so it can report this row as failed, as it did once with 10.1 %. It is a stress test, far beyond real work. Its 19.8 % is from a separate short measurement before the change. An earlier run on the same day, while other programs were busy, was ready after 318 ms and needed up to 2.1 % of a core.

The load is the processor time of the page and of Chrome's graphics process together. The time that the graphics card itself needs is not in it.

## Files

| | |
|---|---|
| `index.ts` | puts it together: when to draw, moving, clicks, signals, levels |
| `map.ts` | turns a world into lists of rectangles, and takes what did not change from the map before |
| `crowd.ts` | the agents: figure, pose, desk, sign |
| `labels.ts`, `cards.ts` | where words go, and how a card looks |
| `camera.ts`, `walk.ts`, `input.ts` | view, collisions and paths, keys and pointer |
| `gl.ts`, `atlas.ts`, `art/` | the graphics card, the packing, the drawings |
| `colours.ts` | the colours of buildings and rooms. For the page as `@acc/campus/engine/colours`, without the rest of the engine |

**A new thing in the world:** add it to `world/catalogue.ts` and draw it in `art/props.ts` or `art/landmarks.ts` under the same word. A test fails as long as a word has no drawing of its own.
