const { test } = require('node:test');
const assert = require('node:assert/strict');
const P = require('../src/core/planner.js');

function dates(from, count) {
  const out = [];
  const d = new Date(from + 'T00:00:00');
  for (let i = 0; i < count; i++) {
    out.push(d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'));
    d.setDate(d.getDate() + 1);
  }
  return out;
}
const CHAPTERS = [
  { title: 'Ch1 Functions', size: 36 },
  { title: 'Ch2 Limits', size: 55 },
  { title: 'Ch3 Derivatives', size: 105 },
  { title: 'Ch4 Applications', size: 50 },
  { title: 'Ch5 Integrals', size: 65 },
];

test('every session date before the exam gets exactly one goal', () => {
  const ds = dates('2026-11-30', 22);
  const r = P.plan({ units: CHAPTERS, dates: ds, examDate: '2026-12-22' });
  assert.deepEqual(Object.keys(r.goals).sort(), ds);
});

test('phases: learn, review, mock, then the eve is last and light', () => {
  const ds = dates('2026-11-30', 22);
  const r = P.plan({ units: CHAPTERS, dates: ds, examDate: '2026-12-22' });
  assert.deepEqual(r.phases, { learn: 15, review: 4, mock: 2, eve: 1 });
  assert.match(r.goals['2026-12-21'], /Trước thi/);
  assert.match(r.goals['2026-12-19'], /Đề thử/);
  assert.match(r.goals['2026-12-20'], /Chữa đề/);
  assert.match(r.goals['2026-12-15'], /Ôn lần 2/);
});

test('learning follows the unit order and covers every unit', () => {
  const r = P.plan({ units: CHAPTERS, dates: dates('2026-11-30', 22), examDate: '2026-12-22' });
  const learnTexts = Object.keys(r.goals).sort().map(d => r.goals[d]).filter(t => t.startsWith('Học: '));
  let last = -1;
  for (const ch of CHAPTERS) {
    const first = learnTexts.findIndex(t => t.includes(ch.title));
    assert.ok(first >= 0, ch.title + ' never scheduled');
    assert.ok(first >= last, ch.title + ' scheduled out of order');
    last = first;
  }
});

test('a big chapter is split into parts proportional to its size', () => {
  const r = P.plan({ units: CHAPTERS, dates: dates('2026-11-30', 22), examDate: '2026-12-22' });
  const derivDays = Object.values(r.goals).filter(t => t.startsWith('Học: ') && t.includes('Ch3 Derivatives'));
  const functionDays = Object.values(r.goals).filter(t => t.startsWith('Học: ') && t.includes('Ch1 Functions'));
  assert.ok(derivDays.length > functionDays.length, `${derivDays.length} vs ${functionDays.length}`);
});

test('learn days include spaced recall of earlier units', () => {
  const r = P.plan({ units: CHAPTERS, dates: dates('2026-11-30', 22), examDate: '2026-12-22' });
  const learn = Object.keys(r.goals).sort().map(d => r.goals[d]).filter(t => t.startsWith('Học: '));
  assert.doesNotMatch(learn[0], /Nhắc lại/); // nothing to recall on day one
  assert.ok(learn.some(t => /(buổi trước)/.test(t)), 'no 1-back recall');
  assert.ok(learn.some(t => /3 buổi trước/.test(t)), 'no 3-back recall');
  assert.ok(learn.filter(t => t.includes('Nhắc lại')).length >= learn.length / 2, 'recall too rare');
});

test('no learn day is left empty when units are few', () => {
  const r = P.plan({ units: [{ title: 'Bài 1', size: 1 }, { title: 'Bài 2', size: 1 }], dates: dates('2026-12-01', 10), examDate: '2026-12-11' });
  for (const t of Object.values(r.goals)) assert.ok(t.length > 5);
  assert.ok(Object.values(r.goals).filter(t => t.includes('Bài 1')).length >= 1);
});

test('many small units are packed several per day with a warning', () => {
  const units = Array.from({ length: 40 }, (_, i) => ({ title: 'Mục ' + (i + 1), size: 1 }));
  const r = P.plan({ units, dates: dates('2026-12-01', 6), examDate: '2026-12-07' });
  assert.ok(r.warnings.some(w => w.includes('Nội dung nhiều')));
  assert.match(Object.values(r.goals)[0], /mục nữa/);
});

test('sessions on or after the exam date are ignored', () => {
  const r = P.plan({ units: CHAPTERS, dates: dates('2026-12-18', 8), examDate: '2026-12-22' });
  assert.deepEqual(Object.keys(r.goals).sort(), ['2026-12-18', '2026-12-19', '2026-12-20', '2026-12-21']);
});

test('without an exam: no mock or eve phase', () => {
  const r = P.plan({ units: CHAPTERS, dates: dates('2026-12-01', 10), examDate: '' });
  assert.equal(r.phases.mock, 0);
  assert.equal(r.phases.eve, 0);
  assert.equal(Object.keys(r.goals).length, 10);
});

test('very few sessions still teach every unit before anything else', () => {
  const r = P.plan({ units: CHAPTERS, dates: dates('2026-12-19', 3), examDate: '2026-12-22' });
  const all = Object.values(r.goals).join(' | ');
  for (const ch of CHAPTERS) assert.ok(all.includes(ch.title), ch.title + ' missing');
  assert.match(r.goals['2026-12-21'], /Trước thi/);
});

test('empty input reports why instead of failing', () => {
  assert.ok(P.plan({ units: [], dates: dates('2026-12-01', 3) }).warnings.length);
  assert.ok(P.plan({ units: CHAPTERS, dates: [], examDate: '2026-12-01' }).warnings.length);
});

// Regressions found by reading a generated MAE101 plan.
test('no learn day is empty and no day carries two parts of the same unit while another is idle', () => {
  const r = P.plan({ units: CHAPTERS, dates: dates('2026-11-30', 22), examDate: '2026-12-22' });
  const learn = Object.keys(r.goals).sort().map(d => r.goals[d]).slice(0, r.phases.learn);
  for (const t of learn) assert.match(t, /^Học: /, 'empty learn day: ' + t);
});

test('recall never repeats a unit that is being studied the same day', () => {
  const r = P.plan({ units: CHAPTERS, dates: dates('2026-11-30', 22), examDate: '2026-12-22' });
  for (const t of Object.values(r.goals)) {
    const m = t.match(/^Học: (.*?)(?: · Nhắc lại 10′: (.*))?$/);
    if (!m || !m[2]) continue;
    for (const ch of CHAPTERS) {
      if (m[1].includes(ch.title)) assert.ok(!m[2].includes(ch.title), 'recall repeats ' + ch.title + ' in: ' + t);
    }
  }
});

test('review days are balanced by size, not by unit count', () => {
  const r = P.plan({ units: CHAPTERS, dates: dates('2026-11-30', 22), examDate: '2026-12-22' });
  const review = Object.values(r.goals).filter(t => t.startsWith('Ôn lần 2'));
  const loads = review.map(t => CHAPTERS.filter(c => t.includes(c.title)).reduce((a, c) => a + c.size, 0));
  assert.ok(!review.some(t => t.includes('Ch4 Applications') && t.includes('Ch5 Integrals')), 'two big chapters crammed together');
  assert.ok(Math.max(...loads) <= 2 * (311 / review.length), 'unbalanced review: ' + loads.join('/'));
});

test('tagFromText finds the lesson or chapter a goal is about', () => {
  assert.equal(P.tagFromText('Bài 7 · Thể て động từ 21–40'), 'Bài 7');
  assert.equal(P.tagFromText('Học: Ch3 Derivatives (phần 2/5)'), 'Ch3');
  assert.equal(P.tagFromText('Ch5 §4–5: tích phân suy rộng'), 'Ch5');
  assert.equal(P.tagFromText('Đề thử bấm giờ toàn bộ nội dung'), '');
});

test('recall and review use short unit names, never cut mid-word', () => {
  const units = [
    { title: 'Bài 1 · Tên, nước, nghề (31 từ) + N1はN2です / ではありません / か', size: 37 },
    { title: 'Bài 2 · Mua sắm (15 từ) + これ/それ/あれ, いくら', size: 24 },
    { title: 'Bài 3 · Giờ giấc (18 từ) + ～時～分', size: 24 },
  ];
  const r = P.plan({ units, dates: dates('2026-12-01', 12), examDate: '2026-12-13' });
  const texts = Object.values(r.goals);
  assert.ok(texts.some(t => t.includes('Nhắc lại 10′: Bài 1 · Tên, nước, nghề (buổi trước)')), texts.join('\n'));
  assert.ok(texts.some(t => /^Ôn lần 2.*Bài 1 · Tên, nước, nghề/.test(t)));
  for (const t of texts.filter(x => !x.startsWith('Học: '))) assert.ok(!t.includes('…'), 'truncated: ' + t);
});
