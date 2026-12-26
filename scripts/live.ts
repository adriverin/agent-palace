// The real daemon with real agents, in a throwaway app folder.
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { deleteSession } from '@anthropic-ai/claude-agent-sdk';
import { Client } from '@acc/daemon';
import { Rpc } from '@acc/core/rpc';
import { connectSocket } from '../packages/adapter-codex/src/client.ts';
import { removeEmptyTranscriptFolder } from './cleanup.ts';

/** `more`: further Claude accounts. */
export function liveDaemon(base: string, more: { id: string; configDir?: string }[] = []) {
  const home = path.join(base, 'home');
  fs.rmSync(base, { recursive: true, force: true });
  fs.mkdirSync(home, { recursive: true });
  const configDir = process.env.CLAUDE_CONFIG_DIR;
  fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify({ port: 0, codex: true, claude: [{ id: 'claude', ...(configDir ? { configDir } : {}) }, ...more] }));

  let daemon: ChildProcess;
  const running = () => daemon && daemon.exitCode === null && daemon.signalCode === null;
  const kill = (signal: NodeJS.Signals) => new Promise<void>((r) => (daemon.once('exit', () => r()), daemon.kill(signal)));
  return {
    kill,
    async boot(): Promise<Client> {
      daemon = spawn(process.execPath, [path.resolve(import.meta.dirname, '../packages/daemon/src/main.ts')], { env: { ...process.env, ACC_HOME: home }, stdio: ['ignore', 'pipe', 'inherit'] });
      await new Promise<void>((res, rej) => {
        daemon.stdout!.on('data', (d) => String(d).includes('Listening') && res());
        daemon.once('exit', (code) => rej(new Error(`daemon exited with ${code}`)));
      });
      return Client.local(home);
    },
    /** Deletes the given conversations, which must be ones the caller created, and everything in `base`. */
    async cleanUp(keys: string[]) {
      if (running()) await kill('SIGTERM');
      const rpc = new Rpc(await connectSocket(), 'the Codex server');
      await rpc.call('initialize', { clientInfo: { name: 'acc_check', title: 'ACC live check', version: '0.1.0' }, capabilities: { experimentalApi: true, requestAttestation: false } });
      rpc.notify('initialized');
      // Copies first: Codex keeps a thread as long as a copy refers to it.
      for (const k of keys.toReversed()) {
        const id = k.split('/')[1]!;
        await (k.startsWith('codex/') ? rpc.call('thread/delete', { threadId: id }) : deleteSession(id)).catch((e) => console.log(`could not delete ${k}: ${e.message}`));
      }
      rpc.close();
      for (const d of fs.readdirSync(base)) removeEmptyTranscriptFolder(path.join(base, d));
      fs.rmSync(base, { recursive: true, force: true });
    },
  };
}
