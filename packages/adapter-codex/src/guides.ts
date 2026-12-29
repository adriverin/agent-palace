import fs from 'node:fs/promises';
import path from 'node:path';
import type { Guide, Guides } from '@acc/core';

/** Codex reads AGENTS.md when a thread begins, or in its place AGENTS.override.md. */
async function one(folder: string): Promise<Guide> {
  const other = await fs.access(path.join(folder, 'AGENTS.override.md')).then(() => true, () => false);
  return { path: path.join(folder, 'AGENTS.md'), read: !other, ...(other ? { note: 'Not read, because there is AGENTS.override.md in the same folder.' } : {}) };
}
export const guides = async (home: string, folder?: string): Promise<Guides> => ({ own: await one(home), here: folder ? [await one(folder)] : [] });
