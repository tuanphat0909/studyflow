/*
 * Study packs: JSON files with cards / problems for one subject, kept in a folder
 * the user chooses (their study folder), NOT in the app or the repository.
 * Course content belongs to the user and their school; the app only reads it.
 *
 * Pack shape:
 * { app: 'StudyFlow', kind: 'pack', id, subjectId, title, speak?: 'ja-JP',
 *   cards: [{ id, tags: [lesson, topic], front, reading?, back }],
 *   problems?: [{ id, tags, question, answer, solution }],
 *   external?: { title, path }  // a local HTML study app opened in its own window }
 */
const fs = require('node:fs');
const path = require('node:path');

const MAX_PACK_BYTES = 5 * 1024 * 1024;

function isString(v) { return typeof v === 'string' && v.trim().length > 0; }

// Accept only well-formed packs; drop malformed items instead of failing the whole file.
function validatePack(data, file) {
  if (!data || data.app !== 'StudyFlow' || data.kind !== 'pack' || !isString(data.id) || !isString(data.subjectId)) return null;
  const tagsOk = t => Array.isArray(t) && t.every(isString);
  const cards = (Array.isArray(data.cards) ? data.cards : [])
    .filter(c => c && isString(c.id) && isString(c.front) && isString(c.back) && tagsOk(c.tags || []))
    .map(c => ({ id: c.id, tags: c.tags || [], front: c.front, reading: isString(c.reading) ? c.reading : '', back: c.back }));
  const problems = (Array.isArray(data.problems) ? data.problems : [])
    .filter(p => p && isString(p.id) && isString(p.question) && isString(p.answer) && tagsOk(p.tags || []))
    .map(p => ({ id: p.id, tags: p.tags || [], question: p.question, answer: p.answer, solution: isString(p.solution) ? p.solution : '' }));
  let external = null;
  if (data.external && isString(data.external.path)) {
    const target = path.resolve(path.dirname(file), data.external.path);
    // Only an existing local .html file may be opened, never an arbitrary program or URL.
    if (/\.html?$/i.test(target) && fs.existsSync(target)) external = { title: isString(data.external.title) ? data.external.title : 'Mở app ôn tập', path: target };
  }
  return {
    id: data.id, subjectId: data.subjectId, title: isString(data.title) ? data.title : data.id,
    speak: isString(data.speak) ? data.speak : '', source: isString(data.source) ? data.source : '',
    cards, problems, external, file,
  };
}

function listPacks(dir) {
  if (!dir || !fs.existsSync(dir)) return [];
  const packs = [];
  for (const name of fs.readdirSync(dir)) {
    if (!name.toLowerCase().endsWith('.json')) continue;
    const file = path.join(dir, name);
    try {
      if (fs.statSync(file).size > MAX_PACK_BYTES) continue;
      const pack = validatePack(JSON.parse(fs.readFileSync(file, 'utf8')), file);
      if (pack) packs.push(pack);
    } catch (e) { /* a broken file must not hide the other packs */ }
  }
  return packs.sort((a, b) => a.id.localeCompare(b.id));
}

/*
 * Curricula: the teacher's plan for a subject (vocab/grammar, problem types, PE exam guides).
 * { app: 'StudyFlow', kind: 'curriculum', subjectId, type: 'language'|'problem'|'pe', title, items: [...] }
 * Item content is rendered as text only by the lesson window, never as HTML.
 */
function listCurricula(dir) {
  if (!dir || !fs.existsSync(dir)) return [];
  const out = [];
  for (const name of fs.readdirSync(dir)) {
    if (!name.toLowerCase().endsWith('.json')) continue;
    const file = path.join(dir, name);
    try {
      if (fs.statSync(file).size > MAX_PACK_BYTES) continue;
      const data = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!data || data.app !== 'StudyFlow' || data.kind !== 'curriculum' || !isString(data.subjectId)) continue;
      if (!['language', 'problem', 'pe'].includes(data.type) || !Array.isArray(data.items)) continue;
      out.push({
        subjectId: data.subjectId, type: data.type, title: isString(data.title) ? data.title : data.subjectId,
        // The plan must stop at the exam: losing this field silently stretched plans past it.
        examDate: isString(data.examDate) && /^\d{4}-\d{2}-\d{2}$/.test(data.examDate) ? data.examDate : '',
        items: data.items.filter(i => i && isString(i.id) && isString(i.kind)), file,
      });
    } catch (e) { /* a broken file must not hide the others */ }
  }
  return out;
}

// Paths a curriculum names (exam folders, notes files): the only ones the app will open.
function curriculumPaths(curricula) {
  const paths = new Set();
  curricula.forEach(c => c.items.forEach(i => { ['folder', 'notesFile'].forEach(k => { if (isString(i[k])) paths.add(path.resolve(i[k])); }); }));
  return paths;
}

module.exports = { listPacks, validatePack, listCurricula, curriculumPaths };
