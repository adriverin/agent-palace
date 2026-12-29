import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { clip, toPicture, type AgentEventBody, type AgentRequest, type Answer, type Decision, type HistoryItem, type Picture, type Step, type ToolStatus } from '@acc/core';

const str = (v: unknown) => (typeof v === 'string' ? v : '');

/** What changed between two texts, with a few lines around each change. */
export function lineDiff(before: string, after: string, around = 3): string {
  const a = before === '' ? [] : before.replace(/\n$/, '').split('\n'), b = after === '' ? [] : after.replace(/\n$/, '').split('\n');
  let start = 0, end = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const x = a.slice(start, a.length - end), y = b.slice(start, b.length - end);
  const out: string[] = a.slice(0, start).map((l) => `  ${l}`);
  if (x.length * y.length > 4_000_000) out.push(...x.map((l) => `- ${l}`), ...y.map((l) => `+ ${l}`)); // too long to match up, but still complete
  else {
    // Length of the longest common part of what follows each pair of lines.
    const w = y.length + 1, common = new Uint32Array((x.length + 1) * w);
    for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) common[i * w + j] = x[i] === y[j] ? common[(i + 1) * w + j + 1]! + 1 : Math.max(common[(i + 1) * w + j]!, common[i * w + j + 1]!);
    for (let i = 0, j = 0; i < x.length || j < y.length; ) {
      if (i < x.length && j < y.length && x[i] === y[j]) out.push(`  ${x[i++]}`), j++;
      else if (i < x.length && (j === y.length || common[(i + 1) * w + j]! >= common[i * w + j + 1]!)) out.push(`- ${x[i++]}`);
      else out.push(`+ ${y[j++]}`);
    }
  }
  out.push(...a.slice(a.length - end).map((l) => `  ${l}`));
  const near = out.map((_, n) => out.slice(Math.max(0, n - around), n + around + 1).some((l) => l[0] !== ' '));
  return out.flatMap((l, n) => (near[n] ? [l] : n === 0 || near[n - 1] ? ['  …'] : [])).join('\n');
}

/** A tool call as reported so far. Updates only carry what changed. */
export type Call = Record<string, any> & { toolCallId: string };

const contentText = (c: any): string =>
  c?.type === 'text' ? str(c.text) : c?.type === 'resource_link' ? `[file: ${c.name ?? c.uri}]` : c?.type === 'resource' ? str(c.resource?.text) || `[file: ${c.resource?.uri}]` : c?.type ? `[${c.type}]` : '';
const commandOf = (c: Call) => (Array.isArray(c.rawInput?.command) ? c.rawInput.command.join(' ') : str(c.rawInput?.command));
const changesFiles = (c: Call) => ['edit', 'delete', 'move'].includes(c.kind);
const parts = (c: Call, type: string): any[] => (Array.isArray(c.content) ? c.content : []).filter((x: any) => x?.type === type);
const filesOf = (c: Call): string[] => (changesFiles(c) ? [...new Set([...parts(c, 'diff').map((d) => str(d.path)), ...(c.locations ?? []).map((l: any) => str(l?.path))])].filter(Boolean) : []);

/** Everything the agent said about what it wants to do. Never shortened: people approve it. */
function detailOf(c: Call): string {
  const diffs = parts(c, 'diff');
  if (diffs.length) return diffs.map((d) => `${diffs.length > 1 ? `${d.path}\n` : ''}${lineDiff(str(d.oldText), str(d.newText))}`).join('\n');
  if (commandOf(c)) return str(c.rawInput?.description);
  const input = c.rawInput;
  return input === undefined || input === null || (typeof input === 'object' && !Object.keys(input).length) ? '' : typeof input === 'string' ? input : JSON.stringify(input, null, 2);
}

function summaryOf(c: Call, cwd: string): string {
  const command = commandOf(c), title = str(c.title) || str(c.name) || str(c.kind) || 'Tool';
  if (command) return command;
  const short = (f: string) => (f.startsWith(`${cwd}/`) ? path.relative(cwd, f) : f);
  const files = filesOf(c), named = files.length ? files : c.kind === 'read' ? (c.locations ?? []).map((l: any) => str(l?.path)).filter(Boolean) : [];
  if (!named.length) return title;
  // Some agents send only the tool's name as the title, others only the file's.
  const verb = named.some((f: string) => f.endsWith(title)) ? str(c.kind) : title;
  if (verb === title && named.some((f: string) => title.includes(path.basename(f)))) return title;
  return `${verb.charAt(0).toUpperCase()}${verb.slice(1)} ${named.map(short).join(', ')}`;
}

/** So many items keep their images. They are only in memory, and can be large. */
const withImages = 40;
const imageIn = (c: any): Picture | null => (c?.type === 'image' ? toPicture(c.data) : null);

const final = (s: ToolStatus) => s !== 'started';

/**
 * The conversation of one session, put together from the updates the agent
 * sends. ACP agents replay it when a session is loaded, and otherwise send each
 * part once, so it has to be kept here while the session is open.
 */
export class Transcript {
  items: HistoryItem[] = [];
  plan: Step[] = [];
  /** By the item that they belong to. */
  readonly pictures = new Map<string, Picture[]>();
  private calls = new Map<string, Call>();
  private saying: { id: string; named: boolean; role: 'user' | 'agent'; text: string } | null = null;
  /** Tool calls that the user rejected. Agents report those as failed. */
  readonly rejected = new Set<string>();
  private cwd: string;
  constructor(cwd: string) {
    this.cwd = cwd;
  }

  private put(item: HistoryItem) {
    const at = this.items.findIndex((i) => i.id === item.id);
    if (at < 0) this.items.push(item);
    else this.items[at] = item;
    if (this.items.length > 5000) this.items.shift();
  }
  /** Notes the images of an item and says how many there are. */
  private show(id: string, all: Picture[]): { images?: number } {
    if (!all.length) return {};
    this.pictures.delete(id);
    this.pictures.set(id, all);
    if (this.pictures.size > withImages) this.pictures.delete(this.pictures.keys().next().value!);
    return { images: all.length };
  }
  /** Messages arrive in pieces. This one is complete. */
  flush(): AgentEventBody[] {
    const s = this.saying;
    this.saying = null;
    if (!s) return [];
    // Our own words, sent along with the first prompt.
    if (s.role === 'user') s.text = s.text.replace(/^<instructions>[\s\S]*?<\/instructions>\s*/, '');
    if (!s.text.trim() && this.pictures.has(s.id)) s.text = '[image]';
    if (!s.text.trim()) return [];
    const text = (this.items.find((i) => i.id === s.id)?.text ?? '') + s.text;
    const seen = this.pictures.get(s.id)?.length, images = seen ? { images: seen } : {};
    this.put({ id: s.id, role: s.role, text, ...images });
    return [{ kind: 'message', id: s.id, role: s.role, text, ...images }];
  }
  typed(text: string, images: Picture[] = []): AgentEventBody[] {
    const id = randomUUID(), item = { id, role: 'user' as const, text, ...this.show(id, images) };
    this.put({ ...item, at: Date.now() });
    return [{ kind: 'message', ...item }];
  }
  call(id: string): Call | undefined {
    return this.calls.get(id);
  }

  /** `replay`: from an earlier time, so the user's own messages are included. */
  apply(u: any, replay = false): AgentEventBody[] {
    switch (u?.sessionUpdate) {
      case 'user_message_chunk':
      case 'agent_message_chunk': {
        const role = u.sessionUpdate === 'user_message_chunk' ? 'user' : 'agent';
        if (role === 'user' && !replay) return []; // an echo of our own prompt
        const same = this.saying?.role === role && (u.messageId ? this.saying.id === u.messageId : !this.saying.named);
        const out = same ? [] : this.flush();
        this.saying ??= { id: u.messageId ?? randomUUID(), named: !!u.messageId, role, text: '' };
        const image = imageIn(u.content);
        if (image) this.show(this.saying.id, [...(this.pictures.get(this.saying.id) ?? []), image]);
        else this.saying.text += contentText(u.content);
        return out;
      }
      case 'tool_call':
      case 'tool_call_update':
        return typeof u.toolCallId === 'string' ? [...this.flush(), ...this.tool(u)] : [];
      case 'plan':
        this.plan = ((Array.isArray(u.entries) ? u.entries : []) as any[]).map((e, n) => ({ id: String(n), text: str(e?.content), state: e?.status === 'completed' ? 'done' : e?.status === 'in_progress' ? 'doing' : 'todo' }));
        return [{ kind: 'plan', steps: this.plan }];
      default:
        return [];
    }
  }

  tool(u: Call): AgentEventBody[] {
    const old = this.calls.get(u.toolCallId);
    const given = Object.fromEntries(Object.entries(u).filter(([, v]) => v !== undefined && v !== null));
    const c = { ...old, ...given, toolCallId: u.toolCallId } as Call;
    this.calls.set(u.toolCallId, c);
    const status: ToolStatus = c.status === 'completed' ? 'completed' : c.status === 'failed' || c.status === 'cancelled' ? (this.rejected.has(c.toolCallId) ? 'declined' : 'failed') : 'started';
    const files = filesOf(c), detail = detailOf(c), all = parts(c, 'content').map((x) => x.content), images = all.flatMap((x) => imageIn(x) ?? []), said = all.filter((x) => !imageIn(x)).map(contentText).join('\n').trim(), output = said || str(c.rawOutput);
    const item: HistoryItem = { id: c.toolCallId, role: 'tool', text: summaryOf(c, this.cwd), status, ...(files.length ? { files } : {}), ...(detail ? { detail: clip(detail) } : {}), ...(output && final(status) ? { output: clip(output) } : {}), ...(final(status) ? this.show(c.toolCallId, images) : {}) };
    const before = this.items.find((i) => i.id === item.id);
    this.put({ ...item, at: before?.at ?? Date.now() });
    // Output that only grows is not worth an event each time.
    if (before && before.text === item.text && before.status === status) return [];
    const { id: toolId, role: _, text: summary, ...rest } = item;
    return [{ kind: 'tool', toolId, name: str(c.name) || str(c.kind) || 'tool', summary, ...rest, status }];
  }

  /** Nothing runs any more, so tools without a result will not get one. */
  end(): AgentEventBody[] {
    const open = [...this.calls.values()].filter((c) => !['completed', 'failed', 'cancelled'].includes(c.status));
    return [...this.flush(), ...open.flatMap((c) => this.tool({ toolCallId: c.toolCallId, status: 'failed' }))];
  }
}

export interface Option {
  optionId: string;
  name: string;
  kind: string;
}
/** The option for a decision. Rejecting for good is only used if there is no other way to reject. */
export function optionFor(options: Option[], d: Decision): Option | undefined {
  const of = (kind: string) => options.find((o) => o.kind === kind);
  return d === 'allow' ? of('allow_once') : d === 'allow_session' ? of('allow_always') : (of('reject_once') ?? of('reject_always'));
}

export function toRequest(id: string, c: Call, options: Option[], cwd: string): AgentRequest {
  const command = commandOf(c), files = filesOf(c), always = optionFor(options, 'allow_session'), title = str(c.title);
  // The title is the agent's own wording. It is shown, but never in place of the facts.
  const what = command || c.kind === 'execute' ? 'Run a command' : c.kind === 'delete' ? 'Delete files' : c.kind === 'move' ? 'Move files' : files.length ? 'Edit files' : title || 'Use a tool';
  const detail = [title && title !== what && title !== command && !files.some((f) => f.endsWith(title)) ? title : '', detailOf(c)].filter(Boolean).join('\n\n');
  return {
    id, kind: 'permission', title: what, cwd: str(c.rawInput?.cwd) || cwd,
    ...(command ? { command } : {}), ...(files.length ? { files } : {}), ...(detail ? { detail } : {}),
    choices: (['allow', 'allow_session', 'deny'] as const).filter((d) => d === 'deny' || optionFor(options, d)),
    ...(always ? { sessionLabel: always.name || 'Always allow' } : {}),
  };
}

export function toOutcome(options: Option[], answer: Answer): { outcome: 'selected'; optionId: string } | { outcome: 'cancelled' } {
  if (answer.type !== 'decision') throw new Error('This request needs a decision, not answers.');
  const o = optionFor(options, answer.decision);
  if (!o && answer.decision !== 'deny') throw new Error('The agent does not offer this.');
  return o ? { outcome: 'selected', optionId: o.optionId } : { outcome: 'cancelled' };
}
