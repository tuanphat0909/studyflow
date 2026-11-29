/*
 * AI helpers (Claude API), main process only.
 *
 * - The API key is the user's own. It is encrypted with the OS keychain
 *   (Electron safeStorage) and never sent to the page.
 * - Two jobs, both returning schema-checked JSON (structured outputs):
 *     analyzeUnits: read course files and return the ordered study units
 *     generatePack: read course files and write flashcards + practice problems
 * - PDFs go to Claude as documents (it reads layout, tables and formulas far better
 *   than extracted text); DOCX/PPTX/TXT go as their extracted text.
 */
const fs = require('node:fs');
const path = require('node:path');
const { z } = require('zod');

const MODEL = 'claude-opus-5-5';
const MAX_PDF_BYTES = 30 * 1024 * 1024; // request limit is 32 MB including everything else
const MAX_TEXT_CHARS = 400000;

const UnitsSchema = z.object({
  units: z.array(z.object({
    title: z.string().describe('Short Vietnamese title, e.g. "Ch3 · Quy tắc dây chuyền" or "Bài 5 · Quá khứ tính từ"'),
    size: z.number().describe('Relative study effort, roughly the number of pages/slides it covers'),
  })),
  notes: z.string().describe('One or two sentences for the student about the material, in Vietnamese'),
});

const PackSchema = z.object({
  cards: z.array(z.object({
    tag: z.string().describe('Lesson/chapter tag matching the material, e.g. "Bài 4" or "Ch2"'),
    topic: z.string(),
    front: z.string(),
    reading: z.string().describe('Kana reading for Japanese words, otherwise empty'),
    back: z.string(),
  })),
  problems: z.array(z.object({
    tag: z.string(),
    question: z.string(),
    answer: z.string(),
    solution: z.string(),
  })),
});

// ---------- key storage ----------
function keyFile(userData) { return path.join(userData, 'ai-key.bin'); }
function saveKey(safeStorage, userData, key) {
  const trimmed = String(key || '').trim();
  if (!/^sk-ant-[A-Za-z0-9_-]{20,}$/.test(trimmed)) throw new Error('API key không đúng định dạng (bắt đầu bằng sk-ant-).');
  if (!safeStorage.isEncryptionAvailable()) throw new Error('Máy không hỗ trợ mã hoá để lưu key an toàn.');
  fs.writeFileSync(keyFile(userData), safeStorage.encryptString(trimmed));
}
function loadKey(safeStorage, userData) {
  try { return safeStorage.decryptString(fs.readFileSync(keyFile(userData))); } catch (e) { return ''; }
}
function clearKey(userData) { try { fs.unlinkSync(keyFile(userData)); } catch (e) { /* already gone */ } }

// ---------- request building ----------
function contentFor(materials) {
  const blocks = [];
  let textChars = 0;
  for (const m of materials) {
    if (m.ext === '.pdf' && m.bytes <= MAX_PDF_BYTES) {
      blocks.push({ type: 'text', text: 'Tài liệu: ' + m.name });
      blocks.push({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: fs.readFileSync(m.path).toString('base64') } });
    } else {
      const text = (m.pages || []).join('\n');
      textChars += text.length;
      blocks.push({ type: 'text', text: 'Tài liệu: ' + m.name + '\n\n' + text });
    }
  }
  // Say so instead of silently cutting: the student decides what to send.
  if (textChars > MAX_TEXT_CHARS) throw new Error('Tài liệu quá dài để gửi một lần. Hãy chọn ít file hơn.');
  return blocks;
}

function friendlyError(err, Anthropic) {
  if (err instanceof Anthropic.AuthenticationError) return 'API key không hợp lệ hoặc đã bị thu hồi.';
  if (err instanceof Anthropic.PermissionDeniedError) return 'Key không có quyền dùng model này.';
  if (err instanceof Anthropic.RateLimitError) return 'Đang vượt giới hạn gọi API, thử lại sau ít phút.';
  if (err instanceof Anthropic.BadRequestError) return 'Yêu cầu không hợp lệ: ' + (err.message || '').slice(0, 200);
  if (err instanceof Anthropic.InternalServerError) return 'Máy chủ AI đang lỗi, thử lại sau.';
  if (err instanceof Anthropic.APIConnectionError) return 'Không kết nối được tới máy chủ AI (kiểm tra mạng).';
  if (err instanceof Anthropic.APIError) return 'Lỗi API: ' + (err.message || '').slice(0, 200);
  return err && err.message ? err.message : String(err);
}

async function callStructured(client, schema, system, content) {
  const { betaZodOutputFormat } = require('@anthropic-ai/sdk/helpers/beta/zod');
  const response = await client.beta.messages.parse({
    model: MODEL,
    max_tokens: 16000,
    // Server-side fallback: if the model declines on a safety false positive, the API
    // retries on a fallback model inside the same call instead of failing.
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: 'medium', format: betaZodOutputFormat(schema) },
    system,
    messages: [{ role: 'user', content }],
  });
  if (response.stop_reason === 'refusal') throw new Error('AI từ chối xử lý tài liệu này.');
  if (response.stop_reason === 'max_tokens') throw new Error('Tài liệu quá nhiều nội dung cho một lần tạo. Hãy chọn ít file hơn.');
  if (!response.parsed_output) throw new Error('AI trả về dữ liệu không đúng định dạng.');
  return response.parsed_output;
}

const UNITS_SYSTEM = [
  'You help a Vietnamese university student plan revision from their course materials.',
  'Return the ordered list of study units the material actually covers, in teaching order.',
  'Use the material\'s own structure (chapters, sections, lessons). Merge tiny sections, split very long ones,',
  'so each unit is about one evening (roughly 15–40 pages of slides or 1 textbook lesson part).',
  'Titles in Vietnamese, short, prefixed with the chapter/lesson tag ("Ch2 · ...", "Bài 5 · ...").',
  'Do not invent content that is not in the material.',
].join(' ');

const PACK_SYSTEM = [
  'You create revision material for a Vietnamese university student from their course files.',
  'Cards: the key terms, vocabulary, formulas and facts a student must recall, one fact per card,',
  'front = the cue (word, formula name, question), back = the answer in Vietnamese. For Japanese words fill',
  '"reading" with the kana reading. Problems: exam-style exercises with a short final answer and a worked',
  'solution, matching the level of the material. Tag every item with its chapter/lesson tag ("Ch3", "Bài 5").',
  'Stay strictly within the material; never invent facts. Write Vietnamese except the subject terms themselves.',
].join(' ');

async function analyzeUnits(client, materials, subjectName) {
  const content = contentFor(materials);
  content.push({ type: 'text', text: 'Môn: ' + subjectName + '. Liệt kê các đơn vị học theo thứ tự.' });
  return callStructured(client, UnitsSchema, UNITS_SYSTEM, content);
}

async function generatePack(client, materials, subject) {
  const content = contentFor(materials);
  content.push({ type: 'text', text: 'Môn: ' + subject.name + '. Tạo khoảng 60–120 thẻ và 15–30 bài tập (nếu môn có bài tập).' });
  const out = await callStructured(client, PackSchema, PACK_SYSTEM, content);
  const id = subject.id + '-ai';
  return {
    app: 'StudyFlow', kind: 'pack', id, subjectId: subject.id,
    title: subject.name + ' · gói do AI tạo',
    source: 'AI (' + MODEL + ') từ: ' + materials.map(m => m.name).join(', '),
    speak: out.cards.some(c => c.reading) ? 'ja-JP' : '',
    cards: out.cards.map((c, i) => ({ id: id + '-c' + (i + 1), tags: [c.tag, c.topic].filter(Boolean), front: c.front, reading: c.reading || '', back: c.back })),
    problems: out.problems.map((p, i) => ({ id: id + '-p' + (i + 1), tags: [p.tag], question: p.question, answer: p.answer, solution: p.solution })),
  };
}

module.exports = { saveKey, loadKey, clearKey, analyzeUnits, generatePack, friendlyError, contentFor, MODEL };
