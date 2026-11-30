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

  function planLanguage(items, count, warnings) {
    const days = Array.from({ length: count }, () => ({ parts: [] }));
    const grammar = items.filter(i => i.kind === 'grammar');
    const lessons = [];
    items.forEach(i => { if (!lessons.includes(i.lesson)) lessons.push(i.lesson); });

    // 1. Grammar points: evenly over the days, in order.
    const grammarDay = {};
    grammar.forEach((g, k) => { grammarDay[g.id] = Math.min(count - 1, Math.floor(k * count / grammar.length)); });
    if (grammar.length > count) warnings.push('Ít ngày hơn số cấu trúc ngữ pháp: có ngày học 2 cấu trúc.');

    // 2. Each lesson owns the days from its first grammar day until the next lesson starts.
    const starts = lessons.map(l => {
      const own = grammar.filter(g => g.lesson === l).map(g => grammarDay[g.id]);
      return own.length ? Math.min(...own) : null;
    });
    for (let i = 0; i < starts.length; i++) {
      if (starts[i] === null) starts[i] = i === 0 ? 0 : starts[i - 1];
    }
    lessons.forEach((lesson, li) => {
      const from = starts[li];
      const next = starts.slice(li + 1).find(s => s > from);
      const to = next !== undefined ? next - 1 : count - 1;
      for (const kind of ['vocab', 'kanji']) {
        const ids = items.filter(i => i.lesson === lesson && i.kind === kind).flatMap(i => i.cardIds || []);
        if (!ids.length) continue;
        spread(ids, from, Math.max(from, to)).forEach((chunk, k) => {
          if (chunk.length) days[from + k].parts.push({ kind, lesson, cardIds: chunk });
        });
      }
    });
    grammar.forEach(g => days[grammarDay[g.id]].parts.push({ kind: 'grammar', lesson: g.lesson, ref: g.id }));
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
    const items = curriculum.items || [];
    const content = contentCount <= 0 ? [] : curriculum.type === 'problem'
      ? planProblems(items, contentCount, warnings)
      : planLanguage(items, contentCount, warnings);
    const days = content.concat(Array.from({ length: reviewDays }, () => ({ parts: [{ kind: 'review' }] })));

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
      else if (p.kind === 'topic') bits.push('Dạng: ' + titleOf(p.ref));
      else if (p.kind === 'mixed') bits.push('Luyện tổng hợp ' + p.refs.length + ' dạng');
      else if (p.kind === 'review') bits.push('Ôn tập tổng hợp');
    });
    return bits.join(' · ');
  }

  return { planDays, dayLabel, spread };
});
