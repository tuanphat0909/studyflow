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
  /*
   * Kana pieces that stand on their own in the form ("N1 は N2 です" -> は, です): the parts the
   * grammar is about. A piece glued to a placeholder ("A-い", "V-ます", "A-くて", "〜かったです") is a
   * word ending, not a piece to blank: blanking it gave nonsense like お{い}しい.
   */
  const FORM_SPLIT = /[\s／/()（）、。，→・+＋…]+/;
  function markers(form) {
    const out = new Set();
    (form || []).forEach(f => String(f).split(FORM_SPLIT).forEach(tok => {
      if (/^[぀-ゟ]+$/.test(tok)) out.add(tok);
    }));
    return Array.from(out);
  }

  // Particles attach to the word before them (わたし|は), so for them only the end must be a boundary.
  const PARTICLES = new Set(['は', 'が', 'を', 'に', 'へ', 'で', 'と', 'も', 'の', 'か', 'から', 'まで', 'より', 'や', 'ね', 'よ']);
  const EDGE = /[\s、。，,.!！?？「」…]/;
  // Where the marker sits in the sentence as a whole piece, or -1 (never in the middle of a word).
  function markerAt(jp, m) {
    for (let i = jp.indexOf(m); i >= 0; i = jp.indexOf(m, i + 1)) {
      const before = i === 0 || EDGE.test(jp[i - 1]);
      const after = i + m.length === jp.length || EDGE.test(jp[i + m.length]);
      if (after && (before || (PARTICLES.has(m) && i > 0))) return i;
    }
    return -1;
  }

  // Blank the longest marker found in the sentence: the learner must produce the grammar itself.
  function markerCloze(example, marks) {
    const [jp, vi] = example;
    const hit = marks.map(m => ({ m, i: markerAt(jp, m) })).filter(x => x.i >= 0)
      .sort((a, b) => b.m.length - a.m.length)[0];
    if (!hit) return null;
    return { type: 'cloze', kind: 'cloze', q: jp.slice(0, hit.i) + '{' + hit.m + '}' + jp.slice(hit.i + hit.m.length), vi };
  }

  // A lesson word used in the sentence: learn the word in context together with the grammar.
  function vocabInSentence(example, cards) {
    const [jp] = example;
    // Quote the word exactly as the sentence writes it: a sentence in kana must not suddenly
    // show the kanji form from the card (せんせい in the sentence, not 先生).
    const formIn = c => [plainWord(c.front), plainWord(c.reading || '')].find(w => w.length >= 2 && jp.includes(w));
    const hit = shuffle(cards).find(c => formIn(c));
    if (!hit) return null;
    const q = choice(hit, cards, 'meaning');
    return { type: 'choice', kind: 'word', q: 'Trong câu 「' + jp + '」, từ 「' + formIn(hit) + '」 nghĩa là:', options: q.options, answer: q.answer, say: formIn(hit) };
  }

  /*
   * Wrong options for "which sentence means …?" that differ from the right sentence in ONE place:
   * affirmative ↔ negative, one lesson word swapped for a confusable lesson word, も ↔ は, へ ↔ で.
   * Random other sentences were too easy (spot one name, skip reading); a near miss forces the
   * learner to read the whole sentence and check the grammar. Falls back to the most similar
   * sentences from the pool.
   */
  const FLIPS = [
    [/では ありません|じゃ ありません|ではありません|じゃありません/, 'です'],
    [/くなかったです/, 'かったです'],
    [/かったです/, 'くなかったです'],
    [/ませんでした/, 'ました'],
    [/ました(?!ん)/, 'ませんでした'],
    [/ません(?!でした)/, 'ます'],
    [/ます(?![ん])/, 'ません'],
    [/(\S)です/, '$1では ありません'],
  ];
  function bigrams(t) { const s = t.replace(/\s/g, ''); const out = new Set(); for (let i = 0; i < s.length - 1; i++) out.add(s.slice(i, i + 2)); return out; }
  function similarity(a, b) { const x = bigrams(a); const y = bigrams(b); let both = 0; x.forEach(g => { if (y.has(g)) both++; }); return both / Math.max(1, x.size + y.size - both); }

  function nearMisses(jp, cards, pool, n) {
    const want = n || 3;
    const groups = { flip: [], word: [], particle: [] };
    for (const [re, to] of FLIPS) {
      if (re.test(jp)) { groups.flip.push(jp.replace(re, to)); break; }
    }
    // Lesson words in the sentence, longest first; a word inside an already matched one
    // (しゃいん inside かいしゃいん) is skipped, so a swap never cuts a word in half.
    const hits = [];
    (cards || []).forEach(card => {
      const form = [plainWord(card.front), plainWord(card.reading || '')].find(w => w.length >= 2 && jp.includes(w));
      if (form) hits.push({ card, form, kind: form === plainWord(card.front) ? 'word' : 'reading' });
    });
    hits.sort((a, b) => b.form.length - a.form.length);
    const used = [];
    hits.forEach(({ card, form, kind }) => {
      if (used.some(u => u.includes(form))) return;
      used.push(form);
      const q = choice(card, cards, kind);
      // Same script as the sentence: a kanji word inside an all-kana sentence would stand out.
      const sameScript = w => {
        if (KANJI.test(jp) || !KANJI.test(w)) return w;
        const c = cards.find(x => plainWord(x.front) === w);
        return c && c.reading ? plainWord(c.reading).replace(/[（(][^）)]*[）)]/g, '') : '';
      };
      q.options.filter((_, k) => k !== q.answer).map(sameScript)
        .filter(w => w && w.length >= 2 && !w.includes(form) && !form.includes(w))
        .slice(0, 2).forEach(w => groups.word.push(jp.replace(form, w)));
    });
    if (/(\S)も(\s)/.test(jp)) groups.particle.push(jp.replace(/(\S)も(\s)/, '$1は$2'));
    else if (/(\S)は(\s)/.test(jp)) groups.particle.push(jp.replace(/(\S)は(\s)/, '$1も$2'));
    if (/(\S)へ(\s)/.test(jp)) groups.particle.push(jp.replace(/(\S)へ(\s)/, '$1で$2'));
    const seen = new Set([jp]);
    const out = [];
    const take = list => { for (const v of shuffle(list)) { if (out.length >= want) return; if (!seen.has(v)) { seen.add(v); out.push(v); return; } } };
    // One of each kind first, so the options test different things, then fill up.
    ['flip', 'word', 'particle'].forEach(k => take(groups[k]));
    shuffle(groups.flip.concat(groups.word, groups.particle)).forEach(v => { if (out.length < want && !seen.has(v)) { seen.add(v); out.push(v); } });
    (pool || []).map(x => (Array.isArray(x) ? x[0] : x)).filter(x => x && !seen.has(x))
      .sort((a, b) => similarity(jp, b) - similarity(jp, a))
      .forEach(x => { if (out.length < want && !seen.has(x)) { seen.add(x); out.push(x); } });
    return out;
  }
  function pickQuestion(example, cards, pool, kind) {
    const options = shuffle([example[0]].concat(nearMisses(example[0], cards, pool, 3)));
    return kind === 'listen'
      ? { type: 'listen', kind: 'listen', audio: example[0], q: 'Nghe và chọn câu bạn nghe được', options, answer: options.indexOf(example[0]) }
      : { type: 'choice', kind: 'pick', q: '「' + example[1] + '」 là câu nào?', options, answer: options.indexOf(example[0]) };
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
        out.push(pickQuestion(e, cards, sentencePool, 'pick'));
        out.push(pickQuestion(e, cards, sentencePool, 'listen'));
      }
      // No "what does this word mean" item here: these exercises practise grammar only
      // (vocabulary has its own section and its own test questions).
    });
    return out;
  }

  // ---------- answer a spoken question about yourself (free answer, checked for structure) ----------
  /*
   * qa item: { type: 'yn', q, vi, yes: [...], no: [...], noFree } — yes/no question; yes/no hold the
   *   accepted continuations after はい、/いいえ、 (e.g. 'がくせいです'); noFree also accepts
   *   いいえ + any "X です" (correcting with the true information: いいえ、ベトナムじんです).
   * or { type: 'wh', q, vi, models: [...], end: ['です'] } — question word: the content is the
   *   learner's own, so only the shape is checked; models are shown to compare.
   * cards: lesson vocabulary, so answers typed in kanji are read as their kana.
   */
  const QA_STRIP = /[\s、。，．,.!！?？「」『』　]/g;
  function qaNorm(text, cards) {
    let t = String(text || '').normalize('NFKC');
    (cards || []).filter(c => c.reading && KANJI.test(plainWord(c.front)))
      .sort((a, b) => plainWord(b.front).length - plainWord(a.front).length)
      .forEach(c => { t = t.split(plainWord(c.front)).join(plainWord(c.reading).replace(/[（(][^）)]*[）)]/g, '')); });
    return t.replace(QA_STRIP, '').replace(/じゃ/g, 'では');
  }
  function qaModels(item) {
    if (item.type === 'wh') return item.models || [];
    return [(item.yes || [])[0] && 'はい、' + item.yes[0], (item.no || [])[0] && 'いいえ、' + item.no[0]].filter(Boolean);
  }
  function checkQa(item, text, cards) {
    const a = qaNorm(text, cards);
    const models = qaModels(item);
    const res = (ok, problem) => ({ ok, problem: problem || '', models });
    if (!a) return res(false, 'Chưa nhập câu trả lời.');
    const yesNo = /^(はい|いいえ|ええ)/.exec(a);
    if (item.type === 'wh') {
      if (yesNo) return res(false, 'Câu hỏi có từ để hỏi (なん, どこ, いつ, だれ…) không trả lời bằng はい/いいえ: nói thẳng thông tin.');
      const ends = (item.end || ['です']).map(e => qaNorm(e));
      if (!ends.some(e => a.endsWith(e))) return res(false, 'Câu trả lời cần kết thúc bằng ' + (item.end || ['です']).join(' / ') + ' (lịch sự, cùng thì với câu hỏi).');
      return res(true);
    }
    if (!yesNo) return res(false, 'Câu hỏi có/không: mở đầu bằng はい (có) hoặc いいえ (không).');
    const rest = a.slice(yesNo[0].length);
    const yes = (item.yes || []).map(x => qaNorm(x, cards)).concat(item.noun ? ['そうです'] : []);
    const no = (item.no || []).map(x => qaNorm(x, cards)).concat(item.noun ? ['ちがいます'] : []);
    const negative = /ません|なかった|くない/.test(rest);
    if (yesNo[1] !== 'いいえ') {
      if (yes.some(y => rest.startsWith(y))) return res(true);
      if (negative) return res(false, 'はい đi với câu khẳng định. Muốn phủ định thì mở đầu bằng いいえ.');
      return res(false, 'Sau はい, nhắc lại đúng phần được hỏi ở dạng khẳng định.');
    }
    if (no.some(n => rest.startsWith(n))) return res(true);
    if (item.noFree && /です$/.test(rest) && !yes.some(y => rest.startsWith(y))) return res(true);
    if (yes.some(y => rest.startsWith(y))) return res(false, 'いいえ thì phải chia phủ định (〜ではありません / 〜ません), không giữ nguyên câu khẳng định.');
    if (item.noun && /ありません/.test(rest) && !/ではありません/.test(rest)) return res(false, 'Danh từ phủ định là N では／じゃ ありません (thiếu では).');
    return res(false, 'Chưa đúng mẫu phủ định. So với câu mẫu bên dưới.');
  }

  return { choice, typeAccept, kanjiParts, matchSet, reorder, checkReorder, ruby, plainWord, shuffle, markers, markerCloze, vocabInSentence, fromExamples, checkQa, qaModels, nearMisses, pickQuestion };
});
