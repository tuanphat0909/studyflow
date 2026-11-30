const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { listPacks, validatePack } = require('../src/main/packs.js');

function tmpDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'sf-packs-')); }

test('a valid pack is loaded with its cards and problems', () => {
  const dir = tmpDir();
  fs.writeFileSync(path.join(dir, 'a.json'), JSON.stringify({
    app: 'StudyFlow', kind: 'pack', id: 'a', subjectId: 'mae101', title: 'A',
    cards: [{ id: 'c1', tags: ['Ch1'], front: 'x', back: 'y' }],
    problems: [{ id: 'p1', tags: ['Ch1'], question: 'q', answer: 'a' }],
  }));
  const [pack] = listPacks(dir);
  assert.equal(pack.subjectId, 'mae101');
  assert.equal(pack.cards.length, 1);
  assert.equal(pack.problems.length, 1);
});

test('malformed cards are dropped, not the whole pack', () => {
  const pack = validatePack({ app: 'StudyFlow', kind: 'pack', id: 'a', subjectId: 's',
    cards: [{ id: 'ok', front: 'f', back: 'b' }, { id: 'bad', front: '' }, null, { front: 'no id', back: 'b' }] }, 'x.json');
  assert.deepEqual(pack.cards.map(c => c.id), ['ok']);
});

test('non-pack JSON and broken files are ignored', () => {
  const dir = tmpDir();
  fs.writeFileSync(path.join(dir, 'other.json'), JSON.stringify({ hello: 1 }));
  fs.writeFileSync(path.join(dir, 'broken.json'), '{ not json');
  fs.writeFileSync(path.join(dir, 'notes.txt'), 'x');
  assert.deepEqual(listPacks(dir), []);
  assert.deepEqual(listPacks(path.join(dir, 'missing')), []);
});

test('external app links must point to an existing local .html file', () => {
  const dir = tmpDir();
  fs.writeFileSync(path.join(dir, 'app.html'), '<p>ok</p>');
  const base = { app: 'StudyFlow', kind: 'pack', id: 'a', subjectId: 's', cards: [] };
  const file = path.join(dir, 'a.json');
  assert.ok(validatePack(Object.assign({}, base, { external: { path: 'app.html' } }), file).external);
  assert.equal(validatePack(Object.assign({}, base, { external: { path: 'C:/Windows/notepad.exe' } }), file).external, null);
  assert.equal(validatePack(Object.assign({}, base, { external: { path: 'missing.html' } }), file).external, null);
});

test('curricula keep their exam date (plans must stop at the exam)', () => {
  const { listCurricula } = require('../src/main/packs.js');
  const dir = tmpDir();
  fs.writeFileSync(path.join(dir, 'c.json'), JSON.stringify({ app: 'StudyFlow', kind: 'curriculum', subjectId: 's', type: 'language', examDate: '2026-12-22', items: [{ id: 'a', kind: 'grammar' }] }));
  fs.writeFileSync(path.join(dir, 'bad.json'), JSON.stringify({ app: 'StudyFlow', kind: 'curriculum', subjectId: 's', type: 'weird', items: [] }));
  const list = listCurricula(dir);
  assert.equal(list.length, 1);
  assert.equal(list[0].examDate, '2026-12-22');
});
