// Each Claude account keeps its conversations in a folder of its own. To go on
// with one under another account, that account needs a copy: Claude looks for it
// by its id, below a folder that is named after where it worked.
import { randomUUID } from 'node:crypto';
import fs, { constants } from 'node:fs';
import { cp, mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { NotPossible } from '@acc/core';

/** Shares the blocks on disk until one of the two changes. Some conversations have more than 100 MB. */
const cheaply = constants.COPYFILE_FICLONE;

/** The file of a conversation, from the folder of its account. The latest one, should there be several. */
export async function findConversation(home: string, id: string): Promise<string | null> {
  const projects = await readdir(path.join(home, 'projects')).catch(() => []);
  const all = await Promise.all(projects.map(async (p) => {
    const file = path.join('projects', p, `${id}.jsonl`), s = await stat(path.join(home, file)).catch(() => null);
    return s ? [{ file, at: s.mtimeMs }] : [];
  }));
  return all.flat().sort((a, b) => b.at - a.at)[0]?.file ?? null;
}

/** Claude writes down the end of a turn a moment after it has reported it. */
async function atRest(file: string) {
  for (let i = 0, last = -1; i < 20; i++) {
    const { size } = await stat(file);
    if (size === last) return;
    last = size;
    await new Promise((r) => setTimeout(r, 100));
  }
}

async function messages(file: string): Promise<Set<string>> {
  const ids = new Set<string>();
  for await (const line of createInterface({ input: fs.createReadStream(file), crlfDelay: Infinity })) {
    // Everything else in there is about the conversation, not part of it.
    if (!/"type":"(?:user|assistant)"/.test(line)) continue;
    try {
      const { type, uuid } = JSON.parse(line);
      if ((type === 'user' || type === 'assistant') && typeof uuid === 'string') ids.add(uuid);
    } catch {
      // A line that was cut off when a process was killed. Claude leaves it out, too.
    }
  }
  return ids;
}

/** Copies a conversation, with its long outputs, its subagents and its plan. */
export async function copyConversation(id: string, from: string, to: string) {
  if (!/^[\w-]+$/.test(id)) throw new NotPossible('This is not the id of a Claude conversation.'); // it becomes part of a path
  const file = await findConversation(from, id);
  if (!file) throw new NotPossible('Claude has not stored this conversation, so there is nothing to go on with.');
  const source = path.join(from, file), target = path.join(to, file);
  await atRest(source);
  if (fs.existsSync(target)) {
    // From an earlier move. It is only out of date if nobody has gone on with it there.
    const [here, there] = await Promise.all([messages(source), messages(target)]);
    if (![...there].every((m) => here.has(m))) throw new NotPossible('This conversation has also gone on under the other account, so the two are no longer the same. Open that one under “Past conversations” instead.');
  }
  await mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
  for (const folder of [file.replace(/\.jsonl$/, ''), path.join('tasks', id)]) {
    if (fs.existsSync(path.join(from, folder))) await cp(path.join(from, folder), path.join(to, folder), { recursive: true, mode: cheaply });
  }
  // Last, and in one step: Claude never finds half a conversation.
  const part = `${target}.${randomUUID().slice(0, 8)}.part`;
  try {
    await cp(source, part, { mode: cheaply });
    await rename(part, target);
  } finally {
    await rm(part, { force: true });
  }
}
