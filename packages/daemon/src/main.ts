import fs from 'node:fs';
import path from 'node:path';
import { AcpAdapter } from '@acc/adapter-acp';
import { ClaudeAdapter } from '@acc/adapter-claude';
import { CodexAdapter } from '@acc/adapter-codex';
import { askOnMac, chooseFilesOnMac, chooseOnMac } from './ask.ts';
import { Client } from './client.ts';
import { hookSocket, setUp, type Config } from './config.ts';
import { Hub } from './hub.ts';
import { stayAwake } from './network.ts';
import { serve } from './server.ts';
import { Store } from './store.ts';
import { hasDesktop, linkText, openPage } from './system.ts';

const { home, token, config } = setUp();
const info = path.join(home, 'daemon.json');

/** Opens the interface, signed in, in the default browser. Where there is none, a link in the terminal does the same. */
async function signIn() {
  const c = await Client.local(home), { url } = await c.call('login_link');
  c.close();
  if (!hasDesktop() || !(await openPage(url))) console.log(`\n${linkText(url)}`);
}
const wantsPage = process.argv.includes('--open');

// Two daemons on one database would each believe their own half of the truth.
if (fs.existsSync(info)) {
  const { port } = JSON.parse(fs.readFileSync(info, 'utf8'));
  const other = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(1000) }).then((r) => r.json() as Promise<{ app?: string }>).catch(() => null);
  if (other?.app === 'agent-control-centre') {
    if (wantsPage) {
      await signIn();
      process.exit(0);
    }
    console.error(`Already running on port ${port}.`);
    process.exit(1);
  }
}

const store = (() => {
  try {
    return new Store(path.join(home, 'metadata.db'));
  } catch (e) {
    console.error((e as Error).message);
    process.exit(1);
  }
})();
const claude = (a: Config['claude'][number]) => new ClaudeAdapter({ ...a, socket: hookSocket(home, a.id) });
const hub = new Hub(store, [...config.claude.map(claude), ...(config.codex ? [new CodexAdapter()] : []), ...(config.acp ?? []).map((a) => new AcpAdapter(a))], { info });
const server = await serve(hub, { port: config.port, token, web: process.env.ACC_WEB ?? path.resolve(import.meta.dirname, '../../web/dist'), ...(process.platform === 'darwin' ? { ask: (number) => askOnMac(number), choose: chooseOnMac, chooseFiles: chooseFilesOnMac, network: { awake: stayAwake } } : {}) }).catch((e) => {
  console.error(e.code === 'EADDRINUSE' ? `Port ${config.port} is in use. Set another one in ${path.join(home, 'config.json')}.` : e.message);
  process.exit(1);
});
fs.writeFileSync(info, JSON.stringify({ port: server.port, pid: process.pid }), { mode: 0o600 });

/** Another Claude account may come while the app runs, for days. */
const looking = setInterval(() => {
  try {
    for (const a of setUp().config.claude) if (!hub.has(a.id)) void hub.add(claude(a)).then(() => console.log(`  ${a.id}: a new Claude account`));
  } catch {
    // Somebody is writing the config by hand. Look again later.
  }
}, 10_000);

let stopping = false;
const stop = async () => {
  if (stopping) return;
  stopping = true;
  clearInterval(looking);
  await hub.stop();
  await server.close();
  store.close();
  fs.rmSync(info, { force: true });
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);

await hub.start();
server.ready();
console.log(`Listening on 127.0.0.1:${server.port}. Data in ${home}`);
for (const [id, h] of hub.health) console.log(`  ${id}: ${h.ok ? `ok, version ${h.version}` : 'not available'}${h.note ? ` (${h.note})` : ''}`);
console.log(`Open it in any browser: http://127.0.0.1:${server.port}`);
if (wantsPage) await signIn();
