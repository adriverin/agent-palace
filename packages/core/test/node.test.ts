import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { nodePath } from '../src/node.ts';

const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'acc-node-')));
after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('the Node of this process, and after an upgrade by Homebrew the one that took its place', () => {
  assert.equal(nodePath(), process.execPath);
  const install = (formula: string, version: string) => {
    const bin = path.join(dir, 'Cellar', formula, version, 'bin'), link = path.join(dir, 'opt', formula);
    fs.mkdirSync(bin, { recursive: true });
    fs.mkdirSync(path.dirname(link), { recursive: true });
    fs.writeFileSync(path.join(bin, 'node'), '');
    // Not `rmSync`: that of Node 24.0.0 refuses a link that leads to a folder.
    if (fs.lstatSync(link, { throwIfNoEntry: false })) fs.unlinkSync(link);
    fs.symlinkSync(path.join('../Cellar', formula, version), link);
    return path.join(bin, 'node');
  };
  for (const formula of ['node', 'node@24']) {
    const old = install(formula, '1.0.0_2');
    install(formula, '1.1.0');
    assert.equal(nodePath(old), old, 'both are there: it stays with its own');
    fs.rmSync(path.join(dir, 'Cellar', formula, '1.0.0_2'), { recursive: true });
    assert.equal(nodePath(old), path.join(dir, 'opt', formula, 'bin/node'), 'the same formula');
  }
  assert.equal(nodePath(path.join(dir, 'Cellar/node@22/1.0.0/bin/node')), 'node', 'removed altogether');
  assert.equal(nodePath(path.join(dir, 'versions/v1/bin/node')), 'node', 'not from Homebrew');
});
