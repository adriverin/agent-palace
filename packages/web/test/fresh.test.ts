import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ModelChoice } from '@acc/core';
import { fresh } from '../src/model.ts';

const all: ModelChoice[] = [{ id: 'opus', name: 'Opus 5.6', reported: 'claude-opus-5-6', usual: true, efforts: ['low', 'medium', 'high'], effort: 'high' }, { id: 'haiku', name: 'Haiku 5.5', efforts: ['low', 'high'] }];
const says = (...o: Parameters<typeof fresh>) => { const { name, effort } = fresh(...o); return [name, effort]; };

test('the page says what a new agent will really start with', () => {
  assert.deepEqual(says(all, {}, 'claude'), ['Opus 5.6', 'medium']);
  assert.deepEqual(says(all, { claude: { model: 'haiku' } }, 'claude'), ['Haiku 5.5', ''], 'no medium, so nobody knows');
  assert.deepEqual(says(all, { claude: { effort: 'low' } }, 'claude-account2'), ['Opus 5.6', 'medium'], 'each account has its own');
  assert.deepEqual(says(all, undefined, 'claude'), ['Opus 5.6', 'high'], 'an older app leaves it to the agent');
  assert.deepEqual(says([], {}, 'claude-account2'), ['Chosen by Claude', '']);
  assert.deepEqual(says([], { claude: { model: 'claude-opus-5-6' } }, 'claude'), ['Opus 5.6', '']);
});
