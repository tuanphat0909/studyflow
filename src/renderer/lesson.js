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
  const Dr = window.Drills;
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
  const sessionMinutes = {}; // date -> minutes this subject really has that day (from the calendar)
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
    const examKey = LP.endKey((sub && sub.exam) || curriculum.examDate || S.dateKey(S.addDays(start, 28)), settings.studyUntil);
    const out = [];
    const weeks = new Map();
    for (let d = start; S.dateKey(d) < examKey; d = S.addDays(d, 1)) {
      const wk = S.dateKey(S.startOfWeek(d));
      if (!weeks.has(wk)) weeks.set(wk, S.buildWeek(d, settings));
      const day = weeks.get(wk).find(x => x.key === S.dateKey(d));
      const mine = day ? day.blocks.filter(b => b.type === 'study' && b.subjectId === subjectId) : [];
      if (mine.length) {
        out.push(day.key);
        sessionMinutes[day.key] = mine.reduce((a, b) => a + b.end - b.start, 0);
      }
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
    // No free practice here: everything is studied through the plan (user's choice).
    $('lesson-actions').innerHTML = '';
  }

  // In exercises and tests a word is written in kana; only words on the course's required Kanji
  // list AND already learned by that lesson keep their kanji (vocabulary study itself still shows
  // kanji with furigana). Notes in brackets are dropped: にぎやか（な） → にぎやか, （～が）おおい → おおい.
  const lessonOrder = () => { const order = []; (curriculum.items || []).forEach(i => { if (i.lesson && !order.includes(i.lesson)) order.push(i.lesson); }); return order; };
  function dayLesson() {
    const order = lessonOrder();
    const parts = (plan && plan[date] && plan[date].parts) || [];
    return parts.map(p => p.lesson).filter(Boolean).sort((a, b) => order.indexOf(b) - order.indexOf(a))[0] || order[order.length - 1];
  }
  function inExercise(card, lesson) {
    const order = lessonOrder();
    const upto = order.indexOf(lesson || dayLesson());
    const required = new Set(cards.filter(c => c.tags.includes('Kanji') && (upto < 0 || order.indexOf(c.tags[0]) <= upto)).map(c => Dr.plainWord(c.front)));
    const clean = s => String(s || '').replace(/［[^］]*］/g, '').replace(/[（(][^）)]*[）)]/g, '').replace(/[〜～]/g, '').trim();
    const front = Dr.plainWord(card.front);
    return required.has(front) ? clean(front) : (clean(card.reading) || clean(card.front));
  }

  // Example sentences of every grammar point up to (and including) a lesson, guided tries filled
  // in: the material for sentence exercises.
  function sentencesUpTo(lesson) {
    const order = [];
    (curriculum.items || []).forEach(i => { if (i.lesson && !order.includes(i.lesson)) order.push(i.lesson); });
    const upto = order.indexOf(lesson);
    return (curriculum.items || []).filter(i => i.kind === 'grammar' && (upto < 0 || order.indexOf(i.lesson) <= upto)).flatMap(i =>
      (i.examples || []).concat((i.guided || []).map(x => { const c = K.parseCloze(x[2]); return [c.parts.map((t, b) => t + (c.blanks[b] ? c.blanks[b][0] : '')).join(''), x[3]]; })));
  }

  // Vocabulary learned up to (and including) a lesson: what conjugation drills may use.
  function cardsUpTo(lesson) {
    const order = [];
    (curriculum.items || []).forEach(i => { if (i.lesson && !order.includes(i.lesson)) order.push(i.lesson); });
    const upto = order.indexOf(lesson);
    return cards.filter(c => !c.tags.includes('Kanji') && (upto < 0 || order.indexOf(c.tags[0]) <= upto));
  }
  // Exercises generated from example sentences: no repeats, and a cap per kind so one sentence
  // is not asked five times in slightly different clothes.
  function cappedGenerated(list) {
    const caps = { cloze: 4, pick: 3, listen: 2, word: 3 };
    const seen = new Set();
    const count = {};
    return list.filter(x => {
      const k = x.kind || x.type;
      if (seen.has(x.q + '|' + (x.audio || ''))) return false;
      if ((count[k] = (count[k] || 0) + 1) > (caps[k] || 3)) return false;
      seen.add(x.q + '|' + (x.audio || ''));
      return true;
    });
  }

  // ---------- sections of the day ----------
  function sectionsOf(day) {
    const out = [];
    day.parts.forEach((p, i) => {
      const key = 'p' + i;
      if (p.kind === 'vocab') out.push({ key, part: p, icon: 'speech', name: 'Từ vựng', detail: p.cardIds.length + ' từ', minutes: Math.max(10, Math.round(p.cardIds.length * 1.5)) });
      else if (p.kind === 'kanji') out.push({ key, part: p, icon: 'pencil', name: 'Kanji', detail: p.cardIds.length + ' chữ', minutes: Math.max(8, p.cardIds.length * 2) });
      else if (p.kind === 'grammar') out.push({ key, part: p, icon: 'books', name: 'Ngữ pháp', detail: titleOf(p.ref), minutes: 20 });
      else if (p.kind === 'topic') out.push({ key, part: p, icon: 'ruler', name: p.extra ? 'Ôn thêm' : 'Dạng bài', detail: titleOf(p.ref), minutes: 45 });
      else if (p.kind === 'mixed') out.push({ key, part: p, icon: 'ruler', name: 'Luyện tổng hợp', detail: p.refs.length + ' dạng đã học', minutes: 45 });
      else if (p.kind === 'review') out.push({ key, part: p, icon: 'brain', name: 'Ôn tập tổng hợp', detail: 'tự kiểm tra lại toàn bộ', minutes: 50 });
      else if (p.kind === 'light') out.push({ key, part: p, icon: 'brain', name: 'Ôn nhẹ', detail: 'lật lại từ/dạng đã học', minutes: 15 });
      else if (p.kind === 'mock') out.push({ key, part: p, icon: 'alarm', name: 'Đề thử tổng hợp', detail: 'bấm giờ, như thi thật', minutes: 60 });
      else if (p.kind === 'correction') out.push({ key, part: p, icon: 'pencil', name: 'Chữa đề + Sổ lỗi sai', detail: 'ôn đúng chỗ sai', minutes: 50 });
      else if (p.kind === 'eve') out.push({ key, part: p, icon: 'moon', name: 'Trước ngày thi', detail: 'chỉ đọc lỗi hay sai', minutes: 30 });
      else if (p.kind === 'pe') out.push({ key, part: p, icon: 'laptop', name: 'Giáo án đề PE', detail: titleOf(p.ref), minutes: 60 });
    });
    if (day.phase === 'learn') out.push({ key: 'test', part: { kind: 'test' }, icon: 'memo', name: 'Kiểm tra cuối buổi', detail: 'bấm giờ', minutes: 20, fixed: true });
    // The minutes above are relative weights; fit them to the real length of today's session.
    const total = sessionMinutes[date] || out.reduce((a, s) => a + s.minutes, 0);
    return window.Curriculum.budget(out.map(s => Object.assign({}, s, { weight: s.minutes })), total);
  }

  /*
   * The day as a path of stations (like a game map): done ✓ with its stars, the current one
   * glows with "Chơi", later ones are locked 🔒 (a second click opens one early, so a section that
   * cannot be finished never blocks the day). The last station is the summit (the test).
   */
  let unlockArmed = null;
  function stationState(sections, p) {
    const firstOpen = sections.findIndex(s => !p.done[s.key]);
    return sections.map((s, i) => ({ s, done: Boolean(p.done[s.key]), cur: i === firstOpen, locked: firstOpen >= 0 && i > firstOpen }));
  }
  function renderOverview(day) {
    const p = progress();
    const sections = sectionsOf(day);
    const total = sections.reduce((a, s) => a + s.minutes, 0);
    const st = stationState(sections, p);
    const doneN = st.filter(x => x.done).length;
    const g = gameStats();
    $('lesson-main').innerHTML =
      '<section class="card map-card">' +
      '<div class="player"><div class="p-stats"><div><b>' + g.score + '</b><span>điểm</span></div><div><b>' + (g.obstacles || 0) + '</b><span>chướng ngại đã phá</span></div><div><b>' + (g.fixed || 0) + '</b><span>lỗi đã sửa</span></div></div>' +
      '<button type="button" class="btn ghost small" data-act="sound">' + (window.UI.soundOn() ? '🔊 Âm thanh: bật' : '🔇 Âm thanh: tắt') + '</button></div>' +
      '<div class="card-head"><h2>Hành trình hôm nay</h2><span class="muted small">' + total + ' phút, đúng bằng buổi học trong lịch</span></div>' +
      '<div class="journey"><div class="play-bar"><span style="width:' + Math.round(doneN / sections.length * 100) + '%"></span></div><span class="muted small">Đã vượt ' + doneN + '/' + sections.length + ' chặng</span></div>' +
      '<ol class="stations">' + st.map(({ s, done, cur, locked }, i) => {
        const summit = s.key === 'test';
        const stars = (p.stars || {})[s.key] || (done ? 3 : 0);
        const right = locked ? '<span class="lock">🔒</span>' : cur ? '<span class="go">Chơi ›</span>' : done ? starHtml(Math.min(3, stars)) : '';
        return '<li><button type="button" class="station' + (done ? ' done' : '') + (cur ? ' cur' : '') + (locked ? ' locked' : '') + (summit ? ' summit' : '') + '" data-section="' + s.key + '">' +
          '<span class="st-no">' + (summit ? '頂' : done ? '✓' : i + 1) + '</span>' +
          '<span class="sec-icon">' + window.UI.emo(summit ? 'trophy' : s.part && s.part.extra ? 'seedling' : s.icon) + '</span>' +
          '<span class="sec-text"><strong>' + esc(summit ? 'Đỉnh núi · ' + s.name : s.name) + '</strong><span>' + esc(s.detail) + ' · ~' + s.minutes + ' phút</span></span>' +
          '<span class="sec-meta">' + right + '</span></button></li>';
      }).join('') + '</ol>' +
      (p.test ? '<p class="small">Đỉnh núi lần trước: <strong>' + p.test.score + '/' + p.test.total + '</strong> câu đúng ngay lần đầu.</p>' : '') +
      '</section>';
  }
  // Locked station: the first click explains, a second click within 4 s opens it anyway.
  function tryOpenSection(key) {
    const day = plan[date];
    const st = stationState(sectionsOf(day), progress()).find(x => x.s.key === key);
    if (st && st.locked && unlockArmed !== key) {
      unlockArmed = key;
      setTimeout(() => { if (unlockArmed === key) unlockArmed = null; }, 4000);
      toast('Chặng này đang khoá', 'Hoàn thành chặng trước để mở. Bấm lần nữa nếu muốn mở sớm.');
      return;
    }
    unlockArmed = null;
    openSection(key);
  }

  // ---------- vocabulary & kanji: the study modes of Hanasō, plus listening and matching ----------
  const GAME_MODES = [['balloon', '🎈 Bắn bóng'], ['mole', '🔨 Đập chuột'], ['rain', '🌧 Mưa chữ']];
  const VOCAB_MODES = [['table', 'Bảng từ'], ['cards', 'Thẻ'], ['hide', 'Che nghĩa'], ['choose', 'Chọn nghĩa'], ['type', 'Nhìn nghĩa, gõ từ'], ['listen', 'Nghe chọn từ'], ['match', 'Ghép cặp']].concat(GAME_MODES);
  const KANJI_MODES = [['table', 'Bảng Kanji'], ['cards', 'Thẻ'], ['hide', 'Che cách đọc'], ['choose', 'Chọn cách đọc'], ['type', 'Gõ cách đọc'], ['meaning', 'Chọn nghĩa · Hán Việt']].concat(GAME_MODES);
  const prefs = () => store.load('sf.prefs', { furi: true });
  function rubyHtml(card) {
    if (prefs().furi === false) return esc(Dr.plainWord(card.front));
    return Dr.ruby(card.front, card.reading).map(([t, r]) => (r ? '<ruby>' + esc(t) + '<rt>' + esc(r) + '</rt></ruby>' : esc(t))).join('');
  }
  function recordAnswer(card, ok) {
    const states = store.load('sf.srs', {});
    states[card.id] = SRS.review(states[card.id], ok, todayKey());
    store.save('sf.srs', states);
    store.save('sf.activity', window.Stats.logReview(store.load('sf.activity', {}), todayKey()));
  }
  function lessonNumber(part) { const m = String(part.lesson || '').match(/\d+/); return m ? m[0] : ''; }

  function renderVocab(part, key, startMode) {
    const isKanji = part.kind === 'kanji';
    const modes = isKanji ? KANJI_MODES : VOCAB_MODES;
    const mode = startMode || 'cards';
    // Switching mode leaves any game (and its obstacle window) behind.
    closeOverlay();
    handlers.obstacleEnd = null;
    const list = part.cardIds.map(cardById).filter(Boolean);
    const pool = cards.filter(c => isKanji ? c.tags.includes('Kanji') : !c.tags.includes('Kanji'));
    const head =
      back() + '<section class="card"><div class="card-head"><h2>' + (isKanji ? 'Kanji' : 'Từ vựng') + ' · ' + list.length + (isKanji ? ' chữ' : ' từ') + '</h2>' +
      '<div class="foot-group">' +
      '<button type="button" class="btn ghost small" data-furi="1">ふ Furigana: ' + (prefs().furi === false ? 'tắt' : 'bật') + '</button></div></div>' +
      '<div class="chips mode-chips">' + modes.map(([k, v]) => '<span class="chip"><button type="button" data-vmode="' + k + '" aria-pressed="' + (k === mode) + '">' + esc(v) + '</button></span>').join('') + '</div>' +
      '<div id="vbody"></div></section>';
    $('lesson-main').innerHTML = head;
    handlers.vmode = m => renderVocab(part, key, m);
    handlers.furi = () => { const p = prefs(); p.furi = p.furi === false; store.save('sf.prefs', p); renderVocab(part, key, mode); };
    const body = $('vbody');

    /*
     * Learn until known: words answered right are "known" for this section (saved, shared by all
     * modes) and skipped; the ones missed are shuffled into the next round, again and again, until
     * every word is known. "Học tất cả" starts over with the whole list at any moment.
     */
    const knownSet = () => new Set(((progress().known || {})[key]) || []);
    const saveKnown = set => { const pr = progress(); pr.known = pr.known || {}; pr.known[key] = Array.from(set); saveProgress(pr); };
    handlers.vocabAll = () => { saveKnown(new Set()); renderVocab(part, key, mode); };
    const unit = isKanji ? ' chữ' : ' từ';
    const roundBar = (round, unknownLeft) => {
      const knownCount = list.filter(c => knownSet().has(c.id)).length;
      return '<div class="round-bar"><span>Vòng <strong>' + round + '</strong> · còn <strong>' + unknownLeft + '</strong> chưa thuộc / ' + list.length + unit +
        ' · đã thuộc ' + knownCount + '</span><button type="button" class="btn ghost small" data-act="vocab-all">↺ Học tất cả</button></div>';
    };
    const allKnown = () => {
      if (!progress().done[key]) markDone(key);
      saveStars(key, 3);
      body.innerHTML = '<div class="summary">' + window.UI.emo('trophy', 'xl') + '<div class="big">' + list.length + '/' + list.length + '</div>' +
        '<p>Bạn đã thuộc hết' + unit + ' của phần này. Muốn ôn lại từ đầu thì bấm "Học tất cả", hoặc thử một chế độ khác.</p>' +
        '<div class="actions"><button type="button" class="btn" data-act="vocab-all">↺ Học tất cả</button></div></div>';
      window.UI.celebrate();
    };
    const roundEnd = (round, right, total, missed) => {
      body.innerHTML = roundBar(round, missed.length) + '<div class="summary"><div class="big">' + right + '/' + total + '</div>' +
        '<p>Còn <strong>' + missed.length + '</strong>' + unit + ' chưa thuộc: ' + missed.map(c => esc(Dr.plainWord(c.front))).join('、') + '.<br>Trộn lại và học tiếp cho đến khi thuộc hết.</p>' +
        '<div class="actions"><button type="button" class="btn" data-act="vocab-next">Học tiếp vòng ' + (round + 1) + ' (Enter)</button></div></div>';
    };

    if (mode === 'table') {
      // Look-up table for when a word slips: today's words, the whole lesson, or the whole course.
      let scope = 'today';
      let query = '';
      const drawTable = () => {
        const base = scope === 'today' ? list : scope === 'lesson' ? pool.filter(c => c.tags[0] === part.lesson) : pool;
        const q = K.normalize(query);
        const rows = base.filter(c => !q || [c.front, c.reading, c.back].some(x => K.normalize(x).includes(q)));
        body.innerHTML = '<div class="table-tools"><div class="chips">' + [['today', 'Hôm nay (' + list.length + ')'], ['lesson', 'Cả ' + esc(part.lesson)], ['all', 'Toàn giáo trình']].map(([k, v]) =>
          '<span class="chip"><button type="button" data-scope="' + k + '" aria-pressed="' + (k === scope) + '">' + v + '</button></span>').join('') + '</div>' +
          '<input id="table-search" class="answer" placeholder="Tìm theo chữ, cách đọc hoặc nghĩa" value="' + esc(query) + '"></div>' +
          '<p class="muted small">' + rows.length + (isKanji ? ' chữ' : ' từ') + '</p><table class="vtable"><thead><tr><th>' + (isKanji ? 'Kanji' : 'Từ') + '</th><th>Cách đọc</th><th>Nghĩa</th>' + (isKanji ? '<th>Hán Việt</th>' : '') + '<th></th></tr></thead><tbody>' +
          rows.map(c => { const k = Dr.kanjiParts(c); return '<tr><td class="jp">' + rubyHtml(c) + '</td><td class="muted">' + esc(c.reading) + '</td><td>' + esc(isKanji ? k.meaning : c.back) + '</td>' + (isKanji ? '<td>' + esc(k.hanviet) + '</td>' : '') +
            '<td><button type="button" class="speak" data-speak="' + esc(c.reading || c.front) + '">🔊</button></td></tr>'; }).join('') + '</tbody></table>';
        const box = $('table-search');
        box.addEventListener('input', () => { query = box.value; const pos = box.selectionStart; drawTable(); const nb = $('table-search'); nb.focus(); nb.setSelectionRange(pos, pos); });
      };
      handlers.scope = sc => { scope = sc; drawTable(); };
      return drawTable();
    }

    if (mode === 'cards') {
      let i = 0;
      let flipped = false;
      let right = 0;
      let round = 1;
      let missed = [];
      const kn = knownSet();
      let queue = Dr.shuffle(list.filter(c => !kn.has(c.id)));
      if (!queue.length) return allKnown();
      const draw = () => {
        const c = queue[i];
        const k = Dr.kanjiParts(c);
        body.innerHTML = roundBar(round, queue.length - i + missed.length) + '<div class="progress"><span style="width:' + (i / queue.length * 100) + '%"></span></div>' +
          '<div class="flash"><div class="front' + (c.front.length > 12 ? ' long' : '') + '">' + (flipped ? rubyHtml(c) : esc(Dr.plainWord(c.front))) + '</div>' +
          (flipped ? '<div class="back">' + esc(isKanji ? k.meaning : c.back) + '</div>' + (isKanji && k.hanviet ? '<div class="reading">' + esc(k.hanviet) + '</div>' : '') : '') +
          '<button type="button" class="speak" data-speak="' + esc(c.reading || c.front) + '">🔊 Nghe</button></div>' +
          '<div class="actions">' + (flipped
            ? '<button type="button" class="btn bad" data-card="0">Chưa nhớ</button><button type="button" class="btn" data-card="1">Nhớ rồi</button>'
            : '<button type="button" class="btn" data-card="flip">Lật thẻ</button>') + '</div>';
      };
      handlers.card = v => {
        if (v === 'flip') { flipped = true; speak(queue[i].reading || queue[i].front); return draw(); }
        const ok = v === '1';
        recordAnswer(queue[i], ok);
        if (ok) { right++; kn.add(queue[i].id); saveKnown(kn); } else missed.push(queue[i]);
        i++;
        flipped = false;
        if (i >= queue.length) return missed.length ? roundEnd(round, right, queue.length, missed) : allKnown();
        draw();
      };
      handlers.vocabNext = () => { round++; queue = Dr.shuffle(missed); missed = []; i = 0; right = 0; flipped = false; draw(); };
      return draw();
    }

    if (mode === 'hide') {
      // Grid like Hanasō: everything visible except the meaning (or reading); click a card to check yourself.
      body.innerHTML = '<p class="muted small">Tự nhớ ' + (isKanji ? 'cách đọc' : 'nghĩa') + ' rồi bấm vào thẻ để kiểm tra.</p><div class="vgrid">' + list.map(c =>
        '<button type="button" class="vcell" data-reveal="' + esc(c.id) + '"><span class="w">' + (isKanji ? esc(Dr.plainWord(c.front)) : rubyHtml(c)) + '</span>' +
        '<span class="m" hidden>' + esc(isKanji ? (c.reading + ' · ' + c.back) : c.back) + '</span></button>').join('') + '</div>';
      handlers.reveal = id => {
        const cell = document.querySelector('[data-reveal="' + id + '"] .m');
        if (cell) cell.hidden = false;
        speak(cardById(id).reading || cardById(id).front);
        if (!document.querySelector('.vcell .m[hidden]')) markDone(key);
      };
      return;
    }

    if (mode === 'match') {
      const kn = knownSet();
      let todo = Dr.shuffle(list.filter(c => !kn.has(c.id)));
      if (!todo.length) return allKnown();
      let round = 1;
      let rounds = [];
      let missedIds = new Set();
      // Matching needs at least 3 pairs: borrow already-known words as fillers (not counted).
      const buildRounds = () => {
        rounds = [];
        for (let i = 0; i < todo.length; i += 5) rounds.push(todo.slice(i, i + 5));
        const last = rounds[rounds.length - 1];
        const fillers = Dr.shuffle(list.filter(c => !todo.includes(c)));
        while (last.length < 3 && fillers.length) last.push(fillers.pop());
      };
      buildRounds();
      let r = 0;
      let wrongTries = 0;
      const drawRound = () => {
        const set = Dr.matchSet(rounds[r], 5);
        let picked = null;
        let left = set.left.length;
        body.innerHTML = roundBar(round, todo.length) + '<p class="muted small">Lượt ' + (r + 1) + '/' + rounds.length + ': bấm một từ rồi bấm nghĩa của nó.</p><div class="match">' +
          '<div>' + set.left.map(x => '<button type="button" class="mcell" data-mleft="' + esc(x.id) + '">' + esc(x.text) + '</button>').join('') + '</div>' +
          '<div>' + set.right.map(x => '<button type="button" class="mcell" data-mright="' + esc(x.id) + '">' + esc(x.text) + '</button>').join('') + '</div></div>';
        handlers.mleft = (id, el) => { document.querySelectorAll('[data-mleft]').forEach(b => b.classList.remove('on')); el.classList.add('on'); picked = id; speak(cardById(id).reading || cardById(id).front); };
        handlers.mright = (id, el) => {
          if (!picked) return;
          const l = document.querySelector('[data-mleft="' + picked + '"]');
          if (picked === id) {
            l.disabled = true; el.disabled = true; l.classList.add('right'); el.classList.add('right'); l.classList.remove('on');
            recordAnswer(cardById(id), true);
            picked = null;
            if (--left === 0) {
              r++;
              if (r < rounds.length) { setTimeout(drawRound, 400); return; }
              // Round over: words matched without a mistake are known, the others go round again.
              todo.forEach(c => { if (!missedIds.has(c.id)) kn.add(c.id); });
              saveKnown(kn);
              const missed = todo.filter(c => missedIds.has(c.id));
              setTimeout(() => (missed.length ? roundEnd(round, todo.length - missed.length, todo.length, missed) : allKnown()), 400);
              handlers.vocabNext = () => { round++; todo = Dr.shuffle(missed); missedIds = new Set(); wrongTries = 0; r = 0; buildRounds(); drawRound(); };
            }
          } else {
            wrongTries++;
            el.classList.add('wrong');
            setTimeout(() => el.classList.remove('wrong'), 500);
            missedIds.add(picked);
            recordAnswer(cardById(picked), false);
          }
        };
      };
      return drawRound();
    }

    if (GAME_MODES.some(([k]) => k === mode)) return playGame(mode, part, key, list, pool, isKanji, body);

    // Question modes: choose / type / listen / meaning (kanji).
    const kn = knownSet();
    let queue = Dr.shuffle(list.filter(c => !kn.has(c.id)));
    if (!queue.length) return allKnown();
    let round = 1;
    let missed = [];
    let i = 0;
    let right = 0;
    let answered = false;
    const draw = () => {
      const c = queue[i];
      const k = Dr.kanjiParts(c);
      let prompt = '';
      let control = '';
      if (mode === 'type') {
        prompt = isKanji ? esc(Dr.plainWord(c.front)) + '<div class="muted small">Gõ cách đọc bằng hiragana</div>'
          : esc(c.back) + '<div class="muted small">Gõ từ tiếng Nhật (hiragana hoặc kanji đều được)</div>';
        control = '<input class="answer type-answer" id="type-answer" autocomplete="off"' + (answered ? ' disabled' : '') + '>' +
          (answered ? '' : '<button type="button" class="btn small" data-typecheck="1">Kiểm tra</button>');
      } else {
        const kind = mode === 'listen' ? 'word' : mode === 'choose' ? (isKanji ? 'reading' : 'meaning') : 'meaning';
        // The question is cached per card AND per mode: cards are shared between modes, so a
        // question built for "listen" (word options) must never show up in "choose" (meanings).
        const q = c._q && c._qmode === mode ? c._q : (c._qmode = mode, c._q = Dr.choice(c, pool, kind));
        prompt = mode === 'listen' ? '<button type="button" class="speak big-speak" data-speak="' + esc(c.reading || c.front) + '">🔊 Nghe lại</button><div class="muted small">Chọn từ bạn vừa nghe</div>'
          // Vocab: show furigana (the class has not learned these kanji yet; follows the ふ toggle).
          // Kanji deck: keep the bare kanji, because reading it IS the question.
          : (isKanji ? esc(Dr.plainWord(c.front)) : rubyHtml(c)) + (isKanji && mode === 'meaning' ? '<div class="muted small">Chọn nghĩa</div>' : '');
        // Word options (vocabulary) get furigana too; meanings and readings are plain text.
        const optionHtml = o => {
          if (kind !== 'word' || isKanji) return esc(o);
          const card = pool.find(x => Dr.plainWord(x.front) === o);
          return card ? rubyHtml(card) : esc(o);
        };
        control = '<div class="options">' + q.options.map((o, n) =>
          '<button type="button" data-opt="' + n + '" class="' + (answered && n === q.answer ? 'right' : answered && n === c._picked ? 'wrong' : '') + '"' + (answered ? ' disabled' : '') + '>' + optionHtml(o) + '</button>').join('') + '</div>';
      }
      const reveal = answered ? '<p class="' + (c._ok ? 'ok' : 'no') + '">' + (c._ok ? '✓ Đúng' : '✗ Đáp án') + ': ' + rubyHtml(c) + ' (' + esc(c.reading || '') + ') · ' + esc(isKanji ? k.meaning + (k.hanviet ? ' · ' + k.hanviet : '') : c.back) + '</p>' +
        '<div class="actions"><button type="button" class="btn" data-qnext="1">Câu tiếp (Enter)</button></div>' : '';
      body.innerHTML = roundBar(round, queue.length - i + missed.length - (answered && c._ok ? 1 : 0)) + '<div class="progress"><span style="width:' + (i / queue.length * 100) + '%"></span></div>' +
        '<p class="muted small">Câu ' + (i + 1) + '/' + queue.length + ' · đúng ' + right + '</p>' +
        '<div class="flash"><div class="front long">' + prompt + '</div></div>' + control + reveal;
      if (mode === 'listen' && !answered) speak(c.reading || c.front);
      const inp = $('type-answer');
      if (inp && !answered) inp.focus();
    };
    const settle = ok => {
      const c = queue[i];
      c._ok = ok;
      answered = true;
      if (ok) { right++; kn.add(c.id); saveKnown(kn); } else missed.push(c);
      recordAnswer(c, ok);
      speak(c.reading || c.front);
      draw();
    };
    queue.forEach(c => { delete c._q; delete c._qmode; delete c._picked; delete c._ok; });
    if (mode === 'meaning' && isKanji) queue.forEach(c => { c._qmode = mode; c._q = Dr.choice(Object.assign({}, c, { back: Dr.kanjiParts(c).meaning }), pool.map(x => Object.assign({}, x, { back: Dr.kanjiParts(x).meaning })), 'meaning'); });
    handlers.opt = n => { if (answered) return; const c = queue[i]; c._picked = n; settle(n === c._q.answer); };
    handlers.typecheck = () => {
      if (answered) return;
      const c = queue[i];
      const val = ($('type-answer') || {}).value || '';
      const accept = isKanji ? Dr.typeAccept({ front: c.reading, reading: '' }) : Dr.typeAccept(c);
      settle(K.checkText(val, accept));
    };
    handlers.qnext = () => {
      queue.forEach(c => { if (c === queue[i]) { delete c._ok; } });
      i++;
      answered = false;
      if (i >= queue.length) {
        queue.forEach(c => { delete c._q; delete c._picked; });
        return missed.length ? roundEnd(round, right, queue.length, missed) : allKnown();
      }
      draw();
    };
    handlers.vocabNext = () => {
      round++;
      queue = Dr.shuffle(missed);
      missed = [];
      i = 0; right = 0; answered = false;
      queue.forEach(c => { delete c._q; delete c._qmode; delete c._picked; delete c._ok; });
      if (mode === 'meaning' && isKanji) queue.forEach(c => { c._qmode = mode; c._q = Dr.choice(Object.assign({}, c, { back: Dr.kanjiParts(c).meaning }), pool.map(x => Object.assign({}, x, { back: Dr.kanjiParts(x).meaning })), 'meaning'); });
      draw();
    };
    draw();
  }

  /*
   * Arcade games on the section's words (games.js). Vocabulary: the Vietnamese meaning is shown,
   * hit the Japanese word (written as in exercises: kana unless it is a required kanji). Kanji: the
   * meaning · Hán Việt is shown, hit the kanji. Rain: the Japanese falls, press its meaning.
   * A missed word comes back 2–3 questions later; 5 misses pause the game to look at those words.
   */
  function playGame(mode, part, key, list, pool, isKanji, body) {
    const jp = c => (isKanji ? Dr.plainWord(c.front) : inExercise(c));
    const vi = c => (isKanji ? (Dr.kanjiParts(c).meaning + (Dr.kanjiParts(c).hanviet ? ' · ' + Dr.kanjiParts(c).hanviet : '')) : String(c.back || '').split(' · ')[0]);
    const say = c => Dr.plainWord(c.reading || c.front).replace(/[（(][^）)]*[）)]/g, '');
    const asJp = c => Object.assign({}, c, { front: jp(c) });
    const jpPool = pool.map(asJp);
    const goal = Math.max(10, Math.min(25, list.length + 5));
    let order = [];
    let due = [];
    let asked = 0;
    let errs = [];
    let paused = false;
    const nextCard = () => {
      asked++;
      const d = due.findIndex(x => x.at <= asked);
      if (d >= 0) return due.splice(d, 1)[0].card;
      if (!order.length) order = Dr.shuffle(list);
      return order.shift();
    };
    const question = c => {
      const q = Dr.choice(asJp(c), jpPool, 'word');
      return { id: c.id, card: c, prompt: vi(c), right: jp(c), options: q.options, say: say(c) };
    };
    const gameKey = key + ':' + mode;
    const best = () => ((progress().games || {})[gameKey]) || 0;
    body.innerHTML = '<p class="muted small">Đạt ' + goal + ' câu đúng để qua màn. Kỷ lục: ' + best() + ' điểm.</p><div id="game-host" class="game-host"></div>';
    const host = $('game-host');
    let score = 0;
    let combo = 0;
    const onResult = (item, ok) => {
      const c = item.card || cardById(item.id);
      if (c) recordAnswer(c, ok);
      if (ok) { combo++; score += 10 + Math.min(combo, 10); addGame({ score: 10 + Math.min(combo, 10) }); return; }
      combo = 0;
      if (c) { due.push({ card: c, at: asked + 2 + Math.floor(Math.random() * 2) }); if (!errs.includes(c)) errs.push(c); }
      if (errs.length >= 5) {
        paused = true;
        const five = errs.splice(0, 5);
        addGame({ obstacles: 1 });
        window.UI.sfx.rock();
        overlay('<div class="wall"></div><h2>Chướng ngại vật!</h2><p>Bạn đã sai 5 từ. Đọc to từng từ dưới đây, chúng sẽ quay lại ngay trong màn.</p>' +
          '<ol class="ob-list">' + five.map(x => '<li><span class="jp">' + esc(jp(x)) + '</span><strong>' + esc(vi(x)) + '</strong></li>').join('') + '</ol>' +
          '<div class="actions"><button type="button" class="btn" data-act="obstacle-end">Tôi nhớ rồi, chơi tiếp! (Enter)</button></div>');
        five.forEach((x, k) => setTimeout(() => speak(say(x)), k * 1100));
        handlers.obstacleEnd = () => { closeOverlay(); addGame({ fixed: five.length }); paused = false; handlers.obstacleEnd = null; };
      }
    };
    const onEnd = r => {
      const total = r.right + r.wrong;
      const stars = starsFor(r.right, total);
      const pr = progress();
      pr.games = pr.games || {};
      pr.games[gameKey] = Math.max(pr.games[gameKey] || 0, score);
      saveProgress(pr);
      window.UI.sfx.win();
      host.innerHTML = '<div class="level-end">' + window.UI.emo(stars === 3 ? 'trophy' : 'star', 'xl') + '<h3>Qua màn ' + esc(window.Games.names[mode]) + '!</h3>' + starHtml(stars) +
        '<div class="end-stats"><div><b>' + r.right + '/' + total + '</b><span>trúng</span></div><div><b>' + score + '</b><span>điểm' + (score >= best() ? ' · kỷ lục' : '') + '</span></div><div><b>x' + r.combo + '</b><span>combo dài nhất</span></div></div>' +
        '<div class="actions"><button type="button" class="btn ghost" data-vmode="' + mode + '">↺ Chơi lại</button><button type="button" class="btn" data-act="home">Về bản đồ ›</button></div></div>';
      window.UI.celebrate();
    };
    const opts = { goal, onResult, onEnd, speak, paused: () => paused };
    if (mode === 'rain') opts.items = list.map(c => ({ id: c.id, card: c, jp: jp(c), vi: vi(c), say: say(c) }));
    else opts.next = () => question(nextCard());
    window.Games.run(mode, host, opts);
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
    } else if (ex.type === 'choice' || ex.type === 'listen') {
      body = '<p class="ex-q">' + (ex.type === 'listen' ? '<button type="button" class="speak" data-speak="' + esc(ex.audio) + '">🔊 Nghe</button> ' : '') + esc(ex.q) + '</p><div class="options">' + ex.options.map((o, k) =>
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
    const checkBtn = done || ex.type === 'choice' || ex.type === 'listen' ? '' : '<button type="button" class="btn small" data-check="' + idx + '">Kiểm tra</button>';
    return '<div class="exercise">' + body + checkBtn + feedback + '</div>';
  }
  function answerText(ex) {
    if (ex.type === 'cloze') return K.parseCloze(ex.q).blanks.map(b => b[0] || '(để trống)').join(' / ');
    if (ex.type === 'choice' || ex.type === 'listen') return ex.options[ex.answer];
    if (ex.type === 'number') return ex.display || String(ex.value);
    return (ex.accept || [])[0] || '';
  }
  // root: the element the question is drawn in. Inputs are looked up inside it only: an obstacle
  // window draws its own questions (same data-ex numbers) over the level behind it.
  function gradeExercise(ex, idx, st, root) {
    const scope = root || document;
    if (ex.type === 'cloze') {
      const blanks = K.parseCloze(ex.q).blanks;
      st.values = blanks.map((_, b) => (scope.querySelector('[data-ex="' + idx + '"][data-blank="' + b + '"]') || {}).value || '');
      st.result = blanks.every((acc, b) => K.checkText(st.values[b], acc));
    } else if (ex.type === 'number' || ex.type === 'text') {
      st.value = (scope.querySelector('.answer[data-ex="' + idx + '"]') || {}).value || '';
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

  /*
   * Play engine: exercises are played like a game level, ONE question at a time.
   *   - progress bar, score (+10, more with a combo), Combo xN from 3 right in a row, sounds
   *   - right: praise and the next question comes by itself; wrong: the card shakes, the answer
   *     and explanation stay until Enter / "Tiếp tục"
   *   - practice: a missed question comes back 2–3 questions later; 5 misses = an obstacle:
   *     review those 5, then answer all of them right to break the rocks and go on
   *   - exam (opts.exam, the end-of-session test): a miss goes to the end of the queue and must be
   *     cleared too; the score is what was right at the FIRST try
   * Every miss is saved in the day's mistake bank (it comes back on the summit test).
   * onAllDone(states): states[i].result = right at the first try. opts.key saves the stars (1–3).
   */
  const PRAISE = ['Chính xác!', 'Tuyệt!', 'Giỏi quá!', 'Đúng rồi!', 'Chuẩn luôn!', 'Quá đỉnh!'];
  function gameStats() { return store.load('sf.game', { score: 0, obstacles: 0, fixed: 0 }); }
  function addGame(patch) { const g = gameStats(); Object.keys(patch).forEach(k => { g[k] = (g[k] || 0) + patch[k]; }); store.save('sf.game', g); return g; }
  function bankMiss(ex) {
    const p = progress();
    p.bank = p.bank || [];
    if (!p.bank.some(x => x.q === ex.q && x.type === ex.type) && p.bank.length < 60) { p.bank.push(ex); saveProgress(p); }
  }
  function starsFor(right, total) { const r = total ? right / total : 0; return r >= 0.9 ? 3 : r >= 0.7 ? 2 : 1; }
  function saveStars(key, n) { const p = progress(); p.stars = p.stars || {}; if (!(p.stars[key] >= n)) { p.stars[key] = n; saveProgress(p); } }
  const starHtml = n => '<span class="stars">' + '★'.repeat(n) + '<span class="off">' + '★'.repeat(3 - n) + '</span></span>';
  const plainQ = ex => String(ex.q || '').replace(/\{[^}]*\}/g, '＿＿');

  // Overlay (obstacle, level end) on top of the lesson.
  function overlay(html) {
    let ov = $('play-ov');
    if (!ov) { ov = document.createElement('div'); ov.id = 'play-ov'; ov.className = 'play-ov'; document.body.appendChild(ov); }
    ov.innerHTML = '<div class="play-ov-box">' + html + '</div>';
    ov.hidden = false;
    return ov.querySelector('.play-ov-box');
  }
  function closeOverlay() { const ov = $('play-ov'); if (ov) { ov.hidden = true; ov.innerHTML = ''; } }

  const PLAY_HANDLERS = ['check', 'choice', 'keyChoice', 'focusNext', 'diag', 'playNext', 'playAgain', 'obstacleGo', 'obstacleEnd', 'stopPlay'];
  function exerciseBlock(list, onAllDone, opts) {
    opts = opts || {};
    const host = opts.host || $('exercises');
    const states = list.map(() => ({}));
    const cleared = new Set();
    let queue = list.map((_, i) => i);
    let cur = null;
    let combo = 0;
    let bestCombo = 0;
    let score = 0;
    let errs = [];
    let waiting = false; // answered wrong, waiting for "Tiếp tục"
    let advance = null;
    let over = false;
    if (!list.length) { if (onAllDone) onAllDone(states); return states; }

    const hud = () => {
      const pct = Math.round(cleared.size / list.length * 100);
      const right = opts.sub ? '<span class="rocks">' + list.map((_, k) => '<i class="rock' + (k < cleared.size ? ' gone' : '') + '"></i>').join('') + '</span>'
        : (combo >= 3 ? '<span class="combo">Combo x' + combo + '</span>' : '') + '<span class="score">⭐ ' + score + '</span>' +
          (opts.exam ? '' : '<span class="err-dots" title="Sai 5 lần sẽ gặp chướng ngại">Lỗi ' + [0, 1, 2, 3, 4].map(k => '<i class="' + (k < errs.length ? 'f' : '') + '"></i>').join('') + '</span>');
      return '<div class="play-hud"><div class="play-bar"><span style="width:' + pct + '%"></span></div>' +
        '<div class="play-stats"><span class="count">' + cleared.size + '/' + list.length + '</span>' + right + '</div></div>';
    };
    const draw = (shake) => {
      const ex = list[cur.idx];
      const st = cur.st;
      let after = '';
      if (st.result === true) after = '<p class="praise">' + esc(cur.praise) + (combo >= 3 ? ' · Combo x' + combo : '') + '</p>';
      if (st.result === false) after = '<div class="actions"><button type="button" class="btn" data-act="play-next">Tiếp tục (Enter)</button></div>';
      host.innerHTML = hud() + '<div class="play-card' + (shake ? ' shake' : '') + (st.result === true ? ' good' : '') + '">' +
        (cur.retry ? '<span class="retry-tag">Làm lại câu đã sai</span>' : '') +
        exerciseHtml(ex, cur.idx, st).replace('<p class="ok">✓ Đúng</p>', '') + after + '</div>';
      const prog = $('ex-progress');
      if (prog && !opts.sub) prog.textContent = cleared.size + '/' + list.length + ' câu';
      if (st.result === undefined) { const inp = host.querySelector('input:not([disabled])'); if (inp) inp.focus(); else if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); }
    };
    const sayAnswer = ex => {
      if (ex.say) return speak(ex.say);
      if (ex.type === 'cloze') { const c = K.parseCloze(ex.q); speak(c.parts.map((t, b) => t + (c.blanks[b] ? c.blanks[b][0] : '')).join('')); }
    };
    const settle = ok => {
      const idx = cur.idx;
      if (states[idx].result === undefined) states[idx].result = ok;
      sayAnswer(list[idx]);
      if (ok) {
        cleared.add(idx);
        combo++;
        bestCombo = Math.max(bestCombo, combo);
        const pts = 10 + Math.min(combo, 10);
        score += pts;
        if (!opts.sub) addGame({ score: pts });
        if (cur.retry && !opts.sub) addGame({ fixed: 1 });
        if (combo >= 3) window.UI.sfx.combo(combo); else window.UI.sfx.good();
        cur.praise = PRAISE[Math.floor(Math.random() * PRAISE.length)];
        draw(false);
        advance = setTimeout(next, 750);
      } else {
        combo = 0;
        window.UI.sfx.bad();
        if (!opts.sub) bankMiss(list[idx]);
        // Practice: comes back 2–3 questions later. Exam / obstacle: at the end of the queue.
        if (opts.exam || opts.sub) queue.push(idx); else queue.splice(Math.min(queue.length, 2 + Math.floor(Math.random() * 2)), 0, idx);
        if (!opts.exam && !opts.sub && !errs.includes(idx)) errs.push(idx);
        waiting = true;
        draw(true);
      }
    };
    function next() {
      clearTimeout(advance);
      if (over) return;
      waiting = false;
      if (errs.length >= 5) return obstacle();
      queue = queue.filter(i => !cleared.has(i));
      if (!queue.length) return done();
      const idx = queue.shift();
      cur = { idx, st: {}, retry: states[idx].result === false };
      draw(false);
    }
    function done() {
      over = true;
      if (opts.sub) { if (onAllDone) onAllDone(states); return; }
      const right = states.filter(s => s.result).length;
      const stars = starsFor(right, list.length);
      if (opts.key) saveStars(opts.key, stars);
      window.UI.sfx.win();
      host.innerHTML = '<div class="level-end">' + window.UI.emo(stars === 3 ? 'trophy' : stars === 2 ? 'star' : 'seedling', 'xl') +
        '<h3>' + (opts.exam ? 'Hoàn thành bài kiểm tra!' : 'Hoàn thành màn!') + '</h3>' + starHtml(stars) +
        '<div class="end-stats"><div><b>' + right + '/' + list.length + '</b><span>đúng ngay lần đầu</span></div><div><b>' + score + '</b><span>điểm</span></div><div><b>x' + bestCombo + '</b><span>combo dài nhất</span></div></div>' +
        '<div class="actions"><button type="button" class="btn ghost" data-act="play-again">↺ Chơi lại</button><button type="button" class="btn" data-act="home">Về bản đồ ›</button></div></div>';
      window.UI.celebrate();
      if (onAllDone) onAllDone(states);
    }
    // 5 misses: look at the five, then answer all of them right (a small level inside the level).
    function obstacle() {
      const five = errs.splice(0, 5);
      addGame({ obstacles: 1 });
      window.UI.sfx.rock();
      const box = overlay('<div class="wall"></div><h2>Chướng ngại vật!</h2><p>Bạn đã sai 5 câu. Xem kỹ 5 câu này, rồi trả lời đúng hết để phá đá đi tiếp.</p>' +
        '<ol class="ob-list">' + five.map(i => '<li><span>' + esc(plainQ(list[i])) + '</span><strong>' + esc(answerText(list[i])) + '</strong></li>').join('') + '</ol>' +
        '<div class="actions"><button type="button" class="btn" data-act="obstacle-go">Tôi nhớ rồi, làm lại! (Enter)</button></div>');
      box.scrollTop = 0;
      // The level's own handlers, restored when the rocks are broken.
      const mine = {};
      PLAY_HANDLERS.forEach(h => { mine[h] = handlers[h]; });
      const restore = () => PLAY_HANDLERS.forEach(h => { handlers[h] = mine[h]; });
      handlers.keyChoice = () => true;
      handlers.focusNext = () => handlers.obstacleGo();
      handlers.obstacleGo = () => {
        const inner = overlay('<h2>Phá đá</h2><div id="ob-host" class="ob-host"></div>');
        exerciseBlock(five.map(i => list[i]), () => {
          addGame({ fixed: five.length });
          five.forEach(i => cleared.add(i));
          window.UI.sfx.win();
          overlay('<h2>Vượt chướng ngại!</h2><p>5 câu sai đã được sửa. Chúng sẽ quay lại ở bài kiểm tra cuối buổi để kiểm tra lần cuối.</p>' +
            '<div class="actions"><button type="button" class="btn" data-act="obstacle-end">Đi tiếp → (Enter)</button></div>');
          handlers.keyChoice = () => true;
          handlers.obstacleEnd = () => { restore(); closeOverlay(); next(); };
          handlers.focusNext = () => handlers.obstacleEnd();
        }, { host: inner.querySelector('#ob-host'), sub: true });
      };
    }

    handlers.check = idx => { if (!cur || idx !== cur.idx || cur.st.result !== undefined) return; settle(gradeExercise(list[idx], idx, cur.st, host)); };
    handlers.choice = (idx, k) => {
      if (!cur || idx !== cur.idx || cur.st.result !== undefined) return;
      cur.st.picked = k;
      cur.st.result = k === list[idx].answer;
      settle(cur.st.result);
    };
    handlers.keyChoice = n => {
      if (!cur || over) return false;
      if (waiting) { next(); return true; }
      const ex = list[cur.idx];
      if (!ex.options || cur.st.result !== undefined || n >= ex.options.length) return false;
      handlers.choice(cur.idx, n);
      return true;
    };
    handlers.focusNext = () => {
      if (over) return;
      if (waiting || (cur && cur.st.result === true)) return next();
      const inp = host.querySelector('input:not([disabled])');
      if (inp) inp.focus();
    };
    handlers.playNext = () => next();
    handlers.playAgain = () => exerciseBlock(list, onAllDone, opts);
    handlers.diag = (idx, step, same) => {
      const st = cur.st;
      if (same) { st.diag = step + 1; if (st.diag >= list[idx].steps.length) st.diagFound = undefined; } else st.diagFound = step;
      draw(false);
    };
    handlers.stopPlay = () => { over = true; clearTimeout(advance); };
    next();
    return states;
  }

  // ---------- grammar: learn, reorder sentences, pick the right sentence, listen & repeat ----------
  const GRAMMAR_MODES = [['learn', 'Học + bài tập'], ['reorder', 'Sắp xếp câu'], ['pick', 'Chọn câu đúng nghĩa'], ['shadow', 'Nghe & nhắc lại']];

  function renderGrammar(part, key, startMode) {
    const g = itemById(part.ref);
    const mode = startMode || 'learn';
    const examples = (g.examples || []).filter(e => e && e[0]);
    // Sentences from the other grammar points of the same lesson: distractors for "pick".
    const sameLesson = curriculum.items.filter(i => i.kind === 'grammar' && i.lesson === g.lesson && i.id !== g.id).flatMap(i => i.examples || []);
    $('lesson-main').innerHTML = back() +
      '<section class="card"><div class="card-head"><h2>' + esc(g.title) + '</h2>' +
      '<div class="foot-group"><span class="muted small">' + esc(g.lesson || '') + '</span></div></div>' +
      '<div class="chips mode-chips">' + GRAMMAR_MODES.concat((g.qa || []).length ? [['qa', 'Nghe & trả lời']] : []).map(([k, v]) => '<span class="chip"><button type="button" data-gmode="' + k + '" aria-pressed="' + (k === mode) + '">' + esc(v) + '</button></span>').join('') + '</div>' +
      '<div id="gbody"></div></section>';
    handlers.gmode = m => renderGrammar(part, key, m);
    const body = $('gbody');

    if (mode === 'learn') {
      // Taught like a teacher would: goal → conjugation table / pattern → rules and irregulars →
      // each example followed at once by a similar sentence to try → only then the exercises.
      const guided = g.guided || [];
      const shownExamples = guided.length ? examples.filter(e => !guided.some(x => x[0] === e[0])) : examples;
      const tableHtml = g.table ? '<div class="conj-wrap"><table class="conj"><thead><tr>' + g.table.head.map(h => '<th>' + esc(h) + '</th>').join('') + '</tr></thead><tbody>' +
        g.table.rows.map(r => '<tr>' + r.map((c, k) => (k === 0 ? '<th>' : '<td>') + esc(c) + (k === 0 ? '</th>' : '</td>')).join('') + '</tr>').join('') + '</tbody></table></div>' : '';
      const rules = (g.rules || []).concat(g.explain && !g.rules ? [g.explain] : []);
      body.innerHTML =
        (g.goal ? '<div class="goal-box">' + window.UI.emo('star', 'sm') + '<div><strong>Học xong bạn sẽ</strong><span>' + esc(g.goal) + '</span></div></div>' : '') +
        '<h3>' + window.UI.emo('memo', 'sm') + (g.table ? 'Bảng chia' : 'Công thức') + '</h3>' +
        (tableHtml || '<div class="form-box">' + (g.form || []).map(f => '<div>' + esc(f) + '</div>').join('') + '</div>') +
        (rules.length ? '<h3>' + window.UI.emo('brain', 'sm') + 'Quy tắc cần nhớ</h3><ul class="rules">' + rules.map(r => '<li>' + esc(r) + '</li>').join('') + '</ul>' : '') +
        (g.note ? '<p class="note-box">⚠ ' + esc(g.note) + '</p>' : '') +
        (guided.length ? '<h3>' + window.UI.emo('pencil', 'sm') + 'Ví dụ → thử làm ngay</h3><ol class="guided">' + guided.map((x, i) =>
          '<li><div class="g-example"><button type="button" class="speak" data-speak="' + esc(x[0]) + '">🔊</button><span class="jp">' + esc(x[0]) + '</span><span class="muted">' + esc(x[1]) + '</span></div>' +
          '<div class="g-try" id="try-' + i + '"></div></li>').join('') + '</ol>' : '') +
        (shownExamples.length ? '<details class="more-ex"' + (guided.length ? '' : ' open') + '><summary>' + (guided.length ? 'Thêm ' + shownExamples.length + ' câu ví dụ' : 'Câu ví dụ') + '</summary><ul class="examples">' + shownExamples.map(e =>
          '<li><button type="button" class="speak" data-speak="' + esc(e[0]) + '">🔊</button><span class="jp">' + esc(e[0]) + '</span><span class="muted">' + esc(e[1]) + '</span></li>').join('') + '</ul></details>' : '') +
        '<div id="ex-gate"></div>' +
        '<div class="card-head" id="ex-head"' + (guided.length ? ' hidden' : '') + '><h3>' + window.UI.emo('check', 'sm') + 'Bài tập</h3><span id="ex-progress" class="muted small"></span></div><div id="exercises"' + (guided.length ? ' hidden' : '') + '></div>';
      // Authored exercises first, then many generated from the examples (cloze on the grammar,
      // pick the sentence, listen, word in context), so one point is practised in many ways.
      const lessonCards = cards.filter(c => c.tags[0] === g.lesson);
      const generated = cappedGenerated(Dr.shuffle(Dr.fromExamples(g, lessonCards.length >= 4 ? lessonCards : cards, sameLesson)));
      // Easy → hard: conjugate a given word, recall the word from its meaning and conjugate it,
      // the authored exercises, traps, whole predicate in a real sentence, then sentence drills.
      // Sentence exercises (what a teacher gives): A = word given + form, then the authored ones,
      // traps, B = only the Vietnamese sentence (recall the word and conjugate), then the rest.
      const conj = g.drill && window.Conj ? window.Conj.sentenceDrills(g.drill, cardsUpTo(g.lesson), sentencesUpTo(g.lesson), undefined, { show: c => inExercise(c, g.lesson) }) : [];
      const byLevel = n => conj.filter(x => x.level === n);
      // Adjective + noun: the whole adjective is written, fill only the slot (な or nothing).
      const slots = g.drill && (g.drill.forms || []).includes('noun') && window.Conj
        ? window.Conj.slotDrills(cardsUpTo(g.lesson), sentencesUpTo(g.lesson), undefined, { max: 8 }) : [];
      const ordered = byLevel(1).concat(slots, g.exercises || [], byLevel(3), byLevel(4), generated);
      const startExercises = () => {
        $('ex-head').hidden = false; $('exercises').hidden = false; $('ex-gate').innerHTML = '';
        exerciseBlock(ordered, () => { if (!progress().done[key]) markDone(key); }, { key });
      };
      if (!guided.length) { startExercises(); return; }
      // "Try it" right under each example: same pattern, one blank; Enter checks, the full
      // sentence is read aloud; the exercises open once every try has been answered.
      const tries = guided.map(() => ({}));
      const drawTry = i => {
        const x = guided[i];
        const st = tries[i];
        const c = K.parseCloze(x[2]);
        $('try-' + i).innerHTML = '<span class="try-label">Thử làm:</span><span class="ex-q">' + c.parts.map((t, b) => esc(t) + (b < c.blanks.length
          ? '<input class="blank try-blank" data-try="' + i + '" data-b="' + b + '" autocomplete="off"' + (st.done ? ' disabled value="' + esc((st.values || [])[b] || '') + '"' : '') + '>' : '')).join('') + '</span>' +
          (x[3] ? '<span class="muted small try-vi">' + esc(x[3]) + '</span>' : '') +
          (st.done ? (st.ok ? '<span class="ok">✓ Đúng</span>' : '<span class="no">✗ Đáp án: <strong>' + esc(c.blanks.map(bl => bl[0]).join(' / ')) + '</strong></span>')
            : '<button type="button" class="btn small" data-trycheck="' + i + '">Kiểm tra</button>');
      };
      const gate = () => {
        const left = tries.filter(t => !t.done).length;
        $('ex-gate').innerHTML = left ? '<p class="muted small gate-line">Còn ' + left + ' câu "Thử làm" · <button type="button" class="btn ghost small" data-act="skip-tries">Bỏ qua, làm bài tập luôn</button></p>' : '';
        if (!left && $('exercises').hidden) startExercises();
      };
      handlers.trycheck = i => {
        const x = guided[i];
        const c = K.parseCloze(x[2]);
        const st = tries[i];
        if (st.done) return;
        st.values = c.blanks.map((_, b) => (document.querySelector('.try-blank[data-try="' + i + '"][data-b="' + b + '"]') || {}).value || '');
        st.ok = c.blanks.every((acc, b) => K.checkText(st.values[b], acc));
        st.done = true;
        speak(c.parts.map((t, b) => t + (c.blanks[b] ? c.blanks[b][0] : '')).join(''));
        drawTry(i);
        gate();
        const next = document.querySelector('.try-blank:not([disabled])');
        if (next) next.focus();
      };
      handlers.skipTries = startExercises;
      guided.forEach((_, i) => drawTry(i));
      gate();
      const first = document.querySelector('.try-blank');
      if (first) first.focus();
      return;
    }

    if (mode === 'reorder') {
      const tasks = examples.map(e => ({ r: Dr.reorder(e[0]), vi: e[1] })).filter(t => t.r);
      if (!tasks.length) { body.innerHTML = '<p class="muted">Câu ví dụ của mẫu này quá ngắn để sắp xếp. Thử chế độ khác.</p>'; return; }
      let t = 0;
      let built = [];
      let right = 0;
      const draw = (result) => {
        const task = tasks[t];
        const used = built.map(b => b.i);
        body.innerHTML = '<p class="muted small">Câu ' + (t + 1) + '/' + tasks.length + ': bấm các từ theo đúng thứ tự để tạo câu nghĩa là:</p>' +
          '<p class="ex-q">“' + esc(task.vi) + '”</p>' +
          '<div class="built">' + (built.length ? built.map((b, n) => '<button type="button" class="tile on" data-unpick="' + n + '">' + esc(b.w) + '</button>').join('') : '<span class="muted small">(chưa chọn từ nào)</span>') + '</div>' +
          '<div class="tiles">' + task.r.tokens.map((w, i) => '<button type="button" class="tile" data-pick="' + i + '"' + (used.includes(i) || result ? ' disabled' : '') + '>' + esc(w) + '</button>').join('') + '</div>' +
          (result ? '<p class="' + (result === 'ok' ? 'ok' : 'no') + '">' + (result === 'ok' ? '✓ Đúng' : '✗ Câu đúng') + ': ' + esc(task.r.answer.join(' ')) + '</p><div class="actions"><button type="button" class="btn" data-rnext="1">Câu tiếp</button></div>'
            : built.length === task.r.tokens.length ? '<div class="actions"><button type="button" class="btn" data-rcheck="1">Kiểm tra</button></div>' : '');
      };
      handlers.pick = i => { built.push({ i, w: tasks[t].r.tokens[i] }); draw(); };
      handlers.unpick = n => { built.splice(n, 1); draw(); };
      handlers.rcheck = () => {
        const ok = Dr.checkReorder(built.map(b => b.w), tasks[t].r);
        if (ok) right++;
        speak(tasks[t].r.answer.join(''));
        draw(ok ? 'ok' : 'no');
      };
      handlers.rnext = () => {
        t++;
        built = [];
        if (t >= tasks.length) { body.innerHTML = '<div class="summary"><div class="big">' + right + '/' + tasks.length + '</div><p>Xong sắp xếp câu.</p></div>'; return; }
        draw();
      };
      return draw();
    }

    if (mode === 'pick') {
      const pool = examples.concat(sameLesson);
      if (pool.length < 4) { body.innerHTML = '<p class="muted">Chưa đủ câu để làm trắc nghiệm.</p>'; return; }
      const lessonCards = cards.filter(c => c.tags[0] === g.lesson);
      const qs = Dr.shuffle(examples).map(e => Dr.pickQuestion(e, lessonCards.length >= 4 ? lessonCards : cards, pool, 'pick'));
      body.innerHTML = '<div class="card-head"><h3>Chọn câu tiếng Nhật đúng nghĩa</h3><span id="ex-progress" class="muted small"></span></div><div id="exercises"></div>';
      exerciseBlock(qs, () => {});
      return;
    }

    if (mode === 'qa') {
      // Listen to a question about yourself and answer it in a blank box. Yes/no questions are
      // checked fully (はい/いいえ must match the form); question-word answers are personal, so
      // only their shape is checked and model answers are shown to compare.
      const items = Dr.shuffle(g.qa || []);
      const lessonCards = cards.filter(c => c.tags[0] === g.lesson);
      let n = 0;
      let right = 0;
      const draw = (shown, result) => {
        const it = items[n];
        body.innerHTML = '<p class="muted small">Câu ' + (n + 1) + '/' + items.length + ' · đúng ' + right +
          ' · Nghe câu hỏi rồi trả lời <strong>về chính bạn</strong> (gõ hiragana hoặc kanji đều được).</p>' +
          '<div class="flash"><button type="button" class="speak big-speak" data-speak="' + esc(it.q) + '">🔊 Nghe câu hỏi</button>' +
          (shown ? '<div class="front long">' + esc(it.q) + '</div><div class="reading">' + esc(it.vi || '') + '</div>'
            : '<div class="actions"><button type="button" class="btn ghost small" data-qashow="1">Hiện câu hỏi</button></div>') + '</div>' +
          '<input class="answer type-answer" id="qa-answer" autocomplete="off" placeholder="はい、… / いいえ、…"' + (result ? ' disabled value="' + esc(result.text) + '"' : '') + '>' +
          (result
            ? '<p class="' + (result.ok ? 'ok' : 'no') + '">' + (result.ok ? '✓ Đúng mẫu' : '✗ ' + esc(result.problem)) + '</p>' +
              '<p class="small"><strong>Câu trả lời mẫu:</strong><br>' + result.models.map(esc).join('<br>') + '</p>' +
              '<div class="actions"><button type="button" class="btn" data-qanext="1">Câu tiếp (Enter)</button></div>'
            : '<div class="actions"><button type="button" class="btn" data-qacheck="1">Kiểm tra (Enter)</button></div>');
        if (!result && !shown) speak(it.q);
        const inp = $('qa-answer');
        if (inp && !result) inp.focus();
      };
      handlers.qashow = () => draw(true);
      handlers.qacheck = () => {
        const text = ($('qa-answer') || {}).value || '';
        const r = Dr.checkQa(items[n], text, lessonCards.length ? lessonCards : cards);
        if (r.ok) right++;
        draw(true, Object.assign({ text }, r));
      };
      handlers.qanext = () => {
        n++;
        if (n >= items.length) {
          if (!progress().done[key]) markDone(key);
          body.innerHTML = '<div class="summary"><div class="big">' + right + '/' + items.length + '</div><p>Xong. Lần sau thử trả lời không bấm "Hiện câu hỏi", chỉ nghe.</p></div>';
          return;
        }
        draw(false);
      };
      draw(false);
      return;
    }

    // shadow: listen, say it aloud, then reveal and compare.
    let n = 0;
    const draw = shown => {
      const e = examples[n];
      body.innerHTML = '<p class="muted small">Câu ' + (n + 1) + '/' + examples.length + ': nghe, nói to theo, rồi mới bấm hiện chữ để so.</p>' +
        '<div class="flash"><button type="button" class="speak big-speak" data-speak="' + esc(e[0]) + '">🔊 Nghe</button>' +
        (shown ? '<div class="front long">' + esc(e[0]) + '</div><div class="reading">' + esc(e[1]) + '</div>' : '') + '</div>' +
        '<div class="actions">' + (shown ? '<button type="button" class="btn" data-snext="1">Câu tiếp</button>' : '<button type="button" class="btn" data-sshow="1">Hiện chữ</button>') + '</div>';
      if (!shown) speak(e[0]);
    };
    handlers.sshow = () => draw(true);
    handlers.snext = () => { n++; if (n >= examples.length) { body.innerHTML = '<div class="summary"><p>Xong. Nói lại cả ' + examples.length + ' câu một lần nữa không nhìn chữ.</p></div>'; return; } draw(false); };
    if (examples.length) draw(false); else body.innerHTML = '<p class="muted">Mẫu này chưa có câu ví dụ.</p>';
  }

  // ---------- problem type (math) ----------
  function renderTopic(part, key, refs) {
    const topics = (refs || [part.ref]).map(itemById).filter(Boolean);
    const t = topics[0];
    const mixed = Boolean(refs);
    // Authored exercises first, then freshly generated ones (new numbers every time).
    const gen = (id, n) => (window.MathGen ? window.MathGen.generate(id, n) : []);
    const exercises = mixed
      ? shuffle(topics.flatMap(x => shuffle(x.exercises || []).slice(0, 2).concat(gen(x.id, 1)))).slice(0, 10)
      : (t.exercises || []).concat(gen(t.id, 4));
    $('lesson-main').innerHTML = back() + '<section class="card">' +
      (mixed ? '<div class="card-head"><h2>Luyện tổng hợp</h2><span class="muted small">' + topics.length + ' dạng, trộn ngẫu nhiên</span></div>' +
        '<p class="muted small">Không có gợi ý dạng: tự nhận ra bài thuộc dạng nào, đó là kỹ năng đi thi.</p>'
        : '<div class="card-head"><h2>' + esc(t.title) + '</h2><span class="muted small">' + esc(t.lesson || '') + '</span></div>' +
          (t.terms && t.terms.length ? '<h3>Key terms <span class="muted small">· Thuật ngữ</span></h3><table class="terms">' +
            t.terms.map(([en, vi]) => '<tr><th>' + esc(en) + '</th><td>' + esc(vi) + '</td></tr>').join('') + '</table>' : '') +
          // English first (the exam is in English), the Vietnamese translation small underneath.
          '<h3>Theory <span class="muted small">· Lý thuyết</span></h3><div class="form-box">' + (t.theory || []).map((x, k) =>
            '<div>' + esc(x) + ((t.theoryVi || [])[k] ? '<small class="vi-line">' + esc(t.theoryVi[k]) + '</small>' : '') + '</div>').join('') + '</div>' +
          (t.tips && t.tips.length ? '<h3>Tips <span class="muted small">· Mẹo</span></h3><ul class="tips">' + t.tips.map((x, k) =>
            '<li>' + esc(x) + ((t.tipsVi || [])[k] ? '<small class="vi-line">' + esc(t.tipsVi[k]) + '</small>' : '') + '</li>').join('') + '</ul>' : '') +
          '<h3>Worked examples <span class="muted small">· Ví dụ giải mẫu</span></h3>' + (t.examples || []).map((e, k) =>
            // The method box (how to solve this type, in Vietnamese) comes first, then the example
            // one step at a time: the English working line, then what it does and why in Vietnamese.
            '<div class="worked"><p class="ex-q"><strong>Example ' + (k + 1) + '.</strong> ' + esc(e.q) + '</p>' +
            (e.method && e.method.length ? '<div class="method"><p class="method-head">Cách giải dạng này</p><ol>' + e.method.map(m => '<li>' + esc(m) + '</li>').join('') + '</ol></div>' : '') +
            '<ol class="steps" data-worked="' + k + '">' +
            e.steps.map((s, n) => '<li' + (n > 0 ? ' hidden' : '') + '><span>' + esc(s.do) + '</span>' + (s.why ? '<span class="muted small"> · ' + esc(s.why) + '</span>' : '') +
              (s.vi ? '<small class="vi-line step-vi">' + esc(s.vi) + '</small>' : '') + '</li>').join('') +
            '</ol><div class="foot-group worked-btns"><button type="button" class="btn ghost small" data-next-step="' + k + '">Bước tiếp ›</button>' +
            '<button type="button" class="btn ghost small" data-next-step="' + k + '" data-all="1">Xem hết lời giải</button></div>' +
            '<p class="answer-line" hidden>Answer · Đáp số: <strong>' + esc(e.answer) + '</strong></p></div>').join('')) +
      '<div class="card-head"><h3>Practice <span class="muted small">· Tự làm</span></h3><span id="ex-progress" class="muted small"></span></div>' +
      '<p class="muted small">Làm ra giấy rồi nhập đáp số. Sai thì app dò cùng bạn xem lệch ở bước nào. Bài có số mới mỗi lần mở.</p><div id="exercises"></div>' +
      (window.MathGen ? '<div class="foot-group"><button type="button" class="btn ghost small" data-act="more-problems">+ More problems (đề mới)</button></div>' : '') + '</section>';
    exerciseBlock(exercises, () => { if (!progress().done[key]) markDone(key); }, { key });
    handlers.moreProblems = () => {
      const more = shuffle(topics.flatMap(x => gen(x.id, mixed ? 1 : 4)));
      exerciseBlock(more, null, {});
    };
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
    // The test covers EVERYTHING learned today: one question per word and per kanji, every grammar
    // point, every problem type, plus a few items from earlier days. A word written with kanji is
    // shown without its reading (reading it is part of what is tested).
    const shown = c => (c.tags.includes('Kanji') ? Dr.plainWord(c.front) : inExercise(c));
    let flip = false;
    const vocabQ = (id, isKanjiCard) => {
      const q = vocabQuestion(id, isKanjiCard);
      // After answering, the word is read aloud so its sound sticks with its meaning.
      if (q) { const c = cardById(id); q.say = Dr.plainWord(c.reading || c.front).replace(/[（(][^）)]*[）)]/g, ''); }
      return q;
    };
    const vocabQuestion = (id, isKanjiCard) => {
      const c = cardById(id);
      if (!c) return null;
      flip = !flip;
      if (isKanjiCard) {
        const kanjiPool = cards.filter(x => x.tags.includes('Kanji'));
        const q = flip ? Dr.choice(c, kanjiPool, 'reading')
          : Dr.choice(Object.assign({}, c, { back: Dr.kanjiParts(c).meaning }), kanjiPool.map(x => Object.assign({}, x, { back: Dr.kanjiParts(x).meaning })), 'meaning');
        return { type: 'choice', q: shown(c) + (flip ? ' đọc là:' : ' nghĩa là:'), options: q.options, answer: q.answer, cardId: c.id };
      }
      const pool = cards.filter(x => !x.tags.includes('Kanji'));
      if (flip) {
        const q = Dr.choice(c, pool, 'meaning');
        return { type: 'choice', q: shown(c) + ' nghĩa là:', options: q.options, answer: q.answer, cardId: c.id };
      }
      const asKana = x => Object.assign({}, x, { front: inExercise(x) });
      const q = Dr.choice(asKana(c), pool.map(asKana), 'word');
      return { type: 'choice', q: '「' + c.back + '」 tiếng Nhật là:', options: q.options, answer: q.answer, cardId: c.id };
    };
    const fromItem = (id, n) => { const it = itemById(id); return it ? shuffle(it.exercises || []).slice(0, n) : []; };
    const generatedFor = id => {
      const g = itemById(id);
      if (!g || !(g.examples || []).length) return [];
      const lessonCards = cards.filter(c => c.tags[0] === g.lesson && !c.tags.includes('Kanji'));
      const others = curriculum.items.filter(i => i.kind === 'grammar' && i.lesson === g.lesson && i.id !== g.id).flatMap(i => i.examples || []);
      return shuffle(Dr.fromExamples(g, lessonCards.length >= 4 ? lessonCards : cards, others)).slice(0, 2);
    };
    // Grammar weighs as much as vocabulary: points that conjugate add recall + trap + sentence
    // questions (fast if the rule is really known, revealing if not).
    const grammarDrills = id => {
      const g = itemById(id);
      if (!g || !g.drill || !window.Conj) return [];
      const slots = (g.drill.forms || []).includes('noun') ? window.Conj.slotDrills(cardsUpTo(g.lesson), sentencesUpTo(g.lesson), undefined, { max: 3 }) : [];
      return slots.concat(window.Conj.sentenceDrills(Object.assign({}, g.drill, { sentenceCounts: { a: 2, b: 2, traps: 1 } }), cardsUpTo(g.lesson), sentencesUpTo(g.lesson), undefined, { show: c => inExercise(c, g.lesson) }));
    };
    day.parts.forEach(p => {
      if (p.cardIds) p.cardIds.forEach(id => { const q = vocabQ(id, p.kind === 'kanji'); if (q) qs.push(q); });
      if (p.kind === 'grammar') qs.push(...fromItem(p.ref, 2), ...generatedFor(p.ref), ...grammarDrills(p.ref));
      if (p.kind === 'topic') qs.push(...fromItem(p.ref, 2), ...(window.MathGen ? window.MathGen.generate(p.ref, 1) : []));
    });
    (day.testFrom ? day.testFrom.previous : []).forEach(ref => {
      const c = cardById(ref);
      if (c) { const q = vocabQ(ref, c.tags.includes('Kanji')); if (q) qs.push(q); } else qs.push(...fromItem(ref, 1));
    });
    return shuffle(qs);
  }

  function renderTest(day, key, minutes) {
    // The summit: every question missed today in this subject comes back first, then the test.
    const fresh = testQuestions(day);
    const bank = (progress().bank || []).filter(b => !fresh.some(q => q.q === b.q && q.type === b.type));
    const list = shuffle(bank).concat(fresh);
    let left = (minutes || 20) * 60;
    $('lesson-main').innerHTML = back() + '<section class="card">' +
      '<div class="card-head"><h2>' + window.UI.emo('trophy', 'sm') + 'Đỉnh núi · Kiểm tra cuối buổi</h2><span class="countdown" id="test-timer">' + (minutes || 20) + ':00</span></div>' +
      '<p class="muted small">' + (bank.length ? bank.length + ' câu bạn đã sai hôm nay quay lại trước, rồi đến ' : '') + 'mọi từ, Kanji và mẫu ngữ pháp hôm nay + vài câu ôn bài cũ. Câu sai phải làm lại đến khi đúng mới được gạch; điểm tính theo lần trả lời đầu tiên.</p>' +
      '<div class="card-head"><h3>' + list.length + ' câu</h3><span id="ex-progress" class="muted small"></span></div><div id="exercises"></div>' +
      '<div class="actions"><button type="button" class="btn" data-act="finish-test">Nộp bài</button></div></section>';
    const states = exerciseBlock(list, () => finish(), { exam: true, key });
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
      if (handlers.stopPlay) handlers.stopPlay();
      const srs = store.load('sf.srs', {});
      list.forEach((q, i) => { if (q.cardId) srs[q.cardId] = SRS.review(srs[q.cardId], Boolean(states[i].result), todayKey()); });
      store.save('sf.srs', srs);
      const score = states.filter(s => s.result).length;
      const pr = progress();
      pr.test = { score, total: list.length, at: Date.now() };
      pr.done[key] = Date.now();
      // The mistake bank now holds only what was missed on this test (it comes back next time).
      pr.bank = list.filter((q, i) => states[i].result === false);
      pr.stars = pr.stars || {};
      pr.stars[key] = Math.max(pr.stars[key] || 0, starsFor(score, list.length));
      saveProgress(pr);
      // The test closes the session: tick it in the calendar too, so both views agree.
      const sessions = store.load('sf.done', {});
      const sessionId = date + ':' + subjectId + ':1';
      if (!sessions[sessionId]) { sessions[sessionId] = Date.now(); store.save('sf.done', sessions); }
      toast('Kết quả kiểm tra', score + '/' + list.length + ' câu đúng. Buổi học đã được đánh dấu xong.');
      celebrate();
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
    if (exercises.length) exerciseBlock(exercises, () => markDone(key), { key });
    else markDone(key);
  }

  // ---------- navigation ----------
  const handlers = {};
  function back() { return '<button type="button" class="btn ghost small back-btn" data-act="home">‹ Về danh sách phần học</button>'; }
  function stopAll() {
    clearInterval(timer);
    if (handlers.stopPlay) handlers.stopPlay();
    closeOverlay();
    PLAY_HANDLERS.forEach(h => { delete handlers[h]; });
  }
  function home() {
    stopAll();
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
    stopAll();
    view.section = key;
    const p = s.part;
    if (p.kind === 'vocab' || p.kind === 'kanji') renderVocab(p, key);
    else if (p.kind === 'grammar') renderGrammar(p, key);
    else if (p.kind === 'topic') renderTopic(p, key);
    else if (p.kind === 'mixed') renderTopic(p, key, p.refs);
    else if (p.kind === 'pe') renderPe(p, key);
    else if (p.kind === 'test') renderTest(day, key, s.minutes);
    else renderPhase(p, key, day);
    window.scrollTo(0, 0);
  }

  document.addEventListener('click', e => {
    const t = e.target.closest('[data-section],[data-act],[data-go],[data-check],[data-choice],[data-diag],[data-speak],[data-next-step],[data-open],[data-vmode],[data-furi],[data-card],[data-reveal],[data-mleft],[data-mright],[data-opt],[data-typecheck],[data-qnext],[data-gmode],[data-pick],[data-unpick],[data-rcheck],[data-rnext],[data-sshow],[data-snext],[data-scope],[data-qashow],[data-qacheck],[data-qanext],[data-trycheck]');
    if (!t) return;
    if (t.dataset.section) return tryOpenSection(t.dataset.section);
    const d = t.dataset;
    if (d.vmode) return handlers.vmode(d.vmode);
    if (d.gmode) return handlers.gmode(d.gmode);
    if (d.furi) return handlers.furi();
    if (d.card) return handlers.card(d.card);
    if (d.reveal) return handlers.reveal(d.reveal);
    if (d.mleft) return handlers.mleft(d.mleft, t);
    if (d.mright) return handlers.mright(d.mright, t);
    if (d.opt !== undefined) return handlers.opt(Number(d.opt));
    if (d.typecheck) return handlers.typecheck();
    if (d.qnext) return handlers.qnext();
    if (d.pick !== undefined) return handlers.pick(Number(d.pick));
    if (d.unpick !== undefined) return handlers.unpick(Number(d.unpick));
    if (d.rcheck) return handlers.rcheck();
    if (d.rnext) return handlers.rnext();
    if (d.trycheck !== undefined && handlers.trycheck) return handlers.trycheck(Number(d.trycheck));
    if (d.qashow) return handlers.qashow();
    if (d.qacheck) return handlers.qacheck();
    if (d.qanext) return handlers.qanext();
    if (d.sshow) return handlers.sshow();
    if (d.snext) return handlers.snext();
    if (d.scope) return handlers.scope(d.scope);
    if (t.dataset.go) { date = t.dataset.go; return home(); }
    if (t.dataset.check !== undefined) return handlers.check(Number(t.dataset.check));
    if (t.dataset.choice !== undefined) return handlers.choice(Number(t.dataset.ex), Number(t.dataset.choice));
    if (t.dataset.diag !== undefined) return handlers.diag(Number(t.dataset.diag), Number(t.dataset.step), t.dataset.same === '1');
    if (t.dataset.speak) return speak(t.dataset.speak);
    if (t.dataset.open && bridge) return bridge.openPath(t.dataset.open);
    if (t.dataset.nextStep !== undefined) {
      const ol = document.querySelector('[data-worked="' + t.dataset.nextStep + '"]');
      const rest = [...ol.querySelectorAll('li[hidden]')];
      (t.dataset.all ? rest : rest.slice(0, 1)).forEach(li => { li.hidden = false; });
      if (!ol.querySelector('li[hidden]')) { ol.parentElement.querySelector('.worked-btns').hidden = true; ol.parentElement.querySelector('.answer-line').hidden = false; }
      return;
    }
    const act = t.dataset.act;
    if (act === 'home') return home();
    if (act === 'sound') { window.UI.setSound(!window.UI.soundOn()); return home(); }
    if (act === 'practice' && bridge) return bridge.openPractice(subjectId, '');
    if (act === 'finish-test' && handlers.finishTest) return handlers.finishTest();
    if (act === 'more-problems' && handlers.moreProblems) return handlers.moreProblems();
    if (act === 'skip-tries' && handlers.skipTries) return handlers.skipTries();
    if (act === 'vocab-all' && handlers.vocabAll) return handlers.vocabAll();
    if (act === 'vocab-next' && handlers.vocabNext) return handlers.vocabNext();
    if (act === 'play-next' && handlers.playNext) return handlers.playNext();
    if (act === 'play-again' && handlers.playAgain) return handlers.playAgain();
    if (act === 'obstacle-go' && handlers.obstacleGo) return handlers.obstacleGo();
    if (act === 'obstacle-end' && handlers.obstacleEnd) return handlers.obstacleEnd();
  });
  document.addEventListener('change', e => {
    if (e.target.dataset.checklist !== undefined && handlers.checklist) handlers.checklist(Number(e.target.dataset.checklist), e.target.checked);
  });
  document.addEventListener('keydown', e => {
    const inField = e.target.closest && e.target.closest('input, textarea');
    if (!inField && /^[1-4]$/.test(e.key)) {
      const n = Number(e.key) - 1;
      const opt = document.querySelector('#vbody [data-opt="' + n + '"]:not([disabled])');
      if (opt) { opt.click(); return; }
      if (document.getElementById('exercises') && handlers.keyChoice && handlers.keyChoice(n)) return;
    }
    if (e.key !== 'Enter') return;
    if (e.target.id === 'type-answer') return handlers.typecheck();
    if (e.target.id === 'qa-answer') return handlers.qacheck();
    if (document.querySelector('[data-qanext]') && !e.target.closest('input')) return handlers.qanext();
    if (!e.target.closest('input') && document.querySelector('[data-qnext]')) return handlers.qnext();
    const tryInput = e.target.closest('input.try-blank');
    if (tryInput) {
      const same = [...document.querySelectorAll('input.try-blank[data-try="' + tryInput.dataset.try + '"]')];
      const after = same[same.indexOf(tryInput) + 1];
      if (after) { after.focus(); return; }
      return handlers.trycheck(Number(tryInput.dataset.try));
    }
    const input = e.target.closest('input.blank, input.answer');
    if (input && input.classList.contains('blank')) {
      const blanks = [...(input.closest('.play-card') || document).querySelectorAll('input.blank[data-ex="' + input.dataset.ex + '"]')];
      const after = blanks[blanks.indexOf(input) + 1];
      if (after) { after.focus(); return; }
    }
    if (input) return handlers.check(Number(input.dataset.ex));
    if (!inField && document.querySelector('#play-ov [data-act="obstacle-end"]') && handlers.obstacleEnd) return handlers.obstacleEnd();
    if (!inField && document.querySelector('#play-ov [data-act="obstacle-go"]') && handlers.obstacleGo) return handlers.obstacleGo();
    if (!inField && document.querySelector('[data-act="vocab-next"]') && handlers.vocabNext) return handlers.vocabNext();
    if (!inField && document.getElementById('exercises') && handlers.focusNext) handlers.focusNext();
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
