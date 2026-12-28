// Also for the browser, so without anything of Node.
import type { Session } from './state.ts';

/** How far the work on a card is. */
export type Stage = 'todo' | 'doing' | 'review' | 'done';
/**
 * It follows from the agent. One that has not started is `todo`, and so is one that is there but was
 * never asked anything. Only `done` is not: that the work is good is for the user to say.
 */
export const stageOf = (s: Pick<Session, 'taskState' | 'prompt' | 'lastTurn' | 'execution' | 'question'>): Stage =>
  s.taskState === 'done' ? 'done' : s.taskState === 'needs_review' && !s.question ? 'review' : s.prompt || s.lastTurn || s.execution === 'working' ? 'doing' : 'todo';

/**
 * When it finished what it was asked, or null if it has not: its last turn ended
 * without an error, and nothing it asked is open. `evenAsking`: also with a question
 * in its last words.
 */
export function finishedAt(s: Session, evenAsking = false): number | null {
  if (s.lastTurn?.outcome !== 'completed' || s.requests.length || (s.question && !evenAsking)) return null;
  const held = s.execution.startsWith('waiting_') && s.evidence === 'observed';
  return s.connection === 'live' && (s.execution === 'working' || held) ? null : s.lastTurn.endedAt;
}
