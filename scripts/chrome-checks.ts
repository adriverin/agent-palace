// Runs the checks in Chrome side by side and prints them one after the other. Not all at
// once: each has a browser, a server and Git of its own, and on a crowded Mac they wait
// so long for each other that something late looks like something missing.
import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';

// The longest first, so that none of them is left to run alone at the end.
const all = ['campus-check', 'campus-cards-check', 'double-click-check', 'ui-check', 'canvas-check', 'devices-check', 'control-check', 'tasks-check', 'subtasks-check', 'next-check', 'projects-check', 'commands-check', 'chat-check', 'talk-check', 'files-check', 'guides-check', 'states-check', 'restart-check', 'board-check'];
const left = all.values(), codes: number[] = [];
const run = (name: string) => new Promise<number>((done) => {
  const from = Date.now(), p = spawn(process.execPath, [path.join(import.meta.dirname, `${name}.ts`), ...process.argv.slice(2)]);
  let out = '';
  for (const s of [p.stdout, p.stderr]) s.on('data', (d) => (out += d));
  p.on('close', (code) => (console.log(`${name} (${Math.round((Date.now() - from) / 1000)} s)\n${out}`), done(code ?? 1)));
});
// Leave room for other work, for example ACC_CHROME_JOBS=2 while timing the engine.
const jobs = Number(process.env.ACC_CHROME_JOBS), usual = Math.max(2, Math.floor(os.availableParallelism() / 2));
const length = Number.isInteger(jobs) && jobs > 0 ? Math.min(jobs, usual) : usual;
await Promise.all(Array.from({ length }, async () => { for (const name of left) codes.push(await run(name)); }));
process.exit(codes.some(Boolean) ? 1 : 0);
