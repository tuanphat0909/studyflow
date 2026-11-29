/*
 * StudyFlow planner — turns "what to study" into "what to study on which day".
 *
 * Input: an ordered list of units (lessons/chapters, each with a relative size),
 * the dates on which this subject has a session, and an optional exam date.
 * Output: one goal text per session date.
 *
 * The phases follow what learning research supports:
 *   1. Learn: new material, spread by size so no day is overloaded.
 *      Each learn day opens with a 10-minute recall of earlier units
 *      (1 and 3 sessions back): retrieval after a delay beats re-reading.
 *   2. Review: a second pass over everything as self-testing, grouped.
 *   3. Mock exam: timed practice, then a session to correct mistakes.
 *   4. Eve of the exam: light review only, nothing new, protect sleep.
 *
 * Pure functions: no DOM, no Electron. Loaded as window.Planner or via require().
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Planner = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  const REVIEW_SHARE = 0.2;   // share of non-exam sessions spent on the second pass
  const MAX_TITLE = 48;       // keep goal texts readable on one or two lines

  function shorten(text, max) {
    const t = String(text).trim();
    return t.length > (max || MAX_TITLE) ? t.slice(0, (max || MAX_TITLE) - 1) + '…' : t;
  }
  // "Bài 2 · Mua sắm (15 từ) + これ/それ…" -> "Bài 2 · Mua sắm": enough to recall or review by.
  function label(title) {
    return String(title).split(/\s+\(|\s+\+\s+/)[0].trim();
  }
  function listLabels(list) {
    const names = Array.from(new Set(list.map(label)));
    return names.length <= 6 ? names.join(', ') : names.slice(0, 5).join(', ') + ' và ' + (names.length - 5) + ' mục nữa';
  }

  function joinTitles(list) {
    if (list.length === 1) return shorten(list[0], 110); // one item: room for its details
    const titles = list.map(x => shorten(x, 40));
    return titles.length <= 3 ? titles.join(' + ') : titles.slice(0, 2).join(' + ') + ' + ' + (titles.length - 2) + ' mục nữa';
  }

  /*
   * Decide how many sessions each phase gets. With few sessions the later
   * phases shrink first: learning the material comes before polishing it.
   */
  function phaseSizes(count, hasExam) {
    if (count <= 0) return { learn: 0, review: 0, mock: 0, eve: 0 };
    const eve = hasExam && count >= 2 ? 1 : 0;
    const mock = !hasExam ? 0 : count >= 8 ? 2 : count >= 5 ? 1 : 0;
    const rest = count - eve - mock;
    const review = rest >= 6 ? Math.max(1, Math.round(rest * REVIEW_SHARE)) : 0;
    return { learn: rest - review, review, mock, eve };
  }

  function cleanUnits(units) {
    return units.filter(u => u && String(u.title || '').trim())
      .map(u => ({ title: String(u.title).trim(), size: Math.max(0.1, Number(u.size) || 1) }));
  }

  /*
   * Split units into chunks of roughly one session each. A unit much bigger
   * than a session is cut into parts; then, while there are fewer chunks than
   * days, the largest chunk is halved, so every learn day gets real content.
   */
  function chunkUnits(units, learnDays) {
    const clean = cleanUnits(units);
    const total = clean.reduce((a, u) => a + u.size, 0);
    if (!clean.length || learnDays <= 0) return { chunks: [], total: 0 };
    const target = total / learnDays;
    const parts = clean.map(u => Math.max(1, Math.min(learnDays, Math.round(u.size / target))));
    while (parts.reduce((a, n) => a + n, 0) < learnDays) {
      let biggest = 0;
      clean.forEach((u, i) => { if (u.size / parts[i] > clean[biggest].size / parts[biggest]) biggest = i; });
      parts[biggest]++;
    }
    const chunks = [];
    clean.forEach((u, i) => {
      for (let p = 1; p <= parts[i]; p++) {
        chunks.push({ title: parts[i] > 1 ? u.title + ' (phần ' + p + '/' + parts[i] + ')' : u.title, size: u.size / parts[i], unit: u.title });
      }
    });
    return { chunks, total };
  }

  /*
   * Linear partition: cut an ordered list into `groups` contiguous, non-empty
   * groups so the heaviest group is as light as possible (dynamic programming,
   * O(n^2 * groups); n is a few dozen units at most). Keeps study order intact.
   */
  function partition(items, groups) {
    const n = items.length;
    const k = Math.min(groups, n);
    if (k <= 0) return [];
    const prefix = [0];
    items.forEach(it => prefix.push(prefix[prefix.length - 1] + it.size));
    const cost = Array.from({ length: k + 1 }, () => new Array(n + 1).fill(Infinity));
    const cut = Array.from({ length: k + 1 }, () => new Array(n + 1).fill(0));
    cost[0][0] = 0;
    for (let g = 1; g <= k; g++) {
      for (let i = g; i <= n; i++) {
        for (let j = g - 1; j < i; j++) {
          const value = Math.max(cost[g - 1][j], prefix[i] - prefix[j]);
          if (value < cost[g][i]) { cost[g][i] = value; cut[g][i] = j; }
        }
      }
    }
    const result = [];
    let end = n;
    for (let g = k; g >= 1; g--) {
      const start = cut[g][end];
      result.unshift(items.slice(start, end));
      end = start;
    }
    return result;
  }

  function distribute(chunks, days) {
    const groups = partition(chunks, days);
    while (groups.length < days) groups.push([]);
    return groups;
  }

  /*
   * plan({ units, dates, examDate }) -> { goals: { date: text }, phases, warnings }
   *   units: [{ title, size }] in study order
   *   dates: ['YYYY-MM-DD', ...] session dates for this subject (any order)
   *   examDate: 'YYYY-MM-DD' or empty; sessions on/after it are ignored
   */
  function plan(input) {
    const warnings = [];
    const exam = input.examDate || '';
    const dates = Array.from(new Set(input.dates || [])).sort().filter(d => !exam || d < exam);
    const units = input.units || [];
    const sizes = phaseSizes(dates.length, Boolean(exam));
    const goals = {};

    if (!units.length) warnings.push('Chưa có nội dung để chia: thêm tài liệu hoặc nhập danh sách bài.');
    if (!dates.length) warnings.push(exam ? 'Không còn buổi học nào trước ngày thi.' : 'Không có buổi học nào trong khoảng thời gian này.');
    if (!units.length || !dates.length) return { goals, phases: sizes, warnings };

    let learnDays = sizes.learn;
    if (learnDays <= 0) { // too few sessions: everything goes to learning
      learnDays = dates.length - sizes.eve;
      sizes.review = 0;
      sizes.mock = 0;
    }
    const { chunks } = chunkUnits(units, learnDays);
    if (chunks.length > learnDays * 3) warnings.push('Nội dung nhiều so với số buổi: mỗi buổi phải học ' + Math.ceil(chunks.length / learnDays) + ' mục.');
    const perDay = distribute(chunks, learnDays);

    let cursor = 0;
    for (let i = 0; i < learnDays; i++, cursor++) {
      const today = perDay[i].map(c => c.title);
      const todayUnits = new Set(perDay[i].map(c => c.unit));
      // Recall a unit from 1 and 3 sessions back, skipping anything studied today or already named.
      const recall = [];
      const seen = new Set(todayUnits);
      [[1, 'buổi trước'], [3, '3 buổi trước']].forEach(([back, when]) => {
        if (i < back) return;
        const unit = perDay[i - back].map(c => c.unit).find(u => !seen.has(u));
        if (!unit) return;
        seen.add(unit);
        recall.push(label(unit) + ' (' + when + ')');
      });
      goals[dates[cursor]] = (today.length ? 'Học: ' + joinTitles(today) : 'Củng cố phần đã học') +
        (recall.length ? ' · Nhắc lại 10′: ' + recall.join(', ') : '');
    }

    // Second pass: whole units, grouped so each review day carries a similar amount.
    const reviewGroups = partition(cleanUnits(units), sizes.review);
    for (let i = 0; i < sizes.review; i++, cursor++) {
      const group = reviewGroups[i] || reviewGroups[reviewGroups.length - 1] || [];
      goals[dates[cursor]] = 'Ôn lần 2, tự kiểm tra (che đáp án): ' + listLabels(group.map(u => u.title));
    }

    const mockTexts = sizes.mock === 1
      ? ['Đề thử bấm giờ toàn bộ nội dung, chấm và ghi lỗi sai ra 1 trang']
      : ['Đề thử bấm giờ toàn bộ nội dung', 'Chữa đề thử: ghi trang "lỗi hay gặp", ôn đúng phần sai'];
    for (let i = 0; i < sizes.mock; i++, cursor++) goals[dates[cursor]] = mockTexts[i];

    if (sizes.eve) goals[dates[cursor++]] = 'Trước thi: đọc lại trang lỗi sai và tóm tắt. Không học bài mới, ngủ đủ';

    return { goals, phases: sizes, warnings };
  }

  /*
   * Which lesson/chapter a goal text is about, as a pack tag: "Bài 3" or "Ch2".
   * Lets a session in the calendar open practice on exactly what it covers.
   */
  function tagFromText(text) {
    const t = String(text || '');
    const lesson = t.match(/Bài\s*(\d+)/i);
    if (lesson) return 'Bài ' + Number(lesson[1]);
    const chapter = t.match(/\bCh(?:apter)?\s*(\d+)/i);
    if (chapter) return 'Ch' + Number(chapter[1]);
    return '';
  }

  return { plan, phaseSizes, chunkUnits, partition, tagFromText };
});
