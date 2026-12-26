import assert from 'node:assert/strict';
import { test } from 'node:test';
import { codeOf, subtaskCode, suggestPrefix } from '../src/codes.ts';

test('prefixes are those that Kanvas gives', () => {
  const taken: string[] = [];
  const all = ['Fixes and polish', 'Places', 'Vehicles', 'Character', 'Smartphone', 'Playing together', 'World and looks', 'Discovery', 'Report Writing', 'Research'].map((name) => { const p = suggestPrefix(name, taken); taken.push(p); return p; });
  assert.deepEqual(all, ['FAP', 'PL', 'VH', 'CH', 'SM', 'PT', 'WAL', 'DS', 'RW', 'RS']);
});

test('a prefix is free, valid and never the one for agents on no task', () => {
  assert.deepEqual([suggestPrefix('Places', ['PL']), suggestPrefix('Places', ['pl', 'PC', 'PS']), suggestPrefix('Report Writing', ['RW'])], ['PC', 'PLA', 'RP']);
  assert.deepEqual(['g', '2.4 release', '"New task" improvement', 'Über Öl', '支付', ''].map((n) => suggestPrefix(n, [])), ['G2', 'R2', 'NTI', 'UO', 'G2', 'G2']);
  assert.equal(suggestPrefix('支付', ['G2']), 'G3');
});

test('an agent has the code of its subtask, a number of its own in its task, or one among those on none', () => {
  const tasks = [{ project: 'q', name: 'Ship', prefix: 'QQ' }, { project: 'p', name: 'Ship', prefix: 'SH', subtasks: [{ key: 'a', number: 2 }] }, { project: 'p', name: 'Old' }];
  const of = (o: object) => codeOf({ project: 'p', task: 'Ship', subtask: '', number: 1, ...o }, tasks);
  assert.deepEqual([of({ number: 7 }), of({ subtask: 'a' }), of({ subtask: 'a', number: 3 }), of({ task: '', number: 12 }), of({ number: 104 })], ['SH-07', 'SH-02', 'SH-02.3', 'G-12', 'SH-104']);
  assert.deepEqual([of({ number: 0 }), of({ task: 'Old' }), of({ task: 'gone' })], ['', '', ''], 'nothing is made up');
  assert.equal(subtaskCode(tasks[1]!, { number: 2 }), 'SH-02');
});
