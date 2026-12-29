# The engine of the campus

The engine draws the campus and moves the character through it. It gets a world (where everything stands) and a scene (who does what) and knows nothing about sessions, the daemon or React. What the page can ask of it is in `packages/campus/src/engine/types.ts`.

## Try it

From the repository root, the following commands run locally. The lab uses the real `allocate` and `generate` with invented agents, the dashboard's restrictions on scripts and pictures, and a free loopback port. It needs Chrome for the checks. Set `ACC_WEB` to the directory of your own web build for both the build and benchmark.

```sh
export ACC_WEB="$PWD/.sandbox/web-SAC-06"
node scripts/campus-lab.ts --open
node scripts/campus-lab-check.ts
node scripts/campus-lab-shots.ts .sandbox/shots-SAC-06
node scripts/campus-lab-art.ts .sandbox/marks.png '^mark-'
node --test --test-force-exit packages/campus/test/engine*
npm run build
node scripts/campus-bench.ts
```

The pictures are taken with reduced motion. Append part of a filename such as `hamlet-map` to select just those pictures. The filters `hut-`, `six-`, `twenty-` and `site-` show the addition controls in both themes. In each set `plain` is the first impression, `hover` moves the mouse over the desk or sign and checks the pointer cursor, and `beside` moves the character there. The lab accepts these addresses after the port.

| Address | What it shows |
|---|---|
| `/?projects=1&tasks=1&agents=1&still&light` | One occupied desk and a spare, with a town hall nearby |
| `/?projects=1&tasks=1&agents=34&scenery=snow&dark` | A full house with 14 more people on its sign |
| `/?projects=60&tasks=40&agents=500&live` | 500 workers in the first town, with another 59 towns and a castle |
| The same with `&map` | The map. Click a miniature to enter its town |

With no `tasks` parameter, workers are shared between projects. `case=rest` sends everyone to rest and `case=one` gives one worker a request for permission. `seed=7` changes the layout. `wait` lets the checks delay the page's reply to a travel request.

WASD or the arrows walk. Shift runs. E or Enter opens what is near. The movement keys go by their physical position on the keyboard. E goes by its letter because the hint says “E”. Click to walk, drag to pan, wheel or pinch to zoom at the pointer. A movement key brings the camera back. After a click the picture stands still. In the lab, 1 to 4 choose the map, town, building and desk. N switches between day and night.

## Why plain WebGL2

For the first version we measured four ways to draw the same 48,000 squares of ground, 4,000 objects and 500 figures. Each ran twice on this Mac in Chrome at 2880 × 1800 pixels with the security policy of the real page. *Own time* is the time our code takes for one frame. At 60 frames a second each frame has 16.7 ms.

| | Size, compressed | Own time in a room | Own time, all in view | Ready | Nothing moves | 5 pictures a second |
|---|---|---|---|---|---|---|
| **WebGL2, own code** | 4 kB (2) | 0.1 ms | 0.1 ms | 38–55 ms | 0.1–0.2 % of a core | 1.9–2.2 % |
| Canvas 2D | 2 kB | 0.3–0.5 ms | 2.7–3.1 ms | 55–63 ms | 0.2–0.3 % | 2.2–3.1 % |
| PixiJS 8.24.0 | 419 kB (118) | 2.2–2.4 ms | 2.2–2.4 ms | 76–83 ms | 3.6–4.0 % | 6.2–7.6 % |
| Phaser 4.3.0 | 1585 kB (430) | startup blocked by the page policy on `data:` images | | | | |

We chose plain WebGL2. The small graphics program in `gl.ts` keeps pixel edges sharp as the zoom changes. It changes the colours for night and gives the water its shimmer. We maintain the code ourselves and the engine controls exactly when to wake up.

## How a picture is made

**The art** starts as 1,844 small drawings. Code in `art/` makes them at startup with a pencil that knows points, boxes, balls and shading (`art/pixels.ts`). No image files are loaded.

**Atlas.** All drawings lie side by side in one picture of 2048 × 1280 pixels. A graphics card can draw many pieces of one picture quickly. Switching pictures costs time. We only switch for words. For distant views the card keeps copies at half and quarter scale to reduce flicker, much like filtering a signal before sampling it more sparsely. That is why each drawing has four pixels of padding.

**Batching.** Each rectangle needs 32 bytes to specify its position, size, piece of the atlas, tint and brightness at night. The processor sends lists of rectangles together. The graphics card places the four corners for each item in the list, a technique called *instancing*. The cost of submitting a list changes little with its length. We combine neighbouring stretches of visible ground to keep the number of submissions small.

**Culling** means not drawing what is out of view. The ground is cut into squares of 32 × 32 tiles that stay on the card until the ground changes, and only those in view are ordered. Things that stand are sorted by row and column, so the part in view is found by bisection. That is why it hardly matters how large the campus is.

**Reuse.** Adding an agent usually changes only its seat. If a house grows, most of the town is still the same. `setWorld` gives the previous map to `buildMap`, which reuses buildings whose outline, doors, colours, furnishings and tiles match. It keeps the outdoor objects when the land, landmarks and objects match. A square of ground can be kept if every tile within two tiles of it is unchanged. That margin accounts for joined edges. We compare the result against a fresh map in the tests.

`generate` also shares unchanged parts between successive worlds. **Treat a world as read-only.** Even a shallow copy shares its nested objects. Change the config and call `generate` again.

**Drawing order** runs from the back row to the front, so the character disappears behind a tree and stands before a fence.

**The ground** is laid with pieces that lie on the corners between tiles, not on the tiles. A piece only depends on the four tiles that meet there, so 16 pieces are enough for every shore and every path (this is called a dual grid).

**Scenery.** The generator chooses the trees. The engine picks colours for the ground and foliage and how much light to keep after sunset. Each channel of the drawing is multiplied by a factor. A midpoint value of 128 gives roughly one, leaving room for the factor to brighten a colour. For snow the blue channel can reach 2.4 times the original, since the grass starts with very little blue. The forest beyond the last walkable tile gets a matching background. The snow caps on firs and the arms of desert cacti are drawings in their own right.

**Miniatures.** The world supplies the positions of the houses, gate and landmark. The style and hue of a task building go on a little cottage, with its front and roof drawn separately. A hedge and a low stone wall show where the ground stops being walkable. Little roads painted inside the wall are part of the model. The castle is a working building with towers, battlements and a clock.

**No building has a roof**, on any level and also not in a town that one looks at from afar. One always sees the floor, the desks and who sits there. Only the cottages on the map have roofs, because they stand for a town and nobody sits in them. What tells buildings apart from above is the colour on top of their walls (`wallColour`, the hue mixed with that of the style), the outer wall of that style on the side of the street, the awning over the door and the floor. The castle has battlements and its four towers around the open hall. The label layout uses the pieces in `Building.roofs`, which is the outline of a building, to keep them in sight.

**Words** are written once at the resolution of the display and then moved like everything else, so they are as sharp as on the rest of the page. The layout in `labels.ts` minimises a cost. Whatever should stay in sight has a weight. Each card has a list of possible places. The most urgent card chooses first and takes the place where it obscures the least. From a zoom of 0.93, where agents have cards of their own, only the buildings in view and up to 480 screen pixels around it are laid out. Each card is only compared with what is near it.

- What weighs most is the sign of somebody who waits for you, then that person, then the others and their desks. From afar it is the buildings and the landmarks, because one remembers a place by them, and the pin of the character.
- A card that would cover too much becomes smaller, or is left out. Those who wait for you choose first, so they are the last to be left out.
- The large card of whoever is near, or under the pointer, opens over the others. It does not lie on the character if there is another place, the others stay where they are, and those that would look out from under it are hidden meanwhile.
- A card that the character walks behind turns pale.

The places depend on the zoom but not on the camera, so that nothing jumps while you walk. `stats().cards` says where each card is. The checks use that.

**Paths** use a search called A*. Each step considers the distance already walked and a lower bound for the rest. We estimate the remaining cost from straight and diagonal steps at the cheapest tile price. Looking first at the smallest sum finds the cheapest route without exploring the entire world. A path costs a little less per step than grass, so the character favours roads when the detour is short.

## Where buildings stand

`world/land.ts` turns the stored plots into tiles. A plot says only in which column a place is, and what it is above and below of. What is free, closed or hidden takes up no land, so buildings stand as close together as they can at any size:

- All buildings and towns are 16 tiles wide, and all columns are 4 tiles apart. So nothing ever moves to the side when something grows.
- In a column there are 4 tiles between a building and the one below it: a street of three tiles that bends by one. This is also the space for the sign of the lower one, at the zoom of the overview. Below the square before the hall it is a little more.
- Each column has two stacks. One grows upwards from the main street, the other downwards. Every other column is shifted, so that the streets do not run straight through.
- Rivers, lakes, orchards and rings of stones lie around the town and not between buildings. A lake has its place on the land and stays until a building needs that.

**What moves.** The middle never does, and all places keep their order and neighbours for good. When a building grows, shrinks, closes or opens, only those further out in its own stack make room or close up. A new building comes at the outside of a stack. The engine keeps the character and the picture with whatever stands nearest to each (`anchorOf` in `reach.ts`), so that what one looks at stays where it is, and what makes room is somewhere else. A saved `Viewpoint` remembers that too.

Campuses from before this layout have the same plots, so they open closer together with the same neighbours, and nothing in the database changes.

## When the picture moves

Only when the user asks for it:

- **Dragging and zooming** move it as they always did.
- **Walking with the keys** takes the camera along. If the character is somewhere else in the picture, or outside of it, the camera comes back softly over about half a second.
- **A jump** goes there at once: a search, a notification, the small map, or `goTo` from the page in general. With `walk` the camera waits until the character comes into view and then goes along.

Nothing else moves it. After a click the character walks to the agent, the desk, the building or the ground, and the picture stands still, also if the character leaves it. It stands still when a panel opens. Whether the page calls `setInsets` or the canvas itself gets narrower, `Camera.reframe` keeps every point of the world where it was on the page. It is drawn again in the same moment, so that nothing is stretched. The same holds when something is built or an agent joins. Only a change of the size of the window keeps the middle in the middle.

`Viewpoint.camera` is null while the camera is with the character, and has the middle of the picture otherwise. `Where.building` is the building of the character. After the user has moved the picture it is the one in its middle.

## Where the character goes

A world contains either the map and its castle or one town with its hall and task buildings. Every building is a single room. The tile beneath the character tells us which one it is in. For a desk we measure the distance to its standing position, in tiles. Within 1.45 tiles the closest desk wins, with an occupied one winning a tie. Both the key and the click pass the desk's stable id for an empty chair, or the agent's key for an occupied one. The fenced plot sends `{ kind: 'vacant' }`. The page knows which dialog that means in the current world.

A small, stationary plus sits on the free side of every empty desk. One clickable label per open room names the action. It points to the first spare desk until the character approaches one or the pointer singles one out. The pointer takes precedence. The label and plus change together without an animation timer. The label says “Add agent” in a task and “Add orchestrator” in the castle or a project's town hall. On the vacant plot it says “Add project” on the map and “Add task” in a town. Empty floor space remains a walking destination.

Searching for a town with `goTo` stops in front of its gate. A click goes in. A walk of up to 18 tiles takes at most a little over two seconds. For a longer route the engine asks for travel immediately. Stepping onto a gate or exit, or pressing E there, makes the same request. The engine releases held keys and waits after one `onTravel`. It can still draw, zoom and pan. This works even if the page calls back before the handler returns.

The page supplies `setWorld(world, { scene, at })`. The engine installs both inputs together, then resolves an optional destination in the new world. Otherwise it uses the standing position outside the town just left or the new world's spawn. The first picture of the destination brightens over about 140 ms. No timer is needed to switch worlds. Checking for crossings on movement keeps an arrival from sending the character straight back.

A change in the same place preserves the picture and a walk that is still possible, also when places have moved. New walls get a brief sparkle when a building grows. A character inside a shrinking or removed building returns to the tile before its door. When the generator crops the old doorway out of the world or replaces it with trees, the engine spreads out from the spawn tile through all walkable neighbours and chooses the reachable position closest to the door. Reduced motion skips these effects, idle movement and travel fades.

A finished or failed agent can be far away. The page should include `town: townId(project)` in that signal. The map has only the castle's desks and an agent key alone carries no project. If the town is omitted and the agent has a current issue, the engine can also locate it in the list of issues. The engine ignores a signal outside the view.

## Levels

`zoom` is the number of CSS pixels for one pixel of the drawings. A tile contains 16 pixels on each side. Text uses the resolution of the screen.

| Level | Default zoom | What one sees |
|---|---|---|
| `map` | 0.72 | Miniatures and the castle with names, counts and warnings |
| `town` | 0.75 | Every building from above with those who sit in it and their states, the hall, landmark, gate and fenced site |
| `building` | 2 | Objective, progress and desk tags, with more detail as space allows |
| `desk` | 4 | Current activity and plan steps, with a larger card near the character or pointer |

Below 1.15 the place determines which overview is shown. Zooming on the castle works just like zooming on a task. At 3 the desk view begins. At very small scales a compact plate replaces the counts and pointing to it opens the full card. The number of people without a desk, such as **+14**, has space reserved even when the name is shortened.

### What an agent does, on every level

Each mood has a colour, an outline and a mark of its own, so that nobody has to go by the colour alone. Colours and marks are those of the dashboard (`standing.css` and `icons.tsx`). The figures and cards here draw them again, so change both.

| Mood | Sign | At the desk |
|---|---|---|
| `need` | orange, a point or a triangle with **!**, **?** or a start arrow | waves, orange screen, the sign moves and glows |
| `fail` | red square with a cross | slumped, smoke, red screen |
| `work` | blue circle with moving dots | types or reads, lit screen |
| `waits` | light blue diamond with two linked dots | thinks, two linked dots on the screen |
| `limit` | magenta octagon with an hourglass | slumped, hourglass on the screen |
| `good` | green circle with a tick | sits, tick on a green screen |
| `idle` | small and grey, with a pause | sits before a dark prompt |
| `off` | small and grey, with a plug that is out | grey and asleep, screen off |
| `planned` | pale, with a dashed ring and a start arrow | pale and half see-through, screen off, a card on the desk |

- From 1.15 the figures and screens show it, and a sign stands above whoever is not simply at work. Cards say it in words.
- Between 0.5 and 1.15 everybody has a sign. Who calls the user has it above the head, and larger. The others have it on the free half of the desk, where it covers neither them nor their screen.
- Below 0.5 nobody could be made out, so the floor has only the desks, and on each the sign of who sits there (`Crowd.drawState`), up to 17 pixels large.

Who has not started sits at its desk already. When it starts it comes alive there with a few sparks. It does not come in by the door, even if the session has another key than the planned one (`Seat.woke`). Its look goes by its code and stays the same.

## When it draws

Camera or character movement requests each screen refresh. A celebration, letter or arrival uses twelve frames per second. Working agents use three. If only a warning moves, one frame every two beats is enough. When everyone rests the engine schedules no more pictures. A hidden document or canvas outside the view cancels the clock. A scene change checks the identities of the views for local desks and places so work in another town can leave this picture asleep.

## Measured

On 29 December 2026, `scripts/campus-bench.ts` ran in a separate Chrome on this Mac, with a 1440 × 900 viewport and two physical pixels per CSS pixel on each axis. The script checked the load before timing it. The town has 500 seated agents in 40 tasks. The map has 60 towns and the castle. The other 59 towns have their own workers.

| Measurement | Run 1 | Run 2 | Target |
|---|---|---|---|
| Engine and generator, minified | 153 kB | 153 kB | Part of the full download |
| Full `campus.js` before compression | 227,983 bytes | 227,983 bytes | < 700,000 bytes |
| Town ready, median / slowest of five | 82 / 127 ms | 83 / 123 ms | < 500 ms |
| Map ready | 118 ms | 123 ms | < 500 ms |
| Walking at desk, building, town and map levels | 60 fps throughout, 1 late at a desk | 60 fps throughout, 0 late | 60 fps |
| Engine time per frame in the same order | 1.8 / 1.8 / 1.8 / 1.2 ms | 1.3 / 1.7 / 1.9 / 1.0 ms | < 8 ms |
| Town to map, five changes | 29–62 ms | 29–62 ms | < 150 ms |
| Map to town, five changes | 32–65 ms | 48–67 ms | < 150 ms |
| JavaScript memory after 50 switches | 20.3 → 20.9 MB | 20.3 → 20.9 MB | Increase < 1.5 MB |
| Graphics process memory after 50 switches | 137 → 138 MB | 113 → 113 MB | Increase < 10 MB |
| Canvases left | 1 | 1 | 1 |

On the same day the version before the roofs went and the streets became narrow gave 60 fps, 1.5 / 1.2 / 0.9 / 0.9 ms per frame, 124 ms until a town was ready and 96–115 ms from the map to a town. So opening and travelling are faster now, and a frame of a whole town with 500 agents takes about 1 ms more, because everybody in it is drawn.

Readiness starts at engine creation with the world prepared and ends at the first screen refresh callback after creation. For travel, both worlds are prepared in advance. The clock starts at `setWorld` and stops after two screen refresh callbacks, allowing Chrome a refresh to present the new picture. The fade can still be in progress.

Each walk samples 240 frames with changing agent states. A gap over 25 ms counts as late. The script accepts a mean above 57 fps for a 60 Hz display. Engine time is the largest sampled moving average of the last 60 frames spent updating and issuing drawing commands. These times exclude work that the graphics card does separately.

The memory test opens and closes the lab engine five times to warm it up, then another 50 times. The script asks Chrome to collect unused JavaScript objects before both readings. Graphics memory here is the RAM occupied by Chrome's graphics process. The small tolerances admit measurement noise. This exercises the engine lifecycle in isolation from the dashboard's page components.

### Processor load

Values are percentages of one core. Each entry gives the median and range of three consecutive 1.5-second windows. The script sums processor time for Chrome's child processes, including the page and graphics process, and checks the median against the limit. This is why a short spike and the reported result can differ. Other work continued on the Mac during both runs.

| Character standing still | Run 1 | Run 2 | Target |
|---|---|---|---|
| Agents working, desk | 1.6 (1.1–2.3) | 0.9 (0.9–1.1) | < 3 |
| Agents working, building | 1.9 (1.6–2.2) | 2.3 (2.2–3.2) | < 3 |
| Agents working, town | 2.4 (2.3–2.8) | 1.1 (0.8–1.1) | < 3 |
| Agents working, map | 1.7 (0.8–2.0) | 0.5 (0.4–0.7) | < 3 |
| Someone in the building finishes every second | 7.8 (6.8–14.8) | 3.5 (3.2–6.6) | < 10 |
| Everyone resting, building | 0.3 (0.1–0.3) | 0.1 (0.1–0.1) | Asleep and < 0.5 |
| Everyone resting, map | 0.4 (0.0–0.4) | 0.1 (0.0–0.2) | Asleep and < 0.5 |

Both runs passed all targets. An empty page used 1.3% in the first run and 0.5% in the second, so other programs disturbed the first one more. The version before, measured on the same day, used 2.4% at a desk, 2.3% in a building, 1.1% in a town and 1.7% on the map. The resting engine had stopped scheduling frames in both views.

## Files

| | |
|---|---|
| `index.ts` | drawing schedule, movement, clicks, signals and levels |
| `map.ts` | turns a world into lists of rectangles, and takes what did not change from the map before |
| `crowd.ts` | agent figures, poses, desks and signs |
| `labels.ts`, `cards.ts` | where words go, and how a card looks |
| `camera.ts`, `walk.ts`, `input.ts` | view, collisions and paths, keys and pointer |
| `gl.ts`, `atlas.ts`, `art/` | the graphics card, the packing, the drawings |
| `reach.ts` | what is within reach of the character. The page asks it too, so that its hint and the key E cannot differ. For the page as `@acc/campus/engine/reach` |
| `colours.ts` | the colours of buildings and miniature roofs. For the page as `@acc/campus/engine/colours`, without the rest of the engine |

To add a new object, add its name to `world/catalogue.ts` and draw it in `art/props.ts` or `art/landmarks.ts` under the same word. A test fails as long as a word has no drawing of its own.
