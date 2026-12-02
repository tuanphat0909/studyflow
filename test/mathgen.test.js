// Every generated problem is checked against an independent numeric computation
// (finite differences, Riemann sums, evaluating near the limit point).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const M = require('../src/core/mathgen.js');
const K = require('../src/core/check.js');

// Seeded random so a failure can be reproduced.
function seeded(seed) { let s = seed; return () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; }; }

test('generators exist for all 22 MAE101 problem types', () => {
  assert.equal(M.topics.length, 22);
});

for (const topic of M.topics) {
  test(topic + ': 200 random problems, stated answer = independent numeric check', () => {
    const rnd = seeded(topic.length * 97 + 7);
    for (let i = 0; i < 40; i++) {
      for (const p of M.generate(topic, 5, rnd)) {
        const numeric = p.check();
        assert.ok(Math.abs(numeric - p.value) <= Math.max(1e-3, Math.abs(p.value) * 2e-3), topic + ' "' + p.q + '": answer ' + p.value + ' vs numeric ' + numeric);
        assert.ok(K.checkNumber(p.display, p.value), topic + ': displayed answer ' + p.display + ' does not grade as correct');
        assert.ok(p.steps.length >= 2 && p.steps.some(s => s.mistake), topic + ': needs steps with a common mistake');
      }
    }
  });
}

test('a batch has no duplicate problems', () => {
  const batch = M.generate('m-t3', 8, seeded(3));
  assert.equal(new Set(batch.map(p => p.q)).size, batch.length);
});

test('generated problems never write a coefficient or exponent of 1 (1x², − 1x, sin(1x), x^1)', () => {
  const MG = require('../src/core/mathgen.js');
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const bad = /(^|[^\d.,])1(x|e\^|sin|cos|ln)|x\^1(?![\d.])/;
  MG.topics.forEach(id => MG.generate(id, 60, rnd).forEach(p => {
    [p.q].concat(p.steps.flatMap(s => [s.do || '', s.mistake || ''])).forEach(text => assert.ok(!bad.test(text), id + ': ' + text));
  }));
});
