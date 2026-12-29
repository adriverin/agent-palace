import { planStop } from './limits.ts';
import type { Session } from './state.ts';
import type { AgentRequest } from './types.ts';

/** `next`: something that comes after this session waits for the user. */
export type InboxKind = 'permission' | 'question' | 'attention' | 'failed' | 'finished' | 'disconnected' | 'next';

export interface InboxItem {
  key: string;
  sessionKey: string;
  kind: InboxKind;
  title: string;
  detail: string;
  openedAt: number;
  /** Present when it can be answered here. */
  request?: AgentRequest;
}

export interface InboxChanges {
  open: InboxItem[];
  /** Keys of single items, or every item of these kinds for the session. */
  close: { key?: string; kinds?: InboxKind[]; reason: string }[];
}

const requestKey = (s: Session, r: AgentRequest) => `${s.key}#${r.id}`;
const afterTurn: InboxKind[] = ['finished', 'failed', 'question', 'attention'];

/** What changed for the user between two versions of a session. */
export function inboxChanges(prev: Session, next: Session, now: number): InboxChanges {
  const out: InboxChanges = { open: [], close: [] };
  const add = (id: string, kind: InboxKind, title: string, detail = '', request?: AgentRequest) => {
    out.open.push({ key: `${next.key}#${id}`, sessionKey: next.key, kind, title, detail, openedAt: now, ...(request ? { request } : {}) });
  };

  for (const r of next.requests) {
    if (prev.requests.some((p) => p.id === r.id)) continue;
    add(r.id, r.kind === 'question' ? 'question' : r.kind === 'permission' ? 'permission' : 'attention', r.title, r.command ?? r.detail ?? '', r);
  }
  for (const r of prev.requests) if (!next.requests.some((n) => n.id === r.id)) out.close.push({ key: requestKey(prev, r), reason: 'resolved' });

  // Working again: whatever the last turn left behind has been dealt with.
  if (next.execution === 'working' && prev.execution !== 'working' && !prev.requests.length) out.close.push({ kinds: afterTurn, reason: 'continued' });

  // Blocked, but only visible from the outside: point the user at its terminal.
  const blocked = (s: Session) => !s.attached && s.execution.startsWith('waiting_') && s.evidence === 'observed' && !s.requests.length;
  if (blocked(next) && !(blocked(prev) && prev.execution === next.execution)) {
    add(`wait@${now}`, 'attention', next.execution === 'waiting_permission' ? 'Waiting for permission' : 'Waiting for an answer', 'Answer it where the session is open.');
  } else if (blocked(prev) && !blocked(next)) out.close.push({ kinds: ['attention'], reason: 'resolved' });

  const turn = next.lastTurn;
  if (turn && turn !== prev.lastTurn && turn.outcome !== 'interrupted') {
    if (turn.outcome === 'failed') add(`turn@${turn.turnId ?? turn.endedAt}`, 'failed', planStop(turn, undefined, now) ? 'Its plan is used up' : 'Stopped with an error', turn.error ?? '');
    else if (next.question) add(`turn@${turn.turnId ?? turn.endedAt}`, 'question', next.question.text, next.question.options.map((o) => o.label).join(' | '));
    else add(`turn@${turn.turnId ?? turn.endedAt}`, 'finished', 'Finished its turn', next.activity);
  }

  if (next.connection === 'disconnected' && prev.connection !== 'disconnected') add(`lost@${now}`, 'disconnected', 'Connection lost', next.connectionNote);
  if (next.connection !== 'disconnected' && prev.connection === 'disconnected') out.close.push({ kinds: ['disconnected'], reason: 'reconnected' });
  return out;
}

/**
 * Whether an item from an earlier run can still be acted on. A request cannot. If it still stands, the adapter reports it
 * again, as it does with what goes on in a terminal. But nobody else knows of a prompt that did not arrive.
 */
export const survivesRestart = ({ key }: Pick<InboxItem, 'key'>) => /#(turn@.*|stopped|unsent)$/s.test(key);
