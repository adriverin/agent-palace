import fs from 'node:fs';
import path from 'node:path';
import WebSocket from 'ws';
import type { Change } from './hub.ts';
import { appHome } from './config.ts';

/** A small client for the daemon, used by the command line and the tests. */
export class Client {
  onChange: (c: Change) => void = () => {};
  onClose: () => void = () => {};
  private ws: WebSocket;
  private id = 0;
  private waiting = new Map<number, { res: (v: any) => void; rej: (e: Error) => void }>();

  private constructor(ws: WebSocket) {
    this.ws = ws;
    ws.on('message', (d) => {
      const m = JSON.parse(d.toString());
      if (m.change) return this.onChange(m.change);
      const w = this.waiting.get(m.id);
      this.waiting.delete(m.id);
      if (m.error) w?.rej(Object.assign(new Error(m.error.message), { code: m.error.code }));
      else w?.res(m.result);
    });
    ws.on('close', () => {
      for (const w of this.waiting.values()) w.rej(Object.assign(new Error('The daemon closed the connection.'), { code: 'closed' }));
      this.onClose();
    });
  }
  static async connect(o: { port: number; token: string }): Promise<Client> {
    const ws = new WebSocket(`ws://127.0.0.1:${o.port}/ws`, { headers: { authorization: `Bearer ${o.token}` } });
    const c = new Client(ws);
    await new Promise<void>((res, rej) => ws.once('open', res).once('error', rej));
    return c;
  }
  /** Connects to the daemon that uses the current app folder. */
  static async local(home = appHome()): Promise<Client> {
    const read = (f: string) => fs.readFileSync(path.join(home, f), 'utf8').trim();
    return Client.connect({ port: JSON.parse(read('daemon.json')).port, token: read('token') });
  }
  call(method: string, params: object = {}): Promise<any> {
    const id = ++this.id;
    return new Promise((res, rej) => {
      this.waiting.set(id, { res, rej });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  close() {
    this.ws.close();
  }
}
