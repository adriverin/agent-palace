// Adds our hooks to a Claude settings file, and takes them out again. Leaves
// everything else in the file as it is.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

type Entry = { matcher?: string; hooks?: { type: string; command?: string; timeout?: number }[] };
type Settings = Record<string, unknown> & { hooks?: Record<string, Entry[]>; disableAllHooks?: boolean };

/** Ends every command of ours, so that we recognise it later. */
const mark = '# agent-control-centre';
const events = ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'PermissionDenied', 'Stop', 'StopFailure', 'Interrupt', 'SessionEnd'];
const day = 86_400;

export const settingsFile = (configDir?: string) => path.join(configDir ?? path.join(os.homedir(), '.claude'), 'settings.json');

function ourHooks(socket: string): Record<string, Entry[]> {
  const quoted = `'${socket.replaceAll("'", `'\\''`)}'`;
  // Ends well and silently when the app is not running: Claude must never notice.
  const command = (options: string, out: string) => `/usr/bin/curl -qs ${options}--noproxy '*' --unix-socket ${quoted} -H "x-from: $CLAUDE_CODE_ENTRYPOINT" --data-binary @- http://localhost/ ${out} || true ${mark}`;
  const tell = [{ hooks: [{ type: 'command', command: command('-m 2 ', '>/dev/null 2>&1'), timeout: 5 }] }];
  return {
    ...Object.fromEntries(events.map((e) => [e, tell])),
    PermissionRequest: [{ hooks: [{ type: 'command', command: command('', '2>/dev/null'), timeout: day }] }],
  };
}

/** The settings without our hooks. Pure. */
export function without(s: Settings): Settings {
  if (!s.hooks) return s;
  const { hooks, ...rest } = s;
  const left = Object.entries(hooks).flatMap(([event, entries]) => {
    const kept = entries.flatMap((e) => {
      const own = e.hooks?.filter((h) => !h.command?.endsWith(mark));
      return own && own.length === 0 && e.hooks!.length > 0 ? [] : [own ? { ...e, hooks: own } : e];
    });
    return kept.length || !entries.length ? [[event, kept] as const] : [];
  });
  return left.length || !Object.keys(hooks).length ? { ...s, hooks: Object.fromEntries(left) } : rest;
}

/** The settings with our hooks added after the user's own. Pure. */
export function withHooks(s: Settings, socket: string): Settings {
  const base = without(s), hooks = { ...base.hooks };
  for (const [event, entries] of Object.entries(ourHooks(socket))) hooks[event] = [...(hooks[event] ?? []), ...entries];
  return { ...base, hooks };
}

/** Which of our commands run on which event, in a comparable form. */
const ours = (hooks: Settings['hooks'] = {}) =>
  JSON.stringify(Object.entries(hooks).flatMap(([event, entries]) => entries.flatMap((e) => (e.hooks ?? []).filter((h) => h.command?.endsWith(mark)).map((h) => JSON.stringify([event, e.matcher, h])))).sort());

export interface Plan {
  file: string;
  before: string;
  installed: string;
  removed: string;
  state: 'missing' | 'installed' | 'outdated';
  /** What installing adds, with events that run the same command together. */
  adds: { events: string[]; command: string }[];
  /** The user turned all hooks off, so ours would not run either. */
  disabled: boolean;
}

/** Works out both changes without making any. */
export function plan(file: string, socket: string): Plan {
  const before = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  let s: Settings;
  try {
    s = before.trim() ? JSON.parse(before) : {};
  } catch (e) {
    throw new Error(`${file} is not valid JSON, so it was left alone: ${(e as Error).message}`);
  }
  const indent = /^\{\r?\n([ \t]+)/.exec(before)?.[1] ?? 2;
  const write = (x: Settings) => JSON.stringify(x, null, indent) + (before && !before.endsWith('\n') ? '' : '\n');
  const found = ours(s.hooks);
  const adds = [...Map.groupBy(Object.entries(ourHooks(socket)), ([, e]) => e[0]!.hooks![0]!.command!)].map(([command, all]) => ({ command, events: all.map(([event]) => event) }));
  const state = found === ours(ourHooks(socket)) ? 'installed' : found === ours() ? 'missing' : 'outdated';
  return { file, before, installed: state === 'installed' ? before : write(withHooks(s, socket)), removed: state === 'missing' ? before : write(without(s)), state, adds, disabled: s.disableAllHooks === true };
}

/** Replaces the file in one step, after keeping a copy. Returns where the copy is. */
export function apply(p: Plan, next: string, backups: string): string | null {
  // Through a link to the real file, or the link itself would be replaced.
  const file = fs.existsSync(p.file) ? fs.realpathSync(p.file) : p.file;
  const now = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  if (now !== p.before) throw new Error(`${p.file} changed in the meantime. Try again.`);
  if (now === next) return null;
  fs.mkdirSync(backups, { recursive: true, mode: 0o700 });
  const copy = path.join(backups, `${path.basename(path.dirname(p.file)).replace(/^\./, '')}-settings-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  fs.writeFileSync(copy, now, { mode: 0o600 });
  const temporary = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, next, { mode: fs.existsSync(file) ? fs.statSync(file).mode & 0o777 : 0o600 });
  fs.renameSync(temporary, file);
  return copy;
}
