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

// ---------- weekly summary ----------
function block(date, subjectId, n, minutes) {
  return { id: date + ':' + subjectId + ':' + n, type: 'study', subjectId, start: 0, end: minutes || 60 };
}
const WEEK = [
  { key: '2026-11-30', blocks: [block('2026-11-30', 'jpd113', 1), block('2026-11-30', 'mae101', 1)] },
  { key: '2026-12-01', blocks: [block('2026-12-01', 'jpd113', 1), block('2026-12-01', 'mae101', 1)] },
  { key: '2026-12-02', blocks: [block('2026-12-02', 'jpd113', 1), block('2026-12-02', 'mae101', 1), { id: 'x', type: 'break', start: 0, end: 10 }] },
];

test('weekSummary counts sessions done per subject and the completion rate', () => {
  const done = { '2026-11-30:jpd113:1': 1, '2026-12-01:jpd113:1': 1, '2026-12-02:jpd113:1': 1, '2026-11-30:mae101:1': 1 };
  const s = St.weekSummary({ days: WEEK, done, activity: {}, today: '2026-12-02' });
  assert.deepEqual(s.subjects.jpd113, { planned: 3, done: 3, minutes: 180 });
  assert.deepEqual(s.subjects.mae101, { planned: 3, done: 1, minutes: 60 });
  assert.equal(s.rate, 4 / 6);
});

test('weekSummary names the subject falling behind, or says all is on track', () => {
  const behind = St.weekSummary({ days: WEEK, done: { '2026-11-30:jpd113:1': 1, '2026-12-01:jpd113:1': 1, '2026-12-02:jpd113:1': 1 }, activity: {}, today: '2026-12-02' });
  assert.deepEqual(behind.behind, ['mae101']);
  const fine = St.weekSummary({ days: WEEK, done: Object.fromEntries(WEEK.flatMap(d => d.blocks.filter(b => b.type === 'study').map(b => [b.id, 1]))), activity: {}, today: '2026-12-02' });
  assert.deepEqual(fine.behind, []);
});

test('only sessions up to today count: the rest of the week is not "behind" yet', () => {
  const s = St.weekSummary({ days: WEEK, done: { '2026-11-30:jpd113:1': 1, '2026-11-30:mae101:1': 1 }, activity: {}, today: '2026-11-30' });
  assert.equal(s.rate, 1);
  assert.deepEqual(s.behind, []);
});

test('weekSummary adds up reviews of the week only', () => {
  const activity = { '2026-11-29': { reviews: 50 }, '2026-11-30': { reviews: 12 }, '2026-12-02': { reviews: 8 } };
  assert.equal(St.weekSummary({ days: WEEK, done: {}, activity, today: '2026-12-02' }).reviews, 20);
});

test('justFinished returns the latest ended, unticked study block of today', () => {
  const day = { key: '2026-12-01', blocks: [
    { id: 'a', type: 'study', subjectId: 'jpd113', start: 1215, end: 1275 },
    { id: 'b', type: 'study', subjectId: 'jpd123', start: 1285, end: 1345 },
    { id: 'c', type: 'study', subjectId: 'mae101', start: 1355, end: 1415 },
  ] };
  assert.equal(St.justFinished(day, {}, 1350).id, 'b');           // jpd123 just ended
  assert.equal(St.justFinished(day, { b: 1 }, 1350).id, 'a');     // b ticked -> the earlier one
  assert.equal(St.justFinished(day, { a: 1, b: 1 }, 1350), null);
  assert.equal(St.justFinished(day, {}, 1415 + 200), null);       // all ended over 3 hours ago: the missed banner handles them
});

test('subjects behind are listed worst first', () => {
  const days = [{ key: '2026-12-01', blocks: [
    block('2026-12-01', 'a', 1), block('2026-12-01', 'a', 2), block('2026-12-01', 'a', 3), block('2026-12-01', 'a', 4),
    block('2026-12-01', 'b', 1), block('2026-12-01', 'b', 2),
  ] }];
  const s = St.weekSummary({ days, done: { '2026-12-01:a:1': 1 }, activity: {}, today: '2026-12-01' });
  assert.deepEqual(s.behind, ['b', 'a']); // b: 0/2, a: 1/4
});
