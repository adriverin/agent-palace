// What Claude Code tells us about sessions we did not start. It runs a hook,
// a short command from its settings, which passes one event to a private socket.
import fs from 'node:fs';
import http from 'node:http';
import type { PermissionResult, PermissionUpdate } from '@anthropic-ai/claude-agent-sdk';
import { clip, type AgentEventBody } from '@acc/core';
import { resultText, toolStarted, typedByUser, type Ask } from './translate.ts';

export interface Hook {
  hook_event_name: string;
  session_id: string;
  cwd: string;
  permission_mode?: string;
  model?: string;
  /** How much the turn reasons, where the model has such a setting. */
  effort?: { level?: string };
  /** Set when it comes from a subagent. */
  agent_id?: string;
  agent_type?: string;
  session_title?: string;
  source?: string;
  prompt?: string;
  tool_name?: string;
  tool_input?: Record<string, unknown>;
  tool_use_id?: string;
  tool_response?: unknown;
  permission_suggestions?: PermissionUpdate[];
  reason?: string;
  error?: string;
  last_assistant_message?: string;
}

/** A permission request that Claude keeps open until we reply or it is settled elsewhere. */
export interface Held {
  /** Without a result, the prompt in the terminal decides alone. */
  reply(r?: PermissionResult): void;
  onGone(f: () => void): void;
}

const maxBody = 32 * 1024 * 1024;

/**
 * Listens on a socket file. Only this user can reach it, because its folder is
 * private, so no secret has to be written into Claude's settings.
 *
 * `from` says what kind of program the session runs in; `cli` is a terminal.
 */
export async function listen(socket: string, heard: (h: Hook, from: string, held?: Held) => void) {
  const server = http.createServer(async (req, res) => {
    let hook: Hook | undefined;
    try {
      let size = 0;
      const chunks: Buffer[] = [];
      for await (const c of req) if ((size += c.length) <= maxBody) chunks.push(c);
      if (size <= maxBody) hook = JSON.parse(Buffer.concat(chunks).toString());
    } catch {
      // Not from Claude, or cut off.
    }
    if (typeof hook?.session_id !== 'string' || typeof hook.hook_event_name !== 'string' || typeof hook.cwd !== 'string') return void res.end();
    const from = String(req.headers['x-from'] ?? '');
    if (hook.hook_event_name !== 'PermissionRequest') {
      res.end(); // Claude waits for this, so before anything else
      return heard(hook, from);
    }
    let done = false;
    heard(hook, from, {
      reply(r) {
        done = true;
        res.end(r ? JSON.stringify({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: r } }) : '');
      },
      onGone: (f) => void res.on('close', () => done || f()),
    });
  });
  server.requestTimeout = 0;
  // Left behind if the app was killed. There is only ever one app per folder.
  fs.rmSync(socket, { force: true });
  await new Promise<void>((ok, no) => server.once('error', no).listen(socket, ok));
  return async () => {
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
  };
}

/** The result as text, where that is simple. The conversation on disk has the rest. */
function output(r: unknown): string {
  if (typeof r === 'string') return r;
  if (!r || typeof r !== 'object') return '';
  const o = r as Record<string, any>;
  if (typeof o.stdout === 'string') return [o.stdout, o.stderr].filter(Boolean).join('\n');
  return resultText(Array.isArray(r) ? r : (o.file?.content ?? o.content));
}

export type Status = 'busy' | 'idle';

/** One hook to the state it proves and what it adds to the conversation. Pure. */
export function translateHook(h: Hook): { status?: Status; events: AgentEventBody[] } {
  const native = { events: [{ kind: 'native', type: `hook/${h.hook_event_name}` }] satisfies AgentEventBody[] };
  // A subagent's work says nothing about the main conversation.
  if (h.agent_id) return native;
  const toolId = h.tool_use_id ?? '', name = h.tool_name ?? '';
  const ended = (status: 'completed' | 'failed' | 'declined', text = '') =>
    ({ status: 'busy' as const, events: [{ kind: 'tool' as const, toolId, name, summary: '', status, ...(text ? { output: clip(text) } : {}) }] });
  const said: AgentEventBody[] = h.last_assistant_message?.trim() ? [{ kind: 'message', role: 'agent', text: h.last_assistant_message }] : [];
  switch (h.hook_event_name) {
    case 'SessionStart':
      return { ...(h.source === 'compact' ? {} : { status: 'idle' }), events: [] };
    case 'UserPromptSubmit':
      return { status: 'busy', events: h.prompt?.trim() && typedByUser(h.prompt) ? [{ kind: 'message', role: 'user', text: h.prompt }] : [] };
    case 'PreToolUse':
      return { status: 'busy', events: [toolStarted(toolId, name, h.tool_input ?? {})] };
    case 'PostToolUse':
      return ended('completed', output(h.tool_response));
    case 'PostToolUseFailure':
      return ended('failed', h.error);
    case 'PermissionDenied':
      return ended('declined', h.reason);
    case 'Stop':
      return { status: 'idle', events: [...said, { kind: 'turn_ended', outcome: 'completed' }] };
    case 'StopFailure':
      return { status: 'idle', events: [{ kind: 'turn_ended', outcome: 'failed', error: h.last_assistant_message || h.error || 'Unknown error' }] };
    case 'Interrupt':
      return { status: 'idle', events: [{ kind: 'turn_ended', outcome: 'interrupted' }] };
    default:
      return native;
  }
}

export const toAsk = (h: Hook): Ask => ({
  tool: h.tool_name ?? '',
  input: h.tool_input ?? {},
  options: {
    ...(h.permission_suggestions ? { suggestions: h.permission_suggestions } : {}),
    ...(h.agent_id ? { decisionReason: `Asked by its ${h.agent_type ?? ''} subagent.`.replace('  ', ' ') } : {}),
  } as Ask['options'],
});
