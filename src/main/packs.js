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

module.exports = { listPacks, validatePack };
