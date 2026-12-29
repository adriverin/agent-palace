# Spatial Agent Campus: how it is built

Read `campus-brief.md` first: it is what the user wants. This file says how the work is divided and what each part promises the others, so that three agents could build at the same time. That work is done, and the file stays as the record of what was decided and why. One thing in the brief has changed since: it has a building for each project and a room for each task. The user decided on 28 December 2026 that a project is a town and a task a building. Where the two files disagree about that, this one counts.

## Why there is a second version

In the first version, each project was one building and each task a room in it. The user tried it on 28 December 2026 and found:

1. Who is done, and tasks that are done, are still there.
2. A project cannot be taken off the campus.
3. Rooms seem random: a small task gets a room with several desks, whose number has nothing to do with the task.
4. It is unclear what happens when a task has more agents than its room holds.
5. An agent cannot be added by a click in the room, nor a task by a click on the campus.

Most of it had one cause: tasks shared the floor plan of a building, so they had to be packed into it, grew into annexes and had to be kept for good so that nothing moved. That is the problem of handing out memory in a computer, and it has no nice solution. The user decided: **one town for each project, one building for each task, and a map with all towns.** Every building has a plot of its own, so nothing ever has to be packed. At first each plot had space for the largest building. That kept everything on the same tile for good, but it also left far too much grass between huts. Since then a plot is only a place in an order, and buildings stand one street apart (“Where buildings stand” in campus-engine.md).

## The idea in one paragraph

The daemon keeps a small record of **decisions**: where the town of a project is, which plot in it a task has, which desk an agent has. A pure function turns that record and a seed into a **world**: walls, floors, trees, landmarks. There is one world for the map and one for each town, and one of them is shown at a time. The page turns the live state that it already has into a **scene**: who sits where, in which mood, doing what. The **engine** draws a world and a scene, and moves a character through them. Only the decisions are stored. All else can be made again from them.

```
daemon                                page (browser)
┌──────────────────────┐  snapshot   ┌──────────────────────────────────────────────────────┐
│ hub: sessions, tasks │────────────▶│ connection state ──▶ scene ───────────┐              │
│ campus: decisions    │  + changes  │ CampusConfig ─▶ generate(place) ─▶ world ─▶ engine   │
└──────────────────────┘◀────────────│ HUD, search, panel (React) ◀── events, onTravel ─────│
        ▲  campus_edit, _export, _import                                                    │
        └────────────────────────────┴──────────────────────────────────────────────────────┘
```

Why the daemon decides and not the page: a Mac and a phone can be open at once, and both would give the same desk away. Why only decisions are stored: a wall that is stored has to be migrated when we want a nicer wall.

## What the user sees

- **The map:** each project is a small town with its landmark, its name, how many agents are in which state, and a warning if somebody needs the user. In the middle is the castle, for those who direct or talk about all projects. "All projects" in the column at the side is the map.
- **A town:** in the middle the town hall, for the project's orchestrator and its conversation, and the landmark. Around it one building for each open task. The character walks in from the map through the gate and out again the same way.
- **A building:** one room with desks. Its size follows from the number of open agents.
- **Only what is open is there.** An agent that is marked as done leaves its desk. A task whose agents are all done has no building any more, and a project that the dashboard does not list has no town. When it is opened again, it comes back to the same place with the same looks. A new task without agents is open, so it has a building.
- **Adding by a click:** a free desk adds an agent to that task, and it then sits at that very desk. The vacant site in a town adds a task, which is then built there. The vacant site on the map adds a project.
- **Hiding:** a town or the building of a task can be taken off the campus and brought back to the same place. The dashboard does not change. If somebody in a hidden town needs the user, the counter at the top and its key still count and open them.

## Parts and owners

Everybody works in the same folder at the same time. **Change only files that you own.** Files are owned by path:

| Part | Owner | Files |
|---|---|---|
| World | SAC-05 | `packages/campus/src/world/**`, `packages/campus/test/world*`, `packages/daemon/**` except `src/wire.ts`, `packages/core/**`, `docs/campus-format.md`, `scripts/campus-data-check.ts` |
| Engine | SAC-06 | `packages/campus/src/engine/**`, `packages/campus/test/engine*`, `packages/campus/package.json`, `package-lock.json`, `scripts/campus-lab*`, `scripts/campus-bench.ts`, `docs/campus-engine.md` |
| Page | SAC-04 (SAC-05 wrote the scene) | `packages/campus/src/scene/**`, `packages/web/**`, `packages/daemon/src/wire.ts`, `scripts/build-web.ts`, the root `package.json` |
| Checks of the page | SAC-05 | `scripts/demo.ts`, `scripts/chrome*.ts`, `scripts/campus-check.ts`, `scripts/campus-change-check.ts`, `README.md` |

- The three `types.ts` files and `world/config.ts` are the contract. They already say what the second version needs, so everybody can begin at once. Each has one owner, who may **add** to it: a new optional field, a new word in an open list. Renaming, removing or changing the meaning of something needs the orchestrator, because others build on it already.
- Need something from another part that is not in the contract? Work around it for now, and name it in your last message. The orchestrator passes it on.
- Nobody adds a dependency.
- Until all three have finished, types and tests of the others fail, because the contract changed first. Leave their files alone and check your own.
- **Keep notes in `.sandbox/notes-<your code>.md`** for somebody who may have to go on in your place: what is done, what is next, what you decided and why. Usage limits can end your work at any moment, so write a line after each finished step, not at the end.

## Rules for everyone

- **Work only in the worktree** of the branch `campus`, a second copy of the repository in `.sandbox/campus`. The folder above `.sandbox` is the user's running copy: do not read state from it, change it, build in it or start anything from it.
- **The user's dashboard runs on port 7420, and you run inside it.** Never stop, restart or call it. Never use the folder `~/Library/Application Support/AgentControlCentre`. Do not run `npm start`, `npm run daemon`, `npm run acc` or any `test:live*` script. Use the scripted agents of `scripts/demo.ts`, which take a free port and store nothing.
- **Build to a folder of your own,** so that two of you do not overwrite each other: `ACC_WEB="$PWD/.sandbox/web-<your code>" npm run build`. The demo and the Chrome checks read the same variable.
- **No commits, no branches, no stash, no push.** Leave your work in the files. The orchestrator asks the user about commits.
- **The page's Content Security Policy stays as strict as it is** (`packages/daemon/src/wire.ts`): only files from the app itself, no `eval`, no `blob:` or `data:` addresses, no inline styles in HTML, no workers from strings. It is there because agents write text that ends up on this page. A library that needs more has to be configured differently or is the wrong one.
- **Nothing here may call a model,** start an agent or answer a permission by itself.
- **Style of this repository:** TypeScript that Node runs directly (`erasableSyntaxOnly`: no enums, no parameter properties; imports with `.ts`), few and small files, short comments that say why, plain English in the interface. Read a few files before you write. Tests use `node --test`; checks in Chrome use `scripts/chrome.ts`.
- The user is a physicist who wants to understand the code. In your document and your last message, explain the main design decisions and terms that a software engineer would take for granted.

## World (SAC-05)

### What is stored

`CampusConfig` in `packages/campus/src/world/config.ts`. The daemon keeps it in SQLite. The user's database has the first version already, in the table `campus`, and that migration cannot be changed any more. So: one new migration at the end of the list, with a copy of the database before it, as `keepOld` does now. The new config goes into a table of its own, and the old row stays as it is.

The first time, the old config becomes a new one: the seed; for each project the hue, style, landmark, label; for each task the hue, motif, label. All places are given out anew. If the old one cannot be read, a new campus begins, and the app starts in any case.

### Promises

1. `generate(config, place = theMap): World` is pure: no clock, no `Math.random`, no order of a `Map` that depends on arrival. Same config, same world, in Node and in every browser. Random choices come from a hash of the seed and a stable id, so that adding one thing does not shift the dice for another. An unknown, hidden or closed `place` gives the map.
2. `allocate(config, entities): CampusConfig` gives a place to what has none, and never moves what has one. It is the only thing that gives places. The result does not depend on the order of `entities`, apart from what `createdAt` says.
3. **Sizes.** A building has the smallest size with more desks than open agents: 2, 6, 12 or 20, so that there is always a free desk to click, up to 19 agents. It grows at once. It shrinks only when its agents fill at most half of a smaller size, so that it does not jump to and fro when one agent comes and goes. A hall and the castle follow the same rule.
4. **Growing moves no desk.** Seen from the door, spot 0 and 1 of the hut are the same tiles as spot 0 and 1 of the largest building, and so on. Only those further out in the same stack make room for it. When it shrinks, only those whose desk is gone sit down elsewhere.
5. **More than 20:** those who came first have the desks. One who is `busy` and has none takes the desk of one who is not busy, the one who came last first. Nobody else moves. If all are busy, it stays without a desk.
6. **Closed:** what is not in `entities` any more gets `closed`, keeps its record for good and loses its desks. It keeps its plot as well, but at most the 12 closed last do so in each town, and on the map. A new one never takes a kept plot. The hub relies on `Campus.former` when it gives out prefixes: a prefix that people have seen is only given again to a task of the same name. So the records must never go.
7. The vacant site is on the plot that the next new task, or project, really gets. A test adds one and compares.
8. An agent that starts from a planned card keeps the desk (`became`). One that moves to another task moves to a desk there. A renamed task keeps its building.
9. Every desk's `stand`, every door, the vacant site, every exit and every gate can be reached on foot from `spawn`. Test this with a flood fill over many random configs. Doors and ways are at least two tiles wide.
10. A hidden town or task keeps its record and its plot, and its agents keep their desks. It is in no world.

### Looks

Sizes are standard, but towns must be **memorable**, which is the point of all this. Towns differ in scenery, colours of the land, landmark, river or lake, and the way their streets run; buildings in style, colour, motif, outline and garden. Buildings in one town never look alike next to each other, and neither do towns. A town with one task must look like a hamlet and not like an empty field: keep buildings one street apart, put trees, lakes and fields around them, and let the frame of the world end near the outermost plot. A large task beside a hut must look right too.

Much of what is there can stay: streets, river, styles, landmarks, motifs, furnishing, the stages that make small changes cheap. The floor plans with corridors, slots and annexes (`plan.ts`) go. Take out what nobody needs any more.

Both kinds of world must be quick: a town with 40 tasks and the map with 60 towns in under 30 ms each on this Mac, and one more agent at a desk that was there in under 3 ms.

### Daemon

- `snapshot()` has `campus: CampusConfig`, and there is the `Change` `{ type: 'campus'; campus: CampusConfig }`, sent only when it changed, and several at once as one. That stays.
- `Campus.entities()` gives only what is open now: agents that are not done and have a card on the dashboard, planned ones, tasks with such agents or without any, and the projects that the dashboard lists. `isDone`, `present` and `atWork` say it already. The default task has a building only while somebody open is on it.
- `campus_edit`, `campus_export`, `campus_check`, `campus_import` and `campus_record` stay, with the new edits.
- One edit right after a launch must work: the page launches an agent and then sends `seat` for it with the desk that was clicked.

### The file

Documented in `docs/campus-format.md`, with a version and a rule for later versions. JSON with sorted keys and a fixed order, without the time of the export, so that Git shows only real changes and two exports of the same campus are the same bytes.

- **Blueprint**: config, projects, tasks, and for each desk the role and kind of agent. **Template**: also prompts, models, approvals wish, dependencies (`then` links), how each starts, and names of tools. **Snapshot**: also states, progress, summaries, and the conversations as far as the provider still has them, within a size limit that the file states.
- **Without secrets:** folders become names such as `{project:shop}`; the home folder and the name of the user are never in it; adapters are written as kind and number (`claude`, `claude#2`), not by the name of the account. Text is searched for keys, tokens, passwords in addresses and private keys, which are masked, and `left` says how many and where. Tickets, devices, settings and tokens never get in.
- **An import starts nothing.** Agents arrive as planned cards. Whatever the file says, a card that would follow by itself arrives as one that asks the user first (`starts: 'ok'`), approvals are `native` or stricter, and nothing gets a folder that the user did not choose. A file is data from a stranger: check sizes, types and names, and refuse what does not fit with a sentence that says what is wrong.
- The arrangement of the file is kept: in an empty campus at the same coordinates, else as a whole, moved to free land as one district. Importing the same file twice with other names gives a copy: that is what "duplicate" is. Exporting an imported blueprint gives the same blueprint.
- What a snapshot brings along of conversations is kept as a record to read. It never goes to a provider by itself.

**For the second version:** the file gets `version: 2` with towns and buildings in place of buildings and rooms. A file of version 1 is refused with a sentence that says so; nobody has any yet. Closed tasks and hidden projects are not in an export, and `left` says so. All protection against files from strangers stays as it is, and so do its tests in `packages/daemon/test/campus-stranger.test.ts` and `campus-file.test.ts`: adapt how they build a campus, not what they check.

## Engine (SAC-06, first version by SAC-02)

`createEngine(options): Promise<Engine>` as in `packages/campus/src/engine/types.ts`. No React, no `@acc/daemon`, no `@acc/core`.

- **No library.** The first version compared several and is written in plain WebGL2. `docs/campus-engine.md` says why and how it works. That stays.
- **Art is made by code**, at start, into one texture atlas: pixel maps and palettes in source files, drawn to a canvas. So it is original, needs no licence and no further files, and follows the light and the dark theme. 16-pixel tiles, whole-number scaling where it matters, no blur. Aim for the charm of a handheld RPG of the late nineties, without copying any: walls with depth, tall trees, autotiled paths and shores, furniture with character. It should make the user want to walk around.
- **Characters:** each harness has its own figure, known without reading: Claude, Codex, Gemini, and a general one for others. Several looks of each, chosen by a hash of the agent's key. Managers and guides stand out. Mood is shown the way the dashboard does (colours at the top of `packages/web/src/style.css`): orange needs you, blue works, green finished, red failed, grey rests, violet for orchestrators. Never by colour alone: also by a sign and by what the figure does.
- **Moods and doings to show:** typing, reading, searching, running, testing, thinking and planning at the screen; a sign above the head for permission, question and error that is seen from across the room and from above the town; waiting for another agent; stopped by the limit of a plan; success; planned (sits there pale, with a card on the desk and a dark screen); away (screen off). Whoever is done is not there. Signals once: a delegation goes from the manager to the agent, a finished one celebrates briefly.
- **Levels of detail** (`Level`): on the map, towns with name, counts and warnings; in a town, open buildings with name, counts and warnings, and a sign for each agent; closer, buildings show name, objective and progress, and agents with name, code, model and state; at the desk, the screen shows the line of the moment and the steps. Text stays readable at each level: draw it at the resolution of the display, not in scaled pixels. Labels do not overlap: the more urgent one wins.
- **Moving:** WASD and arrows, diagonals, running with Shift, sliding along walls, smooth between tiles. Click to walk there (path finding), click on an agent to go and open it, click on a building to go in (its sheet opens with a click on the building one is in, because it would cover the desks), drag to pan, wheel and pinch to zoom at the pointer. After panning, a movement key brings the camera back to the character. `E` or Enter opens what the character stands by. Buildings have no roofs, so one sees into all of them from everywhere.
- **Cost:** draw only when something changes. Idle animations run at a few frames a second; nothing runs while the page is hidden or the engine is not in view. Only what is in view is drawn. A changed scene touches only what changed.
- **Targets**, on this Mac in Chrome at 1440×900: 500 agents in 30 projects at 60 frames a second while walking (frame under 8 ms of our own work); under 3% of one core when nobody moves and agents work, about 0 when all rest; ready in under 500 ms; `campus.js` under 700 kB before compression; no growth in memory after 50 switches between dashboard and campus. `scripts/campus-bench.ts` measures all of these and says pass or fail.
- `scripts/campus-lab.ts` serves a page with an invented world and scene, so that you can work before the others are ready. Later it uses the real `generate`. Look at what you make: take screenshots with `scripts/chrome.ts` or Playwright and judge them, at every level, light and dark.

**New in the second version:**

- **Two kinds of world.** On the map, draw each `Town` as a miniature: its houses, its landmark, a gate, all charming at that size. A signal in a town (finished, failed) is shown on its miniature. In a town, one building is one room, so there are no corridors, halls or annexes any more. Take out what nobody needs.
- **Travelling.** Going onto a gate or an exit, or a click on a town, calls `onTravel` once. The page answers with `setWorld` for another place: a short fade (none with less motion), and the character stands where the contract says. While the page has not answered, the character waits and nothing hangs. It must not be sent back at once because it arrives next to a gate.
- **A click on a town** walks there and in; if the way is long, it goes at once. The same for `E` in front of a gate.
- **Free desks and the vacant site** can be stood by (`onNear`), clicked, and opened with `E` (`onOpen`). They must look as if they could be used: a free desk shows a small plus when the pointer or the character is near it, the vacant site has a fence, a sign and a plus. A free desk never wins over an agent that is as near.
- **Who has no desk** is a number on the sign of the building, such as “+14” (`standing`).
- **A building that grows** while one looks at it should do so with a short, simple effect, or none with less motion. A character inside one that disappears or shrinks stands before its door afterwards.
- **Sceneries** change the ground, the trees and the light of a town. At least eight, clearly different, also in the dark.
- **Targets** as before, now for a town with 500 agents in 40 tasks, for the map with 60 towns, and for the change between them: under 150 ms from `setWorld` to the first picture. `scripts/campus-bench.ts` measures them. The row “somebody finishes every second” was right at its limit of 10 %.

## Page (SAC-04)

- **Loading:** the engine and `generate` go into a bundle of their own, `campus.js`, made by `scripts/build-web.ts`, listed in `wire.ts` and fetched with `import('/campus.js')` the first time that the campus is opened. The dashboard's own bundle must not grow by the engine. Only types are imported from `@acc/campus` elsewhere.
- **Switching:** a button in the top bar, and a key. The campus takes the place of the `Stage`; the column at the side, the message bar, the panel, the dialogs and the notifications stay the ones that are there, with their drafts, open tabs and scroll positions. It is remembered, and part of the address, so that a reload and the back button do what one expects. Leaving the campus stops the engine and frees its memory; coming back puts the character where it was.
- **Scene:** `State` to `Scene`, pure and tested, from the functions in `packages/web/src/model.ts` (`status`, `bucket`, `goal`, `news`, `progress`, `modelName`, `shortName`, …), so that both views always say the same. Objects that did not change stay the same objects. Hundreds of sessions send many changes: work out what changed at most once per frame. `Doing` comes from the agent's latest step: `npm test`, `pytest`, `cargo test` and the like are `testing`. A new `lead` link, or a prompt by an orchestrator, is a `delegate` signal.
- **What lies over the campus (HUD):** breadcrumbs (Map › Project › Task › Agent) that also jump; search over projects, tasks and agents by name, code, project, model and state, opened with `/`, from which Enter jumps and Shift+Enter walks; a list of what needs the user with a key for the next one; the hint at an agent (“E Talk to UTG-02”); a small map that says the name of what the pointer is on; zoom levels; a short help for the keys and the signs. Existing keys keep their meaning (Escape, ⌘K, ⌘B). Keys move the character only while nobody types and no dialog is open.
- **A card beside what the pointer is on** (`campus-hover.tsx`: when it opens, stays and goes, and where; `campus-cards.tsx`: what is on it). An agent, a building, a town, or a name in the breadcrumbs. The engine says what is under the pointer (`onHover`), keeps its mark while the card is open (`hold`) and asks before a tap counts (`onTap`). The buttons call what the dashboard calls. A request stands there whole, with the same component as in the notifications.
- **Opening an agent** opens the existing `Panel` or `PlannedPanel` next to the campus, by the existing `open`. A building shows its task with the existing sheets and actions (edit, rename, new agent, write to everyone), its summary and its history, a town the same for its project, with the commits. No second way of managing agents.
- **Customising:** move, rename and recolour towns and buildings, with undo; hide and show towns. **Export and import** in a dialog: level, what is left out, download as a file; import with a check, a preview and the mapping of folders and agents.
- **Everywhere:** light and dark, screen readers (the canvas has a name and a text alternative; everything in it can also be reached through search and the list), less motion, windows from 1000 px. On a phone, the campus can be used by touch with search and jumps; if it cannot be good there yet, do not offer the button.
- **If the app behind the page is older** and sends no `campus`, the button is not there. Same pattern as `startsSubtasks`.
- **Checks:** `scripts/campus-check.ts` in Chrome with the demo, added to `chrome-checks.ts`: switching keeps the draft and the panel, walking to an agent and opening it with the key, search and jump, a permission given from the campus, a new project gets a town and nothing else moves, reload keeps the place, export and import, no outside address, no console errors. The demo gets `--many`, with a few hundred agents in many projects, whose states change now and then.
- `README.md` gets a section on the campus in the style of the others.

**New in the second version:**

- **Which world:** the page decides, makes it with `generate(config, place)` and gives it to the engine. The place is part of what is remembered and of the address, as the chosen project is now. Choosing a project in the column at the side goes into its town, “All projects” to the map, and the other way round: coming into a town chooses the project. The back button does what one expects. When a town is closed or hidden while the user is in it, the map appears, with a sentence that says why.
- **Search, “next one that needs you” and the breadcrumbs reach everything**, also in another town: first the right world, then the jump. For somebody in a hidden town, or without a desk, only the panel opens.
- **Adding:** a click or `E` on a free desk opens the existing dialog for a new agent, with the project and the task filled in; when it was made, started or not, `seat` puts it at that desk (if that desk was taken meanwhile, any other is fine, without an error). The vacant site opens the existing dialog for a new task, and on the map the one for a new project. The hint says it in words: “E Add an agent to Checkout”, “E Add a task”. In the sheet of a building, “Add an agent” comes first, and in that of a town, “New task”.
- **Hide from campus** is one list in the settings, with a check box for each project and below it for each of its tasks. What is checked is hidden. The sheets of towns and buildings lead there. If the user chooses a hidden project in the column, say that it is hidden, with a button to show it.
- **Scene:** nobody who is done; `progress` still counts them, as on the dashboard. `places` has every town and every building of all towns, because the map shows how a town is doing. `standing` counts open agents without a desk. What needs the user in a hidden town still counts at the top.
- **The list as an alternative for screen readers** has the same three steps: towns, buildings, agents.
- **Checks:** all that the user said above, each as a step in `scripts/campus-check.ts`.

## Order

All three start at once, since the contract is there. SAC-06 keeps a small invented world in `scripts/campus-lab*` and in its tests until `generate` works, and then uses the real one. SAC-04 begins with the scene, the sheets, the dialogs and the hints, and joins the parts when SAC-05 and SAC-06 have said that they are through. SAC-05 does `allocate` and `generate` first, because the others wait for those, then the daemon, then the file.

When all three have finished, the orchestrator has the parts checked against the brief and measured, by the same agents.
