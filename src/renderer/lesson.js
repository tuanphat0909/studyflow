/*
 * StudyFlow lesson window: today's lesson for one subject, like a teacher's plan.
 *   language: words (N words, ~minutes) -> one grammar point (form, examples, exercises)
 *   problem:  problem type (theory, tips, worked examples step by step, exercises with
 *             step-by-step diagnosis when wrong) or mixed practice
 *   pe:       exam guide: what the exam asks, per-question approach, pitfalls, checklist
 * Every learning day ends with a 15-minute test (today + a little review).
 * All content is inserted as text (esc), never as raw HTML.
 */
(function () {
  'use strict';

  const S = window.Scheduler;
  const LP = window.LessonPlan;
  const K = window.Check;
  const SRS = window.SRS;
  const store = window.SFStorage;
  const bridge = window.studyflow || null;
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const shuffle = list => { const a = list.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const todayKey = () => S.dateKey(new Date());

  const params = new URLSearchParams(location.search);
  const subjectId = params.get('subject') || '';
  let date = params.get('date') || todayKey();

  let settings = Object.assign(S.cloneDefaults(), store.load('sf.settings', {}));
  let curriculum = null;
  let cards = [];
  let plan = {};
  let view = { section: null };
  let timer = null;

  const progressKey = () => date + ':' + subjectId;
  function progress() { return (store.load('sf.lessons', {})[progressKey()]) || { done: {} }; }
  function saveProgress(p) { const all = store.load('sf.lessons', {}); all[progressKey()] = p; store.save('sf.lessons', all); }
  function markDone(section) { const p = progress(); p.done[section] = Date.now(); saveProgress(p); }

  function toast(title, body) {
    const el = document.createElement('div');
    el.className = 'toast';
    el.innerHTML = '<strong>' + esc(title) + '</strong>' + (body ? '<span>' + esc(body) + '</span>' : '');
    $('toasts').appendChild(el);
    setTimeout(() => el.remove(), 6000);
  }
  function speak(text) {
    if (!('speechSynthesis' in window)) return;
    const u = new SpeechSynthesisUtterance(String(text).replace(/［.*?］|（.*?）|\(.*?\)/g, ''));
    u.lang = 'ja-JP';
    speechSynthesis.cancel();
    speechSynthesis.speak(u);
  }

  const itemById = id => (curriculum.items || []).find(i => i.id === id);
  const cardById = id => cards.find(c => c.id === id);
  const titleOf = id => { const it = itemById(id); return it ? it.title || id : id; };

  // ---------- the subject's session dates (same rules as the calendar) ----------
  function sessionDates() {
    const sub = settings.subjects.find(s => s.id === subjectId);
    const start = S.parseDate(settings.startDate) || S.midnight(new Date());
    const examKey = (sub && sub.exam) || curriculum.examDate || S.dateKey(S.addDays(start, 28));
    const out = [];
    const weeks = new Map();
    for (let d = start; S.dateKey(d) < examKey; d = S.addDays(d, 1)) {
      const wk = S.dateKey(S.startOfWeek(d));
      if (!weeks.has(wk)) weeks.set(wk, S.buildWeek(d, settings));
      const day = weeks.get(wk).find(x => x.key === S.dateKey(d));
      if (day && day.blocks.some(b => b.type === 'study' && b.subjectId === subjectId)) out.push(day.key);
    }
    return out;
  }

  // ---------- page chrome ----------
  function renderChrome(day) {
    $('lesson-title').textContent = curriculum.title;
    const d = S.parseDate(date);
    $('lesson-sub').textContent = ['Chủ nhật', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7'][d.getDay()] + ' ' +
      d.toLocaleDateString('vi-VN') + (day ? ' · ' + LP.label(day, titleOf) : ' · không có buổi học');
    const dates = Object.keys(plan).filter(k => !k.startsWith('__')).sort();
    const i = dates.indexOf(date);
    $('lesson-days').innerHTML =
      '<button type="button" class="btn ghost small" data-go="' + esc(dates[i - 1] || '') + '"' + (i > 0 ? '' : ' disabled') + '>‹ Buổi trước</button>' +
      '<span class="muted small">Buổi ' + (i + 1) + '/' + dates.length + '</span>' +
      '<button type="button" class="btn ghost small" data-go="' + esc(dates[i + 1] || '') + '"' + (i >= 0 && i < dates.length - 1 ? '' : ' disabled') + '>Buổi sau ›</button>' +
      (date !== todayKey() && plan[todayKey()] ? '<button type="button" class="btn small" data-go="' + todayKey() + '">Hôm nay</button>' : '');
    $('lesson-actions').innerHTML = bridge && curriculum.type !== 'pe'
      ? '<button type="button" class="btn ghost" data-act="practice">Ôn tự do (thẻ, sổ lỗi)</button>' : '';
  }

  // ---------- sections of the day ----------
  function sectionsOf(day) {
    const out = [];
    day.parts.forEach((p, i) => {
      const key = 'p' + i;
      if (p.kind === 'vocab') out.push({ key, part: p, icon: '語', name: 'Từ vựng', detail: p.cardIds.length + ' từ', minutes: Math.max(10, Math.round(p.cardIds.length * 1.5)) });
      else if (p.kind === 'kanji') out.push({ key, part: p, icon: '漢', name: 'Kanji', detail: p.cardIds.length + ' chữ', minutes: Math.max(8, p.cardIds.length * 2) });
      else if (p.kind === 'grammar') out.push({ key, part: p, icon: '文', name: 'Ngữ pháp', detail: titleOf(p.ref), minutes: 20 });
      else if (p.kind === 'topic') out.push({ key, part: p, icon: '∑', name: 'Dạng bài', detail: titleOf(p.ref), minutes: 45 });
      else if (p.kind === 'mixed') out.push({ key, part: p, icon: '∑', name: 'Luyện tổng hợp', detail: p.refs.length + ' dạng đã học', minutes: 45 });
      else if (p.kind === 'review') out.push({ key, part: p, icon: '↺', name: 'Ôn tập tổng hợp', detail: 'tự kiểm tra lại toàn bộ', minutes: 50 });
      else if (p.kind === 'light') out.push({ key, part: p, icon: '↺', name: 'Ôn nhẹ', detail: 'lật lại từ/dạng đã học', minutes: 15 });
      else if (p.kind === 'mock') out.push({ key, part: p, icon: '⏱', name: 'Đề thử tổng hợp', detail: 'bấm giờ, như thi thật', minutes: 60 });
      else if (p.kind === 'correction') out.push({ key, part: p, icon: '✎', name: 'Chữa đề + Sổ lỗi sai', detail: 'ôn đúng chỗ sai', minutes: 50 });
      else if (p.kind === 'eve') out.push({ key, part: p, icon: '☾', name: 'Trước ngày thi', detail: 'chỉ đọc lỗi hay sai', minutes: 30 });
      else if (p.kind === 'pe') out.push({ key, part: p, icon: '</>', name: 'Giáo án đề PE', detail: titleOf(p.ref), minutes: 60 });
    });
    if (day.phase === 'learn') out.push({ key: 'test', part: { kind: 'test' }, icon: '✓', name: 'Kiểm tra cuối buổi', detail: 'bấm giờ 15 phút', minutes: 15 });
    return out;
  }

  function renderOverview(day) {
    const p = progress();
    const sections = sectionsOf(day);
    const total = sections.reduce((a, s) => a + s.minutes, 0);
    $('lesson-main').innerHTML =
      '<section class="card"><div class="card-head"><h2>Hôm nay học gì</h2><span class="muted small">khoảng ' + total + ' phút</span></div>' +
      '<p class="muted small">Làm lần lượt từ trên xuống. Xong phần nào app đánh dấu phần đó.</p>' +
      '<ol class="section-list">' + sections.map(s =>
        '<li><button type="button" class="section-btn' + (p.done[s.key] ? ' done' : '') + '" data-section="' + s.key + '">' +
        '<span class="sec-icon">' + esc(s.icon) + '</span>' +
        '<span class="sec-text"><strong>' + esc(s.name) + '</strong><span>' + esc(s.detail) + '</span></span>' +
        '<span class="sec-meta">' + (p.done[s.key] ? '✓ xong' : '~' + s.minutes + ' phút') + '</span></button></li>').join('') +
      '</ol>' + (p.test ? '<p class="small">Kiểm tra cuối buổi: <strong>' + p.test.score + '/' + p.test.total + '</strong></p>' : '') +
      '</section>';
  }

  // ---------- vocabulary ----------
  function renderVocab(part, key) {
    const list = part.cardIds.map(cardById).filter(Boolean);
    let i = 0;
    let flipped = false;
    const draw = () => {
      const c = list[i];
      $('lesson-main').innerHTML = back() +
        '<section class="card"><div class="card-head"><h2>' + (part.kind === 'kanji' ? 'Kanji' : 'Từ vựng') + ' · ' + list.length + ' từ</h2>' +
        '<span class="muted small">Từ ' + (i + 1) + '/' + list.length + '</span></div>' +
        '<div class="progress"><span style="width:' + (i / list.length * 100) + '%"></span></div>' +
        '<div class="flash"><div class="front' + (c.front.length > 12 ? ' long' : '') + '">' + esc(c.front) + '</div>' +
        (flipped ? (c.reading ? '<div class="reading">' + esc(c.reading) + '</div>' : '') + '<div class="back">' + esc(c.back) + '</div>' : '') +
        '<button type="button" class="speak" data-speak="' + esc(c.front) + '">🔊 Nghe</button></div>' +
        '<div class="actions">' + (flipped
          ? '<button type="button" class="btn bad" data-v="again">Chưa nhớ</button><button type="button" class="btn" data-v="ok">Nhớ rồi</button>'
          : '<button type="button" class="btn" data-v="flip">Xem nghĩa</button>') + '</div>' +
        '<details class="wordlist"><summary>Xem cả danh sách ' + list.length + ' từ</summary><table>' +
        list.map(w => '<tr><td>' + esc(w.front) + '</td><td class="muted">' + esc(w.reading) + '</td><td>' + esc(w.back) + '</td></tr>').join('') +
        '</table></details></section>';
    };
    const states = store.load('sf.srs', {});
    handlers.v = act => {
      if (act === 'flip') { flipped = true; speak(list[i].front); return draw(); }
      states[list[i].id] = SRS.review(states[list[i].id], act === 'ok', todayKey());
      store.save('sf.srs', states);
      if (act === 'again') list.push(list[i]); // see it again before the section ends
      i++;
      flipped = false;
      if (i >= list.length) { markDone(key); toast('Xong phần từ vựng', 'Chuyển sang phần tiếp theo.'); return home(); }
      draw();
    };
    draw();
  }

  // ---------- exercises (grammar cloze/choice, math number/choice) ----------
  function exerciseHtml(ex, idx, state) {
    const st = state || {};
    const done = st.result !== undefined;
    let body = '';
    if (ex.type === 'cloze') {
      const c = K.parseCloze(ex.q);
      body = '<p class="ex-q">' + c.parts.map((t, b) => esc(t) + (b < c.blanks.length
        ? '<input class="blank" data-ex="' + idx + '" data-blank="' + b + '" ' + (done ? 'disabled ' : '') + 'value="' + esc((st.values || [])[b] || '') + '" autocomplete="off">' : '')).join('') + '</p>' +
        (ex.vi ? '<p class="muted small">' + esc(ex.vi) + '</p>' : '');
    } else if (ex.type === 'choice') {
      body = '<p class="ex-q">' + esc(ex.q) + '</p><div class="options">' + ex.options.map((o, k) =>
        '<button type="button" data-ex="' + idx + '" data-choice="' + k + '" class="' +
        (done && k === ex.answer ? 'right' : done && k === st.picked ? 'wrong' : '') + '"' + (done ? ' disabled' : '') + '>' + esc(o) + '</button>').join('') + '</div>';
    } else {
      body = '<p class="ex-q">' + esc(ex.q) + '</p><input class="answer" data-ex="' + idx + '" placeholder="Nhập đáp số (vd 1/6 hoặc 0.25)" ' + (done ? 'disabled ' : '') + 'value="' + esc(st.value || '') + '" autocomplete="off">';
    }
    let feedback = '';
    if (done) {
      feedback = st.result ? '<p class="ok">✓ Đúng</p>' : '<p class="no">✗ Chưa đúng. Đáp án: <strong>' + esc(answerText(ex)) + '</strong></p>';
      if (ex.why) feedback += '<p class="muted small">' + esc(ex.why) + '</p>';
      if (!st.result && ex.steps) feedback += diagnoseHtml(ex, idx, st);
    }
    const checkBtn = done || ex.type === 'choice' ? '' : '<button type="button" class="btn small" data-check="' + idx + '">Kiểm tra</button>';
    return '<div class="exercise">' + body + checkBtn + feedback + '</div>';
  }
  function answerText(ex) {
    if (ex.type === 'cloze') return K.parseCloze(ex.q).blanks.map(b => b[0]).join(' / ');
    if (ex.type === 'choice') return ex.options[ex.answer];
    if (ex.type === 'number') return ex.display || String(ex.value);
    return (ex.accept || [])[0] || '';
  }
  function gradeExercise(ex, idx, st) {
    if (ex.type === 'cloze') {
      const blanks = K.parseCloze(ex.q).blanks;
      st.values = blanks.map((_, b) => (document.querySelector('[data-ex="' + idx + '"][data-blank="' + b + '"]') || {}).value || '');
      st.result = blanks.every((acc, b) => K.checkText(st.values[b], acc));
    } else if (ex.type === 'number' || ex.type === 'text') {
      st.value = (document.querySelector('.answer[data-ex="' + idx + '"]') || {}).value || '';
      st.result = K.checkAnswer(ex, st.value);
    }
    return st.result;
  }

  /*
   * Wrong answer on a worked problem: walk the solution step by step. The student says
   * where their work first differs; that step's explanation and common mistake are shown,
   * then the rest of the solution, so they see exactly where it went wrong and how to go on.
   */
  function diagnoseHtml(ex, idx, st) {
    const upto = st.diag === undefined ? 0 : st.diag;
    const found = st.diagFound;
    let html = '<div class="diagnose"><p class="small"><strong>Tìm chỗ sai:</strong> so từng bước với bài làm của bạn.</p><ol>';
    ex.steps.forEach((step, k) => {
      if (k > upto && found === undefined) return;
      const isFound = found === k;
      html += '<li class="' + (isFound ? 'diverge' : '') + '"><span>' + esc(step.do) + '</span>';
      if (isFound || found !== undefined) html += step.why ? '<span class="muted small"> · ' + esc(step.why) + '</span>' : '';
      if (isFound && step.mistake) html += '<p class="mistake">Lỗi hay gặp ở bước này: ' + esc(step.mistake) + '</p>';
      if (k === upto && found === undefined) {
        html += '<div class="diag-btns"><button type="button" class="btn ghost small" data-diag="' + idx + '" data-step="' + k + '" data-same="1">Mình làm giống</button>' +
          '<button type="button" class="btn small" data-diag="' + idx + '" data-step="' + k + '" data-same="0">Mình làm khác ở đây</button></div>';
      }
      html += '</li>';
    });
    html += '</ol>' + (found === undefined && upto >= ex.steps.length ? '<p class="small">Các bước đều giống: kiểm tra lại phép tính số học ở bước cuối.</p>' : '') + '</div>';
    return html;
  }

  function exerciseBlock(list, onAllDone) {
    const states = list.map(() => ({}));
    const draw = () => {
      $('exercises').innerHTML = list.map((ex, i) => '<div class="ex-wrap"><span class="ex-num">' + (i + 1) + '</span>' + exerciseHtml(ex, i, states[i]) + '</div>').join('');
      const done = states.filter(s => s.result !== undefined).length;
      $('ex-progress').textContent = done + '/' + list.length + ' câu · đúng ' + states.filter(s => s.result).length;
      if (done === list.length && onAllDone) onAllDone(states);
    };
    handlers.check = idx => { gradeExercise(list[idx], idx, states[idx]); draw(); };
    handlers.choice = (idx, k) => { const st = states[idx]; if (st.result !== undefined) return; st.picked = k; st.result = k === list[idx].answer; draw(); };
    handlers.diag = (idx, step, same) => {
      const st = states[idx];
      if (same) { st.diag = step + 1; if (st.diag >= list[idx].steps.length) st.diagFound = undefined; } else st.diagFound = step;
      draw();
    };
    draw();
    return states;
  }

  // ---------- grammar ----------
  function renderGrammar(part, key) {
    const g = itemById(part.ref);
    $('lesson-main').innerHTML = back() +
      '<section class="card"><div class="card-head"><h2>' + esc(g.title) + '</h2><span class="muted small">' + esc(g.lesson || '') + '</span></div>' +
      '<div class="form-box">' + (g.form || []).map(f => '<div>' + esc(f) + '</div>').join('') + '</div>' +
      (g.explain ? '<p>' + esc(g.explain) + '</p>' : '') +
      '<h3>Câu ví dụ</h3><ul class="examples">' + (g.examples || []).map(e =>
        '<li><button type="button" class="speak" data-speak="' + esc(e[0]) + '">🔊</button><span class="jp">' + esc(e[0]) + '</span><span class="muted">' + esc(e[1]) + '</span></li>').join('') + '</ul>' +
      (g.note ? '<p class="note-box">⚠ ' + esc(g.note) + '</p>' : '') +
      '<div class="card-head"><h3>Bài tập</h3><span id="ex-progress" class="muted small"></span></div><div id="exercises"></div></section>';
    exerciseBlock(g.exercises || [], states => {
      if (!progress().done[key]) { markDone(key); toast('Xong phần ngữ pháp', states.filter(s => s.result).length + '/' + states.length + ' câu đúng.'); }
    });
  }

  // ---------- problem type (math) ----------
  function renderTopic(part, key, refs) {
    const topics = (refs || [part.ref]).map(itemById).filter(Boolean);
    const t = topics[0];
    const mixed = Boolean(refs);
    const exercises = mixed
      ? shuffle(topics.flatMap(x => shuffle(x.exercises || []).slice(0, 2))).slice(0, 8)
      : (t.exercises || []);
    $('lesson-main').innerHTML = back() + '<section class="card">' +
      (mixed ? '<div class="card-head"><h2>Luyện tổng hợp</h2><span class="muted small">' + topics.length + ' dạng, trộn ngẫu nhiên</span></div>' +
        '<p class="muted small">Không có gợi ý dạng: tự nhận ra bài thuộc dạng nào, đó là kỹ năng đi thi.</p>'
        : '<div class="card-head"><h2>' + esc(t.title) + '</h2><span class="muted small">' + esc(t.lesson || '') + '</span></div>' +
          '<h3>Lý thuyết cần nhớ</h3><div class="form-box">' + (t.theory || []).map(x => '<div>' + esc(x) + '</div>').join('') + '</div>' +
          (t.tips && t.tips.length ? '<h3>Mẹo</h3><ul class="tips">' + t.tips.map(x => '<li>' + esc(x) + '</li>').join('') + '</ul>' : '') +
          '<h3>Ví dụ giải mẫu</h3>' + (t.examples || []).map((e, k) =>
            '<div class="worked"><p class="ex-q"><strong>Ví dụ ' + (k + 1) + '.</strong> ' + esc(e.q) + '</p><ol class="steps" data-worked="' + k + '">' +
            e.steps.map((s, n) => '<li' + (n > 0 ? ' hidden' : '') + '><span>' + esc(s.do) + '</span>' + (s.why ? '<span class="muted small"> · ' + esc(s.why) + '</span>' : '') + '</li>').join('') +
            '</ol><button type="button" class="btn ghost small" data-next-step="' + k + '">Bước tiếp ›</button>' +
            '<p class="answer-line" hidden>Đáp số: <strong>' + esc(e.answer) + '</strong></p></div>').join('')) +
      '<div class="card-head"><h3>Tự làm</h3><span id="ex-progress" class="muted small"></span></div>' +
      '<p class="muted small">Làm ra giấy rồi nhập đáp số. Sai thì app dò cùng bạn xem lệch ở bước nào.</p><div id="exercises"></div></section>';
    exerciseBlock(exercises, states => {
      if (!progress().done[key]) { markDone(key); toast('Xong phần bài tập', states.filter(s => s.result).length + '/' + states.length + ' bài đúng.'); }
    });
  }

  // ---------- PE exam guide ----------
  function renderPe(part, key) {
    const it = itemById(part.ref);
    const p = progress();
    const checks = p.checks || {};
    $('lesson-main').innerHTML = back() + '<section class="card">' +
      '<div class="card-head"><h2>' + esc(it.title) + '</h2></div>' +
      '<p>' + esc(it.overview) + '</p>' +
      (bridge ? '<div class="foot-group">' + (it.folder ? '<button type="button" class="btn small" data-open="' + esc(it.folder) + '">Mở thư mục đề</button>' : '') +
        (it.notesFile ? '<button type="button" class="btn ghost small" data-open="' + esc(it.notesFile) + '">Mở cheat sheet của bạn</button>' : '') + '</div>' : '') +
      (it.notes ? '<p class="muted small">' + esc(it.notes) + '</p>' : '') +
      '<h3>Chia thời gian</h3><ol class="timeplan">' + (it.timeplan || []).map(t => '<li><strong>' + t[0] + ' phút</strong> · ' + esc(t[1]) + '</li>').join('') + '</ol>' +
      '<h3>Từng câu: yêu cầu → hướng làm</h3>' + (it.questions || []).map((q, k) =>
        '<details class="pe-q"' + (k === 0 ? ' open' : '') + '><summary><strong>' + esc(q.part) + '</strong></summary>' +
        '<p><strong>Yêu cầu:</strong> ' + esc(q.require) + '</p>' +
        '<p><strong>Hướng làm:</strong></p><ol>' + (q.steps || []).map(s => '<li>' + esc(s) + '</li>').join('') + '</ol>' +
        (q.code ? '<p><strong>Đoạn then chốt (gõ lại, đừng copy):</strong></p><pre>' + esc(q.code) + '</pre>' : '') +
        (q.pitfalls && q.pitfalls.length ? '<p class="note-box">⚠ ' + q.pitfalls.map(esc).join('<br>⚠ ') + '</p>' : '') + '</details>').join('') +
      '<h3>Tự chấm cuối buổi</h3><ul class="checklist">' + (it.checklist || []).map((c, k) =>
        '<li><label><input type="checkbox" data-checklist="' + k + '"' + (checks[k] ? ' checked' : '') + '> ' + esc(c) + '</label></li>').join('') + '</ul>' +
      '</section>';
    handlers.checklist = (k, on) => {
      const pr = progress();
      pr.checks = pr.checks || {};
      pr.checks[k] = on;
      if (Object.keys(pr.checks).filter(x => pr.checks[x]).length === (it.checklist || []).length) pr.done[key] = Date.now();
      saveProgress(pr);
    };
  }

  // ---------- 15-minute end-of-session test ----------
  function testQuestions(day) {
    const qs = [];
    const vocabQ = id => {
      const c = cardById(id);
      if (!c) return null;
      const others = shuffle(cards.filter(x => x.id !== c.id && x.back !== c.back)).slice(0, 3);
      const options = shuffle([c, ...others]);
      return { type: 'choice', q: c.front + (c.reading ? ' (' + c.reading + ')' : '') + ' nghĩa là:', options: options.map(o => o.back), answer: options.indexOf(c), cardId: c.id };
    };
    const fromItem = (id, n) => { const it = itemById(id); return it ? shuffle(it.exercises || []).slice(0, n) : []; };
    day.parts.forEach(p => {
      if (p.cardIds) shuffle(p.cardIds).slice(0, 6).forEach(id => { const q = vocabQ(id); if (q) qs.push(q); });
      if (p.kind === 'grammar') qs.push(...fromItem(p.ref, 3));
      if (p.kind === 'topic') qs.push(...fromItem(p.ref, 3));
    });
    (day.testFrom ? day.testFrom.previous : []).forEach(ref => {
      if (cardById(ref)) { const q = vocabQ(ref); if (q) qs.push(q); } else qs.push(...fromItem(ref, 1));
    });
    return qs;
  }

  function renderTest(day, key) {
    const list = testQuestions(day);
    let left = 15 * 60;
    $('lesson-main').innerHTML = back() + '<section class="card">' +
      '<div class="card-head"><h2>Kiểm tra cuối buổi</h2><span class="countdown" id="test-timer">15:00</span></div>' +
      '<p class="muted small">Câu hôm nay + vài câu ôn bài cũ. Câu sai sẽ vào Sổ lỗi sai để ôn lại.</p>' +
      '<div class="card-head"><h3>' + list.length + ' câu</h3><span id="ex-progress" class="muted small"></span></div><div id="exercises"></div>' +
      '<div class="actions"><button type="button" class="btn" data-act="finish-test">Nộp bài</button></div></section>';
    const states = exerciseBlock(list, () => finish());
    clearInterval(timer);
    timer = setInterval(() => {
      left--;
      const el = $('test-timer');
      if (el) el.textContent = Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0');
      if (left <= 0) finish();
    }, 1000);
    let finished = false;
    function finish() {
      if (finished) return;
      finished = true;
      clearInterval(timer);
      const srs = store.load('sf.srs', {});
      list.forEach((q, i) => { if (q.cardId) srs[q.cardId] = SRS.review(srs[q.cardId], Boolean(states[i].result), todayKey()); });
      store.save('sf.srs', srs);
      const score = states.filter(s => s.result).length;
      const pr = progress();
      pr.test = { score, total: list.length, at: Date.now() };
      pr.done[key] = Date.now();
      saveProgress(pr);
      toast('Kết quả kiểm tra', score + '/' + list.length + ' câu đúng.');
    }
    handlers.finishTest = finish;
  }

  // ---------- simple phases (review, light, mock, correction, eve) ----------
  function renderPhase(part, key, day) {
    const learnedItems = Object.keys(plan).filter(d => !d.startsWith('__') && d < date)
      .flatMap(d => plan[d].parts).filter(p => p.ref || p.cardIds);
    const guides = {
      review: ['Tự kiểm tra lại toàn bộ: làm bài tập của các phần đã học, không xem lại lý thuyết trước.', 'Câu nào sai: mở lại phần đó, đọc lưu ý ⚠, làm lại.'],
      light: ['Hôm nay là ngày thi môn khác: chỉ lật lại thẻ đã học trong 15 phút.'],
      mock: ['Làm như thi thật, bấm giờ, không xem tài liệu.', 'Xong: chấm, ghi mọi câu sai vào Sổ lỗi sai.'],
      correction: ['Mở Sổ lỗi sai, đọc lại từng câu sai và lời giải.', 'Làm lại đúng những dạng đã sai.'],
      eve: ['Chỉ đọc Sổ lỗi sai và các lưu ý ⚠.', 'Không học bài mới. Ngủ đủ.'],
    }[part.kind] || [];
    const exercises = part.kind === 'light' ? [] : shuffle(learnedItems.filter(p => p.ref).flatMap(p => { const it = itemById(p.ref); return it ? shuffle(it.exercises || []).slice(0, part.kind === 'mock' ? 2 : 1) : []; })).slice(0, part.kind === 'mock' ? 20 : 12);
    $('lesson-main').innerHTML = back() + '<section class="card"><div class="card-head"><h2>' + esc(LP.label(day, titleOf)) + '</h2></div>' +
      '<ul class="tips">' + guides.map(g => '<li>' + esc(g) + '</li>').join('') + '</ul>' +
      (bridge ? '<div class="foot-group"><button type="button" class="btn ghost small" data-act="practice">Mở thẻ ôn tập / Sổ lỗi sai</button></div>' : '') +
      (exercises.length ? '<div class="card-head"><h3>Bài tập tổng hợp</h3><span id="ex-progress" class="muted small"></span></div><div id="exercises"></div>' : '') + '</section>';
    if (exercises.length) exerciseBlock(exercises, () => markDone(key));
    else markDone(key);
  }

  // ---------- navigation ----------
  const handlers = {};
  function back() { return '<button type="button" class="btn ghost small back-btn" data-act="home">‹ Về danh sách phần học</button>'; }
  function home() {
    clearInterval(timer);
    view.section = null;
    const day = plan[date];
    renderChrome(day);
    if (!day) { $('lesson-main').innerHTML = '<section class="card"><p>Hôm nay môn này không có buổi học trong lịch.</p></section>'; return; }
    renderOverview(day);
  }
  function openSection(key) {
    const day = plan[date];
    const s = sectionsOf(day).find(x => x.key === key);
    if (!s) return;
    view.section = key;
    const p = s.part;
    if (p.kind === 'vocab' || p.kind === 'kanji') renderVocab(p, key);
    else if (p.kind === 'grammar') renderGrammar(p, key);
    else if (p.kind === 'topic') renderTopic(p, key);
    else if (p.kind === 'mixed') renderTopic(p, key, p.refs);
    else if (p.kind === 'pe') renderPe(p, key);
    else if (p.kind === 'test') renderTest(day, key);
    else renderPhase(p, key, day);
    window.scrollTo(0, 0);
  }

  document.addEventListener('click', e => {
    const t = e.target.closest('[data-section],[data-act],[data-go],[data-v],[data-check],[data-choice],[data-diag],[data-speak],[data-next-step],[data-open]');
    if (!t) return;
    if (t.dataset.section) return openSection(t.dataset.section);
    if (t.dataset.go) { date = t.dataset.go; return home(); }
    if (t.dataset.v) return handlers.v(t.dataset.v);
    if (t.dataset.check !== undefined) return handlers.check(Number(t.dataset.check));
    if (t.dataset.choice !== undefined) return handlers.choice(Number(t.dataset.ex), Number(t.dataset.choice));
    if (t.dataset.diag !== undefined) return handlers.diag(Number(t.dataset.diag), Number(t.dataset.step), t.dataset.same === '1');
    if (t.dataset.speak) return speak(t.dataset.speak);
    if (t.dataset.open && bridge) return bridge.openPath(t.dataset.open);
    if (t.dataset.nextStep !== undefined) {
      const ol = document.querySelector('[data-worked="' + t.dataset.nextStep + '"]');
      const hidden = ol.querySelector('li[hidden]');
      if (hidden) hidden.hidden = false;
      if (!ol.querySelector('li[hidden]')) { t.hidden = true; ol.parentElement.querySelector('.answer-line').hidden = false; }
      return;
    }
    const act = t.dataset.act;
    if (act === 'home') return home();
    if (act === 'practice' && bridge) return bridge.openPractice(subjectId, '');
    if (act === 'finish-test' && handlers.finishTest) return handlers.finishTest();
  });
  document.addEventListener('change', e => {
    if (e.target.dataset.checklist !== undefined && handlers.checklist) handlers.checklist(Number(e.target.dataset.checklist), e.target.checked);
  });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Enter') return;
    const input = e.target.closest('input.blank, input.answer');
    if (input) handlers.check(Number(input.dataset.ex));
  });

  async function boot() {
    if (!bridge) { $('lesson-main').innerHTML = '<p>Buổi học chỉ có trong app desktop.</p>'; return; }
    const info = await bridge.listPacks();
    curriculum = info.curricula.find(c => c.subjectId === subjectId) || null;
    if (!curriculum) { $('lesson-main').innerHTML = '<section class="card"><p>Môn này chưa có giáo án.</p></section>'; return; }
    cards = info.packs.filter(p => p.subjectId === subjectId).flatMap(p => p.cards);
    const lightDays = (settings.exams || []).map(e => e.date);
    plan = LP.build({ curriculum, cards, dates: curriculum.type === 'pe' ? [] : sessionDates(), lightDays });
    if (!plan[date]) {
      const next = Object.keys(plan).filter(k => !k.startsWith('__') && k >= date).sort()[0];
      if (next) date = next;
    }
    home();
  }
  boot();
})();
