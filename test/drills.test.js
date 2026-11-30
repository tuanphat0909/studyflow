const { test } = require('node:test');
const assert = require('node:assert/strict');
const D = require('../src/core/drills.js');

const pool = [
  { id: 'a', front: '高い', reading: 'たかい', back: 'Cao, đắt' },
  { id: 'b', front: '安い', reading: 'やすい', back: 'Rẻ' },
  { id: 'c', front: '新しい', reading: 'あたらしい', back: 'Mới' },
  { id: 'd', front: '古い', reading: 'ふるい', back: 'Cũ' },
  { id: 'e', front: 'ビル', reading: '', back: 'Tòa nhà' },
  { id: 'k', front: '東', reading: 'ひがし', back: 'Phía đông · ĐÔNG' },
];

test('meaning / word / reading choices: 4 distinct options with the right one inside', () => {
  for (const kind of ['meaning', 'word', 'reading']) {
    const q = D.choice(pool[0], pool, kind);
    assert.equal(q.options.length, 4, kind);
    assert.equal(new Set(q.options).size, 4, kind);
    assert.equal(q.options[q.answer], kind === 'meaning' ? 'Cao, đắt' : kind === 'word' ? '高い' : 'たかい');
  }
});

test('reading choices only use cards that have a reading', () => {
  const q = D.choice(pool[0], pool, 'reading');
  assert.ok(!q.options.includes(''));
});

test('typing the word: kana reading or the written word are both accepted', () => {
  assert.deepEqual(D.typeAccept(pool[0]).sort(), ['たかい', '高い'].sort());
  assert.deepEqual(D.typeAccept({ front: '行きます［行く］', reading: 'いきます', back: 'Đi' }).sort(), ['いきます', '行きます'].sort());
  assert.deepEqual(D.typeAccept({ front: '（お）名前', reading: '（お）なまえ', back: 'Tên' }).sort(), ['おなまえ', 'なまえ', 'お名前', '名前'].sort());
});

test('kanji cards split meaning and Hán Việt', () => {
  assert.deepEqual(D.kanjiParts(pool[5]), { meaning: 'Phía đông', hanviet: 'ĐÔNG' });
  assert.deepEqual(D.kanjiParts(pool[0]), { meaning: 'Cao, đắt', hanviet: '' });
});

test('matching game: n pairs, words and meanings shuffled independently', () => {
  const m = D.matchSet(pool.slice(0, 5), 5);
  assert.equal(m.left.length, 5);
  assert.equal(m.right.length, 5);
  assert.deepEqual(m.left.map(x => x.id).sort(), m.right.map(x => x.id).sort());
});

test('sentence reordering keeps punctuation with its word and checks the order', () => {
  const r = D.reorder('きのう ともだちに あいました。');
  assert.deepEqual(r.tokens.slice().sort(), ['あいました。', 'きのう', 'ともだちに'].sort());
  assert.equal(D.checkReorder(['きのう', 'ともだちに', 'あいました。'], r), true);
  assert.equal(D.checkReorder(['ともだちに', 'きのう', 'あいました。'], r), false);
  assert.equal(D.reorder('ひとつ。'), null); // too short to reorder
});

test('ruby splits kanji and kana so furigana sits on the kanji only', () => {
  assert.deepEqual(D.ruby('高い', 'たかい'), [['高', 'たか'], ['い', '']]);
  assert.deepEqual(D.ruby('お名前', 'おなまえ'), [['お', ''], ['名前', 'なまえ']]);
  assert.deepEqual(D.ruby('ビル', ''), [['ビル', '']]);
  assert.deepEqual(D.ruby('食べます［食べる］', 'たべます'), [['食', 'た'], ['べます', '']]);
});

// ---------- exercises generated from example sentences ----------
test('markers: the kana grammar pieces named in the form', () => {
  assert.deepEqual(D.markers(['N1 は N2 です。', 'N1 は N2 では ありません。']).sort(), ['ありません', 'です', 'では', 'は'].sort());
  // Endings glued to a placeholder are not pieces to blank (V-ます, A-い, A-くて).
  assert.deepEqual(D.markers(['V-ます → V-ました', 'V-ません → V-ませんでした']), []);
  assert.deepEqual(D.markers(['A-い + N', 'A-い → A-くて、A']), []);
  assert.deepEqual(D.markers(['N1 から N2 まで']).sort(), ['から', 'まで'].sort());
});

test('markerCloze blanks the longest grammar piece found in the sentence', () => {
  const ex = D.markerCloze(['わたしは がくせいでは ありません。', 'Tôi không phải sinh viên.'], ['は', 'では', 'ありません']);
  assert.equal(ex.type, 'cloze');
  assert.equal(ex.q, 'わたしは がくせいでは {ありません}。');
  // Never in the middle of a word: the い of おいしい, the で of でんしゃ, the か of かばん.
  assert.equal(D.markerCloze(['おいしい ラーメンです。', 'Là món mì ngon.'], ['い']), null);
  assert.equal(D.markerCloze(['でんしゃで いきます。', 'Đi bằng tàu.'], ['で']).q, 'でんしゃ{で} いきます。');
  assert.equal(D.markerCloze(['かばんは ここですか。', 'Cặp ở đây à?'], ['か']).q, 'かばんは ここです{か}。');
  assert.equal(D.markerCloze(['こんにちは。', 'Xin chào'], ['ました']), null);
});

test('vocabInSentence asks the meaning of a lesson word used in the sentence', () => {
  const cards = [
    { id: 'a', front: 'がくせい', reading: '', back: 'Học sinh' },
    { id: 'b', front: '先生', reading: 'せんせい', back: 'Giáo viên' },
    { id: 'c', front: '本', reading: 'ほん', back: 'Sách' },
    { id: 'd', front: 'ペン', reading: '', back: 'Bút' },
    { id: 'e', front: 'くつ', reading: '', back: 'Giày' },
  ];
  const ex = D.vocabInSentence(['わたしは がくせいです。', 'Tôi là sinh viên.'], cards);
  assert.equal(ex.type, 'choice');
  assert.equal(ex.options[ex.answer], 'Học sinh');
  assert.match(ex.q, /がくせい/);
});

test('fromExamples produces several exercise types per sentence', () => {
  const g = { form: ['N1 は N2 です。'], examples: [['わたしは がくせいです。', 'Tôi là sinh viên.'], ['リンさんは せんせいです。', 'Linh là giáo viên.'], ['これは ほんです。', 'Đây là sách.'], ['あれは ペンです。', 'Kia là bút.']] };
  const cards = [{ id: 'a', front: 'がくせい', reading: '', back: 'Học sinh' }, { id: 'b', front: 'せんせい', reading: '', back: 'Giáo viên' }, { id: 'c', front: 'ほん', reading: '', back: 'Sách' }, { id: 'd', front: 'ペン', reading: '', back: 'Bút' }];
  const list = D.fromExamples(g, cards, []);
  const types = new Set(list.map(x => x.kind));
  for (const k of ['cloze', 'pick', 'listen']) assert.ok(types.has(k), 'missing ' + k);
  assert.ok(!types.has('word'), 'grammar exercises must not ask word meanings');
  assert.ok(list.length >= 12, 'only ' + list.length);
});

// ---------- confusable distractors (user rule: related, and only from the curriculum) ----------
const lesson = [
  { id: 't1', front: '高い', reading: 'たかい', back: 'Cao, đắt', tags: ['Bài 4', 'Địa điểm và tính từ'] },
  { id: 't2', front: '安い', reading: 'やすい', back: 'Rẻ', tags: ['Bài 4', 'Địa điểm và tính từ'] },
  { id: 't3', front: '低い', reading: 'ひくい', back: 'Thấp', tags: ['Bài 4', 'Địa điểm và tính từ'] },
  { id: 't4', front: '新しい', reading: 'あたらしい', back: 'Mới', tags: ['Bài 4', 'Địa điểm và tính từ'] },
  { id: 'v1', front: '行きます', reading: 'いきます', back: 'Đi', tags: ['Bài 3', 'Sinh hoạt'] },
  { id: 'v2', front: '来ます', reading: 'きます', back: 'Đến', tags: ['Bài 3', 'Sinh hoạt'] },
  { id: 'n1', front: '駅', reading: 'えき', back: 'Nhà ga', tags: ['Bài 4', 'Phương hướng'] },
  { id: 'n2', front: 'ビル', reading: '', back: 'Tòa nhà', tags: ['Bài 4', 'Địa điểm'] },
  { id: 'n3', front: '電車', reading: 'でんしゃ', back: 'Tàu điện', tags: ['Bài 4', 'Phương hướng'] },
  { id: 'n4', front: '車', reading: 'くるま', back: 'Ô tô', tags: ['Bài 4', 'Phương hướng'] },
];

test('distractors come from the same kind of word: an い-adjective gets other い-adjectives', () => {
  for (let i = 0; i < 20; i++) {
    const q = D.choice(lesson[0], lesson, 'meaning');
    const wrong = q.options.filter((_, k) => k !== q.answer);
    assert.deepEqual(wrong.slice().sort(), ['Mới', 'Rẻ', 'Thấp'].sort(), 'got ' + wrong.join(', '));
  }
});

test('words sharing a kanji are preferred as distractors (車 vs 電車)', () => {
  const picks = new Set();
  for (let i = 0; i < 20; i++) {
    const q = D.choice(lesson[9], lesson, 'meaning');
    q.options.forEach(o => picks.add(o));
  }
  assert.ok(picks.has('Tàu điện'));
});

test('distractors never come from outside the given (curriculum) pool and are shuffled', () => {
  const backs = new Set(lesson.map(c => c.back));
  const positions = new Set();
  for (let i = 0; i < 30; i++) {
    const q = D.choice(lesson[4], lesson, 'meaning');
    q.options.forEach(o => assert.ok(backs.has(o)));
    positions.add(q.answer);
  }
  assert.ok(positions.size > 1, 'right answer always in the same place');
});

// ---------- answering a spoken question about yourself ----------
const gakusei = { type: 'yn', noun: true, noFree: true, q: 'がくせいですか。', yes: ['がくせいです'], no: ['がくせいでは ありません', 'がくせいじゃ ありません'] };
const qaCards = [{ id: 'g', front: '学生', reading: 'がくせい', back: 'Sinh viên' }];

test('yes/no question: both true answers are accepted, kanji counts as its reading', () => {
  for (const a of ['はい、がくせいです。', 'はい、そうです', 'いいえ、がくせいじゃありません。', 'いいえ、がくせいではありません', 'いいえ、ちがいます', 'はい、学生です。', 'いいえ、かいしゃいんです。'])
    assert.equal(D.checkQa(gakusei, a, qaCards).ok, true, a);
});

test('yes/no question: the exact mistake is named', () => {
  assert.match(D.checkQa(gakusei, 'がくせいです').problem, /はい .*いいえ/);
  assert.match(D.checkQa(gakusei, 'はい、がくせいではありません').problem, /khẳng định/);
  assert.match(D.checkQa(gakusei, 'いいえ、がくせいです').problem, /phủ định/);
  assert.match(D.checkQa(gakusei, 'いいえ、がくせいありません').problem, /では/);
  assert.equal(D.checkQa(gakusei, '').ok, false);
});

test('verb yes/no question and question-word question', () => {
  const verb = { type: 'yn', q: 'テニスを しますか。', yes: ['します', 'テニスを します'], no: ['しません', 'テニスは しません'] };
  assert.equal(D.checkQa(verb, 'はい、します').ok, true);
  assert.equal(D.checkQa(verb, 'いいえ、しません。').ok, true);
  assert.equal(D.checkQa(verb, 'いいえ、します').ok, false);
  const wh = { type: 'wh', q: 'おくには どちらですか。', models: ['ベトナムです。'], end: ['です'] };
  assert.equal(D.checkQa(wh, 'ベトナムです').ok, true);
  assert.match(D.checkQa(wh, 'はい、ベトナムです').problem, /không trả lời bằng はい/);
  assert.match(D.checkQa(wh, 'ベトナム').problem, /です/);
  assert.deepEqual(D.checkQa(wh, 'x').models, ['ベトナムです。']);
});

// ---------- "which sentence means …?": near misses, not random sentences ----------
const b1 = [
  { id: 'a', front: 'きょうし', reading: '', back: 'Giáo viên', tags: ['Bài 1', 'Nghề'] },
  { id: 'b', front: 'かいしゃいん', reading: '', back: 'Nhân viên công ty', tags: ['Bài 1', 'Nghề'] },
  { id: 'c', front: 'しゃいん', reading: '', back: 'Nhân viên', tags: ['Bài 1', 'Nghề'] },
  { id: 'd', front: 'いしゃ', reading: '', back: 'Bác sĩ', tags: ['Bài 1', 'Nghề'] },
  { id: 'e', front: 'がくせい', reading: '', back: 'Học sinh', tags: ['Bài 1', 'Nghề'] },
];

test('near misses keep the sentence and change one thing, so the whole sentence must be read', () => {
  const jp = 'やまださんは きょうしでは ありません。かいしゃいんです。';
  for (let i = 0; i < 20; i++) {
    const wrong = D.nearMisses(jp, b1, [], 3);
    assert.equal(wrong.length, 3);
    assert.ok(!wrong.includes(jp));
    wrong.forEach(w => assert.ok(w.startsWith('やまださん'), 'every option keeps the name: ' + w));
    assert.ok(wrong.includes('やまださんは きょうしです。かいしゃいんです。'), 'negation flipped');
    wrong.forEach(w => assert.ok(!/。しゃいんです|かいしゃしゃいん|かいいしゃ/.test(w), 'no word cut in half: ' + w));
  }
});

test('pick question: right sentence inside, 4 distinct options', () => {
  const q = D.pickQuestion(['わたしも がくせいです。', 'Tôi cũng là học sinh.'], b1, [], 'pick');
  assert.equal(q.options.length, 4);
  assert.equal(new Set(q.options).size, 4);
  assert.equal(q.options[q.answer], 'わたしも がくせいです。');
});

test('a swapped word uses the same script as the sentence (no kanji inside an all-kana sentence)', () => {
  const mixed = b1.concat([{ id: 'k', front: '社員', reading: 'しゃいん', back: 'Nhân viên', tags: ['Bài 1', 'Nghề'] }]);
  for (let i = 0; i < 30; i++) D.nearMisses('わたしは きょうしです。', mixed, [], 3).forEach(w => assert.ok(!/[一-鿿]/.test(w), w));
});

test('word-in-sentence quotes the word as the sentence writes it (kana sentence → kana word)', () => {
  const cards = [{ id: 's', front: '先生', reading: 'せんせい', back: 'Thầy/Cô giáo' }, { id: 'a', front: 'がくせい', reading: '', back: 'Học sinh' }, { id: 'b', front: '大学', reading: 'だいがく', back: 'Trường đại học' }, { id: 'c', front: '国', reading: 'くに', back: 'Đất nước' }];
  for (let i = 0; i < 20; i++) {
    const ex = D.vocabInSentence(['わたしは せんせいでは ありません。', ''], cards);
    assert.match(ex.q, /từ 「せんせい」/);
    assert.ok(!ex.q.includes('先生'));
  }
});
