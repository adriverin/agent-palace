// Runs `npm start` as on a computer where nothing is set up: an empty home, no claude and no codex, and a folder and a
// port of its own. What opens the browser is replaced, so no window opens and the link to sign in is not printed.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';

const folder = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'acc-start-')));
const at = (name: string) => path.join(folder, name), opened = at('opened');
for (const d of ['bin', 'user', 'data']) fs.mkdirSync(at(d));
const npm = process.env.PATH!.split(path.delimiter).map((d) => path.join(d, 'npm')).find((f) => fs.existsSync(f));
assert.ok(npm, 'npm is not in the PATH');
fs.symlinkSync(process.execPath, at('bin/node'));
fs.symlinkSync(fs.realpathSync(npm), at('bin/npm'));
for (const name of ['open', 'xdg-open']) fs.writeFileSync(at(`bin/${name}`), `#!/bin/sh\nprintf %s "$1" > '${opened}.new' && mv '${opened}.new' '${opened}'\n`, { mode: 0o755 });

const port = await new Promise<number>((done) => {
  const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address() as AddressInfo; s.close(() => done(port)); });
});
// Nothing else comes along from outside: no logins, keys or settings. Nothing listens at the address of Kanvas.
const app = spawn('npm', ['start'], {
  cwd: path.resolve(import.meta.dirname, '..'), detached: true, stdio: ['ignore', 'pipe', 'pipe'],
  env: { PATH: `${at('bin')}:/usr/bin:/bin:/usr/sbin:/sbin`, HOME: at('user'), TMPDIR: os.tmpdir(), DISPLAY: ':0', ACC_HOME: at('data'), ACC_PORT: String(port), ACC_KANVAS: 'http://127.0.0.1:9', npm_config_update_notifier: 'false' },
});
let said = '', ended = false;
for (const s of [app.stdout, app.stderr]) s.on('data', (d) => (said += d));
app.on('close', () => (ended = true));
const until = async (what: string, seconds: number, f: () => boolean) => {
  for (const end = Date.now() + seconds * 1000; !f(); await new Promise((r) => setTimeout(r, 100))) assert.ok(Date.now() < end, `${what} did not happen within ${seconds} seconds`);
};
const get = (what: string) => fetch(`http://127.0.0.1:${port}${what}`, { signal: AbortSignal.timeout(5000) });

try {
  await until('opening the page', 90, () => { assert.ok(!ended, 'the app ended by itself'); return fs.existsSync(opened); });
  assert.ok(fs.readFileSync(opened, 'utf8').startsWith(`http://127.0.0.1:${port}/#login=`), 'the page opens with a link that signs in');
  assert.deepEqual(await (await get('/health')).json(), { app: 'agent-control-centre' });
  const page = await (await get('/')).text(), script = /<script[^>]* src="([^"]+)"/.exec(page)?.[1];
  assert.ok(script, 'the page has a script');
  assert.equal((await get(new URL(script, 'http://x/').pathname)).status, 200, 'the script of the page is there');
  for (const agent of ['claude', 'codex']) assert.match(said, new RegExp(`^  ${agent}: not available`, 'm'));
  // Ctrl+C in a terminal reaches all that was started there, too.
  process.kill(-app.pid!, 'SIGINT');
  await until('the end of the app', 20, () => ended);
  assert.ok(!fs.existsSync(at('data/daemon.json')), 'it tidied up when it stopped');
  console.log('npm start works without claude and codex: the page opens, /health answers, and it stops when asked.');
} catch (e) {
  console.error(`${(e as Error).message}\n\nWhat the app said:\n${said.replace(/#login=\S+/g, '#login=…')}`);
  process.exitCode = 1;
} finally {
  if (!ended) try { process.kill(-app.pid!, 'SIGKILL'); } catch { /* It has just ended. */ }
  fs.rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
}
