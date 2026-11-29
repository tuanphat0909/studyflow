/*
 * Outline heuristics: turn the text of a document into ordered study units
 * ({ title, size }) WITHOUT AI. Tried in order, first match wins:
 *   1. PDF bookmarks (the author's own table of contents)
 *   2. Japanese textbook lessons: 第N課 markers per page
 *   3. A "Contents" / "Mục lục" list of numbered lines near the start
 *   4. Document headings (DOCX)
 *   5. Slide titles (PPTX), grouped ~8 slides per unit
 *   6. Fallback: the whole file as one unit sized by its pages
 * Sizes are relative effort (pages or slides), used by the planner to balance days.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Outline = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  const SLIDES_PER_UNIT = 8;

  function fileTitle(name) {
    return String(name || 'Tài liệu').replace(/\.[a-z0-9]+$/i, '').replace(/[_]+/g, ' ').trim();
  }
  const clean = s => String(s || '').replace(/\s+/g, ' ').trim();

  // Short label for a file, used as a prefix so units from several files stay distinguishable.
  function shortTitle(name) {
    const t = fileTitle(name);
    const chapter = t.match(/^chapter\s*(\d+)/i) || t.match(/^chương\s*(\d+)/i);
    return chapter ? 'Ch' + Number(chapter[1]) : t;
  }

  // "UNIT 4" / "Bài 5" lines inside a document (e.g. a kanji table per unit).
  function fromUnitMarkers(pages) {
    const units = [];
    for (const line of pages.join('\n').split('\n')) {
      const m = clean(line).match(/^(?:unit|bài|lesson)\s*(\d{1,2})\b/i);
      if (m && !units.some(u => u.n === Number(m[1]))) units.push({ n: Number(m[1]), size: 0 });
      if (units.length) units[units.length - 1].size++;
    }
    return units.length >= 2 ? units.map(u => ({ title: 'Bài ' + u.n, size: Math.max(1, u.size / 10) })) : [];
  }

  function evenUnits(titles, total, prefix) {
    const size = Math.max(1, total / titles.length);
    return titles.map(t => ({ title: prefix ? prefix + ' · ' + t : t, size }));
  }

  function fromLessons(pages) {
    const toNum = s => Number(String(s).replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0)));
    let lesson = 0;
    const count = {};
    for (const text of pages) {
      const m = String(text).match(/第\s*([0-9０-９]+)\s*課/);
      if (m) lesson = toNum(m[1]);
      if (lesson) count[lesson] = (count[lesson] || 0) + 1;
    }
    const lessons = Object.keys(count).map(Number).sort((a, b) => a - b);
    return lessons.length >= 2 ? lessons.map(n => ({ title: 'Bài ' + n, size: count[n] })) : [];
  }

  function fromContents(pages) {
    const head = pages.slice(0, 4).join('\n').split('\n').map(clean);
    const start = head.findIndex(l => /^(contents?|outline|mục lục|nội dung)$/i.test(l));
    if (start < 0) return [];
    const items = [];
    for (let i = start + 1; i < head.length; i++) {
      const m = head[i].match(/^(\d{1,2})[.)]\s*(.{2,80})$/);
      if (!m) { if (items.length) break; continue; }
      if (items.length && Number(m[1]) !== items.length + 1) break; // numbering must continue
      items.push(clean(m[2]));
    }
    return items.length >= 2 ? items : [];
  }

  /*
   * doc: { name, pages?: [text per page], outline?: [title], headings?: [{ level, text }], slides?: [title] }
   */
  function unitsFromDocument(doc) {
    const title = fileTitle(doc.name);
    const prefix = shortTitle(doc.name);
    const pages = doc.pages || [];
    const total = Math.max(1, pages.length || (doc.slides || []).length || 1);

    const outline = (doc.outline || []).map(clean).filter(Boolean);
    if (outline.length >= 2) return { method: 'bookmarks', units: evenUnits(outline, total, prefix) };

    const lessons = fromLessons(pages);
    if (lessons.length) return { method: 'lessons', units: lessons };

    const contents = fromContents(pages);
    if (contents.length) return { method: 'contents', units: evenUnits(contents, total, prefix) };

    const marked = fromUnitMarkers(pages);
    if (marked.length) return { method: 'units', units: marked };

    const headings = (doc.headings || []).filter(h => h.level <= 2 && clean(h.text));
    if (headings.length >= 2) {
      const top = Math.min(...headings.map(h => h.level));
      const chosen = headings.filter(h => h.level === top).map(h => clean(h.text));
      if (chosen.length >= 2) return { method: 'headings', units: evenUnits(chosen, total, '') };
    }

    const slides = (doc.slides || []).map(clean);
    if (slides.length > SLIDES_PER_UNIT) {
      const units = [];
      for (let i = 0; i < slides.length; i += SLIDES_PER_UNIT) {
        const group = slides.slice(i, i + SLIDES_PER_UNIT);
        const named = group.find(Boolean) || '';
        units.push({ title: title + ' · slide ' + (i + 1) + '–' + (i + group.length) + (named ? ': ' + named : ''), size: group.length });
      }
      return { method: 'slides', units };
    }

    return { method: 'file', units: [{ title, size: total }] };
  }

  // Several files for one subject: keep file order, concatenate their units.
  function unitsFromDocuments(docs) {
    const results = docs.map(unitsFromDocument);
    return { methods: results.map(r => r.method), units: results.flatMap(r => r.units) };
  }

  // "title | size" lines <-> units, for the editable list in the planner dialog.
  function toText(units) { return units.map(u => u.title + ' | ' + Math.round(u.size * 10) / 10).join('\n'); }
  function fromText(text) {
    return String(text || '').split('\n').map(line => {
      const [t, s] = line.split('|');
      const title = clean(t);
      const size = Number(String(s || '').trim());
      return title ? { title, size: Number.isFinite(size) && size > 0 ? size : 1 } : null;
    }).filter(Boolean);
  }

  return { unitsFromDocument, unitsFromDocuments, toText, fromText, fileTitle };
});
