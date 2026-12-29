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
