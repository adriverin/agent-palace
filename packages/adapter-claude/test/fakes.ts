import fs from 'node:fs';
import path from 'node:path';
import type { PermissionResult } from '@anthropic-ai/claude-agent-sdk';
import type { ClaudeCli, LiveAgent } from '../src/cli.ts';

export type Line = { kind: 'message'; message: any } | { kind: 'canUseTool'; tool: string; input: any; options: any } | { kind: 'answer'; how: string } | { kind: 'interrupt' };
export const fixture = (name: string): Line[] =>
  fs.readFileSync(path.join(import.meta.dirname, '../../../fixtures', `${name}.jsonl`), 'utf8').trim().split('\n').map((l) => JSON.parse(l));

/** Stands in for the SDK: plays recorded lines, waiting where the real one waited. */
export function fakeQuery(lines: Line[], crash?: string) {
  const log = { options: undefined as any, prompts: [] as string[], results: [] as PermissionResult[], modes: [] as string[], stays: '', all: [] as any[], closed: 0, commands: [] as any[], models: [] as any[], model: [] as (string | undefined)[], applied: null as any, flags: [] as any[], usage: null as any };
  let interrupted: () => void = () => {};
  const interrupt = new Promise<void>((r) => (interrupted = r));
  const query = ({ prompt, options }: any) => {
    let closed: () => void = () => {};
    const close = new Promise<void>((r) => (closed = r));
    log.options = options;
    log.all.push(options);
    const prompts = prompt[Symbol.asyncIterator]();
    async function* run() {
      let needPrompt = true, answer: Promise<PermissionResult> | null = null;
      for (const l of lines) {
        if (needPrompt) {
          const next = await Promise.race([prompts.next(), close]);
          if (!next || next.done) return;
          log.prompts.push(next.value.message.content);
          needPrompt = false;
        }
        if (l.kind === 'message') {
          yield l.message;
          if (l.message.subtype === 'session_state_changed' && l.message.state === 'idle') needPrompt = true;
        } else if (l.kind === 'canUseTool') answer = options.canUseTool(l.tool, l.input, { signal: new AbortController().signal, ...l.options });
        else if (l.kind === 'answer') log.results.push(await answer!);
        else await interrupt;
      }
      if (crash) throw new Error(crash);
      await close;
    }
    return Object.assign(run(), { setPermissionMode: async (mode: string) => (log.modes.push(mode), { mode: log.stays || mode }), interrupt: async () => interrupted(), close: () => (log.closed++, closed()), supportedCommands: async () => log.commands, supportedModels: async () => log.models, setModel: async (m?: string) => { if (m === 'refused') throw new Error('not allowed here'); log.model.push(m); }, applyFlagSettings: async (s: any) => { if (s.effortLevel === 'refused') throw new Error('not allowed here'); log.flags.push(s); if (log.applied) log.applied = { ...log.applied, effort: s.effortLevel }; }, getSettings: async () => ({ applied: log.applied ?? undefined }), usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET: async () => { if (!log.usage) throw new Error('not signed in'); return log.usage; } });
  };
  return { query: query as any, log };
}

export function fakeCli(agents: LiveAgent[] = []) {
  const cli: ClaudeCli & { list: LiveAgent[]; fail: boolean; ended: number[] } = {
    list: agents, fail: false, ended: [] as number[],
    end: async (pid: number) => (cli.ended.push(pid), (cli.list = cli.list.filter((a) => a.pid !== pid)), true),
    binary: async () => '/bin/claude', version: async () => '2.1.356', history: async () => [], stored: async () => [], ownMode: async () => null, keeps: async () => 30,
    agents: async () => {
      if (cli.fail) throw new Error('boom');
      return cli.list;
    },
  };
  return cli;
}
