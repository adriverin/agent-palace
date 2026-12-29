import type { SDKMessage, CanUseTool, PermissionResult, PermissionUpdate } from '@anthropic-ai/claude-agent-sdk';
import { clip } from '@acc/core';
import { isAside } from './commands.ts';
import type { AgentEventBody, AgentRequest, Answer, Approvals, HistoryItem, Question } from '@acc/core';
import { Plan } from './plan.ts';

export type ToolOptions = Omit<Parameters<CanUseTool>[2], 'signal'>;
export interface Ask {
  tool: string;
  input: Record<string, unknown>;
  options: ToolOptions;
}

const str = (v: unknown) => (typeof v === 'string' ? v : '');

export const toApprovals = (mode: string | undefined): Approvals =>
  // dontAsk refuses what was not allowed before, so it is neither.
  mode === undefined || mode === 'dontAsk' ? 'unknown' : ['auto', 'bypassPermissions'].includes(mode) ? 'automatic' : 'user';

function summary(tool: string, input: Record<string, unknown>): string {
  const what = str(input.command) || str(input.file_path) || str(input.notebook_path) || str(input.pattern) || str(input.url) || str(input.query) || str(input.description);
  return what ? `${tool}: ${what}` : tool;
}
const filesOf = (input: Record<string, unknown>) => [input.file_path, input.notebook_path].filter((f): f is string => typeof f === 'string');

/** The images among the parts of a message or of what a tool gave back. */
const imagesOf = (content: unknown): any[] => (Array.isArray(content) ? content.filter((c) => c?.type === 'image' && c.source?.type === 'base64') : []);
const counted = (content: unknown) => { const { length } = imagesOf(content); return length ? { images: length } : {}; };
export const resultText = (content: unknown): string =>
  typeof content === 'string' ? content : Array.isArray(content) ? content.filter((c) => !imagesOf([c]).length).map((c) => (c.type === 'text' ? c.text : `[${c.type}]`)).join('\n') : '';

/** Whether this entry of a transcript holds the images of an item, and which. An item is what `toHistory` calls so. */
export function imagesIn(m: any, item: string): string[] | null {
  const content = m?.message?.content;
  if (m?.type !== 'user' || !Array.isArray(content)) return null;
  const result = content.find((b) => b?.type === 'tool_result' && b.tool_use_id === item), from = result ? result.content : item === `${m.uuid}:${content.findIndex((b) => b?.type === 'text')}` ? content : null;
  return from && imagesOf(from).map((i) => i.source.data);
}

/** Files that a tool call changes. Reading one is not a change. */
const changed = (tool: string, input: Record<string, unknown>) => (/^(Write|Edit|MultiEdit|NotebookEdit)$/.test(tool) ? filesOf(input) : []);

export function toolStarted(toolId: string, name: string, input: Record<string, unknown>): AgentEventBody {
  const files = changed(name, input);
  return { kind: 'tool', toolId, name, summary: summary(name, input), status: 'started', detail: clip(detail(name, input)), ...(files.length ? { files } : {}) };
}

/** False for entries that Claude Code adds itself. */
export const typedByUser = (text: string) => !/^(<(system-reminder|local-command|command-|task-notification)|\[Request interrupted by user)/.test(text);

/** A command, as it stands in a transcript. */
function typedCommand(text: string): string {
  const [, name = ''] = /<command-name>\s*(\/[^<\s]+)/.exec(text) ?? [], [, args = ''] = /<command-args>([\s\S]*?)<\/command-args>/.exec(text) ?? [];
  return text.startsWith('<command-') ? `${name} ${args}`.trim() : '';
}
/** What Claude goes on with after it has shortened a conversation. It is stored as if the user had said it. */
const summarised = /^This session is being continued from a previous conversation that ran out of context\.\s*/;

export function isSummary(m: { type: string; message: unknown }): boolean {
  const content = (m.message as { content?: unknown } | null)?.content;
  return m.type === 'user' && summarised.test(typeof content === 'string' ? content : Array.isArray(content) ? str(content[0]?.text) : '');
}

/** One SDK message to zero or more common events. Pure. */
export function translate(m: SDKMessage): AgentEventBody[] {
  const native: AgentEventBody[] = [{ kind: 'native', type: 'subtype' in m && m.subtype ? `${m.type}/${m.subtype}` : m.type }];
  // A subagent's messages are not the session's own words.
  if ('parent_tool_use_id' in m && m.parent_tool_use_id) return native;
  switch (m.type) {
    case 'system':
      if (m.subtype === 'init') return [{ kind: 'info', info: { cwd: m.cwd, model: m.model, approvals: toApprovals(m.permissionMode) } }];
      if (m.subtype === 'session_state_changed') {
        // The matching request follows through `canUseTool` and says which kind of wait it is.
        return [{ kind: 'execution', execution: m.state === 'running' ? 'working' : m.state === 'idle' ? 'idle' : 'waiting_permission' }];
      }
      // By /rename. Not among the types of the SDK.
      if ((m.subtype as string) === 'session_title_changed' && str((m as { title?: unknown }).title)) return [{ kind: 'info', info: { name: str((m as { title?: unknown }).title) } }];
      return native;
    case 'assistant': {
      const out = m.message.content.flatMap((b, n): AgentEventBody[] => {
        if (b.type === 'text') return [{ kind: 'message', id: `${m.uuid}:${n}`, role: 'agent', text: b.text }];
        return b.type === 'tool_use' ? [toolStarted(b.id, b.name, (b.input ?? {}) as Record<string, unknown>)] : [];
      });
      return out.length ? out : native;
    }
    case 'user': {
      const content = Array.isArray(m.message.content) ? m.message.content : [];
      const out = content.flatMap((b): AgentEventBody[] => (b.type === 'tool_result' ? [{ kind: 'tool', toolId: b.tool_use_id, name: '', summary: '', status: b.is_error ? 'failed' : 'completed', output: clip(resultText(b.content)), ...counted(b.content) }] : []));
      return out.length ? out : native;
    }
    case 'result': {
      const turnId = m.uuid;
      if (m.terminal_reason?.startsWith('aborted_')) return [{ kind: 'turn_ended', outcome: 'interrupted', turnId }];
      if (m.subtype !== 'success') return [{ kind: 'turn_ended', outcome: 'failed', error: m.errors.join('\n') || m.subtype, turnId }];
      return [m.is_error ? { kind: 'turn_ended', outcome: 'failed', error: m.result, turnId } : { kind: 'turn_ended', outcome: 'completed', turnId }];
    }
    default:
      return native;
  }
}

/**
 * The narrowest permission that "allow for this session" can mean. Claude's
 * full suggestion for one harmless command also turns on accepting every edit,
 * which is more than anyone agrees to by allowing that command.
 */
export function sessionPermission(o: ToolOptions): { updates: PermissionUpdate[]; scope: string } | null {
  if (o.suppressAlwaysAllowRule || o.autoModeUnchecked) return null;
  const rules = (o.suggestions ?? []).filter((s) => s.type === 'addRules' && s.behavior === 'allow');
  if (rules.length) {
    const scope = rules.flatMap((r) => (r.type === 'addRules' ? r.rules : [])).map((r) => (r.ruleContent ? `${r.toolName}(${r.ruleContent})` : `every use of ${r.toolName}`)).join(', ');
    return { updates: rules.map((r) => ({ ...r, destination: 'session' })), scope };
  }
  const edits = (o.suggestions ?? []).find((s) => s.type === 'setMode' && s.mode === 'acceptEdits');
  return edits ? { updates: [{ ...edits, destination: 'session' }], scope: 'every file edit in this session' } : null;
}

export function toRequest(id: string, { tool, input, options: o }: Ask): AgentRequest {
  if (tool === 'AskUserQuestion') {
    const questions = ((input.questions ?? []) as any[]).map((q): Question => ({ id: q.question, text: q.question, options: q.options ?? [], ...(q.multiSelect ? { multiSelect: true } : {}) }));
    return { id, kind: 'question', title: questions[0]?.text ?? 'Question', questions, choices: [] };
  }
  const session = sessionPermission(o);
  const files = filesOf(input);
  const why = [o.decisionReason, o.blockedPath && `Outside the allowed folders: ${o.blockedPath}`].filter(Boolean).join('\n');
  return {
    id, kind: 'permission',
    title: o.title ?? (tool === 'Bash' ? 'Run a command' : tool === 'ExitPlanMode' ? 'Approve the plan' : `Use ${o.displayName ?? tool}`),
    detail: [why, detail(tool, input)].filter(Boolean).join('\n\n'),
    ...(tool === 'Bash' ? { command: str(input.command) } : {}),
    ...(files.length ? { files } : {}),
    choices: session ? ['allow', 'allow_session', 'deny'] : ['allow', 'deny'],
    ...(session ? { sessionScope: session.scope } : {}),
    ...(o.defaultToNo ? { careful: true } : {}),
  };
}

function detail(tool: string, input: Record<string, unknown>): string {
  if (tool === 'Bash') return str(input.description);
  if (tool === 'ExitPlanMode') return str(input.plan);
  if (tool === 'Write') return str(input.content);
  const lines = (s: unknown, mark: string) => str(s).split('\n').map((l) => mark + l).join('\n');
  if (tool === 'Edit') return `${lines(input.old_string, '- ')}\n${lines(input.new_string, '+ ')}`;
  return JSON.stringify(input, null, 2);
}

export function toResult({ tool, input, options }: Ask, answer: Answer): PermissionResult {
  if (tool === 'AskUserQuestion' && answer.type === 'answers') {
    return { behavior: 'allow', updatedInput: { ...input, answers: Object.fromEntries(Object.entries(answer.answers).map(([q, a]) => [q, a.join(', ')])) } };
  }
  if (answer.type !== 'decision') throw new Error('This request needs a decision, not answers.');
  if (answer.decision === 'deny') return { behavior: 'deny', message: answer.message || 'The user rejected this. Do not retry it.' };
  if (tool === 'AskUserQuestion') throw new Error('This request needs answers, not a decision.');
  if (answer.decision === 'allow') return { behavior: 'allow', updatedInput: input };
  const session = sessionPermission(options);
  if (!session) throw new Error('This can only be allowed once.');
  return { behavior: 'allow', updatedInput: input, updatedPermissions: session.updates };
}

/** Transcript entries to a readable conversation. */
export function toHistory(messages: { type: string; uuid: string; message: unknown; parent_tool_use_id: string | null }[]): HistoryItem[] {
  const results = new Map<string, any>();
  for (const m of messages) {
    const content = (m.message as { content?: unknown } | null)?.content;
    if (m.type === 'user' && Array.isArray(content)) for (const b of content) if (b.type === 'tool_result') results.set(b.tool_use_id, b);
  }
  const plan = new Plan();
  return messages.flatMap((m): HistoryItem[] => {
    if (m.parent_tool_use_id || (m.type !== 'user' && m.type !== 'assistant')) return [];
    const content = (m.message as { content?: unknown } | null)?.content;
    const blocks: any[] = typeof content === 'string' ? [{ type: 'text', text: content }] : Array.isArray(content) ? content : [];
    return blocks.flatMap((b, n): HistoryItem[] => {
      const id = `${m.uuid}:${n}`;
      if (b.type === 'text' && b.text?.trim()) {
        if (m.type === 'user' && !typedByUser(b.text)) {
          const command = typedCommand(b.text);
          return command && !isAside(command) ? [{ id, role: 'user', text: command }] : [];
        }
        if (m.type === 'user' && summarised.test(b.text)) return [{ id, role: 'agent', text: `*Claude shortened the conversation and goes on with this summary.*\n\n${b.text.replace(summarised, '')}` }];
        return [{ id, role: m.type === 'user' ? 'user' : 'agent', text: b.text, ...(m.type === 'user' && n === blocks.findIndex((x) => x.type === 'text') ? counted(blocks) : {}) }];
      }
      if (b.type !== 'tool_use') return [];
      const result = results.get(b.id), files = changed(b.name, b.input ?? {});
      const used = result && !result.is_error ? plan.use(b.id, b.name, b.input) : null, steps = (result && plan.result(b.id, resultText(result.content), result.is_error)) ?? used;
      return [{
        id: b.id, role: 'tool', text: summary(b.name, b.input ?? {}), status: !result ? 'started' : result.is_error ? 'failed' : 'completed',
        detail: clip(detail(b.name, b.input ?? {})), ...(files.length ? { files } : {}), ...(result ? { output: clip(resultText(result.content)), ...counted(result.content) } : {}), ...(steps ? { plan: steps } : {}),
      }];
    });
  });
}
