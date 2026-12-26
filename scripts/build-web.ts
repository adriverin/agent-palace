import fs from 'node:fs';
import path from 'node:path';
import { build, context, type BuildOptions } from 'esbuild';

const web = path.resolve(import.meta.dirname, '../packages/web');
const options: BuildOptions = {
  entryPoints: { app: path.join(web, 'src/main.tsx') },
  outdir: process.env.ACC_WEB ?? path.join(web, 'dist'),
  bundle: true, minify: true, format: 'esm', target: 'es2024', jsx: 'automatic', logLevel: 'warning',
  define: { 'process.env.NODE_ENV': '"production"' },
};
fs.mkdirSync(options.outdir!, { recursive: true });
for (const f of ['index.html', 'icon.svg', 'icon.png']) fs.copyFileSync(path.join(web, f), path.join(options.outdir!, f));
if (process.argv.includes('--watch')) await (await context(options)).watch();
else await build(options);
