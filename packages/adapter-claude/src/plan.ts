// The plan that Claude keeps with its task tools, or with the older todo tool.
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import type { Step } from '@acc/core';
import type { Hook } from './hooks.ts';

const states: Record<string, Step['state']> = { pending: 'todo', in_progress: 'doing', completed: 'done' };
const text = (v: unknown) => (typeof v === 'string' ? v : '');

/** Follows the tool calls that make and change a plan. Each method returns the plan if it changed. */
export class Plan {
  private steps = new Map<string, Step>();
  /** Steps whose number comes with the result. */
  private creating = new Map<string, string>();

  constructor(known: Step[] = []) {
    for (const s of known) this.steps.set(s.id, s);
  }
  private now(): Step[] {
    return [...this.steps.values()];
  }

  use(toolId: string, name: string, input: Record<string, unknown> = {}): Step[] | null {
    if (name === 'TodoWrite' && Array.isArray(input.todos)) {
      this.steps = new Map(input.todos.map((t: any, n) => [String(n), { id: String(n), text: text(t?.content), state: states[t?.status] ?? 'todo' }]));
      return this.now();
    }
    if (name === 'TaskCreate') this.creating.set(toolId, text(input.subject));
    if (name !== 'TaskUpdate') return null;
    // As the model wrote it: Claude Code accepts these spellings, too.
    const id = String(input.taskId ?? input.id ?? input.task_id ?? ''), step = this.steps.get(id);
    if (!step) return null;
    if (input.status === 'deleted') this.steps.delete(id);
    else this.steps.set(id, { id, text: text(input.subject) || step.text, state: states[text(input.status)] ?? step.state });
    return this.now();
  }

  /** `result`: the structured result, or its text. */
  result(toolId: string, result: unknown, failed = false): Step[] | null {
    const subject = this.creating.get(toolId);
    if (subject === undefined) return null;
    this.creating.delete(toolId);
    if (failed) return null;
    const given = (result as { task?: { id?: unknown } } | null)?.task?.id ?? /#(\w+)/.exec(text(result))?.[1];
    const id = String(given ?? this.steps.size + 1);
    this.steps.set(id, { id, text: subject, state: 'todo' });
    return this.now();
  }

  /** From a running session. */
  message(m: SDKMessage): Step[] | null {
    if ((m.type !== 'assistant' && m.type !== 'user') || m.parent_tool_use_id) return null;
    const content: any[] = Array.isArray(m.message.content) ? m.message.content : [];
    let changed: Step[] | null = null;
    for (const b of content) {
      if (b.type === 'tool_use') changed = this.use(b.id, b.name, b.input) ?? changed;
      if (b.type === 'tool_result') changed = this.result(b.tool_use_id, (m as { tool_use_result?: unknown }).tool_use_result ?? b.content, b.is_error) ?? changed;
    }
    return changed;
  }
  /** From a session in a terminal. */
  hook(h: Hook): Step[] | null {
    if (h.hook_event_name !== 'PostToolUse' || h.agent_id) return null;
    const id = h.tool_use_id ?? '', used = this.use(id, h.tool_name ?? '', h.tool_input);
    return this.result(id, h.tool_response) ?? used;
  }
}
