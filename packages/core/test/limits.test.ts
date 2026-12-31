import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clock, left, leftText, planStop, span, tightest, usedUp, type Usage } from '../src/index.ts';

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

test('an agent that stopped at the limit of its plan, and until when', () => {
  const at = new Date(2026, 11, 29, 1, 10).getTime(), day = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).getTime(), stop = (error: string, u?: Usage, now = at) => planStop({ endedAt: at, error }, u, now);
  assert.deepEqual(["You've hit your 5-hour limit · resets 2:30am (Europe/Zurich)", "You've hit your weekly limit · resets 6am (Europe/Zurich)", "You've hit your 5-hour limit · resets 1am (Europe/Zurich)", "You've hit your weekly limit · resets Dec 31 at 6am (Europe/Zurich)", 'Usage limit reached. It resets at 18:00.'].map((e) => stop(e)?.until), [day(29, 2, 30), day(29, 6), day(30, 1), day(31, 6), day(29, 18)]);
  assert.deepEqual(['It reached the token limit.', 'It reached the limit of steps for one turn.', 'The file has 3 errors.', ''].map((e) => stop(e)), [null, null, null, null], 'other limits, and other errors');
  assert.equal(planStop(null, undefined, at), null);
  const plan = (used: number, resetsAt: number): Usage => ({ at, limits: [{ name: '5 hours', used, resetsAt }] });
  assert.deepEqual(stop("You've hit your usage limit.", plan(100, day(29, 4))), { until: day(29, 4) }, 'the plan knows when');
  assert.deepEqual(stop("You've hit your usage limit.", plan(100, day(29, 4)), day(29, 5)), { until: day(29, 4) }, 'also once that is over');
  assert.deepEqual(stop("You've hit your 5-hour limit · resets 2:30am", plan(100, day(29, 7, 30)), day(29, 3)), { until: day(29, 7, 30) }, 'used up again meanwhile');
  assert.deepEqual(stop("You've hit your usage limit."), { until: null });
  const codex = (when: string) => `You’ve hit your usage limit. Upgrade to Pro (https://chatgpt.com/explore/pro), visit https://chatgpt.com/settings/usage to purchase more credits or try again at ${when}.`;
  assert.deepEqual(['3:27 PM', 'Dec 31st, 2026 3:27 PM', 'Jan 2nd, 2027 9:05 AM'].map((w) => stop(codex(w))?.until), [day(29, 15, 27), day(31, 15, 27), new Date(2027, 0, 2, 9, 5).getTime()], 'as Codex says it');
  assert.deepEqual(stop(codex('3:27 PM'), { at: day(29, 15, 28), limits: [{ name: '5 hours', used: 0, resetsAt: day(29, 20, 27) }] }, day(29, 15, 30)), { until: day(29, 15, 27) }, 'a new reading does not take that back');
  // Without a time in the text, only the readings tell.
  const read = (used: number, at: number) => stop("You've hit your usage limit.", { at, limits: [{ name: '5 hours', used, resetsAt: day(29, 9) }] }, day(29, 5));
  assert.deepEqual(read(0, day(29, 4, 1)), { until: day(29, 4, 1) }, 'a new reading with plenty left: it is over');
  assert.deepEqual(read(97, day(29, 1, 11)), { until: null }, 'one that lags behind');
  assert.deepEqual(read(0, day(29, 1)), { until: null }, 'one from before the stop');
});
