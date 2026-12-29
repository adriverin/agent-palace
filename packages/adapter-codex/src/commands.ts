// The slash commands of Codex. They are part of its terminal program: the server knows
// none of them and would pass `/compact` on to the model as text. So this does what
// that program does, for those that act on a conversation.
import { NotPossible, type Command } from '@acc/core';
import type { Model } from './protocol.ts';

/** What a thread is set to. The server tells whenever it changes. */
export interface Settings {
  model: string;
  effort: string | null;
  tier: string | null;
  mode: 'plan' | 'default';
}
/** The thread that a command is for. */
export interface Thread {
  id: string;
  cwd: string;
  /** It works on a turn. */
  busy: boolean;
  now: Settings;
  /** How much of its context is full, in words. */
  context: string;
  call: (method: string, params: object) => Promise<any>;
  models: () => Promise<Model[]>;
  /** What is left of the plan, in words. */
  limits: () => Promise<string>;
}
/**
 * `say`: this is the whole answer, and Codex does not hear of it. `prompt`: it is sent this
 * instead. `works`: it has begun a turn. `compacts`: that turn only shortens the conversation.
 */
export type Outcome = { say: string } | { prompt: string } | { works: true; /** Codex does not write down what was asked. */ unsaid?: true } | { compacts: true };

const code = (s: string) => `\`${s}\``;
const between = (t: Thread) => { if (t.busy) throw new NotPossible('Codex can do this when its turn is over. Interrupt it first, or wait.'); };
const set = (t: Thread, change: object) => t.call('thread/settings/update', { threadId: t.id, ...change });

const efforts = (m: Model | undefined) => m?.supportedReasoningEfforts.map((e) => e.reasoningEffort) ?? [];
/** The level it reasons at now may not exist for another model. Then it is the usual one of that model. */
const levelFor = (t: Thread, to: Model) => (t.now.effort && !efforts(to).includes(t.now.effort) ? to.defaultReasoningEffort : undefined);
/** One that is not in the list is passed on as it is: Codex can be set up with models of other makers. */
export async function setModel(t: Thread, name: string) {
  const to = (await t.models()).find((m) => m.model === name || m.id === name), level = to && levelFor(t, to);
  await set(t, { model: to?.model ?? name, ...(level ? { effort: level } : {}) });
}

/** Holds from the next turn on. */
export const setEffort = (t: Thread, effort: string): Promise<unknown> => set(t, { effort });

async function model(t: Thread, args: string): Promise<Outcome> {
  const every = await t.models(), all = every.filter((m) => !m.hidden);
  const find = (w: string) => all.find((m) => [m.id, m.displayName].some((n) => n.toLowerCase() === w)) ?? (all.filter((m) => m.id.includes(w)).length === 1 ? all.find((m) => m.id.includes(w)) : undefined);
  const now = every.find((m) => m.model === t.now.model);
  if (!args) return { say: `This conversation uses ${code(t.now.model)}${t.now.effort ? ` with ${t.now.effort} reasoning` : ''}. Change it with ${code('/model <model> <reasoning>')}.\n\n| Model | Reasoning |\n|---|---|\n${all.map((m) => `| ${code(m.id)} | ${efforts(m).join(', ')} |`).join('\n')}` };
  let to: Model | undefined, effort: string | undefined;
  for (const word of args.toLowerCase().replaceAll('--reasoning=', '').split(/\s+/)) {
    const hit = find(word);
    if (hit) to = hit;
    else if ([...efforts(now), ...all.flatMap(efforts)].includes(word)) effort = word;
    else throw new NotPossible(`Codex has no model or reasoning level "${word}". Send /model to see them.`);
  }
  const next = to ?? now;
  if (effort && next && !efforts(next).includes(effort)) throw new NotPossible(`${next.id} offers ${efforts(next).join(', ')}.`);
  const level = effort ?? (to && levelFor(t, to));
  await set(t, { ...(to ? { model: to.model } : {}), ...(level ? { effort: level } : {}) });
  return { say: `From the next prompt on it uses ${code(next?.id ?? t.now.model)}${level ?? t.now.effort ? ` with ${level ?? t.now.effort} reasoning` : ''}.` };
}

const onOff = (args: string, now: boolean) => { if (args && !/^(on|off)$/.test(args)) throw new NotPossible('Write on or off after it, or nothing to switch.'); return args ? args === 'on' : !now; };

async function fast(t: Thread, args: string): Promise<Outcome> {
  const tier = (await t.models()).find((m) => m.model === t.now.model)?.serviceTiers.find((x) => /fast/i.test(x.name));
  if (!tier) throw new NotPossible(`${t.now.model} has no fast mode.`);
  const on = onOff(args, t.now.tier === tier.id);
  await set(t, { serviceTier: on ? tier.id : null });
  return { say: on ? `Fast mode is on: ${tier.description}.` : 'Fast mode is off.' };
}

async function plan(t: Thread, args: string): Promise<Outcome> {
  const word = /^(on|off)$/.test(args), on = word || !args ? onOff(args, t.now.mode === 'plan') : true;
  await set(t, { collaborationMode: { mode: on ? 'plan' : 'default', settings: { model: t.now.model, reasoning_effort: t.now.effort, developer_instructions: null } } });
  if (!word && args) return { prompt: args };
  return { say: on ? `Plan mode is on: Codex works out a plan with you and changes nothing. End it with ${code('/plan off')}.` : 'Plan mode is off.' };
}

async function goal(t: Thread, args: string): Promise<Outcome> {
  const to = { threadId: t.id, origin: 'user' };
  if (args === 'clear') return { say: (await t.call('thread/goal/clear', to)).cleared ? 'The goal is cleared.' : 'There was no goal.' };
  const { goal: now } = await t.call('thread/goal/get', { threadId: t.id });
  if (!args) return { say: now ? `${now.objective}\n\nThis goal is ${now.status === 'active' ? 'being worked on' : String(now.status).replace(/[A-Z]/g, (c) => ` ${c.toLowerCase()}`)}. Change it with ${code('/goal pause')}, ${code('/goal resume')} or ${code('/goal clear')}.` : `There is no goal. Set one with ${code('/goal <what is to be reached>')}. Codex then keeps going until it is.` };
  if (args === 'pause' || args === 'resume') {
    if (!now) throw new NotPossible('There is no goal.');
    await t.call('thread/goal/set', { ...to, status: args === 'pause' ? 'paused' : 'active' });
    return { say: args === 'pause' ? 'The goal is paused.' : 'Codex goes on with its goal.' };
  }
  await t.call('thread/goal/set', { ...to, objective: args, status: 'active' });
  return { works: true, unsaid: true };
}

const all: (Command & { run: (t: Thread, args: string) => Promise<Outcome> })[] = [
  { name: '/compact', about: 'Shorten the conversation to a summary, to make room', run: async (t) => (between(t), await t.call('thread/compact/start', { threadId: t.id }), { compacts: true }) },
  {
    name: '/review', about: 'Look for mistakes in what is not committed, or in what you describe', hint: '[what to review | branch <name>]',
    run: async (t, args) => {
      between(t);
      const [, branch] = /^branch\s+(\S+)$/.exec(args) ?? [];
      await t.call('review/start', { threadId: t.id, target: branch ? { type: 'baseBranch', branch } : args ? { type: 'custom', instructions: args } : { type: 'uncommittedChanges' } });
      return { works: true };
    },
  },
  { name: '/model', about: 'Show or change the model and how much it reasons', hint: '[model] [reasoning]', run: model },
  { name: '/plan', about: 'Work out a plan first, without changing anything', hint: '[prompt | on | off]', run: plan },
  { name: '/goal', about: 'Keep going until something is reached', hint: '[what is to be reached | pause | resume | clear]', run: goal },
  { name: '/fast', about: 'Answer faster, which uses more of the plan', hint: '[on | off]', run: fast },
  { name: '/init', about: 'Write an AGENTS.md that explains this folder to agents', run: async () => ({ prompt: initPrompt }) },
  {
    name: '/rename', about: 'Rename the conversation', hint: '<name>',
    run: async (t, name) => { if (!name) throw new NotPossible('Write the new name after it.'); await t.call('thread/name/set', { threadId: t.id, name }); return { say: `Renamed to: ${name}` }; },
  },
  {
    name: '/status', about: 'Show the model, the context and what is left of the plan', also: ['/usage'],
    run: async (t) => ({ say: [`- Model: ${code(t.now.model)}${t.now.effort ? `, ${t.now.effort} reasoning` : ''}${t.now.tier ? ', fast' : ''}${t.now.mode === 'plan' ? ', plan mode' : ''}`, `- Folder: ${code(t.cwd)}`, `- Context: ${t.context || 'not known before its next answer'}`, `- Plan: ${await t.limits()}`].join('\n') }),
  },
];
export const commands: Command[] = all.map(({ run: _, ...c }) => c);

/** Where this app has something of its own for a command of the terminal. */
const instead: Record<string, string> = {
  diff: 'The changes are under "Changes", next to the conversation.', new: 'To clear the context, send /clear with nothing behind it.', clear: 'To clear the context, send /clear with nothing behind it.', resume: 'Earlier conversations are under "Past conversations", at the top.',
  quit: 'Press "Stop following" under the folder details.', exit: 'Press "Stop following" under the folder details.', skills: 'Type $ to see the skills.', mention: 'Write the path of the file into your prompt.',
};
const inTerminal = /^(permissions|ide|config|keymap|vim|setup-default-sandbox|agents|subagents|apps|plugins|hooks|archive|delete|copy|experimental|approve|memories|import|feedback|logout|mcp|presets|daybreak|voice|ps|stop|clean|fork|app|side|btw|raw|debug-config|statusline|title|theme|pets?|tui|export|recap|cd|pwd|cwd|worktree|daemon|warnings)$/;

/** Null for a text that is no command, such as a path at its beginning. */
export function findCommand(text: string): ((t: Thread) => Promise<Outcome>) | null {
  const [, name = '', args = ''] = /^\/([a-z-]+)(?:\s+([\s\S]*))?$/.exec(text.trim()) ?? [];
  const c = all.find((x) => x.name === `/${name}` || x.also?.includes(`/${name}`));
  if (c) return (t) => c.run(t, args.trim());
  const why = Object.hasOwn(instead, name) ? instead[name]! : inTerminal.test(name) ? `Codex offers /${name} only in its own terminal.` : '';
  return why ? async () => { throw new NotPossible(why); } : null;
}

// From codex-rs/tui/assets/prompt_for_init_command.md in github.com/openai/codex. Copyright 2025 OpenAI, Apache License 2.0: docs/licences.
const initPrompt = `Generate a file named AGENTS.md that serves as a contributor guide for this repository.
Before writing, check whether AGENTS.md already exists in the current working directory. If it does, do not overwrite or modify it.
Your goal is to produce a clear, concise, and well-structured document with descriptive headings and actionable explanations for each section.
Follow the outline below, but adapt as needed — add sections if relevant, and omit those that do not apply to this project.

Document Requirements

- Title the document "Repository Guidelines".
- Use Markdown headings (#, ##, etc.) for structure.
- Keep the document concise. 200-400 words is optimal.
- Keep explanations short, direct, and specific to this repository.
- Provide examples where helpful (commands, directory paths, naming patterns).
- Maintain a professional, instructional tone.

Recommended Sections

Project Structure & Module Organization

- Outline the project structure, including where the source code, tests, and assets are located.

Build, Test, and Development Commands

- List key commands for building, testing, and running locally (e.g., npm test, make build).
- Briefly explain what each command does.

Coding Style & Naming Conventions

- Specify indentation rules, language-specific style preferences, and naming patterns.
- Include any formatting or linting tools used.

Testing Guidelines

- Identify testing frameworks and coverage requirements.
- State test naming conventions and how to run tests.

Commit & Pull Request Guidelines

- Summarize commit message conventions found in the project’s Git history.
- Outline pull request requirements (descriptions, linked issues, screenshots, etc.).

(Optional) Add other sections if relevant, such as Security & Configuration Tips, Architecture Overview, or Agent-Specific Instructions.`;
