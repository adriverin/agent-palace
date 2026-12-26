# Phase 0: proof of concept

Terminal scripts that prove two-way communication with Claude Code and Codex before any interface is built. They run against live agents and use a little of your Claude and Codex plan limits, on the smallest models.

```bash
npm install
npm run claude         # sessions launched through the Agent SDK
npm run codex          # threads on the shared Codex server
npm run claude-hooks   # a Claude session running in a real terminal
npm run codex-shared   # a Codex thread open in two clients at once
```

Name a case to run only that one: `node src/codex.ts reconnect`. The scripts need `tmux`, an installed and signed-in `claude` and `codex`, and a running Codex server (open `codex` once).

## Results, 2026-12-22

Claude Code 2.1.356, Codex CLI 0.177.4, Codex server 0.179.0.

| Script | Passed | Repeated |
|---|---|---|
| `claude` | 15/15 | 3 runs |
| `codex` | 12/12 | 3 runs |
| `claude-hooks` | 11/11 | 3 runs |
| `codex-shared` | 11/11 | 3 runs |

These counts are for the final version of each script. Earlier versions failed, mostly through wrong assumptions that became the findings in `../docs/architecture-proposal.md`.

**Unexplained:** in two early Codex runs, a thread stayed `active` without finishing for 45 to 90 seconds. It did not recur in later runs, and the scripts now print an event trace if it does. Replies also slowed to about 30 seconds with 11 threads running at once.

## What the scripts touch

- Work happens in `poc/.sandbox/`, which is gitignored and recreated on each run.
- Codex test threads are deleted afterwards. Only threads whose folder is inside the sandbox can be deleted.
- Hooks are passed with `--settings`, so no global settings file changes.
- Claude keeps small transcripts of the test sessions in its `projects` folder, under names containing `poc--sandbox`.
