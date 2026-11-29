/*
 * Read course materials from disk into plain data the outline heuristics and
 * the AI can use: page texts + bookmarks (PDF), headings + text (DOCX),
 * slide titles + text (PPTX). Runs in the main process only.
 */
const fs = require('node:fs');
const path = require('node:path');

const MAX_FILE_BYTES = 60 * 1024 * 1024;

async function readPdf(file) {
  const pdfjs = require('pdfjs-dist/legacy/build/pdf.js');
  const data = new Uint8Array(fs.readFileSync(file));
  const doc = await pdfjs.getDocument({ data, isEvalSupported: false, disableFontFace: true, useSystemFonts: false }).promise;
  const pages = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    // Keep line breaks: hasEOL marks the end of a visual line, which the Contents heuristic relies on.
    pages.push(content.items.map(it => it.str + (it.hasEOL ? '\n' : ' ')).join('').replace(/[ \t]+\n/g, '\n'));
  }
  let outline = [];
  try { outline = ((await doc.getOutline()) || []).map(o => o.title); } catch (e) { outline = []; }
  await doc.destroy();
  return { pages, outline };
}

async function readDocx(file) {
  const mammoth = require('mammoth');
  const buffer = fs.readFileSync(file);
  const html = (await mammoth.convertToHtml({ buffer })).value;
  const headings = [];
  html.replace(/<h([1-6])[^>]*>(.*?)<\/h\1>/g, (_, level, inner) => {
    headings.push({ level: Number(level), text: inner.replace(/<[^>]+>/g, '') });
    return '';
  });
  const text = (await mammoth.extractRawText({ buffer })).value;
  // No real pages in DOCX: ~3000 characters is about one printed page.
  const pages = [];
  for (let i = 0; i < text.length; i += 3000) pages.push(text.slice(i, i + 3000));
  return { pages, headings };
}

async function readPptx(file) {
  const JSZip = require('jszip');
  const zip = await JSZip.loadAsync(fs.readFileSync(file));
  const names = Object.keys(zip.files).filter(n => /^ppt\/slides\/slide\d+\.xml$/.test(n))
    .sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0]));
  const slides = [];
  const pages = [];
  for (const n of names) {
    const xml = await zip.file(n).async('string');
    const texts = [...xml.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map(m => m[1]);
    slides.push((texts[0] || '').trim());
    pages.push(texts.join(' '));
  }
  return { slides, pages };
}

async function readMaterial(file) {
  const ext = path.extname(file).toLowerCase();
  const stat = fs.statSync(file);
  if (stat.size > MAX_FILE_BYTES) throw new Error('File quá lớn (>60 MB): ' + path.basename(file));
  const base = { name: path.basename(file), path: file, ext, bytes: stat.size };
  if (ext === '.pdf') return Object.assign(base, await readPdf(file));
  if (ext === '.docx') return Object.assign(base, await readDocx(file));
  if (ext === '.pptx') return Object.assign(base, await readPptx(file));
  if (ext === '.txt' || ext === '.md') {
    const text = fs.readFileSync(file, 'utf8');
    return Object.assign(base, { pages: text.split(/\f|\n{3,}/) });
  }
  throw new Error('Chưa hỗ trợ định dạng ' + ext + ' (dùng PDF, DOCX, PPTX, TXT). File .ppt/.doc cũ: lưu lại thành .pptx/.docx.');
}

module.exports = { readMaterial };
