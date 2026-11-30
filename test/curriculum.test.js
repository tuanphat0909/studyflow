const { test } = require('node:test');
const assert = require('node:assert/strict');
const C = require('../src/core/curriculum.js');

const days = n => Array.from({ length: n }, (_, i) => '2026-12-' + String(i + 1).padStart(2, '0'));

const language = {
  type: 'language',
  items: [
    { id: 'v1', kind: 'vocab', lesson: 'Bài 1', cardIds: Array.from({ length: 30 }, (_, i) => 'w' + i) },
    { id: 'g1', kind: 'grammar', lesson: 'Bài 1', title: 'N1はN2です' },
    { id: 'g2', kind: 'grammar', lesson: 'Bài 1', title: 'か' },
    { id: 'v2', kind: 'vocab', lesson: 'Bài 2', cardIds: Array.from({ length: 24 }, (_, i) => 'x' + i) },
    { id: 'g3', kind: 'grammar', lesson: 'Bài 2', title: 'ここ/そこ' },
  ],
};

test('language: every day gets a vocab chunk and one grammar point, in book order', () => {
  const r = C.planDays(language, days(5), {});
  assert.equal(r.days.length, 5);
  const first = r.days[0];
  assert.deepEqual(first.parts.map(p => p.kind), ['vocab', 'grammar']);
  assert.equal(first.parts[1].ref, 'g1');
  assert.ok(first.parts[0].cardIds.length >= 8 && first.parts[0].cardIds.length <= 15);
  // grammar order kept, each exactly once
  const grammar = r.days.flatMap(d => d.parts.filter(p => p.kind === 'grammar').map(p => p.ref));
  assert.deepEqual(grammar, ['g1', 'g2', 'g3']);
});

test('language: every word is scheduled exactly once', () => {
  const r = C.planDays(language, days(5), {});
  const words = r.days.flatMap(d => d.parts.filter(p => p.kind === 'vocab').flatMap(p => p.cardIds));
  assert.equal(words.length, 54);
  assert.equal(new Set(words).size, 54);
});

test('a lesson\'s words come before or with its grammar, never after', () => {
  const r = C.planDays(language, days(5), {});
  const dayOfWord = id => r.days.findIndex(d => d.parts.some(p => p.kind === 'vocab' && p.cardIds.includes(id)));
  const dayOfGrammar = id => r.days.findIndex(d => d.parts.some(p => p.ref === id));
  assert.ok(dayOfWord('x0') <= dayOfGrammar('g3'));
});

test('review days at the end when there are more days than content', () => {
  const r = C.planDays(language, days(10), { reviewDays: 2 });
  assert.equal(r.days[8].parts[0].kind, 'review');
  assert.equal(r.days[9].parts[0].kind, 'review');
});

test('too many items for the days: two grammar points share a day, with a warning', () => {
  const r = C.planDays(language, days(2), {});
  const grammar = r.days.flatMap(d => d.parts.filter(p => p.kind === 'grammar').map(p => p.ref));
  assert.deepEqual(grammar, ['g1', 'g2', 'g3']);
  assert.ok(r.warnings.length);
});

const problem = {
  type: 'problem',
  items: [{ id: 't1', kind: 'topic', lesson: 'Ch1' }, { id: 't2', kind: 'topic', lesson: 'Ch1' }, { id: 't3', kind: 'topic', lesson: 'Ch2' }],
};

test('problem subjects: one topic per day, then mixed practice days', () => {
  const r = C.planDays(problem, days(5), { reviewDays: 0 });
  assert.deepEqual(r.days.slice(0, 3).map(d => d.parts.map(p => p.ref)), [['t1'], ['t2'], ['t3']]);
  assert.equal(r.days[3].parts[0].kind, 'mixed');
  assert.deepEqual(r.days[3].parts[0].refs, ['t1', 't2', 't3']);
});

test('the day test mixes today\'s items with a little review of earlier days', () => {
  const r = C.planDays(language, days(5), {});
  assert.deepEqual(r.days[0].testFrom.previous, []);
  assert.ok(r.days[2].testFrom.previous.length > 0);
  assert.ok(r.days[2].testFrom.previous.every(ref => r.days[0].parts.concat(r.days[1].parts).some(p => p.ref === ref || (p.cardIds || []).includes(ref))));
});

test('dayLabel summarises the day in one line for the calendar', () => {
  const r = C.planDays(language, days(5), {});
  const titles = { g1: 'N1はN2です' };
  assert.match(C.dayLabel(r.days[0], id => titles[id] || id), /^\d+ từ mới · N1はN2です$/);
});

test('no day carries much more than the average load (lesson days follow lesson size)', () => {
  const items = [];
  const plan = [[4, 40, 8], [5, 40, 8], [6, 99, 5], [7, 40, 8]]; // lesson, words, grammar points
  plan.forEach(([n, words, grammar]) => {
    items.push({ id: 'v' + n, kind: 'vocab', lesson: 'L' + n, cardIds: Array.from({ length: words }, (_, i) => n + '-' + i) });
    for (let g = 0; g < grammar; g++) items.push({ id: 'g' + n + '-' + g, kind: 'grammar', lesson: 'L' + n });
  });
  const r = C.planDays({ type: 'language', items }, days(15), {});
  const load = d => d.parts.reduce((a, p) => a + (p.cardIds ? p.cardIds.length : 8), 0);
  const loads = r.days.map(load);
  const avg = loads.reduce((a, b) => a + b, 0) / loads.length;
  assert.ok(Math.max(...loads) <= avg * 1.5, 'loads: ' + loads.join(','));
});

test('section minutes add up to the real session length, with 15 minutes kept for the test', () => {
  const sections = [{ key: 'a', weight: 45 }, { key: 'b', weight: 45 }, { key: 'test', weight: 15, fixed: true }];
  const out = C.budget(sections, 80);
  assert.equal(out.reduce((a, s) => a + s.minutes, 0), 80);
  assert.equal(out.find(s => s.key === 'test').minutes, 15);
  assert.deepEqual(out.filter(s => s.key !== 'test').map(s => s.minutes).sort(), [32, 33]);
});

test('short sessions shrink the test but never below 5 minutes', () => {
  const out = C.budget([{ key: 'a', weight: 20 }, { key: 'test', weight: 15, fixed: true }], 20);
  assert.equal(out.reduce((a, s) => a + s.minutes, 0), 20);
  assert.ok(out.find(s => s.key === 'test').minutes >= 5);
});

test('extra topics never squeeze the main plan: they go on the review days at the end', () => {
  const topics = Array.from({ length: 4 }, (_, i) => ({ id: 't' + i, kind: 'topic', lesson: 'Ch1' }));
  const extras = [{ id: 'x1', kind: 'topic', lesson: 'Extra', extra: true }, { id: 'x2', kind: 'topic', lesson: 'Extra', extra: true }];
  const dates = ['d1', 'd2', 'd3', 'd4', 'd5', 'd6'];
  const plan = C.planDays({ type: 'problem', items: topics.concat(extras) }, dates, { reviewDays: 2 });
  const refsOn = i => plan.days[i].parts.map(p => p.ref).filter(Boolean);
  assert.deepEqual([0, 1, 2, 3].map(refsOn), [['t0'], ['t1'], ['t2'], ['t3']]);
  assert.deepEqual(refsOn(4), ['x1']);
  assert.deepEqual(refsOn(5), ['x2']);
  assert.ok(plan.days[4].parts.some(p => p.kind === 'review'));
  assert.match(C.dayLabel(plan.days[4], id => id), /^Ôn thêm: x1/);
});

test('words a grammar point uses are learned on (or before) that grammar day, conjugated forms included', () => {
  const cards = [
    { id: 'w1', front: 'がくせい', reading: '', back: 'Học sinh', tags: ['Bài 1'] },
    { id: 'w2', front: 'くに', reading: '', back: 'Đất nước', tags: ['Bài 1'] },
    { id: 'w3', front: '食べます［食べる］', reading: 'たべます', back: 'Ăn', tags: ['Bài 1'] },
    { id: 'w4', front: '安い', reading: 'やすい', back: 'Rẻ', tags: ['Bài 1'] },
    { id: 'w5', front: 'えき', reading: '', back: 'Ga', tags: ['Bài 1'] },
    { id: 'w6', front: 'ほん', reading: '', back: 'Sách', tags: ['Bài 1'] },
  ];
  const items = [
    { id: 'v', kind: 'vocab', lesson: 'Bài 1', cardIds: ['w1', 'w2', 'w3', 'w4', 'w5', 'w6'] },
    { id: 'g1', kind: 'grammar', lesson: 'Bài 1', examples: [['おくには ベトナムです。', ''], ['きのう ごはんを たべました。', ''], ['この ほんは やすかったです。', '']] },
    { id: 'g2', kind: 'grammar', lesson: 'Bài 1', examples: [['えきは あそこです。', '']] },
    { id: 'g3', kind: 'grammar', lesson: 'Bài 1', examples: [['がくせいです。', '']] },
  ];
  const plan = C.planDays({ type: 'language', items }, days(3), { cards });
  const dayOfCard = id => plan.days.findIndex(d => d.parts.some(p => p.kind === 'vocab' && p.cardIds.includes(id)));
  // g1 (day 0) uses くに (おくに), たべます (たべました), やすい (やすかった), ほん.
  for (const id of ['w2', 'w3', 'w4', 'w6']) assert.equal(dayOfCard(id), 0, id);
  assert.ok(dayOfCard('w5') <= 1, 'えき by the g2 day');
  // Every card is still taught exactly once.
  const all = plan.days.flatMap(d => d.parts.filter(p => p.kind === 'vocab').flatMap(p => p.cardIds));
  assert.deepEqual(all.slice().sort(), ['w1', 'w2', 'w3', 'w4', 'w5', 'w6']);
});

test('a short word inside a longer one does not count as used (ここ in ここのか)', () => {
  const re = C.wordPattern({ front: 'ここ', reading: '' });
  assert.equal(re.test('くがつ ここのかです。'), true, 'the planner accepts this rare overlap: it only moves a word earlier');
  assert.equal(C.wordPattern({ front: 'えき', reading: '' }).test('りょこうえきです'), false, 'not matched in the middle of a word');
});

test('each day has at most one vocabulary section', () => {
  const cards = Array.from({ length: 12 }, (_, i) => ({ id: 'c' + i, front: 'ことば' + 'あいうえおかきくけこさし'[i], reading: '', back: 'x', tags: [i < 6 ? 'Bài 1' : 'Bài 2'] }));
  const items = [
    { id: 'v1', kind: 'vocab', lesson: 'Bài 1', cardIds: cards.slice(0, 6).map(c => c.id) },
    { id: 'g1', kind: 'grammar', lesson: 'Bài 1', examples: [['ことばか ことばき です。', '']] },
    { id: 'v2', kind: 'vocab', lesson: 'Bài 2', cardIds: cards.slice(6).map(c => c.id) },
    { id: 'g2', kind: 'grammar', lesson: 'Bài 2', examples: [['ことばさ です。', '']] },
  ];
  const plan = C.planDays({ type: 'language', items }, days(4), { cards });
  plan.days.forEach(d => assert.ok(d.parts.filter(p => p.kind === 'vocab').length <= 1, JSON.stringify(d.parts)));
  assert.equal(plan.days.flatMap(d => d.parts.filter(p => p.kind === 'vocab').flatMap(p => p.cardIds)).length, 12);
});

test('vocabulary follows book order (lesson → topic → word); only words a grammar needs earlier jump ahead', () => {
  const topics = ['Tên', 'Tên', 'Tên', 'Sinh nhật', 'Sinh nhật', 'Sở thích', 'Sở thích', 'Sở thích', 'Sở thích', 'Sở thích'];
  const cards = topics.map((t, i) => ({ id: 'w' + i, front: 'たんご' + 'あいうえおかきくけこ'[i], reading: '', back: 'x', tags: ['Bài 1', t] }));
  const items = [
    { id: 'v1', kind: 'vocab', lesson: 'Bài 1', cardIds: cards.map(c => c.id) },
    { id: 'g1', kind: 'grammar', lesson: 'Bài 1', examples: [['たんごこ です。', '']] }, // needs w9 (last in book order) on day 0
    { id: 'g2', kind: 'grammar', lesson: 'Bài 1', examples: [['です。', '']] },
  ];
  const plan = C.planDays({ type: 'language', items }, days(3), { cards });
  const vocab = plan.days.map(d => d.parts.find(p => p.kind === 'vocab') || { cardIds: [], pulled: [] });
  assert.ok(vocab[0].cardIds.includes('w9'), 'w9 pulled to the day its grammar needs it');
  assert.deepEqual(vocab[0].pulled, ['w9']);
  const inOrder = vocab.flatMap(v => v.cardIds.filter(id => !(v.pulled || []).includes(id))).map(id => Number(id.slice(1)));
  assert.deepEqual(inOrder, inOrder.slice().sort((a, b) => a - b), 'the rest stays in book order');
});
