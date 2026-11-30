const { test } = require('node:test');
const assert = require('node:assert/strict');
const K = require('../src/core/check.js');

test('cloze parsing: blanks and their accepted answers', () => {
  const c = K.parseCloze('きのう ともだちに {あいました|会いました}。');
  assert.deepEqual(c.blanks, [['あいました', '会いました']]);
  assert.equal(c.parts.length, 2);
});

test('japanese fill-in: kana or kanji, spaces, full-width and punctuation ignored', () => {
  const ok = ['あいました', '会いました'];
  assert.equal(K.checkText(' あいました ', ok), true);
  assert.equal(K.checkText('会いました。', ok), true);
  assert.equal(K.checkText('あいます', ok), false);
  assert.equal(K.checkText('', ok), false);
});

test('numbers are compared by value: fractions, decimals, signs, commas', () => {
  assert.equal(K.checkNumber('1/6', 1 / 6), true);
  assert.equal(K.checkNumber('0.1667', 1 / 6), true);
  assert.equal(K.checkNumber('0,1667', 1 / 6), true);
  assert.equal(K.checkNumber('−3/4', -0.75), true);
  assert.equal(K.checkNumber('-0.7', -0.75), false);
  assert.equal(K.checkNumber('abc', 1), false);
});

test('checkAnswer dispatches on the exercise type', () => {
  assert.equal(K.checkAnswer({ type: 'number', value: 4 }, '4.0'), true);
  assert.equal(K.checkAnswer({ type: 'choice', answer: 2 }, 2), true);
  assert.equal(K.checkAnswer({ type: 'choice', answer: 2 }, 1), false);
  assert.equal(K.checkAnswer({ type: 'text', accept: ['m = 2', 'm=2'] }, 'M = 2'), true);
});
