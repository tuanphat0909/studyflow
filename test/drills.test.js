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
  assert.deepEqual(D.markers(['V-ます → V-ました', 'V-ません → V-ませんでした']).sort(), ['ます', 'ました', 'ません', 'ませんでした'].sort());
});

test('markerCloze blanks the longest grammar piece found in the sentence', () => {
  const ex = D.markerCloze(['きのう テレビを みませんでした。', 'Hôm qua tôi đã không xem TV.'], ['ました', 'ませんでした']);
  assert.equal(ex.type, 'cloze');
  assert.equal(ex.q, 'きのう テレビを み{ませんでした}。');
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
  for (const k of ['cloze', 'pick', 'listen', 'word']) assert.ok(types.has(k), 'missing ' + k);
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
