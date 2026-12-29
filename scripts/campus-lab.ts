// A page of its own for the engine of the campus: node scripts/campus-lab.ts [--open]
// It has the same security policy as the real page, invented agents, and nothing of yours in it.
import http from 'node:http';
import path from 'node:path';
import { build } from 'esbuild';
import { openPage } from '../packages/daemon/src/system.ts';

const page = `<!doctype html><html lang="en"><meta charset="utf-8"><title>Campus lab</title><link rel="stylesheet" href="/lab.css"><div id="campus"></div><pre id="note"></pre>
<p id="help">Walk: WASD or arrows, Shift to run · open: E · 1 to 4: levels · N: night · drag, wheel, click<br><a href="/?projects=1&amp;tasks=1&amp;agents=3">Hamlet</a> <a href="/?projects=60&amp;tasks=40&amp;agents=500&amp;map">Map</a> <a href="/?projects=6&amp;agents=60&amp;live">60, busy</a> <a href="/?projects=60&amp;tasks=40&amp;agents=500&amp;live">500, busy</a> <a href="/?projects=20&amp;agents=300&amp;case=one">Find the one of 300</a> <a href="/?projects=60&amp;tasks=40&amp;agents=500&amp;case=rest">All at rest</a></p>
<script type="module" src="/lab.js"></script></html>`;
const css = `html,body{margin:0;height:100%;overflow:hidden;font:12px -apple-system,system-ui,sans-serif}#campus{position:absolute;inset:0}#note,#help{position:absolute;left:10px;margin:0;padding:6px 10px;border-radius:8px;background:rgb(255 255 255/.85);pointer-events:none}#note{bottom:10px;max-width:60%;white-space:pre-wrap;overflow-wrap:anywhere}#help{top:10px;line-height:1.8}#help a{pointer-events:auto}.dark #note,.dark #help{background:rgb(28 28 30/.85);color:#f5f5f7}.dark #help a{color:#8db6ff}.bare #note,.bare #help{display:none}`;

/** Gives the address. The files are made once, when it starts. */
export async function openLab(): Promise<{ url: string; js: number; close(): void }> {
  const made = await build({ entryPoints: [path.join(import.meta.dirname, 'campus-lab-page.ts')], bundle: true, minify: true, format: 'esm', target: 'es2024', write: false, logLevel: 'warning' });
  const js = made.outputFiles[0]!.contents, files: Record<string, [string, string | Uint8Array]> = { '/': ['text/html; charset=utf-8', page], '/lab.css': ['text/css', css], '/lab.js': ['text/javascript', js] };
  const server = http.createServer((req, res) => {
    if (req.url === '/favicon.ico') return void res.writeHead(204).end();
    const f = files[new URL(req.url ?? '/', 'http://x').pathname];
    if (!f) return void res.writeHead(404).end();
    res.writeHead(200, { 'content-type': f[0], 'cache-control': 'no-store', 'content-security-policy': `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self' ws://${req.headers.host}; base-uri 'none'; form-action 'none'; frame-ancestors 'none'` }).end(f[1]);
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  return { url: `http://127.0.0.1:${(server.address() as { port: number }).port}/`, js: js.length, close: () => void (server.close(), server.closeAllConnections()) };
}
if (import.meta.main) {
  const lab = await openLab();
  console.log(`Campus lab: ${lab.url}?projects=6&agents=60&live\nStop it with Control+C.`);
  if (process.argv.includes('--open')) void openPage(`${lab.url}?projects=6&agents=60&live`);
}
