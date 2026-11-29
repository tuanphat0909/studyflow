// AI module tests use a fake client: no network, no key, no cost.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const AI = require('../src/main/ai.js');

function fakeClient(output, stopReason) {
  const calls = [];
  return {
    calls,
    beta: { messages: { parse: async req => { calls.push(req); return { stop_reason: stopReason || 'end_turn', parsed_output: output }; } } },
  };
}
const textMaterial = { name: 'notes.docx', ext: '.docx', bytes: 10, pages: ['Unit 1 text', 'Unit 2 text'] };

test('analyzeUnits sends the material and returns schema-shaped units', async () => {
  const client = fakeClient({ units: [{ title: 'Ch1 · Hàm số', size: 12 }], notes: 'ok' });
  const out = await AI.analyzeUnits(client, [textMaterial], 'MAE101');
  assert.deepEqual(out.units, [{ title: 'Ch1 · Hàm số', size: 12 }]);
  const req = client.calls[0];
  assert.equal(req.model, AI.MODEL);
  assert.equal(req.output_config.format.type, 'json_schema');
  assert.ok(req.betas.includes('server-side-fallback-2026-07-01'));
  assert.ok(req.messages[0].content.some(b => b.type === 'text' && b.text.includes('Unit 2 text')));
});

test('PDFs are sent as documents, not as extracted text', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-ai-'));
  const file = path.join(dir, 'a.pdf');
  fs.writeFileSync(file, '%PDF-1.4 fake');
  const blocks = AI.contentFor([{ name: 'a.pdf', ext: '.pdf', bytes: 13, path: file, pages: ['x'] }]);
  const doc = blocks.find(b => b.type === 'document');
  assert.equal(doc.source.media_type, 'application/pdf');
  assert.equal(Buffer.from(doc.source.data, 'base64').toString(), '%PDF-1.4 fake');
});

test('too much text is refused with a message, never silently cut', () => {
  const huge = { name: 'big.txt', ext: '.txt', bytes: 1, pages: ['x'.repeat(500000)] };
  assert.throws(() => AI.contentFor([huge]), /quá dài/);
});

test('refusal and truncated outputs become clear errors', async () => {
  await assert.rejects(AI.analyzeUnits(fakeClient(null, 'refusal'), [textMaterial], 'X'), /từ chối/);
  await assert.rejects(AI.analyzeUnits(fakeClient(null, 'max_tokens'), [textMaterial], 'X'), /quá nhiều/);
  await assert.rejects(AI.analyzeUnits(fakeClient(null), [textMaterial], 'X'), /định dạng/);
});

test('generatePack turns AI output into a valid StudyFlow pack', async () => {
  const client = fakeClient({
    cards: [{ tag: 'Bài 4', topic: 'Tính từ', front: '高い', reading: 'たかい', back: 'Cao, đắt' }],
    problems: [{ tag: 'Bài 4', question: 'Dịch: 高いです', answer: 'Đắt', solution: '高い = đắt' }],
  });
  const pack = await AI.generatePack(client, [textMaterial], { id: 'jpd123', name: 'JPD123' });
  const { validatePack } = require('../src/main/packs.js');
  const valid = validatePack(pack, 'x.json');
  assert.equal(valid.cards.length, 1);
  assert.equal(valid.problems.length, 1);
  assert.equal(pack.speak, 'ja-JP');
  assert.deepEqual(valid.cards[0].tags, ['Bài 4', 'Tính từ']);
});

test('API keys are validated and stored encrypted, never as plain text', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-key-'));
  const fakeSafe = {
    isEncryptionAvailable: () => true,
    encryptString: s => Buffer.from('enc:' + Buffer.from(s).toString('base64')),
    decryptString: b => Buffer.from(b.toString().slice(4), 'base64').toString(),
  };
  assert.throws(() => AI.saveKey(fakeSafe, dir, 'not-a-key'), /định dạng/);
  const key = 'sk-ant-' + 'a'.repeat(30);
  AI.saveKey(fakeSafe, dir, key);
  assert.ok(!fs.readFileSync(path.join(dir, 'ai-key.bin')).toString().includes(key));
  assert.equal(AI.loadKey(fakeSafe, dir), key);
  AI.clearKey(dir);
  assert.equal(AI.loadKey(fakeSafe, dir), '');
});
