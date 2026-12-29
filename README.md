# Agent Control Centre

Watch and steer your Claude Code and Codex agents from one page, also those that you started in a terminal. See who waits for you, give permissions and answer questions, start new agents, and let one follow another. Others, such as Cursor, Gemini CLI and OpenCode, can be added.

It runs on your own computer, with the agent programs and logins that you already have. It is not made or endorsed by Anthropic or OpenAI.

![A project with three agents. One asks for permission to run a command, and the panel at the right has the buttons to allow or reject it.](docs/pictures/dashboard.png)

The same project as a town, in which each task is a building and each agent has a desk:

![The town of the project, with a building for each task and a sign over each agent](docs/pictures/town.jpg)

Both pictures are from the demo below, with scripted agents.

## What you need

- **A Mac or Linux.** It is developed on a Mac with Apple Silicon. On Intel Macs and on Linux (x64 and arm64), its installation, tests and start are checked on GitHub, but not yet agents that are signed in. On Linux, phones and part of the page are untried, too, and [some things differ](docs/manual.md#linux). Windows is not supported.
- **[Node](https://nodejs.org) 24** or newer, and Git.
- **At least one agent program, installed and signed in:** [Claude Code](https://claude.com/claude-code) (`claude auth login`), [Codex](https://developers.openai.com/codex) (`codex login`) or both. Open `codex` once in a terminal, because that starts the server through which the app reaches it. Keep both programs up to date. For the demo you need neither.

## Start

```sh
git clone https://github.com/adriverin/agent_dashboard.git
cd agent_dashboard
npm install
npm start
```

This opens the page in your browser, signed in. Keep the terminal open: Ctrl+C there stops the app, and with it the Claude agents that it started. Their next prompt resumes them. On a computer without a desktop, `npm start` shows a link to open instead.

Agents that are already open appear by themselves. “New agent” starts one, and “How it works”, under the dots at the top, explains the page. The [manual](docs/manual.md) has everything else.

**What uses your plan:** the agents, as they always do, and short summaries on their cards, which a small model writes. You can switch those off under Settings.

## Try it without an agent

```sh
npm run demo
```

After `npm install`, this opens the same page with scripted agents. It uses no plan, saves nothing and does not show your own agents. `npm run demo -- --many` has 30 projects.

## From a phone or another computer

At first only this computer can open the page. Press the dots at the top, then “Open on phone”, switch on “Let other devices connect” and scan the code. That works in the same Wi-Fi, and from anywhere with [Tailscale](https://tailscale.com). Whoever you let in can do what you can, also give permissions. On Wi-Fi the page comes without HTTPS, so use that only in networks you trust. [More about this](docs/manual.md#other-browsers-and-your-phone).

## Agents on another computer

The app and the agents can run on one computer, also one without a screen that you reach over SSH, and you control them from another:

1. On your own computer, run `ssh -L 7420:127.0.0.1:7420 your-server`. The number has to be the same on both sides. If it is taken on your own computer, for example by this app, set another `port` in `config.json` in the data folder of the server and restart the app there.
2. In that SSH session, run `npm run acc -- link` in the folder of the app, and open the link in your own browser within a minute. It works while the SSH connection is open, and all of it goes through SSH.
3. For a phone, or a computer that should connect without SSH, use “Open on phone” on that page, as above. The device connects to the server itself, so it has to be in the same home or office network as the server, or in its Tailscale network.

Prefer Tailscale for step 3. On plain Wi-Fi the page comes over HTTP, so someone who controls that network can change it on the way and then act as you. Tailscale encrypts that way, too.

So far this was tested through a forwarded port on one computer, not yet with a real server.

## What it cannot see

- **Terminals of other agents**, such as Cursor or Gemini CLI. It shows only those that you start here.
- **Agents in the cloud**, on other computers or of other users of this one.
- **Sub-agents** that Claude or Codex starts by itself.
- **Codex without its shared server**, for example when started with `--no-daemon`.
- **Claude accounts in other folders** than `~/.claude` or `~/.claude-…`, until you [add them](docs/manual.md#claude-accounts).

A Claude terminal can be read, but to answer its requests from the page you first [install the hooks](docs/manual.md#claude-terminals).

## If something is wrong

```sh
npm run doctor
```

It says why an agent is missing or why the app does not start, and what to do. It works while the app is stopped, and changes nothing. Its output names folders and accounts of your computer, so look through it before you post it in public, for example in an [issue](https://github.com/adriverin/agent_dashboard/issues).

## From a terminal

`npm run -s acc -- help` lists what you can do from a terminal while the app is running.

Do not give an agent a general permission for `npm run acc`: with it, the agent can start other agents and answer their permission requests in your place.

## More

- [Manual](docs/manual.md): every part of the page, accounts, hooks, other agents, Linux
- [Design and roadmap](docs/architecture-proposal.md)
- [Format of an exported campus](docs/campus-format.md)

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

## Licence

[MIT](LICENSE). One text in it comes from OpenAI Codex, under the Apache License 2.0, and the Claude Agent SDK, which `npm install` fetches, has terms of its own: see [work of others](docs/licences/README.md).
