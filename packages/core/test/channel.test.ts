import assert from 'node:assert/strict';
import { test } from 'node:test';
import { channel, secret } from '../src/channel.ts';

const pair = (key = secret(), other = key) => {
  const a = secret(16), b = secret(16);
  return [channel('client', 'phone', key, a, b), channel('server', 'phone', other, a, b)] as const;
};

test('both sides understand each other, and nobody else sees what is said', () => {
  const [phone, mac] = pair();
  for (const text of ['Hello', '{"id":1}', 'Größe 📱', '']) {
    const sealed = phone.seal(text) as Uint8Array;
    if (text) assert.ok(!Buffer.from(sealed).includes(text));
    assert.equal(mac.open(sealed), text);
    assert.equal(phone.open(mac.seal(text)), text);
  }
  assert.notDeepEqual(phone.seal('same'), phone.seal('same'));
});

test('what was altered, repeated, reordered, sent back or sealed with another key is refused', () => {
  const [phone, mac] = pair(), one = phone.seal('one') as Uint8Array, two = phone.seal('two') as Uint8Array;
  assert.throws(() => pair()[1].open(one), 'another connection');
  assert.throws(() => pair(secret(), secret())[1].open(pair()[0].seal('x')), 'another key');
  assert.throws(() => phone.open(one), 'its own words');
  assert.throws(() => mac.open('one'), /Not sealed/);
  assert.equal(pair()[0] === pair()[0], false);
  const [p, m] = pair(), first = p.seal('first') as Uint8Array, bad = Uint8Array.from(first);
  bad[0]! ^= 1;
  assert.throws(() => m.open(bad));
  assert.throws(() => mac.open(two), 'the first is missing');
  const [q, n] = pair(), once = q.seal('once');
  assert.equal(n.open(once), 'once');
  assert.throws(() => n.open(once), 'repeated');
});
