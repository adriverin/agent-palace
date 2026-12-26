// The door for phones and other computers on the same network. Closed unless the
// user opens it. Without HTTPS, which a private address cannot have, a browser
// neither knows whom it talks to nor hides what it says. So each device gets a key
// of its own, by a code that works once, and everything but the page itself is
// sealed with it (core/channel.ts).
import { execFile } from 'node:child_process';
import http, { type IncomingMessage } from 'node:http';
import { BlockList } from 'node:net';
import os from 'node:os';
import { WebSocketServer, type WebSocket } from 'ws';
import { NotPossible } from '@acc/core';
import { channel, secret, type Code } from '@acc/core/channel';
import type { Hub } from './hub.ts';
import { reply, sendPage, talk, unknownClient, type Method } from './wire.ts';

/** Addresses that only exist inside a home or an office. */
const inside = new BlockList();
for (const [net, bits] of [['10.0.0.0', 8], ['172.16.0.0', 12], ['192.168.0.0', 16], ['127.0.0.0', 8]] as const) inside.addSubnet(net, bits);
const isInside = (address = '') => inside.check(address.replace(/^::ffff:/, ''));

const validFor = 10 * 60_000;
const patience = 10_000;

let called: Promise<string> | undefined;
/** How this Mac is called on the network: a name that stays, then its present addresses. */
async function ownNames(): Promise<string[]> {
  const name = await (called ??= new Promise<string>((r) => execFile('scutil', ['--get', 'LocalHostName'], (e, out) => r(e ? '' : out.trim()))));
  const all = Object.entries(os.networkInterfaces()).sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true })).flatMap(([, x]) => x ?? []);
  return [...(name ? [`${name.toLowerCase()}.local`] : []), ...all.filter((a) => a.family === 'IPv4' && !a.internal && isInside(a.address)).map((a) => a.address)];
}

export interface NetworkOptions {
  port: number;
  web?: string;
  /** What a device may call. */
  api: Record<string, Method>;
  /** For tests, which must not be reachable. */
  listen?: string;
  names?: () => Promise<string[]>;
}

export class Network {
  private hub: Hub;
  private o: NetworkOptions;
  private server: http.Server | undefined;
  private sockets = new WebSocketServer({ noServer: true, maxPayload: 4 * 1024 * 1024 });
  private invited: { id: string; key: string; until: number } | null = null;

  constructor(hub: Hub, o: NetworkOptions) {
    this.hub = hub;
    this.o = o;
    hub.listeners.add((c) => { if (c.type === 'devices') for (const [ws, id] of this.connected) if (!hub.devices.has(id)) ws.close(unknownClient); });
  }
  /** Which device is behind a connection. */
  private connected = new Map<WebSocket, string>();
  private names = () => (this.o.names ?? ownNames)();

  async open() {
    if (this.server) return;
    const server = http.createServer((req, res) => void this.answer(req, res).catch(() => reply(res, 400, {})));
    server.on('connection', (s) => { if (!isInside(s.remoteAddress) || !isInside(s.localAddress)) s.destroy(); });
    server.on('upgrade', async (req, socket, head) => {
      socket.on('error', () => {});
      if (req.url !== '/ws' || req.headers.origin !== `http://${req.headers.host}` || !(await this.isOurs(req))) return void socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      this.sockets.handleUpgrade(req, socket, head, (ws) => this.greet(ws));
    });
    await new Promise<void>((res, rej) => server.once('error', (e) => rej(new NotPossible(`The network could not be opened: ${e.message}`))).listen(this.o.port, this.o.listen ?? '0.0.0.0', res));
    this.server = server;
  }
  async close() {
    const { server } = this;
    this.server = undefined;
    this.invited = null;
    for (const ws of this.sockets.clients) ws.terminate();
    if (server) await new Promise<void>((r) => { server.close(() => r()); server.closeAllConnections(); });
  }
  get port(): number {
    const a = this.server?.address();
    return a && typeof a === 'object' ? a.port : this.o.port;
  }

  /** Links for a device that is not known yet, each with the same code. It works once, and a new one ends the one before. */
  async invite(): Promise<{ links: string[]; until: number }> {
    if (!this.server) throw new NotPossible('Access from the network is off.');
    const names = await this.names();
    if (!names.length) throw new NotPossible('This Mac is not connected to a home or office network.');
    this.invited = { id: secret(4), key: secret(16), until: Date.now() + validFor };
    return { links: names.map((n) => `http://${n}:${this.port}/#pair=${this.invited!.id}.${this.invited!.key}`), until: this.invited.until };
  }

  /** A web page elsewhere can make its own name lead here. */
  private async isOurs(req: IncomingMessage): Promise<boolean> {
    return (await this.names()).some((n) => req.headers.host?.toLowerCase() === `${n}:${this.port}`);
  }
  private async answer(req: IncomingMessage, res: http.ServerResponse) {
    if (!(await this.isOurs(req))) return reply(res, 403, {});
    if (req.url === '/health') return reply(res, 200, { app: 'agent-control-centre' });
    return sendPage(req, res, this.o.web);
  }

  /** Both sides send something new, which makes the keys of this connection. The first sealed message shows that the device has its key. */
  private greet(ws: WebSocket) {
    const late = setTimeout(() => ws.terminate(), patience);
    ws.on('close', () => { clearTimeout(late); this.connected.delete(ws); });
    ws.on('error', () => ws.terminate());
    ws.once('message', (data) => {
      let hello: { device?: unknown; nonce?: unknown };
      try {
        hello = JSON.parse(data.toString());
      } catch {
        return ws.close(unknownClient);
      }
      const id = String(hello?.device), nonce = String(hello?.nonce), mine = secret(16);
      const device = this.hub.devices.get(id), invited = this.invited?.id === id && this.invited.until > Date.now() ? this.invited : null, key = device?.key ?? invited?.key;
      if (!key || !/^[0-9a-f]{32}$/.test(nonce)) return ws.close(unknownClient);
      const code = channel('server', id, key, nonce, mine);
      if (device) talk(ws, this.hub, { ...this.o.api, leave: () => this.hub.removeDevice(id) }, code, () => {
        clearTimeout(late);
        this.connected.set(ws, id);
        this.hub.deviceSeen(id);
      });
      else ws.once('message', (sealed) => this.pair(ws, code, invited!, sealed as Buffer));
      ws.send(JSON.stringify({ nonce: mine }));
    });
  }
  /** The code has been seen on a screen, so the device goes on with a key that has not. */
  private pair(ws: WebSocket, code: Code, invited: object, sealed: Buffer) {
    try {
      const { name } = JSON.parse(code.open(sealed)), id = secret(8), key = secret();
      if (this.invited !== invited) return ws.close(unknownClient); // used by a faster one, or replaced
      this.invited = null;
      this.hub.addDevice(String(name), id, key);
      ws.send(code.seal(JSON.stringify({ id, key })));
      ws.close(1000);
    } catch {
      ws.close(unknownClient);
    }
  }
}
