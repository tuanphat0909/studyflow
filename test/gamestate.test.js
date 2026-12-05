const { test } = require('node:test');
const assert = require('node:assert/strict');
const G = require('../src/core/gamestate.js');

const q1 = { type: 'choice', q: 'がくせい nghĩa là:', options: ['Học sinh', 'Giáo viên', 'Bác sĩ', 'Kỹ sư'], answer: 0 };

test('a missed question is remembered; missing it again is a repeat; right later redeems it', () => {
  const g = G.fresh();
  assert.equal(G.prior(g, q1), null);
  assert.equal(G.markWrong(g, q1, 'vocab', 'jpd113'), false);
  assert.ok(G.prior(g, q1));
  // same question with reshuffled options is the same mistake
  const again = Object.assign({}, q1, { options: ['Giáo viên', 'Học sinh', 'Bác sĩ', 'Kỹ sư'], answer: 1 });
  assert.equal(G.markWrong(g, again, 'vocab', 'jpd113'), true, 'repeat');
  assert.equal(g.repeats, 1);
  assert.equal(g.mistakes[G.keyOf(q1)].n, 2);
  assert.equal(G.markRight(g, q1), true, 'redeemed');
  assert.equal(G.markRight(g, q1), false, 'only once');
  assert.equal(G.prior(g, q1), null);
  assert.equal(g.fixed, 1);
  assert.equal(G.toFix(g).length, 0);
  assert.equal(g.catErrors.vocab, 2);
});

test('stored mistakes keep only what is needed to ask again', () => {
  const g = G.fresh();
  G.markWrong(g, Object.assign({ huge: 'x'.repeat(1000) }, q1), 'vocab', 'jpd113');
  const m = G.toFix(g, 'jpd113')[0];
  assert.equal(m.ex.huge, undefined);
  assert.deepEqual(m.ex.options, q1.options);
  assert.equal(G.toFix(g, 'jpd123').length, 0);
});

test('categories of Japanese questions', () => {
  assert.equal(G.categoryOf({ type: 'cloze', q: 'わたし{は} がくせいです。' }), 'particle');
  assert.equal(G.categoryOf({ type: 'cloze', q: '{これ} は ほんです。' }), 'kosoado');
  assert.equal(G.categoryOf({ type: 'cloze', q: 'あの ひとは {だれですか}。' }), 'qword');
  assert.equal(G.categoryOf({ type: 'cloze', q: 'きのう テレビを {みませんでした}。' }), 'conj');
  assert.equal(G.categoryOf({ type: 'cloze', q: 'いま {くじ} です。' }), 'number');
  assert.equal(G.categoryOf({ type: 'cloze', q: 'ふるい {} おてらです。', kind: 'slot' }), 'adjnoun');
  assert.equal(G.categoryOf({ type: 'choice', q: 'x', cardId: 'c1' }), 'vocab');
  assert.equal(G.categoryOf({ type: 'choice', q: 'x', cardId: 'c1', kanji: true }), 'kanji');
  assert.equal(G.categoryOf({ type: 'listen', q: 'x', audio: 'y' }), 'listen');
  assert.equal(G.categoryOf({ type: 'number', q: 'x', cat: 'm-t3' }), 'm-t3');
  assert.ok(G.catTip('particle').includes('で'));
});

test('stars per round type', () => {
  // practice / speed end only when everything is right: stars from the misses on the way
  assert.equal(G.roundStars('prac', { wrong: 0 }), 3);
  assert.equal(G.roundStars('prac', { wrong: 2 }), 2);
  assert.equal(G.roundStars('prac', { wrong: 7 }), 1);
  assert.equal(G.roundStars('speed', { wrong: 1 }), 2);
  assert.equal(G.roundStars('chase', { hearts: 0, wrong: 3 }), 0, 'chase: out of hearts = not passed');
  assert.equal(G.roundStars('chase', { hearts: 2, wrong: 1 }), 2);
  assert.equal(G.roundStars('mock', { ok: 36, total: 40 }), 3);
  assert.equal(G.roundStars('mock', { ok: 19, total: 40 }), 0);
  assert.equal(G.roundStars('game', { ok: 12, total: 15 }), 2);
  assert.equal(G.roundStars('boss', { firstOk: 45, total: 50 }), 3);
});

test('streak counts consecutive days, today may still be unplayed', () => {
  const g = G.fresh();
  ['2026-11-29', '2026-11-30', '2026-12-01'].forEach(d => G.addDay(g, d));
  assert.equal(G.streak(g, '2026-12-01'), 3);
  assert.equal(G.streak(g, '2026-12-02'), 3, 'not played yet today');
  assert.equal(G.streak(g, '2026-12-03'), 0, 'a day was skipped');
  assert.equal(G.addDay(g, '2026-12-01'), false);
});

test('daily quests: three per day, claim once, all three give the perfect-day bonus', () => {
  const g = G.fresh();
  const day = '2026-12-03';
  const list = G.questList(g, day);
  assert.equal(list.length, 3);
  assert.equal(new Set(list.map(x => x.j)).size, 3);
  assert.deepEqual(G.questList(G.fresh(), day).map(x => x.j), list.map(x => x.j), 'same quests for the same day');
  list.forEach(x => G.questBump(g, day, x.kind, x.need));
  const before = g.coins;
  assert.equal(G.claimQuest(g, day, list[0].j), 15);
  assert.equal(G.claimQuest(g, day, list[0].j), 0, 'claimed once');
  G.claimQuest(g, day, list[1].j);
  assert.equal(G.claimQuest(g, day, list[2].j), 35, 'last one adds the perfect-day bonus');
  assert.equal(g.coins, before + 65);
  assert.equal(g.perfectDays, 1);
  assert.notDeepEqual(G.questState(g, '2026-12-04').d, day);
});

test('shop, items, collection, titles, old saves', () => {
  const g = G.normalize({ score: 700, obstacles: 2, fixed: 5 });
  assert.equal(g.xp, 700);
  assert.equal(g.fixed, 5);
  assert.equal(g.score, undefined);
  g.coins = 31;
  assert.equal(G.buy(g, 'heart'), true);
  assert.equal(G.buy(g, 'heart'), false, 'not enough coins');
  assert.equal(G.useItem(g, 'heart'), true);
  assert.equal(G.useItem(g, 'heart'), false);
  assert.equal(G.collect(g, 'jpd113', 'c1'), true);
  assert.equal(G.collect(g, 'jpd113', 'c1'), false);
  assert.equal(G.title(0).jp, '入門');
  assert.equal(G.title(1600).vi, 'Lên đai');
  assert.equal(G.title(99999).next, null);
  assert.equal(G.coinsForRight(true, true), 5);
});

test('practice order: a miss comes back after the next right answer; done only when all are right', () => {
  // The learner's own example, items numbered from 1: 1 ✓, 2 ✗, 3 ✓ → 2 again ✗, 4 ✗, 5 ✓ → 2, then 4.
  const q = G.retryQueue(6);
  const seen = [];
  const step = ok => { const i = q.next(); seen.push(i + 1); ok ? q.hit(i) : q.miss(i); return i + 1; };
  step(true);   // 1
  step(false);  // 2 ✗
  step(true);   // 3 ✓
  assert.equal(step(false), 2, 'missed item 2 comes right after a right answer');
  assert.equal(step(false), 4, 'after a miss, a new item (not 2 again)');
  assert.equal(step(true), 5);
  assert.equal(step(true), 2, 'oldest miss first');
  assert.equal(step(true), 4, 'then the next waiting miss');
  assert.equal(q.done(), false, 'item 6 still not answered');
  assert.equal(step(true), 6);
  assert.equal(q.done(), true);
  assert.equal(q.next(), null);
});

test('practice cannot be passed while a miss is unfixed, even at the last item', () => {
  // 15 items: item 2 missed and missed again at the end; the round goes on until it is right.
  const q = G.retryQueue(15);
  let i = q.next(); q.hit(i);               // 1 ✓
  i = q.next(); q.miss(i);                  // 2 ✗
  for (let k = 0; k < 13; k++) { i = q.next(); if (i === 1) q.miss(i); else q.hit(i); } // 2 keeps failing
  assert.equal(q.done(), false, 'item 2 is still unfixed');
  let guard = 0;
  while ((i = q.next()) !== null && guard++ < 10) q.hit(i);
  assert.equal(q.done(), true);
});
