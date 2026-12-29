// What the two doors of the app have in common: the one for this Mac (server.ts)
// and the one for the network (network.ts).
import fs from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import type { WebSocket } from 'ws';
import { readSigned } from '@acc/core/signature';
import type { Code } from '@acc/core/channel';
import type { Change, Hub } from './hub.ts';

export class BadRequest extends Error {
  readonly code = 'bad_request';
}
export type Method = (p: any) => unknown;

/** The client is not known here, or no longer. */
export const unknownClient = 4401;

export const reply = (res: ServerResponse, status: number, body: object) => void res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(body));

const files: Record<string, [file: string, type: string]> = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/campus.js': ['campus.js', 'text/javascript; charset=utf-8'],
  '/campus.css': ['campus.css', 'text/css; charset=utf-8'],
  '/app.css': ['app.css', 'text/css; charset=utf-8'],
  '/icon.svg': ['icon.svg', 'image/svg+xml'],
  '/icon.png': ['icon.png', 'image/png'],
};
/** The interface itself. It holds nothing private. */
export async function sendPage(req: IncomingMessage, res: ServerResponse, web: string | undefined) {
  const [file, type] = files[req.url ?? ''] ?? [];
  if (!file || !type || !web || req.method !== 'GET') return reply(res, 404, {});
  const content = await fs.promises.readFile(path.join(web, file)).catch(() => null);
  if (!content) return void res.writeHead(503, { 'content-type': 'text/plain' }).end('The interface has not been built yet. Run: npm run build');
  res.writeHead(200, {
    'content-type': type, 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer',
    // Images of agents come over the socket, and the page makes an address (`blob:`) of its own for them.
    // No outside address at all: text written by an agent must not be able to send data anywhere.
    'content-security-policy': `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob:; connect-src 'self' ws://${req.headers.host}; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
  }).end(content);
}

/**
 * Answers the calls of one client and tells it what changes. With `proven`, it
 * is told nothing before its first message shows that it has the key.
 */
export function talk(ws: WebSocket, hub: Hub, api: Record<string, Method>, code: Code, proven?: () => void) {
  /** Sessions whose conversation this client shows, and whether it wants provider payloads. */
  const watching = new Map<string, boolean>();
  const send = (m: object) => { if (ws.readyState === ws.OPEN) ws.send(code.seal(JSON.stringify(m))); };
  const listener = (c: Change) => {
    if (c.type !== 'event') return send({ change: c });
    // Session previews strip the signature. Pass just the pair of keys, never
    // the message, so the map can show a second assignment on an existing line.
    if (c.event.kind === 'message' && c.event.role === 'user') {
      const { as, by } = readSigned(c.event.text);
      if (as === 'orchestrator') {
        const lead = [...hub.links.values()].find((l) => l.kind === 'lead' && l.to === c.key && (hub.sessions.get(l.from)?.name || 'Orchestrator') === by);
        if (lead) send({ delegated: { from: lead.from, to: c.key } });
      }
    }
    if (!watching.has(c.key)) return;
    const { raw, ...event } = c.event;
    send({ change: { ...c, event: watching.get(c.key) ? { ...event, raw } : event } });
  };
  let known = !proven;
  const join = () => {
    hub.listeners.add(listener);
    hub.clients.add(ws);
  };
  if (known) join();
  ws.on('close', () => {
    hub.listeners.delete(listener);
    hub.clients.delete(ws);
  });
  ws.on('message', async (data) => {
    let id: unknown = null, text: string;
    try {
      text = code.open(data as Buffer);
    } catch {
      return ws.close(unknownClient);
    }
    if (!known) {
      known = true;
      join();
      proven!();
    }
    try {
      const m = JSON.parse(text), p = m.params ?? {};
      id = m.id ?? null;
      if (m.method === 'watch' || m.method === 'unwatch') {
        if (typeof p.key !== 'string') throw new BadRequest('"key" must be text.');
        if (m.method === 'watch') watching.set(p.key, p.raw === true);
        else watching.delete(p.key);
        return send({ id, result: null });
      }
      const run = Object.hasOwn(api, m.method) ? api[m.method] : undefined;
      if (!run) throw new BadRequest(`Unknown method: ${m.method}`);
      send({ id, result: (await run(p)) ?? null });
    } catch (e) {
      send({ id, error: { code: (e as { code?: string }).code ?? 'failed', message: (e as Error).message } });
    }
  });
}
