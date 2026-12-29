import { clip } from '@acc/core';
import type { AgentEventBody, AgentRequest, Answer, Approvals, HistoryItem, Limit, Question } from '@acc/core';
import { span } from '@acc/core/limits';
import type { Msg } from '@acc/core/rpc';
import { used, type RateLimits, type ThreadStatus } from './protocol.ts';

/** `/bin/zsh -lc 'touch x'` -> `touch x`. The wrapper is noise to a reader. */
export function plainCommand(command: string): string {
  const m = /^\S*\/(?:zsh|bash|sh) -l?c (?:'([\s\S]*)'|"([\s\S]*)"|([\s\S]*))$/.exec(command);
  // Only unwrap simple quoting: a rewritten command must never mislead.
  const inner = m?.[1] ?? m?.[2] ?? m?.[3];
  return inner && !/['"\\]/.test(inner) ? inner : command;
}

export const toApprovals = (reviewer: unknown, policy?: unknown): Approvals =>
  policy === 'never' ? 'automatic' : reviewer === 'user' ? 'user' : typeof reviewer === 'string' ? 'automatic' : 'unknown';

export function toExecution(status: ThreadStatus): AgentEventBody {
  switch (status.type) {
    case 'active': {
      const f = status.activeFlags ?? [];
      return { kind: 'execution', execution: f.includes('waitingOnApproval') ? 'waiting_permission' : f.includes('waitingOnUserInput') ? 'waiting_input' : 'working' };
    }
    case 'idle':
      return { kind: 'execution', execution: 'idle' };
    case 'systemError':
      return { kind: 'execution', execution: 'failed' };
    case 'notLoaded':
      return { kind: 'connection', connection: 'stored' };
    default:
      return { kind: 'execution', execution: 'unknown' };
  }
}

function toQuestion(q: any, n: number): Question {
  return {
    id: String(q.id ?? n),
    text: q.question ?? q.title ?? q.header ?? '',
    options: (q.options ?? []).map((o: any) => (typeof o === 'string' ? { label: o } : { label: o.label, ...(o.description ? { description: o.description } : {}) })),
  };
}

const changesText = (changes: any[] = []) =>
  changes.map((c) => {
    // Codex sends the bare content of an added or deleted file, and a diff otherwise.
    const mark = c.kind?.type === 'add' ? '+' : c.kind?.type === 'delete' ? '-' : '';
    const diff = String(c.diff ?? '').replace(/\n$/, '');
    return `${c.path}\n${mark ? diff.split('\n').map((l) => `${mark} ${l}`).join('\n') : diff}`;
  }).join('\n');

/** Where the images of an item are: in the item itself, or in a file that Codex names there. */
export function imagesOf(i: any): ({ kept: string } | { path: string })[] {
  const kept = (all: any[], of: (c: any) => unknown) => all.map(of).filter((x): x is string => typeof x === 'string').map((x) => ({ kept: x }));
  // An address on the net is not followed.
  const inside = (url: unknown) => (typeof url === 'string' && url.startsWith('data:') ? url : undefined);
  switch (i.type) {
    case 'imageView':
      return typeof i.path === 'string' ? [{ path: i.path }] : [];
    case 'imageGeneration':
      return typeof i.savedPath === 'string' ? [{ path: i.savedPath }] : i.result ? kept([i], () => i.result) : [];
    case 'mcpToolCall':
      return kept(i.result?.content ?? [], (c) => (c?.type === 'image' ? c.data : undefined));
    case 'dynamicToolCall':
      return kept(i.contentItems ?? [], (c) => inside(c?.imageUrl));
    case 'userMessage':
      return (i.content ?? []).flatMap((c: any) => (c.type === 'localImage' && typeof c.path === 'string' ? [{ path: c.path }] : kept([c], () => (c.type === 'image' ? inside(c.url) : undefined))));
    default:
      return [];
  }
}
const counted = (i: any) => { const { length } = imagesOf(i); return length ? { images: length } : {}; };

function tool(item: any, phase: 'started' | 'completed'): AgentEventBody | null {
  const status = phase === 'started' ? 'started' : item.status === 'declined' ? 'declined' : item.status === 'failed' ? 'failed' : 'completed';
  const base = { kind: 'tool', toolId: item.id, status } as const;
  switch (item.type) {
    case 'commandExecution':
      return { ...base, name: 'shell', summary: plainCommand(item.command ?? ''), ...(item.aggregatedOutput ? { output: clip(item.aggregatedOutput) } : {}) };
    case 'fileChange': {
      const files = (item.changes ?? []).map((c: any) => c.path as string);
      return { ...base, name: 'edit', summary: `Edit ${files.join(', ')}`, files, detail: clip(changesText(item.changes)) };
    }
    case 'mcpToolCall':
      return { ...base, name: `${item.server}.${item.tool}`, summary: `${item.server}: ${item.tool}`, detail: clip(JSON.stringify(item.arguments ?? {}, null, 2)), ...counted(item) };
    case 'dynamicToolCall':
      return { ...base, name: item.tool, summary: item.tool, ...counted(item) };
    case 'imageView':
      return { ...base, name: 'view_image', summary: `View ${item.path ?? 'an image'}`, ...counted(item) };
    case 'imageGeneration':
      return { ...base, name: 'image', summary: 'Make an image', ...(item.revisedPrompt ? { detail: clip(item.revisedPrompt) } : {}), ...counted(item) };
    case 'webSearch':
      return { ...base, name: 'web_search', summary: `Search ${item.query ?? ''}`.trim() };
    case 'contextCompaction':
      return { ...base, name: 'compact', summary: 'Shorten the conversation to a summary' };
    default:
      return null;
  }
}

/**
 * Codex numbers its requests from a counter that restarts with the server. The
 * item makes the id unique, so an old answer can never reach a newer request.
 */
export const requestKey = (m: Msg) => `${m.id}-${m.params?.itemId ?? m.params?.turnId ?? ''}`;

/** One provider message to zero or more common events. Pure. */
export function translate(m: Msg, itemOf: (itemId: string) => any = () => undefined): AgentEventBody[] {
  const p = m.params ?? {};
  switch (m.method) {
    case 'thread/status/changed':
      return [toExecution(p.status)];
    case 'thread/settings/updated': {
      const t = p.threadSettings ?? {};
      return [{ kind: 'info', info: { ...(t.model ? { model: t.model } : {}), ...(t.effort === undefined ? {} : { effort: t.effort ?? '' }), approvals: toApprovals(t.approvalsReviewer, t.approvalPolicy) } }];
    }
    case 'thread/name/updated':
      return p.threadName ? [{ kind: 'info', info: { name: p.threadName } }] : [];
    case 'turn/started':
      return [{ kind: 'execution', execution: 'working' }];
    case 'turn/completed': {
      const { id: turnId, status, error } = p.turn;
      const outcome = status === 'interrupted' ? 'interrupted' : status === 'failed' ? 'failed' : 'completed';
      return [{ kind: 'turn_ended', outcome, turnId, ...(error?.message ? { error: error.message } : {}) }];
    }
    case 'turn/plan/updated':
      return [{ kind: 'plan', steps: ((p.plan ?? []) as any[]).map((s, n) => ({ id: String(n), text: String(s.step ?? ''), state: s.status === 'completed' ? 'done' : s.status === 'inProgress' ? 'doing' : 'todo' })) }];
    case 'item/started': {
      const t = tool(p.item, 'started');
      return t ? [t] : [];
    }
    case 'item/completed': {
      const i = p.item;
      if (i.type === 'agentMessage') return [{ kind: 'message', id: i.id, role: 'agent', text: i.text ?? '', ...(i.questions?.length ? { question: toQuestion(i.questions[0], 0) } : {}) }];
      if (i.type === 'userMessage') return [{ kind: 'message', id: i.id, role: 'user', text: userText(i), ...counted(i) }];
      // What plan mode ends with.
      if (i.type === 'plan') return [{ kind: 'message', id: i.id, role: 'agent', text: i.text ?? '' }];
      const t = tool(i, 'completed');
      return t ? [t] : [];
    }
    default:
      if (m.id !== undefined && used.serverRequests.includes(m.method ?? '')) return [{ kind: 'request', request: toRequest(m, itemOf) }];
      return [{ kind: 'native', type: m.method ?? 'unknown' }];
  }
}

/** Skills are named in the text as well, and images are shown. */
const userText = (i: any) => (i.content ?? []).filter((c: any) => c.type !== 'skill' && !imagesOf({ type: 'userMessage', content: [c] }).length).map((c: any) => (c.type === 'text' ? c.text : `[${c.type}]`)).join('\n');

const length = (w: { windowDurationMins: number | null }) => (w.windowDurationMins ? span(w.windowDurationMins) : 'Plan');
/** Each kind of use has a limit for a few hours and one for the week. Some models are counted apart. */
export const toLimits = (all: RateLimits[]): Limit[] => all.flatMap((r) => [r.primary, r.secondary].flatMap((w) => (w ? [{
  name: r.limitName ? `${r.limitName}, ${length(w).toLowerCase()}` : length(w), used: w.usedPercent, ...(w.resetsAt ? { resetsAt: w.resetsAt * 1000 } : {}),
}] : [])));

function toRequest(m: Msg, itemOf: (id: string) => any): AgentRequest {
  const p = m.params ?? {};
  const id = requestKey(m);
  const reason = p.reason ? { detail: String(p.reason) } : {};
  switch (m.method) {
    case 'item/commandExecution/requestApproval': {
      if (p.networkApprovalContext) {
        const n = p.networkApprovalContext;
        return { id, kind: 'permission', title: `Allow network access to ${n.host}`, detail: `${n.protocol ?? ''} ${p.command ?? ''}`.trim(), choices: ['allow', 'allow_session', 'deny'] };
      }
      return {
        id, kind: 'permission', title: 'Run a command', ...reason, command: plainCommand(p.command ?? ''), cwd: p.cwd ?? '',
        // A managed "human" check only accepts a one-time decision.
        choices: p.kind === 'humanCommand' ? ['allow', 'deny'] : ['allow', 'allow_session', 'deny'],
      };
    }
    case 'item/fileChange/requestApproval': {
      const changes: any[] = itemOf(p.itemId)?.changes ?? [];
      return { id, kind: 'permission', title: 'Edit files', detail: [p.reason, changesText(changes)].filter(Boolean).join('\n\n'), files: changes.map((c) => c.path), choices: ['allow', 'allow_session', 'deny'] };
    }
    case 'item/permissions/requestApproval':
      return { id, kind: 'permission', title: 'Grant extra permissions', detail: [p.reason, JSON.stringify(p.permissions)].filter(Boolean).join('\n'), cwd: p.cwd ?? '', choices: ['allow', 'allow_session', 'deny'] };
    case 'item/tool/requestUserInput':
      return { id, kind: 'question', title: p.questions?.[0]?.question ?? 'Question', questions: (p.questions ?? []).map(toQuestion), choices: [] };
    default:
      return { id, kind: 'unsupported', title: p.message ?? m.method ?? 'Request', detail: 'This kind of request can only be answered in Codex itself, or refused here.', choices: m.method === 'mcpServer/elicitation/request' ? ['deny'] : [] };
  }
}

/** The reply Codex expects for a request. Throws on an answer that does not fit. */
export function toResponse(m: Msg, answer: Answer): unknown {
  if (m.method === 'item/tool/requestUserInput') {
    if (answer.type !== 'answers') throw new Error('This request needs answers, not a decision.');
    return { answers: Object.fromEntries(Object.entries(answer.answers).map(([id, a]) => [id, { answers: a }])) };
  }
  if (answer.type !== 'decision') throw new Error('This request needs a decision, not answers.');
  const { decision } = answer;
  switch (m.method) {
    case 'item/commandExecution/requestApproval':
    case 'item/fileChange/requestApproval':
      return { decision: decision === 'allow' ? 'accept' : decision === 'allow_session' ? 'acceptForSession' : 'decline' };
    case 'item/permissions/requestApproval':
      return { permissions: decision === 'deny' ? {} : m.params.permissions, scope: decision === 'allow_session' ? 'session' : 'turn' };
    case 'mcpServer/elicitation/request':
      if (decision !== 'deny') throw new Error('This request can only be refused here.');
      return { action: 'decline', content: null, _meta: null };
    default:
      throw new Error(`Cannot answer ${m.method} here.`);
  }
}

export function toHistory(entries: any[]): HistoryItem[] {
  // Codex lists items by when they ended. A command belongs where it started, as it appears live.
  const start = (e: any) => e.startedAtMs ?? e.completedAtMs ?? 0;
  return entries.toSorted((a, b) => start(a) - start(b)).flatMap((e): HistoryItem[] => {
    const i = e.item;
    const at = e.completedAtMs ?? e.startedAtMs;
    const base = { id: String(i.id), ...(at ? { at } : {}) };
    if (i.type === 'userMessage') return [{ ...base, role: 'user', text: userText(i), ...counted(i) }];
    if (i.type === 'agentMessage' || i.type === 'plan') return i.text ? [{ ...base, role: 'agent', text: i.text }] : [];
    const t = tool(i, 'completed');
    if (t?.kind !== 'tool') return [];
    const { files, detail, output, images } = t;
    return [{ ...base, role: 'tool', text: t.summary, status: i.status === 'inProgress' ? 'started' : t.status, ...(files ? { files } : {}), ...(detail ? { detail } : {}), ...(output ? { output } : {}), ...(images ? { images } : {}) }];
  });
}
