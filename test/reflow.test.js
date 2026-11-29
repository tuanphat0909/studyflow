const { test } = require('node:test');
const assert = require('node:assert/strict');
const R = require('../src/core/reflow.js');

const goals = {
  '2026-12-01': 'Học: Bài 1',
  '2026-12-02': 'Học: Bài 2 · Nhắc lại 10′: Bài 1 (buổi trước)',
  '2026-12-03': 'Học: Bài 3',
  '2026-12-04': 'Học: Bài 4',
  '2026-12-05': 'Ôn lần 2, tự kiểm tra (che đáp án): Bài 1, Bài 2',
  '2026-12-06': 'Ôn lần 2, tự kiểm tra (che đáp án): Bài 3, Bài 4',
  '2026-12-07': 'Đề thử bấm giờ toàn bộ nội dung',
  '2026-12-08': 'Trước thi: đọc lại trang lỗi sai và tóm tắt. Không học bài mới, ngủ đủ',
};
const future = ['2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06', '2026-12-07', '2026-12-08'];

test('a missed lesson moves to the next session and the rest shift back', () => {
  const r = R.reflow({ goals, missedDates: ['2026-12-02'], futureDates: future });
  assert.match(r.goals['2026-12-03'], /^Học: Bài 2/);
  assert.equal(r.goals['2026-12-04'], 'Học: Bài 3');
  assert.match(r.goals['2026-12-05'], /^Học: Bài 4/);
  assert.equal(r.cleared.length, 1);
  assert.deepEqual(r.cleared, ['2026-12-02']);
});

test('mock exam and exam-eve sessions never move', () => {
  const r = R.reflow({ goals, missedDates: ['2026-12-02'], futureDates: future });
  assert.equal(r.goals['2026-12-07'], goals['2026-12-07']);
  assert.equal(r.goals['2026-12-08'], goals['2026-12-08']);
});

test('when time runs out, review sessions are merged before any new lesson', () => {
  const r = R.reflow({ goals, missedDates: ['2026-12-02'], futureDates: future });
  const texts = future.map(d => r.goals[d]);
  assert.ok(texts.some(t => /Ôn lần 2 \(gộp\).*Bài 1.*Bài 4/.test(t)), texts.join('\n'));
  assert.ok(texts.filter(t => t.startsWith('Học: ')).every(t => !t.includes(' + ')), 'a lesson was merged: ' + texts.join('\n'));
  assert.ok(r.warnings.length === 0);
});

test('if even merging reviews is not enough, lessons are doubled up with a warning', () => {
  const r = R.reflow({ goals, missedDates: ['2026-12-01', '2026-12-02'], futureDates: ['2026-12-03', '2026-12-04', '2026-12-07', '2026-12-08'] });
  const free = ['2026-12-03', '2026-12-04'].map(d => r.goals[d]);
  const all = free.join(' | ');
  for (const lesson of ['Bài 1', 'Bài 2', 'Bài 3', 'Bài 4']) assert.ok(all.includes(lesson), lesson + ' lost: ' + all);
  assert.ok(r.warnings.some(w => w.includes('dồn')));
});

test('recall hints are dropped from merged lessons so the text stays readable', () => {
  const r = R.reflow({ goals, missedDates: ['2026-12-01', '2026-12-02'], futureDates: ['2026-12-03', '2026-12-04', '2026-12-08'] });
  const merged = Object.values(r.goals).find(t => t.includes(' + '));
  assert.ok(merged && !merged.includes('Nhắc lại'), merged);
});

test('nothing missed: goals are unchanged', () => {
  const r = R.reflow({ goals, missedDates: [], futureDates: future });
  for (const d of future) assert.equal(r.goals[d], goals[d]);
  assert.deepEqual(r.cleared, []);
});

test('missed exam-day light goals are just dropped, not carried', () => {
  const g = Object.assign({}, goals, { '2026-12-02': 'Ngày thi WED, học nhẹ: lật thẻ ghi nhớ' });
  const r = R.reflow({ goals: g, missedDates: ['2026-12-02'], futureDates: future });
  assert.equal(r.goals['2026-12-03'], 'Học: Bài 3');
});

test('free future sessions without a goal absorb missed work first', () => {
  const g = { '2026-12-01': 'Học: Bài 1', '2026-12-03': 'Học: Bài 2' };
  const r = R.reflow({ goals: g, missedDates: ['2026-12-01'], futureDates: ['2026-12-02', '2026-12-03', '2026-12-04'] });
  assert.equal(r.goals['2026-12-02'], 'Học: Bài 1');
  assert.equal(r.goals['2026-12-03'], 'Học: Bài 2');
});

test('missed sessions with nowhere to go are reported, not silently lost', () => {
  const r = R.reflow({ goals, missedDates: ['2026-12-02'], futureDates: ['2026-12-08'] });
  assert.ok(r.warnings.some(w => w.includes('Không còn buổi')));
});

test('exam-day goals in the future stay on their day while lessons shift around them', () => {
  const g = Object.assign({}, goals, { '2026-12-04': 'Ngày thi WED, học nhẹ: lật thẻ ghi nhớ' });
  const r = R.reflow({ goals: g, missedDates: ['2026-12-02'], futureDates: future });
  assert.equal(r.goals['2026-12-04'], 'Ngày thi WED, học nhẹ: lật thẻ ghi nhớ');
  assert.match(r.goals['2026-12-03'], /^Học: Bài 2/);
  assert.match(r.goals['2026-12-05'], /Bài 3/);
});
