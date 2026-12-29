# The file of a campus

A campus can be saved as one JSON file for Git, for a copy of a project, or to share it. This describes version 2. The types are in [`file.ts`](../packages/campus/src/world/file.ts), and what writes and reads them is in [`campus-file.ts`](../packages/daemon/src/campus-file.ts).

## Three levels

| Level | What is in it | For |
|---|---|---|
| `blueprint` | places, projects, tasks with their descriptions, and for each desk the role and the kind of agent | the shape of a team |
| `template` | also prompts, models, requested permissions, what comes after what, how each one starts, names of tools | doing the same again |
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
    { "desks": [], "dice": 17, "hue": 3, "motif": "bureau", "plot": { "col": 0, "row": 0 },
      "project": "*", "size": 0, "style": "marble", "task": "" },
    { "desks": [], "dice": 18, "hue": 5, "motif": "bureau", "plot": { "col": 0, "row": 0 },
      "project": "shop", "size": 0, "style": "stone", "task": "" },
    { "desks": [{ "agent": "shop/CH-01", "at": 0 }, { "agent": "shop/CH-02", "at": 1 }],
      "dice": 646769087, "hue": 0, "motif": "arcade", "plot": { "col": 1, "row": -1 },
      "project": "shop", "size": 1, "style": "brick", "task": "CH" }
  ],
  "format": "agent-campus",
  "level": "template",
  "projects": [{ "folder": "{project:shop}", "name": "shop", "tasks": [{ "name": "Checkout", "prefix": "CH" }] }],
  "seed": "e6308424",
  "towns": [
    { "dice": 1702854137, "hue": 1, "label": "The mill", "landmark": "rocket", "plot": { "col": 0, "row": -1 },
      "project": "shop", "scenery": "pines", "style": "adobe" }
  ],
  "version": 2
}
```

The file holds the initial conditions. The generator computes the walls, streets and trees from them each time. The map starts from the text `seed`. Each town and building carries its own number `dice`, so changing its name or moving it to another map keeps its appearance. Only open tasks and visible projects travel. The export report `left` counts closed tasks and hidden or closed towns separately.

- **`plot`** says where a place is among the others: its column, and its order within that. Every other column is half a plot lower, so each plot has six neighbours. How many tiles lie in between is not in the file. It follows from what is open and how large that is. A ring counts steps between neighbours. The file allows up to 20 rings. The castle (`"project": "*"`) occupies the centre of the map, and each hall occupies the centre of its own town.
- **`task`** is the task prefix in a code such as `CH-02`. An empty string identifies the hall or castle.
- **`size`** 0, 1, 2 or 3 means 2, 6, 12 or 20 desks respectively. A building grows when the last free chair fills and shrinks when the next smaller size would be at most half full. This small dependence on history prevents flicker when a single worker comes and goes.
- **`at`** is the desk number from zero, counting from the door. Each larger size keeps the same tiles for the earlier numbers. A worker beyond the 20 seats still appears in `agents` and arrives as a planned card.
- **`agent`** on a desk points to an entry in `agents`. In that entry it gives the kind of agent and account number. For example, `claude#2` means the second Claude account. Its local name stays here.
- **`role`** can be `worker`, `manager` (an orchestrator) or `guide` (a conversation about a project). Managers and guides bring only a reservation for their desk.
- **`after`** lists agent ids, or `task:shop/CH` for everybody on a task.
- **`limits`** in a snapshot gives the byte budget per conversation and for all conversations together. The oldest messages go first when space runs out.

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

**Check the text before sharing.** It goes by how things look, and there is always one more way to write a password. “The password is the name of our cat” gets through, and so does your first name alone, the name of a customer, or a folder in a form that is not in this table. Read a template or a snapshot before you give it to somebody. A blueprint has only the names of projects, the names and descriptions of tasks, and the signs that you wrote.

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

In an empty campus everything stands where it stood. Otherwise the towns move together to free land. Their relative positions stay fixed, including the half-row offset of alternating columns. If they cannot fit as a group the import stops. The existing towns stay in place and the castle keeps the name, colour and style that you gave it. To duplicate a project, export it and import it again under another name.

## Limits

| | at most |
|---|---|
| the file | 3.9 MB, because the page and the daemon can send each other 4 MB at once |
| projects, tasks | 100, 1,000 |
| towns, buildings including halls and castle | 100, 1,101 |
| agents, links between them (`after`) | 3,000, 6,000 |
| a prompt | 20 kB |
| conversation (snapshot) | 40 kB and 5,000 messages for an agent, 1.8 MB for all |

Except where it says otherwise, these are numbers for the whole file. A larger one is refused with a sentence that says what there is too much of. An export has the same limits, so it never makes a file that cannot be read again.

They are chosen by time. The daemon does one thing after another (Node runs JavaScript in one thread), so while it takes in a file it answers nobody: no message arrives, no permission. The largest file must not hold it up for more than about half a second, and `scripts/campus-data-check.ts` measures that.

## Later versions

- Optional additions can use the same version number. Older readers ignore fields they do not recognise.
- A change of meaning or a new required field needs a new version. This includes changes to the order that plot numbers mean, and to where a desk number is, seen from the door. How far apart places stand can change without one, as it did when towns became closer: names, looks, order and neighbours stayed. Readers refuse unsupported versions with an explanation. Version 1 files describe rooms and are refused. The local database has a separate upgrade path.
- `style`, `landmark`, `scenery` and `motif` are open lists. An unfamiliar word is kept and drawn plainly.

## Try it

```sh
node scripts/campus-data-check.ts --keep /tmp/campus
```

This uses scripted agents and keeps the three example exports.

## The local database

Before changing the database the app makes a private copy including recent writes still in the database journal. A version 1 database gets `backups/before-campus-v2.db`. An upgrade from before the first campus gets `backups/before-campus.db`. For a fresh database there is nothing to copy. If the copy fails, the upgrade stops.

The original `campus` row stays intact. The new `campus_v2` row keeps the seed, labels, colours, project styles and landmarks, and task motifs. The new layout needs new plots and desks. If the old row cannot be read, the dashboard starts with a fresh campus.

To return to the older app, first stop the app and set aside the current `metadata.db`, `metadata.db-wal` and `metadata.db-shm` together. Restore the matching backup as `metadata.db` before starting the older version. That copy contains only changes made before the upgrade.
