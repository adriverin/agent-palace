import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startsWith, type ModelChoice, type Starting } from '../src/index.ts';

const all: ModelChoice[] = [{ id: 'big', name: 'Big', reported: 'big-1', usual: true, efforts: ['low', 'medium', 'high', 'max'], effort: 'high' }, { id: 'small', name: 'Small', efforts: ['low', 'high'] }, { id: 'plain', name: 'Plain' }];
const first = (set?: Starting, chosen?: Starting, list = all) => { const { model, effort } = startsWith(list, set, chosen); return [model, effort]; };

test('a new agent: what was chosen, then what the user has set, then medium', () => {
  assert.deepEqual(first(), ['', 'medium'], 'the model is up to the agent');
  assert.deepEqual(first({ effort: 'high' }), ['', 'high']);
  assert.deepEqual(first({ model: 'small', effort: 'high' }), ['small', 'high']);
  assert.deepEqual(first({ model: 'small', effort: 'high' }, { model: 'big' }), ['big', 'high']);
  assert.deepEqual(first({ model: 'small', effort: 'high' }, { effort: 'low' }), ['small', 'low']);
});
test('no level that the model does not have', () => {
  assert.deepEqual(first({ model: 'small' }), ['small', ''], 'no medium');
  assert.deepEqual(first({ effort: 'max' }, { model: 'small' }), ['small', '']);
  assert.deepEqual(first({ effort: 'ultra' }), ['', 'medium'], 'medium in place of one that is not there');
  assert.deepEqual(first({ effort: 'high' }, { model: 'plain' }), ['plain', '']);
  assert.deepEqual(first({}, {}, []), ['', ''], 'nothing is known');
  assert.deepEqual(first({ model: 'gone' }), ['', 'medium'], 'not offered any more');
  assert.deepEqual(first({ model: 'gone' }, {}, []), ['gone', ''], 'which nobody knows');
  assert.equal(startsWith(all, { model: 'big-1' }).of?.id, 'big', 'also as a session calls it');
});
