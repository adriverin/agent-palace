import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** Deleting a Claude conversation leaves its folder behind. Never removes one with content. */
export function removeEmptyTranscriptFolder(cwd: string) {
  const config = process.env.CLAUDE_CONFIG_DIR ?? path.join(os.homedir(), '.claude');
  try {
    fs.rmdirSync(path.join(config, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-')));
  } catch {
    // Not empty, or not there: leave it.
  }
}
