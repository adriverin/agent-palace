// Claude Code reads slash commands itself, also when it runs as a child of this app.
// What is needed here is which ones there are, and which say nothing about the work.
import type { ModelInfo, Query, SDKControlGetUsageResponse, SDKMessage, SDKRateLimitInfo, SlashCommand } from '@anthropic-ai/claude-agent-sdk';
import type { AgentEventBody, Command, Limit, ModelChoice, Usage } from '@acc/core';

/** Claude Code answers these itself, and does not write down that they were asked. No task was given, so none is finished. */
const aside = /^\/(usage|cost|stats|context|compact|model|effort|fast|rename|name|config|settings|mcp|autocompact|output-style|reload-skills|reload-plugins|advisor|color|focus|list-agents|peers|skill-doctor|heapdump|usage-credits|extra-usage)(\s|$)/;
export const isAside = (text: string) => aside.test(text.trim());

/** They need a terminal, are only for Claude Code itself, or would start another conversation. */
const useless = /^(_.*|clear|new|reset|color|focus|heapdump|workflow-launch-exec)$/;
export const toCommands = (all: SlashCommand[]): Command[] =>
  all.filter((c) => !useless.test(c.name) && !/^(\(removed\)|Renamed to )/i.test(c.description)).map((c) => ({
    name: `/${c.name}`, about: c.description, ...(c.argumentHint ? { hint: c.argumentHint } : {}), ...(c.aliases?.length ? { also: c.aliases.map((a) => `/${a}`) } : {}),
  }));

/**
 * `default` is left out: it is the default of the account, and the user's own settings can name
 * another one. Choosing no model leaves that to Claude. `now` says which one that is. `overflow` is not among the types of the SDK.
 */
export function toModels(all: ModelInfo[], now?: Applied): ModelChoice[] {
  const list = all.filter((m) => m.value !== 'default'), usual = now?.model && (list.find((m) => m.value === now.model) ?? list.find((m) => m.resolvedModel === now.model));
  return list.map((m) => ({
    id: m.value, name: m.displayName, ...(m.description ? { about: m.description } : {}), ...(m.resolvedModel && m.resolvedModel !== m.value ? { reported: m.resolvedModel } : {}), ...((m as { overflow?: boolean }).overflow ? { earlier: true as const } : {}),
    ...(m.supportedEffortLevels?.length ? { efforts: m.supportedEffortLevels } : {}), ...(m === usual ? { usual: true as const, ...(now?.effort ? { effort: now.effort } : {}) } : {}),
  }));
}
/** What the next message really goes to, after the user's settings, those of the session and what the model can do. Not among the types of the SDK. */
export interface Applied {
  model?: string;
  effort?: string | null;
}
export async function applied(q: Query): Promise<Applied | undefined> {
  return (await (q as { getSettings?: () => Promise<{ applied?: Applied }> }).getSettings?.())?.applied;
}

type Window = { utilization: number | null; utilization_precise?: number | null; resets_at: string | null } | null | undefined;
const limit = (name: string, w: Window): Limit[] => {
  if (typeof w?.utilization !== 'number') return [];
  const at = Date.parse(w.resets_at ?? '');
  // The precise number can stay just under 100 when nothing is left.
  return [{ name, used: w.utilization >= 100 ? 100 : w.utilization_precise ?? w.utilization, ...(at ? { resetsAt: at } : {}) }];
};
const names = { five_hour: '5 hours', seven_day: 'Week' } as const;
export function toUsage(r: SDKControlGetUsageResponse): Usage {
  const w = r.rate_limits, models = w?.model_scoped ?? [], named = (n: string) => models.some((m) => m.display_name.toLowerCase().includes(n));
  return {
    ...(r.subscription_type ? { plan: r.subscription_type } : {}), at: Date.now(),
    limits: [
      ...limit(names.five_hour, w?.five_hour), ...limit(names.seven_day, w?.seven_day), ...models.flatMap((m) => limit(`${m.display_name}, week`, m)),
      ...(named('opus') ? [] : limit('Opus, week', w?.seven_day_opus)), ...(named('sonnet') ? [] : limit('Sonnet, week', w?.seven_day_sonnet)),
    ],
  };
}
/** Claude mentions the limits with its answers. `unifiedWindows` is there, but not among the types of the SDK. */
export function heardLimits(before: Usage | null, info: SDKRateLimitInfo | undefined): Usage | null {
  const windows = (info as { unifiedWindows?: Record<string, { utilization?: number; resetsAt?: number }> } | undefined)?.unifiedWindows ?? {};
  const heard = (Object.keys(names) as (keyof typeof names)[]).flatMap((k): Limit[] => {
    const w = windows[k], over = info?.status === 'rejected' && info.rateLimitType === k, at = w?.resetsAt ?? (over ? info.resetsAt : undefined);
    return over || typeof w?.utilization === 'number' ? [{ name: names[k], used: over ? 100 : Math.min(100, w!.utilization! * 100), ...(at ? { resetsAt: at * 1000 } : {}) }] : [];
  });
  if (!heard.length) return null;
  const { problem: _, ...rest } = before ?? { limits: [] }, others = rest.limits.filter((l) => !heard.some((h) => h.name === l.name));
  return { ...rest, limits: [...heard, ...others].sort((a, b) => order(a) - order(b)), at: Date.now() };
}
const order = (l: Limit) => [names.five_hour, names.seven_day].indexOf(l.name as '5 hours') + 1 || 9;

const thousand = (n: number) => `${Math.round(n / 1000)}k`;
/** Shortening a conversation takes a while and happens by itself, too, so it is shown as a step. Claude tells of it in three messages. */
export class Compaction {
  private id = '';
  message(m: SDKMessage): AgentEventBody | null {
    if (m.type === 'result') return this.end('failed', 'Claude stopped before it was done.');
    if (m.type !== 'system') return null;
    if (m.subtype === 'status' && m.status === 'compacting' && !this.id) return this.step((this.id = `compact-${m.uuid}`), 'started');
    if (m.subtype === 'status' && m.compact_result === 'failed') return this.end('failed', m.compact_error ?? 'Claude could not do it.');
    if (m.subtype !== 'compact_boundary') return null;
    const { pre_tokens: before, post_tokens: after } = m.compact_metadata;
    this.id ||= `compact-${m.uuid}`;
    return this.end('completed', `${thousand(before)} tokens before${after === undefined ? '' : `, ${thousand(after)} after`}`);
  }
  private step(toolId: string, status: 'started' | 'completed' | 'failed', output?: string): AgentEventBody {
    return { kind: 'tool', toolId, name: 'compact', summary: 'Shorten the conversation to a summary', status, ...(output ? { output } : {}) };
  }
  private end(status: 'completed' | 'failed', output: string) {
    const id = this.id;
    this.id = '';
    return id ? this.step(id, status, output) : null;
  }
}
