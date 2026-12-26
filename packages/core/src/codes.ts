// Short names for pieces of work, by the same rule as Kanvas: each task has a prefix
// and each piece of work in it a number, so "Upload to GitHub" gives UTG-01, UTG-02
// and so on. No other imports, because the page uses it as well.

/**
 * Each project has a default task, for work that was given no other. The prefix is what tells it apart, not
 * the name: that is the user's to change, and codes such as G-01 stay the same when they do.
 */
export const defaultPrefix = 'G';
export const defaultTask = 'General';
export const isDefault = (t: Pick<Group, 'prefix'>): boolean => t.prefix === defaultPrefix;
const valid = /^[A-Z][A-Z0-9]{0,5}$/;

/** Initials of the first three words, or two letters of a single one: Report Writing -> RW, Research -> RS. */
export function suggestPrefix(name: string, taken: Iterable<string>): string {
  const used = new Set([defaultPrefix, ...[...taken].map((t) => t.toUpperCase())]);
  // Letters with accents count as the plain ones.
  const words = (name.normalize('NFD').replace(/\p{M}/gu, '').match(/[A-Za-z0-9]+/g) ?? []).map((w) => w.toUpperCase()), [first = ''] = words;
  const all = [
    ...(words.length > 1 ? [words.slice(0, 3).map((w) => w[0]).join('')] : []),
    ...[...first.slice(1)].filter((c) => !'AEIOU'.includes(c)).map((c) => first[0] + c), first.slice(0, 2), first.slice(0, 3),
  ];
  const free = all.find((c) => valid.test(c) && !used.has(c));
  if (free) return free;
  const letter = /[A-Z]/.exec(words.join(''))?.[0] ?? defaultPrefix;
  for (let n = 2; ; n++) if (!used.has(`${letter}${n}`)) return `${letter}${n}`;
}

const id = (prefix: string, n: number) => `${prefix}-${String(n).padStart(2, '0')}`;

interface Group {
  project: string;
  name: string;
  prefix?: string;
  subtasks?: { key: string; number: number }[];
}
/** An agent, also one that is only planned. */
interface Work {
  project: string;
  task: string;
  /** Key of the subtask that it does. It has the code of that. */
  subtask?: string;
  /** Among the agents of its subtask, else among all that is in its task. */
  number?: number;
}

/** Of a task's own part, such as UTG-02. Empty where nothing gave it a prefix yet. */
export const subtaskCode = (task: Pick<Group, 'prefix'>, card: { number: number }): string => (task.prefix ? id(task.prefix, card.number) : '');

/** The name of the task that someone chose for it. Empty in the default one, whose name says nothing about the work. */
export const chosenTask = (w: Pick<Work, 'project' | 'task'>, tasks: Iterable<Group>): string => ([...tasks].some((t) => isDefault(t) && t.project === w.project && t.name === w.task) ? '' : w.task);

/** What an agent is called for short. A second agent on the same subtask is UTG-02.2. */
export function codeOf(w: Work, tasks: Iterable<Group>): string {
  if (!w.number) return '';
  if (!w.task) return id(defaultPrefix, w.number);
  const task = [...tasks].find((t) => t.project === w.project && t.name === w.task);
  if (!task?.prefix) return '';
  const card = w.subtask ? task.subtasks?.find((c) => c.key === w.subtask) : undefined;
  return card ? `${subtaskCode(task, card)}${w.number > 1 ? `.${w.number}` : ''}` : id(task.prefix, w.number);
}
