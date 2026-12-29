# Agent Control Centre

Watch and steer several Claude Code and Codex agents from one page. Others, such as Cursor, Gemini CLI and OpenCode, can be added. It runs on your own computer, a Mac or Linux, and uses the logins that the agents already have. Your phone can use it too, if you let it in. See [docs/architecture-proposal.md](docs/architecture-proposal.md) for the design and roadmap.

## Use

You need [Node](https://nodejs.org) 24 or newer, and the agents you want to use, installed and signed in: `claude`, `codex` or both. It runs on Macs with Apple Silicon or Intel and on Linux (x64 and arm64), where [some things differ](#linux).

```sh
npm install      # once
npm start        # starts everything and opens the page; keep it running
npm run demo     # the same page with scripted agents: no plan usage, nothing saved
npm run doctor   # says why an agent is missing or the app does not start; changes nothing
```

- **Waits for you** lists agents that are held up: permission requests, questions, and what was interrupted. You can answer them there, most with one click. It stands on the left under “Notifications”. Below it are those that have **stopped**, because they failed or their plan is used up, and what has finished. The number there counts the first two.
- **Projects** are the other list on the left, with a search that also finds those where nothing is open any more. Each has a canvas of its own, and "All projects" shows all of them in short. An orange number says how many agents wait for you there, the grey one how many are open. The button at the top left or ⌘B hides the column with everything in it, and brings it back. On a canvas the column lies on top, so nothing moves when it comes or goes; a list makes room for it. Meanwhile the list drops down from the name of the project, as it always does on a phone, and the button at the top left counts what waits for you. "New agent" starts in the project you are looking at.
- **A new project** begins with the plus beside that search. Choose its folder: on the Mac, “Choose…” opens the window of macOS, which can also make a new one. Or write the path, as you do on Linux; if there is no such folder yet, it is made. A new or empty folder gets Git, unless you switch that off, and one with something in it is left as it is. The project is called like its folder and stays on the list without agents, until you take it off. The folder is never deleted. Folders where agents already are need no adding: they are projects by themselves.
- **Tasks** group work toward a shared goal. In a project, choose “New task” and enter a title and optional description. You can add agents later by dragging them into a task on the canvas or choosing them in the task’s edit menu. Removing a task removes its cards that have not started, after a question, and keeps the agents.
- **General** is the task of every agent that you gave no other one. Each project gets it when it is needed, it stands last, and it goes away when it is empty. You can rename and describe it, but not remove it.
- **New agent** is the one way to add an agent, at the top or beside a task, and you choose there when it starts: **now**, **after others** or **later**. For the last two it writes a card with the prompt. Nothing runs until that prompt is sent, and then the same card goes on as the agent, at its place and with its code. There are three ways to start such a card:
  - **You do.** Press Start on the card. Or open the card: it opens like a conversation, with the prompt in the field below, where you can read it, change it and send it. Changes are kept with the card. The agent, its model and its effort are chosen above it.
  - **It follows another agent or task.** Choose what it waits for in the form or in its panel, or draw a line to it on the canvas. When that has finished, it starts by itself, asks you first, or the agent before it decides. You set this for each card.
  - **An orchestrator does**, or an agent that you ask to start one. Both can name it by its code.
- **Kanban** shows the cards of each task in columns, which follow from the agents: not started is “To do”, started is “In progress”, and finished is “In review”. Only you mark something as done. Dropping a card on “In progress” starts it. External Kanvas boards stay as they are.
- **Agent prompts** start blank when you start an agent with “New agent”. The field grows with the text; drag its lower edge or press the arrows in its corner for more room. The launch form shows the description of the task for reference. Write your instructions in “What should it do?”, or leave the field empty and write to the agent later. Agents can look up their task and its description with `list_tasks`.
- **Cards** are agents. The outline of a badge says which agent it is (Claude is scalloped, Codex a hexagon, others a rounded square, an orchestrator a violet circle, and its whole card is violet). The colour of the whole card, the sign in the badge and the words say its state (see States below). A card shows what you asked for, how far the agent is in its own plan, and what has come of it, both in a short sentence (see Summaries below).
- **States** are the same everywhere, each with its own colour, sign and words: *Working* (its dots move), *Waits for you* (a permission, an answer, or a start), *Waits for UTG-02* (another agent, by its code), *Plan used up until 15:00*, *Failed* with the reason, *Finished* (you have not looked at it yet), *Idle*, *Not started*, *Not connected* and *Done*. A plan that is used up is not an error: once it is full again, the agent waits for you, and **Go on** lets it carry on. “How it works” in the menu shows all of them.
- **Counts** such as “2 working · 1 waits for you · 1 failed” stand at every project and task. Press one to see only those. The filters at the top do the same, and the choice stays after a reload.
- **Codes** name every piece of work, by the rule that Kanvas uses. A task gets a prefix from its title (“Upload to GitHub” is `UTG`), and everything in it is numbered: `UTG-01`, `UTG-02`. A card keeps its code when its agent starts. Those in “General” are `G-01`, `G-02` and so on in each project. One that is linked to a Kanvas board shows the ID from there. A code stays when a task is renamed, and the search finds it. Beside it stands the title: the one you gave, else a short one from the agent’s first summary.
- **The message bar** at the bottom talks about the project in view (see “Ask about a project” below). Choose someone else at its left to write to one agent, several, everyone on a task or in a project, or the orchestrator. ⌘K puts you there. It says who cannot get the message and why.
- **Commands** such as `/compact` work as in the agent's own app. Type / at the beginning of a prompt to see them (below).
- **Limits**, at the bottom of the left column, show how much is left of each plan once you open them (below).
- **On a canvas** you can drag a card, or a task by its title; places are kept, and new agents never move the others. "Tidy up" arranges everything again and can be undone. Drag from the plus at a card's right edge to say what comes next (below). A violet line leads from an orchestrator to the agents it directed. "List" shows the same without a canvas, as a phone always does.
- **The right panel** is the conversation with one agent. Two more tabs lie beside it: Changes, and Details with its summary, plan, task, permissions and what comes next. How many steps of its plan are done also stands next to the tabs. The panel is as wide as you drag its left edge, once for changes and once for the rest. A double-click resets it.
- **Changes**, next to the conversation, shows what Git says changed in the agent's folder: what is not committed, or everything since the branch started. Files that the agent edited with its own tools come first. The rest may come from a command it ran, another agent or you. Click a line number to mention that line in your prompt. The app only reads; it never stages, commits or reverts.
- **Sessions in a Claude terminal** can be read. To also answer their requests here, install the hooks (below). To send prompts, take the session over: when it is idle, "Take over and send" closes it in the terminal and continues here. "Send to a copy" leaves the terminal alone.
- **Open Codex sessions** can be joined. The page and the terminal then both work.
- **Another agent for the same conversation**, for example when the 5-hour limit of one account is reached: choose who goes on above the prompt, or press "Continue with ..." at the error under "Waits for you". The card stays the same, with its name, task, place and lines. See below for what the next agent gets to know.
- **Permissions**: an agent asks here what it would ask in its own app, and nothing else. For Claude that is the mode in your settings or, if they name none, the auto mode that its terminal starts in: Claude checks each step itself, lets routine ones pass and holds back risky ones. Codex and added agents follow their own settings. To decide about every step, choose "Ask me about every step" when you start an agent, or "Ask me" under Details in its panel; "Automatic" there, or "Stop asking for routine steps" under a request, turns that off. A conversation that you resume here keeps what you chose. An orchestrator cannot change it.
- **Stopping the app** stops the Claude agents it launched, and those you added. The next prompt resumes them. Codex agents keep running.

“How it works”, under the dots at the top, explains the page in short. Past conversations, Settings and “Open on phone” are there too. Settings, the access token and the database are in the data folder: `~/Library/Application Support/AgentControlCentre` on a Mac, `~/.local/share/agent-control-centre` on Linux.

### Game Visualisation

Press **Game Visualisation** at the top of the dashboard, or **G**, to walk through your projects. Press **G** again for the cards. Your conversation and what you were typing stay with you. The address remembers the project, so Back and Reload work here too.

- **All projects** shows the map. Each project is a town. Click a town, walk through its gate or choose the project in the column. The castle in the middle is for those who direct or talk with you about all projects.
- **In town** each open task has a building. The town hall is for the project's orchestrator and its conversation. Click a building to walk in. The names above the picture take you back to the task, town or map. The information button lists what is there, so you can also go from the list of towns to a building and on to an agent without using the picture.
- **At a desk** click the agent or press **E** to open the usual panel. A planned agent has a desk too. Somebody who has finished and waits for your review stays until you mark the work as done. Then the desk is free. Progress still counts the work. When everybody is done, the building closes. A new task with nobody in it yet gets a building straight away.
- **Point at an agent**, and a card opens beside it: what it was asked, its summary and plan, its last step and how long it has stood like this. Its buttons are those of the dashboard for that state: mark as done, start, interrupt, go on, answer or allow. Point at a building, a town or a name above the picture for the task or the project. On a touch screen, the first tap shows the card and the second one opens the agent. Escape closes it.
- **To rename a task**, double-click its name on that card or in the information of the building, or press the pencil. Enter saves, Escape does not. Its code, lines and place stay the same.
- **The information of a building or town** also has the summary and the history of its task or project: what each agent came to on which day, newest first, and for a project the commits. A line opens the conversation.
- **To add an agent**, click a free desk, or stand beside it and press **E**. The project and task are filled in. Choose **Launch**, or **Later** and **Plan it**. Either way the agent gets that desk, unless somebody took it meanwhile. Click the vacant site in town to add a task, or the one on the map to add a project.
- **To hide a project or a task**, open Campus settings and choose **Hide from campus**: one list of all projects with their tasks, and whatever is checked is hidden. The information of a town or building leads there too. Uncheck it, or press **Show all**, and it is back in the same place. The dashboard still shows everything. A hidden agent who waits for you still counts at the top and opens in the panel.

**You see into every building**, there are no roofs. Each agent has a sign for its state, in a shape and colour of its own and the same as on the cards, also when the whole town is in view. Whoever needs you has a larger one that moves. Somebody who has not started sits pale at a dark screen and comes alive at that desk.

A building has **2, 6, 12 or 20 desks**. As the last free desk fills, the building grows around the desks that are there. It shrinks only when even a smaller building would be at least half empty. Beyond 20, the sign counts the extra agents and the list still has everybody. Somebody working or waiting for you has priority over somebody idle. You can find and open an agent without a desk just like the others.

**Walk** with the arrows or WASD, hold Shift to run, or click where you want to go. After a click only the character moves and the picture stays where it is. With the keys the picture follows. Drag to look around, scroll or pinch to zoom, and press **1** to **4** for map, town, building or desk. The hint at the bottom says what **E** or Enter does there. Point at a building or town on the small map to see its name. **?** shows the keys, and what the signs of the states mean.

**Find** a project, task or agent with **/**, by name, code, model or state. Enter jumps there, Shift+Enter walks, and ⌘+Enter opens it. Press the count at the top to see who waits for you, or **N** for the next one, even in another town.

**Campus settings** lets you change a sign, colour, style or plot. The name on the dashboard stays the same. In a building's list, **Move** gives somebody another free desk there. You can undo a change until you close or reload the page, provided the old place is still free. Buildings stand one street apart and always keep their order and neighbours. When one grows, those behind it make room. A new one is added at the outside. The last twelve places to close on each map keep their plots for when they reopen. The browser draws the streets, trees and furniture from the places and a few saved numbers. Drawing the campus calls no model.

**Export** in Campus settings writes one [version 2 JSON file](docs/campus-format.md) for the visible projects and open tasks you choose. A *blueprint* has places, tasks and kinds of agents. A *template* adds prompts, models and what comes after what. A *snapshot* also records progress and conversations. Accounts and settings stay here. The app masks what looks like a folder, a password, a key or your name. No filter finds everything, so read the file before you share it.

**Import** checks the file and shows a preview. Choose a name and folder for each project and which agents and models to use here. Version 1 files with rooms cannot be imported. **Nothing starts on import.** The new cards say “Imported”. No permission comes along. Only you can start these cards, and what they plan in turn waits for you too. Start shows the whole prompt first, with the button to send it below the last line.

**Upgrading and going back.** Before changing an existing database the app saves a copy in `backups` in its data folder. Its name says what came next: `before-usage-and-effort.db` is from the version with towns and buildings, `before-campus-v2.db` from the first campus, and `before-campus.db` from an earlier dashboard. A later copy may have a number added. The first campus keeps its signs, colours and landmarks but gets new plots and desks. To go back, stop the app, set aside `metadata.db` together with `metadata.db-wal` and `metadata.db-shm` if present, and copy the matching backup to `metadata.db` before starting the older app. The copy has only the work from before the upgrade.

Try it with `npm run demo`, or `npm run demo -- --many` for 30 projects with hundreds of scripted agents.

### Ask an agent to plan a project

Try asking an agent started here, “Read the current dashboard plan. Break guest checkout into tasks and steps, include acceptance criteria, and link the steps that depend on each other. Leave the work for later.”

The agent can use `list_tasks`, `create_task` and `create_subtask` in its current project. Orchestrators can plan in the projects they direct. These tools add cards directly to the dashboard. `create_subtask` writes a card for an agent that starts later: its prompt, and if wanted which agent and model does it, what it waits for, and how it starts then. They leave existing cards and external Kanvas boards alone. The first prompt of a card that an agent wrote says so, unless you opened the card and sent it yourself.

**Agents can plan tasks** is on by default in Settings. You can switch it off independently of **Agents can start others**. Planning itself starts no agents: a card that would follow at once, because what it waits for has finished already, asks you first. If an older conversation lacks these tools, start a new agent from the updated dashboard.

### One agent after another

Press the plus at the right edge of a card or a task, or "What comes next" under Details in an agent's panel, and write the prompt of the agent that is to follow. It stands on the canvas with a broken outline until it starts. You can also drag the plus:

- **to an empty place**: plan a new agent there;
- **to a planned one**: that one also waits for this. It starts when all that lead to it have finished;
- **to an agent that runs already**: it gets a prompt when the first one has finished, and not while it is busy itself.

You choose how it starts: **by itself**; when you have said yes under "Waits for you" (**Ask me first**); or when **the agent before it decides**. That one is asked when it has finished, and can leave a note or say why nothing should follow. What the agents before it said last is passed on, unless you switch that off. The new agent sees it marked as information, not as an instruction.

- **Finished** means that the agent completed its turn and waits for nothing. An error, an interruption, an open permission or a question at the end does not count. If you mark an agent as done, that counts too. A task has finished when all of its agents have, also the planned ones.
- Each line takes effect once. If you cut a line, nothing starts because of that; the planned agent then waits for you. Click a line to change or remove it, and a card that has not started to change its prompt, start it now or remove it. Agents that would wait for each other are refused.
- **An agent can start one of its own**, if you ask it to: "when you are done, let another agent review this". It gets a card like any other. The app allows this only in the same folder, with no more rights than the agent has itself, and for at most three at a time. An agent that was started this way can only propose the next one, so a chain cannot grow without you. What waits for your yes, an agent cannot start. Under Settings you can switch all of this off.
- Agents get this ability when they are started or resumed here. One in a terminal can be followed by others, but cannot decide or start any. Claude and Codex also have sub-agents of their own, which are not shown here. The usual models of Codex tell the two apart; the smallest one often does not.

If the app is not running when an agent finishes, the next one starts when the app is started again.

### Changing the agent of a conversation

| From | To | What it gets |
|---|---|---|
| Claude | another Claude account | The whole conversation, as if it had been there all along. Settings, skills and MCP servers are those of the other account. |
| any | an agent of another kind | What was said and done so far, as text: your prompts, the answers, one line for each step, and the plan. Of a long conversation it gets the beginning and the latest part, about 100,000 characters. What it was told is folded under its first prompt. |

- If the agent is at work, it is interrupted first. One at work in a terminal has to be stopped there. An idle terminal stays open, but what you write there afterwards no longer reaches the card.
- If the next agent cannot start, the conversation stays with the one it had.
- You can go back the same way. The app copies a Claude conversation from one account to the other and never overwrites one that has gone on in both; it then says so.
- If you decided about every step before, you still do, unless the next agent only follows its own settings.
- The text goes to the provider of the next agent, as with any prompt.

### Starting again with an empty context

Press the eraser above a prompt, or "Clear context" under Details, or send `/clear`. The agent forgets the conversation, but it stays the same agent: its card, name, code, task, place, lines, model and effort. What was said before can still be read, above a line that says that the context was cleared. The app asks first, because it cannot be undone, and says so if the agent is at work and would be interrupted.

- It works for Claude, Codex and other agents (ACP). Behind the card a new conversation of the same agent begins; the old one stays among the past conversations.
- Instructions such as `CLAUDE.md` and `AGENTS.md` are read again.
- An agent of another kind that goes on later is told only what was said since then.

### Choosing the model and the effort

Under "New agent", "What comes next" and "New orchestrator", the list below the agents shows the models of the one you chose. Above a prompt, the button with the name of the agent opens one window for agent and model. Beside it is the **effort**, which is how much it reasons. Choose and send: it holds from that prompt on.

| Agent | What is listed |
|---|---|
| Claude | What Claude Code offers this account, with earlier models apart. Your own settings can limit it |
| Codex | What its server offers your account |
| Others | What the agent offers, once one has been started since the app began. Before that you can type the name |

- **Default** names no model, so the agent uses the one from its own settings. The app cannot see which one that is before the agent has started.
- "Other…" takes the name of a model that is not listed.
- **Effort** has only the levels that the chosen model offers, as the agent itself reports them, and there is no list for a model without any. It holds from the next prompt on and stays with the conversation, like the model. More effort gives more thorough answers, but takes longer and uses more of the plan. Other agents (ACP) name the levels only for the model that they use at the moment.
- The lists come from the agents themselves, so new models appear without an update of this app. Asking uses nothing of the plan.
- If the agent is at work, Claude changes at its next step, and Codex with its next turn.
- The choice stays with the conversation, also when it is closed and resumed, or when another Claude account goes on with it. An agent of another kind starts with its own default, unless you choose there, too.
- A long conversation has to be read again by the new model, which uses more of the plan once.

### Files and images

Wherever you write a prompt, files can go with it: in a conversation, in the message bar, with a new agent, and on the card of one that starts later. Press the paper clip, drop them, or paste a screenshot. They stand above the text until you send it, and in the conversation afterwards.

- **Images** are shown to Claude, Codex and every other agent that takes images. Large ones are made smaller for the model first; on Linux the agent gets only the path of an image with more than 2000 pixels on a side, and opens it itself. An agent always gets the path of the file as well.
- **Other files** go by their path. A browser does not say where a file lies, so "Add a copy", dropping and pasting give the agent a copy. “Link files…”, on a Mac, and a path in the project folder, which is found while you type, give it the file itself.
- **From your phone** it works the same, over its encrypted connection.
- **Copies are kept** in the folder `files` of the app's data folder, up to 50 MB each and 2 GB in all. Those that were never sent are removed after a week. Claude may read there without asking you.

An image that an agent looked at or made is shown when you unfold that step, and large on a click. The page can only get images that stand in a conversation, or that you have just added.

### Instructions for agents

CLAUDE.md, CLAUDE.local.md and AGENTS.md can be read and changed here, and created where one is missing: press the page with the lines in a project's bar, or choose "Instructions for agents" under the dots at the top. Below the files of the project are your own, which hold for all projects: one for each Claude account and one for Codex.

- **For each file** you see its path and which agents read it. Claude, for example, reads AGENTS.md by itself only as long as there is no CLAUDE.md, so a new CLAUDE.md begins with a line that brings it in.
- **Nothing is overwritten.** If the file was changed elsewhere while you were writing, you see both and decide.
- **A link stays a link.** If your CLAUDE.md leads to AGENTS.md, the text is saved there.
- **Agents read these files when a conversation begins.** The page names those that have begun already. "Clear context" gives them the new text.

No other files can be written this way.

### Commands

Type / at the beginning of a prompt, in an agent's panel, in the message bar when it writes to one agent, or under "New agent". A list shows what that agent understands in that folder. The arrow keys choose, Tab or Enter completes, Escape closes the list. Where a command needs more words, the list says which.

| Agent | What is listed | Who carries it out |
|---|---|---|
| Claude | Everything that Claude Code offers outside its terminal: its own commands, your skills and commands, and those of plugins and of the project | Claude |
| Codex | `/compact`, `/review`, `/model`, `/plan`, `/goal`, `/fast`, `/init`, `/rename`, `/status`. Skills begin with `$`, as in its terminal | This app: Codex has its commands only in its terminal program, so the app asks its server for the same thing. The rest, such as `/permissions` or `/theme`, is not possible here; the app then says so and sends nothing |
| Others | What the agent announces, once it has been started | The agent |

- Changing the model from the list does the same as `/model`, but Codex keeps how much it reasons only if the new model offers that level.
- A command that only shows or sets something, such as `/usage` or `/model`, is not work: the answer appears in the conversation, but the card keeps its state and its news, and no planned agent starts because of it.
- After `/compact` the agent knows only the summary. The page still shows what was said before.
- A text that begins with a path, such as `/Users/me/file`, is an ordinary prompt.

### Limits

Press "Limits" at the bottom of the left column to see, for each account of Claude and for Codex, how much is left of every limit and when it is full again. Until then the column shows only the word. On a phone they are under "All projects". Wherever you choose an agent, under "New agent" and beside the button under a prompt, stands the limit that is closest to its end, such as "Week 89% left". When the 5 hours are full again, the week often takes their place. An account that is used up stands last in that list, and "Continue with ..." under "Waits for you" leaves it out.

- The numbers come from Claude and Codex themselves, so they also count what you use in terminals and elsewhere. Asking uses nothing of the plan.
- The app asks when you open the page, after a turn, and every five minutes while a page is open. The round arrow asks at once. If a provider does not answer, the last numbers stay, with their age and the reason.
- The other agents say nothing about limits. With an API key instead of a plan there are none to show.
- The call for Claude's limits is marked as experimental by its maker. If an update takes it away, the page says that it does not know; nothing else depends on it.

### After a restart

Everything on the dashboard is still there when the app or the computer was stopped, also by a power cut: projects, tasks, cards and their places, plans, summaries, notifications, settings, and what was left of each plan. The browser keeps what belongs to the page: the open project and agent, the filter, the place on each canvas and in the campus, and prompts that you had begun.

- An agent that was at work is shown as **interrupted**. Press **Go on** on its card or in the notifications, and it carries on where it was. Nothing does that by itself, because it uses the plan.
- The conversations are kept by the agents' own programs. Claude deletes those that nobody has used for 30 days (`cleanupPeriodDays` in its settings). So the app copies the conversations of its cards when half of that time is over, to `conversations` in its data folder. If you write to such an agent later, it goes on in a new conversation that is told what was said. Removing a card removes its copy.
- Not kept: a permission or a question that was open just then, which the agent asks again once it goes on, and what was typed in other forms.

To start the app when you log in to a Mac, save this as `Control Centre.command`, run `chmod +x` on it, and add it in System Settings under General > Login Items:

```sh
#!/bin/zsh -l
cd ~/Desktop/agent_dashboard && npm start   # your folder of this app
```

### Other browsers and your phone

**Any browser on this computer:** run `npm run acc -- link` while the app is running, and open the link that it shows. It works once, within a minute. `npm start` signs in your usual browser by itself, and `npm run acc -- open "Google Chrome"` does the same for another one.

On a Mac you can also just open `http://127.0.0.1:7420`. The first time, macOS asks whether that browser may come in and shows a number, which has to be the one on the page. The question is there because anything on this computer can open that address, also a program that an agent has started, and whoever is in can give permissions.

**A phone or another computer:** press the dots at the top, then “Open on phone”, switch on "Let other devices connect" and scan the code with the camera. A code works once and for ten minutes. After that the phone opens the same address without a code. On an iPhone, "Add to Home Screen" gives it an icon. iOS keeps that page apart from Safari, so it has to be let in once more: press "Copy link" on the computer and paste it there. The same helps on a computer without a camera. If macOS asks whether `node` may accept connections, allow it.

- A device can do what you can do on the page, also give permissions. It cannot let others in. You can remove a device at any time, and it is out at once. In a terminal, `npm run -s acc -- devices` lists them with their ids, and `npm run -s acc -- devices remove <name or id>` removes one.
- **From anywhere, with [Tailscale](https://tailscale.com):** if this computer is connected to it, the page offers two codes. “Tailscale” works wherever the phone is, also at home, as long as Tailscale is on there and signed in to the same network. “Same Wi-Fi” needs nothing on the phone. A browser keeps what lets it in for one address, so a phone that came in by Wi-Fi needs one more code for Tailscale. If your network has access rules, they must allow the phone to reach this computer on port 7420, or 7421 on Linux.
- Others in your Tailscale network can open the page, but without a code from your computer they only see that they are not connected.
- Your computer has to be awake, and the app has to run. While devices may connect, the app keeps a Mac that is plugged in from falling asleep by itself. On battery, or with the lid closed, it sleeps as usual and cannot be reached. On Linux the app does not change when the computer sleeps.
- What the device and the computer send each other is encrypted, with a key of its own for each device. The page itself comes without HTTPS, which a home network cannot offer without installing a certificate on the phone. Someone who controls the network could therefore replace the page, so use the Wi-Fi code on networks you trust. Tailscale encrypts the page on the way as well.

### Agents on another computer

The app and the agents can run on one computer, also one without a screen that you reach over SSH, and you control them from another:

1. On your own computer, run `ssh -L 7420:127.0.0.1:7420 your-server`. The number has to be the same on both sides. If it is taken on your own computer, for example by this app, set another `port` in `config.json` in the data folder of the server and restart the app there.
2. In that SSH session, run `npm run acc -- link` in the folder of the app, and open the link in your own browser within a minute. It works while the SSH connection is open, and all of it goes through SSH.
3. For a phone, or a computer that should connect without SSH, use “Open on phone” on that page, as above. The device connects to the server itself, so it has to be in the same home or office network as the server, or in its Tailscale network.

Prefer Tailscale for step 3. On plain Wi-Fi the page comes over HTTP, so someone who controls that network can change it on the way and then act as you. Tailscale encrypts that way, too.

### Linux

- **With a desktop**, `npm start` opens the page with `xdg-open`, and `npm run acc -- open firefox` in another browser, by its command.
- **Without one**, `npm start` shows a link that signs a browser in once, within a minute. `npm run acc -- link` makes a new one. If the browser is on another computer, see [Agents on another computer](#agents-on-another-computer).
- **No question on the screen.** On a Mac, the system asks whether a new browser may come in. On Linux any program could press the buttons of such a window, also an agent, so only a link from the terminal signs a browser in. While a browser opens, other users of the same computer may be able to see the link in the list of programs. It works only once, but on a computer that you share, prefer `npm run acc -- link`.
- **No windows to choose files and folders.** Type the path; the page completes it.
- **Phones and other computers** come in on the next port, 7421, because Linux does not let two doors share one. If you have a firewall, open it. The address ends in `.local` where Avahi runs, and is a number elsewhere.
- **Data** is in `$XDG_DATA_HOME/agent-control-centre`, usually `~/.local/share/agent-control-centre`.
- The hooks for Claude terminals need `/usr/bin/curl`.

### Summaries

**On the cards**, a small model writes one sentence on what you asked and one on what the agent has done or is doing. A small star marks such a card; point at a text to see the original. While an agent works, the card also says roughly how far it is and what it does at the moment.

- They are written when you send a prompt, when the agent stops and, while it works, after 45 seconds and then less and less often, down to every 5 minutes, and only if something has happened. What fits on a card anyway is not summarised, nor is what is older than three days.
- Each one is a small question to Claude Haiku for Claude, and to the newest Luna model for Codex, so no provider sees what another one was told. With Haiku it was about 3,500 tokens to read and 700 to write; since then a longer text of 5 to 10 sentences comes with it, which stands under Details and, in the campus, on the agent's card. It uses a little of your plan.
- Under Settings you can choose one provider for all of them, for each provider the model that writes them, or switch them off. A larger model writes better and uses more of your plan. Then a card shows the start of the prompt and of the answer. If one cannot be written, for example because a limit is reached, Settings says why, and it is tried again after ten minutes.

**For a project**, one line stands in the bar at the top. Press it to see the rest; Escape or a press elsewhere closes it. On a phone the line is above the agents.

- **The summary**: where the project stands, what to watch, and what to do next.
- **How it got here**: a few paragraphs for when you were away for a while.
- **History**: what each agent came to on each day, and the commits. An agent's line opens its conversation. These are records and not a model's words, so they are always current and use nothing of your plan. Results are kept from when the app first saw the agent; commits go back to the first one.

**For a task**, point at its name, on the dashboard or in the campus (press it on a phone). Its summary shows, with what to watch and what is next, and “Summarise” writes a new one. If you have summaries kept up to date under Settings, those of tasks are written along with the one of their project.

“Summarise” at a project writes the first two, also where no agent is open. It is one question to the same models. They get the latest messages of the open agents, the latest 60 steps of the history, the beginning of the README and the former story, so what is older than those steps is not lost. For a project with ten agents it took 24 seconds. You can close it meanwhile. If a project has agents of several providers, one of them gets the messages of all. Under Settings you can choose which, and have these summaries kept up to date automatically (off at first). A summary says how old it is and whether agents have moved on since. Under Details in an agent's panel, “Summarise” writes about that agent alone, which takes a few seconds.

The steps on a card are not a summary: they come from the agent's own plan. The app turns the plan tool on for agents it starts. In a terminal, newer models have it off; to get it there, start Claude Code with `CLAUDE_CODE_ENABLE_TODO_TOOLS=1`, and set `tools.update_plan.enabled = true` in Codex's `config.toml`.

### Ask about a project

Write into the message bar without choosing anyone, for example “What is happening right now?”. An agent answers just above the bar. It has no card, because it is not one of those that do the work, and it is not counted among them. Each project has one such conversation, and “All projects” has its own. It begins with your first question, goes on where it was, and the plus in its header begins a new one. At the right of the bar you choose which agent and model answers. That holds from your next message on, also in the middle of a conversation.

- It sees the state, task and summary of every agent there, and reads their conversations when a summary is not enough.
- It can add tasks and agents that start later, and read and write files in the project. It asks for permission where the same agent would ask in its own app, and you answer right there.
- **It commits and pushes** when you ask for it: “Commit and push it”. It looks at the changes first, writes the messages, leaves out keys and passwords, and says what it did. If other agents are at work in the folder, their files may be half done, so it asks before it commits those. It is told never to force a push. That is an instruction, not a lock: if it matters to you, protect the branch at the server.
- It cannot prompt, stop or start agents. The app enforces this. For that there is the orchestrator.
- The button at the top right opens it at the side, where you also see which files changed. It uses your plan like any other agent.

If you have started an orchestrator for the project in view, the bar writes to that one instead. The conversation about the project is still in its list.

### Orchestrator

An orchestrator is an agent that directs the others, in one project or in all. Start one from the overview and tell it what you want done. It can read the other agents, give them prompts, answer their questions, interrupt them, start new ones, plan some to follow on others, and write the project summary. Its prompts are marked in the conversations.

It cannot give permissions: those requests always come to you. It also cannot direct another orchestrator, take over a session that needs your decision, start agents in folders where you have none, or have more than five started agents working at once. The app enforces this, not the orchestrator's instructions. It uses your plan like any other agent, and so do the agents it starts.

### An agent is missing

`npm run doctor` looks at this computer and says what is wrong and what to do: Node, the logins of Claude and Codex, the shared Codex server, the port, the Claude accounts, and sessions that run where the app cannot see them. It works while the app is stopped, and changes nothing.

These are not shown:

- **Terminals of other agents**, such as Cursor or Gemini CLI. The app shows only those that you start here.
- **Agents in the cloud**, on other computers or of other users of this one.
- **Sub-agents** that Claude or Codex starts by itself.
- **Codex without its shared server**, for example when started with `--no-daemon`.
- **Claude accounts in other folders** than `~/.claude` or `~/.claude-…`, until you add them.

A Claude terminal in which you pressed ← shows Claude's own list of agents. Its conversation goes on in the background, with a card of its own here, and the card of the terminal rests.

### Claude accounts

The app finds the account in `~/.claude`, and others in folders like `~/.claude-work`, also when you add one while it runs.

```sh
npm run -s acc -- accounts                       # which ones are in use
npm run -s acc -- accounts add ~/somewhere/else  # one in another folder, or one that you took out
npm run -s acc -- accounts remove claude-work    # it stays out from the next start on; its files stay as they are
```

### Claude terminals

```sh
npm run -s acc -- hooks             # shows what would change; changes nothing
npm run -s acc -- hooks install     # adds hooks to your Claude settings, for every account or the one you name
npm run -s acc -- hooks uninstall   # takes them out again
```

With the hooks, permission requests and questions from Claude terminals appear here at once. The terminal asks too, and the first answer counts. Terminals that are already open pick the hooks up without a restart. While the app is stopped, the hooks do nothing. Uninstall them before you delete the app.

### Other agents

```sh
npm run -s acc -- agents                # which ones can be added, and whether they are installed
npm run -s acc -- agents add cursor     # or gemini, opencode, copilot, goose ...
npm run -s acc -- agents add my-agent my-command --acp   # any other that speaks ACP
```

Sign in to the agent in a terminal first, and restart the app after adding it. If the app says that the agent does not answer as an ACP agent, update the agent. Then choose it under "New agent". Three things differ from Claude and Codex: sessions you start in the agent's own terminal do not appear, a prompt has to wait until the current turn is over, and the agent's own settings decide when it asks you.

### Kanvas

If a project has a [Kanvas](https://github.com/XMihura/Kanvas) board, an agent that runs `kanvas start TASK-1` is linked to that task. Its card shows the task, Details in its panel show the text and notes, and the canvas draws which agent's task comes before which. These lines only show the board: they start nothing. Questions asked on the board appear under "Waits for you". "New agent" offers the tasks that are ready to start. You can correct the task there. The app never changes a board.

Everything also works from a terminal while the app is running: `npm run -s acc -- help`. For example, `npm run -s acc -- then "Fix the login" codex "Review what was changed"`, `npm run -s acc -- limits` or `npm run -s acc -- commands "Fix the login"`.

Do not give an agent a general permission for `npm run acc`: with it, the agent can start other agents and answer their permission requests in your place.

## Develop

| Command | What it does | Plan usage |
|---|---|---|
| `npm test` | Unit tests with recorded events and fake providers | None |
| `npm run typecheck` | Type check | None |
| `npm run test:start` | `npm start` on a computer without claude and codex, with an empty home folder: the page opens, the app answers and stops | None |
| `npm run test:ui` | Drives the page in Chrome with scripted agents: conversations, projects and tasks, canvas, agents that follow on each other, commands and limits, changes, Kanvas, an ACP agent, the message bar, questions about a project, codes, orchestrators, summaries, new projects and the history of one, the campus, double-clicks, other browsers and a phone | None |
| `npm run test:live` | Kills and restarts the background process with real agents | A little |
| `npm run test:live-lead` | Claude directs a Codex agent and the other way round; plans and summaries | A little |
| `npm run test:live-publish` | Real Claude and Codex say what is not published, commit and push it in a throwaway repository, and write its story | A little |
| `npm run test:live-next` | Claude and Codex start after each other, decide about the next one and start one of their own | A little |
| `npm run test:live-switch` | One conversation goes from Claude to Codex, back, to a second Claude account and back | A little |
| `npm run test:live-models` | Lists the models of real Claude and Codex, starts with one and changes to another, with a restart in between | A little |
| `npm run test:live-commands` | Commands and limits of real Claude and Codex | A little |
| `npm run test:live-permissions` | New Claude and Codex agents do not ask for routine steps; switches a Claude agent to auto mode and back, with a restart in between | A little |
| `npm run test:live-ui` | Drives the page with real agents | A little |
| `npm run test:live-terminal` | Real Claude terminals: answers, take-over and a killed app, with hooks in a throwaway project | A little |
| `npm run test:live-acp -- <agent>` | Drives one added agent, such as `cursor` | A little of that agent's |
| `npm run check:codex` | Compares the Codex protocol we rely on with the installed server | None |
| `npm run fixtures` | Records new events after a provider update | A little |
