import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';
import type { Rpc, Transport } from '@acc/core/rpc';

export const codexHome = () => process.env.CODEX_HOME ?? path.join(os.homedir(), '.codex');

/** Connects to the shared Codex server, the one Codex terminals use too. */
export async function connectSocket(): Promise<Transport> {
  const link = path.join(codexHome(), 'app-server-control', 'app-server-control.sock');
  let sock: string;
  try {
    sock = fs.realpathSync(link);
  } catch {
    throw new Error('The Codex server is not running. Open `codex` once to start it.');
  }
  const ws = new WebSocket(`ws+unix://${sock}:/`, { perMessageDeflate: false, handshakeTimeout: 5000 });
  await new Promise<void>((res, rej) => ws.once('open', res).once('error', rej));
  const t: Transport = { send: (m) => ws.send(JSON.stringify(m)), close: () => ws.close(), onMessage: () => {}, onClose: () => {} };
  ws.on('message', (d) => t.onMessage(JSON.parse(d.toString())));
  ws.on('close', () => t.onClose());
  ws.on('error', () => ws.close());
  return t;
}

/** Reads a list that comes in pages. The server decides how large a page is. */
export async function readPages(rpc: Rpc, method: string, params: object, limit: number): Promise<any[]> {
  const all: any[] = [];
  let cursor: unknown = null;
  do {
    const page: any = await rpc.call(method, { ...params, limit: limit - all.length, ...(cursor ? { cursor } : {}) });
    all.push(...page.data);
    cursor = page.data.length ? page.nextCursor : null;
  } while (cursor && all.length < limit);
  return all.slice(0, limit);
}
