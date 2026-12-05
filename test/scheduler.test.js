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

test('school days have exactly one unsplit 120-minute video block', () => {
  for (const day of week().filter(d => d.isSchool)) {
    const videos = day.blocks.filter(b => b.continuous);
    assert.equal(videos.length, 1, `${day.key}: expected 1 video block, got ${videos.length}`);
    assert.equal(videos[0].end - videos[0].start, 120);
    assert.deepEqual(day.unplaced, []);
  }
});

test('video courses alternate day by day, starting with React on Monday', () => {
  const order = week().filter(d => d.isSchool).map(d => d.blocks.find(b => b.continuous).subjectId);
  assert.deepEqual(order, ['react', 'backend', 'react', 'backend', 'react', 'backend']);
});

test('alternation continues across weeks instead of restarting', () => {
  const nextMonday = S.buildWeek(S.addDays(MONDAY, 7), settings())[0];
  const saturday = week()[5];
  assert.notEqual(nextMonday.blocks.find(b => b.continuous).subjectId, saturday.blocks.find(b => b.continuous).subjectId);
});

test('the rest day takes both video courses', () => {
  const sunday = week()[6];
  const ids = sunday.blocks.filter(b => b.continuous).map(b => b.subjectId).sort();
  assert.deepEqual(ids, ['backend', 'react']);
});

test('both video courses get the same time over a week', () => {
  const t = studyMinutesBySubject(week());
  assert.equal(t.react, t.backend);
});

test('turning alternation off puts both videos on school days again', () => {
  const s = settings({ alternateVideos: false, eveningEnd: '02:00' });
  const monday = S.buildWeek(MONDAY, s)[0];
  assert.equal(monday.blocks.filter(b => b.continuous).length, 2);
});

test('ordinary school day: video 19:00-21:00, then one full hour per revision subject', () => {
  const monday = week()[0];
  const video = monday.blocks.find(b => b.continuous);
  assert.equal(S.fmt(video.start), '19:00');
  const revision = monday.blocks.filter(b => b.type === 'study' && !b.continuous);
  assert.deepEqual(revision.map(b => b.end - b.start), [60, 60, 60]);
  const sleep = monday.blocks.find(b => b.type === 'sleep');
  assert.equal(S.fmt(sleep.start), '00:35'); // the evening grows to fit, by the user's choice
});

test("'fit' mode keeps everything inside eveningEnd and gives 7h every night", () => {
  const s = settings({ revisionMode: 'fit' });
  const sleep = S.buildWeek(MONDAY, s)[0].blocks.find(b => b.type === 'sleep');
  assert.equal(S.fmt(sleep.start), '23:30');
  assert.ok(S.shortestSleep(s) >= 7 * 60, `shortest night is ${S.shortestSleep(s)} min`);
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
  assert.equal(S.fmt(sleep.end), '08:00');
  assert.equal(sleep.end - sleep.start, S.sleepAfter(SATURDAY, settings()));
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
  for (const id of ['react', 'backend', 'jpd113', 'jpd123', 'mae101']) assert.ok(ids.has(id), `${id} missing on Sunday`);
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
  assert.equal(withExam.react, base.react); // video blocks are fixed and unaffected
});

test('a video course that does not fit is reported, not silently cut', () => {
  const s = settings({ eveningEnd: '21:00', alternateVideos: false, revisionMode: 'fit' }); // 2h evening: room for one of two videos
  const monday = S.buildWeek(MONDAY, s)[0];
  assert.deepEqual(monday.unplaced, ['Backend']);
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
  const after = S.buildWeek(MONDAY, settings({ eveningStart: '19:30', eveningEnd: '00:00' }))[0]
    .blocks.filter(b => b.type === 'study').map(b => b.id);
  assert.deepEqual(after, before);
});

test('time helpers handle past-midnight values', () => {
  assert.equal(S.fmt(1560), '02:00');
  assert.equal(S.toMin('07:30'), 450);
  assert.equal(S.dateKey(S.startOfWeek(SUNDAY)), '2026-11-30');
});

// ---------- exams ----------
const EXAMS = [
  { id: 'wed', name: 'WED201c', parts: ['PE', 'FE'], date: '2026-12-06', start: '09:00', end: '12:12' },
  { id: 'wdu', name: 'WDU203c', parts: ['FE'], date: '2026-12-13', start: '07:30', end: '08:50' },
];
function examDays() {
  const s = settings({ exams: EXAMS });
  return [...S.buildWeek(MONDAY, s), ...S.buildWeek(S.addDays(MONDAY, 7), s)];
}
function prepTitles(day) { return day.blocks.filter(b => b.prep).map(b => b.title); }

test('PE practice replaces the video course until FE prep takes over', () => {
  const days = examDays();
  for (const day of days.slice(0, 4)) {
    assert.deepEqual(prepTitles(day), ['WED201c · Luyện đề PE'], day.key);
    assert.equal(day.blocks.filter(b => b.continuous && !b.prep).length, 0, `${day.key} still has a video`);
  }
});

test('FE: study two days before, light review (plus a short PE run) the day before', () => {
  const days = examDays();
  assert.deepEqual(prepTitles(days[4]), ['WED201c · Học bài FE']);
  assert.deepEqual(prepTitles(days[5]), ['WED201c · Ôn nhẹ FE', 'WED201c · Làm nhanh 1 đề PE']);
  assert.deepEqual(prepTitles(days[11]), ['WDU203c · Học bài FE']);
  assert.deepEqual(prepTitles(days[12]), ['WDU203c · Ôn nhẹ FE']);
  const light = days[5].blocks.find(b => b.title === 'WED201c · Ôn nhẹ FE');
  assert.equal(light.end - light.start, 60);
});

test('exam day: exam block at its time, no videos, light study only in the evening', () => {
  const day = examDays()[6];
  const exam = day.blocks.find(b => b.type === 'exam');
  assert.equal(exam.label, 'Thi PE + FE WED201c');
  assert.equal(S.fmt(exam.start), '09:00');
  assert.equal(S.fmt(exam.end), '12:12');
  assert.equal(day.blocks.filter(b => b.continuous).length, 0);
  const studies = day.blocks.filter(b => b.type === 'study');
  assert.ok(studies.length > 0 && studies.every(b => b.start >= 19 * 60), 'study only in the evening');
});

test('an early exam moves the wake-up time and the night before keeps at least 6.5h', () => {
  // Deliberate trade-off: the user wants a full hour per revision subject even on the eve
  // of an exam, which costs a few minutes of sleep (6h55 before a 07:30 exam).
  const s = settings({ exams: EXAMS });
  const sunday13 = new Date(2026, 11, 13);
  assert.equal(S.fmt(S.wakeOn(sunday13, s)), '06:30');
  assert.ok(S.sleepAfter(S.addDays(sunday13, -1), s) >= 6.5 * 60);
});

test('video courses resume after the exam and prep ends on exam day', () => {
  const days = examDays();
  assert.equal(days[7].blocks.filter(b => b.continuous && !b.prep).length, 1);
  assert.deepEqual(prepTitles(days[6]), []);
  assert.deepEqual(prepTitles(days[13]), []);
});

test('exam days keep blocks sorted and non-overlapping', () => {
  for (const day of examDays()) {
    for (let i = 1; i < day.blocks.length; i++) {
      assert.ok(day.blocks[i].start >= day.blocks[i - 1].end, `${day.key} overlap at ${S.fmt(day.blocks[i].start)}`);
    }
  }
});

test('exam-prep days still give every revision subject a full hour', () => {
  const days = examDays();
  for (const i of [0, 1, 2, 3, 4, 5, 11, 12]) {
    const revision = days[i].blocks.filter(b => b.type === 'study' && !b.continuous);
    assert.deepEqual(revision.map(b => b.end - b.start), [60, 60, 60], days[i].key);
  }
});

test('a 1-hour PE practice ends the evening at 23:35', () => {
  const s = settings({ exams: EXAMS, examPrep: Object.assign({}, S.DEFAULTS.examPrep, { peMin: 60 }) });
  const monday = S.buildWeek(MONDAY, s)[0];
  const pe = monday.blocks.find(b => b.prep);
  assert.equal(pe.end - pe.start, 60);
  assert.equal(S.fmt(monday.blocks.find(b => b.type === 'sleep').start), '23:35');
});

test('ordinary days between the two exams go back to full-hour revision', () => {
  const day = examDays()[7]; // Monday 7/12
  const revision = day.blocks.filter(b => b.type === 'study' && !b.continuous);
  assert.deepEqual(revision.map(b => b.end - b.start), [60, 60, 60]);
});

test('a one-day override changes only that date (evening from 18:00 today, 19:00 on other days)', () => {
  const s = Object.assign(S.cloneDefaults(), { startDate: '2026-11-30', eveningStart: '19:00', dayOverrides: { '2026-11-30': { eveningStart: '18:00' } } });
  const week = S.buildWeek(S.parseDate('2026-11-30'), s);
  const firstStudy = key => week.find(d => d.key === key).blocks.filter(b => b.type === 'study')[0].start;
  assert.equal(firstStudy('2026-11-30'), S.toMin('18:00'));
  assert.equal(firstStudy('2026-12-01'), S.toMin('19:00'));
});

test('catchUp: a missed day is studied first on the catch-up evening, then that day', () => {
  const base = settings({ startDate: '2026-11-30' });
  const plain = week(base);
  const missed = plain.find(d => d.key === '2026-12-01');
  const today = plain.find(d => d.key === '2026-12-02');
  const s = settings({ startDate: '2026-11-30', dayOverrides: { '2026-12-02': { eveningStart: '18:00', catchUp: '2026-12-01' } } });
  const days = week(s);
  const d2 = days.find(d => d.key === '2026-12-02');
  const d1 = days.find(d => d.key === '2026-12-01');
  const studies = d2.blocks.filter(b => b.type === 'study');
  const missedIds = missed.blocks.filter(b => b.type === 'study').map(b => b.id);
  const ownIds = today.blocks.filter(b => b.type === 'study').map(b => b.id);
  // same sessions, same order: the missed day's first, then the day's own
  assert.deepEqual(studies.map(b => b.id), missedIds.concat(ownIds));
  assert.equal(S.fmt(studies[0].start), '18:00');
  assert.ok(studies.slice(0, missedIds.length).every(b => b.catchUpFrom === '2026-12-01'));
  // nothing overlaps, sleep comes last
  const sorted = d2.blocks.slice().sort((a, b) => a.start - b.start);
  for (let i = 1; i < sorted.length; i++) assert.ok(sorted[i].start >= sorted[i - 1].end, 'overlap at ' + S.fmt(sorted[i].start));
  assert.equal(sorted[sorted.length - 1].type, 'sleep');
  // the missed day keeps its sessions (its lesson plan stays) but says where they went
  assert.ok(d1.blocks.filter(b => b.type === 'study').every(b => b.movedTo === '2026-12-02'));
  // other days are untouched
  assert.deepEqual(days.find(d => d.key === '2026-12-03').blocks.map(b => b.id), plain.find(d => d.key === '2026-12-03').blocks.map(b => b.id));
});

test('cram: a crash course is laid out from its start time and cuts what was there', () => {
  const s = settings({ startDate: '2026-11-30', dayOverrides: { '2026-12-05': { cram: { start: '11:15', items: [
    { subjectId: 'jpd113', lesson: 'Bài 3', minutes: 120 }, { subjectId: 'jpd123', lesson: 'Bài 4', minutes: 150 }] } } } });
  const day = week(s).find(d => d.key === '2026-12-05');
  const cram = day.blocks.filter(b => b.cram);
  assert.equal(S.fmt(cram[0].start), '11:15');
  assert.equal(cram.filter(b => b.subjectId === 'jpd113').reduce((a, b) => a + b.end - b.start, 0), 120);
  assert.equal(cram.filter(b => b.subjectId === 'jpd123').reduce((a, b) => a + b.end - b.start, 0), 150);
  assert.ok(cram.every(b => b.cram === 'lesson:Bài 3' || b.cram === 'lesson:Bài 4'));
  const sorted = day.blocks.slice().sort((a, b) => a.start - b.start);
  for (let i = 1; i < sorted.length; i++) assert.ok(sorted[i].start >= sorted[i - 1].end, 'overlap at ' + S.fmt(sorted[i].start));
  const school = day.blocks.find(b => b.type === 'school');
  if (school) assert.equal(S.fmt(school.end), '11:15');
  assert.equal(new Set(day.blocks.map(b => b.id)).size, day.blocks.length, 'unique ids');
});
