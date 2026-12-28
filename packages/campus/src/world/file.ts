// The portable campus: what `campus_export` gives and `campus_import` takes. In words in
// docs/campus-format.md. A file comes from a stranger, so these types say what a good one looks
// like, not what one can rely on: the daemon checks every field (packages/daemon/src/campus-file.ts).
import type { CampusConfig, Plot } from './config.ts';

export const fileFormat = 'agent-campus';
export const fileVersion = 2;

/**
 * `blueprint`: the places, who works where, and what kind of agent. `template`: also prompts, models and what
 * comes after what. `snapshot`: also how far everything is, and the conversations that the providers still have.
 */
export type CampusLevel = 'blueprint' | 'template' | 'snapshot';

interface FilePlace {
  project: string;
  plot: Plot;
  dice: number;
  style: string;
  hue: number;
  label?: string;
}
export interface FileTown extends FilePlace {
  landmark: string;
  scenery: string;
}
export interface FileBuilding extends FilePlace {
  /** Empty for a hall or the castle. The castle alone has "*" as its project. */
  task: string;
  size: number;
  motif: string;
  /** The spot number stays the same through every growth of the building. */
  desks: { at: number; agent: string }[];
}
export interface FileProject {
  name: string;
  /** Stands for its folder, such as `{project:shop}`. */
  folder: string;
  tasks: FileTask[];
  /** Snapshot: the summary. */
  summary?: { headline: string; status: string };
}
export interface FileTask {
  prefix: string;
  name: string;
  about?: string;
}
export interface FileAgent {
  /** Its project and code, such as `shop/UTG-02`, or `shop/manager-1`. */
  id: string;
  /** Empty for one that directs or talks about all projects. */
  project: string;
  /** The prefix of its task. Empty for managers and guides. */
  task: string;
  number: number;
  role: 'worker' | 'manager' | 'guide';
  /** Kind and number, such as `claude` or `claude#2`. Never the name of an account. */
  agent: string;
  /** Left out unless the names were to be kept. */
  name?: string;
  /** The name is only how its prompt begins. */
  standIn?: true;
  // From here on: template.
  prompt?: string;
  model?: string;
  /** What it may do without asking. A wish: an import never gives more than the user's own settings do. */
  approvals?: 'native' | 'ask' | 'automatic';
  /** What it comes after: ids of agents, or `task:shop/UTG`. */
  after?: string[];
  /** How it starts then. Whatever this says, after an import the user is asked. */
  starts?: 'itself' | 'ok' | 'agent';
  passOn?: boolean;
  /** Names of the servers and tools that it used. Only names: they have to be there already. */
  tools?: string[];
  // From here on: snapshot.
  state?: 'planned' | 'working' | 'waiting' | 'finished' | 'failed' | 'idle' | 'done';
  progress?: { text: string; state: 'open' | 'doing' | 'done' }[];
  summary?: { goal: string; progress: string; next: string };
  /** What was said, oldest first. The oldest is left out when it would be too much. */
  conversation?: FileMessage[];
}
export interface FileMessage {
  role: 'user' | 'agent' | 'tool';
  text: string;
}
export interface CampusFile {
  format: typeof fileFormat;
  version: number;
  level: CampusLevel;
  seed: string;
  /** Snapshot: how much of the conversations could be in it, in bytes: for each agent, and for all. */
  limits?: { agent: number; all: number };
  projects: FileProject[];
  towns: FileTown[];
  buildings: FileBuilding[];
  agents: FileAgent[];
}

/** What `campus_export` takes. */
export interface CampusExportOptions {
  level: CampusLevel;
  /** By name. All visible towns if left out. */
  projects?: string[];
  /** The names of the agents. They are often the beginning of a prompt, so they are only in the file if this is true. */
  keepNames?: boolean;
}

/** What the user decided about a file before it is imported. */
export interface CampusMap {
  /** By the name in the file. One that is not here is not imported. The folder has to be there, and is only ever one that the user chose. */
  projects: Record<string, { name: string; folder: string }>;
  /** By `claude`, `claude#2` and so on: the id of an adapter here. */
  agents: Record<string, string>;
  /** By the model in the file: one here, or empty for the usual one of the agent. One that is not here becomes the usual one. */
  models?: Record<string, string>;
}

/** What `campus_check` says about a file. */
export interface CampusCheck {
  /** What is wrong with it, in sentences. Not empty: it cannot be imported, and the rest is empty. */
  problems: string[];
  level: CampusLevel;
  projects: {
    name: string;
    tasks: number;
    agents: number;
    /** A project here has this name already, so it needs another one. */
    taken: boolean;
    /** What it could be called here. */
    suggested: string;
  }[];
  /** `suggested`: the adapter here that fits, or null if the user has to choose. */
  agents: { id: string; count: number; suggested: string | null }[];
  /** `agent`: which kind uses it. */
  models: { id: string; agent: string; count: number }[];
  /** What will be different from what the file says, and what it cannot bring along, in sentences. */
  notes: string[];
  /** What it looks like: `generate` this for a preview. Nothing of it is here yet. */
  preview: CampusConfig | null;
}

/** What `campus_export` gives. */
export interface CampusExport {
  file: CampusFile;
  /** What was left out or masked, in sentences. */
  left: string[];
}

/** What `campus_record` gives: what a snapshot brought along about an agent, to read. */
export type CampusRecord = Pick<FileAgent, 'state' | 'progress' | 'summary' | 'conversation' | 'tools'> & { /** The id that it had in the file. */ id: string };
