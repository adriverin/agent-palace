# Agent Control Centre

Watch and steer several Claude Code and Codex agents from one page. Others, such as Cursor, Gemini CLI and OpenCode, can be added. It runs on this Mac and uses the logins that the agents already have. Your phone can use it too, if you let it in. See [docs/architecture-proposal.md](docs/architecture-proposal.md) for the design and roadmap.

## Use

```sh
npm install      # once
npm start        # starts everything and opens the page; keep it running
npm run demo     # the same page with scripted agents: no plan usage, nothing saved
```

- **Needs you** lists agents that are held up: permission requests, questions and errors. You can answer them there, most with one click. It stands on the left under “Notifications”, together with what has finished; the number there says how many wait for you.
- **Projects** are the other list on the left, with a search that also finds those where nothing is open any more. Each has a canvas of its own, and "All projects" shows all of them in short. An orange number says how many agents wait for you there, the grey one how many are open. The button at the top left or ⌘B hides the column with everything in it, and brings it back. On a canvas the column lies on top, so nothing moves when it comes or goes; a list makes room for it. Meanwhile the list drops down from the name of the project, as it always does on a phone, and the button at the top left counts what waits for you. "New agent" starts in the project you are looking at.
- **A new project** begins with the plus beside that search. Choose its folder: on the Mac, “Choose…” opens the window of macOS, which can also make a new one. Or write the path; if there is no such folder yet, it is made. A new or empty folder gets Git, unless you switch that off, and one with something in it is left as it is. The project is called like its folder and stays on the list without agents, until you take it off. The folder is never deleted. Folders where agents already are need no adding: they are projects by themselves.
- **Tasks** group work toward a shared goal. In a project, choose “New task” and enter a title and optional description. You can add agents later by dragging them into a task on the canvas or choosing them in the task’s edit menu. Removing a task removes its cards that have not started, after a question, and keeps the agents.
- **General** is the task of every agent that you gave no other one. Each project gets it when it is needed, it stands last, and it goes away when it is empty. You can rename and describe it, but not remove it.
- **Subtasks** are agents that have not started. “Add subtask” writes a card with a title and a description, and **the description is the prompt**. Nothing runs until that prompt is sent, and then the same card goes on as the agent, at its place and with its code. There are three ways to start one:
  - **You do.** Press Start on the card. Or open the card: it opens like a conversation, with the description in the prompt field, where you can read it, change it and send it. Changes are kept with the card. The agent and its model are chosen beside it.
  - **It follows another agent or task.** Choose what it waits for in the form or in its panel, or draw a line to it on the canvas. When that has finished, it starts by itself, asks you first, or the agent before it decides. You set this for each card.
  - **An orchestrator does**, or an agent that you ask to start one. Both can name it by its code.
- **Kanban** shows the cards of each task in columns, which follow from the agents: not started is “To do”, started is “In progress”, and finished is “In review”. Only you mark something as done. Dropping a card on “In progress” starts it. External Kanvas boards stay as they are.
- **Agent prompts** start blank when you start an agent with “New agent” or add one to a task. The launch form shows the description of the task for reference. Write your instructions in “What should it do?”, or leave the field empty and write to the agent later. Agents can look up their task and its description with `list_tasks`.
- **Cards** are agents. The outline of a badge says which agent it is (Claude is scalloped, Codex a hexagon, others a rounded square, an orchestrator a violet circle). The colour of the whole card and the sign in the badge say its state: orange needs you, blue works, green is finished, red failed, grey rests. A card shows what you asked for, how far the agent is in its own plan, and what has come of it, both in a short sentence (see Summaries below).
- **Codes** name every piece of work, by the rule that Kanvas uses. A task gets a prefix from its title (“Upload to GitHub” is `UTG`), and everything in it is numbered: `UTG-01`, `UTG-02`. A subtask keeps its code when its agent starts. Those in “General” are `G-01`, `G-02` and so on in each project. One that is linked to a Kanvas board shows the ID from there. A code stays when a task is renamed, and the search finds it. Beside it stands the title: the one you gave, else a short one from the agent’s first summary.
- **The message bar** at the bottom talks about the project in view (see “Ask about a project” below). Choose someone else at its left to write to one agent, several, everyone on a task or in a project, or the orchestrator. ⌘K puts you there. It says who cannot get the message and why.
- **Commands** such as `/compact` work as in the agent's own app. Type / at the beginning of a prompt to see them (below).
- **Limits**, at the bottom of the left column, show how much is left of each plan once you open them (below).
- **On a canvas** you can drag a card, or a task by its title; places are kept, and new agents never move the others. "Tidy up" arranges everything again and can be undone. Drag from the plus at a card's right edge to say what comes next (below). A violet line leads from an orchestrator to the agents it directed. "List" shows the same without a canvas, as a phone always does.
- **The right panel** is the conversation with one agent. Two more tabs lie beside it: Changes, and Details with its summary, plan, task, permissions and what comes next. How many steps of its plan are done also stands next to the tabs. The panel is as wide as you drag its left edge, once for changes and once for the rest. A double-click resets it.
- **Changes**, next to the conversation, shows what Git says changed in the agent's folder: what is not committed, or everything since the branch started. Files that the agent edited with its own tools come first. The rest may come from a command it ran, another agent or you. Click a line number to mention that line in your prompt. The app only reads; it never stages, commits or reverts.
- **Sessions in a Claude terminal** can be read. To also answer their requests here, install the hooks (below). To send prompts, take the session over: when it is idle, "Take over and send" closes it in the terminal and continues here. "Send to a copy" leaves the terminal alone.
- **Open Codex sessions** can be joined. The page and the terminal then both work.
- **Another agent for the same conversation**, for example when the 5-hour limit of one account is reached: choose who goes on next to the button under the prompt, or press "Continue with ..." at the error under "Needs you". The card stays the same, with its name, task, place and lines. See below for what the next agent gets to know.
- **Permissions**: an agent asks here what it would ask in its own app, and nothing else. For Claude that is the mode in your settings or, if they name none, the auto mode that its terminal starts in: Claude checks each step itself, lets routine ones pass and holds back risky ones. Codex and added agents follow their own settings. To decide about every step, choose "Ask me about every step" when you start an agent, or "Ask me" under Details in its panel; "Automatic" there, or "Stop asking for routine steps" under a request, turns that off. A conversation that you resume here keeps what you chose. An orchestrator cannot change it.
- **Stopping the app** stops the Claude agents it launched, and those you added. The next prompt resumes them. Codex agents keep running.

“How it works”, under the dots at the top, explains the page in short. Past conversations, Settings and “Open on a phone” are there too. Settings, the access token and the database are in `~/Library/Application Support/AgentControlCentre`.

### Game Visualisation

The same dashboard as a place to walk through. Each project is a building, each task a room and each agent somebody at a desk. Those who direct others or talk with you about a project sit in its office, and those for all projects in the headquarters. On a computer or a tablet, press **Game Visualisation** at the top, or **G**. The same key brings the cards back. What is open and what you were typing stay as they are. The first visit shows all buildings from above, and each later one begins where you stood.

- **Walk** with the arrows or WASD, and hold Shift to run. Or click where you want to go. Drag to look around, scroll or pinch to zoom, and press 1 to 4 for the whole campus, a building, a room or a desk.
- **Talk** to the agent beside you with E or Enter. That opens the usual panel, with the conversation, the changes and the permissions. At the desk of a subtask it opens the card that has not started. Elsewhere, E shows what goes on in the room or the building, with the usual actions: add a subtask or an agent, write to everyone, edit the task.
- **See what needs you**: it is orange on the map, and counted at the top. Press the count for a list, or N to go to the next one. The list of projects, the notifications and the message bar are where they always are. A project that you choose in the list is where the character goes, and the project whose building you stand in is the one that the message bar talks about.
- **Find** a project, task or agent with /, by its name, code, model or state. Enter jumps there, ⇧↩ walks, and ⌘↩ opens it at once.
- **Campus settings** changes the sign, colour and style of a building or room, and its place: choose it on the small map. In the list of a room, **Move** gives an agent another free desk there. Each change can be undone until you close or reload the page, except where something else has taken the old place meanwhile. The project itself keeps its name. A place where nothing is open any more stays until you clear it, which cannot be undone.

A new project or task gets free land next to the others, and nothing that stands is moved for it. All of it is drawn by your browser from what the dashboard knows already: it calls no model and uses nothing of your plans. The app keeps only decisions, such as which plot and which colour. Streets, trees and furniture follow from those and from a few random numbers that are kept with them, so that every screen draws the same.

**Export** and **Import**, in the campus settings, are for keeping a campus in Git, copying a project's set-up, or giving it to somebody. An export is one text file in JSON, in one of three sizes: a *blueprint* has the places, tasks and kinds of agents, a *template* also the prompts and what comes after what, and a *snapshot* also how far each agent is and what was said. Accounts and settings are never in it. What looks like a folder, a password, a key or your name is masked. That works by how things look and no filter finds everything, so read the file before you share it. Chrome can save the file. In other browsers, copy the text.

An import shows first what is in the file. You choose the name and the folder for each project, and which of your agents and models take over. Then they arrive as cards marked “Imported”. **Nothing starts**, no permission comes along, and only you can start them. What they plan in turn also waits for you. Somebody else may have written their prompts, so Start on such a card opens it with all of its prompt, and the button that sends it comes after the last line. [The format](docs/campus-format.md) is described in full.

The first start with the campus writes a copy of your database to `backups/before-campus.db` in `~/Library/Application Support/AgentControlCentre`. To go back to an older version, stop the app, move `metadata.db` away together with `metadata.db-wal` and `metadata.db-shm` if they are there, and copy that file to `metadata.db`; what happened since is not in it.

Try it with `npm run demo`, or `npm run demo -- --many` for 30 projects with more than 400 scripted agents.

### Ask an agent to plan a project

Try asking an agent started here, “Read the current dashboard plan. Break guest checkout into tasks and subtasks, include acceptance criteria, and link the steps that depend on each other. Leave the work for later.”

The agent can use `list_tasks`, `create_task` and `create_subtask` in its current project. Orchestrators can plan in the projects they direct. These tools add cards directly to the dashboard. For each subtask an agent writes the prompt, and can say which agent and model does it, what it waits for, and how it starts then. They leave existing cards and external Kanvas boards alone. The first prompt of a subtask that an agent wrote says so, unless you opened the card and sent it yourself.

**Agents can plan tasks** is on by default in Settings. You can switch it off independently of **Agents can start the next one**. Planning itself starts no agents: a subtask that would follow at once, because what it waits for has finished already, asks you first. If an older conversation lacks these tools, start a new agent from the updated dashboard.

### One agent after another

Press the plus at the right edge of a card or a task, or "What comes next" under Details in an agent's panel, and write the prompt of the agent that is to follow. It stands on the canvas with a broken outline until it starts. You can also drag the plus:

- **to an empty place**: plan a new agent there;
- **to a planned one**: that one also waits for this. It starts when all that lead to it have finished;
- **to an agent that runs already**: it gets a prompt when the first one has finished, and not while it is busy itself.

You choose how it starts: **by itself**; when you have said yes under "Needs you" (**Ask me first**); or when **the agent before it decides**. That one is asked when it has finished, and can leave a note or say why nothing should follow. What the agents before it said last is passed on, unless you switch that off. The new agent sees it marked as information, not as an instruction.

- **Finished** means that the agent completed its turn and waits for nothing. An error, an interruption, an open permission or a question at the end does not count. If you mark an agent as done, that counts too. A task has finished when all of its agents have, also the planned ones.
- Each line takes effect once. If you cut a line, nothing starts because of that; the planned agent then waits for you. Click a line to change or remove it, and a card that has not started to change its prompt, start it now or remove it. Agents that would wait for each other are refused.
- **An agent can start one of its own**, if you ask it to: "when you are done, let another agent review this". It gets a card like any other. The app allows this only in the same folder, with no more rights than the agent has itself, and for at most three at a time. An agent that was started this way can only propose the next one, so a chain cannot grow without you. What waits for your yes, an agent cannot start. Under Settings you can switch all of this off.
- Agents get this ability when they are started or resumed here. One in a terminal can be followed by others, but cannot decide or start any. Codex also has sub-agents of its own, which are not shown here. Its usual models tell the two apart; the smallest one often does not.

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

### Choosing the model

Under "New agent", "What comes next" and "Start an orchestrator", the list below the agents shows the models of the one you chose. Beside the button under a prompt, a second list next to the agents changes the model of a conversation: choose one and send, and it answers that prompt and all that follow.

| Agent | What is listed |
|---|---|
| Claude | What Claude Code offers this account, with earlier models apart. Your own settings can limit it |
| Codex | What its server offers your account |
| Others | What the agent offers, once one has been started since the app began. Before that you can type the name |

- **Your default** names no model, so the agent uses the one from its own settings. The app cannot see which one that is before the agent has started.
- "Another one…" takes the name of a model that is not listed.
- The lists come from the agents themselves, so new models appear without an update of this app. Asking uses nothing of the plan.
- If the agent is at work, Claude changes at its next step, and Codex with its next turn.
- The choice stays with the conversation, also when it is closed and resumed, or when another Claude account goes on with it. An agent of another kind starts with its own default, unless you choose there, too.
- A long conversation has to be read again by the new model, which uses more of the plan once.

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

Press "Limits" at the bottom of the left column to see, for each account of Claude and for Codex, how much is left of every limit and when it is full again. Until then the column shows only the word. On a phone they are under "All projects". Wherever you choose an agent, under "New agent" and beside the button under a prompt, stands the limit that is closest to its end, such as "Week 89% left". When the 5 hours are full again, the week often takes their place. An account that is used up stands last in that list, and "Continue with ..." under "Needs you" leaves it out.

- The numbers come from Claude and Codex themselves, so they also count what you use in terminals and elsewhere. Asking uses nothing of the plan.
- The app asks when you open the page, after a turn, and every five minutes while a page is open. The round arrow asks at once. If a provider does not answer, the last numbers stay, with their age and the reason.
- The other agents say nothing about limits. With an API key instead of a plan there are none to show.
- The call for Claude's limits is marked as experimental by its maker. If an update takes it away, the page says that it does not know; nothing else depends on it.

### Other browsers and your phone

**Any browser on this Mac:** open `http://127.0.0.1:7420`. The first time, macOS asks whether that browser may come in and shows a number, which has to be the one on the page. `npm start` signs in your usual browser without this question, and `npm run acc -- open "Google Chrome"` does the same for another one while the app is running. The question is there because anything on this Mac can open that address, also a program that an agent has started, and whoever is in can give permissions.

**A phone or another computer:** press the dots at the top, then “Open on a phone”, switch on "Let other devices connect" and scan the code with the camera. A code works once and for ten minutes. After that the phone opens the same address without a code. On an iPhone, "Add to Home Screen" gives it an icon. iOS keeps that page apart from Safari, so it has to be let in once more: press "Copy link" on the Mac and paste it there. The same helps on a computer without a camera. If macOS asks whether `node` may accept connections, allow it.

- A device can do what you can do on the page, also give permissions. It cannot let others in. You can remove a device at any time, and it is out at once.
- **From anywhere, with [Tailscale](https://tailscale.com):** if this Mac is connected to it, the page offers two codes. “Anywhere, with Tailscale” works wherever the phone is, also at home, as long as Tailscale is on there and signed in to the same network. “On the same Wi-Fi” needs nothing on the phone. A browser keeps what lets it in for one address, so a phone that came in by Wi-Fi needs one more code for Tailscale. If your network has access rules, they must allow the phone to reach this Mac on port 7420.
- Others in your Tailscale network can open the page, but without a code from your Mac they only see that they are not connected.
- Your Mac has to be awake, and the app has to run. While devices may connect, the app keeps a Mac that is plugged in from falling asleep by itself. On battery, or with the lid closed, it sleeps as usual and cannot be reached.
- What the device and the Mac send each other is encrypted, with a key of its own for each device. The page itself comes without HTTPS, which a home network cannot offer without installing a certificate on the phone. Someone who controls the network could therefore replace the page, so use the Wi-Fi code on networks you trust. Tailscale encrypts the page on the way as well.

### Summaries

**On the cards**, a small model writes one sentence on what you asked and one on what the agent has done or is doing. A small star marks such a card; point at a text to see the original. While an agent works, the card also says roughly how far it is and what it does at the moment.

- They are written when you send a prompt, when the agent stops and, while it works, after 45 seconds and then less and less often, down to every 5 minutes, and only if something has happened. What fits on a card anyway is not summarised, nor is what is older than three days.
- Each one is a small question to Claude Haiku for Claude, and to the newest Luna model for Codex, so no provider sees what another one was told. With Haiku it was about 3,500 tokens to read and 700 to write. It uses a little of your plan.
- Under Settings you can choose one provider for all of them, or switch them off. Then a card shows the start of the prompt and of the answer. If one cannot be written, for example because a limit is reached, Settings says why, and it is tried again after ten minutes.

**For a project**, one line stands in the bar at the top. Press it to see the rest; Escape or a press elsewhere closes it. On a phone the line is above the agents.

- **The summary**: where the project stands, what to watch, and what to do next.
- **How it got here**: a few paragraphs for when you were away for a while.
- **History**: what each agent came to on each day, and the commits. An agent's line opens its conversation. These are records and not a model's words, so they are always current and use nothing of your plan. Results are kept from when the app first saw the agent; commits go back to the first one.

“Summarise” there writes the first two, also where no agent is open. It is one question to the same models. They get the latest messages of the open agents, the latest 60 steps of the history, the beginning of the README and the former story, so what is older than those steps is not lost. For a project with ten agents it took 24 seconds. You can close it meanwhile. If a project has agents of several providers, one of them gets the messages of all. Under Settings you can choose which, and have these summaries kept up to date automatically (off at first). A summary says how old it is and whether agents have moved on since. Under Details in an agent's panel, “Summarise” writes about that agent alone, which takes a few seconds.

The steps on a card are not a summary: they come from the agent's own plan. The app turns the plan tool on for agents it starts. In a terminal, newer models have it off; to get it there, start Claude Code with `CLAUDE_CODE_ENABLE_TODO_TOOLS=1`, and set `tools.update_plan.enabled = true` in Codex's `config.toml`.

### Ask about a project

Write into the message bar without choosing anyone, for example “What is happening right now?”. An agent answers just above the bar. It has no card, because it is not one of those that do the work, and it is not counted among them. Each project has one such conversation, and “All projects” has its own. It begins with your first question, goes on where it was, and the plus in its header begins a new one. At the right of the bar you choose which agent and model answers. That holds from your next message on, also in the middle of a conversation.

- It sees the state, task and summary of every agent there, and reads their conversations when a summary is not enough.
- It can add tasks and subtasks, and read and write files in the project. It asks for permission where the same agent would ask in its own app, and you answer right there.
- **It commits and pushes** when you ask for it: “Commit and push it”. It looks at the changes first, writes the messages, leaves out keys and passwords, and says what it did. If other agents are at work in the folder, their files may be half done, so it asks before it commits those. It is told never to force a push. That is an instruction, not a lock: if it matters to you, protect the branch at the server.
- It cannot prompt, stop or start agents. The app enforces this. For that there is the orchestrator.
- The button at the top right opens it at the side, where you also see which files changed. It uses your plan like any other agent.

If you have started an orchestrator for the project in view, the bar writes to that one instead. The conversation about the project is still in its list.

### Orchestrator

An orchestrator is an agent that directs the others, in one project or in all. Start one from the overview and tell it what you want done. It can read the other agents, give them prompts, answer their questions, interrupt them, start new ones, plan some to follow on others, and write the project summary. Its prompts are marked in the conversations.

It cannot give permissions: those requests always come to you. It also cannot direct another orchestrator, take over a session that needs your decision, start agents in folders where you have none, or have more than five started agents working at once. The app enforces this, not the orchestrator's instructions. It uses your plan like any other agent, and so do the agents it starts.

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

If a project has a [Kanvas](https://github.com/XMihura/Kanvas) board, an agent that runs `kanvas start TASK-1` is linked to that task. Its card shows the task, Details in its panel show the text and notes, and the canvas draws which agent's task comes before which. These lines only show the board: they start nothing. Questions asked on the board appear under "Needs you". "New agent" offers the tasks that are ready to start. You can correct the task there. The app never changes a board.

Everything also works from a terminal while the app is running: `npm run -s acc -- help`. For example, `npm run -s acc -- then "Fix the login" codex "Review what was changed"`, `npm run -s acc -- limits` or `npm run -s acc -- commands "Fix the login"`.

## Develop

| Command | What it does | Plan usage |
|---|---|---|
| `npm test` | Unit tests with recorded events and fake providers | None |
| `npm run typecheck` | Type check | None |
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
