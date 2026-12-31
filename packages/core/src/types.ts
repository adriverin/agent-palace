// Shared vocabulary. Nothing in this package may import a provider.

/** What the agent process is doing, as far as we know. */
export type Execution = 'working' | 'waiting_permission' | 'waiting_input' | 'idle' | 'failed' | 'unknown';
/** Whether we can currently see the agent. `disconnected` means we should but cannot. */
export type Connection = 'live' | 'stored' | 'disconnected';
/** Whether the work is finished. Only the user sets `done`. */
export type TaskState = 'active' | 'needs_review' | 'done';
/** `observed`: the provider said so. `inferred`: we worked it out. */
export type Evidence = 'observed' | 'inferred';
/** `automatic`: the provider decides approvals itself, so none reach the inbox. */
export type Approvals = 'user' | 'automatic' | 'unknown';

export interface Question {
  id: string;
  text: string;
  options: { label: string; description?: string }[];
  multiSelect?: boolean;
}

export type Decision = 'allow' | 'allow_session' | 'deny';

/** Something the agent is blocked on. */
export interface AgentRequest {
  id: string;
  /** `unsupported` can only be refused here, or answered in the provider's own app. */
  kind: 'permission' | 'question' | 'unsupported';
  title: string;
  detail?: string;
  command?: string;
  cwd?: string;
  files?: string[];
  questions?: Question[];
  choices: Decision[];
  /** What `allow_session` would cover, in words. Show it before offering it. */
  sessionScope?: string;
  /** The provider's own words for `allow_session`, where it decides how far and how long that reaches. */
  sessionLabel?: string;
  /** Must not be approvable with a single stray key. */
  careful?: boolean;
}

export type Answer =
  | { type: 'decision'; decision: Decision; message?: string }
  | { type: 'answers'; answers: Record<string, string[]> };

/** One step of the plan that an agent keeps for itself. */
export interface Step {
  id: string;
  text: string;
  state: 'todo' | 'doing' | 'done';
}

export type ToolStatus = 'started' | 'completed' | 'failed' | 'declined';

/** An image on this Mac that an agent gets to see together with its prompt. */
export interface PromptImage {
  path: string;
  /** Such as `image/png`. */
  type: string;
}
/** An image to show. */
export interface Picture {
  type: string;
  /** In base64. */
  data: string;
}

/** Keeps very long tool input and output out of the interface, and says so. */
export const clip = (s: string, max = 8000) => (s.length > max ? `${s.slice(0, max)}\n… ${s.length - max} more characters` : s);

export type AgentEventBody =
  | { kind: 'info'; info: SessionInfo }
  /** `attached`: it takes our prompts, and its requests and messages reach us. */
  | { kind: 'connection'; connection: Connection; attached?: boolean; note?: string }
  | { kind: 'execution'; execution: Execution; note?: string }
  /**
   * `id` and `toolId` match the ids in `history`, so the two can be merged.
   * `aside`: a command such as /usage, or its answer. It is shown, but says nothing about the work.
   */
  | { kind: 'message'; id?: string; role: 'user' | 'agent'; text: string; question?: Question; aside?: true; images?: number }
  | { kind: 'tool'; toolId: string; name: string; summary: string; status: ToolStatus; files?: string[]; detail?: string; output?: string; images?: number }
  /** The whole plan, each time it changes. */
  | { kind: 'plan'; steps: Step[] }
  | { kind: 'request'; request: AgentRequest }
  | { kind: 'request_resolved'; requestId: string }
  /**
   * Every finished turn must produce one, even if the adapter has to infer it.
   * `old`: it ended before we started following, so it is context, not news.
   */
  | { kind: 'turn_ended'; outcome: 'completed' | 'interrupted' | 'failed'; error?: string; turnId?: string; old?: boolean }
  /** Provider event with no common meaning. Only `raw` is useful. */
  | { kind: 'native'; type: string };

export type AgentEvent = AgentEventBody & {
  nativeId: string;
  at: number;
  /** The provider's own event, untouched. */
  raw?: unknown;
};

/** Facts about a session that change rarely. Absent fields leave the old value. */
export interface SessionInfo {
  cwd?: string;
  name?: string;
  branch?: string;
  model?: string;
  /** How much it reasons, as the provider calls it. Empty if it says that there is no such setting. */
  effort?: string;
  approvals?: Approvals;
  updatedAt?: number;
}

export type Can = { ok: true; confirm?: string } | { ok: false; why: string };
/** Per session, not per provider: it depends on how the session was started. */
export interface Capabilities {
  send: Can;
  steer: Can;
  respond: Can;
  interrupt: Can;
  attach: Can;
}

/** A program that gives an agent more tools, over the Model Context Protocol. */
export interface ToolServer {
  name: string;
  command: string;
  args: string[];
  env: Record<string, string>;
}
/** What an agent is given beyond its own settings, each time its process starts. */
export interface Extras {
  /** Launching with these is the user's consent to their use. */
  tools?: ToolServer;
  instructions?: string;
  /** The folder with what the user gave to agents. Reading there needs no permission. */
  reads?: string;
}

export interface LaunchOptions extends Extras {
  cwd: string;
  prompt?: string;
  /** What it gets to see with its prompt. Their paths stand in the prompt, too. */
  images?: PromptImage[];
  name?: string;
  model?: string;
  /** One of the levels of the model. Left out, it is what the user's own settings say. */
  effort?: string;
  /** Taken where it offers this, for one that says so only when it runs. Never a reason to fail. Of the levels, the first one that it has. */
  prefer?: { model?: string; efforts?: string[] };
  /** `native`, also if left out: it asks what it would ask in its own app, by the user's own settings there. `ask` sends approvals to the user. `automatic` needs `setApprovals`. */
  approvals?: 'native' | 'ask' | 'automatic';
  /** Continue from a copy of this session's conversation. */
  forkOf?: string;
  /** Extra provider options, passed through as they are. */
  native?: Record<string, unknown>;
}

export interface StoredSession extends SessionInfo {
  nativeId: string;
}

export interface HistoryItem {
  id: string;
  role: 'user' | 'agent' | 'tool';
  text: string;
  at?: number;
  /** For tools: how it ended, which files it changed, what it was given and what came back. */
  status?: ToolStatus;
  files?: string[];
  detail?: string;
  output?: string;
  /** How many images came with it: those that the user added, or what a tool showed the agent. `image` has them. */
  images?: number;
  /** For a tool that changed the plan: the plan after it. */
  plan?: Step[];
  /** Nobody said this. The context was cleared here, so the agent does not know what comes before it. */
  cut?: true;
}

export interface AdapterHealth {
  ok: boolean;
  version?: string;
  note?: string;
}

/** Something the user can type to an agent that means more to it than its text. */
export interface Command {
  /** As typed, with its sign: `/compact`, or `$pdf` for a skill of Codex. */
  name: string;
  about: string;
  /** What can follow it. */
  hint?: string;
  /** Other names for it, also with their sign. */
  also?: string[];
}

/** A model that an agent can work with. */
export interface ModelChoice {
  /** What `launch` and `setModel` take. */
  id: string;
  name: string;
  about?: string;
  /** What a session says that it uses, where that is not the id: `opus` stands for `claude-opus-5-6`. */
  reported?: string;
  /** An earlier one, which the provider lists apart from the others. */
  earlier?: true;
  /** The levels at which it can reason, from low to high. Missing if it has no such setting. */
  efforts?: string[];
  /** The level that it has if none is named, as far as the provider says. */
  effort?: string;
  /** The one that is used if none is named. */
  usual?: true;
}

/** One limit of a plan. It is full again at `resetsAt`. */
export interface Limit {
  /** The time it is for, such as `5 hours`, and the model if it is only for one. */
  name: string;
  /** In percent, 0 to 100. */
  used: number;
  resetsAt?: number;
}
/** What an account has used of its plan. */
export interface Usage {
  /** What the provider calls the plan, such as `pro`. */
  plan?: string;
  /** None if the account is billed in another way, or if they are not known yet. */
  limits: Limit[];
  /** When the provider said so. */
  at: number;
  /** Why there is nothing newer. */
  problem?: string;
}

/** A file with instructions that agents read when their conversation begins, such as CLAUDE.md. It need not be there. */
export interface Guide {
  path: string;
  /** Whether the agents of this provider read it. */
  read: boolean;
  /** What to know about that, in a sentence or two. */
  note?: string;
  /** What a new one should begin with. */
  begin?: string;
}
export interface Guides {
  /** The user's own, for all projects. */
  own: Guide;
  /** Those of a folder. */
  here: Guide[];
}

export interface AdapterSink {
  event(e: AgentEvent): void;
  health(h: AdapterHealth): void;
  /** The provider mentioned the limits of its own accord, for example with an answer. */
  usage?(u: Usage): void;
}

export interface ProviderAdapter {
  /** Unique per account, such as `claude` or `codex`. */
  readonly id: string;
  readonly provider: string;
  /** False if a launch cannot be told to send every approval to the user (`approvals: 'ask'`). */
  readonly canAsk?: boolean;
  /**
   * `follow` lists the sessions followed before a restart. Adapters whose
   * sessions outlive the app pick them up again; others ignore it.
   */
  start(sink: AdapterSink, follow: string[]): Promise<void>;
  /** Releases everything. Conversations stay with the provider. */
  stop(): Promise<void>;
  /** Resolves with the provider's own session id. */
  launch(o: LaunchOptions): Promise<string>;
  /**
   * Starts following a session. Without `confirmed`, rejects with
   * `NeedsConfirmation` when it might be open somewhere we cannot see.
   */
  attach(nativeId: string, o?: Extras & { confirmed?: boolean; cwd?: string; /** Who decided before, if the user chose that here. */ approvals?: 'ask' | 'automatic'; /** How much it reasoned before, for a provider that forgets it. */ effort?: string }): Promise<void>;
  /** Stops following and frees resources. The conversation is kept. */
  release(nativeId: string): Promise<void>;
  /** `images`: an agent that cannot see any leaves them out. Their paths stand in the text. */
  send(nativeId: string, text: string, images?: PromptImage[]): Promise<void>;
  respond(nativeId: string, requestId: string, answer: Answer): Promise<void>;
  interrupt(nativeId: string): Promise<void>;
  /**
   * Switches a session that is attached. Only for providers with a mode of their own
   * that checks each step and lets routine ones pass. Rejects if it stays as it was.
   */
  setApprovals?(nativeId: string, to: 'ask' | 'automatic'): Promise<void>;
  /**
   * Takes a whole conversation over from another account of the same provider, so that it can be
   * attached here under the same id. The other account keeps what it has. Call it while nobody
   * writes to the conversation. Rejects if both have gone on with it since.
   */
  adopt?(nativeId: string, from: ProviderAdapter): Promise<void>;
  history(nativeId: string, o?: { limit?: number; cwd?: string }): Promise<HistoryItem[]>;
  /** For how many days the provider keeps a conversation that nobody uses. Without this, it is for good. */
  keepsFor?(): Promise<number>;
  /**
   * One of the images that belong to an item of the conversation, by its place among them. Read from the
   * conversation itself and nowhere else, so that nobody gets to see another file this way. Null if there is none.
   */
  image?(nativeId: string, o: { item: string; n: number; cwd?: string }): Promise<Picture | null>;
  /** Past conversations that could be resumed, newest first. */
  listStored(o?: { limit?: number }): Promise<StoredSession[]>;
  capabilities(nativeId: string): Capabilities;
  /**
   * What can be typed to an agent in this folder, or to this session if it runs here. `send` takes
   * it like any other text and does what the provider's own app would do.
   */
  commands?(o: { cwd: string; nativeId?: string }): Promise<Command[]>;
  /** The files with instructions that its agents read, for the user and in this folder. */
  guides?(folder?: string): Promise<Guides>;
  /** The models of this account, or of this session if it runs here. Empty if the agent does not say. Asking costs nothing of the plan. */
  models?(o?: { nativeId?: string }): Promise<ModelChoice[]>;
  /** Another model for a session that is attached, from its next step or turn on. */
  setModel?(nativeId: string, model: string): Promise<void>;
  /** Another level of reasoning for a session that is attached, from its next step or turn on. */
  setEffort?(nativeId: string, effort: string): Promise<void>;
  /** From when on that holds for one that is at work. Without this, the agent itself decides. */
  readonly effortFrom?: 'step' | 'turn';
  /** What it offers, and at which levels, is only certain once a session is open. So a launch gets as `prefer` what the user did not choose for it. */
  readonly offersLate?: true;
  /** Asks the provider how much of the plan is used. It costs nothing of the plan. */
  usage?(): Promise<Usage>;
  /** The model behind `oneOff`, in words. */
  readonly oneOffModel?: string;
  /** One question, with an answer in the given shape (a JSON schema). No tools, and no session is kept. `model`: another one than the small one of `oneOffModel`. */
  oneOff?(prompt: string, schema: object, model?: string): Promise<unknown>;
}

/** The action is possible but the user has to accept a risk first. */
export class NeedsConfirmation extends Error {
  readonly code = 'needs_confirmation';
}
/** The action is not possible for this session. */
export class NotPossible extends Error {
  readonly code = 'not_possible';
}
