import fs from 'node:fs';
import path from 'node:path';
import { build, context, type BuildOptions } from 'esbuild';

const web = path.resolve(import.meta.dirname, '../packages/web');
const options: BuildOptions = {
  outdir: process.env.ACC_WEB ?? path.join(web, 'dist'),
  bundle: true, minify: true, format: 'esm', target: 'es2024', jsx: 'automatic', logLevel: 'warning',
  define: { 'process.env.NODE_ENV': '"production"' },
};
fs.mkdirSync(options.outdir!, { recursive: true });
for (const f of ['index.html', 'icon.svg', 'icon.png']) fs.copyFileSync(path.join(web, f), path.join(options.outdir!, f));
// Older servers know only app.js and app.css. Keep those self-contained. The campus
// imports the same React, connection and components from the exports of main.tsx.
const app = { ...options, entryPoints: { app: path.join(web, 'src/main.tsx') } };
const campus: BuildOptions = {
  ...options, entryPoints: { campus: path.join(web, 'src/campus.tsx') },
  plugins: [{ name: 'dashboard', setup(b) {
    b.onResolve({ filter: /^(react(-dom|\/jsx-runtime)?|\.\/(bits|connection|dialogs|icons|model|models|new-project|overview|story|subtasks|request|inbox|guide)\.tsx?)$/ }, (args) =>
      args.resolveDir === path.join(web, 'src') ? { path: '/app.js', external: true } : undefined);
  } }],
};
for (const entry of [app, campus]) {
  if (process.argv.includes('--watch')) await (await context(entry)).watch();
  else await build(entry);
}
