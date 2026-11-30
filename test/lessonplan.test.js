const { test } = require('node:test');
const assert = require('node:assert/strict');
const LP = require('../src/core/lessonplan.js');

const dates = (from, n) => Array.from({ length: n }, (_, i) => { const d = new Date(from); d.setDate(d.getDate() + i); return d.toISOString().slice(0, 10); });
const cards = [
  ...Array.from({ length: 20 }, (_, i) => ({ id: 'a' + i, tags: ['Bài 1', 'x'] })),
  ...Array.from({ length: 5 }, (_, i) => ({ id: 'k' + i, tags: ['Bài 1', 'Kanji'] })),
];
const curriculum = { type: 'language', items: [
  { id: 'v', kind: 'vocab', lesson: 'Bài 1', fromPack: { tag: 'Bài 1' } },
  { id: 'k', kind: 'kanji', lesson: 'Bài 1', fromPack: { tag: 'Bài 1', only: 'Kanji' } },
  { id: 'g1', kind: 'grammar', lesson: 'Bài 1' }, { id: 'g2', kind: 'grammar', lesson: 'Bài 1' },
] };

test('fromPack splits words and kanji of a lesson', () => {
  const items = LP.resolveItems(curriculum, cards);
  assert.equal(items[0].cardIds.length, 20);
  assert.deepEqual(items[1].cardIds, ['k0', 'k1', 'k2', 'k3', 'k4']);
});

test('phases: content, review, mock, correction, eve; other exams\' days are light', () => {
  const ds = dates('2026-11-30T12:00:00Z', 16);
  const plan = LP.build({ curriculum, cards, dates: ds, lightDays: ['2026-12-06'] });
  assert.equal(plan['2026-12-06'].phase, 'light');
  const last = ds.slice(-3).map(d => plan[d].phase);
  assert.deepEqual(last, ['mock', 'correction', 'eve']);
  assert.equal(plan[ds[ds.length - 5]].phase, 'review');
  assert.equal(plan[ds[0]].phase, 'learn');
});

test('PE curricula pin each exam set to its own day', () => {
  const plan = LP.build({ curriculum: { type: 'pe', items: [{ id: 'de20', day: '2026-11-30' }] }, cards: [], dates: [] });
  assert.deepEqual(plan['2026-11-30'].parts, [{ kind: 'pe', ref: 'de20' }]);
});

test('labels read like a teacher\'s plan', () => {
  const plan = LP.build({ curriculum, cards, dates: dates('2026-11-30T12:00:00Z', 16), lightDays: [] });
  const labels = Object.keys(plan).filter(k => !k.startsWith('__')).map(k => LP.label(plan[k], id => ({ g1: 'N1はN2です' }[id] || id)));
  assert.match(LP.label(plan['2026-11-30'], id => ({ g1: 'N1はN2です' }[id] || id)), /N1はN2です/);
  assert.ok(labels.some(l => /\d+ từ mới/.test(l)), 'word days read "N từ mới"');
});

test('endKey: studyUntil ends the plan after that day, never later than the exam', () => {

  assert.equal(LP.endKey('2026-12-22', '2026-12-20'), '2026-12-21');
  assert.equal(LP.endKey('2026-12-22', ''), '2026-12-22');
  assert.equal(LP.endKey('2026-12-15', '2026-12-20'), '2026-12-15');
  assert.equal(LP.endKey('2027-01-10', '2026-12-31'), '2027-01-01');
});
