const { test } = require('node:test');
const assert = require('node:assert/strict');
const SRS = require('../src/core/srs.js');

const TODAY = '2026-11-30';
const cards = ['a', 'b', 'c', 'd'].map(id => ({ id }));

test('a correct answer moves the card up and schedules it later', () => {
  const s1 = SRS.review(undefined, true, TODAY);
  assert.equal(s1.box, 2);
  assert.equal(s1.due, '2026-12-01');
  const s2 = SRS.review(s1, true, '2026-12-01');
  assert.equal(s2.box, 3);
  assert.equal(s2.due, '2026-12-04');
});

test('a wrong answer sends the card back to box 1, due today', () => {
  const s = SRS.review({ box: 4, due: TODAY, seen: 5, wrong: 0 }, false, TODAY);
  assert.deepEqual(s, { box: 1, due: TODAY, seen: 6, wrong: 1 });
});

test('the box never goes above the last one', () => {
  let s;
  for (let i = 0; i < 10; i++) s = SRS.review(s, true, TODAY);
  assert.equal(s.box, SRS.MAX_BOX);
  assert.equal(s.due, '2026-12-14');
});

test('queue: due cards first (weakest first), then new cards up to the limit', () => {
  const states = {
    a: { box: 3, due: '2026-11-29', seen: 3, wrong: 0 },
    b: { box: 1, due: '2026-11-30', seen: 1, wrong: 1 },
    c: { box: 2, due: '2026-12-05', seen: 2, wrong: 0 }, // not due yet
  };
  const q = SRS.queue(cards, states, TODAY, 5).map(c => c.id);
  assert.deepEqual(q, ['b', 'a', 'd']);
  assert.deepEqual(SRS.queue(cards, {}, TODAY, 2).map(c => c.id), ['a', 'b']);
});

test('stats count unseen, due and mastered cards', () => {
  const states = { a: { box: 4, due: '2026-12-10' }, b: { box: 1, due: TODAY } };
  assert.deepEqual(SRS.stats(cards, states, TODAY), { total: 4, unseen: 2, due: 1, mastered: 1 });
});

test('month boundaries are handled when scheduling', () => {
  assert.equal(SRS.review({ box: 4, due: '2026-12-28', seen: 1, wrong: 0 }, true, '2026-12-28').due, '2027-01-11');
});

test('mistakes: only items answered wrong, most-missed and weakest first', () => {
  const items = [{ id: 'a', tags: ['Bài 1'] }, { id: 'b', tags: ['Bài 1'] }, { id: 'c', tags: ['Bài 2'] }, { id: 'd', tags: ['Bài 1'] }];
  const states = {
    a: { box: 3, due: TODAY, seen: 4, wrong: 1 },
    b: { box: 1, due: TODAY, seen: 5, wrong: 3 },
    c: { box: 1, due: TODAY, seen: 2, wrong: 2 },
    d: { box: 4, due: TODAY, seen: 3, wrong: 0 },
  };
  assert.deepEqual(SRS.mistakes(items, states).map(x => x.id), ['b', 'c', 'a']);
  assert.deepEqual(SRS.mistakes(items, states, 'Bài 1').map(x => x.id), ['b', 'a']);
  assert.deepEqual(SRS.mistakes(items, {}), []);
});

test('mistakes: a card already mastered again sinks below the ones still weak', () => {
  const items = [{ id: 'x', tags: [] }, { id: 'y', tags: [] }];
  const states = { x: { box: 5, due: TODAY, seen: 9, wrong: 2 }, y: { box: 1, due: TODAY, seen: 3, wrong: 2 } };
  assert.deepEqual(SRS.mistakes(items, states).map(x => x.id), ['y', 'x']);
});
