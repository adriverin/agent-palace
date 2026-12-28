// What is happening. Made from the state of the page whenever that changes. A view that says the
// same as before must be the same object, so that the engine can tell what changed by `===`.

/** The same words and colours as on the cards of the dashboard, with one more for what has not started. Whoever is done has no desk and is in no scene, only in the `progress` of its place. */
export type Mood = 'need' | 'work' | 'good' | 'idle' | 'fail' | 'off' | 'planned';
/** What a working agent does at the moment, worked out from its latest tool call. */
export type Doing = 'typing' | 'reading' | 'searching' | 'running' | 'testing' | 'thinking' | 'planning';

export interface AgentView {
  /** Of the session or the planned agent. Its desk has the same one. */
  key: string;
  /** Such as UTG-02. Can be empty. */
  code: string;
  name: string;
  /** Which program it is: `claude`, `codex`, `gemini` and so on. Decides the look of the character. */
  harness: string;
  /** In words, with its account, such as `Claude (account2)`. */
  harnessName: string;
  /** In words, such as `Opus 5.6`. Empty if it is not known. */
  model: string;
  /** `manager`: an orchestrator. `guide`: the one behind the message bar. */
  role: 'worker' | 'manager' | 'guide';
  /** What it was asked for, short. */
  goal: string;
  /** The one line worth reading now, as on its card. */
  line: string;
  mood: Mood;
  /** The mood in words, such as `Needs permission`. */
  status: string;
  /** Null unless it works. */
  doing: Doing | null;
  /** Null unless the user has to do something. */
  needs: 'permission' | 'question' | 'error' | 'start' | null;
  /** Steps of its own plan. */
  progress: { done: number; total: number } | null;
}

/** How many agents are in which mood. Moods that nobody is in are left out. */
export type Counts = Partial<Record<Mood, number>>;

export interface PlaceView {
  /** Of the town or the building. */
  id: string;
  name: string;
  /** What it is about: the description of the task, or the headline of the project summary. Can be empty. */
  objective: string;
  /** What is being done there now, most important first. A few short lines. */
  active: string[];
  counts: Counts;
  /** Agents and planned ones that are done, of all. */
  progress: { done: number; total: number } | null;
  /** What waits for the user there, most urgent first. */
  issues: { agent: string; text: string }[];
  /** Agents that are open and have no desk, because even the largest building has only so many. The sign says it, such as “+14”. */
  standing: number;
}

export interface Scene {
  agents: ReadonlyMap<string, AgentView>;
  /** Every town and every building, also those of other places, by id. The map needs them for its signs. */
  places: ReadonlyMap<string, PlaceView>;
}
