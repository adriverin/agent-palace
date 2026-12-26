// Runs the checks in Chrome at the same time and prints them one after the other.
import { spawn } from 'node:child_process';
import path from 'node:path';

const all = ['ui-check', 'canvas-check', 'board-check', 'control-check', 'tasks-check', 'next-check', 'commands-check', 'devices-check'];
const codes = await Promise.all(all.map((name) => new Promise<number>((done) => {
  const p = spawn(process.execPath, [path.join(import.meta.dirname, `${name}.ts`), ...process.argv.slice(2)]);
  let out = '';
  for (const s of [p.stdout, p.stderr]) s.on('data', (d) => (out += d));
  p.on('close', (code) => (console.log(`${name}\n${out}`), done(code ?? 1)));
})));
process.exit(codes.some(Boolean) ? 1 : 0);
