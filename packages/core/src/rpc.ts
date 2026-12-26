// JSON-RPC over any connection. Not part of the browser-safe exports.

export interface Msg {
  id?: number | string;
  method?: string;
  params?: any;
  result?: any;
  error?: { code: number; message: string; data?: unknown };
}

export interface Transport {
  send(m: Msg): void;
  close(): void;
  onMessage: (m: Msg) => void;
  onClose: () => void;
}

export class RpcError extends Error {
  readonly code: number;
  readonly data: unknown;
  constructor(e: NonNullable<Msg['error']>) {
    super(e.message);
    this.code = e.code;
    this.data = e.data;
  }
}

/** `who` names the other side in messages for the user. */
export class Rpc {
  /** Requests and notifications from the other side. A request has an id, which can be 0. */
  onServer: (m: Msg) => void = () => {};
  onClose: () => void = () => {};
  private t: Transport;
  private who: string;
  private nextId = 0;
  private waiting = new Map<number | string, { res: (v: any) => void; rej: (e: Error) => void; timer: NodeJS.Timeout | undefined }>();

  constructor(t: Transport, who: string) {
    this.t = t;
    this.who = who;
    t.onMessage = (m) => {
      if (m.method) return this.onServer(m);
      const w = this.waiting.get(m.id!);
      if (!w) return;
      this.waiting.delete(m.id!);
      clearTimeout(w.timer);
      if (m.error) w.rej(new RpcError(m.error));
      else w.res(m.result);
    };
    t.onClose = () => {
      for (const w of this.waiting.values()) {
        clearTimeout(w.timer);
        w.rej(new Error(`The connection to ${this.who} closed.`));
      }
      this.waiting.clear();
      this.onClose();
    };
  }
  /** `timeout` 0 waits for as long as it takes. */
  call(method: string, params: unknown = {}, timeout = 30_000): Promise<any> {
    const id = ++this.nextId;
    return new Promise((res, rej) => {
      const timer = timeout ? setTimeout(() => {
        this.waiting.delete(id);
        rej(new Error(`${this.who} did not reply to ${method} within ${timeout / 1000} s.`));
      }, timeout) : undefined;
      this.waiting.set(id, { res, rej, timer });
      this.t.send({ id, method, params });
    });
  }
  reply(id: number | string, result: unknown) {
    this.t.send({ id, result });
  }
  refuse(id: number | string, code: number, message: string) {
    this.t.send({ id, error: { code, message } });
  }
  notify(method: string, params?: unknown) {
    this.t.send(params === undefined ? { method } : { method, params });
  }
  close() {
    this.t.close();
  }
}
