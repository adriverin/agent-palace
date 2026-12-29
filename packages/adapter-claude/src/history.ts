import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { getSessionMessages, type SessionMessage, type SessionStore } from '@anthropic-ai/claude-agent-sdk';
import { toPicture, type HistoryItem, type Picture } from '@acc/core';
import { findConversation } from './move.ts';
import { imagesIn, isSummary, toHistory } from './translate.ts';

const boundary = '"subtype":"compact_boundary"';
const entries = (lines: string[]) => lines.flatMap((l) => {
  try {
    return [JSON.parse(l)];
  } catch {
    return []; // empty, or cut off when a process was killed
  }
});

/**
 * A conversation with what came before Claude shortened it. From there on Claude only has a
 * summary, so the SDK reads no further back. But the file still has everything, and a person
 * wants to see it. The SDK puts each part together: which entries belong to the conversation, and
 * in which order, is for Claude to say.
 */
export async function conversation(home: string, id: string, limit: number): Promise<HistoryItem[]> {
  let all: SessionMessage[] = await getSessionMessages(id);
  const file = all.some(isSummary) && (await findConversation(home, id));
  if (file && toHistory(all).length < limit) {
    const lines = (await fs.readFile(path.join(home, file), 'utf8')).split('\n'), cuts = [0, ...lines.flatMap((l, n) => (l.includes(boundary) ? [n] : []))];
    for (let n = cuts.length - 1; n > 0 && toHistory(all).length < limit; n--) {
      const part = entries(lines.slice(cuts[n - 1], cuts[n])), sessionStore: SessionStore = { load: async () => part, append: async () => {} };
      const before = await getSessionMessages(id, { sessionStore }), known = new Set(before.map((m) => m.uuid));
      // Claude can keep the last messages as they are. They stand in both parts.
      all = [...before, ...all.filter((m) => !known.has(m.uuid))];
    }
  }
  return toHistory(all).slice(-limit);
}

/** One of the images of an item. They only stand in the file: the conversation above says how many there are. */
export async function pictureOf(home: string, id: string, item: string, n: number): Promise<Picture | null> {
  const [, part] = /^([\w-]+)(?::\d+)?$/.exec(item) ?? [], file = part && /^[\w-]+$/.test(id) && (await findConversation(home, id));
  if (!file) return null;
  const lines = createInterface({ input: createReadStream(path.join(home, file)), crlfDelay: Infinity });
  for await (const line of lines) {
    if (!line.includes(part) || !line.includes('"image"')) continue;
    const images = entries([line]).map((m) => imagesIn(m, item)).find(Boolean);
    if (images) return lines.close(), toPicture(images[n]);
  }
  return null;
}
