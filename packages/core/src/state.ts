import path from 'node:path';
import { readPassed, readSigned, withoutFiles } from './signature.ts';
import type { AgentEvent, AgentRequest, Approvals, Connection, Evidence, Execution, Question, Step, TaskState } from './types.ts';

/** Who had a conversation before the user gave it to another agent. */
export interface Before {
  adapterId: string;
  nativeId: string;
  until: number;
  /** The next one took the conversation itself over. Otherwise it was only told what was said, or nothing if it was cleared. */
  whole: boolean;
  /** The user cleared the context: the same agent went on with an empty conversation. */
  cleared?: true;
  /** Nothing has been said since then. A provider keeps no empty conversation, so this one cannot be resumed. */
  unused?: true;
}

export interface Session {
  /** Stays the same for good. It is made from the two below, but those change with the agent. */
  key: string;
  /** Who has the conversation now, and what it is called there. */
  adapterId: string;
  nativeId: string;
  /** Those that had it before, oldest first. */
  earlier: Before[];
  /** `app`: launched or taken over here. `external`: found running elsewhere. */
  origin: 'app' | 'external';
  name: string;
  /** The user chose the name, so the provider may not change it. */
  renamed: boolean;
  /** Nobody named it: this is only how its first prompt begins, until there is something better. */
  standIn: boolean;
  project: string;
  cwd: string;
  branch: string;
  task: string;
  /** Counts within its task or, without one, its project. 0 as long as it has none. See codes.ts. */
  number: number;
  taskState: TaskState;
  model: string;
  /** How much it reasons. Empty if that is not known, or if it has no such setting. */
  effort: string;
  approvals: Approvals;
  createdAt: number;

  connection: Connection;
  connectionNote: string;
  /** Takes our prompts. Otherwise we see its state, and what the provider reports beyond that. */
  attached: boolean;
  execution: Execution;
  evidence: Evidence;
  /** When `execution` last changed, or when we first saw it if `sinceExact` is false. */
  since: number;
  /** False if it was already in this state when we first looked. */
  sinceExact: boolean;
  /** Lets a client say "no recent activity" about a session that looks busy. */
  lastEventAt: number;
  /** Latest message or tool call, one line. */
  activity: string;
  /** What it was asked last, and the start of what it said last. */
  prompt: string;
  said: string;
  /** Its own plan, if it keeps one. */
  plan: Step[];
  /** For an orchestrator: the project whose agents it may direct, or '' for all of them. */
  directs: string | null;
  /** With `directs`: it only talks with the user about that project, and directs nobody. */
  chat: boolean;
  /** The agent that started it of its own accord. Empty if the user wanted it. */
  startedBy: string;
  requests: AgentRequest[];
  lastTurn: { endedAt: number; outcome: 'completed' | 'interrupted' | 'failed'; error?: string; turnId?: string; /** The app or the Mac stopped while it was at work. */ stopped?: true } | null;
  /** Asked in the last message, with no formal request behind it. */
  question: Question | null;
  /** Last execution state reported by the provider, before our own rules. */
  reported: Execution;
}

export const sessionKey = (adapterId: string, nativeId: string) => `${adapterId}/${nativeId}`;

export function newSession(adapterId: string, nativeId: string, origin: Session['origin'], now: number): Session {
  return {
    key: sessionKey(adapterId, nativeId), adapterId, nativeId, earlier: [], origin,
    name: '', renamed: false, standIn: false, project: '', cwd: '', branch: '', task: '', number: 0, taskState: 'active', model: '', effort: '', approvals: 'unknown', createdAt: now,
    connection: 'stored', connectionNote: '', attached: false, execution: 'unknown', evidence: 'observed', since: now, sinceExact: false, lastEventAt: now,
    activity: '', prompt: '', said: '', plan: [], directs: null, chat: false, startedBy: '', requests: [], lastTurn: null, question: null, reported: 'unknown',
  };
}

const cut = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);
const oneLine = (s: string, max = 160) => cut(s.trim().split('\n').find((l) => l.trim())?.trim() ?? '', max);
/** Without the marks of Markdown, for places that show a line or two. */
const unmarked = (s: string) =>
  s.replace(/```[\s\S]*?(```|$)/g, ' ').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+/gm, '').replace(/(\*\*|`)/g, '');
/** The start of a prompt or an answer. */
export const excerpt = (s: string, max = 400) => cut(unmarked(withoutFiles(readPassed(readSigned(s).text).text)).replace(/\s+/g, ' ').trim(), max);

/** A question asked in plain text: the message ends with a question mark. */
export function plainQuestion(text: string): Question | null {
  const last = text.trim().split('\n').at(-1)?.trim() ?? '';
  return /\?["')*_\s]*$/.test(last) ? { id: 'text', text: last, options: [] } : null;
}

/** Turns what was reported into what to show. The only place this is decided. */
function derive(s: Session): { execution: Execution; evidence: Evidence } {
  // A session we cannot see has no known state, whatever it last said.
  if (s.connection !== 'live') return { execution: 'unknown', evidence: 'observed' };
  if (s.requests.length) return { execution: s.requests[0]!.kind === 'question' ? 'waiting_input' : 'waiting_permission', evidence: 'observed' };
  if (s.reported === 'idle' && s.lastTurn?.outcome === 'failed') return { execution: 'failed', evidence: 'observed' };
  // No provider flag exists for this: the agent asked in a message and stopped.
  if (s.reported === 'idle' && s.question && s.lastTurn?.outcome === 'completed') return { execution: 'waiting_input', evidence: 'inferred' };
  return { execution: s.reported, evidence: 'observed' };
}

const settled = (e: Execution) => e === 'idle' || e === 'failed' || e === 'unknown';

/** Applies one event. Pure: returns a new session. */
export function applyEvent(prev: Session, e: AgentEvent): Session {
  const s: Session = { ...prev, lastEventAt: Math.max(prev.lastEventAt, e.at) };
  let evidence: Evidence | undefined;
  switch (e.kind) {
    case 'info': {
      const { cwd, name, branch, model, effort, approvals } = e.info;
      if (cwd) {
        // After the first report an empty project can mean the user chose “No project”.
        if (!s.cwd && !s.project) s.project = path.basename(cwd);
        s.cwd = cwd;
      }
      if (name && !s.renamed) {
        s.name = oneLine(name, 80);
        s.standIn = false;
      }
      if (branch !== undefined) s.branch = branch;
      if (model) s.model = model;
      if (effort !== undefined) s.effort = effort;
      if (approvals) s.approvals = approvals;
      s.lastEventAt = Math.max(prev.lastEventAt, e.info.updatedAt ?? 0);
      break;
    }
    case 'connection':
      s.connection = e.connection;
      s.connectionNote = e.note ?? '';
      // A dropped connection is meant to come back, so remember that we followed it.
      s.attached = e.connection === 'live' ? (e.attached ?? false) : e.connection === 'disconnected' && prev.attached;
      if (s.attached) s.origin = 'app';
      if (e.connection !== 'live') {
        s.requests = [];
        s.reported = 'unknown';
      }
      break;
    case 'execution':
      // New work makes the previous turn's result and question irrelevant.
      if (e.execution === 'working' && settled(prev.reported)) {
        s.lastTurn = null;
        s.question = null;
        s.taskState = 'active';
      }
      s.reported = e.execution;
      break;
    case 'message':
      if (e.aside) break;
      if (e.text.trim()) {
        s.activity = oneLine(unmarked(withoutFiles(readSigned(e.text).text))) || oneLine(e.text);
        s[e.role === 'user' ? 'prompt' : 'said'] = excerpt(e.text);
      }
      // A plan that was carried out says nothing about the next request.
      if (e.role === 'user' && s.plan.every((p) => p.state === 'done')) s.plan = [];
      if (e.role === 'agent') {
        if (e.question) s.question = e.question;
        // A structured question stays the better record if text repeats it.
        else if (e.text.trim() && !s.question?.options.length) s.question = plainQuestion(e.text);
      } else s.question = null;
      break;
    case 'tool':
      if (e.status === 'started') s.activity = oneLine(e.summary || e.name);
      break;
    case 'plan':
      s.plan = e.steps;
      break;
    case 'request':
      s.requests = [...s.requests.filter((r) => r.id !== e.request.id), e.request];
      break;
    case 'request_resolved':
      s.requests = s.requests.filter((r) => r.id !== e.requestId);
      // The provider confirms "working" a moment later; until then it is a guess.
      if (!s.requests.length && prev.requests.length && s.reported.startsWith('waiting_')) {
        s.reported = 'working';
        evidence = 'inferred';
      }
      break;
    case 'turn_ended':
      if (e.turnId && e.turnId === prev.lastTurn?.turnId) break; // reported twice
      s.lastTurn = { endedAt: e.at, outcome: e.outcome, ...(e.error ? { error: e.error } : {}), ...(e.turnId ? { turnId: e.turnId } : {}) };
      if (e.outcome === 'completed' && s.taskState === 'active') s.taskState = 'needs_review';
      break;
    case 'native':
      break;
  }
  const next = derive(s);
  s.execution = next.execution;
  s.evidence = evidence ?? next.evidence;
  if (s.execution !== prev.execution) {
    s.since = e.at;
    s.sinceExact = prev.execution !== 'unknown';
  }
  return s;
}
