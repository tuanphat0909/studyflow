const { test } = require('node:test');
const assert = require('node:assert/strict');
const St = require('../src/core/stats.js');

test('streak counts consecutive active days ending today', () => {
  const r = St.streak(['2026-12-01', '2026-12-02', '2026-12-03'], '2026-12-03');
  assert.equal(r.current, 3);
  assert.equal(r.best, 3);
});

test('no activity yet today does not break the streak (the day is not over)', () => {
  const r = St.streak(['2026-12-01', '2026-12-02'], '2026-12-03');
  assert.equal(r.current, 2);
  assert.equal(r.activeToday, false);
});

test('a missed day breaks the streak; the best one is remembered', () => {
  const r = St.streak(['2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28', '2026-12-01'], '2026-12-02');
  assert.equal(r.current, 1);
  assert.equal(r.best, 4);
});

test('streak survives month and year boundaries', () => {
  assert.equal(St.streak(['2026-12-31', '2027-01-01'], '2027-01-01').current, 2);
  assert.equal(St.streak(['2026-11-30', '2026-12-01'], '2026-12-01').current, 2);
});

test('empty history gives zero', () => {
  assert.deepEqual(St.streak([], '2026-12-01'), { current: 0, best: 0, activeToday: false });
});

test('active days: a ticked session or at least 10 reviews counts, fewer reviews do not', () => {
  const done = { '2026-12-01:jpd113:1': 1, '2026-12-02@study@1200': 1 };
  const activity = { '2026-12-03': { reviews: 12 }, '2026-12-04': { reviews: 3 } };
  assert.deepEqual(St.activeDays(done, activity), ['2026-12-01', '2026-12-02', '2026-12-03']);
});

test('logReview adds to today\'s count without touching other days', () => {
  const a = St.logReview({ '2026-12-01': { reviews: 5 } }, '2026-12-01');
  const b = St.logReview(a, '2026-12-02');
  assert.deepEqual(b, { '2026-12-01': { reviews: 6 }, '2026-12-02': { reviews: 1 } });
});
