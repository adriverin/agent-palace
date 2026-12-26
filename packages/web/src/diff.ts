// Reads the text of a Git diff. No React, so it can be tested.
export interface Line {
  kind: 'add' | 'del' | 'same' | 'note';
  text: string;
  /** Line numbers before and after. */
  old?: number;
  now?: number;
}
export interface Hunk {
  /** The function or section it is in, if Git found one. */
  where: string;
  lines: Line[];
}

export function parseDiff(text: string): Hunk[] {
  const hunks: Hunk[] = [];
  let old = 0, now = 0, left = 0, right = 0;
  for (const l of text.split('\n')) {
    const head = /^@@+ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@+ ?(.*)$/.exec(l);
    // Counting lines matters: a removed line "-- x" looks like a file header.
    if (head && !left && !right) {
      [old, now, left, right] = [Number(head[1]), Number(head[3]), Number(head[2] ?? 1), Number(head[4] ?? 1)];
      hunks.push({ where: head[5]!, lines: [] });
      continue;
    }
    const lines = hunks.at(-1)?.lines;
    if (!lines) continue;
    const text = l.slice(1);
    if (l[0] === '\\') lines.push({ kind: 'note', text: text.trim() });
    else if (!left && !right) continue;
    else if (l[0] === '+') lines.push({ kind: 'add', text, now: now++ }), right--;
    else if (l[0] === '-') lines.push({ kind: 'del', text, old: old++ }), left--;
    else lines.push({ kind: 'same', text, old: old++, now: now++ }), left--, right--;
  }
  return hunks;
}
