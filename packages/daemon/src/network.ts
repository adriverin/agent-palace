// The door for phones and other computers: those on the same network and, from
// anywhere, those that Tailscale connects with this Mac. Closed unless the user
// opens it. Without HTTPS, which a private address cannot have, a browser
// neither knows whom it talks to nor hides what it says. So each device gets a key
// of its own, by a code that works once, and everything but the page itself is
// sealed with it (core/channel.ts).
import { execFile, spawn } from 'node:child_process';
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
/** Tailscale takes its addresses from here. So do some internet providers, so that one of these counts only if Tailscale calls it its own. */
const shared = new BlockList();
shared.addSubnet('100.64.0.0', 10);
const plain = (address = '') => address.replace(/^::ffff:/, '');
/** Whether both ends are of the same kind, at home or in Tailscale. */
const mayMeet = (one?: string, other?: string) => [inside, shared].some((net) => net.check(plain(one)) && net.check(plain(other)));

const validFor = 10 * 60_000;
const patience = 10_000;

/** What this Mac is called at home, and in the network that Tailscale makes. In each, a name that stays comes before the numbers. */
export interface Names {
  near: string[];
  tailscale: string[];
}
/** What `tailscale status --json` says about this Mac. Nothing if it is not connected. */
export function namesIn(status: string): string[] {
  try {
    const { BackendState, Self, CurrentTailnet } = JSON.parse(status);
    if (BackendState !== 'Running') return [];
    const name = CurrentTailnet?.MagicDNSEnabled && Self.DNSName ? [Self.DNSName.replace(/\.$/, '').toLowerCase()] : [];
    return [...name, ...Self.TailscaleIPs.filter((a: string) => shared.check(a))];
  } catch {
    return [];
  }
}
/** The second is there without any setup if Tailscale is an app of this Mac. */
const commands = ['tailscale', '/Applications/Tailscale.app/Contents/MacOS/Tailscale'];
async function askTailscale(): Promise<string[]> {
  for (const command of commands) {
    const names = namesIn(await new Promise<string>((r) => execFile(command, ['status', '--json', '--peers=false'], { timeout: 3000 }, (e, out) => r(e ? '' : out))));
    if (names.length) return names;
  }
  return [];
}
/** Each request needs the names, so an answer is used for a while. */
const goodFor = 10_000;
let said: { at: number; names: Promise<string[]> } | undefined;
const tailscaleNames = () => (said && Date.now() - said.at < goodFor ? said : (said = { at: Date.now(), names: askTailscale() })).names;

let called: Promise<string> | undefined;
async function ownNames(): Promise<Names> {
  const name = await (called ??= new Promise<string>((r) => execFile('scutil', ['--get', 'LocalHostName'], (e, out) => r(e ? '' : out.trim()))));
  const all = Object.entries(os.networkInterfaces()).sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true })).flatMap(([, x]) => (x ?? []).filter((a) => a.family === 'IPv4' && !a.internal).map((a) => a.address));
  return { near: [...(name ? [`${name.toLowerCase()}.local`] : []), ...all.filter((a) => inside.check(a))], tailscale: all.some((a) => shared.check(a)) ? await tailscaleNames() : [] };
}
/** Whether a request is for this Mac: a web page elsewhere can make its own name lead here. `at`: the address that it came to. */
export function isFor(host: string | undefined, at: string | undefined, { near, tailscale }: Names, port: number): boolean {
  if (shared.check(plain(at)) && !tailscale.includes(plain(at))) return false;
  return [...near, ...tailscale].some((n) => host?.toLowerCase() === `${n}:${port}`);
}

/** Keeps this Mac awake while it is plugged in, because nobody reaches it asleep. On battery it may sleep. Ends with this process, however that ends. */
export function stayAwake(): () => void {
  const p = spawn('caffeinate', ['-s', '-w', String(process.pid)], { stdio: 'ignore' });
  p.on('error', (e) => console.error(`This Mac may fall asleep: ${e.message}`));
  return () => void p.kill();
}

export interface NetworkOptions {
  port: number;
  web?: string;
  /** What a device may call. */
  api: Record<string, Method>;
  /** For tests, which must not be reachable. */
  listen?: string;
  names?: () => Promise<Names>;
  /** Called while the door is open. What it returns is called when that ends. */
  awake?: () => () => void;
}

export class Network {
  private hub: Hub;
  private o: NetworkOptions;
  private server: http.Server | undefined;
  private sockets = new WebSocketServer({ noServer: true, maxPayload: 4 * 1024 * 1024 });
  private invited: { id: string; key: string; until: number } | null = null;
  private maySleep: (() => void) | undefined;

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
    server.on('connection', (s) => { if (!mayMeet(s.remoteAddress, s.localAddress)) s.destroy(); });
    server.on('upgrade', async (req, socket, head) => {
      socket.on('error', () => {});
      if (req.url !== '/ws' || req.headers.origin !== `http://${req.headers.host}` || !(await this.isOurs(req))) return void socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      this.sockets.handleUpgrade(req, socket, head, (ws) => this.greet(ws));
    });
    await new Promise<void>((res, rej) => server.once('error', (e) => rej(new NotPossible(`The network could not be opened: ${e.message}`))).listen(this.o.port, this.o.listen ?? '0.0.0.0', res));
    this.server = server;
    this.maySleep = this.o.awake?.();
  }
  async close() {
    const { server } = this;
    this.server = undefined;
    this.maySleep?.();
    this.maySleep = undefined;
    this.invited = null;
    for (const ws of this.sockets.clients) ws.terminate();
    if (server) await new Promise<void>((r) => { server.close(() => r()); server.closeAllConnections(); });
  }
  get port(): number {
    const a = this.server?.address();
    return a && typeof a === 'object' ? a.port : this.o.port;
  }

  /** Links for a device that is not known yet, each with the same code. It works once, and a new one ends the one before. */
  async invite(): Promise<{ links: string[]; tailscale: string[]; until: number }> {
    if (!this.server) throw new NotPossible('Access from the network is off.');
    const { near, tailscale } = await this.names();
    if (!near.length && !tailscale.length) throw new NotPossible('This Mac is connected neither to a home or office network nor to Tailscale.');
    const { id, key, until } = (this.invited = { id: secret(4), key: secret(16), until: Date.now() + validFor });
    const links = (names: string[]) => names.map((n) => `http://${n}:${this.port}/#pair=${id}.${key}`);
    return { links: links(near), tailscale: links(tailscale), until };
  }

  private async isOurs(req: IncomingMessage): Promise<boolean> {
    return isFor(req.headers.host, req.socket.localAddress, await this.names(), this.port);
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
