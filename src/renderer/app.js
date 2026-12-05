/*
 * StudyFlow renderer: UI, persistence and reminders.
 * Planning rules live in ../core/scheduler.js; Electron-only features are
 * reached through window.studyflow (see src/main/preload.js). When that bridge
 * is missing (plain browser during development) the app falls back to web APIs.
 */
(function () {
  'use strict';

  const S = window.Scheduler;
  const bridge = window.studyflow || null;
  // Goals ("what to study in this session") are content, kept apart from settings ("how to schedule").
  const KEYS = { settings: 'sf.settings', done: 'sf.done', fired: 'sf.fired', goals: 'sf.goals', resolved: 'sf.resolved' };
  const MISSED_LOOKBACK_DAYS = 7; // older misses are history, not something to re-plan
  const WEEKDAY_SHORT = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
  const WEEKDAY_FULL = ['Chủ nhật', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7'];
  const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0]; // Monday first
  const MIN_HEALTHY_SLEEP = 7 * 60;
  const START_GRACE_MS = 2 * 60000; // a start reminder still fires if the app wakes up to 2 min late

  // ---------- storage ----------
  // All persistence goes through storage.js (durable file in the desktop app, read-only on failure).
  const load = (key, fallback) => window.SFStorage.load(key, fallback);
  const save = (key, value) => window.SFStorage.save(key, value);

  // Merge saved settings over defaults so fields added in later versions get sensible values.
  function withDefaults(saved) {
    const base = S.cloneDefaults();
    if (!saved || typeof saved !== 'object') return base;
    const merged = Object.assign(base, saved);
    merged.restDay = Object.assign(S.cloneDefaults().restDay, saved.restDay || {});
    if (!Array.isArray(merged.subjects) || !merged.subjects.length) merged.subjects = S.cloneDefaults().subjects;
    if ((saved.version || 0) < 4) migrateToV4(merged);
    merged.version = S.DEFAULTS.version;
    return merged;
  }

  /*
   * v4 (shorter evenings, alternating video courses). Saved values win over
   * defaults, so without this an older install would keep 02:00 and two
   * video courses a night. Only values still equal to the OLD defaults are
   * changed: anything the user set themselves is left alone.
   */
  function migrateToV4(s) {
    const d = S.DEFAULTS;
    if (s.eveningEnd === '02:00') s.eveningEnd = d.eveningEnd;
    if (s.restDay.wake === '09:00') s.restDay.wake = d.restDay.wake;
    s.restDay.segments = S.cloneDefaults().restDay.segments;
    s.alternateVideos = d.alternateVideos;
    s.subjects = s.subjects.map(sub => (sub.id === 'js' && sub.name === 'JavaScript')
      ? Object.assign({}, sub, { id: 'backend', name: 'Backend' })
      : sub);
  }

  let settings = withDefaults(load(KEYS.settings, null));
  let done = load(KEYS.done, {});
  let fired = load(KEYS.fired, {});
  let goals = load(KEYS.goals, {}); // { 'YYYY-MM-DD': { subjectId: 'goal text' } }
  let packInfo = { dir: '', packs: [] };
  let aiState = { hasKey: false, model: '' };
  let packSubjects = new Set();

  function goalFor(b) {
    if (b.type !== 'study' || !b.subjectId) return '';
    if (b.cram) return 'Toàn bộ từ vựng, Kanji, ngữ pháp của ' + b.cram.slice(7) + ' · qua 🎯 Luyện tập từng chặng rồi hạ Boss';
    const date = String(b.id).slice(0, 10);
    // A subject with a curriculum shows the lesson of that day (same plan as the lesson window).
    const lesson = lessonPlans[b.subjectId] && lessonPlans[b.subjectId].plan[date];
    if (lesson) return window.LessonPlan.label(lesson, lessonPlans[b.subjectId].titleOf);
    const day = goals[date];
    return (day && day[b.subjectId]) || '';
  }
  let lessonPlans = {}; // subjectId -> { plan, titleOf }
  let selected = clampToStart(S.midnight(new Date()));

  function clampToStart(date) {
    const start = S.parseDate(settings.startDate);
    return start && date < start ? start : date;
  }

  // ---------- plan cache (a whole week at a time: days depend on each other) ----------
  const weekCache = new Map();
  const ddmm = d => String(d.getDate()).padStart(2, '0') + '/' + String(d.getMonth() + 1).padStart(2, '0');
  function weekOf(date) {
    const key = S.dateKey(S.startOfWeek(date));
    if (!weekCache.has(key)) weekCache.set(key, S.buildWeek(date, settings));
    return weekCache.get(key);
  }
  function dayOf(date) {
    const key = S.dateKey(date);
    return weekOf(date).find(d => d.key === key);
  }
  function subjectOf(id) { return settings.subjects.find(x => x.id === id); }

  // ---------- block presentation ----------
  function blockTitle(b) {
    if (b.title) return (b.catchUpFrom ? 'Học bù ' + ddmm(S.parseDate(b.catchUpFrom)) + ' · ' : '') + b.title;
    switch (b.type) {
      case 'exam': return b.label;
      case 'study': if (b.cram) return '⚡ Ôn cấp tốc ' + b.cram.slice(7) + ' · ' + ((subjectOf(b.subjectId) || {}).name || '');
        return (b.catchUpFrom ? 'Học bù ' + ddmm(S.parseDate(b.catchUpFrom)) + ' · ' : '') + ((subjectOf(b.subjectId) || {}).name || 'Tự học');
      case 'break': return b.long ? 'Nghỉ dài' : 'Nghỉ ngắn';
      case 'school': return 'Học ở trường';
      case 'rest':
      case 'review': return b.label;
      case 'sleep': return 'Đi ngủ';
      default: return '';
    }
  }
  function blockHint(b) {
    switch (b.type) {
      case 'exam': return 'Mang thẻ sinh viên, có mặt sớm 15 phút';
      case 'study': {
        const goal = goalFor(b);
        if (b.prep) return goal ? 'Ôn thi · ' + goal : 'Ôn thi · ' + b.hint;
        if (goal) return 'Mục tiêu: ' + goal;
        const parts = [(subjectOf(b.subjectId) || {}).note];
        if (b.continuous) parts.push('học liền, không tách');
        if (b.hint) parts.push(b.hint);
        return parts.filter(Boolean).join(' · ');
      }
      case 'break': return b.long ? 'Rời bàn, ăn nhẹ, đi lại vài phút' : 'Đứng dậy, uống nước, nhìn ra xa';
      case 'school': return 'Tập trung trên lớp, tối về đã có lịch sẵn';
      case 'review': return 'Môn nào đang chậm? Tuần sau có bài kiểm tra nào?';
      case 'sleep': return 'Dậy lúc ' + S.fmt(b.end);
      default: return '';
    }
  }
  function blockColor(b) {
    if (b.prep) return 'var(--c-exam)';
    if (b.type === 'study') return (subjectOf(b.subjectId) || {}).color || 'var(--accent)';
    return 'var(--c-' + b.type + ')';
  }
  function durationLabel(min) {
    const h = Math.floor(min / 60);
    const m = Math.round(min % 60);
    if (!h) return m + ' phút';
    return m ? h + 'h' + String(m).padStart(2, '0') : h + ' giờ';
  }
  const subjectEmoji = (id, cls) => window.UI.emo(window.UI.subjectIcon(id, (subjectOf(id) || {}).name), cls || 'sm');
  const blockEmoji = (b, cls) => window.UI.emo(window.UI.blockIcon(b, (subjectOf(b.subjectId) || {}).name), cls);
  function esc(str) {
    return String(str).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  // ---------- "now" lookup (yesterday's plan can still be running after midnight) ----------
  function timeline(now) {
    const today = S.midnight(now);
    const items = [];
    [-1, 0, 1].forEach(offset => {
      const day = dayOf(S.addDays(today, offset));
      day.blocks.forEach(b => items.push({ b, day, s: S.absTime(day.date, b.start), e: S.absTime(day.date, b.end) }));
    });
    return items;
  }
  function findNowNext(now) {
    let current = null;
    let next = null;
    for (const it of timeline(now)) {
      if (now >= it.s && now < it.e) current = it;
      if (it.s > now && (!next || it.s < next.s)) next = it;
    }
    return { current, next };
  }

  // ---------- reminders ----------
  let audioCtx = null;
  function unlockAudio() {
    if (audioCtx) return;
    try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { audioCtx = null; }
  }
  document.addEventListener('pointerdown', unlockAudio);

  function beep() {
    if (!audioCtx) return;
    const t = audioCtx.currentTime;
    [[0, 660], [0.22, 880]].forEach(([off, freq]) => {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t + off);
      gain.gain.exponentialRampToValueAtTime(0.25, t + off + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + off + 0.2);
      osc.connect(gain).connect(audioCtx.destination);
      osc.start(t + off);
      osc.stop(t + off + 0.22);
    });
  }

  function showToast(title, body) {
    const box = document.getElementById('toasts');
    const el = document.createElement('div');
    el.className = 'toast';
    el.innerHTML = '<strong>' + esc(title) + '</strong>' + (body ? '<span>' + esc(body) + '</span>' : '');
    box.appendChild(el);
    setTimeout(() => el.classList.add('leaving'), 9000);
    setTimeout(() => el.remove(), 9400);
  }

  function notify(title, body) {
    showToast(title, body);
    beep();
    if (bridge) { bridge.notify(title, body); return; } // native Windows toast, works while hidden in the tray
    if ('Notification' in window && Notification.permission === 'granted') {
      try { new Notification(title, { body, tag: 'studyflow', renotify: true }); } catch (e) { /* toast above is the fallback */ }
    }
  }

  function markFired(id) {
    fired[id] = Date.now();
    const cutoff = Date.now() - 3 * 86400000;
    Object.keys(fired).forEach(k => { if (fired[k] < cutoff) delete fired[k]; });
    save(KEYS.fired, fired);
  }

  function checkReminders(now) {
    for (const { b, s } of timeline(now)) {
      const preId = 'pre:' + b.id;
      const goId = 'go:' + b.id;
      const announcesAhead = b.type === 'study' || b.type === 'school' || b.type === 'sleep' || b.type === 'exam';
      // An exam needs travel time, so its heads-up comes an hour early.
      const lead = (b.type === 'exam' ? Math.max(60, settings.remindBeforeMin) : settings.remindBeforeMin) * 60000;

      if (announcesAhead && now >= s - lead && now < s && !fired[preId]) {
        markFired(preId);
        const mins = Math.max(1, Math.round((s - now) / 60000));
        notify('Còn ' + mins + ' phút: ' + blockTitle(b), S.fmt(b.start) + ' – ' + S.fmt(b.end) + (blockHint(b) ? ' · ' + blockHint(b) : ''));
      }
      if (now >= s && now - s < START_GRACE_MS && !fired[goId]) {
        markFired(goId);
        if (b.type === 'study') notify('Bắt đầu: ' + blockTitle(b), durationLabel(b.end - b.start) + (b.continuous ? ' liền một mạch' : '') + ', cất điện thoại đi nhé');
        else if (b.type === 'break') notify(blockTitle(b) + ' ' + durationLabel(b.end - b.start), blockHint(b));
        else if (b.type === 'sleep') notify('Hết giờ, đi ngủ thôi', blockHint(b));
        else if (b.type === 'school') notify('Đến giờ học ở trường', blockHint(b));
        else if (b.type === 'review') notify(blockTitle(b), blockHint(b));
        else if (b.type === 'exam') notify('Bắt đầu: ' + blockTitle(b), 'Bình tĩnh, đọc kỹ đề. Chúc thi tốt!');
      }
    }
  }

  // ---------- rendering ----------
  const $ = id => document.getElementById(id);

  function renderHeader() {
    const now = new Date();
    $('today-label').textContent = WEEKDAY_FULL[now.getDay()] + ', ' + now.toLocaleDateString('vi-VN');
    const btn = $('btn-notify');
    if (bridge || !('Notification' in window)) { btn.hidden = true; return; }
    btn.hidden = Notification.permission === 'granted';
    btn.disabled = Notification.permission === 'denied';
    btn.textContent = Notification.permission === 'denied' ? 'Thông báo bị chặn' : 'Bật thông báo';
  }

  function renderWarning() {
    const el = $('sleep-warning');
    // Data problems come first: the user must know before trusting anything on screen.
    if (window.SFStorage.readOnly) {
      el.hidden = false;
      el.classList.add('danger');
      el.innerHTML = '<strong>Không đọc được dữ liệu của bạn.</strong> App đang chỉ xem, không ghi gì để tránh mất dữ liệu. ' +
        'Hãy tắt hẳn StudyFlow (chuột phải icon dưới khay → Thoát) rồi mở lại. Chi tiết: ' + esc(window.SFStorage.error);
      return;
    }
    const sleep = S.shortestSleep(settings);
    if (sleep >= MIN_HEALTHY_SLEEP) { el.hidden = true; return; }
    el.hidden = false;
    el.innerHTML = '<strong>Đêm ngắn nhất chỉ ngủ được ' + durationLabel(sleep) + '.</strong> ' +
      'Ngủ dưới 7 tiếng làm giảm khả năng ghi nhớ bài vừa học. Chủ nhật đã được xếp để bù lại một phần.';
  }

  function countdown(ms) {
    const sec = Math.max(0, Math.floor(ms / 1000));
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    const two = n => String(n).padStart(2, '0');
    return (h ? h + ':' + two(m) : m) + ':' + two(s);
  }

  /*
   * The "now" card is refreshed every second for the countdown. Rewriting the whole card each
   * second recreated the picture and restarted its floating animation (it jerked). So the picture
   * lives in its own element that changes only when the activity changes, and the text part is
   * rewritten only when its content actually differs.
   */
  function setNowCard(html, artName) {
    const el = $('now');
    let art = el.querySelector(':scope > .now-art');
    let body = el.querySelector(':scope > .now-body');
    if (!art || !body) {
      el.innerHTML = '<div class="now-art"></div><div class="now-body"></div>';
      art = el.querySelector(':scope > .now-art');
      body = el.querySelector(':scope > .now-body');
    }
    if ((art.dataset.name || '') !== (artName || '')) {
      art.dataset.name = artName || '';
      art.innerHTML = artName ? window.UI.emo(artName, 'xl') : '';
    }
    el.classList.toggle('has-art', Boolean(artName));
    if (body.dataset.html !== html) { body.dataset.html = html; body.innerHTML = html; }
  }

  function renderNow() {
    const now = new Date();
    const { current, next } = findNowNext(now);
    const el = $('now');
    const start = S.parseDate(settings.startDate);
    if (start && now < start && !current) {
      el.style.setProperty('--c', 'var(--accent)');
      setNowCard('<p class="eyebrow">Sắp bắt đầu</p><h2 class="now-title">Lịch chạy từ ' +
        esc(start.toLocaleDateString('vi-VN')) + '</h2>' +
        (next ? '<p class="next">Đầu tiên · <strong>' + esc(blockTitle(next.b)) + '</strong> lúc ' + S.fmt(next.b.start) +
          ' · còn ' + countdown(next.s - now) + '</p>' : ''), 'sunrise');
      return;
    }
    if (current) {
      const total = current.e - current.s;
      const left = current.e - now;
      const pct = Math.min(100, Math.max(0, (1 - left / total) * 100));
      el.style.setProperty('--c', blockColor(current.b));
      setNowCard(
        '<p class="eyebrow">Đang diễn ra</p>' +
        '<div class="now-row"><h2 class="now-title">' + esc(blockTitle(current.b)) + '</h2>' +
        '<span class="countdown">' + countdown(left) + '</span></div>' +
        '<p class="muted">' + S.fmt(current.b.start) + ' – ' + S.fmt(current.b.end) +
        (blockHint(current.b) ? ' · ' + esc(blockHint(current.b)) : '') + '</p>' +
        '<div class="progress"><span style="width:' + pct.toFixed(1) + '%"></span></div>' +
        (next ? '<p class="next">Tiếp theo · <strong>' + esc(blockTitle(next.b)) + '</strong> lúc ' + S.fmt(next.b.start) + '</p>' : '') +
        (current.b.type === 'review' ? '<p class="next"><button type="button" class="btn small" data-week-review>Mở tổng kết tuần</button></p>' : '') +
        quickTickHtml(now), window.UI.blockIcon(current.b, (subjectOf(current.b.subjectId) || {}).name));
    } else {
      el.style.setProperty('--c', 'var(--muted)');
      setNowCard('<p class="eyebrow">Thời gian tự do</p>' +
        (next ? '<div class="now-row"><h2 class="now-title">' + esc(blockTitle(next.b)) + '</h2><span class="countdown">' +
          countdown(next.s - now) + '</span></div><p class="muted">Bắt đầu lúc ' + S.fmt(next.b.start) + '</p>'
          : '<h2 class="now-title">Không có lịch</h2>') +
        quickTickHtml(now), 'sparkles');
    }
  }

  /*
   * Ask right when a session ends: "did you finish it?" One tap here beats remembering
   * to tick later, and keeps the missed-session banner for real misses only.
   */
  function quickTickHtml(now) {
    const today = S.midnight(now);
    const minutes = now.getHours() * 60 + now.getMinutes();
    // Yesterday's plan day can still be running after midnight (minutes > 1440 there).
    const found = window.Stats.justFinished(dayOf(today), done, minutes) ||
      window.Stats.justFinished(dayOf(S.addDays(today, -1)), done, minutes + 1440);
    if (!found) return '';
    return '<div class="quick-tick"><span>Vừa xong <strong>' + esc(blockTitle(found)) + '</strong> (' + S.fmt(found.start) + '–' + S.fmt(found.end) + '): đã học xong?</span>' +
      '<button type="button" class="btn small" data-quick-tick="' + esc(found.id) + '">Đã xong ✓</button></div>';
  }

  function studyMinutes(day) {
    return day.blocks.filter(b => b.type === 'study').reduce((a, b) => a + b.end - b.start, 0);
  }

  function renderWeek() {
    const todayKey = S.dateKey(new Date());
    const days = weekOf(selected);
    const opts = { day: '2-digit', month: '2-digit' };
    $('week-range').textContent = days[0].date.toLocaleDateString('vi-VN', opts) + ' – ' +
      days[6].date.toLocaleDateString('vi-VN', Object.assign({ year: 'numeric' }, opts));
    $('week').innerHTML = days.map(d => {
      const cls = ['day-pill'];
      if (d.key === S.dateKey(selected)) cls.push('selected');
      if (d.key === todayKey) cls.push('today');
      if (d.beforeStart) cls.push('inactive');
      if (!d.isSchool) cls.push('rest-day');
      if (d.blocks.some(b => b.type === 'exam')) cls.push('exam-day');
      return '<button class="' + cls.join(' ') + '" data-date="' + d.key + '">' +
        '<span class="dow">' + WEEKDAY_SHORT[d.date.getDay()] + '</span>' +
        '<span class="dom">' + d.date.getDate() + '</span>' +
        '<span class="hrs">' + (d.beforeStart ? '—' : durationLabel(studyMinutes(d))) + '</span></button>';
    }).join('');
  }

  function renderTimeline() {
    const day = dayOf(selected);
    const now = new Date();
    $('day-title').textContent = WEEKDAY_FULL[day.date.getDay()] + ' ' + day.date.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit' });

    if (day.beforeStart) {
      $('day-summary').textContent = '';
      $('timeline').innerHTML = '<li class="empty">Lịch bắt đầu từ ' + esc(S.parseDate(settings.startDate).toLocaleDateString('vi-VN')) + '.</li>';
      return;
    }

    const studies = day.blocks.filter(b => b.type === 'study');
    const doneCount = studies.filter(b => done[b.id]).length;
    const kind = day.blocks.some(b => b.type === 'exam') ? 'Ngày thi' : day.isSchool ? 'Ngày đi học' : 'Ngày nghỉ · phục hồi';
    $('day-summary').textContent = kind + ' · học ' + durationLabel(studyMinutes(day)) +
      ' · xong ' + doneCount + '/' + studies.length +
      (day.unplaced.length ? ' · Không đủ chỗ cho: ' + day.unplaced.join(', ') : '');

    $('timeline').innerHTML = day.blocks.map(b => {
      const s = S.absTime(day.date, b.start);
      const e = S.absTime(day.date, b.end);
      const cls = ['row', 'type-' + b.type];
      if (now >= s && now < e) cls.push('current');
      if (now >= e) cls.push('past');
      if (done[b.id]) cls.push('done');
      const check = b.type === 'study'
        ? '<label class="check" title="Đánh dấu đã học xong"><input type="checkbox" data-id="' + esc(b.id) + '"' + (done[b.id] ? ' checked' : '') + '><span></span></label>'
        : '';
      // A session with a lesson plan opens that day's lesson. No free practice: study follows the plan.
      // A catch-up session (học bù) opens the lesson of the day it was moved from.
      const lessonDate = b.cram || b.catchUpFrom || day.key;
      const hasLesson = b.type === 'study' && !b.movedTo && lessonPlans[b.subjectId] && (b.cram || lessonPlans[b.subjectId].plan[lessonDate]);
      const practice = hasLesson
        ? '<button type="button" class="practice-btn" data-lesson="' + esc(b.subjectId) + '" data-date="' + esc(lessonDate) + '">Vào học</button>'
        : '';
      const movedNote = b.movedTo ? 'Đã dời sang tối ' + ddmm(S.parseDate(b.movedTo)) + ' · ' : '';
      return '<li class="' + cls.join(' ') + '" style="--c:' + blockColor(b) + '">' +
        '<time>' + S.fmt(b.start) + '<span>' + S.fmt(b.end) + '</span></time>' +
        '<i class="bar"></i>' +
        '<div class="body"><strong>' + blockEmoji(b, 'row-emo') + esc(blockTitle(b)) + practice + '</strong>' +
        '<span>' + esc(movedNote) + durationLabel(b.end - b.start) + (blockHint(b) ? ' · ' + esc(blockHint(b)) : '') + '</span></div>' +
        check + '</li>';
    }).join('');
  }

  function renderStats() {
    const days = weekOf(selected).filter(d => !d.beforeStart);
    let plannedAll = 0;
    let doneAll = 0;
    // Exam prep first: during an exam week it is what matters most.
    const prepRows = (settings.exams || []).map(ex => {
      let planned = 0;
      let finished = 0;
      days.forEach(d => d.blocks.forEach(b => {
        if (b.movedTo || !b.prep || !b.subjectId.startsWith('exam-' + ex.id + '-')) return;
        planned += b.end - b.start;
        if (done[b.id]) finished += b.end - b.start;
      }));
      const dUntil = S.daysUntil(ex.date, new Date());
      if (!planned) {
        // No prep this week, but an upcoming exam must stay visible with its prep days,
        // otherwise it looks as if the exam was deleted.
        if (dUntil === null || dUntil < 0) return '';
        const examDay = S.parseDate(ex.date);
        const prepDays = weekOf(S.addDays(examDay, -7)).concat(weekOf(examDay))
          .filter(d => d.blocks.some(b => b.prep && b.subjectId.startsWith('exam-' + ex.id + '-')))
          .map(d => ddmm(d.date));
        return '<div class="stat" style="--c:var(--c-exam)"><div class="stat-head"><strong>Thi ' + esc(ex.name) + ' · ' +
          esc(ddmm(examDay)) + '</strong>' +
          '<em class="exam' + (dUntil <= 14 ? ' soon' : '') + '">' + (dUntil === 0 ? 'Thi hôm nay' : 'Thi sau ' + dUntil + ' ngày') + '</em>' +
          '<span>' + (prepDays.length ? 'Ôn ngày ' + esc(prepDays.join(', ')) : '') + '</span></div></div>';
      }
      plannedAll += planned;
      doneAll += finished;
      return '<div class="stat" style="--c:var(--c-exam)"><div class="stat-head">' + window.UI.emo('pencil', 'sm') + '<strong>Ôn thi ' + esc(ex.name) + '</strong>' +
        (dUntil !== null && dUntil >= 0 ? '<em class="exam soon">' + (dUntil === 0 ? 'Thi hôm nay' : 'Thi sau ' + dUntil + ' ngày') + '</em>' : '') +
        '<span>' + durationLabel(finished) + ' / ' + durationLabel(planned) + '</span></div>' +
        '<div class="progress"><span style="width:' + Math.round(finished / planned * 100) + '%"></span></div></div>';
    }).join('');

    const rows = prepRows + settings.subjects.map(sub => {
      let planned = 0;
      let finished = 0;
      days.forEach(d => d.blocks.forEach(b => {
        if (b.type !== 'study' || b.movedTo || b.subjectId !== sub.id) return;
        planned += b.end - b.start;
        if (done[b.id]) finished += b.end - b.start;
      }));
      if (!planned && sub.continuous) return ''; // a paused video course has nothing to show this week
      plannedAll += planned;
      doneAll += finished;
      const pct = planned ? Math.round(finished / planned * 100) : 0;
      const dUntil = S.daysUntil(sub.exam, new Date());
      const exam = dUntil === null || dUntil < 0 ? '' :
        '<em class="exam' + (dUntil <= 14 ? ' soon' : '') + '">' + (dUntil === 0 ? 'Thi hôm nay' : 'Thi sau ' + dUntil + ' ngày') + '</em>';
      return '<div class="stat" style="--c:' + sub.color + '">' +
        '<div class="stat-head">' + subjectEmoji(sub.id) + '<strong>' + esc(sub.name) + '</strong>' + exam +
        '<span>' + durationLabel(finished) + ' / ' + durationLabel(planned) + '</span></div>' +
        '<div class="progress"><span style="width:' + pct + '%"></span></div></div>';
    }).join('');
    $('stats').innerHTML = days.length ? rows : '<p class="muted">Tuần này chưa có lịch.</p>';
    $('week-total').textContent = plannedAll ? Math.round(doneAll / plannedAll * 100) + '% tuần' : '';

    const day = dayOf(selected);
    const video = settings.subjects.filter(x => x.continuous && Number(x.quotaMin) > 0);
    const names = video.map(x => x.name).join(' / ');
    const videoText = !video.length ? '' : settings.alternateVideos && video.length > 1
      ? 'Ngày đi học luân phiên một khoá video (' + names + '), ngày nghỉ học cả hai. '
      : 'Học liền mỗi ngày: ' + video.map(x => x.name + ' ' + durationLabel(Number(x.quotaMin))).join(', ') + '. ';
    $('ratio-note').textContent = day.beforeStart ? '' : videoText +
      'Thời gian còn lại hôm nay (' + durationLabel(day.capacity) + ') chia đều cho các môn ôn bài, môn sắp thi được ưu tiên.';
  }

  // ---------- missed sessions -> confirm -> re-plan ----------
  let resolved = load(KEYS.resolved, {}); // { 'date:subjectId': 'done' | 'moved' | 'skipped' }
  let missedHidden = false;

  /*
   * A session is "missed" when its day has passed, it had a goal, none of that subject's
   * blocks that day were ticked, and the user has not answered about it yet.
   */
  function findMissed() {
    const today = S.midnight(new Date());
    const start = S.parseDate(settings.startDate) || today;
    const out = [];
    for (let i = MISSED_LOOKBACK_DAYS; i >= 1; i--) {
      const date = S.addDays(today, -i);
      if (date < start) continue;
      const day = dayOf(date);
      const bySubject = {};
      day.blocks.filter(b => b.type === 'study' && !b.prep && !b.movedTo && b.subjectId).forEach(b => {
        (bySubject[b.subjectId] = bySubject[b.subjectId] || []).push(b);
      });
      Object.keys(bySubject).forEach(subjectId => {
        const key = day.key + ':' + subjectId;
        const goal = goals[day.key] && goals[day.key][subjectId];
        if (!goal || resolved[key] || bySubject[subjectId].some(b => done[b.id])) return;
        if (window.Reflow.isPinned(goal) || /^Ngày thi/.test(goal)) return;
        out.push({ date: day.key, subjectId, key, blocks: bySubject[subjectId] });
      });
    }
    return out;
  }

  function renderMissed() {
    const el = $('missed-banner');
    const missed = missedHidden ? [] : findMissed();
    if (!missed.length) { el.hidden = true; return; }
    el.hidden = false;
    const names = missed.map(m => ((subjectOf(m.subjectId) || {}).name || m.subjectId) + ' ' + m.date.slice(8) + '/' + m.date.slice(5, 7));
    el.innerHTML = '<div><strong>' + missed.length + ' buổi học đã qua nhưng chưa tick xong:</strong> ' + esc(names.join(', ')) + '.' +
      '<br><span class="small">Nếu đã học thì đánh dấu xong. Nếu lỡ, app dời nội dung sang buổi kế tiếp và giữ nguyên lịch đề thử, ôn trước thi.</span></div>' +
      '<div class="foot-group"><button type="button" class="btn small" data-missed="done">Đã học rồi</button>' +
      '<button type="button" class="btn ghost small" data-missed="move">Dời sang buổi sau</button>' +
      '<button type="button" class="btn ghost small" data-missed="later">Để sau</button></div>';
  }

  function resolveMissed(action) {
    const missed = findMissed();
    const warnings = [];
    if (action === 'done') {
      missed.forEach(m => { m.blocks.forEach(b => { done[b.id] = Date.now(); }); resolved[m.key] = 'done'; });
      save(KEYS.done, done);
    } else if (action === 'move') {
      const today = S.dateKey(new Date());
      const bySubject = {};
      missed.forEach(m => (bySubject[m.subjectId] = bySubject[m.subjectId] || []).push(m.date));
      Object.keys(bySubject).forEach(subjectId => {
        const goalDates = Object.keys(goals).filter(d => goals[d] && goals[d][subjectId]).sort();
        const horizon = S.dateKey(S.addDays(S.parseDate(goalDates[goalDates.length - 1]), 1));
        const future = window.StudyFlowApp.sessionDates(subjectId, today, horizon);
        const subjectGoals = {};
        goalDates.forEach(d => { subjectGoals[d] = goals[d][subjectId]; });
        const r = window.Reflow.reflow({ goals: subjectGoals, missedDates: bySubject[subjectId], futureDates: future });
        future.forEach(d => { if (goals[d]) delete goals[d][subjectId]; });
        Object.keys(r.goals).forEach(d => { goals[d] = Object.assign({}, goals[d], { [subjectId]: r.goals[d] }); });
        // Keep the history readable: the missed day shows where its work went.
        r.cleared.forEach(d => { goals[d][subjectId] = '↪ Đã dời sang buổi sau: ' + goals[d][subjectId]; });
        const name = (subjectOf(subjectId) || {}).name || subjectId;
        r.warnings.forEach(w => warnings.push(name + ': ' + w));
      });
      missed.forEach(m => { resolved[m.key] = 'moved'; });
      save(KEYS.goals, goals);
    }
    save(KEYS.resolved, resolved);
    renderAll();
    if (action === 'move') showToast('Đã dời lịch', warnings.length ? warnings.join(' ') : 'Nội dung bị lỡ đã chuyển sang các buổi tiếp theo.');
    if (action === 'done') showToast('Đã đánh dấu xong', missed.length + ' buổi.');
  }

  // ---------- review stats + streak ----------
  function renderReview() {
    const card = $('review-card');
    const today = S.dateKey(new Date());
    const srs = load('sf.srs', {});
    const activity = load('sf.activity', {});
    const st = window.Stats.streak(window.Stats.activeDays(done, activity), today);
    const reviewsToday = (activity[today] && activity[today].reviews) || 0;
    $('streak').textContent = st.current
      ? st.current + ' ngày' + (st.activeToday ? '' : ' · học hôm nay để giữ chuỗi')
      : (st.best ? 'Kỷ lục ' + st.best + ' ngày' : '');
    $('streak').classList.toggle('on', Boolean(st.current));
    $('streak').title = 'Chuỗi hiện tại ' + st.current + ' ngày, kỷ lục ' + st.best + ' ngày. Hôm nay đã ôn ' + reviewsToday + ' thẻ/bài.';
    const packs = packInfo.packs.filter(p => p.cards.length || p.problems.length);
    if (!packs.length) { card.hidden = true; return; }
    card.hidden = false;
    // Words already learned = taught in a finished lesson section (the calendar's lessons) plus any
    // card answered in practice, so this list always agrees with the lessons ticked on the left.
    const lessons = load('sf.lessons', {});
    const learned = new Set(Object.keys(srs));
    Object.keys(lessonPlans).forEach(subjectId => {
      const plan = lessonPlans[subjectId].plan || {};
      Object.keys(plan).forEach(date => {
        if (date.startsWith('__') || date > today) return;
        const doneParts = ((lessons[date + ':' + subjectId] || {}).done) || {};
        (plan[date].parts || []).forEach((p, i) => { if (doneParts['p' + i] && p.cardIds) p.cardIds.forEach(id => learned.add(id)); });
      });
    });
    // One row per subject and deck: vocabulary and Kanji are separate decks.
    const bySubject = {};
    packs.forEach(p => {
      const items = p.cards.concat(p.problems);
      const kanji = items.filter(it => (it.tags || []).includes('Kanji'));
      const decks = kanji.length ? [['#vocab', 'Từ vựng', items.filter(it => !(it.tags || []).includes('Kanji'))], ['Kanji', 'Kanji', kanji]] : [['', '', items]];
      decks.forEach(([deck, label, list]) => {
        const key = p.subjectId + '|' + deck;
        const row = bySubject[key] || (bySubject[key] = { id: p.subjectId, deck, label, total: 0, learned: 0 });
        row.total += list.length;
        row.learned += list.filter(it => learned.has(it.id)).length;
      });
    });
    $('review-list').innerHTML = Object.keys(bySubject).map(key => {
      const r = bySubject[key];
      const id = r.id;
      const sub = subjectOf(id) || { name: id, color: 'var(--accent)' };
      const pct = r.total ? Math.round(r.learned / r.total * 100) : 0;
      return '<div class="stat" style="--c:' + esc(sub.color) + '">' +
        '<div class="stat-head">' + subjectEmoji(id) + '<strong>' + esc(sub.name) + (r.label ? ' · ' + esc(r.label) : '') + '</strong>' +
        '<span title="Đã học / tổng">' + r.learned + '/' + r.total + '</span>' +
        '</div>' +
        '<div class="progress"><span style="width:' + pct + '%"></span></div></div>';
    }).join('');
  }

  // ---------- weekly review (the Sunday "Tổng kết tuần" block) ----------
  function openWeekReview() {
    const days = weekOf(selected).filter(d => !d.beforeStart);
    const todayKey = S.dateKey(new Date());
    const activity = load('sf.activity', {});
    const sum = window.Stats.weekSummary({ days, done, activity, today: todayKey });
    const st = window.Stats.streak(window.Stats.activeDays(done, activity), todayKey);
    const srs = load('sf.srs', {});
    const items = packInfo.packs.flatMap(p => p.cards.concat(p.problems.map(x => ({ id: x.id, tags: x.tags, front: x.question, back: x.answer }))));
    const mistakes = window.SRS.mistakes(items, srs).slice(0, 8);
    const name = id => (subjectOf(id) || {}).name || (id.startsWith('exam-') ? 'Ôn thi' : id);
    const ids = Object.keys(sum.subjects).filter(id => !id.startsWith('exam-'));
    const range = days.length ? days[0].date.toLocaleDateString('vi-VN') + ' – ' + days[days.length - 1].date.toLocaleDateString('vi-VN') : '';

    $('week-review-body').innerHTML =
      '<p class="muted small">' + esc(range) + '</p>' +
      '<div class="kpis">' +
      '<div><strong>' + Math.round(sum.rate * 100) + '%</strong><span>buổi đã học</span></div>' +
      '<div><strong>' + sum.reviews + '</strong><span>thẻ/bài đã ôn</span></div>' +
      '<div><strong>' + st.current + '</strong><span>ngày liên tiếp (kỷ lục ' + st.best + ')</span></div></div>' +
      '<section><h3>Theo môn</h3>' + (ids.length ? ids.map(id => {
        const s = sum.subjects[id];
        const pct = s.planned ? Math.round(s.done / s.planned * 100) : 0;
        return '<div class="stat" style="--c:' + esc((subjectOf(id) || {}).color || 'var(--accent)') + '">' +
          '<div class="stat-head"><strong>' + esc(name(id)) + '</strong>' +
          (sum.behind.includes(id) ? '<em class="exam soon">đang chậm</em>' : '') +
          '<span>' + s.done + '/' + s.planned + ' buổi · ' + durationLabel(s.minutes) + '</span></div>' +
          '<div class="progress"><span style="width:' + pct + '%"></span></div></div>';
      }).join('') : '<p class="muted">Tuần này chưa có buổi nào tới hạn.</p>') + '</section>' +
      '<section><h3>Nhận xét</h3><p>' + esc(sum.behind.length
        ? 'Ưu tiên trước: ' + name(sum.behind[0]) + ' (' + sum.subjects[sum.behind[0]].done + '/' + sum.subjects[sum.behind[0]].planned + ' buổi).' +
          (sum.behind.length > 1 ? ' Cũng đang chậm: ' + sum.behind.slice(1).map(name).join(', ') + '.' : '') +
          ' Buổi nào lỡ thì dùng "Dời sang buổi sau" để không mất nội dung.'
        : sum.rate ? 'Bạn theo kịp lịch tất cả các môn. Giữ nhịp này tuần sau.' : 'Chưa có dữ liệu tuần này: tick ô mỗi buổi học xong để app theo dõi giúp bạn.') + '</p></section>' +
      (mistakes.length ? '<section><h3>Câu hay sai nhất</h3><ol class="mistakes">' + mistakes.map(it =>
        '<li><div><strong>' + esc(it.front) + '</strong><span class="muted"> → </span>' + esc(it.back) + '</div>' +
        '<span class="badge">sai ' + srs[it.id].wrong + ' lần</span></li>').join('') + '</ol>' +
        '<p class="muted small">Ôn lại trong cửa sổ Ôn tập → tab "Lỗi hay sai".</p></section>' : '');
    $('week-review').showModal();
  }

  function renderAll() {
    renderHeader();
    renderWarning();
    renderMissed();
    renderReview();
    renderNow();
    renderWeek();
    renderTimeline();
    renderStats();
  }

  // ---------- settings dialog ----------
  // One group at a time (left menu), most-used groups first. Field names are unchanged, so
  // readForm() still reads every group (hidden panes stay inside the same <form>).
  let settingsTab = 'day';
  function settingsFormHtml(autostart) {
    const s = settings;
    const field = (label, input, hint) => '<label class="sfield"><span class="sfield-label">' + label + '</span>' + input +
      (hint ? '<span class="sfield-hint">' + hint + '</span>' : '') + '</label>';
    const time = (name, label, value, hint) => field(label, '<input type="time" name="' + name + '" value="' + value + '">', hint);
    const num = (name, label, min, max, hint) => field(label, '<input type="number" name="' + name + '" min="' + min + '" max="' + max + '" value="' + s[name] + '">', hint);
    const toggle = (attrs, checked, title, desc) => '<label class="toggle-card"><input type="checkbox" ' + attrs + (checked ? ' checked' : '') + '>' +
      '<span class="track" aria-hidden="true"></span><span class="toggle-text"><strong>' + title + '</strong>' + (desc ? '<small>' + desc + '</small>' : '') + '</span></label>';
    const pill = (name, checked, text) => '<label class="pill-toggle"><input type="checkbox" name="' + name + '"' + (checked ? ' checked' : '') + '><span>' + text + '</span></label>';
    const pane = (key, title, lead, body) => '<section class="pane' + (settingsTab === key ? ' active' : '') + '" data-pane="' + key + '">' +
      '<h3>' + title + '</h3>' + (lead ? '<p class="pane-lead">' + lead + '</p>' : '') + body + '</section>';

    const days = DAY_ORDER.map(d =>
      '<label class="day-chip"><input type="checkbox" name="day" value="' + d + '"' + (s.schoolDays.includes(d) ? ' checked' : '') + '><span>' + WEEKDAY_SHORT[d] + '</span></label>'
    ).join('');
    const dayPane = pane('day', 'Lịch học hằng ngày', 'Giờ ở trường và khung tự học buổi tối. Mọi buổi học được xếp trong khung này.',
      '<div class="sgrid">' +
      field('Bắt đầu lịch từ ngày', '<input type="date" name="startDate" value="' + esc(s.startDate) + '">') +
      field('Học xong giáo án đến hết ngày', '<input type="date" name="studyUntil" value="' + esc(s.studyUntil || '') + '">', 'Để trống = học đến ngày thi') +
      '</div>' +
      '<div class="sblock"><span class="sfield-label">Ngày đi học ở trường</span><div class="day-chips">' + days + '</div>' +
      '<span class="sfield-hint">Ngày không chọn là ngày nghỉ, được xếp để phục hồi.</span></div>' +
      '<div class="sgrid">' + time('schoolStart', 'Vào học', s.schoolStart) + time('schoolEnd', 'Tan học', s.schoolEnd) + '</div>' +
      '<div class="sgrid">' + time('eveningStart', 'Tự học tối từ', s.eveningStart) +
      time('eveningEnd', 'Tự học đến', s.eveningEnd, 'Áp dụng cho tối ôn thi, hoặc khi tắt kéo dài') + '</div>' +
      '<div class="sgrid">' + num('morningPrepMin', 'Từ lúc dậy đến giờ vào học (phút)', 0, 240) + '</div>');

    const subjects = s.subjects.map((sub, i) =>
      '<div class="item-card sub-card">' +
      '<input type="color" class="swatch" name="sub-color-' + i + '" value="' + esc(sub.color) + '" aria-label="Màu môn">' +
      '<input type="text" class="item-name" name="sub-name-' + i + '" value="' + esc(sub.name) + '" aria-label="Tên môn" maxlength="40">' +
      field('Phút mỗi ngày', '<input type="number" name="sub-quota-' + i + '" min="0" max="480" step="15" value="' + sub.quotaMin + '">') +
      field('Ngày thi', '<input type="date" name="sub-exam-' + i + '" value="' + esc(sub.exam || '') + '">') +
      pill('sub-cont-' + i, sub.continuous, 'Học liền (khoá video)') +
      '<button type="button" class="icon-btn item-remove" data-remove="' + i + '" aria-label="Xoá môn ' + esc(sub.name) + '">×</button>' +
      '</div>'
    ).join('');
    const subjectPane = pane('subjects', 'Môn học',
      'Môn “học liền” được xếp nguyên một khối đúng số phút. Các môn còn lại chia thời gian theo số phút mỗi ngày; môn sắp thi (trong 14 ngày) được tự tăng giờ.',
      toggle('name="alternateVideos"', s.alternateVideos, 'Ngày đi học chỉ học một khoá video', 'Luân phiên từng ngày (ReactJS hôm nay, Backend hôm sau). Ngày nghỉ học cả hai.') +
      toggle('name="revisionQuota"', s.revisionMode !== 'fit', 'Mỗi môn ôn đủ số phút mỗi ngày', 'Buổi tối được kéo dài thêm nếu cần, thay vì cắt bớt giờ ôn.') +
      '<div class="item-list">' + subjects + '</div>' +
      '<button type="button" class="btn ghost add-btn" id="add-subject">+ Thêm môn</button>');

    const exams = (s.exams || []).map((ex, i) =>
      '<div class="item-card exam-card">' +
      '<input type="text" class="item-name" name="exam-name-' + i + '" value="' + esc(ex.name) + '" aria-label="Môn thi" maxlength="30">' +
      '<div class="pill-row">' + pill('exam-pe-' + i, (ex.parts || []).includes('PE'), 'PE · thi thực hành') +
      pill('exam-fe-' + i, (ex.parts || []).includes('FE'), 'FE · thi cuối kỳ') + '</div>' +
      '<div class="sgrid three">' +
      field('Ngày thi', '<input type="date" name="exam-date-' + i + '" value="' + esc(ex.date) + '">') +
      field('Bắt đầu', '<input type="time" name="exam-start-' + i + '" value="' + esc(ex.start) + '">') +
      field('Kết thúc', '<input type="time" name="exam-end-' + i + '" value="' + esc(ex.end) + '">') +
      '</div>' +
      '<button type="button" class="icon-btn item-remove" data-remove-exam="' + i + '" aria-label="Xoá kỳ thi ' + esc(ex.name) + '">×</button>' +
      '</div>'
    ).join('');
    const examPane = pane('exams', 'Kỳ thi',
      'App tự xếp lịch ôn thay vào giờ khoá video: PE luyện đề mỗi tối trong 7 ngày trước thi; FE học bài 2 ngày trước, ôn nhẹ ngày trước thi.',
      '<div class="item-list">' + (exams || '<p class="pane-empty">Chưa có kỳ thi nào.</p>') + '</div>' +
      '<button type="button" class="btn ghost add-btn" id="add-exam">+ Thêm kỳ thi</button>' +
      '<div class="sgrid">' +
      field('Luyện đề PE mỗi ngày (phút)', '<input type="number" name="peMin" min="30" max="240" step="15" value="' + (s.examPrep && s.examPrep.peMin || 120) + '">') +
      field('Học bài FE, 2 ngày trước thi (phút)', '<input type="number" name="feStudyMin" min="30" max="240" step="15" value="' + (s.examPrep && s.examPrep.feStudyMin || 120) + '">') +
      '</div>');

    const rhythmPane = pane('rhythm', 'Nhịp học và nhắc giờ', 'Độ dài một buổi tập trung và các khoảng nghỉ giữa các buổi.',
      '<div class="sgrid">' + num('focusMin', 'Mỗi buổi học (phút)', 15, 120) + num('shortBreakMin', 'Nghỉ ngắn (phút)', 3, 30) + '</div>' +
      '<div class="sgrid">' + num('longBreakMin', 'Nghỉ dài (phút)', 10, 60) + num('longBreakEvery', 'Nghỉ dài sau mỗi (buổi)', 2, 8) + '</div>' +
      '<div class="sgrid">' + num('remindBeforeMin', 'Nhắc trước (phút)', 1, 30) + num('videoBreakMin', 'Nghỉ sau buổi học liền (phút)', 5, 45) + '</div>');

    const restPane = pane('rest', 'Ngày nghỉ',
      'Ngày nghỉ dùng để phục hồi: dậy muộn hơn, ngủ sớm để đầu tuần tỉnh táo, vẫn học đủ các môn và có buổi ôn tổng hợp tuần.',
      '<div class="sgrid">' + time('restWake', 'Dậy lúc', s.restDay.wake) + time('restBed', 'Đi ngủ lúc', s.restDay.bed) + '</div>');

    const packsPane = bridge ? pane('packs', 'Gói ôn tập và AI', '',
      '<div class="sblock"><span class="sfield-label">Thư mục gói ôn tập</span><code class="path">' + esc(packInfo.dir || '') + '</code>' +
      '<ul class="pack-list">' + (packInfo.packs.length
        ? packInfo.packs.map(p => '<li><strong>' + esc(p.title) + '</strong><span>' + p.cards.length + ' thẻ' + (p.problems.length ? ' · ' + p.problems.length + ' bài tập' : '') + '</span></li>').join('')
        : '<li>Chưa có gói nào.</li>') + '</ul>' +
      '<div class="foot-group"><button type="button" class="btn ghost" id="choose-packs">Đổi thư mục</button><button type="button" class="btn ghost" id="open-packs">Mở thư mục</button></div></div>' +
      '<div class="sblock"><span class="sfield-label">AI (tuỳ chọn)</span>' +
      '<p class="pane-lead">Khi có API key của Anthropic, StudyFlow dùng Claude (' + esc(aiState.model || '') + ') để đọc tài liệu và tạo thẻ ôn. ' +
      'Tài liệu bạn chọn được gửi tới Anthropic; phí tính vào tài khoản của key. Key được mã hoá trên máy này.</p>' +
      (aiState.hasKey
        ? '<p><strong>Đã có key.</strong></p><div class="foot-group"><button type="button" class="btn ghost" id="ai-clear">Xoá key</button></div>'
        : '<div class="key-row"><input type="password" id="ai-key" autocomplete="off" spellcheck="false" placeholder="sk-ant-…" aria-label="API key">' +
          '<button type="button" class="btn" id="ai-save">Lưu key</button></div>' +
          '<span class="sfield-hint">Lấy key tại console.anthropic.com → API Keys. Không có key, mọi tính năng khác vẫn dùng bình thường.</span>') +
      '</div>') : '';

    const systemPane = bridge ? pane('system', 'Hệ thống', '',
      toggle('id="autostart"', autostart, 'Tự mở StudyFlow khi bật máy', 'Bấm × chỉ ẩn app xuống khay để vẫn nhắc giờ. Thoát hẳn: chuột phải icon dưới khay.')) : '';

    const tabs = [['day', '◷', 'Lịch học'], ['subjects', '▤', 'Môn học'], ['exams', '✎', 'Kỳ thi'], ['rhythm', '♪', 'Nhịp học'], ['rest', '☾', 'Ngày nghỉ']]
      .concat(bridge ? [['packs', '▣', 'Gói ôn & AI'], ['system', '⚙', 'Hệ thống']] : []);
    if (!tabs.some(t => t[0] === settingsTab)) settingsTab = 'day';
    return '<div class="set-layout"><nav class="set-nav" aria-label="Nhóm cài đặt">' +
      tabs.map(([k, icon, label]) => '<button type="button" class="set-tab' + (k === settingsTab ? ' active' : '') + '" data-set-tab="' + k + '"' +
        (k === settingsTab ? ' aria-current="true"' : '') + '><span class="set-ico" aria-hidden="true">' + icon + '</span>' + label + '</button>').join('') +
      '</nav><div class="set-panes">' + dayPane + subjectPane + examPane + rhythmPane + restPane + packsPane + systemPane + '</div></div>';
  }

  function readForm(form) {
    const fd = new FormData(form);
    const next = JSON.parse(JSON.stringify(settings));
    next.startDate = fd.get('startDate') || next.startDate;
    next.studyUntil = fd.get('studyUntil') || '';
    next.schoolDays = fd.getAll('day').map(Number);
    ['schoolStart', 'schoolEnd', 'eveningStart', 'eveningEnd'].forEach(k => {
      const v = fd.get(k);
      if (v) next[k] = v;
    });
    if (S.toMin(next.schoolEnd) <= S.toMin(next.schoolStart)) {
      next.schoolStart = settings.schoolStart;
      next.schoolEnd = settings.schoolEnd;
    }
    if (fd.get('restWake')) next.restDay.wake = fd.get('restWake');
    if (fd.get('restBed')) next.restDay.bed = fd.get('restBed');
    const num = (k, lo, hi) => {
      const v = Number(fd.get(k));
      if (Number.isFinite(v) && v >= lo && v <= hi) next[k] = Math.round(v);
    };
    num('morningPrepMin', 0, 240);
    num('focusMin', 15, 120);
    num('shortBreakMin', 3, 30);
    num('longBreakMin', 10, 60);
    num('longBreakEvery', 2, 8);
    num('remindBeforeMin', 1, 30);
    num('videoBreakMin', 5, 45);
    next.alternateVideos = fd.get('alternateVideos') === 'on';
    next.revisionMode = fd.get('revisionQuota') === 'on' ? 'quota' : 'fit';
    next.examPrep = Object.assign({}, S.DEFAULTS.examPrep, next.examPrep);
    ['peMin', 'feStudyMin'].forEach(k => {
      const v = Number(fd.get(k));
      if (Number.isFinite(v) && v >= 30 && v <= 240) next.examPrep[k] = Math.round(v);
    });
    next.exams = (next.exams || []).map((ex, i) => {
      const parts = [];
      if (fd.get('exam-pe-' + i) === 'on') parts.push('PE');
      if (fd.get('exam-fe-' + i) === 'on') parts.push('FE');
      return Object.assign({}, ex, {
        name: String(fd.get('exam-name-' + i) || '').trim() || ex.name,
        parts,
        date: fd.get('exam-date-' + i) || ex.date,
        start: fd.get('exam-start-' + i) || ex.start,
        end: fd.get('exam-end-' + i) || ex.end,
      });
    });
    next.subjects = next.subjects.map((sub, i) => {
      const quota = Number(fd.get('sub-quota-' + i));
      return Object.assign({}, sub, {
        name: String(fd.get('sub-name-' + i) || '').trim() || sub.name,
        quotaMin: Number.isFinite(quota) && quota >= 0 ? quota : sub.quotaMin,
        exam: fd.get('sub-exam-' + i) || '',
        continuous: fd.get('sub-cont-' + i) === 'on',
        color: fd.get('sub-color-' + i) || sub.color,
      });
    });
    return next;
  }

  function applySettings(next) {
    settings = withDefaults(next);
    save(KEYS.settings, settings);
    weekCache.clear();
    renderAll();
  }

  async function openSettings() {
    await rerenderForm();
    $('settings').showModal();
  }
  async function rerenderForm() {
    const autostart = bridge ? await bridge.getAutostart() : false;
    if (bridge) aiState = await bridge.aiStatus();
    $('settings-form').innerHTML = settingsFormHtml(autostart);
  }

  // ---------- backup ----------
  function exportBackup() {
    const data = { app: 'StudyFlow', exportedAt: new Date().toISOString(), settings, done, goals };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'studyflow-backup-' + S.dateKey(new Date()) + '.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  function importBackup(file) {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const data = JSON.parse(reader.result);
        if (data.app !== 'StudyFlow') throw new Error('not a StudyFlow file');
        // A study plan file only adds goals; it never touches settings or progress.
        if (data.kind === 'goals' && data.goals && typeof data.goals === 'object') {
          const days = Object.keys(data.goals);
          days.forEach(day => { goals[day] = Object.assign({}, goals[day], data.goals[day]); });
          save(KEYS.goals, goals);
          renderAll();
          showToast('Đã nạp kế hoạch học', days.length + ' ngày có mục tiêu.');
          return;
        }
        if (!data.settings) throw new Error('not a StudyFlow backup');
        if (!confirm('Thay toàn bộ cài đặt và tiến độ hiện tại bằng bản sao lưu này?')) return;
        done = data.done && typeof data.done === 'object' ? data.done : {};
        save(KEYS.done, done);
        if (data.goals && typeof data.goals === 'object') { goals = data.goals; save(KEYS.goals, goals); }
        applySettings(data.settings);
        rerenderForm();
        showToast('Đã khôi phục', 'Cài đặt và tiến độ đã được nạp lại.');
      } catch (e) {
        showToast('Không đọc được file', 'File này không phải bản sao lưu của StudyFlow.');
      }
    };
    reader.readAsText(file);
  }

  // ---------- events ----------
  function bindEvents() {
    $('btn-settings').addEventListener('click', openSettings);
    const themeIcon = () => { $('btn-theme').innerHTML = window.UI.emo(document.documentElement.dataset.theme === 'dark' ? 'sunrise' : 'moon'); };
    themeIcon();
    $('btn-theme').addEventListener('click', () => { window.UI.toggleTheme(); themeIcon(); });
    $('btn-close').addEventListener('click', () => $('settings').close());
    $('btn-test').addEventListener('click', () => { unlockAudio(); notify('Thử nhắc giờ', 'Nếu thấy thông báo này thì nhắc giờ đang hoạt động.'); });
    $('btn-reset').addEventListener('click', () => {
      if (!confirm('Khôi phục toàn bộ cài đặt về mặc định? Tiến độ đã tick vẫn được giữ.')) return;
      applySettings(S.cloneDefaults());
      rerenderForm();
    });
    $('btn-export').addEventListener('click', exportBackup);
    $('btn-import').addEventListener('click', () => $('import-file').click());
    $('import-file').addEventListener('change', e => {
      if (e.target.files[0]) importBackup(e.target.files[0]);
      e.target.value = '';
    });

    const form = $('settings-form');
    form.addEventListener('submit', e => e.preventDefault());
    form.addEventListener('change', async e => {
      if (e.target.id === 'autostart') {
        const on = await bridge.setAutostart(e.target.checked);
        e.target.checked = on;
        return;
      }
      applySettings(readForm(form));
    });
    form.addEventListener('click', e => {
      const removeBtn = e.target.closest('[data-remove]');
      if (removeBtn) {
        const next = readForm(form);
        const removed = next.subjects.splice(Number(removeBtn.dataset.remove), 1)[0];
        if (!confirm('Xoá môn ' + removed.name + ' khỏi lịch?')) return;
        applySettings(next);
        rerenderForm();
      }
      const removeExam = e.target.closest('[data-remove-exam]');
      if (removeExam) {
        const next = readForm(form);
        const removed = next.exams.splice(Number(removeExam.dataset.removeExam), 1)[0];
        if (!confirm('Xoá kỳ thi ' + removed.name + '? Lịch ôn của nó cũng sẽ bị xoá.')) return;
        applySettings(next);
        rerenderForm();
      }
      if (e.target.id === 'add-exam') {
        const next = readForm(form);
        next.exams.push({ id: 'ex-' + Date.now(), name: 'Môn thi', parts: ['FE'], date: S.dateKey(S.addDays(new Date(), 7)), start: '07:30', end: '09:00' });
        applySettings(next);
        rerenderForm();
      }
      if (e.target.id === 'add-subject') {
        const next = readForm(form);
        next.subjects.push({ id: 'sub-' + Date.now(), name: 'Môn mới', note: 'Tự học', quotaMin: 30, continuous: false, exam: '', color: '#6b7a8f' });
        applySettings(next);
        rerenderForm();
      }
    });

    $('btn-notify').addEventListener('click', () => {
      unlockAudio();
      Notification.requestPermission().then(renderHeader);
    });

    $('week').addEventListener('click', e => {
      const pill = e.target.closest('[data-date]');
      if (!pill) return;
      selected = S.parseDate(pill.dataset.date);
      renderWeek();
      renderTimeline();
      renderStats();
    });
    $('prev-week').addEventListener('click', () => { selected = S.addDays(selected, -7); renderAll(); });
    $('next-week').addEventListener('click', () => { selected = S.addDays(selected, 7); renderAll(); });
    $('go-today').addEventListener('click', () => { selected = clampToStart(S.midnight(new Date())); renderAll(); });

    $('now').addEventListener('click', e => {
      const tick = e.target.closest('[data-quick-tick]');
      if (tick) {
        done[tick.dataset.quickTick] = Date.now();
        save(KEYS.done, done);
        renderAll();
        showToast('Đã đánh dấu xong', 'Tiếp tục giữ chuỗi ngày học nhé.');
      }
      if (e.target.closest('[data-week-review]')) openWeekReview();
    });
    $('btn-week-review').addEventListener('click', openWeekReview);
    $('week-review-close').addEventListener('click', () => $('week-review').close());

    $('review-list').addEventListener('click', e => {
      const btn = e.target.closest('[data-practice]');
      if (btn && bridge) bridge.openPractice(btn.dataset.practice, btn.dataset.tag || '');
    });
    // The practice window shares this storage: refresh stats the moment a card is answered there.
    window.SFStorage.onChange(key => {
      if (key === 'sf.srs' || key === 'sf.activity' || key === 'sf.lessons') renderReview();
      // A lesson window that finishes its test ticks the session: show it here at once.
      if (key === KEYS.done) { done = load(KEYS.done, {}); renderAll(); }
    });

    $('missed-banner').addEventListener('click', e => {
      const btn = e.target.closest('[data-missed]');
      if (!btn) return;
      if (btn.dataset.missed === 'later') { missedHidden = true; renderMissed(); return; }
      resolveMissed(btn.dataset.missed);
    });

    $('timeline').addEventListener('click', e => {
      const btn = e.target.closest('[data-practice]');
      const lessonBtn = e.target.closest('[data-lesson]');
      if (lessonBtn && bridge) { e.stopPropagation(); bridge.openLesson(lessonBtn.dataset.lesson, lessonBtn.dataset.date); return; }
      if (btn && bridge) bridge.openPractice(btn.dataset.practice, btn.dataset.tag);
    });
    $('settings-form').addEventListener('click', e => {
      const tab = e.target.closest('[data-set-tab]');
      if (!tab) return;
      settingsTab = tab.dataset.setTab;
      document.querySelectorAll('#settings-form .set-tab').forEach(b => {
        const on = b === tab;
        b.classList.toggle('active', on);
        if (on) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current');
      });
      document.querySelectorAll('#settings-form .pane').forEach(x => x.classList.toggle('active', x.dataset.pane === settingsTab));
    });
    $('settings-form').addEventListener('click', async e => {
      if (!bridge) return;
      if (e.target.id === 'choose-packs') { await bridge.choosePacksDir(); await refreshPacks(); rerenderForm(); }
      if (e.target.id === 'open-packs') bridge.openPacksDir();
      if (e.target.id === 'ai-save') {
        const r = await bridge.aiSetKey($('ai-key').value);
        showToast(r.ok ? 'Đã lưu API key' : 'Chưa lưu được key', r.ok ? 'Key đã được mã hoá trên máy này.' : r.error);
        if (r.ok) rerenderForm();
      }
      if (e.target.id === 'ai-clear') { await bridge.aiClearKey(); rerenderForm(); }
    });

    $('timeline').addEventListener('change', e => {
      const id = e.target.dataset.id;
      if (!id) return;
      if (e.target.checked) { done[id] = Date.now(); window.UI.celebrate(); }
      else delete done[id];
      save(KEYS.done, done);
      renderTimeline();
      renderStats();
    });
  }

  // ---------- main loop ----------
  let lastMinute = -1;
  let lastDayKey = S.dateKey(new Date());
  function tick() {
    const now = new Date();
    renderNow();
    checkReminders(now);
    if (now.getMinutes() !== lastMinute) {
      lastMinute = now.getMinutes();
      // The app may stay open for days in the tray: follow the calendar when the date changes.
      const key = S.dateKey(now);
      if (key !== lastDayKey) {
        const wasViewingToday = S.dateKey(selected) === lastDayKey;
        lastDayKey = key;
        if (wasViewingToday) selected = clampToStart(S.midnight(now));
        renderAll();
      } else {
        renderTimeline();
        renderHeader();
      }
    }
  }

  // Small surface for the plan wizard (plan-wizard.js), so it never touches app internals directly.
  window.StudyFlowApp = {
    settings: () => settings,
    // Dates in [from, to) on which this subject has a study session in the calendar.
    sessionDates(subjectId, fromKey, toKey) {
      const out = [];
      for (let d = S.parseDate(fromKey); S.dateKey(d) < toKey; d = S.addDays(d, 1)) {
        const day = dayOf(d);
        if (day.blocks.some(b => b.type === 'study' && !b.prep && b.subjectId === subjectId)) out.push(day.key);
      }
      return out;
    },
    // Replace this subject's goals in [fromKey, toKey) with the new plan; other subjects untouched.
    applyGoals(subjectId, fromKey, toKey, newGoals) {
      Object.keys(goals).forEach(d => {
        if (d >= fromKey && d < toKey && goals[d]) delete goals[d][subjectId];
      });
      Object.keys(newGoals).forEach(d => { goals[d] = Object.assign({}, goals[d], { [subjectId]: newGoals[d] }); });
      save(KEYS.goals, goals);
      renderAll();
    },
    refreshPacks: () => refreshPacks(),
    toast: (title, body) => showToast(title, body),
  };

  // Same computation as the lesson window: curriculum + this subject's session dates up to its exam.
  function buildLessonPlans() {
    lessonPlans = {};
    (packInfo.curricula || []).forEach(c => {
      const cards = packInfo.packs.filter(p => p.subjectId === c.subjectId).flatMap(p => p.cards);
      const titleOf = id => { const it = c.items.find(i => i.id === id); return it ? it.title || id : id; };
      let dates = [];
      if (c.type !== 'pe') {
        const sub = settings.subjects.find(s => s.id === c.subjectId);
        const start = S.parseDate(settings.startDate) || S.midnight(new Date());
        const end = window.LessonPlan.endKey((sub && sub.exam) || c.examDate || S.dateKey(S.addDays(start, 28)), settings.studyUntil);
        dates = window.StudyFlowApp.sessionDates(c.subjectId, S.dateKey(start), end);
      }
      const plan = window.LessonPlan.build({ curriculum: c, cards, dates, lightDays: (settings.exams || []).map(e => e.date) });
      lessonPlans[c.subjectId] = { plan, titleOf };
    });
  }

  async function refreshPacks() {
    if (!bridge) return;
    try {
      packInfo = await bridge.listPacks();
      packSubjects = new Set(packInfo.packs.map(p => p.subjectId));
      buildLessonPlans();
      renderTimeline();
      renderReview();
    } catch (e) { /* packs are optional */ }
  }

  bindEvents();
  renderAll();
  refreshPacks();
  window.addEventListener('focus', refreshPacks); // a pack added in Explorer shows up when you come back
  if (bridge) bridge.appInfo().then(info => { $('app-version').textContent = 'StudyFlow v' + info.version; });
  else $('app-version').textContent = 'StudyFlow (chế độ trình duyệt)';
  tick();
  setInterval(tick, 1000);
})();
