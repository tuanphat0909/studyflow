const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const O = require('../src/core/outline.js');

test('PDF bookmarks win when present', () => {
  const r = O.unitsFromDocument({ name: 'x.pdf', pages: ['a', 'b', 'c', 'd'], outline: ['Intro', 'Body'] });
  assert.equal(r.method, 'bookmarks');
  assert.deepEqual(r.units, [{ title: 'x · Intro', size: 2 }, { title: 'x · Body', size: 2 }]);
});

test('Japanese textbooks are split by 第N課 page markers', () => {
  const pages = ['cover', 'x 第１課 ことば', 'y', 'z 第２課', 'w'];
  const r = O.unitsFromDocument({ name: 'vocab.pdf', pages });
  assert.equal(r.method, 'lessons');
  assert.deepEqual(r.units, [{ title: 'Bài 1', size: 2 }, { title: 'Bài 2', size: 2 }]);
});

test('a numbered Contents list near the start becomes the units', () => {
  const pages = ['Chapter 2', 'Contents\n1. The limit of a function\n2. One-Sided Limits\n3. Limit laws\nLai Văn Phút\nChapter 2', 'x', 'y'];
  const r = O.unitsFromDocument({ name: 'Chapter 2. Limits and continuity.pdf', pages });
  assert.equal(r.method, 'contents');
  assert.deepEqual(r.units.map(u => u.title), [
    'Ch2 · The limit of a function',
    'Ch2 · One-Sided Limits',
    'Ch2 · Limit laws',
  ]);
});

test('numbering has to continue, so stray numbered lines are not swallowed', () => {
  const pages = ['Contents\n1. A\n2. B\n7. Not part of it'];
  assert.deepEqual(O.unitsFromDocument({ name: 'f.pdf', pages }).units.map(u => u.title), ['f · A', 'f · B']);
});

test('DOCX headings at the top level become units', () => {
  const r = O.unitsFromDocument({ name: 'notes.docx', headings: [{ level: 1, text: 'Unit 4' }, { level: 2, text: 'sub' }, { level: 1, text: 'Unit 5' }] });
  assert.equal(r.method, 'headings');
  assert.deepEqual(r.units.map(u => u.title), ['Unit 4', 'Unit 5']);
});

test('long slide decks are grouped about 8 slides per unit', () => {
  const slides = Array.from({ length: 20 }, (_, i) => 'Slide ' + (i + 1));
  const r = O.unitsFromDocument({ name: 'L5.pptx', slides });
  assert.equal(r.method, 'slides');
  assert.equal(r.units.length, 3);
  assert.equal(r.units[2].size, 4);
});

test('anything else falls back to one unit per file', () => {
  const r = O.unitsFromDocument({ name: 'scan.pdf', pages: ['', '', ''] });
  assert.deepEqual(r, { method: 'file', units: [{ title: 'scan', size: 3 }] });
});

test('the editable "title | size" text round-trips', () => {
  const units = [{ title: 'Bài 1', size: 2 }, { title: 'Ch2 · Limits', size: 13.75 }];
  assert.deepEqual(O.fromText(O.toText(units)), [{ title: 'Bài 1', size: 2 }, { title: 'Ch2 · Limits', size: 13.8 }]);
  assert.deepEqual(O.fromText('\n  Only a title  \n | 3'), [{ title: 'Only a title', size: 1 }]);
});

// Real course material, when it is on this machine (skipped elsewhere, e.g. in CI).
const REAL = process.env.STUDYFLOW_TEXT_DIR;
test('real MAE101 chapter text yields its contents list', { skip: !REAL }, () => {
  const raw = fs.readFileSync(REAL + '/Chapter 2. Limits and continuity.pdf.txt', 'utf8');
  const pages = raw.split(/=== page \d+ ===/).slice(1);
  const r = O.unitsFromDocument({ name: 'Chapter 2. Limits and continuity.pdf', pages });
  assert.equal(r.method, 'contents');
  assert.equal(r.units.length, 6);
});

test('UNIT N markers split a document without headings (kanji tables)', () => {
  const r = O.unitsFromDocument({ name: 'Kanji.docx', pages: ['UNIT 4 | UNIT 4\nĐÔNG | 東\nUNIT 5\nx\ny'] });
  assert.equal(r.method, 'units');
  assert.deepEqual(r.units.map(u => u.title), ['Bài 4', 'Bài 5']);
});
