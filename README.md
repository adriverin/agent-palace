# Agent Control Centre

Watch and steer several Claude Code and Codex agents from one page. Others, such as Cursor, Gemini CLI and OpenCode, can be added. It runs on this Mac and uses the logins that the agents already have. Your phone can use it too, if you let it in. See [docs/architecture-proposal.md](docs/architecture-proposal.md) for the design and roadmap.

## Use

```sh
npm install      # once
npm start        # starts everything and opens the page; keep it running
npm run demo     # the same page with scripted agents: no plan usage, nothing saved
```

- **Needs you** lists agents that are held up: permission requests, questions and errors. You can answer them there, most with one click. It stands on the left, below the projects.
- **Projects** are the list on the left. Each has a canvas of its own, and "All projects" shows all of them in short. An orange number says how many agents wait for you there, the grey one how many are open. "Hide" above the list, the button at the top left or ⌘B hides the column with everything in it, and the last two bring it back. Meanwhile the list drops down from the name of the project, as it always does on a phone, and the button at the top left counts what waits for you. "New agent" starts in the project you are looking at.
- **Tasks** group work toward a shared goal. In a project, choose “New task” and enter a title and optional description. You can add agents later by dragging them into a task on the canvas or choosing them in the task’s edit menu. Removing a task removes its subtasks and keeps the agents.
- **Subtasks** are cards you can add to a saved task before anyone starts work. Set a status on the card or drag it between columns in the desktop Kanban view. Each row shows a task’s shared description and progress. In Canvas, arrows connect cards to the subtasks they depend on. “Blocked by” marks a to-do card as blocked until its prerequisites are done. These dependencies only describe the work. The dashboard stores these cards locally and leaves external Kanvas boards unchanged.
- **Agent prompts** start blank when you add an agent to a task or subtask. The launch form shows the descriptions for reference. Write your instructions in “What should it do?” or leave the field empty to prompt the agent later if launching now. Agents can look up their assigned task and its description with `list_tasks`.
- **Cards** are agents. The outline of a badge says which agent it is (Claude is scalloped, Codex a hexagon, others a rounded square, an orchestrator a violet circle). The colour of the whole card and the sign in the badge say its state: orange needs you, blue works, green is finished, red failed, grey rests. A card shows what you asked for, how far the agent is in its own plan, and what has come of it, both in a short sentence (see Summaries below).
- **The message bar** at the bottom writes to one agent, several, everyone on a task or in a project, or the orchestrator. ⌘K puts you there. It says who cannot get the message and why.
- **Commands** such as `/compact` work as in the agent's own app. Type / at the beginning of a prompt to see them (below).
- **Limits**, at the bottom of the left column, show how much is left of each plan (below).
- **On a canvas** you can drag a card, or a task by its title; places are kept, and new agents never move the others. "Tidy up" arranges everything again and can be undone. Drag from the plus at a card's right edge to say what comes next (below). A violet line leads from an orchestrator to the agents it directed. "List" shows the same without a canvas, as a phone always does.
- **The right panel** is the conversation with one agent. Two more tabs lie beside it: Changes, and Details with its summary, plan, task, permissions and what comes next. How many steps of its plan are done also stands next to the tabs. The panel is as wide as you drag its left edge, once for changes and once for the rest. A double-click resets it.
- **Changes**, next to the conversation, shows what Git says changed in the agent's folder: what is not committed, or everything since the branch started. Files that the agent edited with its own tools come first. The rest may come from a command it ran, another agent or you. Click a line number to mention that line in your prompt. The app only reads; it never stages, commits or reverts.
- **Sessions in a Claude terminal** can be read. To also answer their requests here, install the hooks (below). To send prompts, take the session over: when it is idle, "Take over and send" closes it in the terminal and continues here. "Send to a copy" leaves the terminal alone.
- **Open Codex sessions** can be joined. The page and the terminal then both work.
- **Another agent for the same conversation**, for example when the 5-hour limit of one account is reached: choose who goes on next to the button under the prompt, or press "Continue with ..." at the error under "Needs you". The card stays the same, with its name, task, place and lines. See below for what the next agent gets to know.
- **Permissions**: an agent asks here what it would ask in its own app, and nothing else. For Claude that is the mode in your settings or, if they name none, the auto mode that its terminal starts in: Claude checks each step itself, lets routine ones pass and holds back risky ones. Codex and added agents follow their own settings. To decide about every step, choose "Ask me about every step" when you start an agent, or "Ask me" under Details in its panel; "Automatic" there, or "Stop asking for routine steps" under a request, turns that off. A conversation that you resume here keeps what you chose. An orchestrator cannot change it.
- **Stopping the app** stops the Claude agents it launched, and those you added. The next prompt resumes them. Codex agents keep running.

The (i) at the top explains the page in short. Settings, the access token and the database are in `~/Library/Application Support/AgentControlCentre`.

### Ask an agent to plan a project

Try asking an agent started here, “Read the current dashboard plan. Break guest checkout into tasks and subtasks, include acceptance criteria, and link the steps that depend on each other. Leave the work for later.”

The agent can use `list_tasks`, `create_task` and `create_subtask` in its current project. Orchestrators can plan in the projects they direct. These tools add cards directly to the dashboard. They can set an initial status and link prerequisites within a task. They leave existing cards, agent assignments and external Kanvas boards alone.

**Agents can plan tasks** is on by default in Settings. You can switch it off independently of **Agents can start the next one**. Planning itself starts no agents. If an older conversation lacks these tools, start a new agent from the updated dashboard.

### One agent after another

Press the plus at the right edge of a card or a task, or "What comes next" under Details in an agent's panel, and write the prompt of the agent that is to follow. It stands on the canvas with a broken outline until it starts. You can also drag the plus:

- **to an empty place**: plan a new agent there;
- **to a planned one**: that one also waits for this. It starts when all that lead to it have finished;
- **to an agent that runs already**: it gets a prompt when the first one has finished, and not while it is busy itself.

You choose how it starts: **by itself**; when you have said yes under "Needs you" (**Ask me first**); or when **the agent before it decides**. That one is asked when it has finished, and can leave a note or say why nothing should follow. What the agents before it said last is passed on, unless you switch that off. The new agent sees it marked as information, not as an instruction.

- **Finished** means that the agent completed its turn and waits for nothing. An error, an interruption, an open permission or a question at the end does not count. If you mark an agent as done, that counts too. A task has finished when all of its agents have, also the planned ones.
- Each line takes effect once. If you cut a line, nothing starts because of that; the planned agent then waits for you. Click a line to change or remove it, and a planned card to change its prompt, start it now or remove it. Agents that would wait for each other are refused.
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

### Commands

Type / at the beginning of a prompt, in an agent's panel, in the message bar when it writes to one agent, or under "New agent". A list shows what that agent understands in that folder. The arrow keys choose, Tab or Enter completes, Escape closes the list. Where a command needs more words, the list says which.

| Agent | What is listed | Who carries it out |
|---|---|---|
| Claude | Everything that Claude Code offers outside its terminal: its own commands, your skills and commands, and those of plugins and of the project | Claude |
| Codex | `/compact`, `/review`, `/model`, `/plan`, `/goal`, `/fast`, `/init`, `/rename`, `/status`. Skills begin with `$`, as in its terminal | This app: Codex has its commands only in its terminal program, so the app asks its server for the same thing. The rest, such as `/permissions` or `/theme`, is not possible here; the app then says so and sends nothing |
| Others | What the agent announces, once it has been started | The agent |

- A command that only shows or sets something, such as `/usage` or `/model`, is not work: the answer appears in the conversation, but the card keeps its state and its news, and no planned agent starts because of it.
- After `/compact` the agent knows only the summary. The page still shows what was said before.
- A text that begins with a path, such as `/Users/me/file`, is an ordinary prompt.

### Limits

For each account of Claude and for Codex, the left column shows the limit that is closest to its end, by name, and how much of it is left, such as "Week 89% left". When the 5 hours are full again, the week often takes their place. Press "Limits" to see all of them, with the time at which each one is full again. On a phone they are under "All projects". The same stands wherever you choose an agent: under "New agent", and beside the button under a prompt. An account that is used up stands last in that list, and "Continue with ..." under "Needs you" leaves it out.

- The numbers come from Claude and Codex themselves, so they also count what you use in terminals and elsewhere. Asking uses nothing of the plan.
- The app asks when you open the page, after a turn, and every five minutes while a page is open. The round arrow asks at once. If a provider does not answer, the last numbers stay, with their age and the reason.
- The other agents say nothing about limits. With an API key instead of a plan there are none to show.
- The call for Claude's limits is marked as experimental by its maker. If an update takes it away, the page says that it does not know; nothing else depends on it.

### Other browsers and your phone

**Any browser on this Mac:** open `http://127.0.0.1:7420`. The first time, macOS asks whether that browser may come in and shows a number, which has to be the one on the page. `npm start` signs in your usual browser without this question, and `npm run acc -- open "Google Chrome"` does the same for another one while the app is running. The question is there because anything on this Mac can open that address, also a program that an agent has started, and whoever is in can give permissions.

**A phone or another computer on the same network:** press the phone at the top, switch on "Let devices on this network connect" and scan the code with the camera. A code works once and for ten minutes. After that the phone opens the same address without a code. On an iPhone, "Add to Home Screen" gives it an icon. iOS keeps that page apart from Safari, so it has to be let in once more: press "Copy link" on the Mac and paste it there. The same helps on a computer without a camera. If macOS asks whether `node` may accept connections, allow it.

- A device can do what you can do on the page, also give permissions. It cannot let others in. You can remove a device at any time, and it is out at once.
- Your Mac has to be awake, and the app has to run. Nothing goes through the internet, so it does not work from elsewhere.
- What the device and the Mac send each other is encrypted, with a key of its own for each device. The page itself comes without HTTPS, which a home network cannot offer without installing a certificate on the phone. Someone who controls the network could therefore replace the page. Use it on networks you trust, and switch it off elsewhere.

### Summaries

**On the cards**, a small model writes one sentence on what you asked and one on what the agent has done or is doing. A small star marks such a card; point at a text to see the original. While an agent works, the card also says roughly how far it is and what it does at the moment.

- They are written when you send a prompt, when the agent stops and, while it works, after 45 seconds and then less and less often, down to every 5 minutes, and only if something has happened. What fits on a card anyway is not summarised, nor is what is older than three days.
- Each one is a small question to Claude Haiku for Claude, and to the newest Luna model for Codex, so no provider sees what another one was told. With Haiku it was about 3,500 tokens to read and 700 to write. It uses a little of your plan.
- Under Settings you can choose one provider for all of them, or switch them off. Then a card shows the start of the prompt and of the answer. If one cannot be written, for example because a limit is reached, Settings says why, and it is tried again after ten minutes.

**For a project**, "Summarise" next to a project writes what each agent is after, how far it is and what comes next. For two or more agents it also writes where the project stands, what to watch and what to do next. Under Details in an agent's panel it does this for that agent alone. It takes about four seconds and is one small question to the same models. If a project has agents of several providers, one of them gets the latest messages of all. Under Settings you can choose which, and have these summaries kept up to date automatically (off at first). A summary says how old it is and whether agents have moved on since.

The steps on a card are not a summary: they come from the agent's own plan. The app turns the plan tool on for agents it starts. In a terminal, newer models have it off; to get it there, start Claude Code with `CLAUDE_CODE_ENABLE_TODO_TOOLS=1`, and set `tools.update_plan.enabled = true` in Codex's `config.toml`.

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
| `npm run test:ui` | Drives the page in Chrome with scripted agents: conversations, projects and tasks, canvas, agents that follow on each other, commands and limits, changes, Kanvas, an ACP agent, the message bar, orchestrators, summaries, other browsers and a phone | None |
| `npm run test:live` | Kills and restarts the background process with real agents | A little |
| `npm run test:live-lead` | Claude directs a Codex agent and the other way round; plans and summaries | A little |
| `npm run test:live-next` | Claude and Codex start after each other, decide about the next one and start one of their own | A little |
| `npm run test:live-switch` | One conversation goes from Claude to Codex, back, to a second Claude account and back | A little |
| `npm run test:live-commands` | Commands and limits of real Claude and Codex | A little |
| `npm run test:live-permissions` | New Claude and Codex agents do not ask for routine steps; switches a Claude agent to auto mode and back, with a restart in between | A little |
| `npm run test:live-ui` | Drives the page with real agents | A little |
| `npm run test:live-terminal` | Real Claude terminals: answers, take-over and a killed app, with hooks in a throwaway project | A little |
| `npm run test:live-acp -- <agent>` | Drives one added agent, such as `cursor` | A little of that agent's |
| `npm run check:codex` | Compares the Codex protocol we rely on with the installed server | None |
| `npm run fixtures` | Records new events after a provider update | A little |
