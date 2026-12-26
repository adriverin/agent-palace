import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clock, left, leftText, span, tightest, usedUp, type Usage } from '../src/index.ts';

const hour = 3_600_000, now = new Date(2026, 11, 26, 13, 0).getTime(), usage = (...limits: Usage['limits']): Usage => ({ limits, at: now });

test('what is left, and when it is full again', () => {
  const l = { name: '5 hours', used: 13.4, resetsAt: now + 2 * hour };
  assert.equal(left(l, now), 86.6);
  assert.match(leftText(l, now), /^86% left, full again at (15:00|03:00.PM)$/, 'never more than there is');
  assert.equal(left(l, now + 3 * hour), 100, 'its time is over, although nobody has said so yet');
  assert.equal(leftText(l, now + 3 * hour), '100% left');
  assert.match(leftText({ ...l, used: 100 }, now), /^used up until /);
  assert.equal(leftText({ name: 'Plan', used: 100 }, now), 'used up');
  assert.match(clock(now + 48 * hour, now), /^\p{L}+\.? /u, 'another day has its name');
});

test('the limit that matters is the one that leaves the least', () => {
  const hours = { name: '5 hours', used: 100, resetsAt: now + hour }, week = { name: 'Week', used: 40, resetsAt: now + 48 * hour };
  assert.equal(tightest(usage(week, hours), now), hours);
  assert.equal(tightest(usage(week, hours), now + 2 * hour), week);
  assert.equal(tightest(undefined, now), null);
  assert.deepEqual(usedUp(usage(hours, week), now), { until: now + hour });
  assert.deepEqual(usedUp(usage(hours, { ...week, used: 100 }), now), { until: now + 48 * hour }, 'all that are reached have to pass');
  assert.equal(usedUp(usage(hours, week), now + 2 * hour), null);
  assert.equal(usedUp(undefined, now), null);
});

test('limits are named by their time', () => {
  assert.deepEqual([300, 10_080, 1440, 60, 45].map(span), ['5 hours', 'Week', 'Day', 'Hour', '45 minutes']);
});
