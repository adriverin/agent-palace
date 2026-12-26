// Also for the browser, so without anything of Node.
import type { Session } from './state.ts';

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
