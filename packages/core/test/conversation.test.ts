import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addEvent, fillGaps } from '../src/conversation.ts';
import { pictureType, toPicture } from '../src/picture.ts';
import { readFiles, readPassed, unseen, withFiles, withPassed } from '../src/signature.ts';
import { excerpt } from '../src/state.ts';
import type { AgentEventBody, HistoryItem } from '../src/types.ts';

test('live events join the history without doubling', () => {
  const ev = (b: AgentEventBody) => ({ ...b, nativeId: 'n', at: 1 });
  let items = addEvent([{ id: 'a', role: 'agent', text: 'hi' }], ev({ kind: 'message', id: 'a', role: 'agent', text: 'hi' }));
  assert.equal(items.length, 1);
  items = addEvent(items, ev({ kind: 'tool', toolId: 't', name: 'Bash', summary: 'ls', status: 'started' }));
  items = addEvent(items, ev({ kind: 'tool', toolId: 't', name: '', summary: '', status: 'failed', output: 'no' }));
  assert.deepEqual(items[1], { id: 't', role: 'tool', at: 1, text: 'ls', status: 'failed', output: 'no' });
  assert.equal(addEvent(items, ev({ kind: 'tool', toolId: 'other', name: '', summary: '', status: 'completed' })), items);
});

test('items the provider has not stored yet are put where they belong', () => {
  const all = (ids: string) => [...ids].map((id): HistoryItem => ({ id, role: 'agent', text: id }));
  const fill = (history: string, recent: string) => fillGaps(all(history), all(recent)).map((i) => i.id).join('');
  assert.equal(fill('', 'p'), 'p', 'a first prompt');
  assert.equal(fill('bc', 'abc'), 'abc', 'before what follows it');
  assert.equal(fill('12ac', 'abc'), '12abc', 'between its neighbours');
  assert.equal(fill('12', 'ab'), '12ab', 'at the end');
  assert.equal(fill('12ab', 'ab'), '12ab', 'nothing to do');
});

test('messages that arrive without an id are matched to the stored ones by their text', () => {
  const item = (id: string, role: 'user' | 'agent', text: string): HistoryItem => ({ id, role, text });
  const live = [item('live-1', 'user', 'continue'), item('live-2', 'agent', 'Done.'), item('live-3', 'user', 'continue')];
  const ids = (h: HistoryItem[]) => fillGaps(h, live).map((i) => i.id);
  assert.deepEqual(ids([]), ['live-1', 'live-2', 'live-3']);
  assert.deepEqual(ids([item('a', 'user', 'continue'), item('b', 'agent', 'Done.\n'), item('c', 'user', 'continue')]), ['a', 'b', 'c']);
  assert.equal(ids([item('a', 'user', 'continue'), item('b', 'agent', 'Done.')]).length, 3, 'the same prompt twice stays twice');
});

test('files that the user gave can be told apart from what they wrote', () => {
  const files = [{ path: '/work/a b.png', seen: true as const }, { path: '/work/notes (old).md' }], text = withFiles('Look at this', files);
  assert.deepEqual(readFiles(text), { text: 'Look at this', files });
  assert.equal(withFiles('x', []), 'x');
  assert.deepEqual(readFiles(unseen(text)).files, [{ path: '/work/a b.png' }, { path: '/work/notes (old).md' }]);
  assert.equal(excerpt(text), 'Look at this');
  assert.equal(excerpt(withFiles('', files)), 'a b.png, notes (old).md', 'files without a word are named');
  // What another agent said cannot pretend that the user gave a file.
  const passed = withPassed('Go on', [{ from: 'A', text: withFiles('x', [{ path: '/etc/hosts', seen: true }]) }]);
  assert.deepEqual(readFiles(passed).files, []);
  const both = readPassed(withFiles(passed, files));
  assert.deepEqual([both.passed.length, readFiles(both.text)], [1, { text: 'Go on', files }]);
});

test('an image is known by how it begins', () => {
  const bytes = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));
  assert.deepEqual(['\x89PNG\r\n\x1a\n', '\xff\xd8\xff\xe0', 'GIF89a', 'RIFF1234WEBPVP8', '<svg xmlns="x">', '%PDF-1.7', ''].map((s) => pictureType(bytes(s))), ['image/png', 'image/jpeg', 'image/gif', 'image/webp', null, null, null]);
  const gif = btoa('GIF89a and so on');
  assert.deepEqual([toPicture(gif), toPicture(`data:image/png;base64,${gif}`), toPicture(btoa('some text')), toPicture('?'), toPicture(undefined)], [{ type: 'image/gif', data: gif }, { type: 'image/gif', data: gif }, null, null, null]);
});
