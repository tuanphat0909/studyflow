/*
 * Curriculum -> one concrete lesson per study day.
 *
 * Two kinds of subject, two rules:
 *  - language (JPD113, JPD123): each day = a chunk of words (+ kanji) and ONE grammar
 *    point, in book order. A lesson's words are spread over the days of that lesson,
 *    so you meet the words before or together with the grammar that uses them.
 *  - problem (MAE101): each day = ONE problem type (theory, worked examples, exercises).
 *    Days left after all types become mixed practice over everything learned so far,
 *    because applied subjects are learned by doing many varied problems.
 * Each day also says what its 15-minute end-of-session test draws from.
 * Pure functions; loaded as window.Curriculum or via require().
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Curriculum = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  const PREVIOUS_IN_TEST = 3; // review questions from earlier days in each day test

  // Spread `list` over the day indexes [from, to] as evenly as possible, keeping order.
  function spread(list, from, to) {
    const span = Math.max(1, to - from + 1);
    const out = Array.from({ length: span }, () => []);
    list.forEach((x, i) => out[Math.min(span - 1, Math.floor(i * span / list.length))].push(x));
    return out;
  }

  const GRAMMAR_WEIGHT = 8; // one grammar point ~ the effort of 8 new words

  // Split `count` days over lessons in proportion to their load (largest remainder), >= 1 each.
  function daysPerLesson(loads, count) {
    const total = loads.reduce((a, b) => a + b, 0) || 1;
    const exact = loads.map(l => l / total * count);
    const out = exact.map(x => Math.max(1, Math.floor(x)));
    let left = count - out.reduce((a, b) => a + b, 0);
    const order = exact.map((x, i) => [x - Math.floor(x), i]).sort((a, b) => b[0] - a[0]).map(x => x[1]);
    for (let k = 0; left > 0; k = (k + 1) % order.length, left--) out[order[k]]++;
    for (let i = out.length - 1; left < 0 && i >= 0; i--) while (out[i] > 1 && left < 0) { out[i]--; left++; }
    return out;
  }

  function planLanguage(items, count, warnings) {
    const days = Array.from({ length: count }, () => ({ parts: [] }));
    const lessons = [];
    items.forEach(i => { if (!lessons.includes(i.lesson)) lessons.push(i.lesson); });
    const ofLesson = (lesson, kind) => items.filter(i => i.lesson === lesson && i.kind === kind);
    const words = (lesson, kind) => ofLesson(lesson, kind).flatMap(i => i.cardIds || []);

    // 1. Each lesson gets days in proportion to its size (words + kanji + grammar), in book order,
    //    so a word-heavy lesson is not squeezed into the days its few grammar points would give it.
    const loads = lessons.map(l => words(l, 'vocab').length + words(l, 'kanji').length + ofLesson(l, 'grammar').length * GRAMMAR_WEIGHT);
    if (lessons.length > count) warnings.push('Ít ngày hơn số bài: có ngày học hai bài.');
    const share = lessons.length > count ? lessons.map(() => 1) : daysPerLesson(loads, count);
    let from = 0;
    lessons.forEach((lesson, li) => {
      const span = Math.max(1, share[li]);
      const start = Math.min(from, count - 1);
      const end = Math.min(count - 1, start + span - 1);
      // 2. Inside the lesson: words, kanji and grammar points spread evenly over its days.
      for (const kind of ['vocab', 'kanji']) {
        const ids = words(lesson, kind);
        if (ids.length) spread(ids, start, end).forEach((chunk, k) => { if (chunk.length) days[start + k].parts.push({ kind, lesson, cardIds: chunk }); });
      }
      const grammar = ofLesson(lesson, 'grammar');
      if (grammar.length > end - start + 1) warnings.push('Ít ngày hơn số cấu trúc ngữ pháp: có ngày học 2 cấu trúc.');
      spread(grammar, start, end).forEach((list, k) => list.forEach(g => days[start + k].parts.push({ kind: 'grammar', lesson, ref: g.id })));
      from = end + 1;
    });
    // Words first, then kanji, then grammar: vocabulary is what the grammar examples are made of.
    const order = { vocab: 0, kanji: 1, grammar: 2 };
    days.forEach(d => d.parts.sort((a, b) => order[a.kind] - order[b.kind]));
    return days;
  }

  function planProblems(items, count, warnings) {
    const topics = items.filter(i => i.kind === 'topic');
    const days = Array.from({ length: count }, () => ({ parts: [] }));
    if (topics.length > count) warnings.push('Ít ngày hơn số dạng bài: có ngày học 2 dạng.');
    const used = Math.min(count, topics.length);
    topics.forEach((t, k) => {
      const d = Math.min(used - 1, Math.floor(k * used / topics.length));
      days[d].parts.push({ kind: 'topic', lesson: t.lesson, ref: t.id });
    });
    // Remaining days: mixed practice over everything learned so far.
    for (let d = used; d < count; d++) days[d].parts.push({ kind: 'mixed', refs: topics.map(t => t.id) });
    return days;
  }

  function refsOf(day) {
    return day.parts.flatMap(p => p.cardIds ? p.cardIds : p.ref ? [p.ref] : []);
  }

  /*
   * planDays(curriculum, dates, { reviewDays }) -> { days: [{ date, parts, testFrom }], warnings }
   * reviewDays: days at the end kept for whole-subject review (before mock/eve phases).
   */
  function planDays(curriculum, dates, options) {
    const warnings = [];
    const reviewDays = Math.min((options && options.reviewDays) || 0, Math.max(0, dates.length - 1));
    const contentCount = dates.length - reviewDays;
    // Extra items (beyond the core course, studied "if there is time") never squeeze the
    // main plan: they go on the review days at the end, one per day, next to the review.
    const items = (curriculum.items || []).filter(i => !i.extra);
    const extras = (curriculum.items || []).filter(i => i.extra);
    const content = contentCount <= 0 ? [] : curriculum.type === 'problem'
      ? planProblems(items, contentCount, warnings)
      : planLanguage(items, contentCount, warnings);
    const days = content.concat(Array.from({ length: reviewDays }, () => ({ parts: [{ kind: 'review' }] })));
    if (extras.length && days.length) {
      const hosts = reviewDays ? days.slice(days.length - reviewDays) : [days[days.length - 1]];
      extras.forEach((x, k) => {
        const host = hosts[Math.min(k, hosts.length - 1)];
        host.parts.unshift({ kind: 'topic', lesson: x.lesson, ref: x.id, extra: true });
      });
    }

    days.forEach((day, i) => {
      day.date = dates[i];
      // Day test: today's material + a few items from the two previous days (spaced recall).
      const previous = [];
      for (let back = 1; back <= 2 && i - back >= 0; back++) previous.push(...refsOf(days[i - back]));
      const step = Math.max(1, Math.floor(previous.length / PREVIOUS_IN_TEST));
      day.testFrom = {
        today: refsOf(day),
        previous: previous.filter((_, k) => k % step === 0).slice(0, PREVIOUS_IN_TEST),
      };
    });
    return { days, warnings };
  }

  // One line for the calendar: "12 từ mới · ～をください" or "Dạng: Giới hạn dạng 0/0".
  function dayLabel(day, titleOf) {
    const bits = [];
    day.parts.forEach(p => {
      if (p.kind === 'vocab') bits.push(p.cardIds.length + ' từ mới');
      else if (p.kind === 'kanji') bits.push(p.cardIds.length + ' chữ Kanji');
      else if (p.kind === 'grammar') bits.push(titleOf(p.ref));
      else if (p.kind === 'topic') bits.push((p.extra ? 'Ôn thêm: ' : 'Dạng: ') + titleOf(p.ref));
      else if (p.kind === 'mixed') bits.push('Luyện tổng hợp ' + p.refs.length + ' dạng');
      else if (p.kind === 'review') bits.push('Ôn tập tổng hợp');
    });
    return bits.join(' · ');
  }

  /*
   * Fit section minutes to the real session length. Fixed sections (the end test) keep their
   * minutes when there is room (at most a quarter of the session, never under 5); the rest is
   * split by weight, rounded so the total is exact.
   */
  function budget(sections, total) {
    const fixed = sections.filter(s => s.fixed);
    const free = sections.filter(s => !s.fixed);
    const fixedMin = fixed.map(s => Math.max(5, Math.min(s.weight, Math.floor(total / 4))));
    let left = Math.max(0, total - fixedMin.reduce((a, b) => a + b, 0));
    const weights = free.reduce((a, s) => a + s.weight, 0) || 1;
    const exact = free.map(s => s.weight / weights * left);
    const mins = exact.map(Math.floor);
    let rest = left - mins.reduce((a, b) => a + b, 0);
    exact.map((x, i) => [x - Math.floor(x), i]).sort((a, b) => b[0] - a[0]).forEach(([, i]) => { if (rest > 0) { mins[i]++; rest--; } });
    let fi = 0;
    let gi = 0;
    return sections.map(s => Object.assign({}, s, { minutes: s.fixed ? fixedMin[fi++] : mins[gi++] }));
  }

  return { planDays, dayLabel, spread, budget };
});
