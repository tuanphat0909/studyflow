const { test } = require('node:test');
const assert = require('node:assert/strict');
const C = require('../src/core/conj.js');

const card = (front, reading) => ({ front, reading: reading || '', back: '' });

test('word kinds: い adjectives, な adjectives, verbs, nouns that end in い', () => {
  assert.equal(C.kindOf(card('高い', 'たかい')), 'i');
  assert.equal(C.kindOf(card('おいしい')), 'i');
  assert.equal(C.kindOf(card('静か（な）', 'しずか')), 'na');
  assert.equal(C.kindOf(card('きれい（な）')), 'na');
  assert.equal(C.kindOf(card('食べます［食べる］', 'たべます')), 'verb');
  assert.equal(C.kindOf(card('時計', 'とけい')), 'noun');
  assert.equal(C.kindOf(card('ぐらい')), 'noun');
  assert.equal(C.kindOf(card('先生', 'せんせい')), 'noun');
});

test('い adjectives keep the whole word in the answer; いい is irregular', () => {
  assert.deepEqual(C.conjugate(card('高い', 'たかい'), 'neg'), ['たかくないです', 'たかくありません']);
  assert.deepEqual(C.conjugate(card('高い', 'たかい'), 'past'), ['たかかったです']);
  assert.deepEqual(C.conjugate(card('高い', 'たかい'), 'pastneg'), ['たかくなかったです', 'たかくありませんでした']);
  assert.deepEqual(C.conjugate(card('高い', 'たかい'), 'te'), ['たかくて']);
  assert.deepEqual(C.conjugate(card('いい'), 'neg'), ['よくないです', 'よくありません']);
  assert.deepEqual(C.conjugate(card('いい'), 'past'), ['よかったです']);
  assert.deepEqual(C.conjugate(card('天気がいい', 'てんきがいい'), 'past'), ['てんきがよかったです']);
});

test('な adjectives and nouns', () => {
  const shizuka = card('静か（な）', 'しずか');
  assert.equal(C.conjugate(shizuka, 'neg')[0], 'しずかじゃありません');
  assert.ok(C.conjugate(shizuka, 'neg').includes('しずかではありません'));
  assert.equal(C.conjugate(shizuka, 'past')[0], 'しずかでした');
  assert.equal(C.conjugate(shizuka, 'pastneg')[0], 'しずかじゃありませんでした');
  assert.equal(C.conjugate(shizuka, 'noun')[0], 'しずかな');
  assert.equal(C.conjugate(shizuka, 'te')[0], 'しずかで');
  assert.equal(C.conjugate(card('きれい（な）'), 'neg')[0], 'きれいじゃありません', 'きれい is な, not い');
  assert.equal(C.conjugate(card('雨', 'あめ'), 'past')[0], 'あめでした');
});

test('verb groups and て form, including the traps', () => {
  const te = (f, r) => C.teForm(card(f, r));
  assert.equal(te('食べます［食べる］', 'たべます'), 'たべて');
  assert.equal(te('見ます［見る］', 'みます'), 'みて');
  assert.equal(te('起きます［起きる］', 'おきます'), 'おきて');
  assert.equal(te('置きます', 'おきます'), 'おいて');
  assert.equal(te('行きます［行く］', 'いきます'), 'いって');
  assert.equal(te('帰ります［帰る］', 'かえります'), 'かえって');
  assert.equal(te('入ります', 'はいります'), 'はいって');
  assert.equal(te('切ります', 'きります'), 'きって');
  assert.equal(te('借ります', 'かります'), 'かりて');
  assert.equal(te('飲みます［飲む］', 'のみます'), 'のんで');
  assert.equal(te('遊びます', 'あそびます'), 'あそんで');
  assert.equal(te('書きます', 'かきます'), 'かいて');
  assert.equal(te('出します', 'だします'), 'だして');
  assert.equal(te('待ちます［待つ］', 'まちます'), 'まって');
  assert.equal(te('買います［買う］', 'かいます'), 'かって');
  assert.equal(te('掃除します', 'そうじします'), 'そうじして');
  assert.equal(te('シャワーを浴びます', 'シャワーを あびます'), 'シャワーを あびて');
  assert.equal(te('勉強します［勉強する］', 'べんきょうします'), 'べんきょうして');
});

test('verb ます forms', () => {
  const nomu = card('飲みます［飲む］', 'のみます');
  assert.deepEqual(C.conjugate(nomu, 'masendeshita'), ['のみませんでした']);
  assert.deepEqual(C.conjugate(nomu, 'tai'), ['のみたいです']);
  assert.deepEqual(C.conjugate(nomu, 'nagara'), ['のみながら']);
  assert.equal(C.conjugate(nomu, 'teimasu')[0], 'のんでいます');
  assert.equal(C.conjugate(nomu, 'tekudasai')[0], 'のんでください');
});

test('traps never contain the right answer', () => {
  for (const [c, f] of [[card('いい'), 'neg'], [card('高い', 'たかい'), 'past'], [card('静か（な）', 'しずか'), 'neg'], [card('行きます［行く］', 'いきます'), 'te']]) {
    const right = C.conjugate(c, f);
    const wrong = C.traps(c, f);
    assert.ok(wrong.length >= 2);
    wrong.forEach(w => assert.ok(!right.includes(w), w));
  }
});

test('phrases and compound verbs conjugate on their last verb', () => {
  assert.equal(C.teForm(card('シャワーを浴びます', 'シャワーを あびます')), 'シャワーを あびて');
  assert.equal(C.teForm(card('持って来ます', 'もってきます')), 'もってきて');
  assert.equal(C.teForm(card('持って行きます', 'もっていきます')), 'もっていって');
  assert.equal(C.kindOf(card('ください')), 'noun');
  assert.equal(C.kindOf(card('を２つください')), 'noun');
});

test('graded drills: 4 levels, whole-word answers, level 2 reviews other words, no answer left visible', () => {
  const K = require('../src/core/check.js');
  const pool = [['高い', 'たかい', 'Đắt'], ['安い', 'やすい', 'Rẻ'], ['新しい', 'あたらしい', 'Mới'], ['古い', 'ふるい', 'Cũ'], ['静か（な）', 'しずか', 'Yên tĩnh'], ['暇（な）', 'ひま', 'Rảnh'], ['いい', '', 'Tốt'], ['おいしい', '', 'Ngon']]
    .map(([front, reading, back], i) => ({ id: 'w' + i, front, reading, back, tags: ['Bài 5'] }));
  const examples = [['きのうの ごはんは おいしかったですか。……はい、おいしかったです。', 'Hôm qua cơm ngon không?'], ['きのうは ひまでした。', 'Hôm qua rảnh.']];
  const list = C.drills({ kinds: ['i', 'na'], forms: ['past', 'pastneg'], counts: { l1: 4, l2: 4, l3: 2, l4: 2 } }, pool, examples, () => 0.3);
  assert.deepEqual([...new Set(list.map(x => x.level))].sort(), [1, 2, 3, 4]);
  const l1Words = list.filter(x => x.level === 1).map(x => x.q.split(' → ')[0]);
  const l2 = list.filter(x => x.level === 2);
  assert.ok(l2.length >= 1);
  list.filter(x => x.type === 'cloze').forEach(x => {
    const c = K.parseCloze(x.q);
    assert.ok(c.blanks.every(b => K.checkText(b[0], b)), x.q);
    assert.ok(c.blanks[0][0].length >= 5 && !/^(く|かった|じゃ|では|でした)/.test(c.blanks[0][0]), 'whole word, not just the ending: ' + x.q);
  });
  const repeated = list.find(x => x.level === 4 && x.q.includes('ごはん'));
  if (repeated) assert.ok(!repeated.q.replace(/\{[^}]*\}/g, '').includes('おいしかった'), 'answer must not stay visible');
  assert.equal(new Set(list.map(x => x.q)).size, list.length, 'no duplicates');
  assert.ok(l1Words.length === 4);
});

test('sentence drills: A gives the word and form, B gives only Vietnamese; answers stay hidden', () => {
  const K = require('../src/core/check.js');
  const pool = [['広い', 'ひろい', 'Rộng'], ['面白い', 'おもしろい', 'Hay'], ['静か（な）', 'しずか', 'Yên tĩnh'], ['いい', '', 'Tốt']]
    .map(([front, reading, back], i) => ({ id: 'w' + i, front, reading, back, tags: ['Bài 4'] }));
  const sentences = [
    ['この へやは ひろいです。', 'Phòng này rộng.'],
    ['えいがは おもしろくないです。', 'Phim không hay.'],
    ['この まちは しずかじゃありません。', 'Thành phố này không yên tĩnh.'],
    ['しずかな こうえんです。', 'Là công viên yên tĩnh.'],
  ];
  const list = C.sentenceDrills({ kinds: ['i', 'na'], forms: ['neg'] }, pool, sentences, () => 0.4, { show: c => C.kana(c) });
  const A = list.filter(x => x.level === 1);
  const B = list.filter(x => x.level === 4);
  assert.ok(A.length >= 1 && B.length >= 2, JSON.stringify(list.map(x => x.q)));
  B.forEach(x => {
    assert.match(x.vi, /không/, 'B uses sentences already in the negative, so the Vietnamese matches');
    assert.ok(!/Dùng:/.test(x.vi), 'B does not give the word');
  });
  A.forEach(x => assert.match(x.vi, /^Dùng: .+ · chia phủ định/));
  // the affirmative "ひろいです" was turned into the negative; "しずかな こうえん" (not a predicate) was not
  assert.ok(list.some(x => x.q === 'この へやは {ひろくないです|ひろくありません|広くないです|広くありません}。'));
  assert.ok(!list.some(x => x.q.startsWith('{しずか')));
  list.filter(x => x.type === 'cloze').forEach(x => {
    const c = K.parseCloze(x.q);
    assert.ok(c.blanks.every(b => K.checkText(b[0], b)), x.q);
  });
});

test('slotDrills: whole adjective written, only the slot before the noun is blank', () => {
  const K = require('../src/core/check.js');
  const pool = [
    { id: 'f', front: 'ふるい', reading: '', back: 'Cũ' },
    { id: 's', front: 'しずか（な）', reading: '', back: 'Yên tĩnh' },
  ];
  const sents = [['ふるい おてらです。', 'Là ngôi chùa cổ.'], ['しずかな まちです。', 'Là thành phố yên tĩnh.'], ['この まちは しずかです。', '']];
  const list = C.slotDrills(pool, sents, () => 0.3);
  const qs = list.map(x => x.q).sort();
  assert.deepEqual(qs, ['しずか {な} まちです。', 'ふるい {} おてらです。']);
  const i = K.parseCloze(list.find(x => x.q.startsWith('ふるい')).q).blanks[0];
  assert.equal(K.checkText('', i), true, 'empty is right for an い-adjective');
  assert.equal(K.checkText('な', i), false, 'な is wrong for an い-adjective');
  const na = K.parseCloze(list.find(x => x.q.startsWith('しずか')).q).blanks[0];
  assert.equal(K.checkText('な', na), true);
  assert.equal(K.checkText('', na), false);
});
