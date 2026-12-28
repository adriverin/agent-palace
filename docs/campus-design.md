# Spatial Agent Campus: how it is built

Read `campus-brief.md` first: it is what the user wants. This file says how the work was divided and what each part promises the others, so that three agents could build at the same time. It was written before the code, on 28 December 2026. Where they differ, the code counts, and `campus-engine.md` and `campus-format.md` describe what came of it. The division and the rules for the agents are kept as a record.

## The idea in one paragraph

The daemon keeps a small record of **decisions**: which plot a project has, which room a task has, which desk an agent has. A pure function turns that record and a seed into a **world**: walls, floors, trees, landmarks. The page turns the live state that it already has into a **scene**: who sits where, in which mood, doing what. The **engine** draws a world and a scene, and moves a character through them. Only the decisions are stored. All else can be made again from them.

```
daemon                                page (browser)
┌──────────────────────┐  snapshot   ┌─────────────────────────────────────────────┐
│ hub: sessions, tasks │────────────▶│ connection state ──▶ scene ──┐              │
│ campus: decisions    │  + changes  │ CampusConfig ─▶ generate ─▶ world ─▶ engine │
└──────────────────────┘◀────────────│ HUD, search, panel (React) ◀── events ──────│
        ▲  campus_edit, _export, _import                                           │
        └────────────────────────────┴─────────────────────────────────────────────┘
```

Why the daemon decides and not the page: a Mac and a phone can be open at once, and both would give the same desk away. Why only decisions are stored: a wall that is stored has to be migrated when we want a nicer wall.

## Parts and owners

Everybody works in the same folder at the same time. **Change only files that you own.** Files are owned by path:

| Part | Owner | Files |
|---|---|---|
| World | SAC-01 | `packages/campus/src/world/**`, `packages/campus/test/world*`, `packages/daemon/**` except `src/wire.ts`, `docs/campus-format.md`, `scripts/campus-data-check.ts` |
| Engine | SAC-02 | `packages/campus/src/engine/**`, `packages/campus/test/engine*`, `packages/campus/package.json`, `package-lock.json`, `scripts/campus-lab*`, `scripts/campus-bench.ts`, `docs/campus-engine.md` |
| Page | SAC-04 (took over from SAC-03) | `packages/campus/src/scene/**`, `packages/web/**`, `packages/daemon/src/wire.ts`, `scripts/build-web.ts`, `scripts/demo.ts`, `scripts/chrome*.ts`, `scripts/campus-check.ts`, `README.md`, the root `package.json` |

- The three `types.ts` files are the contract. Each has one owner, who may **add** to it: a new optional field, a new word in an open list. Renaming, removing or changing the meaning of something needs the orchestrator, because others build on it already.
- Need something from another part that is not in the contract? Work around it for now, and name it in your last message. The orchestrator passes it on.
- Only the engine's owner runs `npm install`, because it writes the shared lock file. Nobody else adds a dependency.
- A type error or a failing test in a file that you do not own is probably half-finished work. Leave it, and check your own files.

## Rules for everyone

- **Work only in the worktree** of the branch `campus`, a second copy of the repository in `.sandbox/campus`. The folder above `.sandbox` is the user's running copy: do not read state from it, change it, build in it or start anything from it.
- **The user's dashboard runs on port 7420, and you run inside it.** Never stop, restart or call it. Never use the folder `~/Library/Application Support/AgentControlCentre`. Do not run `npm start`, `npm run daemon`, `npm run acc` or any `test:live*` script. Use the scripted agents of `scripts/demo.ts`, which take a free port and store nothing.
- **Build to a folder of your own,** so that two of you do not overwrite each other: `ACC_WEB="$PWD/.sandbox/web-<your code>" npm run build`. The demo and the Chrome checks read the same variable.
- **No commits, no branches, no stash, no push.** Leave your work in the files. The orchestrator asks the user about commits.
- **The page's Content Security Policy stays as strict as it is** (`packages/daemon/src/wire.ts`): only files from the app itself, no `eval`, no `blob:` or `data:` addresses, no inline styles in HTML, no workers from strings. It is there because agents write text that ends up on this page. A library that needs more has to be configured differently or is the wrong one.
- **Nothing here may call a model,** start an agent or answer a permission by itself.
- **Style of this repository:** TypeScript that Node runs directly (`erasableSyntaxOnly`: no enums, no parameter properties; imports with `.ts`), few and small files, short comments that say why, plain English in the interface. Read a few files before you write. Tests use `node --test`; checks in Chrome use `scripts/chrome.ts`.
- The user is a physicist who wants to understand the code. In your document and your last message, explain the main design decisions and terms that a software engineer would take for granted.

## World (SAC-01)

### What is stored

`CampusConfig`, defined in `packages/campus/src/world/`: a format number, the seed, and one record for each building, room and desk with the place it was given. Plus what the user chose (another name, colour, landmark or place). Kept by the daemon in SQLite in **one** new migration at the end of the list in `store.ts`. Finish its shape before you hand over: once the user has run it, it cannot be changed, only followed by another.

### Promises

1. `generate(config: CampusConfig): World` is pure: no clock, no `Math.random`, no order of a `Map` that depends on arrival. Same config, same world, in Node and in every browser. Random choices come from a hash of the seed and a stable id, so that adding one thing does not shift the dice for another.
2. `allocate(config, entities): CampusConfig` gives a place to what has none, and never moves what has one. It is the only thing that gives places. The result does not depend on the order of `entities`, apart from what `createdAt` says.
3. Growth is outward and by addition: a new project takes a free plot next to the others; a full room gets an annexe on land that its plot kept free; a building that is really full gets a wing. Nothing that stands is moved or resized in a way that shifts desks. Plan the reserve so that a project with 1 agent does not look empty and one with 60 fits.
4. What goes away is kept: a task or project that is removed or has nothing left is marked `archived`, and its place stays. Only the user can clear it, with an edit. A desk is free again when its agent is forgotten; agents marked as done keep theirs until the room is short of space, and then the oldest gives way first.
5. An agent that starts from a planned card keeps the desk (`became` in the hub). One that moves to another task moves to a desk there. A renamed task keeps its room, because rooms go by prefix.
6. Every desk's `stand`, every room and every building can be reached on foot from `spawn`. Test this with a flood fill over many random configs.
7. Doors, corridors and paths are at least two tiles wide.

Which agents have a desk: those that the dashboard shows as cards, so workers and planned ones, without terminals that were closed elsewhere (see `counts` in `packages/web/src/model.ts`). Orchestrators and the conversation about a project sit in the `office` of their project; those for all projects in the headquarters, which stands in the middle, by the spawn.

Make places **memorable**, which is the point of all this: buildings differ in outline, style, colour and landmark; rooms in shape, motif and colour; outdoors there are districts, a river or a hill to steer by. Neighbours never look alike.

### Daemon

- `snapshot()` gets `campus: CampusConfig`. A new `Change`: `{ type: 'campus'; campus: CampusConfig }`, sent only when it changed, and several at once as one.
- Methods for the page (never for agents), also from a phone:

| Method | Takes | Gives |
|---|---|---|
| `campus_edit` | `{ edits: CampusEdit[] }` | nothing; all or none. Edits: rename, recolour, change landmark or style, move a building to a free plot, swap two, give an agent another free desk, move a room within its building if you can support it, clear an archived place, set the seed again (a new campus, on purpose) |
| `campus_export` | `{ level: 'blueprint' \| 'template' \| 'snapshot'; projects?: string[]; keepNames?: boolean }` | `{ file: CampusFile; left: string[] }`; `left` says what was left out or masked |
| `campus_check` | `{ file: unknown }` | what it has in it, what has to be mapped (projects to folders, agents to adapters here, models), and what is wrong with it |
| `campus_import` | `{ file: unknown; map: CampusMap }` | `{ projects: string[]; planned: number }` |

`CampusFile`, `CampusEdit`, `CampusMap` and the answer to `campus_check` are types in `packages/campus/src/world/`. **Write these types first**, before the code behind them: the page is built against them from the first hour.

### The file

Documented in `docs/campus-format.md`, with a version and a rule for later versions. JSON with sorted keys and a fixed order, without the time of the export, so that Git shows only real changes and two exports of the same campus are the same bytes.

- **Blueprint**: config, projects, tasks, and for each desk the role and kind of agent. **Template**: also prompts, models, approvals wish, dependencies (`then` links), how each starts, and names of tools. **Snapshot**: also states, progress, summaries, and the conversations as far as the provider still has them, within a size limit that the file states.
- **Without secrets:** folders become names such as `{project:shop}`; the home folder and the name of the user are never in it; adapters are written as kind and number (`claude`, `claude#2`), not by the name of the account. Text is searched for keys, tokens, passwords in addresses and private keys, which are masked, and `left` says how many and where. Tickets, devices, settings and tokens never get in.
- **An import starts nothing.** Agents arrive as planned cards. Whatever the file says, a card that would follow by itself arrives as one that asks the user first (`starts: 'ok'`), approvals are `native` or stricter, and nothing gets a folder that the user did not choose. A file is data from a stranger: check sizes, types and names, and refuse what does not fit with a sentence that says what is wrong.
- The arrangement of the file is kept: in an empty campus at the same coordinates, else as a whole, moved to free land as one district. Importing the same file twice with other names gives a copy: that is what "duplicate" is. Exporting an imported blueprint gives the same blueprint.
- What a snapshot brings along of conversations is kept as a record to read. It never goes to a provider by itself.

## Engine (SAC-02)

`createEngine(options): Promise<Engine>` as in `packages/campus/src/engine/types.ts`. No React, no `@acc/daemon`, no `@acc/core`.

- **Which library.** Compare PixiJS 8, Phaser and plain WebGL2 or Canvas 2D for what this needs: tile layers, a few thousand sprites, text, no `eval` (PixiJS has `pixi.js/unsafe-eval` for that), size of the bundle, idle cost. Measure before you choose, and write the result in `docs/campus-engine.md`. PixiJS is the favourite, not the answer. Import only what is used.
- **Art is made by code**, at start, into one texture atlas: pixel maps and palettes in source files, drawn to a canvas. So it is original, needs no licence and no further files, and follows the light and the dark theme. 16-pixel tiles, whole-number scaling where it matters, no blur. Aim for the charm of a handheld RPG of the late nineties, without copying any: shaded roofs, tall trees, autotiled paths and shores, furniture with character. It should make the user want to walk around.
- **Characters:** each harness has its own figure, known without reading: Claude, Codex, Gemini, and a general one for others. Several looks of each, chosen by a hash of the agent's key. Managers and guides stand out. Mood is shown the way the dashboard does (colours at the top of `packages/web/src/style.css`): orange needs you, blue works, green finished, red failed, grey rests, violet for orchestrators. Never by colour alone: also by a sign and by what the figure does.
- **Moods and doings to show:** typing, reading, searching, running, testing, thinking and planning at the screen; a sign above the head for permission, question and error that is seen from across the room and, further out, on the roof of the building; success; planned (an empty chair with a card on the desk); away or done (screen off). Signals once: a delegation goes from the manager to the agent, a finished one celebrates briefly.
- **Levels of detail** (`Level`): from afar roofs with name, landmark, counts and warnings; closer, roofs open and rooms show name, objective and progress; then agents with name, code, model and state; at the desk, the screen shows the line of the moment and the steps. Text stays readable at each level: draw it at the resolution of the display, not in scaled pixels. Labels do not overlap: the more urgent one wins.
- **Moving:** WASD and arrows, diagonals, running with Shift, sliding along walls, smooth between tiles. Click to walk there (path finding), click on an agent or a room to go and open, drag to pan, wheel and pinch to zoom at the pointer. After panning, a movement key brings the camera back to the character. `E` or Enter opens what the character stands by. Roofs open when the character goes in.
- **Cost:** draw only when something changes. Idle animations run at a few frames a second; nothing runs while the page is hidden or the engine is not in view. Only what is in view is drawn. A changed scene touches only what changed.
- **Targets**, on this Mac in Chrome at 1440×900: 500 agents in 30 projects at 60 frames a second while walking (frame under 8 ms of our own work); under 3% of one core when nobody moves and agents work, about 0 when all rest; ready in under 500 ms; `campus.js` under 700 kB before compression; no growth in memory after 50 switches between dashboard and campus. `scripts/campus-bench.ts` measures all of these and says pass or fail.
- `scripts/campus-lab.ts` serves a page with an invented world and scene, so that you can work before the others are ready. Later it uses the real `generate`. Look at what you make: take screenshots with `scripts/chrome.ts` or Playwright and judge them, at every level, light and dark.

## Page (SAC-04, until 11:35 on 28 December SAC-03)

- **Loading:** the engine and `generate` go into a bundle of their own, `campus.js`, made by `scripts/build-web.ts`, listed in `wire.ts` and fetched with `import('/campus.js')` the first time that the campus is opened. The dashboard's own bundle must not grow by the engine. Only types are imported from `@acc/campus` elsewhere.
- **Switching:** a button in the top bar, and a key. The campus takes the place of the `Stage`; the column at the side, the message bar, the panel, the dialogs and the notifications stay the ones that are there, with their drafts, open tabs and scroll positions. It is remembered, and part of the address, so that a reload and the back button do what one expects. Leaving the campus stops the engine and frees its memory; coming back puts the character where it was.
- **Scene:** `State` to `Scene`, pure and tested, from the functions in `packages/web/src/model.ts` (`status`, `bucket`, `goal`, `news`, `progress`, `modelName`, `shortName`, …), so that both views always say the same. Objects that did not change stay the same objects. Hundreds of sessions send many changes: work out what changed at most once per frame. `Doing` comes from the agent's latest step: `npm test`, `pytest`, `cargo test` and the like are `testing`. A new `lead` link, or a prompt by an orchestrator, is a `delegate` signal.
- **What lies over the campus (HUD):** breadcrumbs (Campus › Project › Task › Agent) that also jump; search over projects, tasks and agents by name, code, project, model and state, opened with `/`, from which Enter jumps and Shift+Enter walks; a list of what needs the user with a key for the next one; the hint at an agent (“E Talk to UTG-02”); a small map; zoom levels; a short help for the keys. Existing keys keep their meaning (Escape, ⌘K, ⌘B). Keys move the character only while nobody types and no dialog is open.
- **Opening an agent** opens the existing `Panel` or `PlannedPanel` next to the campus, by the existing `open`. A room shows its task with the existing sheets and actions (edit, add a subtask, write to everyone), a building its project (summary, story, new agent, new task). No second way of managing agents.
- **Customising:** move, rename and recolour buildings and rooms, with undo; clear archived places, after a question. **Export and import** in a dialog: level, what is left out, download as a file; import with a check, a preview and the mapping of folders and agents.
- **Everywhere:** light and dark, screen readers (the canvas has a name and a text alternative; everything in it can also be reached through search and the list), less motion, windows from 1000 px. On a phone, the campus can be used by touch with search and jumps; if it cannot be good there yet, do not offer the button.
- **If the app behind the page is older** and sends no `campus`, the button is not there. Same pattern as `startsSubtasks`.
- **Checks:** `scripts/campus-check.ts` in Chrome with the demo, added to `chrome-checks.ts`: switching keeps the draft and the panel, walking to an agent and opening it with the key, search and jump, a permission given from the campus, a new project gets a building and nothing else moves, reload keeps the place, export and import, no outside address, no console errors. The demo gets `--many`, with a few hundred agents in many projects, whose states change now and then.
- `README.md` gets a section on the campus in the style of the others.

## Order

All three start at once. Where another part is not there yet:

- SAC-02 invents a small world by hand that fits `World`.
- SAC-04 (first SAC-03) starts with the scene, the switch, the HUD and a stand-in for the engine that draws rectangles, and with `campus_*` methods that may still be missing.
- SAC-01 writes types first, then `allocate` and `generate`, then the daemon, then the file.

When all three have finished, the orchestrator has the parts joined, checked against the brief and measured, by the same agents.
