// Joining live events with the stored conversation. Safe to use in a browser.
import type { AgentEvent, HistoryItem } from './types.ts';

/** For messages reported without the id they will have in the history. */
const unnamed = 'live-';

/** Adds one live event to a conversation. */
export function addEvent(items: HistoryItem[], e: AgentEvent): HistoryItem[] {
  let next: HistoryItem | null = null;
  if (e.kind === 'message' && e.text.trim()) next = { id: e.id ?? `${unnamed}${e.at}`, role: e.role, text: e.text, at: e.at, ...(e.images ? { images: e.images } : {}) };
  if (e.kind === 'tool') {
    const { toolId: id, summary, status, files, detail, output, images } = e;
    const old = items.find((i) => i.id === id);
    if (!old && !summary) return items;
    next = { ...(old ?? { id, role: 'tool', at: e.at }), text: summary || old!.text, role: 'tool', status, ...(files ? { files } : {}), ...(detail ? { detail } : {}), ...(output ? { output } : {}), ...(images ? { images } : {}) };
  }
  if (!next) return items;
  const at = items.findIndex((i) => i.id === next.id);
  return at < 0 ? [...items, next] : items.with(at, next);
}

/** The stored items that stand for messages which arrived without an id. Newest first, one each. */
function named(history: HistoryItem[], recent: HistoryItem[]): Map<string, string> {
  const plain = (s: string) => s.replace(/\s+/g, ' ').trim();
  const free = history.filter((i) => i.role !== 'tool').reverse(), found = new Map<string, string>();
  for (const r of recent.filter((i) => i.id.startsWith(unnamed)).reverse()) {
    const at = free.findIndex((i) => i.role === r.role && plain(i.text) === plain(r.text));
    if (at >= 0) found.set(r.id, free.splice(at, 1)[0]!.id);
  }
  return found;
}

/**
 * Adds recent live items that the provider has not written down yet, each next
 * to its neighbour. Claude, for one, stores a prompt a moment after taking it.
 */
export function fillGaps(history: HistoryItem[], live: HistoryItem[]): HistoryItem[] {
  const out = [...history], names = named(history, live);
  const recent = live.map((i) => ({ ...i, id: names.get(i.id) ?? i.id }));
  const place = (id: string | undefined) => out.findIndex((i) => i.id === id);
  recent.forEach((item, n) => {
    if (place(item.id) >= 0) return;
    const before = place(recent[n - 1]?.id);
    const after = recent.slice(n + 1).map((r) => place(r.id)).find((i) => i >= 0);
    out.splice(before >= 0 ? before + 1 : (after ?? out.length), 0, item);
  });
  return out;
}
