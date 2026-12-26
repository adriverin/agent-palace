import assert from 'node:assert/strict';
import { test } from 'node:test';
import { askOnMac } from '../src/ask.ts';

// The real script, with the answer of macOS in place of the window.
test('only the button Allow lets a browser in, and a question that could not be asked is no refusal', { skip: process.platform !== 'darwin' }, async () => {
  const results = await Promise.allSettled([
    'set said to {button returned:"Allow", gave up:false}', 'set said to {button returned:"Refuse", gave up:false}', 'set said to {button returned:"", gave up:true}',
    'error "User canceled." number -128', 'error "No user interaction allowed." number -1713',
  ].map((q) => askOnMac('1234', q)));
  assert.deepEqual(results.slice(0, 4), [true, false, false, false].map((value) => ({ status: 'fulfilled', value })));
  assert.match(String(results[4]?.status === 'rejected' && results[4].reason), /could not be asked.*No user interaction allowed/s);
});
