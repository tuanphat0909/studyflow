/*
 * Drill builders for language study (the study modes Hanasō had, plus a few more):
 *   choice(card, pool, 'meaning' | 'word' | 'reading')  - multiple choice in any direction
 *   typeAccept(card)       - accepted answers when typing a word (kana or kanji)
 *   kanjiParts(card)       - "Phía đông · ĐÔNG" -> meaning + Hán Việt
 *   matchSet(cards, n)     - matching game (words vs meanings)
 *   reorder(sentence)      - put the words of an example sentence back in order
 *   ruby(surface, reading) - furigana only over the kanji parts
 * Pure functions; window.Drills or require().
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Drills = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  const KANJI = /[一-鿿々]/;
  const shuffle = list => { const a = list.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  // "行きます［行く］" -> "行きます": the dictionary form in brackets is a hint, not part of the word.
  const plainWord = s => String(s || '').replace(/［[^］]*］/g, '').trim();

  function valueOf(card, kind) {
    if (kind === 'meaning') return card.back;
    if (kind === 'reading') return card.reading || '';
    return plainWord(card.front);
  }

  /*
   * How easy `other` is to confuse with `card`. Wrong options should be words you could really
   * mix up (same word type, same topic, a shared kanji, a similar reading), because telling
   * close words apart is what builds lasting memory. They always come from the given pool,
   * i.e. the curriculum, never from outside it.
   */
  const KATA = /^[゠-ヿー・\s]+$/;
  function wordType(card) {
    const w = plainWord(card.front);
    if (/ます$/.test(w)) return 'verb';
    if (/（な）$|な$/.test(w)) return 'na-adj';
    if (/[^ま]い$/.test(w) && KANJI.test(w)) return 'i-adj';
    if (/い$/.test(card.reading || w) && /[぀-ゟ]い$/.test(w)) return 'i-adj';
    if (KATA.test(w)) return 'katakana';
    return 'noun';
  }
  function confusability(card, other) {
    let score = 0;
    if (wordType(card) === wordType(other)) score += 4;
    const [lesson, topic] = card.tags || [];
    if (topic && other.tags && other.tags[1] === topic) score += 3;
    if (lesson && other.tags && other.tags[0] === lesson) score += 1;
    const kanjiA = new Set((plainWord(card.front).match(/[一-鿿]/g) || []));
    if ((plainWord(other.front).match(/[一-鿿]/g) || []).some(k => kanjiA.has(k))) score += 3;
    if (card.reading && other.reading && Math.abs(card.reading.length - other.reading.length) <= 1) score += 1;
    return score;
  }

  function choice(card, pool, kind) {
    const right = valueOf(card, kind);
    const ranked = pool
      .filter(other => other.id !== card.id && valueOf(other, kind) && valueOf(other, kind) !== right)
      .map(other => ({ other, score: confusability(card, other) + Math.random() * 0.9 }))
      .sort((a, b) => b.score - a.score);
    const seen = new Set([right]);
    const wrong = [];
    for (const { other } of ranked) {
      const v = valueOf(other, kind);
      if (seen.has(v)) continue;
      seen.add(v);
      wrong.push(v);
      if (wrong.length === 3) break;
    }
    const options = shuffle([right, ...wrong]);
    return { options, answer: options.indexOf(right) };
  }

  // "（お）名前" accepts both お名前 and 名前.
  function variants(s) {
    const t = plainWord(s);
    if (!t) return [];
    const withOpt = t.replace(/[（(]([^）)]*)[）)]/g, '$1');
    const withoutOpt = t.replace(/[（(][^）)]*[）)]/g, '');
    return Array.from(new Set([withOpt, withoutOpt].filter(Boolean)));
  }
  function typeAccept(card) {
    return Array.from(new Set(variants(card.front).concat(variants(card.reading))));
  }

  function kanjiParts(card) {
    const [meaning, hanviet] = String(card.back).split(' · ');
    return { meaning: meaning.trim(), hanviet: (hanviet || '').trim() };
  }

  function matchSet(cards, n) {
    const picked = shuffle(cards).slice(0, n);
    return {
      left: shuffle(picked.map(c => ({ id: c.id, text: plainWord(c.front) }))),
      right: shuffle(picked.map(c => ({ id: c.id, text: c.back }))),
    };
  }

  function reorder(sentence) {
    const answer = String(sentence || '').trim().split(/\s+/).filter(Boolean);
    if (answer.length < 3) return null;
    let tokens = shuffle(answer);
    for (let tries = 0; tries < 5 && tokens.join('') === answer.join(''); tries++) tokens = shuffle(answer);
    return { answer, tokens };
  }
  function checkReorder(order, r) { return order.join('') === r.answer.join(''); }

  /*
   * Furigana over kanji only: kana in the word must match the reading literally, kanji runs
   * take what is left. Falls back to one reading over the whole word when it cannot align.
   */
  function ruby(surface, reading) {
    const word = plainWord(surface);
    const read = plainWord(reading);
    if (!read || !KANJI.test(word)) return [[word, '']];
    const segs = [];
    for (const ch of word) {
      const isK = KANJI.test(ch);
      if (segs.length && segs[segs.length - 1].k === isK) segs[segs.length - 1].t += ch;
      else segs.push({ t: ch, k: isK });
    }
    const escape = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp('^' + segs.map(s => (s.k ? '(.+?)' : escape(s.t))).join('') + '$');
    const m = read.match(re);
    if (!m) return [[word, read]];
    let g = 1;
    return segs.map(s => (s.k ? [s.t, m[g++]] : [s.t, '']));
  }

  // ---------- exercises generated from a grammar point's example sentences ----------
  // Kana pieces named in the form ("N1 は N2 です" -> は, です): the parts the grammar is about.
  function markers(form) {
    const out = new Set();
    (form || []).forEach(f => (String(f).match(/[぀-ゟ]+/g) || []).forEach(m => out.add(m)));
    return Array.from(out);
  }

  // Blank the longest marker found in the sentence: the learner must produce the grammar itself.
  function markerCloze(example, marks) {
    const [jp, vi] = example;
    const found = marks.filter(m => jp.includes(m)).sort((a, b) => b.length - a.length)[0];
    if (!found) return null;
    const i = jp.indexOf(found);
    return { type: 'cloze', kind: 'cloze', q: jp.slice(0, i) + '{' + found + '}' + jp.slice(i + found.length), vi };
  }

  // A lesson word used in the sentence: learn the word in context together with the grammar.
  function vocabInSentence(example, cards) {
    const [jp] = example;
    const hit = shuffle(cards).find(c => { const w = plainWord(c.front); return (w.length >= 2 && jp.includes(w)) || (c.reading && c.reading.length >= 2 && jp.includes(c.reading)); });
    if (!hit) return null;
    const q = choice(hit, cards, 'meaning');
    return { type: 'choice', kind: 'word', q: 'Trong câu 「' + jp + '」, từ 「' + plainWord(hit.front) + '」 nghĩa là:', options: q.options, answer: q.answer };
  }

  function fromExamples(grammar, cards, otherExamples) {
    const examples = (grammar.examples || []).filter(e => e && e[0]);
    const marks = markers(grammar.form);
    const sentencePool = examples.concat(otherExamples || []);
    const out = [];
    examples.forEach(e => {
      const c = markerCloze(e, marks);
      if (c) out.push(c);
      if (sentencePool.length >= 4) {
        const opts = shuffle([e[0]].concat(shuffle(sentencePool.filter(x => x[0] !== e[0])).slice(0, 3).map(x => x[0])));
        out.push({ type: 'choice', kind: 'pick', q: '「' + e[1] + '」 là câu nào?', options: opts, answer: opts.indexOf(e[0]) });
        const opts2 = shuffle(opts);
        out.push({ type: 'listen', kind: 'listen', audio: e[0], q: 'Nghe và chọn câu bạn nghe được', options: opts2, answer: opts2.indexOf(e[0]) });
      }
      const w = vocabInSentence(e, cards);
      if (w) out.push(w);
    });
    return out;
  }

  return { choice, typeAccept, kanjiParts, matchSet, reorder, checkReorder, ruby, plainWord, shuffle, markers, markerCloze, vocabInSentence, fromExamples };
});
