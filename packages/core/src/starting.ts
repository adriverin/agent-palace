// The model and the effort of an agent that starts without a choice of its own. The app decides by this,
// and the page shows by it what will happen.
import type { ModelChoice } from './types.ts';

/** What the user has set for the new agents of one account or program. */
export interface Starting {
  /** Without one, the agent uses the model from its own settings. */
  model?: string;
  /** Without one, it is medium. */
  effort?: string;
}
/** The level until the user sets another one. */
export const usualEffort = 'medium';

/** Whether a session that reports this model uses the one from the list. */
export const isModel = (m: ModelChoice, said: string) => m.id === said || m.reported === said;

/** The levels to try, the most wanted first. A model does not have to have the one that was set. */
export const wantedEfforts = (set: Starting = {}) => [...new Set([set.effort || usualEffort, usualEffort])];

/**
 * `model` and `effort` are empty if none is to be named: then the agent uses its own. `of` is the model that it will
 * work with, if that is known. What was chosen always wins. A model that was set but is not offered any more does not count.
 */
export function startsWith(all: ModelChoice[], set: Starting = {}, chosen: Starting = {}): { model: string; effort: string; of: ModelChoice | undefined } {
  const model = chosen.model || (set.model && (!all.length || all.some((m) => isModel(m, set.model!))) ? set.model : '');
  const of = all.find((m) => (model ? isModel(m, model) : m.usual));
  return { model, of, effort: chosen.effort || wantedEfforts(set).find((l) => of?.efforts?.includes(l)) || '' };
}
