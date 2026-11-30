const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createStore } = require('../src/main/store.js');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sf-store-'));

test('values written are read back after a restart', () => {
  const dir = tmp();
  const a = createStore({ dir, today: () => '2026-11-30' });
  a.set('sf.settings', { exams: ['WED'] });
  a.set('sf.goals', { '2026-11-30': { x: 'y' } });
  const b = createStore({ dir, today: () => '2026-11-30' });
  assert.deepEqual(b.load().data['sf.settings'], { exams: ['WED'] });
  assert.equal(b.load().ok, true);
});

test('writes are atomic: no temp file is left behind', () => {
  const dir = tmp();
  createStore({ dir, today: () => '2026-11-30' }).set('k', 1);
  assert.deepEqual(fs.readdirSync(dir).filter(f => f.endsWith('.tmp')), []);
});

test('a corrupted data file is recovered from the latest backup, not replaced by defaults', () => {
  const dir = tmp();
  const s = createStore({ dir, today: () => '2026-11-29' });
  s.set('sf.settings', { exams: ['WED', 'WDU'] });
  fs.writeFileSync(path.join(dir, 'data.json'), '{ broken');
  const r = createStore({ dir, today: () => '2026-11-30' }).load();
  assert.equal(r.ok, true);
  assert.equal(r.recoveredFrom.endsWith('.json'), true);
  assert.deepEqual(r.data['sf.settings'], { exams: ['WED', 'WDU'] });
});

test('corrupted file and no backup: reported as an error, never as empty data', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'data.json'), 'garbage');
  const r = createStore({ dir, today: () => '2026-11-30' }).load();
  assert.equal(r.ok, false);
  assert.match(r.error, /không đọc được/i);
});

test('a missing file is a normal first run (ok, empty)', () => {
  const r = createStore({ dir: tmp(), today: () => '2026-11-30' }).load();
  assert.deepEqual(r, { ok: true, data: {}, firstRun: true });
});

test('one backup per day, mirrored to an extra folder, oldest pruned beyond the limit', () => {
  const dir = tmp();
  const mirror = tmp();
  let day = 1;
  const s = createStore({ dir, mirrorDir: mirror, keep: 3, today: () => '2026-12-0' + day });
  for (day = 1; day <= 5; day++) { s.set('k', day); s.set('k', day * 10); }
  const backups = fs.readdirSync(path.join(dir, 'backups')).sort();
  assert.deepEqual(backups, ['data-2026-12-03.json', 'data-2026-12-04.json', 'data-2026-12-05.json']);
  assert.ok(fs.readdirSync(mirror).includes('data-2026-12-05.json'));
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'backups', 'data-2026-12-05.json'), 'utf8')).k, 50);
});

test('setMany writes several keys in one go (used for migration)', () => {
  const dir = tmp();
  const s = createStore({ dir, today: () => '2026-11-30' });
  s.setMany({ a: 1, b: { c: 2 } });
  assert.deepEqual(createStore({ dir, today: () => '2026-11-30' }).load().data, { a: 1, b: { c: 2 } });
});

test('a missing data file is restored from a backup, never treated as a first run', () => {
  const dir = tmp();
  const s = createStore({ dir, today: () => '2026-11-30' });
  s.set('sf.settings', { eveningStart: '18:00' });
  fs.unlinkSync(path.join(dir, 'data.json'));
  const r = createStore({ dir, today: () => '2026-11-30' }).load();
  assert.equal(r.ok, true);
  assert.equal(r.firstRun, undefined);
  assert.deepEqual(r.data['sf.settings'], { eveningStart: '18:00' });
  assert.ok(fs.existsSync(path.join(dir, 'data.json')), 'data file is written back');
});

test('a missing data file with only the mirror backup left is restored from the mirror', () => {
  const dir = tmp();
  const mirrorDir = tmp();
  createStore({ dir, mirrorDir, today: () => '2026-11-30' }).set('sf.settings', { eveningStart: '18:00' });
  fs.rmSync(dir, { recursive: true, force: true });
  const r = createStore({ dir, mirrorDir, today: () => '2026-11-30' }).load();
  assert.deepEqual(r.data['sf.settings'], { eveningStart: '18:00' });
});

test('a true first run (no data file, no backups anywhere) starts empty', () => {
  const r = createStore({ dir: tmp(), mirrorDir: tmp(), today: () => '2026-11-30' }).load();
  assert.equal(r.firstRun, true);
  assert.deepEqual(r.data, {});
});
