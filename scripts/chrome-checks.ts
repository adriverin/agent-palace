// Runs the checks in Chrome side by side and prints them one after the other. Not all at
// once: each has a browser, a server and Git of its own, and on a crowded Mac they wait
// so long for each other that something late looks like something missing.
import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';

// The longest first, so that none of them is left to run alone at the end.
const all = ['double-click-check', 'ui-check', 'canvas-check', 'devices-check', 'control-check', 'tasks-check', 'subtasks-check', 'next-check', 'projects-check', 'campus-check', 'commands-check', 'chat-check', 'board-check'];
const left = all.values(), codes: number[] = [];
const run = (name: string) => new Promise<number>((done) => {
  const from = Date.now(), p = spawn(process.execPath, [path.join(import.meta.dirname, `${name}.ts`), ...process.argv.slice(2)]);
  let out = '';
  for (const s of [p.stdout, p.stderr]) s.on('data', (d) => (out += d));
  p.on('close', (code) => (console.log(`${name} (${Math.round((Date.now() - from) / 1000)} s)\n${out}`), done(code ?? 1)));
});
await Promise.all(Array.from({ length: Math.max(2, Math.floor(os.availableParallelism() / 2)) }, async () => { for (const name of left) codes.push(await run(name)); }));
process.exit(codes.some(Boolean) ? 1 : 0);
