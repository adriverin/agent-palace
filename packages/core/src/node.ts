import fs from 'node:fs';
import path from 'node:path';

/**
 * The Node to start our own programs with: the one that runs this process, as long as it is there.
 * Homebrew keeps each version in a folder of its own, and an upgrade deletes the one that a running
 * app was started from. Its link `opt/<formula>` always leads to the version that is installed now.
 * Ask again before each start, because the upgrade can come at any time.
 */
export function nodePath(own = process.execPath): string {
  if (fs.existsSync(own)) return own;
  const [, prefix, formula] = /^(.*)\/Cellar\/([^/]+)\/[^/]+\/bin\/node$/.exec(own) ?? [];
  const now = prefix && formula ? path.join(prefix, 'opt', formula, 'bin/node') : '';
  // Without a better idea, whatever the PATH has.
  return now && fs.existsSync(now) ? now : 'node';
}
