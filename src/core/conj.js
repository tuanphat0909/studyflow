/*
 * Japanese conjugation for the drills: い/な adjectives, nouns, and verbs in ます form.
 * Works on the kana reading of a card. Every form returns [answer, ...accepted alternatives].
 * Pure functions; window.Conj or require().
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Conj = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  const KANJI = /[一-鿿々]/;
  const strip = s => String(s || '').replace(/［[^］]*］/g, '').replace(/[（(][^）)]*[）)]/g, '').replace(/[〜～。]/g, '').trim();
  const bracket = s => { const m = /［([^］]*)］/.exec(String(s || '')); return m ? m[1] : ''; };
  // Kana words ending in い that are not adjectives.
  const NOT_ADJ = new Set(['ください', 'ぐらい', 'くらい', 'どのくらい', 'おととい', 'きれい', 'ゆうめい', 'きらい', 'とけい', 'せんせい', 'がくせい']);

  function kana(card) { return strip(card.reading) || strip(card.front); }

  // 'i' | 'na' | 'verb' | 'noun'
  function kindOf(card) {
    const front = String(card.front || '');
    const word = strip(front);
    if (/ます$/.test(word)) return 'verb';
    if (/（な）|\(な\)/.test(front)) return 'na';
    const k = kana(card);
    if (/を|ください/.test(word)) return 'noun'; // phrases such as 〜を ください
    if (/い$/.test(word) && !KANJI.test(word.slice(-1)) && !NOT_ADJ.has(k) && !NOT_ADJ.has(word)) return 'i';
    return 'noun';
  }

  // ---------- adjectives and nouns ----------
  const ADJ_FORMS = ['pres', 'neg', 'past', 'pastneg', 'te', 'noun'];
  function adj(card, form) {
    const k = kana(card);
    const kind = kindOf(card);
    if (kind === 'i') {
      // いい and phrases ending in いい (てんきが いい) conjugate on よ.
      const stem = /いい$/.test(k) ? k.slice(0, -2) + 'よ' : k.slice(0, -1);
      return {
        pres: [k + 'です'],
        neg: [stem + 'くないです', stem + 'くありません'],
        past: [stem + 'かったです'],
        pastneg: [stem + 'くなかったです', stem + 'くありませんでした'],
        te: [stem + 'くて'],
        noun: [k],
      }[form] || null;
    }
    if (kind === 'na' || kind === 'noun') {
      return {
        pres: [k + 'です'],
        neg: [k + 'じゃありません', k + 'ではありません', k + 'じゃないです', k + 'ではないです'],
        past: [k + 'でした'],
        pastneg: [k + 'じゃありませんでした', k + 'ではありませんでした', k + 'じゃなかったです'],
        te: [k + 'で'],
        noun: kind === 'na' ? [k + 'な'] : [k + 'の'],
      }[form] || null;
    }
    return null;
  }

  // ---------- verbs (from the ます form) ----------
  const E_ROW = 'えけげせぜてでねへべぺめれ';
  // ます-stems in the い-row that are group 2 (only those that occur in the course).
  const GROUP2_I = new Set(['み', 'い', 'おき', 'かり', 'あび', 'でき', 'おり', 'き']);
  function group(card) {
    const word = strip(card.front);
    // In a phrase (シャワーを あびます) the group is that of the last word.
    const k = kana(card).split(' ').pop().replace(/^.*を/, '');
    const stem = k.replace(/ます$/, '');
    if (/来ます$/.test(word)) return 3;
    if (/します$/.test(word) || /します$/.test(k)) return 3;
    if (k === 'きます' && /来/.test(card.front)) return 3;
    // Same reading, different verbs: 置きます (đặt, group 1) vs 起きます (dậy, group 2).
    if (/置/.test(card.front)) return 1;
    const dict = bracket(card.front);
    if (dict) {
      if (/する$/.test(dict)) return 3;
      if (dict === '来る' || dict === 'くる') return 3;
      return dict === strip(card.front).replace(/ます$/, '') + 'る' ? 2 : 1;
    }
    const last = stem.slice(-1);
    if (E_ROW.includes(last)) return 2;
    if (GROUP2_I.has(stem) || (stem.length <= 2 && GROUP2_I.has(stem))) return 2;
    return 1;
  }
  function teForm(card) {
    const k = kana(card);
    // A phrase like シャワーを あびます: conjugate the last word only.
    const space = k.lastIndexOf(' ');
    const head = space >= 0 ? k.slice(0, space + 1) : '';
    const verb = space >= 0 ? k.slice(space + 1) : k;
    const stem = verb.replace(/ます$/, '');
    const g = group(card);
    let te;
    if (g === 3) te = stem + 'て'; // して, きて (もってきて)
    else if (g === 2) te = stem + 'て';
    else if (stem === 'いき' || /いき$/.test(stem) && /行/.test(card.front)) te = stem.slice(0, -1) + 'って';
    else {
      const last = stem.slice(-1);
      const base = stem.slice(0, -1);
      te = { い: base + 'って', ち: base + 'って', り: base + 'って', み: base + 'んで', び: base + 'んで', に: base + 'んで', き: base + 'いて', ぎ: base + 'いで', し: base + 'して' }[last] || stem + 'て';
    }
    return head + te;
  }
  const VERB_FORMS = ['masu', 'masen', 'mashita', 'masendeshita', 'te', 'tai', 'nagara', 'teimasu', 'masenka', 'mashou', 'tekudasai', 'ni'];
  function verb(card, form) {
    const k = kana(card);
    const stem = k.replace(/ます$/, '');
    switch (form) {
      case 'masu': return [k];
      case 'masen': return [stem + 'ません'];
      case 'mashita': return [stem + 'ました'];
      case 'masendeshita': return [stem + 'ませんでした'];
      case 'te': return [teForm(card)];
      case 'tai': return [stem + 'たいです'];
      case 'nagara': return [stem + 'ながら'];
      case 'teimasu': return [teForm(card) + 'います', teForm(card) + ' います'];
      case 'masenka': return [stem + 'ませんか'];
      case 'mashou': return [stem + 'ましょう'];
      case 'tekudasai': return [teForm(card) + 'ください', teForm(card) + ' ください'];
      case 'ni': return [stem + 'に'];
      default: return null;
    }
  }

  function conjugate(card, form) {
    const kind = kindOf(card);
    return kind === 'verb' ? verb(card, form) : adj(card, form);
  }

  const LABELS = {
    pres: 'khẳng định', neg: 'phủ định', past: 'quá khứ', pastneg: 'quá khứ phủ định', te: 'nối (くて／で)', noun: 'đứng trước danh từ',
    masu: 'lịch sự (ます)', masen: 'phủ định', mashita: 'quá khứ', masendeshita: 'quá khứ phủ định', tai: 'muốn …',
    nagara: 'vừa … vừa (ながら)', teimasu: 'đang … (ています)', masenka: 'mời rủ (ませんか)', mashou: 'cùng … nhé (ましょう)',
    tekudasai: 'nhờ (てください)', ni: 'đi để … (bỏ ます + に)',
  };
  const VERB_LABEL_TE = 'thể て';

  // Wrong answers learners really produce, for multiple-choice traps.
  function traps(card, form) {
    const k = kana(card);
    const kind = kindOf(card);
    const right = conjugate(card, form) || [];
    const out = new Set();
    if (kind === 'i') {
      if (form === 'neg') { out.add(k + 'くないです'); out.add(k + 'じゃありません'); out.add(k.slice(0, -1) + 'じゃありません'); }
      if (form === 'past') { out.add(k + 'でした'); out.add(k + 'かったです'); out.add(k.slice(0, -1) + 'でした'); }
      if (form === 'pastneg') { out.add(k + 'じゃありませんでした'); out.add(k.slice(0, -1) + 'くないでした'); out.add(k + 'くなかったです'); }
      if (form === 'te') { out.add(k + 'て'); out.add(k.slice(0, -1) + 'で'); out.add(k + 'で'); }
      if (/いい$/.test(k)) { out.add(k.slice(0, -1) + 'くないです'); out.add(k.slice(0, -1) + 'かったです'); }
    } else if (kind === 'na') {
      if (form === 'neg') { out.add(k + 'くないです'); out.add(k.slice(0, -1) + 'くないです'); out.add(k + 'なじゃありません'); }
      if (form === 'past') { out.add(k + 'かったです'); out.add(k.slice(0, -1) + 'かったです'); out.add(k + 'なでした'); }
      if (form === 'pastneg') { out.add(k + 'くなかったです'); out.add(k + 'じゃないでした'); out.add(k + 'なじゃありませんでした'); }
      if (form === 'noun') { out.add(k); out.add(k + 'の'); out.add(k + 'い'); }
      if (form === 'te') { out.add(k + 'くて'); out.add(k + 'て'); out.add(k + 'なで'); }
    } else if (kind === 'verb') {
      const stem = k.replace(/ます$/, '');
      if (form === 'te') { out.add(stem + 'て'); out.add(stem.slice(0, -1) + 'いて'); out.add(stem.slice(0, -1) + 'って'); out.add(stem.slice(0, -1) + 'んで'); }
      if (form === 'masendeshita') { out.add(stem + 'ましたでした'); out.add(stem + 'ませんでしたか'); out.add(stem + 'ませんした'); }
      if (form === 'tai') { out.add(k + 'たいです'); out.add(stem + 'たいでした'); out.add(stem + 'たくです'); }
      if (form === 'nagara') { out.add(k + 'ながら'); out.add(teForm(card) + 'ながら'); }
    }
    right.forEach(r => out.delete(r));
    return Array.from(out).filter(Boolean);
  }

  /*
   * Graded drills for one grammar point, easy → hard:
   *   1 word given in dictionary / ます form → type the WHOLE conjugated form (たかい → たかくないです)
   *   2 only the Vietnamese meaning → recall the word AND conjugate it (vocabulary review)
   *   3 pick the right form among the mistakes learners really make
   *   4 a real sentence of the lesson with the whole predicate blanked, hint = meaning + form
   * cfg: { kinds: ['i','na','noun','verb'], forms: [...], only?: [kana words], counts?: {l1,l2,l3,l4} }
   * pool: the vocabulary cards learned so far. examples: [[jp, vi]] of the point.
   */
  const shuffled = (list, rnd) => { const a = list.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  function labelOf(card, form) { return form === 'te' && kindOf(card) === 'verb' ? VERB_LABEL_TE : LABELS[form] || form; }
  function shownWord(card) {
    const front = strip(card.front);
    const k = kana(card);
    return KANJI.test(front) && k && k !== front ? front + '（' + k + '）' : k || front;
  }
  // Answers also accepted with the kanji of the card (高くないです), when the kana stem is kept.
  function withKanji(card, answers) {
    const front = strip(card.front);
    const k = kana(card);
    if (!KANJI.test(front) || !k || / /.test(k)) return answers;
    const kind = kindOf(card);
    const kanaStem = kind === 'i' ? k.slice(0, -1) : kind === 'verb' ? k.replace(/ます$/, '') : k;
    const kanjiStem = kind === 'i' ? front.slice(0, -1) : kind === 'verb' ? front.replace(/ます$/, '') : front;
    const extra = answers.filter(a => a.startsWith(kanaStem)).map(a => kanjiStem + a.slice(kanaStem.length));
    return answers.concat(extra);
  }
  const cloze = (before, answers, after) => before + '{' + answers.join('|') + '}' + (after || '');
  const meaning = card => String(card.back || '').split(' · ')[0];

  // opts.show(card): how a word is written in a question (default kanji + reading). Lessons pass
  // kana-only for words whose kanji is not on the course's required Kanji list.
  function drills(cfg, pool, examples, rnd, opts) {
    const show = (opts && opts.show) || shownWord;
    const random = rnd || Math.random;
    const kinds = cfg.kinds || ['i', 'na'];
    const counts = Object.assign({ l1: 6, l2: 6, l3: 3, l4: 5 }, cfg.counts || {});
    const seenWords = new Set();
    const words = shuffled(pool.filter(c => kinds.includes(kindOf(c)) && (!cfg.only || cfg.only.includes(kana(c)))), random)
      .filter(c => { const k = kana(c); if (!k || seenWords.has(k)) return false; seenWords.add(k); return true; })
      .filter(c => cfg.forms.some(f => conjugate(c, f)));
    if (!words.length) return [];
    // offset: level 2 starts after the words used in level 1, so it reviews OTHER vocabulary.
    const pick = (n, offset) => Array.from({ length: n }, (_, j) => { const i = j + (offset || 0); return { card: words[i % words.length], form: cfg.forms[(i + Math.floor(i / words.length)) % cfg.forms.length] }; });
    const out = [];
    // 1. word given
    pick(counts.l1).forEach(({ card, form }) => {
      const ans = withKanji(card, conjugate(card, form));
      out.push({ type: 'cloze', level: 1, q: show(card) + ' → ' + labelOf(card, form) + ': ' + cloze('', ans), vi: 'Chia cả từ (gõ hiragana). Nghĩa: ' + meaning(card) });
    });
    // 2. meaning only
    shuffled(pick(Math.min(counts.l2, words.length * cfg.forms.length), counts.l1), random).forEach(({ card, form }) => {
      const ans = withKanji(card, conjugate(card, form));
      out.push({ type: 'cloze', level: 2, q: '「' + meaning(card) + '」 → ' + labelOf(card, form) + ': ' + cloze('', ans), vi: 'Nhớ lại từ tiếng Nhật có nghĩa này rồi chia.' });
    });
    // 3. traps
    shuffled(words, random).slice(0, counts.l3).forEach(card => {
      const form = cfg.forms[Math.floor(random() * cfg.forms.length)];
      const right = (conjugate(card, form) || [])[0];
      const wrong = shuffled(traps(card, form), random).slice(0, 3);
      if (!right || wrong.length < 2) return;
      const options = shuffled([right].concat(wrong), random);
      out.push({ type: 'choice', level: 3, q: show(card) + ' → ' + labelOf(card, form) + ': cách chia đúng là', options, answer: options.indexOf(right), why: 'Đúng: ' + right + '. Các lựa chọn khác là lỗi hay gặp.' });
    });
    // 4. real sentences of the lesson with the whole predicate blanked
    const forms = [];
    pool.filter(c => kinds.includes(kindOf(c))).forEach(card => cfg.forms.forEach(form => (conjugate(card, form) || []).forEach(text => {
      if (text.replace(/ /g, '').length >= 3) forms.push({ card, form, text });
    })));
    forms.sort((a, b) => b.text.length - a.text.length);
    const usedSentence = new Set();
    shuffled(examples || [], random).forEach(([jp, vi]) => {
      if (out.filter(x => x.level === 4).length >= counts.l4 || usedSentence.has(jp)) return;
      const hit = forms.find(f => jp.includes(f.text));
      if (!hit) return;
      usedSentence.add(jp);
      const ans = withKanji(hit.card, conjugate(hit.card, hit.form));
      // Blank every occurrence: an answer repeated later in the sentence would give it away.
      out.push({ type: 'cloze', level: 4, q: jp.split(hit.text).join('{' + ans.join('|') + '}'), vi: 'Gợi ý: ' + meaning(hit.card) + ' · ' + labelOf(hit.card, hit.form) + (vi ? ' — ' + vi : '') });
    });
    // no two identical questions
    const seenQ = new Set();
    return out.filter(x => { if (seenQ.has(x.q)) return false; seenQ.add(x.q); return true; });
  }

  /*
   * Exercises in SENTENCES (what a teacher would give), from all example sentences learned so far:
   *   A  the word is given with the form to use: "この へやは ＿＿。 (ひろい · phủ định)". The sentence's
   *      own predicate may be turned into the lesson's form (only predicate forms, so it stays grammatical).
   *   B  nothing given but the Vietnamese sentence: recall the word AND conjugate it. Only sentences
   *      already in the lesson's form, so the translation is right.
   * plus a couple of traps. sentences: [[jp, vi]]. Returns A items first (easier), then traps, then B.
   */
  const PRED_ADJ = ['pres', 'neg', 'past', 'pastneg'];
  const PRED_VERB = ['masu', 'masen', 'mashita', 'masendeshita'];
  function sentenceDrills(cfg, pool, sentences, rnd, opts) {
    const random = rnd || Math.random;
    const show = (opts && opts.show) || shownWord;
    const kinds = cfg.kinds || ['i', 'na'];
    const counts = Object.assign({ a: 8, b: 6, traps: 2 }, cfg.sentenceCounts || {});
    const words = pool.filter(c => kinds.includes(kindOf(c)) && (!cfg.only || cfg.only.includes(kana(c))));
    // every conjugated form of every word, longest first, to find which word / form a sentence uses
    const forms = [];
    words.forEach(card => {
      const all = kindOf(card) === 'verb' ? VERB_FORMS : ADJ_FORMS;
      all.forEach(form => (conjugate(card, form) || []).forEach(text => {
        if (text.replace(/ /g, '').length >= 3 && !(form === 'noun' && kindOf(card) === 'noun')) forms.push({ card, form, text });
      }));
    });
    forms.sort((a, b) => b.text.length - a.text.length);
    const blankAll = (jp, text, ans) => jp.split(text).join('{' + ans.join('|') + '}');
    const found = [];
    const seenJp = new Set();
    shuffled(sentences || [], random).forEach(([jp, vi]) => {
      if (!jp || seenJp.has(jp)) return;
      const hit = forms.find(f => jp.includes(f.text));
      if (!hit) return;
      seenJp.add(jp);
      found.push({ jp, vi, hit });
    });
    const A = [];
    const B = [];
    // variety: at most two sentences per word
    const perWord = {};
    found.forEach(({ jp, vi, hit }) => {
      const w = kana(hit.card);
      if ((perWord[w] = (perWord[w] || 0) + 1) > 2) return;
      const pred = kindOf(hit.card) === 'verb' ? PRED_VERB : PRED_ADJ;
      // B: the sentence is already in one of the lesson's forms
      // "Before a noun" is practised by slotDrills (adjective written, fill the slot): typing
      // the same い-adjective back would practise nothing.
      if (hit.form === 'noun') return;
      if (cfg.forms.includes(hit.form) && vi && B.length < counts.b) {
        B.push({ type: 'cloze', level: 4, q: blankAll(jp, hit.text, withKanji(hit.card, conjugate(hit.card, hit.form))),
          vi: '「' + vi + '」 — điền từ đúng nghĩa và chia đúng dạng.' });
        return;
      }
      if (A.length >= counts.a) return;
      // A: same form, or a predicate form turned into one of the lesson's predicate forms
      let target = cfg.forms.includes(hit.form) ? hit.form : null;
      const turnable = pred.includes(hit.form) && !/……/.test(jp) && jp.trim().replace(/[。？?]$/, '').endsWith(hit.text.replace(/ /g, ' ')) ;
      const goals = cfg.forms.filter(f => pred.includes(f));
      if (!target && turnable && goals.length) target = goals[Math.floor(random() * goals.length)];
      if (!target || target === 'noun') return;
      const ans = withKanji(hit.card, conjugate(hit.card, target));
      A.push({ type: 'cloze', level: 1, q: blankAll(jp, hit.text, ans), vi: 'Dùng: ' + show(hit.card) + ' · chia ' + labelOf(hit.card, target) + (target === hit.form && vi ? ' — ' + vi : '') });
    });
    // traps on words used in these sentences (the forms learners really get wrong)
    const T = [];
    shuffled(found, random).forEach(({ hit }) => {
      if (T.length >= counts.traps) return;
      const form = cfg.forms.includes(hit.form) ? hit.form : cfg.forms[0];
      const right = (conjugate(hit.card, form) || [])[0];
      const wrong = shuffled(traps(hit.card, form), random).slice(0, 3);
      if (!right || wrong.length < 2 || T.some(t => t.q.startsWith(show(hit.card) + ' '))) return;
      const options = shuffled([right].concat(wrong), random);
      T.push({ type: 'choice', level: 3, q: show(hit.card) + ' → ' + labelOf(hit.card, form) + ': cách chia đúng là', options, answer: options.indexOf(right), why: 'Đúng: ' + right + '.' });
    });
    const seenQ = new Set();
    return A.concat(T, B).filter(x => { if (seenQ.has(x.q)) return false; seenQ.add(x.q); return true; });
  }

  /*
   * "Adjective before a noun": the WHOLE adjective is written, the blank is the slot between it
   * and the noun. い-adjective: nothing goes there (empty + Enter is right, な is wrong);
   * な-adjective: な. This is exactly the rule of the point, without retyping the word.
   * From the sentences learned so far; i and na alternate so both cases are practised.
   */
  const SLOT_EDGE = '(^|[\\s、。「」…])';
  const NOUN_START = '(?=[ぁ-ゖァ-ヺー一-鿿々])';
  function slotDrills(pool, sentences, rnd, opts) {
    const random = rnd || Math.random;
    const max = (opts && opts.max) || 6;
    const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const words = [];
    pool.filter(c => ['i', 'na'].includes(kindOf(c))).forEach(card => {
      const kind = kindOf(card);
      [kana(card), strip(card.front).replace(/（な）|\(な\)/, '')].filter(Boolean).forEach(w => {
        if (!words.some(x => x.w === w)) words.push({ w, kind });
      });
    });
    words.sort((a, b) => b.w.length - a.w.length);
    const found = { i: [], na: [] };
    const seen = new Set();
    shuffled(sentences || [], random).forEach(([jp, vi]) => {
      if (!jp || seen.has(jp)) return;
      for (const { w, kind } of words) {
        // い: "ふるい おてら" (a space, then the noun). な: "しずかな まち" / "しずかなまち".
        const re = new RegExp(SLOT_EDGE + esc(w) + (kind === 'na' ? 'な\\s*' : '\\s+') + NOUN_START);
        const m = jp.match(re);
        if (!m || /^で[すし]/.test(jp.slice(m.index + m[0].length))) continue;
        seen.add(jp);
        const start = m.index + m[1].length;
        const q = jp.slice(0, start) + w + ' {' + (kind === 'na' ? 'な' : '') + '} ' + jp.slice(m.index + m[0].length);
        found[kind].push({ type: 'cloze', level: 2, kind: 'slot', q,
          vi: 'Giữa tính từ và danh từ cần thêm gì? Không cần thì để trống rồi bấm Enter.' + (vi ? ' — ' + vi : '') });
        return;
      }
    });
    const out = [];
    for (let k = 0; out.length < max && (k < found.i.length || k < found.na.length); k++) {
      if (found.i[k]) out.push(found.i[k]);
      if (found.na[k] && out.length < max) out.push(found.na[k]);
    }
    return out;
  }

  return { kindOf, kana, strip, conjugate, teForm, group, traps, drills, sentenceDrills, slotDrills, LABELS, ADJ_FORMS, VERB_FORMS, VERB_LABEL_TE };
});
