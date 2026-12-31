# Agent Control Centre: research and architecture proposal

Status: agreed on 2026-12-22. Phases 0 to 6 are complete; results are in `poc/README.md` and section 9.
Researched 2026-12-22 against Claude Code 2.1.356, Agent SDK 0.3.356, Codex CLI 0.177.4 and Codex daemon 0.179.0. Phase 5 used Kanvas 0.5.0, version 1 of the Agent Client Protocol (ACP) and OpenCode 2.6.7.

Evidence labels used below:

- **Verified**: observed on this machine, by read-only probes or by the phase 0 scripts.
- **Documented**: stated in official docs or the published source, not exercised here.

## 1. Recommendation

Build one long-running local Node process that talks to each provider through its native interface:

- **Claude:** the Agent SDK for sessions we launch or resume, `claude agents --json` for discovery, hooks for sessions running in terminals.
- **Codex:** a client of the *shared* Codex app-server daemon, over its Unix socket.
- **Others, such as Cursor, Gemini CLI and OpenCode:** one adapter for the [Agent Client Protocol](https://agentclientprotocol.com), which about 40 agents speak.

The browser UI is a separate, disposable client of that process. Build the inbox and agent cards first, then the canvas.

## 2. Assumptions in the brief that need changing

1. **Existing sessions are not equal across providers.** A Codex session on the shared daemon can be watched and controlled by a second client. A Claude session in a terminal can be discovered and read, but has no documented way to be prompted as the user or interrupted from outside.
2. **"Idle" does not mean "done".** Neither provider reports task completion for ordinary sessions. A finished turn means "your move". Execution state comes from the provider; task state comes from you.
3. **Codex does not say when it is waiting for an answer.** Its question arrives inside an ordinary message, sometimes with structured options (`agentMessage.questions`) and sometimes as plain text. The turn then ends and the status is just `idle` (verified). Every ended turn has to reach the inbox, and messages must be checked for questions.
4. **The backend must outlive the UI.** Claude SDK sessions are child processes of whatever launched them. If that is a dev server with hot reload, every reload kills the agents.
5. **SQLite should not hold conversations.** Both providers already persist them. Copying them creates a second, stale source of truth.
6. **The inbox, not the canvas, delivers "manage by exception".** The canvas adds spatial memory and dependencies, which matter once the communication layer works.
7. **Part of this already exists.** `claude agents` and `codex agents` each cover their own provider. Nimbalyst (MIT), Happy (MIT), Paradev (MIT), Emdash (Apache-2.0) and Vibe Kanban (Apache-2.0) run several providers. None were tested here. Trying one first is a cheap way to check that this is worth building.

## 3. What each kind of session allows

| Capability | Claude, launched or resumed by us | Claude, already in a terminal | Codex, on the shared daemon | Codex, on a private server (such as a terminal started with `-c`) |
|---|---|---|---|---|
| Discover | Yes | Yes, `claude agents --json` (verified) | Yes, `thread/list` (verified) | History only |
| Execution state | Yes, `session_state_changed` | Yes: busy, idle, waiting, plus `waitingFor` (busy and idle verified) | Yes, `thread/status/changed` (`idle` verified) | No, shows `notLoaded` |
| Read conversation | Yes | Yes, `getSessionMessages()` | Yes | Yes, stored history |
| Live tool activity | Yes, message stream | Through hooks | Yes, `item/*` events | No |
| Send a prompt | Yes | Not as the user; take it over first | Yes, `turn/start` | Only after resuming it on the daemon |
| Redirect mid-turn | Yes, streaming input | No | Yes, `turn/steer` | No |
| Approve or reject | Yes, `canUseTool` | Yes, `PermissionRequest` hook | Yes, `requestApproval` | No |
| Answer a question | Yes, `AskUserQuestion` | Yes, `PermissionRequest` hook | Yes, as the next prompt | No |
| Interrupt | Yes, `interrupt()` | No | Yes, `turn/interrupt` | No |

Phase 0 verified every "Yes" for sending, redirecting, approving, answering and interrupting.

Findings behind the table:

- **The running Codex TUI is connected to the shared daemon** (verified by matching sockets). A private app-server reported `notLoaded` for the same thread that the daemon reported as `idle`. Spawning our own `codex app-server` would therefore show wrong state.
- **Codex sends approvals to every client on the thread, and the first answer wins** (verified with two app clients, and with the app plus a real terminal). Answering in one clears the other. If the app disconnects, the agent keeps running and a pending approval is delivered again on reconnect.
- **A Codex terminal started with a `-c` override runs a private server** (verified). The app and that terminal then drove one thread without seeing each other. Rule: attach only to threads in `thread/loaded/list`; for any other thread, ask whether it is open elsewhere, and offer a fork.
- **Overriding `approvals_reviewer` on `codex resume` forks the thread** (verified). A plain resume joins it.
- **Your Codex settings use `approvals_reviewer = "auto_review"`.** Codex then decides approvals itself and no client is asked. The inbox stays empty for those threads, so the card should say that approvals are automatic.
- **For Claude terminals, use the `PermissionRequest` hook for questions as well.** The terminal and the app both show the prompt and either can answer. The documented `PreToolUse` route also works, but blocks the terminal while it waits.
- **A Claude hook request stays open after you answer in the terminal** (verified). Clear the inbox item when the matching `PostToolUse` or `Stop` event arrives, or when the session list no longer says `waiting`. After a refusal in the terminal the connection closes by itself.
- **Claude's own background sessions (`claude --bg`) have the best state reporting**, including `done` and `blocked`. They have no documented way to reply from another program, so the SDK is the better launch path.
- **Claude's cross-session socket is not a substitute for prompting.** Messages arrive marked as coming from another session and cannot approve anything.
- **An agent behind ACP is only visible when this app started it.** The protocol runs over the agent's standard input and output, so sessions in its own terminal or editor cannot be found or joined. Its past conversations can be listed and resumed if the agent supports that. The app cannot see whether one is open elsewhere, so it asks first.
- **Two processes must never drive one Claude session.** The docs warn that both write to one transcript and messages can go missing. Rule: refuse to resume while a live process owns the session, and offer a fork instead.

## 4. Authentication, billing and terms

| | Claude | Codex |
|---|---|---|
| Sign-in found | Claude Pro, on both config directories (verified) | ChatGPT Plus (verified) |
| What usage draws on | Plan limits, for the SDK and `claude -p` while signed in with the plan | ChatGPT plan limits |
| Extra API charges | None expected without an API key | None expected without an API key |
| Personal local use | Allowed; limits "assume ordinary, individual usage" | Allowed for local and open-source apps |
| Giving it to others | May not offer claude.ai login without approval | Never permitted for commercial or hosted services; OpenAI recommends Sign in with ChatGPT |

Consequences for the design:

- **Quota is the real cost.** Parallel agents use the same limits proportionally faster. Codex exposes its limits (5% of the 5-hour window and 2% of the weekly one at the time of the probe), so the UI should show them (done, see "Commands and limits" in section 8).
- **`ANTHROPIC_API_KEY` overrides the subscription.** Remove it from the environment of launched agents unless API billing is chosen, and show the active account on each card.
- **Never use Claude's `--bare` mode.** It ignores subscription login.
- **The app never handles credentials.** Sign-in stays in `claude auth login` and `codex login`.
- **Policy risk:** Anthropic announced a separate treatment of SDK usage, then paused it on 2026-06-15. Its Help Center still says "for now". Keep the launch method replaceable.
- **Two Claude accounts are in use** (`~/.claude` and `~/.claude-account2`), each with live sessions. The adapter needs one instance per config directory.

## 5. Architecture

```
Browser UI (React)
   |  WebSocket, loopback only, token required
Control daemon (Node, TypeScript)
   |-- core: registry, state, inbox, audit log --- SQLite (metadata only)
   |-- Claude adapter, one per config directory
   |      |-- Agent SDK --------------- sessions we own
   |      |-- claude agents --json ---- discovery and status, polled
   |      '-- private Unix socket ----- hooks of terminal sessions
   |-- Codex adapter
   |      '-- Unix socket ------------- shared Codex daemon
   |-- ACP adapter, one per added agent
   |      '-- one process per session - standard input and output
   |-- Kanvas boards, read only
   |-- Chain ------------------------ planned agents, and what starts them
   |-- Control ---------------------- what an orchestrator may do
   |-- Helper ----------------------- handoffs for ordinary agents
   |-- task-tools ------------------- project planning for both roles
   '------ WebSocket, own key ------- mcp.ts, started by the agent that uses it
```

### Adapter contract

```ts
interface ProviderAdapter {
  readonly id: string;                        // one per account or agent: "claude", "claude-account2", "cursor"
  readonly canAsk?: boolean;                  // false: a launch cannot insist on asking you
  start(sink, follow: string[]): Promise<void>; // events go to the sink; follow = sessions from before a restart
  stop(): Promise<void>;
  launch(options): Promise<string>;           // also makes a copy of a conversation (forkOf)
  attach(id, { confirmed, cwd }): Promise<void>; // throws if unsafe, or if you must confirm a risk
  release(id): Promise<void>;
  send(id, text): Promise<void>;              // redirects the running turn, or starts one
  respond(id, requestId, answer): Promise<void>;
  interrupt(id): Promise<void>;
  setApprovals?(id, 'ask' | 'automatic'): Promise<void>; // only where the provider has a safe mode of its own
  adopt?(id, from: ProviderAdapter): Promise<void>; // takes a whole conversation over from another account
  history(id, { limit, cwd }): Promise<HistoryItem[]>;
  listStored({ limit }): Promise<StoredSession[]>;
  capabilities(id): Capabilities;             // per session, not per provider
  oneOff?(prompt, schema): Promise<unknown>;  // one question without tools or a session, for summaries
  commands?({ cwd, nativeId }): Promise<Command[]>; // what a prompt can begin with, such as /compact
  usage?(): Promise<Usage>;                   // what is left of the plan; must not use any of it
}
```

Capabilities belong to the session because the table in section 3 differs by how a session was started. The UI disables what a session cannot do and says why.

`launch` and `attach` also take a tool server and extra instructions. Ordinary agents can use the handoff tools (phase 8). Only orchestrators get the tools to direct others and the extra instructions. Both roles can use the dashboard planning tools.

Every `AgentEvent` keeps the untouched provider payload in `raw`, so provider-specific features stay reachable.

### State model

| Axis | Values | Source |
|---|---|---|
| Connection | `live`, `stored`, `disconnected` | Adapter |
| Execution | `working`, `waiting_permission`, `waiting_input`, `idle`, `failed`, `unknown` | Provider |
| Task | `active`, `needs_review`, `done` | You; the app may only suggest `needs_review` |

Each value is stored with its evidence: `observed` (the provider said so), `inferred` (we deduced it) and a timestamp. A stale value becomes `unknown` instead of keeping its last colour.

Rules learned in phase 0:

- A dead process overrides its last reported state. A killed Claude session's last word was `running`.
- For Codex, `waiting_input` is `inferred` from a question in the last message.
- `working` with no events for a while is shown as "no recent activity". Codex threads twice stayed `active` for 45 to 90 seconds without progress.
- Hook events from all terminals of an account arrive at one address, so always match them by session.

Rules learned in phase 1:

- Nothing about a session's state is restored from the database. After a restart it is `unknown` until an adapter reports it.
- Codex request ids restart with its server, so ours include the item id. An old answer can never approve a newer request.
- A session that was already idle when first seen has been idle for an unknown time, and is shown that way.
- Claude's own suggestion for "allow in this session" also turns on accepting every edit. The app applies only the narrow rule and says what it covers.

Rules learned in phase 3:

- Hold a permission request only for sessions in a terminal. `claude -p` shows no prompt, so a script would wait for good instead of being refused.
- The session list can be older than the last hook. For one second after a hook, the hook wins.
- Before passing on an answer, check that Claude still asks. It ignores a late answer without a word.
- Hooks also run in sessions that the app owns. Ignore those.
- Take over only a session that is idle and has a terminal of its own, and only after the user agreed. Keep its permission mode, except that modes which skip questions become "ask".

Rules learned in phase 4:

- Cards never move by themselves. A new one takes the first free place in its project's frame, and frames never overlap.
- An agent's folder can hold changes from others, so the review says which files the agent edited with its own tools. Changes made by its shell commands cannot be told apart, and the page says so.
- A folder can have thousands of changed files (20,000 in the one this was tried on), so the list stops at 500. Files the agent edited are listed first and are never the ones left out.
- Git reads take no optional locks, so they do not get in the way of an agent's own Git commands.

Rules learned in phase 5:

- The contract held. A third provider needed only additions: `canAsk`, the folder when reading history, and the provider's own label for "always allow". The inbox and the state model did not change.
- An ACP agent has no "redirect". While it works, the page keeps what you write and sends nothing until the turn is over or interrupted.
- ACP agents decide by their own settings when to ask, and what "Always allow" covers. The page says so instead of promising "for this session".
- A request says what the agent wants to do in structured fields and in a title of its own wording. The title is shown, but never in place of the command, the files or the changes.
- After a rejection the agent reports a failed tool and a cancelled turn. The app shows the tool as rejected.
- An agent that does not stop within 10 seconds of an interruption is closed, together with the commands it started.
- Not every ACP agent ends when its input closes (Cursor does not). A small process beside each one waits for the app to end, for whatever reason, and then ends the agent and its commands.
- Signing in happens in the agent's own terminal. The app only picks a login that exists. Cursor would otherwise open a browser window by itself, so that is turned off.
- A task found in the agent's commands must not undo your correction. The app remembers what the commands said last and only follows a new one.

### Persistence

SQLite tables: `sessions` (provider, account, native id, project, cwd, branch, task, name), `inbox_items`, `decisions` (what was approved, and when). `layout` (where a card is on the canvas), `links` (lines between cards, and whether they have taken effect), `planned` (agents that have not started, which is also what a subtask is), `tickets` (the key of an agent for its tools), `board_tasks` (the Kanvas task of a session), `orchestrators` (who they direct, and their key; also the conversations about a project, marked by `chat`), `briefs` (summaries), `settings`, `tasks` (the names and descriptions of a project's tasks, so that one can exist before an agent works on it; an agent carries the name of its task), `projects` (those that the user added, with their folder; the others follow from where agents are), `devices` (what was let in from the network, with its key). Conversations are read from the provider on demand; the database keeps one line of recent activity, the plan, a short piece of the last prompt and answer, and the last open question of each session.

### Security

This process can approve shell commands, so any web page that reaches it could too.

- Listen on `127.0.0.1` only, unless the user lets devices on the network connect. Then a second server listens on the same port of the other addresses. It has its own rules and shares no login with the first: the token of this Mac and the keys of orchestrators are worth nothing there.
- Require a random per-install token on every request to the port.
- Another browser on this Mac gets the token only after a question by macOS itself, with a number to compare. A page cannot answer it, there is one question at a time, and a refusal silences it for 20 seconds. If the question cannot be shown, the page says so and names the command that opens a signed-in page instead.
- A device on the network is let in with a code from the screen of the Mac (128 bits, works once, ten minutes), and then gets a key of its own (256 bits). Every message is sealed with ChaCha20-Poly1305, with keys that both sides derive anew for each connection, and carries a number, so it cannot be read, changed, repeated or left out unnoticed. This is done in the page because browsers offer neither encryption of their own nor `crypto.subtle` without HTTPS.
- Devices cannot let others in, remove them, or switch the access on or off. A device that is removed is disconnected at once. Only private addresses are served, and those of Tailscale.
- Tailscale takes its addresses from 100.64.0.0/10, which some internet providers use for their customers, too. So one of these counts only if `tailscale status` names it as this Mac's own, and both ends of a connection must be of the same kind. The name that it gives the Mac joins those that the `Host` header may have.
- Known limit: the page itself comes over plain HTTP. Someone who controls the network can replace it and then act as the device. A certificate of our own on every phone would close this, but is too much to ask of a user. So the access is off at first, and the page says to use it only on networks one trusts. Through Tailscale the way is encrypted by WireGuard. What remains there: a phone that opens the address while its Tailscale is off asks whatever network it is in for that name.
- Hooks report to a Unix socket in the app's private folder instead of the port. Only this user can open it, so no secret has to be written into Claude's settings, which people share. The socket takes events and returns answers to requests; it gives no access to the rest of the app.
- Sign a browser in with a code that works once, for one minute. The page keeps the token in local storage, not in a cookie: cookies go to every port on this machine, including servers that agents start.
- The page may not load or contact any other address, so text written by an agent cannot send data out through an image or a link preview.
- Known limit: an agent that may run any command as you can also read the token, just as it can read your other files.
- Check `Host` and `Origin` headers.
- Reading changes runs `git` in the agent's folder, without the diff programs and file monitors that a repository can name. Known limit: content filters from the Git configuration, such as Git LFS, still run, as they do for any `git diff`.
- Agent keys give no access to approvals, sign-in links or settings. The daemon enforces these limits on every call. An orchestrator can direct agents through `control.ts`.
- Both roles can call `list_tasks`, `create_task` and `create_subtask` when `planTasks` is on. The daemon checks the agent’s current project or the orchestrator’s scope on each request. An all-projects orchestrator must name an existing project when adding work. Only the user can edit or delete existing cards. Writing a subtask never starts one: if it would follow something that is under way and the writer may not start agents, or if what it waits for has finished already, it asks the user first. One agent can have at most 30 that have not started.
- The conversation about a project uses `control.ts` too, but the server offers it only `list_agents`, `read_agent` and the planning tools. An agent’s text could talk it into something, so what it can reach is a list in `server.ts` and not a line in its instructions.
- Ordinary agents use `helper.ts` for handoffs. An agent can start another in its own folder, with no more rights than its own ("ask about every step" is inherited), and at most three at a time. One that was started by an agent can only propose the next one. It can start a subtask by its code, but not what waits for the user's yes. The daemon cannot tell whether the user asked for that; the instructions say that they have to. The user can switch this off independently of planning.
- What one agent said is passed on to the next marked as information, after the prompt. That does not make a model immune to text that tries to direct it, so the permissions of the next agent are what counts.
- An agent asks what it would ask in its own app. Claude starts in auto mode in a terminal, but in the mode that asks about everything when a program starts it. So the app passes `auto`, unless the user's own settings name a mode; a mode that a repository gives itself does not count if it asks less. If the settings cannot be read, it asks.
- Claude's auto mode is Claude's decision, not the app's. What is shown is the mode that Claude reports, and only the user can switch it. When a conversation is resumed the app sets the mode again, because Claude forgets it when its process ends.
- Never approve automatically. A timeout or lost connection falls back to the provider's own prompt.
- Show the full command before approval, and the working directory where it is not the folder of the agent.
- Never edit `~/.claude/settings.json` without asking. `npm run acc -- hooks` shows the change, and `hooks install` and `hooks uninstall` make and undo it. They touch only entries of our own and keep a copy of the previous file.

### Coping with interface changes

- Codex labels app-server experimental. Between 0.177.4 and 0.179.0, 11 generated type files changed and 26 were added or removed, and the daemon updates itself. The adapter uses a small hand-written part of the protocol. `npm run check:codex` compares it with the daemon's binary. Unknown events are passed on untouched, and a version change shows a note.
- Point the SDK at the installed `claude` binary (`pathToClaudeCodeExecutable`), so terminal and app sessions run the same version.
- Do not parse Claude's transcript files or `~/.claude/jobs`. The docs call both unstable.

## 6. Kanvas

Kanvas (MIT) is about 3,200 lines of Python and one HTML page, with the board in `kanvas.json`. It tracks tasks and never sees agent processes, so the two tools complement each other.

**Reuse as ideas**

- Humans approve and mark work done; agents can only propose and submit for review.
- Concurrent writes use compare-and-swap (`If-Match` with an ETag, 409 on conflict).
- The server checks host names, and never edits a user's existing files.
- An agent waiting for an answer is a visible state of its own.

**Integration (phase 5)**

1. The task of a session comes from the commands it runs: `kanvas start TR-02` links it to TR-02. This needs no change to how agents are launched, and also works for sessions in a terminal. The first plan was to launch agents with `KANVAS_AGENT=<our agent id>`, but agents already pass a name of their own (`--as`), and that would have covered only the sessions launched here.
2. `kanvas.json` is read for the title, state, dependencies, text and notes, and again when it changes. A Git worktree without a board of its own uses the main checkout's.
3. The panel links to the task (`http://127.0.0.1:8765/<project>/#TR-02`) while Kanvas is running.
4. A question asked with `kanvas ask` appears in the inbox once the agent has stopped.
5. The launch dialog offers the tasks that are ready to start.

The app never writes to a board. Tested read-only on 30 real sessions: 23 had used the board, all 23 were linked to a task on it, and no `start` command was missed.

Phase 8 took over how Kanvas connects tasks: a dot on the card to drag from, lines that can be clicked to change or remove them, no loops, and what was found passed on to the next. The lines of a board and those of the app stay apart. The board says which *task* comes first, and starts nothing. A line of the app belongs to *agents*, and starts one.

## 7. Repository structure

```
agent_dashboard/
  docs/
  poc/                    phase 0 scripts, kept as smoke tests
  packages/
    core/                 types, state model, inbox; no provider imports
    adapter-claude/
    adapter-codex/        includes the part of the protocol we use
    adapter-acp/          any agent that speaks ACP
    daemon/               HTTP and WebSocket server, SQLite
    web/                  React UI, bundled with esbuild and served by the daemon
  fixtures/               recorded provider events for contract tests
```

npm workspaces, because pnpm does not start on this machine. Adapter tests replay recorded events. A fake adapter lets the UI be developed without spending quota.

## 8. Roadmap

Each phase ends with something usable, and the next starts only when its checks pass.

**Phase 0: proof of concept, terminal only (done).** For each provider: launch, stream, approve, reject, answer a question, follow up, interrupt, then kill the process and resume with context intact. Also settle the open questions in section 9.

**Phase 1: daemon and adapters (done).** Contract, state model, SQLite, fixtures. Check: restarting the daemon loses no session metadata and reports no false state.

**Phase 2: MVP interface (done).** Inbox, agent cards, conversation panel, launch dialog. Read-only discovery of existing sessions already works since phase 1.

**Phase 3: existing Claude terminals (done).** Optional hooks for live activity, approvals and answers. "Take over" flow: close the terminal session, then resume it in the app. Check: `npm run test:live-terminal`.

**Phase 4: canvas (done).** React Flow, grouping by project, saved positions, links, Git diff review. Checks: `npm run test:ui`, and `npm run test:live` for the review with real agents.

**Phase 5: Kanvas link and a third adapter (done).** The third adapter shows that the contract is truly provider-independent: it covers every agent that speaks ACP. Checks: `npm run test:ui`, and `npm run test:live-acp -- <agent>` with a real one.

**Phase 6: orchestrators, summaries and a new interface (done).** Asked for once the communication layer was reliable, as the brief required. Checks: `npm run test:ui`, and `npm run test:live-lead` with real agents.

### Phase 6 in short

- **An orchestrator is an ordinary session** with a tool server (MCP) and a few instructions, so its conversation, permissions and history work like any other. It can be Claude or Codex and direct either. An agent that speaks ACP can be one too (tried with OpenCode and a small local model).
- **Its prompts are signed** in the text itself (`[From the orchestrator "name"]`). The receiving agent knows who writes, and the page can tell them apart, also after a restart.
- **It waits without cost.** `wait_for_agents` returns when an agent finishes, asks, fails or needs a permission, or when you write to the orchestrator.
- **State and summary are kept apart.** State, plan and last message are observed and always current. A summary is written by a model, says by whom and when, and is marked when it is out of date.
- **Summaries are one question per project**, not one per agent. Agents that did nothing since their last summary are not read again. If the chosen provider cannot answer, the app says so and does not switch to another one.

**Phase 7: projects with tasks, phones and other browsers (done).** Checks: `npm run test:ui`, `npm run test:live-permissions`, and once by hand in Safari on a simulated iPhone.

### Phase 7 in short

- **A task is a name in a project**, not a new kind of state. Agents with the same one stand in one frame. It is done when its agents are, and an agent that still works never goes out of sight.
- **Each project has its own canvas**, and the address of the page says which one is open. A reload, a bookmark and the back gesture of a phone therefore do what one expects.
- **A phone gets no canvas**, but the same tasks as a list, and an agent on the whole screen. What needs the user is on its first page.
- **No server elsewhere.** A tunnel or a push service would reach the phone from anywhere, but would also bring an account, a third party and a door to the internet for something that can approve commands. Tailscale needs none of these from us: the user has it already or not, it only connects devices that were let into it, and to the app it is one more private network. So the same door serves it, with the same codes and keys (`network.ts`). `tailscale serve` was not used: it would come from 127.0.0.1, where the rules of this Mac apply, and its HTTPS needs a certificate that not every network of this kind can get.

**Phase 8: one agent after another (done).** The brief asked to leave this until the communication layer was reliable. Checks: `npm run test:ui`, and `npm run test:live-next` with real agents.

### Phase 8 in short

- **A planned agent is not a session.** It is a prompt with a folder, a provider and a rule for starting. It becomes a session when it starts, and its lines and its place on the canvas go over to that.
- **It looks at states, not events.** The app asks "have all of them finished since the line was drawn?" whenever something changes and after a restart. A finish that nobody saw is therefore not lost, and a line that has taken effect is marked, so nothing starts twice.
- **Finished is stricter than idle.** The last turn was completed, nothing is asked, the last words are not a question, and that has been so for 1.5 seconds. In doubt it waits, because an agent that starts too early costs more than one that starts late.
- **Three ways to start:** by itself, after the user's yes, or when the agent before it decides. That agent is asked in a prompt of its own once it has finished, so it does not have to think of it while it works.
- **Taking something away never starts anything.** Whoever cuts a line, removes a plan or a task leaves the followers waiting for a word of the user.
- **Projects moved from tabs into a column**, which scrolls, folds away and becomes a menu where there is no room.
- **A page can be newer than the app behind it**, after an update without a restart. It then works as before and says what to do.
- **The conversation has the panel to itself.** Its header had grown to half the panel and scrolled inside it. It is now two rows of fixed height, and everything that describes the agent is a tab beside the conversation (`details.tsx`). In each tab one area scrolls. The summary stands on the card, where agents are compared, and in full under Details, but not above the conversation that it summarises.

### Changing the agent of a conversation

- **A card is not a session.** Its key was made from the provider and the session id, and everything else refers to that key: places, lines, tasks, the inbox, the tools of the agent. The key now only names the card. `adapter_id` and `native_id` say which session it follows, and `earlier` which ones it followed before. Changing the agent therefore touches one row and no reference to it.
- **Two ways, by provider.** Accounts of one provider share a format, so the conversation itself moves (`adopt`). Between providers it is retold as text. The hub only asks whether the adapter can `adopt`, so it still knows no provider.
- **What the old session still reports is dropped.** A Codex thread stays loaded for a while after nobody follows it and would otherwise come back as a second card.
- **The new session can speak before its id is known.** Codex reports a thread before the call that starts it returns. Events of unknown sessions wait until it is clear which card they belong to.
- **Nothing is lost on the way.** The file of a conversation appears under the other account in one step, and one that has messages of its own there is never replaced. If any step fails, the card goes back to the session it had.

### Commands and limits

- **Who understands a command differs.** Claude Code reads `/compact` in the text of a prompt, so the app passes it on as it is. For Codex the commands are part of its terminal program, and its server would hand `/compact` to the model as words. `adapter-codex/src/commands.ts` therefore does what that program does, with the same calls to the server. An ACP agent announces what it knows and gets it as text.
- **Not every answer is a result.** `/usage` is answered in a moment and changes nothing about the work. Such a message carries `aside`. It is shown, but the state model skips it, so it neither turns a card green nor starts the agent that waits for this one.
- **An unknown word is never swallowed.** A command that Codex has only in its terminal is refused with the reason. Everything else that begins with a slash, such as a path, stays a prompt.
- **A shortened conversation is still a whole one for the reader.** After a compaction Claude's SDK returns only what follows the summary. `adapter-claude/src/history.ts` splits the file where it was shortened and lets the SDK read each part.
- **Limits are heard and asked for.** Both providers mention them with an answer, which is free and at once. But a plan is also used elsewhere, so the daemon asks as well: when a page opens, after a turn, and every five minutes while a page is open. With no page open it asks only after a turn. A failure keeps the last numbers and says how old they are, because an old number with its age is worth more than none.
- **The page shows the tightest limit of an account**, not the average: it is the one that stops the work.

### Models

- **The list comes from the provider, never from this code.** Names of models change every few weeks. `models()` asks Claude Code, the Codex server or the ACP agent, so a new one appears by itself. The page only knows the four things it needs: what to pass on (`id`), what to show (`name`, `about`), what a session reports instead of the id (`reported`: `opus` runs as `claude-opus-5-6`), and whether it stands apart as an earlier one.
- **No choice is a choice of its own.** An empty model is not replaced by the default of the account, because the user's own settings can name another one, and only the provider reads those.
- **What a new agent starts with is decided in one place** (`begins` in `hub.ts`, by the rule in `core/src/starting.ts`), because agents are started from forms, cards, orchestrators and other agents. The page uses the same rule to show what will happen. The effort is always named where the model has it: left to the agents, new ones came up at the highest level in the user's settings. ACP agents say only in an open session what they offer, so they get it as a wish (`prefer`) that never makes a start fail.
- **A change goes along with a prompt** (`send` and `continue_with` take a `model`) and is not a call of its own from the page. So a stored conversation is resumed, changed and prompted in this order, and looking through the list changes nothing.
- **An ACP agent says it only for an open session.** Opening one to ask would leave an empty conversation in its history, so the list is that of the last session, and before the first one a name can be typed.

### Short summaries on the cards

- **The clock is in one place** (`daemon/src/cards.ts`). It looks whenever a session changes and answers one question: when does this card need a new text? A summary keeps what it was written from (the start of the prompt and of the answer, and whether the agent was at work), so an unchanged card never costs anything, also after a restart.
- **While an agent works, the user sets the interval** (`cardMinutes`, 15 at first, 0 for none). It counts from when the agent began or from its last summary, not from the last prompt, so that somebody who writes often still gets one. A job of an hour needs about 4 of them, however many steps it takes. At first the intervals grew from 45 seconds to 5 minutes, and most summaries were written for agents still at work.
- **A summary is an estimate and is shown as one.** It never replaces a request, a question, an error or the state. As soon as the prompt or the final answer is another one, the card shows the text itself until the new summary is there.
- **Privacy decides who writes**: the provider that has the conversation already, unless the user names one. If it fails, there is a pause of ten minutes for that provider and no switch to another.
- **The canvas made room**: cards were 224 instead of 192 high, and the upgrade moved every saved place apart by as much. They are now 336 wide and 176 high, and the tenth migration scales the saved places in the same way.

### Codes, names and the conversation about a project

- **One sequence of numbers per task** (`core/src/codes.ts`), shared by its agents and those that have not started. An agent keeps the number of the card that it was. A number is given once and kept, and the prefix is stored with the task, so renaming a task does not change a code that is written down somewhere.
- **A code is computed, not stored.** Only prefix and number are. The page and the daemon use the same function, so they cannot disagree.
- **A name that nobody chose is marked** (`standIn`). It is how the prompt begins, until the first summary brings a title. What the user or a card named is never replaced, and the first title stays, so that a card can be recognised.
- **The conversation about a project is a session like an orchestrator’s**, with fewer rights and no card. History, permissions and restarts therefore needed nothing new. It is begun by the first message. Two first messages at the same moment must not begin two, so the second waits for the first.
- **What is one step is told as one step** (`together` in `hub.ts`). Renaming a task changes the task, its agents and its lines. Told one by one, the page drew a new empty task, found a place for it and moved the view there.

### A subtask is an agent that has not started

- **There were two things for one piece of work**: a subtask, which was a note with a status set by hand, and the agent that somebody opened for it. The user had to know that they belonged together, start the second one and keep the first one up to date. A planned agent already was a card with a prompt that becomes the agent. So subtasks have no type, table or status of their own any more: a subtask *is* a `Planned`, and its description is its `prompt`.
- **The status is computed** (`stageOf` in `core/src/finished.ts`), like a code: status = f(state of the agent). Stored, it could contradict the agent beside it. “Done” is the exception, because whether a result is good enough cannot be read from the agent. For the same reason only some drops on the board mean something (`moveTo` in `web/src/model.ts`).
- **A card that has not started opens in the panel of an agent**, not in a form (`web/src/planned.tsx`). When it starts, the daemon tells the page `became`, and the panel goes on with the key of the session. Text that was not kept yet moves along as a draft.
- **Whose words a prompt is** depends on who has seen it. Sent from the panel, where all of it can be read, it is the user's. Started in one click, one that an agent wrote stays signed by that agent.
- **Other words start nothing.** While a card is edited it is saved every now and then. So only a change of what it waits for, or of what happens then, makes the chain look at it again.
- **The old subtasks were turned into such cards once** (`daemon/src/from-subtasks.ts`), at the first start and in one transaction, after a copy of the database was put in `backups`. Each of them asks the user first, because nobody had said yet that it may start by itself.

### The default task, new projects and the story of a project

- **The default task is a real one** and not a special case of having none. It is told by its prefix `G`, not by its name, so it can be renamed. Before, every place that listed, moved, planned or wrote to agents had to know what to do without a task. Now only a few ask `isDefault`: it cannot be removed, nothing can be planned to follow it (what follows would be in it, and wait for itself), and its name is left out of what a model reads, because nobody chose it.
- **It comes and goes by itself** (`home` and `dropUnused` in `hub.ts`). It is made when the first agent needs it, and removed when the last one leaves, unless the user has changed it.
- **A project is still a name**, the name of its folder. The `projects` table only adds what cannot be seen from the agents: that a project is wanted before there are any, and where. Two folders of the same name would be one project, so the second is refused.
- **Only the Mac itself can open the window for choosing a folder.** The method is not there for devices on the network. They type the path, with the same completion as elsewhere.
- **There is one way to a folder, not one for new and one for old ones.** The window of macOS makes folders by itself, so a second form for that only asked for a decision. A path that does not exist is made, if the folder above it is there, and the dialog says so before. Whether Git is offered follows from the folder: only one without anything in it can be set up without changing somebody's work.
- **The history is read, not written** (`daemon/src/past.ts`). The inbox has kept every finished turn since the first version, and Git has the commits. For each agent and day, the last result stands for all. Nothing new had to be stored, so it also reaches back to before this existed.
- **The story is written from the same history** and from the story before it: new = f(old, latest 60 steps). It can therefore go further back than what fits into one question, and costs the same after a year as after a week. The price is that a mistake can be handed down. The records stand below it for comparison.
- **The page opens it as a popover of the browser**, which stands above everything, closes with Escape or a press elsewhere, and gives the focus back. The app's own Escape waits while one is open.
- **Commit and push are instructions, not a tool.** The agent behind the bar has a shell anyway, asks with the provider's own permissions, and can react to a refused push or a hook that fails, which a fixed function could not. What it must not do is therefore only a rule for it, and not enforced.

## 9. Answers from phases 0 to 8

| Question | Answer |
|---|---|
| Does a Claude terminal still show its prompt while a hook waits? | Yes. Either side can answer, so no "away" switch is needed. |
| Is the same true for questions? | Yes with `PermissionRequest`; no with `PreToolUse`. |
| Do the Codex terminal and the app both show an approval? | Yes, and answering in one clears the other. |
| Does Codex ask structured questions? | Sometimes, as data inside a message. Plain text is common, so support both. |
| How much memory does an idle Claude session use? | 145 MB in one measurement after 8 seconds idle. It grows with use; the docs suggest planning for 1 GiB. |
| What happens to running agents when the app stops? | Codex keeps working, and the app catches up on restart. Claude sessions started by the app stop with it; the inbox says so and the next prompt resumes them. |
| What does watching Claude sessions cost? | About 0.3 s of CPU per account and check, so the app checks every 10 seconds. With hooks, changes arrive immediately. While a new request is open it checks every 3 seconds, because only the list shows that a slow command was allowed in the terminal. |
| What do the hooks cost a Claude terminal? | About 20 ms for each hook, so roughly 40 ms per tool call (measured with the app stopped). They print nothing when the app is not running. |
| Do terminals that are already open pick up new hooks? | Yes, without a restart (verified). |
| Does ending a terminal session from outside harm it? | No. An idle one ends in about a second, saves its conversation and returns to the shell (verified). Unsent text, background commands and start options are lost, and the app says so first. |
| Can live messages and stored history be joined without doubles? | Yes. Both providers use the same ids in both. Codex lists history by when items ended, so the app sorts it. Claude stores a prompt a moment after taking it, so the app keeps the latest messages in memory to fill the gap. |
| How long does reading the changes take? | About 0.1 s in a folder with 99 changed files, and 0.2 to 0.5 s in one with 20,000. One file takes under 0.1 s. |
| Do Claude and Codex report a plan? | Yes, but the plan tool is off by default on current models. The app turns it on for agents it starts. |
| What does a summary cost? | One small question, answered in 3 to 6 s. With Claude Haiku 5.5 about 3,500 tokens in and 700 out (measured on three short conversations; a longer one can take more). Less thinking or plain JSON instead of a schema made no clear difference. |
| Can an orchestrator's tools run without a prompt for each call? | Yes. Starting it is the consent to these tools, and to nothing else. |
| Does Claude ask the same in the app as in a terminal? | Not by itself: without a mode, a program gets the one that asks about everything (measured with Haiku and Opus). The app now starts it as a terminal does. |
| Can one port serve this Mac and the network with different rules? | Yes on macOS: a server on `127.0.0.1` gets the local connections and one on `0.0.0.0` the others (verified). This Mac takes its own network name for itself, so that name leads to the local page. The addresses of Tailscale come to the second server, too (verified). |
| Do an agent's tools for starting the next one need a permission? | No, checked with Claude and Codex, also where every other step is asked about. Starting the agent here is the consent, and the daemon sets the limits. |
| Are the tools there when the first prompt arrives? | With Codex not by themselves: it begins the first turn after 0.2 s, and the tools take 0.5 to 1.6 s. The app now waits for them. The servers from the user's own configuration stay. |
| Do models mix up "another agent" with their own sub-agents? | Codex did. With a tool that was called `agents.start_agent`, its smallest model took its own sub-agents in 6 of 6 tries. With a clearer name and description it chose ours in about half, and the user's default model in 8 of 8. |
| Can another Claude account go on with a conversation? | Yes. It needs a copy of the file under its own config folder. Claude notes the account in the conversation and has the flag `--allow-account-switch` for this, which the app passes. The model's hidden reasoning from the other account is dropped by Claude itself. Checked from the second account to the first, also right after a real limit error. The other way, the second account loaded the conversation but was at its limit, so its answer is still to be seen. |
| Does asking for the limits use the plan? | No. Claude answers in about 0.5 s through a short process without a prompt, Codex through a call to its server. |
| Does a conversation keep a model that was changed on the way? | Yes, checked with Claude and Codex over a restart of the app, and with Claude also when another account goes on. The user's own default stays as it is. |
| What does the ability cost? | One small Node process for each agent, with about 60 MB of memory of its own. |

Still open: what caused the two stalled Codex threads, and how many Codex threads can run at once before replies slow down.

## 10. Sources

- Claude: [agent view](https://code.claude.com/docs/en/agent-view), [sessions](https://code.claude.com/docs/en/sessions), [hooks](https://code.claude.com/docs/en/hooks), [cross-session messaging](https://code.claude.com/docs/en/cross-session-messaging), [SDK TypeScript reference](https://code.claude.com/docs/en/agent-sdk/typescript), [SDK approvals](https://code.claude.com/docs/en/agent-sdk/user-input), [SDK hosting](https://code.claude.com/docs/en/agent-sdk/hosting), [authentication](https://code.claude.com/docs/en/authentication), [legal and compliance](https://code.claude.com/docs/en/legal-and-compliance), [SDK with a Claude plan](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan)
- Codex: [app-server](https://developers.openai.com/codex/app-server), [app-server README and source](https://github.com/openai/codex/tree/main/codex-rs/app-server)
- ACP: [protocol](https://agentclientprotocol.com/protocol/v1/overview), [registry of agents](https://agentclientprotocol.com/get-started/registry)
- Kanvas: [repository](https://github.com/XMihura/Kanvas), commit `3038ee1`
- Alternatives: [Nimbalyst](https://github.com/nimbalyst/nimbalyst), [Happy](https://github.com/slopus/happy), [Paradev](https://github.com/ParadevAI/Paradev), [Emdash](https://github.com/generalaction/emdash), [Vibe Kanban](https://github.com/BloopAI/vibe-kanban)
