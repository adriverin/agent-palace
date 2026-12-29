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

/** At work, or held up in it. One that failed is not, and neither is one with a question in its last words: they have stopped, although their program may still be connected. */
export const atWork = (s: Session) => s.connection === 'live' && (s.execution === 'working' || (s.execution.startsWith('waiting_') && s.evidence === 'observed'));

/**
 * When it finished what it was asked, or null if it has not: its last turn ended
 * without an error, and nothing it asked is open. `evenAsking`: also with a question
 * in its last words.
 */
export function finishedAt(s: Session, evenAsking = false): number | null {
  if (s.lastTurn?.outcome !== 'completed' || s.requests.length || (s.question && !evenAsking)) return null;
  return atWork(s) ? null : s.lastTurn.endedAt;
}

/** Whether a text only asks to begin again with an empty context, as in the terminals. */
export const clears = (text: string) => /^\/(clear|new|reset)$/.test(text.trim());
/** What the user should know before that. */
export const clearing = (s: Session) =>
  `${atWork(s) ? 'It is at work, and this interrupts it. ' : ''}The agent forgets everything that was said and starts again with an empty conversation. This cannot be undone. You can still read it here.${s.connection === 'live' && !s.attached ? ' In the terminal it goes on as before.' : ''}`;
