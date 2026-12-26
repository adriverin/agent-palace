// Compares the hand-written protocol subset with the installed Codex server.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { testedVersion, used } from '../packages/adapter-codex/src/protocol.ts';

const info = JSON.parse(execFileSync('codex', ['app-server', 'daemon', 'version'], { encoding: 'utf8' }));
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-codex-'));
const problems: string[] = [];
try {
  // The server can be newer than the command-line tool, so ask the server's own binary.
  execFileSync(info.managedCodexPath ?? 'codex', ['app-server', 'generate-ts', '--experimental', '--out', out], { stdio: 'ignore' });
  const read = (f: string) => ['v2/', ''].map((d) => path.join(out, d + f)).filter((p) => fs.existsSync(p)).map((p) => fs.readFileSync(p, 'utf8'))[0] ?? '';
  for (const [file, names] of [['ClientRequest.ts', used.clientRequests], ['ServerRequest.ts', used.serverRequests], ['ServerNotification.ts', used.notifications]] as const) {
    const text = read(file);
    for (const n of names) if (!text.includes(`"${n}"`)) problems.push(`${file}: ${n} is gone`);
  }
  for (const [type, fields] of Object.entries(used.fields)) {
    const text = read(`${type}.ts`);
    for (const f of fields) if (!new RegExp(`\\b${f}\\??:`).test(text)) problems.push(`${type}.${f} is gone`);
  }
} finally {
  fs.rmSync(out, { recursive: true, force: true });
}
console.log(`Codex server ${info.appServerVersion ?? info.managedCodexVersion}, adapter tested with ${testedVersion}.`);
console.log(problems.length ? problems.join('\n') : 'Everything the adapter uses is still there.');
process.exit(problems.length ? 1 : 0);
