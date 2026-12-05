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

  /*
   * Crash course on one textbook lesson ("Ôn cấp tốc theo bài"): date = 'lesson:Bài 3'. The day
   * holds EVERYTHING of that lesson in book order: one station per vocabulary topic (the words
   * the grammar needs last), its kanji, every grammar point, then the boss. It reuses the ladders,
   * games and notebook of normal days; its progress is kept under its own key.
   */
  const cramLesson = () => { const m = String(date).match(/^lesson:(.+)$/); return m ? m[1] : null; };
  function cramDay(lesson) {
    const mine = cards.filter(c => c.tags[0] === lesson);
    const words = mine.filter(c => !c.tags.includes('Kanji'));
    const kanji = mine.filter(c => c.tags.includes('Kanji'));
    const topics = [];
    words.forEach(c => { const t = c.tags[1] || ''; if (!topics.includes(t)) topics.push(t); });
    const forGrammar = t => /ngữ pháp/i.test(t);
    topics.sort((a, b) => forGrammar(a) - forGrammar(b));
    const parts = topics.map(t => ({ kind: 'vocab', lesson, topic: t, cardIds: words.filter(c => (c.tags[1] || '') === t).map(c => c.id) }));
    if (kanji.length) parts.push({ kind: 'kanji', lesson, cardIds: kanji.map(c => c.id) });
    (curriculum.items || []).filter(i => i.kind === 'grammar' && i.lesson === lesson).forEach(i => parts.push({ kind: 'grammar', lesson, ref: i.id }));
    (curriculum.items || []).filter(i => i.kind === 'topic' && i.lesson === lesson).forEach(i => parts.push({ kind: 'topic', lesson, ref: i.id }));
    return { parts, phase: 'learn', cram: lesson };
  }
  // The day being studied: a plan date, or a crash course.
  function dayNow() { const l = cramLesson(); return l ? cramDay(l) : plan[date]; }

  // ---------- page chrome ----------
  function renderChrome(day) {
    $('lesson-title').textContent = curriculum.title;
    const lessons = lessonOrder().filter(l => cards.some(c => c.tags[0] === l) || curriculum.items.some(i => i.lesson === l && i.kind !== 'vocab'));
    const cramRow = lessons.length && curriculum.type !== 'pe' ? '<span class="cram-row"><span class="muted small">⚡ Ôn cấp tốc theo bài:</span>' +
      lessons.map(l => '<button type="button" class="btn ' + (cramLesson() === l ? '' : 'ghost ') + 'small" data-go="lesson:' + esc(l) + '">' + esc(l) + '</button>').join('') + '</span>' : '';
    if (cramLesson()) {
      $('lesson-sub').textContent = '⚡ Ôn cấp tốc · ' + cramLesson() + ' · toàn bộ từ vựng, Kanji, ngữ pháp';
      $('lesson-days').innerHTML = '<button type="button" class="btn small" data-go="' + todayKey() + '">‹ Về lịch hôm nay</button>' + cramRow;
      $('lesson-actions').innerHTML = '';
      return;
    }
    const d = S.parseDate(date);
    $('lesson-sub').textContent = ['Chủ nhật', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7'][d.getDay()] + ' ' +
      d.toLocaleDateString('vi-VN') + (day ? ' · ' + LP.label(day, titleOf) : ' · không có buổi học');
    const dates = Object.keys(plan).filter(k => !k.startsWith('__')).sort();
    const i = dates.indexOf(date);
    $('lesson-days').innerHTML =
      '<button type="button" class="btn ghost small" data-go="' + esc(dates[i - 1] || '') + '"' + (i > 0 ? '' : ' disabled') + '>‹ Buổi trước</button>' +
      '<span class="muted small">Buổi ' + (i + 1) + '/' + dates.length + '</span>' +
      '<button type="button" class="btn ghost small" data-go="' + esc(dates[i + 1] || '') + '"' + (i >= 0 && i < dates.length - 1 ? '' : ' disabled') + '>Buổi sau ›</button>' +
      (date !== todayKey() && plan[todayKey()] ? '<button type="button" class="btn small" data-go="' + todayKey() + '">Hôm nay</button>' : '') + cramRow;
    // No free practice here: everything is studied through the plan (user's choice).
    $('lesson-actions').innerHTML = '';
  }

  // In exercises and tests a word is written in kana; only words on the course's required Kanji
  // list AND already learned by that lesson keep their kanji (vocabulary study itself still shows
  // kanji with furigana). Notes in brackets are dropped: にぎやか（な） → にぎやか, （～が）おおい → おおい.
  const lessonOrder = () => { const order = []; (curriculum.items || []).forEach(i => { if (i.lesson && !order.includes(i.lesson)) order.push(i.lesson); }); return order; };
  function dayLesson() {
    const order = lessonOrder();
    const day = plan ? dayNow() : null;
    const parts = (day && day.parts) || [];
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
      if (p.kind === 'vocab') out.push({ key, part: p, icon: 'speech', name: 'Từ vựng', detail: (p.topic ? p.topic + ' · ' : '') + p.cardIds.length + ' từ', minutes: Math.max(10, Math.round(p.cardIds.length * 1.5)) });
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
    // A crash course put in the calendar takes the minutes given there.
    const cramMin = cramLesson() ? Object.values(settings.dayOverrides || {}).map(o => o && o.cram).filter(Boolean)
      .flatMap(c => c.items || []).filter(it => it.subjectId === subjectId && 'lesson:' + it.lesson === date).reduce((a, it) => Math.max(a, Number(it.minutes) || 0), 0) : 0;
    const total = sessionMinutes[date] || cramMin || out.reduce((a, s) => a + s.minutes, 0);
    return window.Curriculum.budget(out.map(s => Object.assign({}, s, { weight: s.minutes })), total);
  }

  // ---------- game state (coins, mistakes, quests, collection: core/gamestate.js) ----------
  const GS = window.GameState;
  function game() { return GS.normalize(store.load('sf.game', null)); }
  function saveGame(g) { store.save('sf.game', g); }
  const starHtml = n => '<span class="stars">' + '★'.repeat(n) + '<span class="off">' + '★'.repeat(3 - n) + '</span></span>';

  /*
   * Every section is a ladder of steps, each unlocked by passing the one before (like levels):
   *   vocabulary  learn → match cards → balloons   → practice (3 ❤️) → speed
   *   kanji       learn → match cards → kanji rain → practice (3 ❤️) → speed
   *   grammar     learn (the lesson + "try it") → practice → chase → speed
   *   math topic  learn (theory + worked examples) → practice → speed
   * The section counts as done once its practice is passed; the other steps add stars.
   */
  const STEP_INFO = {
    learn: ['📖', 'Học trước', 'Thẻ lật + nghe · bảng tra'],
    match: ['🃏', 'Ghép thẻ', 'Ghép từng cặp, nhiều màn · ít lỗi = nhiều ★'],
    balloon: ['🎈', 'Bắn bóng bay', 'Thấy nghĩa, bắn đúng từ trước khi bóng bay mất · qua: ≥60% đúng'],
    rain: ['☄️', 'Mưa chữ', 'Chữ rơi nhanh dần, bấm đúng nghĩa để phá · qua: ≥60% đúng'],
    prac: ['🎯', 'Luyện tập', 'Mỗi câu một từ / ý khác nhau · câu sai quay lại đến khi đúng hết · qua bậc này là xong phần'],
    chase: ['👹', 'Đuổi bắt', 'Mỗi câu có giờ, quỷ đuổi theo · chậm hoặc sai là mất ❤️'],
    speed: ['⚡', 'Tốc độ', 'Mỗi câu có thanh giờ riêng, ngắn dần · hết giờ = sai, phải làm lại đến khi đúng hết'],
  };
  const LEARN_DESC = { vocab: 'Thẻ lật + nghe · bảng tra', kanji: 'Thẻ Kanji: âm Hán Việt, cách đọc · bảng tra', grammar: 'Mục tiêu, bảng chia, quy tắc, ví dụ + thử làm', topic: 'Theory, tips, worked examples (giải từng bước)' };
  function ladderOf(kind) {
    return { vocab: ['learn', 'match', 'balloon', 'prac', 'speed'], kanji: ['learn', 'match', 'rain', 'prac', 'speed'],
      grammar: ['learn', 'prac', 'chase', 'speed'], topic: ['learn', 'prac', 'speed'], mixed: ['prac', 'speed'] }[kind] || null;
  }
  const secOf = key => (dayNow() ? sectionsOf(dayNow()).find(x => x.key === key) : null);
  function stepRec(sec, step) { return ((progress().steps || {})[sec] || {})[step] || { plays: 0, stars: 0, best: 0 }; }
  function stepPassed(sec, step) { const s = stepRec(sec, step); return step === 'learn' ? s.plays > 0 : s.stars > 0; }
  function saveStep(sec, step, stars, best) {
    const p = progress();
    p.steps = p.steps || {};
    p.steps[sec] = p.steps[sec] || {};
    const old = p.steps[sec][step] || { plays: 0, stars: 0, best: 0 };
    p.steps[sec][step] = { plays: old.plays + 1, stars: Math.max(old.stars, stars || 0), best: Math.max(old.best || 0, best || 0) };
    if (step === 'prac' && stars > 0) {
      p.done[sec] = p.done[sec] || Date.now();
      p.stars = p.stars || {};
      p.stars[sec] = Math.max(p.stars[sec] || 0, stars);
    }
    saveProgress(p);
  }
  function stepOpen(sec, ladder, i) { return i === 0 || stepRec(sec, ladder[i]).plays > 0 || stepPassed(sec, ladder[i - 1]); }

  /*
   * The day as a path of stations: done ✓ with stars, the current one glows, later ones locked 🔒
   * (a second click opens one early, so a section that cannot be finished never blocks the day).
   * The last station is the boss (the end-of-session test). Above it: the study buddy, title,
   * streak, coins, today's quests and the doors to the notebook, the shop and the collection.
   */
  let unlockArmed = null;
  function stationState(sections, p) {
    const firstOpen = sections.findIndex(s => !p.done[s.key]);
    return sections.map((s, i) => ({ s, done: Boolean(p.done[s.key]), cur: i === firstOpen, locked: firstOpen >= 0 && i > firstOpen }));
  }
  function hubHtml(nextName) {
    const g = game();
    const day = todayKey();
    const t = GS.title(g.xp);
    const toFix = GS.toFix(g, subjectId).length;
    const quests = GS.questList(g, day);
    saveGame(g); // today's quests are now fixed
    const strk = GS.streak(g, day);
    const pct = t.next ? Math.round((g.xp - t.from) / (t.next.at - t.from) * 100) : 100;
    return '<div class="hub">' +
      '<div class="pet">' + window.Pet.svg(toFix > 9 ? 'normal' : 'happy') + '<div class="bubble">' +
        window.Pet.line({ toFix, streak: strk, questsLeft: quests.filter(q => !q.claimed).length, questsTotal: quests.length, firstVisit: !g.xp, nextName }) + '</div></div>' +
      '<div class="player-card"><div class="rank"><span class="rank-jp">' + esc(t.jp) + '</span><div><b>' + esc(t.vi) + '</b>' +
        '<div class="play-bar"><span style="width:' + pct + '%"></span></div><small class="muted">' + g.xp + ' XP' + (t.next ? ' · còn ' + (t.next.at - g.xp) + ' XP lên ' + esc(t.next.vi) : ' · cấp cao nhất') + '</small></div></div>' +
        '<div class="statrow"><div><b>🔥 ' + strk + '</b><small>ngày liên tiếp</small></div><div><b>🪙 ' + g.coins + '</b><small>xu</small></div>' +
        '<div><b style="color:' + (toFix ? '#e8505b' : 'var(--accent)') + '">' + toFix + '</b><small>lỗi chưa sửa</small></div>' +
        '<div><b>' + ((g.col[subjectId] || []).length) + '</b><small>đã sưu tập</small></div></div></div>' +
      '<div class="quests"><div class="q-head"><b>🎯 Nhiệm vụ hôm nay</b><span class="muted small">mỗi nhiệm vụ +15🪙 · đủ 3: +20🪙</span></div>' +
        quests.map(q => '<div class="quest' + (q.claimed ? ' claimed' : '') + '"><span class="q-ic">' + q.icon + '</span><div class="q-body"><div>' + esc(q.text) + '</div><div class="play-bar"><span style="width:' + (q.have / q.need * 100) + '%"></span></div></div>' +
          '<span class="q-r">' + (q.claimed ? '✅' : q.done ? '<button type="button" class="btn small" data-claim="' + q.j + '">Nhận</button>' : q.have + '/' + q.need) + '</span></div>').join('') + '</div>' +
      '<div class="hub-doors"><button type="button" class="btn ghost small" data-act="notebook">📕 Sổ điểm yếu' + (toFix ? ' (' + toFix + ')' : '') + '</button>' +
        '<button type="button" class="btn ghost small" data-act="shop">🏪 Cửa hàng</button>' +
        '<button type="button" class="btn ghost small" data-act="collection">📚 Bộ sưu tập</button>' +
        '<button type="button" class="btn ghost small" data-act="sound">' + (window.UI.soundOn() ? '🔊 Âm thanh' : '🔇 Tắt tiếng') + '</button></div>' +
      '</div>';
  }
  function renderOverview(day) {
    const p = progress();
    const sections = sectionsOf(day);
    const total = sections.reduce((a, s) => a + s.minutes, 0);
    const st = stationState(sections, p);
    const doneN = st.filter(x => x.done).length;
    const cur = st.find(x => x.cur);
    $('lesson-main').innerHTML = '<section class="card map-card">' + hubHtml(cur ? cur.s.name : '') +
      '<div class="card-head"><h2>Hành trình hôm nay</h2><span class="muted small">' + total + ' phút, đúng bằng buổi học trong lịch</span></div>' +
      '<div class="journey"><div class="play-bar"><span style="width:' + Math.round(doneN / sections.length * 100) + '%"></span></div><span class="muted small">Đã vượt ' + doneN + '/' + sections.length + ' chặng</span></div>' +
      '<ol class="stations">' + st.map(({ s, done, cur: isCur, locked }, i) => {
        const boss = s.key === 'test';
        const stars = (p.stars || {})[s.key] || 0;
        const right = locked ? '<span class="lock">🔒</span>' : isCur ? '<span class="go">Chơi ›</span>' : done ? starHtml(Math.min(3, stars || 1)) : '';
        return '<li><button type="button" class="station' + (done ? ' done' : '') + (isCur ? ' cur' : '') + (locked ? ' locked' : '') + (boss ? ' summit' : '') + '" data-section="' + s.key + '">' +
          '<span class="st-no">' + (boss ? '👹' : done ? '✓' : i + 1) + '</span>' +
          '<span class="sec-icon">' + window.UI.emo(boss ? 'trophy' : s.part && s.part.extra ? 'seedling' : s.icon) + '</span>' +
          '<span class="sec-text"><strong>' + esc(boss ? 'Boss cuối buổi · ' + s.name : s.name) + '</strong><span>' + esc(s.detail) + ' · ~' + s.minutes + ' phút</span></span>' +
          '<span class="sec-meta">' + right + '</span></button></li>';
      }).join('') + '</ol>' +
      (p.test ? '<p class="small">Boss lần trước: <strong>' + p.test.score + '/' + p.test.total + '</strong> câu đúng ngay lần đầu.</p>' : '') +
      '</section>';
  }
  // Locked station / step: the first click explains, a second click within 4 s opens it anyway.
  function lockedClick(id, what) {
    if (unlockArmed === id) { unlockArmed = null; return true; }
    unlockArmed = id;
    setTimeout(() => { if (unlockArmed === id) unlockArmed = null; }, 4000);
    toast(what + ' đang khoá', 'Hoàn thành bước trước để mở. Bấm lần nữa nếu muốn mở sớm.');
    return false;
  }
  function tryOpenSection(key) {
    const st = stationState(sectionsOf(dayNow()), progress()).find(x => x.s.key === key);
    if (st && st.locked && !lockedClick('sec:' + key, 'Chặng này')) return;
    unlockArmed = null;
    openSection(key);
  }

  // ---------- one section: its ladder of steps ----------
  function backToSection(key) { return '<button type="button" class="btn ghost small back-btn" data-sec-open="' + key + '">‹ Về các bậc của phần này</button>'; }
  function renderSection(key) {
    stopAll();
    view.section = key;
    const s = secOf(key);
    const p = s.part;
    const ladder = ladderOf(p.kind);
    const title = p.kind === 'grammar' || p.kind === 'topic' ? titleOf(p.ref) : s.name + ' · ' + s.detail;
    const firstOpen = ladder.findIndex(st => !stepPassed(key, st));
    const extras = p.kind === 'vocab' || p.kind === 'kanji' ? [['table', '📋 Bảng tra'], ['mole', '🔨 Đập chuột']]
      : p.kind === 'grammar' ? [['reorder', '🧩 Sắp xếp câu'], ['pick', '🔎 Chọn câu đúng nghĩa'], ['shadow', '🗣 Nghe & nhắc lại']].concat((itemById(p.ref).qa || []).length ? [['qa', '💬 Nghe & trả lời']] : [])
      : p.kind === 'topic' ? [['more', '🔁 Đề mới (số mới)']] : [];
    $('lesson-main').innerHTML = back() + '<section class="card"><div class="card-head"><h2>' + esc(title) + '</h2><span class="muted small">' + esc(s.name) + ' · ~' + s.minutes + ' phút</span></div>' +
      '<p class="muted small">Đi từng bậc từ trên xuống. Qua <b>🎯 Luyện tập</b> là xong phần này; các bậc khác cho thêm ⭐ và 🪙.</p>' +
      '<ol class="ladder">' + ladder.map((step, i) => {
        const info = STEP_INFO[step];
        const rec = stepRec(key, step);
        const open = stepOpen(key, ladder, i);
        const passed = stepPassed(key, step);
        const isCur = i === firstOpen;
        const right = !open ? '<span class="lock">🔒</span>' : step === 'learn' ? (passed ? '<span class="ok">✓ đã học</span>' : '<span class="go">Học ›</span>')
          : rec.plays ? starHtml(rec.stars) + (step === 'speed' && rec.best ? '<small class="muted"> kỷ lục ' + rec.best + '</small>' : '') : isCur ? '<span class="go">Chơi ›</span>' : '';
        return '<li><button type="button" class="step' + (passed ? ' done' : '') + (isCur ? ' cur' : '') + (!open ? ' locked' : '') + '" data-step="' + step + '" data-sec="' + key + '">' +
          '<span class="step-ic">' + info[0] + '</span><span class="sec-text"><strong>' + esc(info[1]) + (step === 'prac' ? ' <span class="tag">mốc xong phần</span>' : '') + '</strong><span>' + esc(step === 'learn' ? LEARN_DESC[p.kind] || info[2] : info[2]) + '</span></span>' +
          '<span class="sec-meta">' + right + '</span></button></li>';
      }).join('') + '</ol>' +
      (extras.length ? '<h3 class="extra-h">Luyện thêm <span class="muted small">· không tính ⭐</span></h3><div class="chips">' + extras.map(([k, v]) => '<span class="chip"><button type="button" data-extra="' + k + '" data-sec="' + key + '">' + esc(v) + '</button></span>').join('') + '</div>' : '') +
      '</section>';
    window.scrollTo(0, 0);
  }
  function tryOpenStep(key, step) {
    const s = secOf(key);
    if (!s) return;
    const ladder = ladderOf(s.part.kind);
    const i = ladder.indexOf(step);
    if (i < 0) return;
    if (!stepOpen(key, ladder, i) && !lockedClick('step:' + key + step, 'Bậc này')) return;
    unlockArmed = null;
    openStep(key, step);
  }
  // A step's round is drawn under a small header with a way back to the ladder.
  function roundShell(key, heading, sub) {
    stopAll();
    view.section = key;
    $('lesson-main').innerHTML = backToSection(key) + '<section class="card round-card"><div class="card-head"><h2>' + heading + '</h2><span class="muted small">' + esc(sub || '') + '</span></div><div id="exercises"></div></section>';
    window.scrollTo(0, 0);
  }
  function openStep(key, step) {
    const s = secOf(key);
    const p = s.part;
    const info = STEP_INFO[step];
    const heading = info[0] + ' ' + esc(info[1]);
    if (p.kind === 'vocab' || p.kind === 'kanji') {
      const isKanji = p.kind === 'kanji';
      const list = p.cardIds.map(cardById).filter(Boolean);
      if (step === 'learn') return renderVocabLearn(p, key);
      if (step === 'match') return renderMatch(p, key);
      if (step === 'balloon' || step === 'rain') { roundShell(key, heading, s.detail); return playGame(step, key, list, isKanji, $('exercises'), step); }
      // One question per word (distinct words), at most 15 a round.
      const n = Math.min(15, list.length);
      if (step === 'prac') { roundShell(key, heading + ' · ' + n + (isKanji ? ' chữ' : ' từ'), s.detail); return playRound(vocabQs(list, isKanji, n), { mode: 'prac', sec: key, step, again: () => openStep(key, step) }); }
      if (step === 'speed') { roundShell(key, heading + ' · ' + n + (isKanji ? ' chữ' : ' từ'), s.detail); return playRound(vocabQs(list, isKanji, n), { mode: 'speed', sec: key, step, again: () => openStep(key, step) }); }
    }
    if (p.kind === 'grammar') {
      const g = itemById(p.ref);
      if (step === 'learn') return renderGrammar(p, key, 'learn');
      const all = grammarList(g);
      if (step === 'prac' || step === 'chase') { roundShell(key, heading, g.title); return playRound(spread(all, 10), { mode: step, sec: key, step, again: () => openStep(key, step) }); }
      if (step === 'speed') { roundShell(key, heading + ' · 10 câu', g.title); return playRound(spread(all, 10), { mode: 'speed', sec: key, step, again: () => openStep(key, step) }); }
    }
    if (p.kind === 'topic' || p.kind === 'mixed') {
      const topics = (p.refs || [p.ref]).map(itemById).filter(Boolean);
      if (step === 'learn') return renderTopic(p, key);
      const gen = (id, n) => (window.MathGen ? window.MathGen.generate(id, n) : []);
      const tag = (list, id) => list.map(x => Object.assign({ cat: id }, x));
      if (step === 'prac') {
        const list = shuffle(topics.flatMap(t => tag(shuffle(t.exercises || []).slice(0, p.refs ? 2 : 6).concat(gen(t.id, p.refs ? 1 : 4)), t.id))).slice(0, 10);
        roundShell(key, heading, topics[0].title);
        return playRound(list, { mode: 'prac', sec: key, step, again: () => openStep(key, step) });
      }
      if (step === 'speed') {
        const list = shuffle(topics.flatMap(t => tag(gen(t.id, p.refs ? 2 : 6), t.id))).slice(0, 6);
        roundShell(key, heading + ' · ' + list.length + ' bài', topics[0].title);
        return playRound(list, { mode: 'speed', sec: key, step, again: () => openStep(key, step) });
      }
    }
  }
  // Practice keeps the easy → hard order of a list: n items spread over the whole list.
  function spread(list, n) {
    if (list.length <= n) return list.slice();
    const out = [];
    for (let k = 0; k < n; k++) out.push(list[Math.floor(k * list.length / n + Math.random() * (list.length / n))]);
    return Array.from(new Set(out));
  }
  function openExtra(key, extra) {
    const s = secOf(key);
    const p = s.part;
    stopAll();
    view.section = key;
    if (p.kind === 'vocab' || p.kind === 'kanji') {
      const list = p.cardIds.map(cardById).filter(Boolean);
      if (extra === 'table') return renderVocabLearn(p, key, 'table');
      if (extra === 'mole') { roundShell(key, '🔨 Đập chuột', 'Luyện thêm · không tính ⭐'); return playGame('mole', key, list, p.kind === 'kanji', $('exercises'), null); }
    }
    if (p.kind === 'grammar') return renderGrammar(p, key, extra);
    if (p.kind === 'topic' && extra === 'more') {
      const t = itemById(p.ref);
      roundShell(key, '🔁 Đề mới', t.title);
      return playRound((window.MathGen ? window.MathGen.generate(t.id, 6) : []).map(x => Object.assign({ cat: t.id }, x)), { mode: 'review', again: () => openExtra(key, extra) });
    }
  }

  // ---------- notebook of weak points, shop, collection ----------
  function renderNotebook() {
    stopAll();
    const g = game();
    const mine = GS.toFix(g, subjectId);
    const groups = {};
    mine.forEach(m => { (groups[m.cat] = groups[m.cat] || []).push(m); });
    // How often each group was missed (all mistakes of this subject, fixed or not).
    const hist = {};
    Object.keys(g.mistakes).forEach(k => { const m = g.mistakes[k]; if (m.sub === subjectId) hist[m.cat] = (hist[m.cat] || 0) + m.n; });
    const histRows = Object.entries(hist).sort((a, b) => b[1] - a[1]);
    const max = histRows.length ? histRows[0][1] : 1;
    $('lesson-main').innerHTML = back() + '<section class="card"><div class="card-head"><h2>📕 Sổ điểm yếu</h2><span class="muted small">' + esc(curriculum.title) + '</span></div>' +
      '<div class="pet">' + window.Pet.svg(mine.length ? 'normal' : 'wow') + '<div class="bubble">' + (mine.length
        ? 'Em có <b>' + mine.length + '</b> lỗi chưa sửa' + (g.repeats ? ', đã <b>tái phạm ' + g.repeats + ' lần</b>' : '') + '. Ôn theo từng nhóm để nhớ quy tắc nhé. Mỗi lỗi sửa đúng <b>+3🪙</b>, ôn ở đây không mất mạng.'
        : '<b>完璧！</b> Không còn lỗi nào chưa sửa. Chơi tiếp để giữ phong độ nhé!') + '</div></div>' +
      (mine.length ? '<div class="actions"><button type="button" class="btn" data-act="nb-all">📕 Ôn ' + Math.min(10, mine.length) + ' lỗi ngẫu nhiên</button></div>' : '') +
      (histRows.length ? '<h3>📊 Em hay sai nhóm nào?</h3><div class="hist">' + histRows.map(([c, n]) =>
        '<div class="hbar"><span>' + esc(catLabel(c)) + '</span><span class="t"><i style="width:' + (n / max * 100) + '%"></i></span><b>' + n + '</b></div>').join('') + '</div>' : '') +
      Object.keys(groups).map(c => '<div class="nb-group"><div class="nb-head"><b>' + esc(catLabel(c)) + '</b> <span class="muted small">' + groups[c].length + ' lỗi</span>' +
        '<button type="button" class="btn ghost small" data-nbcat="' + esc(c) + '">Ôn nhóm này</button></div>' +
        (GS.catTip(c) ? '<p class="tip-line">💡 ' + esc(GS.catTip(c)) + '</p>' : '') +
        '<ol class="nb-list">' + groups[c].slice(0, 8).map(m => '<li><span>' + esc(plainQ(m.ex)) + '</span><strong>' + esc(answerText(m.ex)) + '</strong><small class="muted"> · sai ' + m.n + ' lần</small></li>').join('') + '</ol></div>').join('') +
      '</section>';
    window.scrollTo(0, 0);
  }
  function reviewMistakes(cat) {
    const g = game();
    const mine = shuffle(GS.toFix(g, subjectId).filter(m => !cat || m.cat === cat)).slice(0, 10);
    stopAll();
    $('lesson-main').innerHTML = '<button type="button" class="btn ghost small back-btn" data-act="notebook">‹ Về Sổ điểm yếu</button><section class="card round-card"><div class="card-head"><h2>📕 Ôn lỗi' + (cat ? ' · ' + esc(catLabel(cat)) : '') + '</h2><span class="muted small">Không mất mạng · rửa mỗi lỗi +3🪙</span></div><div id="exercises"></div></section>';
    playRound(mine.map(m => Object.assign({ cat: m.cat }, m.ex)), { mode: 'review', again: () => reviewMistakes(cat) });
  }
  function renderShop() {
    stopAll();
    const g = game();
    $('lesson-main').innerHTML = back() + '<section class="card"><div class="card-head"><h2>🏪 Cửa hàng</h2><span class="pill">🪙 ' + g.coins + '</span></div>' +
      '<div class="pet">' + window.Pet.svg('happy') + '<div class="bubble">いらっしゃいませ！ Xu có được khi trả lời đúng, rửa lỗi, nhận nhiệm vụ. <b>Lỗi tái phạm bị trừ 3 xu</b>, cẩn thận nhé!</div></div>' +
      GS.SHOP.map(([id, icon, name, desc, price]) => '<div class="shop-item"><span class="e">' + icon + '</span><span class="sec-text"><strong>' + esc(name) + ' <span class="muted small">· đang có ' + (g.items[id] || 0) + '</span></strong><span>' + esc(desc) + '</span></span>' +
        '<button type="button" class="btn small" data-buy="' + id + '"' + (g.coins < price ? ' disabled' : '') + '>' + price + '🪙</button></div>').join('') + '</section>';
    window.scrollTo(0, 0);
  }
  function renderCollection() {
    stopAll();
    const g = game();
    const have = new Set(g.col[subjectId] || []);
    const byLesson = {};
    cards.forEach(c => { (byLesson[c.tags[0]] = byLesson[c.tags[0]] || []).push(c); });
    const total = cards.length;
    $('lesson-main').innerHTML = back() + '<section class="card"><div class="card-head"><h2>📚 Bộ sưu tập</h2><span class="muted small">' + have.size + '/' + total + ' thẻ</span></div>' +
      '<p class="muted small">Mỗi từ hoặc Kanji trả lời đúng lần đầu sẽ vào bộ sưu tập. Thẻ "？" là chưa thu được.</p>' +
      lessonOrder().filter(l => byLesson[l]).map(l => '<h3>' + esc(l) + ' <span class="muted small">' + byLesson[l].filter(c => have.has(c.id)).length + '/' + byLesson[l].length + '</span></h3><div class="col-grid">' +
        byLesson[l].map(c => have.has(c.id) ? '<div class="col-card got"><b class="jp">' + esc(Dr.plainWord(c.front)) + '</b><small>' + esc(String(c.back || '').split(' · ')[0]) + '</small></div>' : '<div class="col-card"><b>？</b></div>').join('') + '</div>').join('') +
      '</section>';
    window.scrollTo(0, 0);
  }

  // ---------- vocabulary & kanji ----------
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
  const sayOf = c => Dr.plainWord(c.reading || c.front).replace(/[（(][^）)]*[）)]/g, '');
  const meaningOf = (c, isKanji) => (isKanji ? Dr.kanjiParts(c).meaning + (Dr.kanjiParts(c).hanviet ? ' · ' + Dr.kanjiParts(c).hanviet : '') : String(c.back || '').split(' · ')[0]);

  // Learn step: flip cards (with sound), or the look-up table. Seeing the last card (or
  // "Mình đã xem hết") marks the step learned and opens the next one.
  function renderVocabLearn(part, key, startView) {
    stopAll();
    view.section = key;
    const isKanji = part.kind === 'kanji';
    const list = part.cardIds.map(cardById).filter(Boolean);
    const pool = cards.filter(c => isKanji ? c.tags.includes('Kanji') : !c.tags.includes('Kanji'));
    let mode = startView || 'cards';
    let i = 0;
    let order = list.slice();
    let flipped = false;
    const learned = () => { if (!stepPassed(key, 'learn')) { saveStep(key, 'learn', 0); toast('Đã mở bậc tiếp theo', 'Vào 🃏 Ghép thẻ để kiểm tra lại các ' + (isKanji ? 'chữ' : 'từ') + ' vừa học.'); } };
    const draw = () => {
      let body;
      if (mode === 'cards') {
        const c = order[i];
        const k = Dr.kanjiParts(c);
        if (i === order.length - 1) learned();
        body = '<div class="flip' + (flipped ? ' on' : '') + '" data-card="flip"><div class="flip-in"><div class="face f"><div class="big jp">' + (isKanji ? esc(Dr.plainWord(c.front)) : rubyHtml(c)) + '</div><small class="muted">Chạm để lật</small></div>' +
          '<div class="face b"><div class="vi">' + esc(isKanji ? k.meaning : c.back) + '</div>' + (isKanji && k.hanviet ? '<div class="reading">' + esc(k.hanviet) + '</div>' : '') + '<small class="jp">' + esc(c.reading || '') + '</small></div></div></div>' +
          '<div class="flip-nav"><button type="button" class="btn ghost small" data-card="prev">←</button><span class="muted small">' + (i + 1) + '/' + order.length + '</span>' +
          '<button type="button" class="btn ghost small" data-speak="' + esc(sayOf(c)) + '">🔊</button><button type="button" class="btn ghost small" data-card="shuffle">🔀</button><button type="button" class="btn small" data-card="next">→</button></div>';
      } else {
        body = '<table class="vtable"><thead><tr><th>' + (isKanji ? 'Kanji' : 'Từ') + '</th><th>Cách đọc</th><th>Nghĩa</th>' + (isKanji ? '<th>Hán Việt</th>' : '') + '<th></th></tr></thead><tbody>' +
          list.map(c => { const k = Dr.kanjiParts(c); return '<tr><td class="jp">' + rubyHtml(c) + '</td><td class="muted">' + esc(c.reading) + '</td><td>' + esc(isKanji ? k.meaning : c.back) + '</td>' + (isKanji ? '<td>' + esc(k.hanviet) + '</td>' : '') +
            '<td><button type="button" class="speak" data-speak="' + esc(sayOf(c)) + '">🔊</button></td></tr>'; }).join('') + '</tbody></table>' +
          '<p class="muted small">Cần tra từ của cả bài hoặc cả giáo trình: ' + pool.length + (isKanji ? ' chữ' : ' từ') + ' có trong 📚 Bộ sưu tập và các bài trước.</p>';
      }
      $('lesson-main').innerHTML = backToSection(key) + '<section class="card"><div class="card-head"><h2>📖 Học trước · ' + list.length + (isKanji ? ' chữ' : ' từ') + '</h2>' +
        '<div class="foot-group"><button type="button" class="btn ghost small" data-furi="1">ふ ' + (prefs().furi === false ? 'tắt' : 'bật') + '</button></div></div>' +
        '<div class="chips mode-chips"><span class="chip"><button type="button" data-vmode="cards" aria-pressed="' + (mode === 'cards') + '">Thẻ lật</button></span><span class="chip"><button type="button" data-vmode="table" aria-pressed="' + (mode === 'table') + '">Bảng tra</button></span></div>' +
        body + '<div class="actions"><button type="button" class="btn" data-act="learned">Mình đã xem hết → ' + (isKanji ? '🃏 Ghép thẻ' : '🃏 Ghép thẻ') + '</button></div></section>';
    };
    handlers.vmode = m => { mode = m; draw(); };
    handlers.furi = () => { const p = prefs(); p.furi = p.furi === false; store.save('sf.prefs', p); draw(); };
    handlers.card = v => {
      if (v === 'flip') { flipped = !flipped; if (flipped) speak(sayOf(order[i])); return draw(); }
      if (v === 'next') i = (i + 1) % order.length;
      if (v === 'prev') i = (i - 1 + order.length) % order.length;
      if (v === 'shuffle') { order = shuffle(order); i = 0; }
      flipped = false;
      draw();
    };
    handlers.learned = () => { learned(); openStep(key, 'match'); };
    draw();
    window.scrollTo(0, 0);
  }

  // Match step: every word of the section, 5 pairs per screen; stars from the mistakes made.
  function renderMatch(part, key) {
    roundShell(key, '🃏 Ghép thẻ', 'Bấm một ' + (part.kind === 'kanji' ? 'chữ' : 'từ') + ' rồi bấm nghĩa của nó');
    const isKanji = part.kind === 'kanji';
    const list = shuffle(part.cardIds.map(cardById).filter(Boolean));
    const host = $('exercises');
    const rounds = [];
    for (let k = 0; k < list.length; k += 5) rounds.push(list.slice(k, k + 5));
    if (rounds.length > 1 && rounds[rounds.length - 1].length < 3) rounds[rounds.length - 2].push(...rounds.pop());
    let r = 0;
    let wrong = 0;
    const missed = [];
    const drawRound = () => {
      const set = rounds[r];
      const L = shuffle(set);
      const R = shuffle(set);
      let picked = null;
      let left = set.length;
      host.innerHTML = '<div class="play-hud"><div class="play-bar"><span style="width:' + (r / rounds.length * 100) + '%"></span></div><div class="play-stats"><span class="count">Màn ' + (r + 1) + '/' + rounds.length + '</span><span class="count">Lỗi: ' + wrong + '</span></div></div>' +
        '<div class="match"><div>' + L.map(c => '<button type="button" class="mcell jp" data-mleft="' + esc(c.id) + '">' + esc(isKanji ? Dr.plainWord(c.front) : inExercise(c)) + '</button>').join('') + '</div>' +
        '<div>' + R.map(c => '<button type="button" class="mcell" data-mright="' + esc(c.id) + '">' + esc(meaningOf(c, isKanji)) + '</button>').join('') + '</div></div>';
      handlers.mleft = (id, el) => { host.querySelectorAll('[data-mleft]').forEach(b => b.classList.remove('on')); el.classList.add('on'); picked = id; speak(sayOf(cardById(id))); };
      handlers.mright = (id, el) => {
        if (!picked) return;
        const l = host.querySelector('[data-mleft="' + picked + '"]');
        if (picked === id) {
          l.disabled = true; el.disabled = true; l.classList.add('right'); el.classList.add('right'); l.classList.remove('on');
          recordAnswer(cardById(id), true);
          window.UI.sfx.pop();
          const g = game();
          if (GS.collect(g, subjectId, id)) { GS.questBump(g, todayKey(), 'col'); colPop(Dr.plainWord(cardById(id).front)); }
          saveGame(g);
          picked = null;
          if (--left === 0) { r++; setTimeout(r < rounds.length ? drawRound : end, 450); }
        } else {
          wrong++;
          el.classList.add('wrong');
          setTimeout(() => el.classList.remove('wrong'), 500);
          window.UI.sfx.bad();
          const c = cardById(picked);
          recordAnswer(c, false);
          const q = { type: 'choice', q: (isKanji ? Dr.plainWord(c.front) : inExercise(c)) + ' nghĩa là:', options: [meaningOf(c, isKanji)], answer: 0, cardId: c.id, kanji: isKanji };
          if (!missed.some(x => x.cardId === c.id)) missed.push(q);
        }
      };
    };
    const end = () => {
      const stars = wrong <= 1 ? 3 : wrong <= 4 ? 2 : 1;
      saveStep(key, 'match', stars, 0);
      const g = game();
      GS.questBump(g, todayKey(), 'game');
      saveGame(g);
      resultScreen(host, { stars, title: 'Ghép xong ' + list.length + (isKanji ? ' chữ' : ' từ') + '!', stats: [[String(wrong), 'lần ghép nhầm'], [String(rounds.length), 'màn']], coins: 0, missed: [], sec: key, step: 'match' });
      handlers.playAgain = () => renderMatch(part, key);
    };
    drawRound();
  }

  /*
   * Arcade game step (games.js). Vocabulary: the meaning is shown, hit the Japanese word (kana
   * unless it is a required kanji). Kanji: meaning · Hán Việt shown, hit the kanji. Rain: the
   * Japanese falls, press its meaning. A miss comes back 2–3 questions later and goes into the
   * notebook; right answers give coins (×2 in fever) and fill the collection.
   */
  function playGame(mode, key, list, isKanji, host, step) {
    const jp = c => (isKanji ? Dr.plainWord(c.front) : inExercise(c));
    const vi = c => meaningOf(c, isKanji);
    const asJp = c => Object.assign({}, c, { front: jp(c) });
    const pool = cards.filter(c => isKanji ? c.tags.includes('Kanji') : !c.tags.includes('Kanji'));
    const jpPool = pool.map(asJp);
    const goal = Math.max(10, Math.min(20, list.length + 4));
    let order = [];
    const due = [];
    let asked = 0;
    let combo = 0;
    let coins = 0;
    const missed = [];
    const nextCard = () => {
      asked++;
      const d = due.findIndex(x => x.at <= asked);
      if (d >= 0) return due.splice(d, 1)[0].card;
      if (!order.length) order = shuffle(list);
      return order.shift();
    };
    const question = c => { const q = Dr.choice(asJp(c), jpPool, 'word'); return { id: c.id, card: c, prompt: vi(c), right: jp(c), options: q.options, say: sayOf(c) }; };
    const asEx = c => ({ type: 'choice', q: '「' + vi(c) + '」 tiếng Nhật là:', options: [jp(c)], answer: 0, cardId: c.id, kanji: isKanji });
    const onResult = (item, ok) => {
      const c = item.card || cardById(item.id);
      const g = game();
      const day = todayKey();
      if (c) recordAnswer(c, ok);
      if (ok) {
        combo++;
        const fever = combo >= GS.FEVER_AT;
        const redeemed = c ? GS.markRight(g, asEx(c)) : false;
        const got = GS.coinsForRight(fever, redeemed);
        coins += got; g.coins += got; g.xp += GS.xpForRight(combo);
        GS.questBump(g, day, 'ok');
        GS.questMax(g, day, 'combo', combo);
        if (redeemed) GS.questBump(g, day, 'fix');
        if (step === 'balloon') GS.questBump(g, day, 'balloon');
        if (c && GS.collect(g, subjectId, c.id)) { GS.questBump(g, day, 'col'); colPop(jp(c)); }
      } else {
        combo = 0;
        if (c) {
          GS.markWrong(g, asEx(c), isKanji ? 'kanji' : 'vocab', subjectId);
          due.push({ card: c, at: asked + 2 + Math.floor(Math.random() * 2) });
          if (!missed.some(x => x.cardId === c.id)) missed.push(asEx(c));
        }
      }
      saveGame(g);
    };
    const onEnd = res => {
      const total = res.right + res.wrong;
      const stars = GS.roundStars('game', { ok: res.right, total });
      if (step) {
        saveStep(key, step, stars, res.right);
        if (stars > 0) { const g = game(); GS.questBump(g, todayKey(), 'game'); saveGame(g); }
      }
      resultScreen(host, { stars: step ? stars : Math.max(1, stars), title: window.Games.names[mode] + (stars ? ': qua màn!' : ': chưa qua'), stats: [[res.right + '/' + total, 'trúng'], ['x' + res.combo, 'combo dài nhất']],
        coins, missed, sec: step ? key : null, step, note: stars ? '' : 'Cần trúng ít nhất 60% để qua màn.' });
      handlers.playAgain = () => (step ? openStep(key, step) : openExtra(key, mode));
    };
    const opts = { goal, onResult, onEnd, speak };
    if (mode === 'rain') opts.items = list.map(c => ({ id: c.id, card: c, jp: jp(c), vi: vi(c), say: sayOf(c) }));
    else opts.next = () => question(nextCard());
    host.innerHTML = '<div id="game-host" class="game-host"></div>';
    window.Games.run(mode === 'rain' ? 'rain' : mode, $('game-host'), opts);
  }

  /*
   * Questions on a list of words for practice and speed rounds, rotating four kinds: meaning →
   * choose, word ← meaning, listen → meaning, meaning → type the word (kanji: reading, meaning,
   * reading, type the reading). Words are written as in exercises (kana unless required kanji).
   */
  function vocabQs(list, isKanji, n) {
    const pool = cards.filter(c => isKanji ? c.tags.includes('Kanji') : !c.tags.includes('Kanji'));
    const out = [];
    let order = shuffle(list);
    for (let k = 0; out.length < n && list.length; k++) {
      if (k && k % order.length === 0) order = shuffle(list);
      const c = order[k % order.length];
      const q = vocabQ(c, pool, isKanji, k % 4);
      if (q) out.push(q);
    }
    return out;
  }
  function vocabQ(c, pool, isKanji, kind) {
    const base = { cardId: c.id, kanji: isKanji, say: sayOf(c) };
    if (isKanji) {
      const word = Dr.plainWord(c.front);
      if (kind === 1) {
        const q = Dr.choice(Object.assign({}, c, { back: Dr.kanjiParts(c).meaning }), pool.map(x => Object.assign({}, x, { back: Dr.kanjiParts(x).meaning })), 'meaning');
        return Object.assign({ type: 'choice', q: word + ' nghĩa là:', options: q.options, answer: q.answer }, base);
      }
      if (kind === 3) return Object.assign({ type: 'text', q: word + ' → gõ cách đọc (hiragana)', accept: Dr.typeAccept({ front: c.reading, reading: '' }) }, base);

      const q = Dr.choice(c, pool, 'reading');
      return Object.assign({ type: 'choice', q: word + ' đọc là:', options: q.options, answer: q.answer }, base);
    }
    const asKana = x => Object.assign({}, x, { front: inExercise(x) });
    if (kind === 0) { const q = Dr.choice(c, pool, 'meaning'); return Object.assign({ type: 'choice', q: inExercise(c) + ' nghĩa là:', options: q.options, answer: q.answer }, base); }
    if (kind === 1) { const q = Dr.choice(asKana(c), pool.map(asKana), 'word'); return Object.assign({ type: 'choice', q: '「' + meaningOf(c) + '」 tiếng Nhật là:', options: q.options, answer: q.answer }, base); }
    if (kind === 2) { const q = Dr.choice(c, pool, 'meaning'); return Object.assign({ type: 'listen', audio: sayOf(c), q: 'Nghe và chọn nghĩa', options: q.options, answer: q.answer }, base); }
    // The answer shown first is written as in exercises (kana unless a required kanji).
    const shown = inExercise(c);
    return Object.assign({ type: 'text', q: '「' + meaningOf(c) + '」 → gõ tiếng Nhật', accept: [shown].concat(Dr.typeAccept(c).filter(x => x !== shown)) }, base);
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
      body = '<p class="ex-q">' + esc(ex.q) + '</p><input class="answer" data-ex="' + idx + '" placeholder="' + (ex.type === 'text' ? 'Gõ hiragana (hoặc kanji)' : 'Nhập đáp số (vd 1/6 hoặc 0.25)') + '" ' + (done ? 'disabled ' : '') + 'value="' + esc(st.value || '') + '" autocomplete="off">';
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
   * Round engine: one question at a time, like a game level. Modes:
   *   prac    10 questions, 3 ❤️. A miss costs 1 ❤️; a REPEAT miss (the question is already in
   *           the mistake notebook, from any day) costs 2 ❤️ and 3 🪙. Out of ❤️ = lost (0 ★).
   *   chase   like prac, but each question has a time limit and the oni closes in as it runs.
   *   speed   as many right answers as possible in N seconds; a repeat miss costs 8 s.
   *   boss    the end-of-session test: one boss HP per question, a miss goes back to the end of
   *           the queue, combo ≥ 3 = critical hit, timer; the score is right at the FIRST try.
   *   mock    like the real exam: no feedback until the end, scored /10.
   *   review  the notebook: no ❤️, every fixed mistake +3 🪙.
   * Everywhere: combo, FEVER from 5 in a row (🪙 ×2), a warning on questions missed before, the
   * shop items (🧧 +1 ❤️, 💡 remove two wrong options, ⏱️ +15 s), every miss saved in the notebook.
   * opts: { mode, sec, step, title, seconds, thresholds, onFinish({ stars, first, r }) }
   */
  const PRAISE = ['Chính xác!', 'Tuyệt!', 'Giỏi quá!', 'Đúng rồi!', 'Chuẩn luôn!', 'Quá đỉnh!'];
  const PLAY_HANDLERS = ['check', 'choice', 'keyChoice', 'focusNext', 'diag', 'playNext', 'playAgain', 'stopPlay', 'useItem'];
  const plainQ = ex => String(ex.type === 'listen' ? '🔊 ' + (ex.audio || '') : ex.q || '').replace(/\{[^}]*\}/g, '＿＿');
  const fmtSec = s => Math.floor(s / 60) + ':' + String(Math.max(0, Math.floor(s % 60))).padStart(2, '0');
  function catOf(ex) { return GS.categoryOf(ex); }
  function catLabel(cat) { return GS.catName(cat, id => titleOf(id)); }
  // A small "+1 to the collection" pop.
  function colPop(text) {
    let el = $('col-pop');
    if (!el) { el = document.createElement('div'); el.id = 'col-pop'; el.className = 'col-pop'; document.body.appendChild(el); }
    el.innerHTML = '📚 Sưu tập +1 <b class="jp">' + esc(text) + '</b>';
    el.classList.remove('show'); void el.offsetWidth; el.classList.add('show');
  }
  // Day bonus (first finished round of the day) and the streak.
  function dayBonus(g) { return GS.addDay(g, todayKey()) ? 10 : 0; }

  /*
   * Result screen shared by rounds, games and matching: the buddy, stars, stats, what was missed
   * (with the right answer), and where to go next.
   */
  function resultScreen(host, o) {
    const g = game();
    const bonus = o.stars >= 0 ? dayBonus(g) : 0;
    if (bonus) { g.coins += bonus; o.coins = (o.coins || 0) + bonus; }
    saveGame(g);
    const ladder = o.sec ? ladderOf((secOf(o.sec) || {}).part ? secOf(o.sec).part.kind : '') : null;
    const nextStep = ladder && o.step ? ladder[ladder.indexOf(o.step) + 1] : null;
    host.innerHTML = '<div class="level-end">' +
      '<div class="pet big">' + window.Pet.svg(window.Pet.moodFor(o.stars)) + '<div class="bubble">' + window.Pet.resultLine(o.stars, o.note) + '</div></div>' +
      '<h3>' + esc(o.title) + '</h3>' +
      '<div class="bigstars">' + [0, 1, 2].map(k => '<span class="' + (k < o.stars ? 'on' : '') + '" style="animation-delay:' + (0.15 + k * 0.2) + 's">★</span>').join('') + '</div>' +
      '<div class="end-stats">' + o.stats.map(([v, l]) => '<div><b>' + esc(v) + '</b><span>' + esc(l) + '</span></div>').join('') +
      '<div><b>🪙 ' + (o.coins >= 0 ? '+' : '') + (o.coins || 0) + '</b><span>xu' + (bonus ? ' (có +10 thưởng ngày)' : '') + '</span></div></div>' +
      (o.missed && o.missed.length ? '<details class="missed" open><summary>Câu đã sai (' + o.missed.length + ') · đã vào 📕 Sổ điểm yếu</summary><ol>' +
        o.missed.slice(0, 20).map(ex => '<li><span>' + esc(plainQ(ex)) + '</span><strong>' + esc(answerText(ex)) + '</strong></li>').join('') + '</ol></details>' : '') +
      '<div class="actions">' +
        '<button type="button" class="btn ghost" data-act="play-again">↺ Chơi lại</button>' +
        (nextStep && o.stars > 0 ? '<button type="button" class="btn" data-step="' + nextStep + '" data-sec="' + o.sec + '">Bậc tiếp: ' + esc(STEP_INFO[nextStep][1]) + ' ›</button>' : '') +
        (o.sec && ladder ? '<button type="button" class="btn ghost" data-sec-open="' + o.sec + '">‹ Về phần học</button>' : '') +
        '<button type="button" class="btn' + (nextStep && o.stars > 0 ? ' ghost' : '') + '" data-act="home">Về bản đồ</button>' +
      '</div></div>';
    if (o.stars > 0) { window.UI.sfx.win(); window.UI.celebrate(); } else window.UI.sfx.bad();
    window.scrollTo(0, 0);
  }

  function playRound(list, opts) {
    const mode = opts.mode;
    const host = $('exercises');
    const finite = mode === 'chase';
    /*
     * Practice and speed: every item must be answered right once. A missed item waits in a
     * retry line and comes back right after the next RIGHT answer (oldest miss first); after a
     * miss a new item comes, so the same question is not asked twice in a row. The round ends
     * only when every item is right — never because a count or a clock ran out.
     */
    const retryMode = mode === 'prac' || mode === 'speed';
    const r = { hearts: finite ? 3 : Infinity, maxHearts: 3, wrong: 0, ok: 0, served: 0, combo: 0, best: 0, coins: 0, xp: 0, fever: false,
      redeemed: 0, repeats: 0, crit: 0, missed: [], left: opts.seconds || 0, usedHeart: false };
    const first = list.map(() => undefined);
    const cleared = new Set();
    let queue = list.map((_, k) => k);
    const rq = GS.retryQueue(list.length);
    // A repeat (from an earlier day) is penalised once per round; missing again what was just
    // missed in this round is part of fixing it, not a repeat.
    const priorAtStart = new Set(list.filter(ex => GS.prior(game(), ex)).map(GS.keyOf));
    const penalized = new Set();
    let cur = null;
    let over = false;
    let waiting = false;
    let advance = null;
    let tick = null;
    let qTimer = null;
    if (!list.length) { host.innerHTML = '<p class="muted">Chưa có câu hỏi cho phần này.</p>'; return; }

    const hpLeft = () => list.length - cleared.size;
    const hud = () => {
      const g = game();
      const hearts = finite ? '<span class="hearts" title="Mạng">' + '❤️'.repeat(Math.max(0, r.hearts)) + '🤍'.repeat(Math.max(0, r.maxHearts - r.hearts)) + '</span>' : '';
      let left;
      let pct;
      if (retryMode) { left = '<span class="count">Đúng ' + cleared.size + '/' + list.length + '</span>' + (rq.waiting() ? '<span class="count retry-count">↺ ' + rq.waiting() + ' câu sai chờ làm lại</span>' : ''); pct = cleared.size / list.length * 100; }
      else if (mode === 'boss') { left = '<span class="timer" id="round-time">⏱ ' + fmtSec(r.left) + '</span>'; pct = cleared.size / list.length * 100; }
      else { left = '<span class="count">Câu ' + Math.min(r.served, list.length) + '/' + list.length + '</span>'; pct = (r.served - 1) / list.length * 100; }
      const badge = r.fever ? '<span class="combo fever">🔥 FEVER ×' + r.combo + '</span>' : r.combo >= 3 ? '<span class="combo">Combo x' + r.combo + '</span>' : '';
      const items = mode === 'mock' ? '' : '<span class="items">' +
        (cur && list[cur.idx].options && cur.st.result === undefined ? '<button type="button" class="item-btn" data-item="hint" title="Loại 2 đáp án sai"' + (g.items.hint ? '' : ' disabled') + '>💡' + g.items.hint + '</button>' : '') +
        (finite && !r.usedHeart ? '<button type="button" class="item-btn" data-item="heart" title="+1 mạng"' + (g.items.heart ? '' : ' disabled') + '>🧧' + g.items.heart + '</button>' : '') +
        ((mode === 'speed' || mode === 'chase') && cur && cur.st.result === undefined ? '<button type="button" class="item-btn" data-item="clock" title="+5 giây cho câu này"' + (g.items.clock ? '' : ' disabled') + '>⏱️' + g.items.clock + '</button>' : '') + '</span>';
      const boss = mode === 'boss' ? '<div class="boss"><span class="boss-face' + (cur && cur.hit ? ' hit' : '') + '">👹</span><div class="boss-hp"><span style="width:' + (hpLeft() / list.length * 100) + '%"></span></div><b>' + hpLeft() + '/' + list.length + ' HP</b></div>' : '';
      const chase = mode === 'chase' ? '<div class="chase-track"><span class="flag">🏁</span><span class="runner">🏃</span><span class="oni" id="oni">👹</span></div>' : '';
      // Speed: this question's own time bar (it restarts with every question and gets shorter).
      const qbar = mode === 'speed' ? '<div class="q-timer"><span id="qbar"></span></div>' : '';
      return '<div class="play-hud"><div class="play-bar"><span style="width:' + Math.max(0, Math.min(100, pct)) + '%"></span></div>' +
        '<div class="play-stats">' + hearts + left + badge + '<span class="coins">🪙 ' + (r.coins >= 0 ? '+' : '') + r.coins + '</span>' + items + '</div></div>' + boss + chase + qbar;
    };
    const draw = shake => {
      const ex = list[cur.idx];
      const st = cur.st;
      const pri = mode === 'mock' ? null : GS.prior(game(), ex);
      const warn = pri && st.result === undefined ? '<div class="warn-prior">⚠️ Câu này em từng sai ' + pri.n + ' lần. ' +
        (finite ? 'Sai nữa: <b>mất 2 ❤️, −3🪙</b> · Đúng: <b>+3🪙</b>' : retryMode ? 'Sai nữa: <b>−3🪙</b> · Đúng: <b>+3🪙</b> rửa lỗi' : 'Đúng: <b>+3🪙</b> rửa lỗi') + '</div>' : '';
      let after = '';
      if (mode !== 'mock') {
        if (st.result === true) after = '<p class="praise">' + esc(cur.praise) + (cur.redeemed ? ' · 🧹 Rửa lỗi +3🪙' : '') + (cur.crit ? ' · 💥 Chí mạng!' : '') + '</p>';
        if (st.result === false) after = (cur.timeout ? '<p class="no">⏰ Hết giờ!</p>' : '') + (cur.repeat ? '<p class="no">⚠️ Lỗi tái phạm</p>' : '') +
          (mode === 'speed' ? '' : '<div class="actions"><button type="button" class="btn" data-act="play-next">Tiếp tục (Enter)</button></div>');
      }
      const shown = mode === 'mock' ? {} : st;
      host.innerHTML = hud() + '<div class="play-card' + (shake ? ' shake' : '') + (st.result === true ? ' good' : '') + '">' +
        '<span class="cat-tag">' + esc(catLabel(catOf(ex))) + '</span>' + warn +
        exerciseHtml(ex, cur.idx, shown).replace('<p class="ok">✓ Đúng</p>', '') + after + '</div>';
      (cur.hidden || []).forEach(k => { const b = host.querySelector('[data-choice="' + k + '"]'); if (b) { b.disabled = true; b.classList.add('out'); } });
      if (st.result === undefined) { const inp = host.querySelector('input:not([disabled])'); if (inp) inp.focus(); else if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); }
      if (ex.type === 'listen' && st.result === undefined && !cur.spoken) { cur.spoken = true; speak(ex.audio); }
    };
    const sayAnswer = ex => {
      if (ex.say) return speak(ex.say);
      if (ex.type === 'cloze') { const c = K.parseCloze(ex.q); speak(c.parts.map((t, b) => t + (c.blanks[b] ? c.blanks[b][0] : '')).join('')); }
    };
    const settle = (ok, timeout) => {
      clearInterval(qTimer);
      const idx = cur.idx;
      const ex = list[idx];
      const g = game();
      const day = todayKey();
      if (first[idx] === undefined) first[idx] = ok;
      const card = ex.cardId ? cardById(ex.cardId) : null;
      if (card) recordAnswer(card, ok);
      if (mode === 'mock') {
        if (ok) { r.ok++; GS.markRight(g, ex); } else { r.wrong++; GS.markWrong(g, ex, catOf(ex), subjectId); r.missed.push(ex); }
        saveGame(g);
        cur.st.result = ok;
        advance = setTimeout(next, 120);
        return;
      }
      if (ok) {
        const redeemed = GS.markRight(g, ex);
        r.ok++;
        r.combo++;
        r.best = Math.max(r.best, r.combo);
        if (r.combo >= GS.FEVER_AT && !r.fever) { r.fever = true; toast('🔥 FEVER!', 'Xu ×2 cho đến khi trả lời sai'); }
        const coins = GS.coinsForRight(r.fever, redeemed);
        const xp = GS.xpForRight(r.combo);
        r.coins += coins; g.coins += coins; r.xp += xp; g.xp += xp;
        g.bestCombo = Math.max(g.bestCombo || 0, r.combo);
        if (redeemed) { r.redeemed++; GS.questBump(g, day, 'fix'); }
        GS.questBump(g, day, 'ok');
        GS.questMax(g, day, 'combo', r.combo);
        if (card && GS.collect(g, subjectId, card.id)) { GS.questBump(g, day, 'col'); colPop(Dr.plainWord(card.front)); }
        if (mode === 'boss') { cleared.add(idx); cur.hit = true; if (r.combo >= 3) { cur.crit = true; r.crit++; } }
        if (retryMode) { cleared.add(idx); rq.hit(idx); }
        saveGame(g);
        cur.redeemed = redeemed;
        cur.praise = PRAISE[Math.floor(Math.random() * PRAISE.length)];
        if (r.combo >= 3) window.UI.sfx.combo(r.combo); else window.UI.sfx.good();
        sayAnswer(ex);
        draw(false);
        advance = setTimeout(next, mode === 'speed' ? 380 : 750);
        return;
      }
      const k = GS.keyOf(ex);
      const markedRepeat = GS.markWrong(g, ex, catOf(ex), subjectId);
      const repeat = retryMode ? priorAtStart.has(k) && !penalized.has(k) : markedRepeat;
      if (retryMode && repeat) penalized.add(k);
      r.wrong++;
      r.combo = 0;
      r.fever = false;
      // The notebook is where mistakes get fixed: no penalty there.
      if (repeat && mode !== 'review') { r.repeats++; r.coins -= 3; g.coins = Math.max(0, g.coins - 3); }
      if (finite) r.hearts -= repeat ? 2 : 1;
      if (retryMode) rq.miss(idx);
      if (mode === 'boss') queue.push(idx);
      if (!r.missed.includes(ex)) r.missed.push(ex);
      saveGame(g);
      cur.repeat = repeat;
      cur.timeout = Boolean(timeout);
      window.UI.sfx.bad();
      sayAnswer(ex);
      waiting = true;
      draw(true);
      if (mode === 'speed') advance = setTimeout(next, 1300);
    };
    function next() {
      clearTimeout(advance);
      clearInterval(qTimer);
      if (over) return;
      waiting = false;
      if (finite && r.hearts <= 0) return finish();
      if (mode === 'boss' && cleared.size >= list.length) return finish();
      let idx;
      if (retryMode) {
        idx = rq.next();
        if (idx === null) return finish();
      } else {
        queue = queue.filter(i => mode !== 'boss' || !cleared.has(i));
        if (!queue.length) return finish();
        idx = queue.shift();
      }
      cur = { idx, st: {}, hidden: [] };
      r.served++;
      draw(false);
      if (mode === 'chase') {
        const ex = list[idx];
        const limit = (ex.options ? 12 : ex.type === 'number' ? 60 : 22) * 1000;
        const t0 = Date.now();
        qTimer = setInterval(() => {
          const f = Math.min(1, (Date.now() - t0) / limit);
          const oni = $('oni');
          if (oni) oni.style.left = (4 + f * 78) + '%';
          if (f >= 1 && cur && cur.idx === idx && cur.st.result === undefined) { cur.st.result = false; settle(false, true); }
        }, 100);
      }
      if (mode === 'speed') {
        // Each question has its own time, shorter as more items are done (never under 45%).
        const ex = list[idx];
        const base = ex.options ? 10 : ex.type === 'number' ? 45 : 18;
        const limit = base * Math.max(0.45, Math.pow(0.93, cleared.size)) * 1000;
        const t0 = Date.now();
        cur.extra = 0;
        qTimer = setInterval(() => {
          const f = Math.min(1, (Date.now() - t0) / (limit + cur.extra));
          const bar = $('qbar');
          if (bar) { bar.style.width = ((1 - f) * 100) + '%'; bar.classList.toggle('low', f > 0.7); }
          if (f >= 1 && cur && cur.idx === idx && cur.st.result === undefined) { cur.st.result = false; settle(false, true); }
        }, 100);
      }
    }
    function finish() {
      if (over) return;
      over = true;
      clearTimeout(advance); clearInterval(tick); clearInterval(qTimer);
      const g = game();
      const day = todayKey();
      const firstOk = first.filter(x => x === true).length;
      const stars = GS.roundStars(mode, { hearts: r.hearts, wrong: r.wrong, ok: r.ok, total: list.length, firstOk, thresholds: opts.thresholds });
      if (stars > 0) {
        if (mode === 'prac') GS.questBump(g, day, 'prac');
        if (mode === 'speed') GS.questBump(g, day, 'speed');
        if (mode === 'boss') GS.questBump(g, day, 'boss');
        saveGame(g);
      }
      if (opts.sec && opts.step) saveStep(opts.sec, opts.step, stars, mode === 'speed' ? r.ok : r.xp);
      if (opts.onFinish) opts.onFinish({ stars, first, r });
      const titleText = {
        prac: 'Đúng hết ' + list.length + ' câu · qua màn Luyện tập!',
        chase: r.hearts <= 0 ? 'Bị quỷ bắt rồi!' : 'Chạy thoát quỷ!',
        speed: 'Đúng hết ' + list.length + ' câu · xong vòng Tốc độ!',
        boss: stars ? 'Hạ Boss!' : 'Boss vẫn còn đứng…',
        mock: 'Điểm thi thử: ' + (Math.round(r.ok / list.length * 100) / 10) + '/10',
        review: 'Ôn sổ lỗi xong!',
      }[mode];
      const stats = mode === 'mock' ? [[r.ok + '/' + list.length, 'câu đúng']]
        : mode === 'boss' ? [[firstOk + '/' + list.length, 'đúng ngay lần đầu'], ['x' + r.best, 'combo dài nhất'], [String(r.crit), 'đòn chí mạng']]
        : retryMode ? [[String(r.wrong), mode === 'speed' ? 'lần sai / hết giờ' : 'lần sai'], ['x' + r.best, 'combo dài nhất'], [String(r.redeemed), 'lỗi cũ đã rửa']]
        : [[r.ok + '/' + r.served, 'câu đúng'], ['x' + r.best, 'combo dài nhất'], [String(r.redeemed), 'lỗi đã rửa']];
      resultScreen(host, { stars: mode === 'review' ? 3 : stars, title: titleText, stats, coins: r.coins, missed: r.missed, sec: opts.sec, step: opts.step,
        note: r.repeats ? 'Có ' + r.repeats + ' lỗi tái phạm: xem kỹ phần câu sai bên dưới.' : '' });
      handlers.playAgain = opts.again || (() => playRound(opts.reshuffle ? shuffle(list) : list, opts));
    }

    handlers.check = idx => { if (!cur || over || idx !== cur.idx || cur.st.result !== undefined) return; settle(gradeExercise(list[idx], idx, cur.st, host)); };
    handlers.choice = (idx, k) => {
      if (!cur || over || idx !== cur.idx || cur.st.result !== undefined || (cur.hidden || []).includes(k)) return;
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
    handlers.diag = (idx, step, same) => {
      const st = cur.st;
      if (same) { st.diag = step + 1; if (st.diag >= list[idx].steps.length) st.diagFound = undefined; } else st.diagFound = step;
      draw(false);
    };
    handlers.useItem = id => {
      const g = game();
      if (over || !cur) return;
      if (id === 'hint') {
        const ex = list[cur.idx];
        if (!ex.options || cur.st.result !== undefined || cur.hidden.length || !GS.useItem(g, 'hint')) return;
        cur.hidden = shuffle(ex.options.map((_, k) => k).filter(k => k !== ex.answer)).slice(0, 2);
      } else if (id === 'heart') {
        if (!finite || r.usedHeart || !GS.useItem(g, 'heart')) return;
        r.usedHeart = true; r.hearts++; r.maxHearts++;
      } else if (id === 'clock') {
        if ((mode !== 'speed' && mode !== 'chase') || cur.st.result !== undefined || !GS.useItem(g, 'clock')) return;
        cur.extra = (cur.extra || 0) + 5000;
      }
      saveGame(g);
      window.UI.sfx.pop();
      draw(false);
    };
    handlers.stopPlay = () => { over = true; clearTimeout(advance); clearInterval(tick); clearInterval(qTimer); };
    if (mode === 'boss') {
      tick = setInterval(() => {
        if (over) return clearInterval(tick);
        r.left--;
        const el = $('round-time');
        if (el) el.textContent = '⏱ ' + fmtSec(r.left);
        if (r.left <= 0) finish();
      }, 1000);
    }
    next();
  }

  // ---------- grammar: learn, reorder sentences, pick the right sentence, listen & repeat ----------
  const GRAMMAR_EXTRA = { reorder: '🧩 Sắp xếp câu', pick: '🔎 Chọn câu đúng nghĩa', shadow: '🗣 Nghe & nhắc lại', qa: '💬 Nghe & trả lời' };

  /*
   * Every exercise of a grammar point, easy → hard: conjugate a given word in a sentence, the
   * adjective + noun slot, the authored exercises, traps, recall the word from the Vietnamese
   * sentence, then the ones generated from the examples (cloze on the grammar, pick, listen).
   */
  function grammarList(g) {
    const sameLesson = curriculum.items.filter(i => i.kind === 'grammar' && i.lesson === g.lesson && i.id !== g.id).flatMap(i => i.examples || []);
    const lessonCards = cards.filter(c => c.tags[0] === g.lesson);
    const generated = cappedGenerated(Dr.shuffle(Dr.fromExamples(g, lessonCards.length >= 4 ? lessonCards : cards, sameLesson)));
    const conj = g.drill && window.Conj ? window.Conj.sentenceDrills(g.drill, cardsUpTo(g.lesson), sentencesUpTo(g.lesson), undefined, { show: c => inExercise(c, g.lesson) }) : [];
    const byLevel = n => conj.filter(x => x.level === n);
    const slots = g.drill && (g.drill.forms || []).includes('noun') && window.Conj
      ? window.Conj.slotDrills(cardsUpTo(g.lesson), sentencesUpTo(g.lesson), undefined, { max: 8 }) : [];
    return byLevel(1).concat(slots, g.exercises || [], byLevel(3), byLevel(4), generated);
  }

  function renderGrammar(part, key, startMode) {
    const g = itemById(part.ref);
    const mode = startMode || 'learn';
    const examples = (g.examples || []).filter(e => e && e[0]);
    // Sentences from the other grammar points of the same lesson: distractors for "pick".
    const sameLesson = curriculum.items.filter(i => i.kind === 'grammar' && i.lesson === g.lesson && i.id !== g.id).flatMap(i => i.examples || []);
    stopAll();
    view.section = key;
    $('lesson-main').innerHTML = backToSection(key) +
      '<section class="card"><div class="card-head"><h2>' + (mode === 'learn' ? '📖 Học trước · ' : esc(GRAMMAR_EXTRA[mode] || '') + ' · ') + esc(g.title) + '</h2>' +
      '<div class="foot-group"><span class="muted small">' + esc(g.lesson || '') + (mode === 'learn' ? '' : ' · luyện thêm, không tính ⭐') + '</span></div></div>' +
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
        '<div id="ex-gate"></div>';
      // The lesson ends with the way into the ladder: practice with 3 hearts.
      const startExercises = () => {
        if (!stepPassed(key, 'learn')) saveStep(key, 'learn', 0);
        $('ex-gate').innerHTML = '<div class="cta-box"><span>Học xong rồi! Giờ vào <b>🎯 Luyện tập</b>: 10 câu, 3 ❤️, có giải thích từng câu.</span>' +
          '<button type="button" class="btn" data-step="prac" data-sec="' + key + '">Vào Luyện tập ›</button></div>';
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
        if (left) $('ex-gate').innerHTML = '<p class="muted small gate-line">Còn ' + left + ' câu "Thử làm" · <button type="button" class="btn ghost small" data-act="skip-tries">Bỏ qua, sang Luyện tập</button></p>';
        else startExercises();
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
      body.innerHTML = '<div id="exercises"></div>';
      playRound(qs, { mode: 'review', again: () => renderGrammar(part, key, 'pick') });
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
    stopAll();
    view.section = key;
    $('lesson-main').innerHTML = backToSection(key) + '<section class="card">' +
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
      '<div class="cta-box"><span>Đọc xong lý thuyết và tự giải lại các ví dụ? Vào <b>🎯 Luyện tập</b>: ' + exercises.length + '+ bài, 3 ❤️, sai thì app dò cùng bạn xem lệch ở bước nào.</span>' +
      '<button type="button" class="btn" data-act="learned-topic">Vào Luyện tập ›</button></div></section>';
    handlers.learnedTopic = () => { if (!stepPassed(key, 'learn')) saveStep(key, 'learn', 0); openStep(key, 'prac'); };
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
        return { type: 'choice', q: shown(c) + (flip ? ' đọc là:' : ' nghĩa là:'), options: q.options, answer: q.answer, cardId: c.id, kanji: true };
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
    // A crash course holds a whole lesson: a sample of its words keeps the boss within 20 minutes.
    const wordIds = day.parts.filter(p => p.cardIds).flatMap(p => p.cardIds.map(id => [id, p.kind === 'kanji']));
    const keepWords = new Set((day.cram ? shuffle(wordIds).slice(0, 30) : wordIds).map(x => x[0]));
    day.parts.forEach(p => {
      if (p.cardIds) p.cardIds.forEach(id => { if (!keepWords.has(id)) return; const q = vocabQ(id, p.kind === 'kanji'); if (q) qs.push(q); });
      if (p.kind === 'grammar') {
        const own = [...fromItem(p.ref, 2), ...generatedFor(p.ref), ...grammarDrills(p.ref)];
        // Crash course: every grammar point still asked, 3 questions each, so the boss fits 20 min.
        qs.push(...(day.cram ? shuffle(own).slice(0, 3) : own));
      }
      if (p.kind === 'topic') qs.push(...fromItem(p.ref, 2), ...(window.MathGen ? window.MathGen.generate(p.ref, 1) : []));
    });
    (day.testFrom ? day.testFrom.previous : []).forEach(ref => {
      const c = cardById(ref);
      if (c) { const q = vocabQ(ref, c.tags.includes('Kanji')); if (q) qs.push(q); } else qs.push(...fromItem(ref, 1));
    });
    return shuffle(qs);
  }

  /*
   * The boss of the day = the end-of-session test: every word, kanji and grammar point of today
   * (+ a few older items), today's mistakes first. One boss HP per question; a miss comes back at
   * the end of the queue; the score is what was right at the FIRST try. 20-minute timer.
   */
  function renderTest(day, key, minutes) {
    const fresh = testQuestions(day);
    const g = game();
    const todayMiss = GS.toFix(g, subjectId).filter(m => m.t >= new Date((cramLesson() ? todayKey() : date) + 'T00:00:00').getTime()).map(m => Object.assign({ cat: m.cat }, m.ex));
    const bank = todayMiss.filter(b => !fresh.some(q => q.q === b.q && q.type === b.type));
    const list = shuffle(bank).concat(fresh);
    stopAll();
    view.section = key;
    $('lesson-main').innerHTML = back() + '<section class="card round-card"><div class="card-head"><h2>👹 Boss cuối buổi</h2><span class="muted small">' + list.length + ' câu · ' + (minutes || 20) + ' phút</span></div>' +
      '<p class="muted small">' + (bank.length ? bank.length + ' câu bạn đã sai hôm nay quay lại trước, rồi đến ' : '') + 'mọi từ, Kanji và mẫu ngữ pháp hôm nay + vài câu ôn bài cũ. Mỗi câu đúng trừ 1 HP của Boss, combo 3 là đòn chí mạng; câu sai quay lại cuối hàng. Điểm tính theo lần trả lời đầu tiên.</p>' +
      '<div id="exercises"></div></section>';
    playRound(list, { mode: 'boss', seconds: (minutes || 20) * 60, again: () => openSection(key), onFinish: ({ stars, first }) => {
      const srs = store.load('sf.srs', {});
      list.forEach((q, i) => { if (q.cardId) srs[q.cardId] = SRS.review(srs[q.cardId], first[i] === true, todayKey()); });
      store.save('sf.srs', srs);
      const score = first.filter(x => x === true).length;
      const pr = progress();
      pr.test = { score, total: list.length, at: Date.now() };
      pr.done[key] = Date.now();
      pr.stars = pr.stars || {};
      pr.stars[key] = Math.max(pr.stars[key] || 0, stars);
      saveProgress(pr);
      // The test closes the session: tick it in the calendar too, so both views agree.
      if (cramLesson()) return; // a crash course is not a calendar session
      const sessions = store.load('sf.done', {});
      const sessionId = date + ':' + subjectId + ':1';
      if (!sessions[sessionId]) { sessions[sessionId] = Date.now(); store.save('sf.done', sessions); }
    } });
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
    stopAll();
    $('lesson-main').innerHTML = back() + '<section class="card"><div class="card-head"><h2>' + esc(LP.label(day, titleOf)) + '</h2></div>' +
      '<ul class="tips">' + guides.map(g => '<li>' + esc(g) + '</li>').join('') + '</ul>' +
      '<div class="foot-group"><button type="button" class="btn ghost small" data-act="notebook">📕 Mở Sổ điểm yếu</button>' + (bridge ? '<button type="button" class="btn ghost small" data-act="practice">Thẻ ôn tập</button>' : '') + '</div>' +
      (exercises.length ? '<div class="card-head"><h3>' + (part.kind === 'mock' ? '📝 Thi thử: không hiện đáp án đến cuối, chấm thang 10' : 'Bài tập tổng hợp') + '</h3></div><div id="exercises"></div>' : '') + '</section>';
    if (exercises.length) playRound(exercises, { mode: part.kind === 'mock' ? 'mock' : 'review', again: () => openSection(key), onFinish: () => markDone(key) });
    else markDone(key);
  }

  // ---------- navigation ----------
  const handlers = {};
  function back() { return '<button type="button" class="btn ghost small back-btn" data-act="home">‹ Về bản đồ</button>'; }
  function stopAll() {
    clearInterval(timer);
    if (handlers.stopPlay) handlers.stopPlay();
    PLAY_HANDLERS.forEach(h => { delete handlers[h]; });
  }
  function home() {
    stopAll();
    view.section = null;
    const day = dayNow();
    renderChrome(day);
    if (!day) { $('lesson-main').innerHTML = '<section class="card"><p>Hôm nay môn này không có buổi học trong lịch.</p></section>'; return; }
    renderOverview(day);
  }
  function openSection(key) {
    const day = dayNow();
    const s = sectionsOf(day).find(x => x.key === key);
    if (!s) return;
    stopAll();
    view.section = key;
    const p = s.part;
    if (ladderOf(p.kind)) return renderSection(key);
    if (p.kind === 'pe') renderPe(p, key);
    else if (p.kind === 'test') renderTest(day, key, s.minutes);
    else renderPhase(p, key, day);
    window.scrollTo(0, 0);
  }

  document.addEventListener('click', e => {
    const t = e.target.closest('[data-step],[data-sec-open],[data-extra],[data-claim],[data-buy],[data-item],[data-nbcat],[data-section],[data-act],[data-go],[data-check],[data-choice],[data-diag],[data-speak],[data-next-step],[data-open],[data-vmode],[data-furi],[data-card],[data-reveal],[data-mleft],[data-mright],[data-opt],[data-typecheck],[data-qnext],[data-gmode],[data-pick],[data-unpick],[data-rcheck],[data-rnext],[data-sshow],[data-snext],[data-scope],[data-qashow],[data-qacheck],[data-qanext],[data-trycheck]');
    if (!t) return;
    if (t.dataset.section) return tryOpenSection(t.dataset.section);
    const d = t.dataset;
    if (d.step) return tryOpenStep(d.sec || view.section, d.step);
    if (d.secOpen) return renderSection(d.secOpen);
    if (d.extra) return openExtra(d.sec, d.extra);
    if (d.item) return handlers.useItem && handlers.useItem(d.item);
    if (d.nbcat) return reviewMistakes(d.nbcat);
    if (d.claim !== undefined) {
      const g = game();
      const got = GS.claimQuest(g, todayKey(), Number(d.claim));
      saveGame(g);
      if (got) { window.UI.sfx.win(); toast('Nhận thưởng', '+' + got + '🪙' + (got > 15 ? ' · 🌟 Ngày hoàn hảo!' : '')); if (got > 15) window.UI.celebrate(); }
      return home();
    }
    if (d.buy) {
      const g = game();
      const it = GS.SHOP.find(x => x[0] === d.buy);
      if (GS.buy(g, d.buy)) { saveGame(g); window.UI.sfx.pop(); toast('Đã mua', it[1] + ' ' + it[2]); }
      return renderShop();
    }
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
    if (act === 'notebook') return renderNotebook();
    if (act === 'shop') return renderShop();
    if (act === 'collection') return renderCollection();
    if (act === 'nb-all') return reviewMistakes(null);
    if (act === 'learned' && handlers.learned) return handlers.learned();
    if (act === 'learned-topic' && handlers.learnedTopic) return handlers.learnedTopic();
    if (act === 'sound') { window.UI.setSound(!window.UI.soundOn()); return home(); }
    if (act === 'practice' && bridge) return bridge.openPractice(subjectId, '');
    if (act === 'finish-test' && handlers.finishTest) return handlers.finishTest();
    if (act === 'more-problems' && handlers.moreProblems) return handlers.moreProblems();
    if (act === 'skip-tries' && handlers.skipTries) return handlers.skipTries();
    if (act === 'vocab-all' && handlers.vocabAll) return handlers.vocabAll();
    if (act === 'vocab-next' && handlers.vocabNext) return handlers.vocabNext();
    if (act === 'play-next' && handlers.playNext) return handlers.playNext();
    if (act === 'play-again' && handlers.playAgain) return handlers.playAgain();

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
    if (!cramLesson() && !plan[date]) {
      const next = Object.keys(plan).filter(k => !k.startsWith('__') && k >= date).sort()[0];
      if (next) date = next;
    }
    home();
  }
  boot();
})();
