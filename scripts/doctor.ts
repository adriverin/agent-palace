// npm run doctor: why an agent may be missing in the app. It also has to work where the app does not start.
import { createRequire } from 'node:module';

const lacks = (what: string) => {
  console.log(`  ! ${what}\n      Run: npm install --include=optional`);
  process.exit(1);
};
try {
  createRequire(import.meta.url).resolve(`@esbuild/${process.platform}-${process.arch}/package.json`);
} catch {
  lacks('Parts of the app are not installed, so it cannot start.');
}
const { examine, report, thisComputer } = await import('../packages/daemon/src/doctor.ts').catch((e: Error) => lacks(`Parts of the app are not installed: ${e.message.split('\n')[0]}`));
console.log(report(await examine(thisComputer())));
process.exit(0);
