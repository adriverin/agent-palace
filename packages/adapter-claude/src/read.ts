// Runs as its own short process: the SDK reads transcripts from the account in
// this process's CLAUDE_CONFIG_DIR, and the daemon serves several accounts.
import os from 'node:os';
import path from 'node:path';
import { filterEscalatingDefaultMode, listSessions, resolveSettings } from '@anthropic-ai/claude-agent-sdk';
import { conversation } from './history.ts';

const [what, arg = '', limit = '100'] = process.argv.slice(2);
const out =
  what === 'history' ? await conversation(process.env.CLAUDE_CONFIG_DIR ?? path.join(os.homedir(), '.claude'), arg, Number(limit))
  : what === 'list' ? (await listSessions({ limit: Number(limit) })).map((s) => ({ nativeId: s.sessionId, name: s.summary, updatedAt: s.lastModified, ...(s.cwd ? { cwd: s.cwd } : {}), ...(s.gitBranch ? { branch: s.gitBranch } : {}) }))
  // The mode that the user's settings name for this folder, by the rules of Claude itself: a file in the repository cannot loosen it.
  : what === 'mode' ? filterEscalatingDefaultMode(await resolveSettings({ cwd: arg })).permissions?.defaultMode ?? null
  // After how many days Claude deletes what nobody has used.
  : what === 'keeps' ? (await resolveSettings({ cwd: os.homedir() })).effective.cleanupPeriodDays ?? 30
  : null;
process.stdout.write(JSON.stringify(out));
