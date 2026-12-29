import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

const root = path.resolve(import.meta.dirname, '../../..'), read = (f: string) => JSON.parse(fs.readFileSync(path.join(root, f), 'utf8'));

test('an install finds esbuild and TypeScript for each platform, and never a copy of Claude Code', () => {
  const all: Record<string, { resolved?: string; link?: boolean; integrity?: string; optionalDependencies?: object }> = read('package-lock.json').packages;
  for (const on of ['darwin-arm64', 'darwin-x64', 'linux-arm64', 'linux-x64']) for (const name of [`@esbuild/${on}`, `@typescript/typescript-${on}`]) assert.ok(all[`node_modules/${name}`]?.integrity, name);
  // A new version of the SDK may bring one for a platform that "overrides" in package.json does not name yet.
  const sdk = '@anthropic-ai/claude-agent-sdk', copies = Object.keys(all[`node_modules/${sdk}`]!.optionalDependencies!);
  assert.deepEqual(Object.keys(read('package.json').overrides[sdk]).sort(), copies.sort());
  const found = Object.entries(all).filter(([f]) => f.includes(`${sdk}-`));
  assert.equal(found.length, copies.length);
  for (const [f, p] of found) assert.deepEqual(p, { resolved: 'scripts/no-claude-copy', link: true }, f);
});

test('a Node that is too old is told so in a sentence', () => {
  const file = path.join(root, 'scripts/needs-node.cjs'), needed = Number(/\d+/.exec(read('package.json').engines.node)![0]);
  execFileSync(process.execPath, [file]);
  const as = (version: string) => { try { execFileSync(process.execPath, ['-e', `Object.defineProperty(process.versions, 'node', { value: '${version}' }); require(${JSON.stringify(file)})`], { stdio: 'pipe' }); return ''; } catch (e) { return String((e as { stderr: Buffer }).stderr); } };
  assert.match(as(`${needed - 1}.9.0`), new RegExp(`needs Node ${needed} or newer, and this is Node ${needed - 1}\\.9\\.0`));
  assert.equal(as(`${needed}.0.0`), '');
});
