/*
 * Answer checking for lessons and day tests.
 *  - text: Japanese / short answers, compared after normalisation (NFKC, no spaces,
 *    no punctuation, case-insensitive). Several accepted forms (kana or kanji).
 *  - number: compared by value, so 1/6, 0.1667 and 0,1667 are all right.
 *  - choice: index of the right option (used for expressions, like the MAE101 exam).
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Check = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  const PUNCT = /[\s。、．，,.!?！？「」『』()（）]/g;

  function normalize(s) {
    return String(s || '').normalize('NFKC').toLowerCase().replace(/[−–—]/g, '-').replace(PUNCT, '');
  }

  function checkText(input, accepted) {
    const v = normalize(input);
    // An empty accepted answer means "nothing goes here" (ふるい ＿ おてら): leaving it empty is right.
    if (!v.length) return accepted.some(a => normalize(a) === '');
    return accepted.some(a => normalize(a) === v);
  }

  function parseNumber(input) {
    const s = String(input || '').normalize('NFKC').replace(/[−–—]/g, '-').replace(/\s/g, '').replace(',', '.');
    const frac = s.match(/^(-?\d+(?:\.\d+)?)\/(-?\d+(?:\.\d+)?)$/);
    if (frac) return Number(frac[2]) === 0 ? NaN : Number(frac[1]) / Number(frac[2]);
    return /^-?\d+(?:\.\d+)?$/.test(s) ? Number(s) : NaN;
  }

  // Relative tolerance so rounded answers like 0.1667 for 1/6 count as right.
  function checkNumber(input, value) {
    const n = parseNumber(input);
    if (!Number.isFinite(n)) return false;
    return Math.abs(n - value) <= Math.max(1e-9, Math.abs(value) * 0.002);
  }

  function checkAnswer(exercise, input) {
    if (exercise.type === 'number') return checkNumber(input, exercise.value);
    if (exercise.type === 'choice') return Number(input) === exercise.answer;
    return checkText(input, exercise.accept || []);
  }

  // "text {a|b} text" -> { parts: ['text ', ' text'], blanks: [['a', 'b']] }
  function parseCloze(q) {
    const parts = [];
    const blanks = [];
    let rest = String(q);
    let m;
    while ((m = rest.match(/\{([^}]*)\}/))) {
      parts.push(rest.slice(0, m.index));
      blanks.push(m[1].split('|'));
      rest = rest.slice(m.index + m[0].length);
    }
    parts.push(rest);
    return { parts, blanks };
  }

  return { normalize, checkText, checkNumber, parseNumber, checkAnswer, parseCloze };
});
