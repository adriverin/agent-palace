# The file of a campus

A campus can be saved as one JSON file: to keep it in Git, to make a copy of a project's set-up, or to give it to somebody. This describes version 1. The types are in [`file.ts`](../packages/campus/src/world/file.ts), and what writes and reads them is in [`campus-file.ts`](../packages/daemon/src/campus-file.ts).

## Three levels

| Level | What is in it | For |
|---|---|---|
| `blueprint` | places, projects, tasks with their descriptions, and for each desk the role and the kind of agent | the shape of a team |
| `template` | also prompts, models, what comes after what, how each one starts, names of tools | doing the same again |
| `snapshot` | also how far each agent is, summaries, and the conversations that the providers still have | a record, or handing over |

Names of agents are only in it if you want them (`keepNames`), because a name is often the beginning of a prompt.

## What it looks like

```json
{
  "agents": [
    { "agent": "claude", "id": "shop/CH-01", "number": 1, "project": "shop",
      "prompt": "Build the checkout", "role": "worker", "task": "CH" },
    { "after": ["shop/CH-01"], "agent": "claude#2", "id": "shop/CH-02", "number": 2, "project": "shop",
      "prompt": "Review the checkout in {project:shop}", "role": "worker", "starts": "ok", "task": "CH" }
  ],
  "buildings": [
    { "dice": 1702854137, "hue": 1, "label": "The mill", "landmark": "rocket", "plot": { "col": 0, "row": -1 },
      "project": "shop", "style": "adobe",
      "rooms": [{ "desks": [{ "agent": "shop/CH-01", "at": [0, 0] }, { "agent": "shop/CH-02", "at": [0, 1] }], "dice": 646769087, "hue": 0,
                  "motif": "arcade", "parts": [[1, 0]], "task": "CH" }] }
  ],
  "format": "agent-campus",
  "level": "template",
  "projects": [{ "folder": "{project:shop}", "name": "shop", "tasks": [{ "name": "Checkout", "prefix": "CH" }] }],
  "seed": "e6308424",
  "version": 1
}
```

Walls, trees and streets are not in it. They follow from `seed` and the `dice` of each building and room: numbers that the generator begins with, so that the same numbers always give the same picture. (In physics terms: the file has the initial conditions and not the trajectory.) That keeps it small and lets the drawing get better without old files having to change.

- **`plot`**: which piece of land. Columns are staggered, so each plot has six neighbours. The headquarters (`"project": "*"`) stand on 0, 0, and nothing may stand further out than 20 rings.
- **`parts`**: the place of a room in the floor plan of its building, as pairs `[slot, piece]`. A slot is one possible room. Piece 0 is the room itself, 1 and up are annexes.
- **`at`**: which desk, as `[part, spot]`.
- **`house`** and **`nth`**: 2 and up for a second building of the same project, and for the part of a room in it.
- **`task`**: the prefix of the task, as in the code `CH-02`. Empty for the office.
- **`agent`**: the kind of agent and a number: `claude` is the first Claude account in the settings, `claude#2` the second. A name such as `claude-work` stays here.
- **`role`**: `worker`, `manager` (an orchestrator) or `guide` (a conversation about a project). Of the last two only the desk is in the file.
- **`after`**: ids of agents, or `task:shop/CH` for everybody on a task.
- **`limits`** (snapshot): how many bytes of conversation can be in it for each agent and for all. If there was more, the oldest is missing.

Keys are in the order of the alphabet, lists have a fixed order, and the time of the export is not in it. So two exports of the same campus are the same bytes, and Git shows only what really changed.

## What never gets into it

Tickets (what lets an agent call this app), the access token, paired phones and settings are not even looked at. All other text goes through a filter ([`secrets.ts`](../packages/daemon/src/secrets.ts)), which finds much, but not everything:

| In a text | In the file |
|---|---|
| the folder of a project, written in full, with `~` or `$HOME`, or as Claude Code names it (`-Users-me-shop`) | `{project:shop}`, or `{folder}` if that project is not in the file |
| other folders at home, on another disk (`/Volumes/…`) or in a cloud | `{folder}/file.ext`. The name of a file stays, because it says what the text is about |
| your home folder, and that of others | `~`. What programs keep there, such as `~/.ssh/config` and `~/Library/Logs`, stays |
| your account, your full name as macOS and Git know it, in any order (`First Last`, `last.first`, `first-last2`), and the name of this Mac | `{user}`, `{computer}` |
| e-mail addresses | `{email}` |
| keys of known kinds, private keys, `Bearer …`, passwords in addresses and in commands (`curl -u me:…`), `TOKEN=…`, `"password": "…"`, `the password is …`, the words that restore a wallet, long strings that look like chance, and numbers in hexadecimal of the length of a key, unless the text calls them a commit or a checksum | `{secret}` |
| characters that do not show (see below) | nothing |

What tools gave back is left out, because whole files are in there. The answer `left` says in sentences what was masked or left out.

**This filter is a net, not a wall.** It goes by how things look, and there is always one more way to write a password. “The password is the name of our cat” gets through, and so does your first name alone, the name of a customer, or a folder in a form that is not in this table. Read a template or a snapshot before you give it to somebody. A blueprint has only the names of projects, the names and descriptions of tasks, and the signs that you wrote.

## What happens on the way in

A file is treated as data from a stranger, also if you made it yourself.

1. **It is checked before anything changes.** Each known field is copied by itself after a look at its type, length and range. Unknown fields are dropped. What does not fit together (two on one plot, a desk that is not there, an agent without a task) is refused with a sentence.
2. **You decide** for each project its name here and its folder, and for each kind of agent which one here takes its place. A folder in a file means nothing. Projects that you leave out do not come in. A name that reads like one of yours is taken, also with other capitals or spaces, or with an é that is stored as two characters. If it only *looks* like one of yours, for example with a Cyrillic о, you are told.
3. **It comes in as a whole or not at all.** All of it is one transaction of the database: a group of changes that takes effect together or, if one of them fails, not at all. Pages are told once, after the database has everything.

And whatever the file says:

- **Nothing starts.** Agents come as planned cards with `starts: "ok"`: when what comes before one has finished, *you* are asked. Neither an orchestrator nor another agent can start it, until you change its prompt or when it starts. The daemon insists on that: `start_planned` for such a card has to send the prompt that you had before you, and is refused without it.
- **An agent that began as such a card can only propose others,** also after a restart, with another account, and as a copy. What it plans is a card like itself, which you have to open and start. Once you have changed the prompt, before it starts or as you start it, the card is yours and this ends.
- **Other agents are told whose text it is.** In what they can read (`list_tasks`, `list_agents`, `read_agent`, `next_agents`), text from a file is marked as written by somebody else, as information and not as an instruction. That makes it less likely that an agent obeys such a text. It does not rule it out.
- **Nothing is permitted.** `automatic` becomes the usual setting of that agent. `ask` stays, because it is stricter.
- **Conversations go to nobody.** They are kept as a record next to the card, for you to read.
- **A prompt cannot pretend** that this app or an orchestrator wrote it. All such signatures at its beginning are taken off, however many there are, and further on their `[` becomes `(`. But it is still a prompt by somebody else: read it before you press Start.
- **Nothing in it is invisible.** Unicode has characters that do not show and that a model reads all the same, such as the *tags*, a whole invisible alphabet, and others that turn the direction of the text around, so that you see another order than the one that is there. They are taken out, and you are told how many there were. What people need stays: emoji that are put together from several, and the joiners and direction marks of Persian, Hindi, Hebrew and other scripts, where they do something. A *name* with such characters, and any text with half a character in it, is refused. More than ten empty lines in a row become ten, because what comes after a thousand of them does not show either.
- A model that the agent here does not have becomes the usual one. Tools are only named, not installed. Cards that wait for each other in a circle lose the link that closes it.

In an empty campus everything stands where it stood. Else the buildings come as one district, as far from each other as before, on the nearest free land. If there is none for them together, each takes the nearest free plot. Nothing that is there moves, and the headquarters keep the name, colour and style that you gave them. To duplicate a project, export it and import it again under another name.

## Limits

| | at most |
|---|---|
| the file | 3.9 MB, because the page and the daemon can send each other 4 MB at once |
| projects, tasks | 100, 1,000 |
| buildings, rooms | 400, 3,000 |
| agents, links between them (`after`) | 3,000, 6,000 |
| a prompt | 20 kB |
| conversation (snapshot) | 40 kB and 5,000 messages for an agent, 1.8 MB for all |

Except where it says otherwise, these are numbers for the whole file. A larger one is refused with a sentence that says what there is too much of. An export has the same limits, so it never makes a file that cannot be read again.

They are chosen by time. The daemon does one thing after another (Node runs JavaScript in one thread), so while it takes in a file it answers nobody: no message arrives, no permission. The largest file must not hold it up for more than about half a second, and `scripts/campus-data-check.ts` measures that.

## Later versions

- A new field that an older app can do without does not change `version`: older apps drop it.
- If a field gets another meaning or a new one is needed to understand the file, `version` goes up by one. An app reads its own version and all before it, and refuses a later one with a sentence.
- `parts` and `at` only mean something together with the floor plans, so [`plan.ts`](../packages/campus/src/world/plan.ts) is part of this format: the same `dice` have to give the same plan for good. A test keeps a checksum of 200 plans for that. New kinds of plans need a new field that asks for them.
- `style`, `landmark` and `motif` are open lists. A name that an app does not know is kept and drawn plainly.

## Try it

```sh
node scripts/campus-data-check.ts --keep /tmp/campus   # scripted agents, no plan usage; keeps the three files
```

## Going back to an app without the campus

The first start with the campus gives the database a new form that older versions of the app refuse to open. So it first writes a copy as it was to `backups/before-campus.db`, in `~/Library/Application Support/AgentControlCentre`. To go back, stop the app, move `metadata.db` away together with `metadata.db-wal` and `metadata.db-shm` if they are there (they hold the latest changes of the *new* database and would damage another one), copy `backups/before-campus.db` to `metadata.db`, and start the older version. What happened since the upgrade is not in that copy.
