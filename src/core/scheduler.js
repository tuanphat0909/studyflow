/*
 * StudyFlow scheduler — pure planning logic, no DOM, no Electron.
 *
 * Input: a date + settings. Output: the list of time blocks for that day.
 * Times are "minutes from the plan day's midnight"; values above 1440 mean
 * the block runs past midnight (1560 = 02:00 the next morning), so a
 * late-night study window stays ONE continuous evening instead of two days.
 *
 * Loaded two ways: as a <script> in the renderer (sets window.Scheduler)
 * and via require() in Node tests (module.exports).
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Scheduler = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  const MIN_SESSION = 25;          // a slot shorter than this is not worth starting
  const URGENT_WINDOW_DAYS = 14;   // exams closer than this get extra time
  const MAX_URGENCY = 2;           // on exam day a subject gets up to 2x its quota
  const DAY_MS = 86400000;

  /*
   * Rest-day template. The reasoning behind each piece:
   * - Wake 08:00: school nights already give 7h, so there is no sleep debt to repay;
   *   waking much later than on weekdays shifts the body clock and makes Monday 06:30 hurt.
   *   The first 90 minutes are deliberately slow (breakfast, a walk): that is the rest.
   * - Video courses go in the morning/early afternoon while attention is fresh.
   * - School subjects get a weekly consolidation in the evening: retrieval practice
   *   (testing yourself) on the whole week is what moves material into long-term memory.
   * - A short weekly review + look at next week's plan closes the loop.
   * - Bed at 23:30 gives 7h before Monday's 06:30 wake-up: the day exists to recover.
   */
  const REST_DAY_TEMPLATE = [
    { kind: 'rest', start: '08:00', end: '09:30', label: 'Dậy · ăn sáng · đi dạo, thong thả' },
    { kind: 'study', start: '09:30', end: '11:30' },
    { kind: 'rest', start: '11:30', end: '13:30', label: 'Ăn trưa · ngủ trưa tối đa 20 phút' },
    { kind: 'study', start: '13:30', end: '17:30' },
    { kind: 'rest', start: '17:30', end: '19:30', label: 'Vận động · ăn tối · tự do' },
    { kind: 'study', start: '19:30', end: '21:30', hint: 'Ôn tổng hợp tuần: tự kiểm tra, không đọc lại' },
    { kind: 'review', start: '21:30', end: '22:00', label: 'Tổng kết tuần · xem lịch tuần sau' },
    { kind: 'rest', start: '22:00', end: '23:30', label: 'Thư giãn, hạn chế màn hình' },
  ];

  const DEFAULTS = {
    version: 5,
    startDate: '2026-11-30',
    schoolDays: [1, 2, 3, 4, 5, 6],
    schoolStart: '07:30',
    schoolEnd: '17:30',
    eveningStart: '19:00',
    eveningEnd: '23:30',
    morningPrepMin: 60,
    // School days take ONE video course, rotating day by day; rest days take all of them.
    alternateVideos: true,
    /*
     * 'quota': on school days every revision subject gets one full session of its
     *          quotaMin (exam-prep days included), and the evening runs as late as needed.
     * 'fit':   everything is squeezed into eveningStart..eveningEnd.
     * Exam days themselves always use the light rest-day evening.
     */
    revisionMode: 'quota',
    restDay: { wake: '08:00', bed: '23:30', segments: REST_DAY_TEMPLATE },
    focusMin: 50,
    shortBreakMin: 10,
    longBreakMin: 25,
    longBreakEvery: 3,
    videoBreakMin: 15,
    remindBeforeMin: 5,
    /*
     * Exams: { id, name, parts: ['PE', 'FE'], date: 'YYYY-MM-DD', start: 'HH:MM', end: 'HH:MM' }.
     * Prep blocks are generated from them (see prepFor) and replace the day's video course.
     */
    exams: [],
    examPrep: { peDays: 7, peMin: 120, feStudyMin: 120, feLightMin: 60, peLightMin: 60 },
    subjects: [
      { id: 'react', name: 'ReactJS', note: 'Khoá video', quotaMin: 120, continuous: true, exam: '', color: '#2f86c9' },
      { id: 'backend', name: 'Backend', note: 'Khoá video', quotaMin: 120, continuous: true, exam: '', color: '#c9961a' },
      { id: 'jpd113', name: 'JPD113', note: 'Ôn bài ở trường', quotaMin: 60, continuous: false, exam: '', color: '#cc5577' },
      { id: 'jpd123', name: 'JPD123', note: 'Ôn bài ở trường', quotaMin: 60, continuous: false, exam: '', color: '#8a5cd6' },
      { id: 'mae101', name: 'MAE101', note: 'Ôn bài ở trường', quotaMin: 60, continuous: false, exam: '', color: '#1f9b74' },
    ],
  };

  // ---------- time helpers ----------
  function toMin(hhmm) {
    const [h, m] = String(hhmm || '0:0').split(':').map(Number);
    return (h || 0) * 60 + (m || 0);
  }
  function fmt(min) {
    const m = ((Math.round(min) % 1440) + 1440) % 1440;
    return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
  }
  function midnight(d) { return new Date(d.getFullYear(), d.getMonth(), d.getDate()); }
  function addDays(d, n) { return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n); }
  function startOfWeek(d) {
    const day = d.getDay(); // 0 = Sunday
    return addDays(midnight(d), day === 0 ? -6 : 1 - day);
  }
  function dateKey(d) {
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function parseDate(str) {
    if (!str) return null;
    const [y, m, d] = str.split('-').map(Number);
    return new Date(y, m - 1, d);
  }
  function absTime(date, min) {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, min);
  }
  function daysUntil(dateStr, from) {
    const target = parseDate(dateStr);
    if (!target) return null;
    return Math.round((target - midnight(from)) / DAY_MS);
  }

  // ---------- derived settings ----------
  function isSchoolDay(date, s) { return s.schoolDays.includes(date.getDay()); }

  // An end time earlier than the start (02:00 after 19:00) means "after midnight".
  function eveningEndAbs(s) {
    const start = toMin(s.eveningStart);
    let end = toMin(s.eveningEnd);
    if (end <= start) end += 1440;
    return end;
  }
  function restBedAbs(s) {
    let bed = toMin(s.restDay.bed);
    if (bed < 12 * 60) bed += 1440; // a bedtime like 00:30 belongs to the same evening
    return bed;
  }
  function examsOn(date, s) {
    const key = dateKey(date);
    return (s.exams || []).filter(ex => ex.date === key && ex.start && ex.end)
      .sort((a, b) => toMin(a.start) - toMin(b.start));
  }
  // On an exam day you must be up early enough to get there, even on a rest day.
  function wakeOn(date, s) {
    const normal = isSchoolDay(date, s) ? toMin(s.schoolStart) - s.morningPrepMin : toMin(s.restDay.wake);
    const exams = examsOn(date, s);
    return exams.length ? Math.min(normal, toMin(exams[0].start) - s.morningPrepMin) : normal;
  }
  function bedOn(date, s) {
    return isSchoolDay(date, s) ? schoolEveningEnd(date, s) : restBedAbs(s);
  }
  // Minutes of sleep on the night after `date`.
  function sleepAfter(date, s) {
    return 1440 + wakeOn(addDays(date, 1), s) - bedOn(date, s);
  }
  // Shortest night of a typical week: what the warning banner reports.
  function shortestSleep(s) {
    const monday = startOfWeek(new Date());
    let min = Infinity;
    for (let i = 0; i < 7; i++) min = Math.min(min, sleepAfter(addDays(monday, i), s));
    return min;
  }

  // 1.0 normally, rising linearly to MAX_URGENCY on the day of the exam.
  function urgency(subject, date) {
    const d = daysUntil(subject.exam, date);
    if (d === null || d < 0 || d > URGENT_WINDOW_DAYS) return 1;
    return 1 + (MAX_URGENCY - 1) * (URGENT_WINDOW_DAYS - d) / URGENT_WINDOW_DAYS;
  }

  // ---------- layout: where study slots and breaks go ----------
  /*
   * `pending` lists "continuous" subjects (video courses) not yet placed today.
   * They cannot be split, so each takes one block of its full quota, placed
   * first in the first window long enough for it. Whatever time is left in
   * the window is filled with normal focus/break sessions.
   */
  function fillWindow(blocks, start, end, s, pending, hint, fixedLength) {
    const groupSize = s.subjects.filter(x => !x.continuous && Number(x.quotaMin) > 0).length;
    let cursor = start;
    for (let i = 0; i < pending.length;) {
      const sub = pending[i];
      const len = Number(sub.quotaMin);
      if (end - cursor < len) { i++; continue; }
      const block = { type: 'study', continuous: true, subjectId: sub.id, start: cursor, end: cursor + len };
      if (sub.prep) Object.assign(block, { prep: true, title: sub.name, hint: sub.hint });
      blocks.push(block);
      cursor += len;
      pending.splice(i, 1);
      if (end - (cursor + s.videoBreakMin) >= MIN_SESSION) {
        blocks.push({ type: 'break', long: true, start: cursor, end: cursor + s.videoBreakMin });
        cursor += s.videoBreakMin;
      }
    }

    const plan = fixedLength ? fixedSessions(end - cursor, s, fixedLength) : planSessions(end - cursor, s, groupSize);
    for (let i = 0; i < plan.count; i++) {
      const block = { type: 'study', start: cursor, end: cursor + plan.length };
      if (hint) block.hint = hint;
      blocks.push(block);
      cursor += plan.length;
      if (i < plan.breaks.length) {
        const brk = plan.breaks[i];
        blocks.push({ type: 'break', long: brk.long, start: cursor, end: cursor + brk.min });
        cursor += brk.min;
      }
    }
  }

  /*
   * Decide HOW MANY sessions fit first, then give them all the same length.
   * Filling greedily with full-length sessions leaves a short leftover at the
   * end (50 + 50 + 30), so whichever subject lands last is always short-changed.
   * Equal lengths (43 + 43 + 43) keep every subject's evening the same.
   */
  // Sessions of an exact length with short breaks between ('quota' revision mode).
  function fixedSessions(available, s, length) {
    const count = Math.max(0, Math.floor((available + s.shortBreakMin) / (length + s.shortBreakMin)));
    const breaks = [];
    for (let i = 1; i < count; i++) breaks.push({ long: false, min: s.shortBreakMin });
    return { count, length, breaks };
  }

  function breaksFor(count, s) {
    const list = [];
    for (let i = 1; i < count; i++) {
      const long = i % s.longBreakEvery === 0;
      list.push({ long, min: long ? s.longBreakMin : s.shortBreakMin });
    }
    return list;
  }
  function lengthFor(available, count, s) {
    const breakTotal = breaksFor(count, s).reduce((a, b) => a + b.min, 0);
    return Math.floor((available - breakTotal) / count);
  }

  /*
   * `groupSize` is the number of revision subjects sharing these slots. With 3
   * subjects, 4 slots means one subject always gets an extra one; so when it
   * keeps every session at least MIN_SESSION long, the count is rounded up to
   * a multiple of the group (4 -> 6). Each subject then gets the same number
   * of sessions, spread across the day, which also spaces out its revision.
   */
  function planSessions(available, s, groupSize) {
    let used = 0;
    let count = 0;
    while (available - used >= MIN_SESSION) {
      used += Math.min(s.focusMin, available - used);
      count++;
      const long = count % s.longBreakEvery === 0;
      const min = long ? s.longBreakMin : s.shortBreakMin;
      if (available - (used + min) < MIN_SESSION) break; // no room for another session after the break
      used += min;
    }
    if (count && groupSize > 1 && count % groupSize !== 0) {
      const rounded = Math.ceil(count / groupSize) * groupSize;
      if (lengthFor(available, rounded, s) >= MIN_SESSION) count = rounded;
    }
    const length = count ? Math.min(s.focusMin, lengthFor(available, count, s)) : 0;
    return { count, length, breaks: breaksFor(count, s) };
  }

  function schoolDayLayout(date, s, pending) {
    const blocks = [];
    const ss = toMin(s.schoolStart);
    const se = toMin(s.schoolEnd);
    const eveStart = toMin(s.eveningStart);
    blocks.push({ type: 'school', start: ss, end: se });
    if (eveStart > se) blocks.push({ type: 'rest', label: 'Về nhà · ăn tối · tắm', start: se, end: eveStart });
    const fixed = extendsEvening(date, s) ? revisionLength(s) : 0;
    fillWindow(blocks, Math.max(eveStart, se), schoolEveningEnd(date, s), s, pending, undefined, fixed);
    return blocks;
  }

  function revisionSubjects(s) { return s.subjects.filter(x => !x.continuous && Number(x.quotaMin) > 0); }
  function revisionLength(s) {
    const subs = revisionSubjects(s);
    return subs.length ? Math.round(subs.reduce((a, x) => a + Number(x.quotaMin), 0) / subs.length) : 0;
  }
  function extendsEvening(date, s) {
    return s.revisionMode !== 'fit' && isSchoolDay(date, s) && !examsOn(date, s).length;
  }
  /*
   * When the evening of `date` ends. In 'quota' mode on an ordinary school day it is
   * computed from what must fit: the video block(s) and their breaks, then one
   * full session per revision subject with short breaks between them.
   */
  function schoolEveningEnd(date, s) {
    if (!extendsEvening(date, s)) return eveningEndAbs(s);
    const prep = prepFor(date, s);
    const videos = prep.length ? prep : videosFor(date, s);
    const n = revisionSubjects(s).length;
    const items = videos.length + n;
    let end = toMin(s.eveningStart);
    videos.forEach((v, i) => {
      end += Number(v.quotaMin);
      if (i < items - 1) end += s.videoBreakMin;
    });
    end += n * revisionLength(s) + Math.max(0, n - 1) * s.shortBreakMin;
    return end;
  }

  function restDayLayout(s, pending) {
    const blocks = [];
    const wake = toMin(s.restDay.wake);
    const bed = restBedAbs(s);
    for (const seg of s.restDay.segments) {
      // Clamp the template to the chosen wake/bed times so changing them never overlaps sleep.
      const start = Math.max(toMin(seg.start), wake);
      const end = Math.min(toMin(seg.end), bed);
      if (end <= start) continue;
      if (seg.kind === 'study') fillWindow(blocks, start, end, s, pending, seg.hint);
      else blocks.push({ type: seg.kind, label: seg.label, start, end });
    }
    return blocks;
  }

  /*
   * How many school days come before `date`, counted from the plan's start.
   * Rotating by this index (not by weekday) keeps the alternation strict even
   * when the number of school days per week is odd or changes.
   */
  function schoolDayIndex(date, s) {
    let day = parseDate(s.startDate) || new Date(2026, 0, 5);
    let count = 0;
    while (day < date) {
      if (isSchoolDay(day, s)) count++;
      day = addDays(day, 1);
    }
    return count;
  }

  function videosFor(date, s) {
    const all = s.subjects.filter(x => x.continuous && Number(x.quotaMin) > 0);
    if (!s.alternateVideos || !isSchoolDay(date, s) || all.length < 2) return all;
    return [all[schoolDayIndex(date, s) % all.length]];
  }

  /*
   * Exam preparation for `date`, as continuous pseudo-subjects. Rules:
   * - FE: two days before = study the material; the day before = light review only
   *   (re-reading mistakes, nothing new), so the brain is not overloaded on exam eve.
   * - PE: one full timed practice exam per day, for up to `peDays` days; when FE prep
   *   takes the last two days, the eve keeps a short PE run so the hands stay warm.
   * Exams have deadlines and video courses do not, so prep replaces the video slot.
   */
  function prepFor(date, s) {
    const p = Object.assign({}, DEFAULTS.examPrep, s.examPrep);
    const out = [];
    for (const ex of s.exams || []) {
      const d = daysUntil(ex.date, date);
      if (d === null || d < 1) continue;
      const parts = ex.parts || [];
      const pe = parts.includes('PE');
      const fe = parts.includes('FE');
      const add = (kind, title, hint, min) => out.push({
        id: 'exam-' + ex.id + '-' + kind, name: ex.name + ' · ' + title, hint, quotaMin: min, continuous: true, prep: true,
      });
      if (fe && d === 2) {
        add('fe', 'Học bài FE', 'Học kỹ lý thuyết, tự làm câu hỏi trắc nghiệm', p.feStudyMin);
      } else if (fe && d === 1) {
        add('fe-light', 'Ôn nhẹ FE', 'Lướt ghi chú và chỗ hay sai, không học bài mới', p.feLightMin);
        if (pe) add('pe-light', 'Làm nhanh 1 đề PE', 'Bấm giờ, chỉ để giữ tay quen', p.peLightMin);
      } else if (pe && d <= p.peDays) {
        add('pe', 'Luyện đề PE', 'Làm trọn 1 đề, bấm giờ như thi thật', p.peMin);
      }
    }
    return out;
  }

  function examTitle(ex) {
    return 'Thi ' + (ex.parts && ex.parts.length ? ex.parts.join(' + ') + ' ' : '') + ex.name;
  }

  // Exam day: get there, sit the exam(s), rest, then only the light evening of the rest-day template.
  function examDayLayout(date, s, exams, pending) {
    const blocks = [];
    const wake = wakeOn(date, s);
    let cursor = toMin(exams[0].start);
    if (cursor > wake) blocks.push({ type: 'rest', label: 'Dậy · ăn sáng · đi thi', start: wake, end: cursor });
    for (const ex of exams) {
      const start = Math.max(toMin(ex.start), cursor);
      const end = toMin(ex.end);
      if (end <= start) continue;
      blocks.push({ type: 'exam', label: examTitle(ex), start, end });
      cursor = end;
    }
    const segs = s.restDay.segments;
    const lastStudy = segs.map(x => x.kind).lastIndexOf('study');
    const evening = lastStudy >= 0 ? segs.slice(lastStudy) : [];
    const bed = bedOn(date, s);
    const eveningStart = evening.length ? Math.max(toMin(evening[0].start), cursor) : bed;
    if (eveningStart > cursor) blocks.push({ type: 'rest', label: 'Nghỉ ngơi sau thi', start: cursor, end: eveningStart });
    for (const seg of evening) {
      const start = Math.max(toMin(seg.start), cursor);
      const end = Math.min(toMin(seg.end), bed);
      if (end <= start) continue;
      if (seg.kind === 'study') fillWindow(blocks, start, end, s, pending, 'Học nhẹ sau thi: ôn lại, không học bài mới');
      else blocks.push({ type: seg.kind, label: seg.label, start, end });
    }
    return blocks;
  }

  function dayLayout(date, s) {
    const exams = examsOn(date, s);
    const prep = prepFor(date, s);
    // Prep replaces the video course; on the exam day itself there are no videos either.
    const pending = prep.length ? prep : exams.length ? [] : videosFor(date, s);
    const blocks = exams.length ? examDayLayout(date, s, exams, pending)
      : isSchoolDay(date, s) ? schoolDayLayout(date, s, pending) : restDayLayout(s, pending);
    const bed = bedOn(date, s);
    blocks.push({ type: 'sleep', start: bed, end: 1440 + wakeOn(addDays(date, 1), s) });
    // Anything still pending did not fit in any window today: report it instead of hiding it.
    return { blocks, unplaced: pending.map(x => x.name) };
  }

  // ---------- assignment: which subject goes in which slot ----------
  /*
   * Non-continuous subjects share the remaining slots by RATIO of their daily
   * quota (60/60/60 = equal thirds). Exams within two weeks multiply a
   * subject's quota, so it takes time from the others instead of extending
   * the day. Slots are filled greedily: each goes to the subject with the most
   * minutes still owed, never the same subject twice in a row.
   *
   * `carry` holds minutes a subject was under- or over-served on earlier days
   * of the same week. Without it, rounding to whole sessions favours the same
   * subject every day and the week drifts out of balance.
   */
  function assignDay(blocks, date, s, carry) {
    const active = s.subjects.filter(x => Number(x.quotaMin) > 0 && !x.continuous);
    const slots = blocks.filter(b => b.type === 'study' && !b.continuous);
    const capacity = slots.reduce((a, b) => a + (b.end - b.start), 0);
    const weighted = active.map(sub => ({ sub, w: sub.quotaMin * urgency(sub, date) }));
    const totalW = weighted.reduce((a, x) => a + x.w, 0);
    const owed = {};
    weighted.forEach(x => {
      owed[x.sub.id] = (totalW ? capacity * x.w / totalW : 0) + (carry[x.sub.id] || 0);
    });

    let last = null;
    for (const slot of slots) {
      let pick = null;
      for (const x of weighted) {
        if (x.sub.id === last && weighted.length > 1) continue;
        if (!pick || owed[x.sub.id] > owed[pick.sub.id]) pick = x;
      }
      if (!pick) break;
      slot.subjectId = pick.sub.id;
      owed[pick.sub.id] -= slot.end - slot.start;
      last = pick.sub.id;
    }
    Object.keys(owed).forEach(id => { carry[id] = owed[id]; });
    return capacity;
  }

  function buildDay(date, s, carry) {
    const day = midnight(date);
    const key = dateKey(day);
    const start = parseDate(s.startDate);
    const base = { date: day, key, isSchool: isSchoolDay(day, s) };
    if (start && day < start) return Object.assign(base, { beforeStart: true, blocks: [], capacity: 0, unplaced: [] });
    // One-off changes for a single date (e.g. { '2026-11-30': { eveningStart: '18:00' } }) win
    // over the normal settings for that day only.
    const over = s.dayOverrides && s.dayOverrides[key];
    const ds = over ? Object.assign({}, s, over) : s;
    const { blocks, unplaced } = dayLayout(day, ds);
    const capacity = assignDay(blocks, day, ds, carry);
    // Study ids are "date:subject:nth" rather than a start time, so a session marked
    // done stays done when the user later shifts the evening by half an hour.
    const seen = {};
    blocks.forEach(b => {
      if (b.type === 'study') {
        seen[b.subjectId] = (seen[b.subjectId] || 0) + 1;
        b.id = key + ':' + b.subjectId + ':' + seen[b.subjectId];
      } else {
        b.id = key + '@' + b.type + '@' + b.start;
      }
    });
    return Object.assign(base, { beforeStart: false, blocks, capacity, unplaced });
  }

  function buildWeek(anyDate, s) {
    const monday = startOfWeek(anyDate);
    const carry = {}; // shared across the week's days, reset every Monday
    const days = [];
    for (let i = 0; i < 7; i++) days.push(buildDay(addDays(monday, i), s, carry));
    days.forEach(d => applyCatchUp(d, s));
    days.forEach(d => applyCram(d, s));
    // The missed day's sessions say where they went (they still count for its lesson plan).
    const movedTo = {};
    Object.keys(s.dayOverrides || {}).forEach(k => { const from = s.dayOverrides[k] && s.dayOverrides[k].catchUp; if (from) movedTo[from] = k; });
    days.forEach(d => { if (movedTo[d.key]) d.blocks.forEach(b => { if (b.type === 'study') b.movedTo = movedTo[d.key]; }); });
    return days;
  }

  /*
   * Crash course in the calendar: dayOverrides[D].cram = { start: 'HH:MM', items: [{ subjectId,
   * lesson, minutes }] }. The items are laid out one after the other from `start`, in focus
   * sessions with short breaks (a long one every few sessions), like a normal evening. Each
   * session carries cram = 'lesson:<lesson>' so "Vào học" opens that lesson's crash course.
   * Whatever the day had in that time is cut; a school block it lands in ends at `start` (the
   * learner is studying at home, so the rest of that school block is dropped too).
   */
  function applyCram(day, s) {
    const over = s.dayOverrides && s.dayOverrides[day.key];
    const cram = over && over.cram;
    if (!cram || !cram.items || !cram.items.length || day.beforeStart) return;
    const focus = s.focusMin || 50;
    const added = [];
    let t = toMin(cram.start);
    const begin = t;
    let n = 0;
    cram.items.forEach((it, k) => {
      let left = Number(it.minutes) || 0;
      let part = 0;
      while (left > 0) {
        const len = Math.min(focus, left);
        n++;
        part++;
        added.push({ type: 'study', subjectId: it.subjectId, cram: 'lesson:' + it.lesson, start: t, end: t + len, id: day.key + ':cram:' + it.subjectId + ':' + part });
        t += len;
        left -= len;
        const last = left <= 0 && k === cram.items.length - 1;
        if (!last) {
          const long = n % (s.longBreakEvery || 3) === 0;
          const brk = long ? (s.longBreakMin || 25) : (s.shortBreakMin || 10);
          added.push({ type: 'break', long, start: t, end: t + brk, id: day.key + '@break@' + t });
          t += brk;
        }
      }
    });
    const end = t;
    const kept = [];
    day.blocks.forEach(b => {
      if (b.end <= begin || b.start >= end) return kept.push(b);
      if (b.type === 'school') { if (b.start < begin) kept.push(Object.assign({}, b, { end: begin })); return; }
      if (b.start < begin) kept.push(Object.assign({}, b, { end: begin }));
      if (b.end > end && b.type !== 'study') kept.push(Object.assign({}, b, { start: end }));
    });
    day.blocks = kept.concat(added).filter(b => b.end > b.start).sort((a, b) => a.start - b.start);
    day.cram = cram;
  }

  /*
   * Catch-up: dayOverrides[D].catchUp = K (a missed earlier day). The evening of K (its study
   * sessions and the breaks between them) is played first on D, from D's first study session,
   * then D's own evening follows after a short break. The moved sessions keep K's ids, so
   * "Vào học" opens K's lesson and ticking one marks K's session done; the lesson plans of
   * every other day stay as they are.
   */
  const CATCH_UP_GAP = 10;
  function applyCatchUp(day, s) {
    const over = s.dayOverrides && s.dayOverrides[day.key];
    const fromKey = over && over.catchUp;
    if (!fromKey || day.beforeStart) return;
    const from = parseDate(fromKey);
    if (!from) return;
    // K is built from its own week with the normal rules, so it shows exactly what K showed.
    const monday = startOfWeek(from);
    const carry = {};
    let src = null;
    for (let i = 0; i < 7; i++) { const d = buildDay(addDays(monday, i), s, carry); if (d.key === fromKey) src = d; }
    if (!src || src.beforeStart) return;
    const srcStudies = src.blocks.filter(b => b.type === 'study');
    if (!srcStudies.length) return;
    const first = srcStudies[0].start;
    const last = srcStudies[srcStudies.length - 1].end;
    const moved = src.blocks.filter(b => (b.type === 'study' || b.type === 'break') && b.start >= first && b.end <= last);
    const span = last - first;
    const mine = day.blocks.filter(b => b.type === 'study');
    const at = mine.length ? mine[0].start : toMin(over.eveningStart || s.eveningStart);
    const shift = span + CATCH_UP_GAP;
    // D's own evening (everything from its first session on, except sleep) moves later.
    day.blocks.forEach(b => {
      if (b.type === 'sleep' || b.start < at) return;
      b.start += shift; b.end += shift;
      if (b.type !== 'study') b.id = day.key + '@' + b.type + '@' + b.start;
    });
    const inserted = moved.map(b => Object.assign({}, b, { start: b.start - first + at, end: b.end - first + at, catchUpFrom: fromKey }));
    inserted.push({ type: 'break', start: at + span, end: at + shift, id: day.key + '@break@' + (at + span) });
    day.blocks = day.blocks.concat(inserted).sort((a, b) => a.start - b.start);
    // Sleep starts when the last session ends (now possibly late at night).
    const lastEnd = Math.max(...day.blocks.filter(b => b.type !== 'sleep').map(b => b.end));
    day.blocks.forEach(b => { if (b.type === 'sleep' && b.start < lastEnd) { b.start = lastEnd; b.id = day.key + '@sleep@' + lastEnd; } });
    day.blocks = day.blocks.filter(b => b.type !== 'sleep' || b.end > b.start).sort((a, b) => a.start - b.start);
    day.catchUpFrom = fromKey;
  }

  function cloneDefaults() { return JSON.parse(JSON.stringify(DEFAULTS)); }

  return {
    DEFAULTS, cloneDefaults, MIN_SESSION,
    toMin, fmt, midnight, addDays, startOfWeek, dateKey, parseDate, absTime, daysUntil,
    isSchoolDay, eveningEndAbs, wakeOn, bedOn, sleepAfter, shortestSleep, urgency, buildWeek,
    examsOn, prepFor,
  };
});
