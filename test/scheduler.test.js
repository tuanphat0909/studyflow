// Run with: npm test   (uses Node's built-in test runner, no extra dependencies)
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('../src/core/scheduler.js');

const MONDAY = new Date(2026, 10, 30);   // first week of the plan
const SATURDAY = S.addDays(MONDAY, 5);
const SUNDAY = S.addDays(MONDAY, 6);

function settings(patch) { return Object.assign(S.cloneDefaults(), patch || {}); }
function week(s) { return S.buildWeek(MONDAY, s || settings()); }
function studyMinutesBySubject(days) {
  const total = {};
  days.forEach(d => d.blocks.forEach(b => {
    if (b.type === 'study') total[b.subjectId] = (total[b.subjectId] || 0) + b.end - b.start;
  }));
  return total;
}

test('blocks are sorted and never overlap, every day of the week', () => {
  for (const day of week()) {
    for (let i = 1; i < day.blocks.length; i++) {
      const prev = day.blocks[i - 1];
      const cur = day.blocks[i];
      assert.ok(cur.start >= prev.end, `${day.key}: ${prev.type}@${S.fmt(prev.start)} overlaps ${cur.type}@${S.fmt(cur.start)}`);
    }
  }
});

test('every block has a positive length', () => {
  for (const day of week()) {
    for (const b of day.blocks) assert.ok(b.end > b.start, `${day.key} ${b.type}@${S.fmt(b.start)} is empty`);
  }
});

test('video courses are one unsplit 120-minute block per day', () => {
  for (const day of week()) {
    for (const id of ['js', 'react']) {
      const blocks = day.blocks.filter(b => b.subjectId === id);
      assert.equal(blocks.length, 1, `${day.key}: ${id} should appear once, got ${blocks.length}`);
      assert.equal(blocks[0].end - blocks[0].start, 120);
      assert.equal(blocks[0].continuous, true);
    }
    assert.deepEqual(day.unplaced, []);
  }
});

test('school-day evening starts with JavaScript at 19:00 and ends at 02:00', () => {
  const monday = week()[0];
  const js = monday.blocks.find(b => b.subjectId === 'js');
  assert.equal(S.fmt(js.start), '19:00');
  const sleep = monday.blocks.find(b => b.type === 'sleep');
  assert.equal(sleep.start, 26 * 60); // 02:00 next morning, kept on the same plan day
});

test('school subjects stay balanced over a week (within one session)', () => {
  const total = studyMinutesBySubject(week());
  const school = [total.jpd113, total.jpd123, total.mae101];
  assert.ok(Math.max(...school) - Math.min(...school) <= 50, `unbalanced: ${school.join(', ')}`);
});

test('on school days the three revision subjects get exactly the same minutes', () => {
  for (const day of week().filter(d => d.isSchool)) {
    const t = studyMinutesBySubject([day]);
    assert.ok(t.jpd113 === t.jpd123 && t.jpd123 === t.mae101, `${day.key}: ${t.jpd113}/${t.jpd123}/${t.mae101}`);
  }
});

test('over a full week the revision subjects are equal (within 5 minutes)', () => {
  const t = studyMinutesBySubject(week());
  const school = [t.jpd113, t.jpd123, t.mae101];
  assert.ok(Math.max(...school) - Math.min(...school) <= 5, `unequal week: ${school.join(', ')}`);
});

test('revision sessions are never shorter than the minimum session length', () => {
  for (const day of week()) {
    for (const b of day.blocks) {
      if (b.type === 'study') assert.ok(b.end - b.start >= S.MIN_SESSION, `${day.key} ${b.subjectId} is ${b.end - b.start} min`);
    }
  }
});

test('the same school subject is never scheduled twice in a row', () => {
  for (const day of week()) {
    const order = day.blocks.filter(b => b.type === 'study').map(b => b.subjectId);
    for (let i = 1; i < order.length; i++) assert.notEqual(order[i], order[i - 1], `${day.key}: ${order.join(' > ')}`);
  }
});

test('Saturday night sleep ends at the Sunday wake time, not the school wake time', () => {
  const saturday = week()[5];
  const sleep = saturday.blocks.find(b => b.type === 'sleep');
  assert.equal(S.fmt(sleep.end), '09:00');
  assert.equal(S.sleepAfter(SATURDAY, settings()), 7 * 60);
});

test('Sunday is a recovery day: in bed by 23:30 with 7h before Monday school', () => {
  const s = settings();
  const sunday = week(s)[6];
  const sleep = sunday.blocks.find(b => b.type === 'sleep');
  assert.equal(S.fmt(sleep.start), '23:30');
  assert.equal(S.fmt(sleep.end), '06:30');
  assert.ok(S.sleepAfter(SUNDAY, s) >= 7 * 60);
});

test('Sunday still covers every subject (recovery, not skipping)', () => {
  const sunday = week()[6];
  const ids = new Set(sunday.blocks.filter(b => b.type === 'study').map(b => b.subjectId));
  for (const id of ['js', 'react', 'jpd113', 'jpd123', 'mae101']) assert.ok(ids.has(id), `${id} missing on Sunday`);
  const minutes = sunday.blocks.filter(b => b.type === 'study').reduce((a, b) => a + b.end - b.start, 0);
  assert.ok(minutes >= 6 * 60, `Sunday study is only ${minutes} min`);
});

test('moving Sunday bedtime earlier clamps the template instead of overlapping sleep', () => {
  const s = settings();
  s.restDay = Object.assign({}, s.restDay, { bed: '22:00' });
  const sunday = S.buildWeek(MONDAY, s)[6];
  const sleep = sunday.blocks.find(b => b.type === 'sleep');
  for (const b of sunday.blocks) if (b !== sleep) assert.ok(b.end <= sleep.start, `${b.type} runs past bedtime`);
});

test('an upcoming exam gives that subject more time', () => {
  const base = studyMinutesBySubject(week());
  const withExam = studyMinutesBySubject(week(settings({
    subjects: S.cloneDefaults().subjects.map(x => x.id === 'mae101' ? Object.assign({}, x, { exam: '2026-12-05' }) : x),
  })));
  assert.ok(withExam.mae101 > base.mae101, `${withExam.mae101} should exceed ${base.mae101}`);
  assert.equal(withExam.js, base.js); // video blocks are fixed and unaffected
});

test('a video course that does not fit is reported, not silently cut', () => {
  const s = settings({ eveningEnd: '21:00' }); // only 2h in the evening: room for one video block
  const monday = S.buildWeek(MONDAY, s)[0];
  assert.deepEqual(monday.unplaced, ['ReactJS']);
});

test('days before the start date are empty', () => {
  const days = S.buildWeek(MONDAY, settings({ startDate: '2026-12-02' }));
  assert.equal(days[0].beforeStart, true);
  assert.equal(days[0].blocks.length, 0);
  assert.equal(days[2].beforeStart, false);
});

test('block ids are unique within a week', () => {
  const ids = week().flatMap(d => d.blocks.map(b => b.id));
  assert.equal(new Set(ids).size, ids.length);
});

test('study ids survive shifting the evening by 30 minutes', () => {
  const before = week()[0].blocks.filter(b => b.type === 'study').map(b => b.id);
  const after = S.buildWeek(MONDAY, settings({ eveningStart: '19:30', eveningEnd: '02:30' }))[0]
    .blocks.filter(b => b.type === 'study').map(b => b.id);
  assert.deepEqual(after, before);
});

test('time helpers handle past-midnight values', () => {
  assert.equal(S.fmt(1560), '02:00');
  assert.equal(S.toMin('07:30'), 450);
  assert.equal(S.dateKey(S.startOfWeek(SUNDAY)), '2026-11-30');
});
