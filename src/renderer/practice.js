/*
 * StudyFlow practice window: flashcards with spaced repetition, multiple-choice
 * quiz and worked problems, for one subject's study pack.
 * Opened from a calendar session as practice.html?subject=<id>&tag=<Bài 3 | Ch2>.
 */
(function () {
  'use strict';

  const SRS = window.SRS;
  const bridge = window.studyflow || null;
  const KEY = 'sf.srs';           // { cardId: { box, due, seen, wrong } }, shared with the main window
  const QUIZ_LENGTH = 10;
  const NEW_PER_SESSION = 20;

  const params = new URLSearchParams(location.search);
  const subjectId = params.get('subject') || '';
  let tag = params.get('tag') || '';
  let mode = 'cards';
  let pack = null;
  let states = load();
  let session = null;

  const $ = id => document.getElementById(id);
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const today = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  const shuffle = list => { const a = list.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

  function load() { return window.SFStorage.load(KEY, {}); }
  function save() { window.SFStorage.save(KEY, states); }
  // Each answer updates the card's box and counts towards today's activity (streak).
  function mark(id, correct) {
    states[id] = SRS.review(states[id], correct, today());
    save();
    window.SFStorage.save('sf.activity', window.Stats.logReview(window.SFStorage.load('sf.activity', {}), today()));
  }

  // ---------- text to speech (Japanese packs) ----------
  function speak(text) {
    if (!pack || !pack.speak || !('speechSynthesis' in window)) return;
    const u = new SpeechSynthesisUtterance(text.replace(/［.*?］|\(.*?\)|（.*?）/g, ''));
    u.lang = pack.speak;
    const voice = speechSynthesis.getVoices().find(v => v.lang === pack.speak);
    if (voice) u.voice = voice;
    speechSynthesis.cancel();
    speechSynthesis.speak(u);
  }

  // ---------- data ----------
  function tagsOf(items) {
    const seen = [];
    items.forEach(it => { const t = it.tags[0]; if (t && !seen.includes(t)) seen.push(t); });
    return seen;
  }
  // '#vocab' = every card that is not Kanji: vocabulary and Kanji are reviewed as separate decks.
  const inTag = it => !tag || (tag === '#vocab' ? !it.tags.includes('Kanji') : it.tags.includes(tag));
  const tagName = t => (t === '#vocab' ? 'Từ vựng' : t || 'Tất cả');
  const cards = () => pack.cards.filter(inTag);
  const problems = () => (pack.problems || []).filter(inTag);

  // ---------- header, tags, modes ----------
  function renderChrome() {
    $('pack-title').textContent = pack.title;
    const st = SRS.stats(cards(), states, today());
    $('pack-sub').textContent = tagName(tag) + ' · ' + st.total + ' thẻ · cần ôn hôm nay ' + st.due + ' · chưa học ' + st.unseen + ' · đã thuộc ' + st.mastered;
    const all = tagsOf(pack.cards.concat(pack.problems || []));
    const hasKanji = pack.cards.some(c => c.tags.includes('Kanji'));
    $('tags').innerHTML = ['', ...(hasKanji ? ['#vocab', 'Kanji'] : []), ...all].map(t =>
      '<span class="chip"><button type="button" data-tag="' + esc(t) + '" aria-pressed="' + (t === tag) + '">' + esc(tagName(t)) + '</button></span>').join('');
    const hasProblems = (pack.problems || []).length > 0;
    document.querySelector('[data-mode="problems"]').hidden = !hasProblems;
    if (!hasProblems && mode === 'problems') mode = 'cards';
    document.querySelectorAll('#modes button').forEach(b => b.setAttribute('aria-selected', String(b.dataset.mode === mode)));
    const ext = $('btn-external');
    ext.hidden = !(pack.external && bridge);
    if (pack.external) ext.textContent = pack.external.title;
  }

  // ---------- flashcards ----------
  function startCards() {
    const queue = SRS.queue(cards(), states, today(), NEW_PER_SESSION);
    session = { kind: 'cards', queue, index: 0, flipped: false, right: 0, wrong: 0 };
    renderCards();
  }
  function renderCards() {
    const s = session;
    if (s.index >= s.queue.length) return renderSummary(s.right, s.right + s.wrong,
      s.queue.length ? 'Xong lượt ôn hôm nay. Thẻ trả lời sai sẽ quay lại sớm hơn.' : 'Không còn thẻ nào cần ôn hôm nay. Quay lại vào ngày mai.');
    const c = s.queue[s.index];
    const isNew = !states[c.id];
    const long = c.front.length > 14;
    $('stage').innerHTML =
      '<div class="stage-head"><strong>Thẻ ' + (s.index + 1) + '/' + s.queue.length + (isNew ? ' · mới' : '') + '</strong>' +
      '<span class="muted small">' + esc(c.tags.join(' · ')) + '</span></div>' +
      '<div class="progress"><span style="width:' + (s.index / s.queue.length * 100) + '%"></span></div>' +
      '<div class="flash">' +
      '<div class="front' + (long ? ' long' : '') + '">' + esc(c.front) + '</div>' +
      (s.flipped && c.reading ? '<div class="reading">' + esc(c.reading) + '</div>' : '') +
      (s.flipped ? '<div class="back">' + esc(c.back) + '</div>' : '') +
      (pack.speak ? '<button type="button" class="speak" data-act="speak">🔊 Nghe</button>' : '') +
      '</div>' +
      '<div class="actions">' + (s.flipped
        ? '<button type="button" class="btn bad" data-act="no">Chưa nhớ (1)</button><button type="button" class="btn" data-act="yes">Nhớ rồi (2)</button>'
        : '<button type="button" class="btn" data-act="flip">Lật thẻ (Space)</button>') + '</div>';
  }
  function answerCard(correct) {
    const s = session;
    const c = s.queue[s.index];
    mark(c.id, correct);
    if (correct) s.right++; else { s.wrong++; s.queue.push(c); } // a missed card comes back in this session too
    s.index++;
    s.flipped = false;
    renderChrome();
    renderCards();
  }

  // ---------- quiz ----------
  function startQuiz() {
    const pool = cards();
    if (pool.length < 4) { $('stage').innerHTML = '<p class="muted">Cần ít nhất 4 thẻ để làm trắc nghiệm.</p>'; return; }
    // Prefer weak and unseen cards: they are where a quiz teaches the most.
    const weighted = shuffle(pool).sort((a, b) => (states[a.id] ? states[a.id].box : 0) - (states[b.id] ? states[b.id].box : 0));
    const questions = shuffle(weighted.slice(0, QUIZ_LENGTH)).map(card => {
      const reverse = Math.random() < 0.5; // ask both directions: recognise and recall
      const others = shuffle(pool.filter(x => x.id !== card.id && x.back !== card.back)).slice(0, 3);
      const options = shuffle([card, ...others]);
      return { card, reverse, options };
    });
    session = { kind: 'quiz', questions, index: 0, answered: null, right: 0 };
    renderQuiz();
  }
  function renderQuiz() {
    const s = session;
    if (s.index >= s.questions.length) return renderSummary(s.right, s.questions.length, 'Câu sai đã được đưa vào thẻ ghi nhớ để ôn lại.');
    const q = s.questions[s.index];
    const prompt = q.reverse ? q.card.back : q.card.front + (q.card.reading && pack.speak ? '' : '');
    $('stage').innerHTML =
      '<div class="stage-head"><strong>Câu ' + (s.index + 1) + '/' + s.questions.length + '</strong><span class="muted small">Đúng ' + s.right + '</span></div>' +
      '<div class="progress"><span style="width:' + (s.index / s.questions.length * 100) + '%"></span></div>' +
      '<div class="flash"><div class="front' + (prompt.length > 14 ? ' long' : '') + '">' + esc(prompt) + '</div>' +
      '<div class="muted small">' + (q.reverse ? 'Chọn từ / công thức đúng' : 'Chọn nghĩa / đáp án đúng') + '</div></div>' +
      '<div class="options">' + q.options.map((o, i) => {
        let cls = '';
        if (s.answered !== null) { if (o.id === q.card.id) cls = 'right'; else if (i === s.answered) cls = 'wrong'; }
        const label = q.reverse ? o.front + (o.reading ? ' (' + o.reading + ')' : '') : o.back;
        return '<button type="button" data-opt="' + i + '" class="' + cls + '"' + (s.answered !== null ? ' disabled' : '') + '>' + (i + 1) + '. ' + esc(label) + '</button>';
      }).join('') + '</div>' +
      (s.answered !== null ? '<div class="actions"><button type="button" class="btn" data-act="next">Câu tiếp (Enter)</button></div>' : '');
  }
  function answerQuiz(i) {
    const s = session;
    if (s.answered !== null) return;
    const q = s.questions[s.index];
    const correct = q.options[i].id === q.card.id;
    s.answered = i;
    if (correct) s.right++;
    mark(q.card.id, correct);
    if (pack.speak) speak(q.card.front);
    renderChrome();
    renderQuiz();
  }

  // ---------- problems ----------
  function startProblems() {
    const due = SRS.queue(problems(), states, today(), 50);
    session = { kind: 'problems', queue: due.length ? due : problems(), index: 0, shown: 0, right: 0 };
    renderProblem();
  }
  function renderProblem() {
    const s = session;
    if (!s.queue.length) { $('stage').innerHTML = '<p class="muted">Phần này chưa có bài tập.</p>'; return; }
    if (s.index >= s.queue.length) return renderSummary(s.right, s.queue.length, 'Bài làm sai sẽ được nhắc lại sớm hơn.');
    const p = s.queue[s.index];
    $('stage').innerHTML =
      '<div class="stage-head"><strong>Bài ' + (s.index + 1) + '/' + s.queue.length + '</strong><span class="muted small">' + esc(p.tags.join(' · ')) + '</span></div>' +
      '<div class="problem"><p class="q">' + esc(p.question) + '</p>' +
      '<p class="muted small">Tự làm ra giấy trước, rồi mới xem đáp án.</p>' +
      (s.shown >= 1 ? '<p class="a">Đáp án: <strong>' + esc(p.answer) + '</strong></p>' : '') +
      (s.shown >= 2 && p.solution ? '<p class="s">' + esc(p.solution) + '</p>' : '') + '</div>' +
      '<div class="actions">' +
      (s.shown === 0 ? '<button type="button" class="btn" data-act="show">Xem đáp án (Space)</button>' : '') +
      (s.shown === 1 && p.solution ? '<button type="button" class="btn ghost" data-act="solution">Xem lời giải</button>' : '') +
      (s.shown >= 1 ? '<button type="button" class="btn bad" data-act="pwrong">Làm sai (1)</button><button type="button" class="btn" data-act="pright">Làm đúng (2)</button>' : '') +
      '</div>';
  }
  function answerProblem(correct) {
    const s = session;
    mark(s.queue[s.index].id, correct);
    if (correct) s.right++;
    s.index++;
    s.shown = 0;
    renderProblem();
  }

  // ---------- mistakes notebook ----------
  // Problems join the notebook as question -> answer cards, so one review covers both.
  const asCard = p => ({ id: p.id, tags: p.tags, front: p.question, reading: '', back: p.answer });
  function mistakeItems() { return SRS.mistakes(cards().concat(problems().map(asCard)), states); }

  function startMistakes() {
    session = { kind: 'mistakes' };
    const list = mistakeItems();
    if (!list.length) {
      $('stage').innerHTML = '<div class="summary"><div class="big">0</div><p>Chưa có lỗi nào ở phần này.</p>' +
        '<p class="muted small">Câu nào bạn trả lời sai trong thẻ ghi nhớ, trắc nghiệm hay bài tập sẽ tự vào đây.</p></div>';
      return;
    }
    $('stage').innerHTML =
      '<div class="stage-head"><strong>' + list.length + ' câu từng làm sai</strong>' +
      '<span class="muted small">Câu còn yếu xếp trước, rồi câu sai nhiều lần</span></div>' +
      '<div class="actions"><button type="button" class="btn" data-act="drill">Ôn các lỗi này</button>' +
      '<button type="button" class="btn ghost" data-act="copy">Sao chép danh sách</button></div>' +
      '<ol class="mistakes">' + list.map(it => {
        const st = states[it.id];
        return '<li><div><strong>' + esc(it.front) + '</strong>' + (it.reading ? ' <span class="muted">' + esc(it.reading) + '</span>' : '') +
          '<span class="muted"> → </span>' + esc(it.back) + '</div>' +
          '<span class="badge' + (st.box >= 4 ? ' ok' : '') + '">sai ' + st.wrong + ' lần' + (st.box >= 4 ? ' · đã nhớ lại' : '') + '</span></li>';
      }).join('') + '</ol>';
  }
  function drillMistakes() {
    const list = mistakeItems().filter(it => states[it.id].box < 4);
    session = { kind: 'cards', queue: list.length ? list : mistakeItems(), index: 0, flipped: false, right: 0, wrong: 0 };
    renderCards();
  }
  // Plain text the student can print or paste into notes: the "trang lỗi hay gặp" of the plan.
  async function copyMistakes(button) {
    const lines = mistakeItems().map(it => '• ' + it.front + (it.reading ? ' (' + it.reading + ')' : '') + ' — ' + it.back + '  [sai ' + states[it.id].wrong + ' lần]');
    const text = pack.title + ' · ' + (tag || 'Tất cả') + ' · Lỗi hay gặp\n\n' + lines.join('\n');
    try { await navigator.clipboard.writeText(text); button.textContent = 'Đã sao chép ✓'; } catch (e) { button.textContent = 'Không sao chép được'; }
  }

  function renderSummary(right, total, note) {
    session = Object.assign(session || {}, { done: true });
    const pct = total ? Math.round(right / total * 100) : 0;
    $('stage').innerHTML = '<div class="summary">' +
      (total ? '<div class="big">' + right + '/' + total + '</div><div class="muted">' + pct + '% đúng</div>' : '') +
      '<p>' + esc(note) + '</p><button type="button" class="btn" data-act="again">Ôn lượt mới</button></div>';
  }

  function start() {
    renderChrome();
    if (mode === 'quiz') startQuiz();
    else if (mode === 'problems') startProblems();
    else if (mode === 'mistakes') startMistakes();
    else startCards();
  }

  // ---------- events ----------
  document.addEventListener('click', e => {
    const t = e.target.closest('[data-tag],[data-mode],[data-act],[data-opt]');
    if (!t) return;
    if (t.dataset.tag !== undefined) { tag = t.dataset.tag; start(); return; }
    if (t.dataset.mode) { mode = t.dataset.mode; start(); return; }
    if (t.dataset.opt !== undefined) { answerQuiz(Number(t.dataset.opt)); return; }
    if (t.dataset.act === 'drill') { drillMistakes(); return; }
    if (t.dataset.act === 'copy') { copyMistakes(t); return; }
    act(t.dataset.act);
  });
  function act(a) {
    if (!session) return;
    if (a === 'again') return start();
    if (a === 'speak') { const c = session.queue && session.queue[session.index]; if (c) speak(c.front); return; }
    if (session.kind === 'cards') {
      if (a === 'flip') { session.flipped = true; renderCards(); if (pack.speak) speak(session.queue[session.index].front); }
      if (a === 'yes') answerCard(true);
      if (a === 'no') answerCard(false);
    } else if (session.kind === 'quiz') {
      if (a === 'next') { session.index++; session.answered = null; renderQuiz(); }
    } else if (session.kind === 'problems') {
      if (a === 'show') { session.shown = 1; renderProblem(); }
      if (a === 'solution') { session.shown = 2; renderProblem(); }
      if (a === 'pright') answerProblem(true);
      if (a === 'pwrong') answerProblem(false);
    }
  }
  document.addEventListener('keydown', e => {
    if (!session || session.done || e.target.closest('input,textarea')) { if (e.key === 'Enter' && session && session.done) start(); return; }
    const s = session;
    if (e.key === ' ') {
      e.preventDefault();
      if (s.kind === 'cards' && !s.flipped) act('flip');
      if (s.kind === 'problems' && s.shown === 0) act('show');
    } else if (e.key === '1' || e.key === '2') {
      const yes = e.key === '2';
      if (s.kind === 'cards' && s.flipped) act(yes ? 'yes' : 'no');
      else if (s.kind === 'problems' && s.shown >= 1) act(yes ? 'pright' : 'pwrong');
      else if (s.kind === 'quiz' && s.answered === null) answerQuiz(Number(e.key) - 1);
    } else if (/^[34]$/.test(e.key) && s.kind === 'quiz' && s.answered === null) {
      answerQuiz(Number(e.key) - 1);
    } else if (e.key === 'Enter' && s.kind === 'quiz' && s.answered !== null) {
      act('next');
    }
  });
  $('btn-external').addEventListener('click', () => { if (bridge) bridge.openExternal(subjectId); });

  // ---------- boot ----------
  async function boot() {
    let packs = [];
    if (bridge) packs = (await bridge.listPacks()).packs;
    else if (params.get('packUrl')) packs = [await (await fetch(params.get('packUrl'))).json()]; // browser development only
    pack = packs.find(p => p.subjectId === subjectId) || null;
    if (!pack) {
      $('stage').innerHTML = '<p>Chưa có gói ôn tập cho môn này.</p><p class="muted small">Thêm file gói (.json) vào thư mục gói ôn tập trong Cài đặt của StudyFlow.</p>';
      return;
    }
    pack.problems = pack.problems || [];
    if (tag && !tagsOf(pack.cards.concat(pack.problems)).includes(tag)) tag = '';
    start();
  }
  boot();
})();
