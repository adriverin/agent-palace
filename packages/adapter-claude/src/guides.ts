import fs from 'node:fs/promises';
import path from 'node:path';
import type { Guide, Guides } from '@acc/core';

const read = (file: string) => fs.readFile(file, 'utf8').catch(() => null);
const real = (file: string) => fs.realpath(file).catch(() => null);
/** Claude leaves out what stands in code. */
const bringsIn = (text: string | null) => /(^|\s)@(\.\/)?AGENTS\.md(?![\w/-])/m.test((text ?? '').replace(/```[\s\S]*?(```|$)/g, '').replace(/`[^`\n]*`/g, ''));

/**
 * The files with instructions that Claude reads when a conversation begins (https://code.claude.com/docs/en/memory):
 * its own names always, and AGENTS.md only if there is none of these, here or in a folder above, or if one brings it in.
 */
export async function guides(home: string, folder?: string): Promise<Guides> {
  const own: Guide = { path: path.join(home, 'CLAUDE.md'), read: true };
  if (!folder) return { own, here: [] };
  const at = (name: string) => path.join(folder, name), [shared, mine, hidden, common] = await Promise.all(['CLAUDE.md', 'CLAUDE.local.md', '.claude/CLAUDE.md', 'AGENTS.md'].map((f) => read(at(f))));
  let first = [[shared, 'CLAUDE.md'], [hidden, '.claude/CLAUDE.md'], [mine, 'CLAUDE.local.md']].find(([text]) => text !== null)?.[1] ?? '';
  for (let up = path.dirname(folder); !first; up = path.dirname(up)) {
    for (const f of ['CLAUDE.md', '.claude/CLAUDE.md', 'CLAUDE.local.md'].map((n) => path.join(up, n))) if (!first && f !== own.path && (await read(f)) !== null) first = f;
    if (up === path.dirname(up)) break;
  }
  const linked = shared !== null && (await real(at('CLAUDE.md'))) === (await real(at('AGENTS.md'))), by = [[shared, 'CLAUDE.md'], [hidden, '.claude/CLAUDE.md'], [mine, 'CLAUDE.local.md']].find(([text]) => bringsIn(text as string | null))?.[1];
  // A new one would keep Claude from reading AGENTS.md, so it brings that in.
  const begin = common !== null && !first ? { begin: '@AGENTS.md\n' } : {}, instead = common !== null && !first ? 'Once it is there, Claude does not read AGENTS.md by itself any more. So a new one begins with a line that brings it in.' : '';
  return {
    own,
    here: [
      { path: at('CLAUDE.md'), read: true, ...begin, ...(instead ? { note: instead } : hidden !== null ? { note: 'Claude reads .claude/CLAUDE.md in this folder, too. That one is not shown here.' } : {}) },
      { path: at('CLAUDE.local.md'), read: true, ...begin, note: ['Only for you, so git should ignore it.', instead].filter(Boolean).join(' ') },
      {
        path: at('AGENTS.md'), read: linked || !!by || !first,
        note: linked ? 'The same file as CLAUDE.md.' : by ? `${by} brings it in.` : !first ? 'Read as long as there is no CLAUDE.md.' : `Not read, because there is ${first}. A line with @AGENTS.md in that file brings it in.`,
      },
    ],
  };
}
