/*
 * Lesson plan for one subject: which lesson (parts) each study date gets.
 * Shared by the calendar (one-line goal) and the lesson window (the full lesson),
 * so both always show the same thing.
 *
 * Phases over the subject's session dates up to its exam:
 *   content days (Curriculum.planDays) -> 2 review days -> mock exam -> correction -> light eve.
 * Days that are another exam's day get a light day instead of new content.
 * PE curricula ("type": "pe") pin each item to its own "day".
 */
(function (root, factory) {
  const api = factory(root.Curriculum || (typeof require === 'function' ? require('./curriculum.js') : null));
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.LessonPlan = api;
})(typeof window !== 'undefined' ? window : globalThis, function (Curriculum) {
  'use strict';

  // fromPack: { tag, only?: 'Kanji' } -> card ids of that lesson (kanji kept apart from words).
  function resolveItems(curriculum, cards) {
    return (curriculum.items || []).map(item => {
      if (!item.fromPack) return item;
      const { tag, only } = item.fromPack;
      const ids = cards.filter(c => c.tags[0] === tag && (only ? c.tags.includes(only) : !c.tags.includes('Kanji'))).map(c => c.id);
      return Object.assign({}, item, { cardIds: ids });
    });
  }

  /*
   * build({ curriculum, cards, dates, lightDays }) -> { [date]: { parts, testFrom, phase } }
   *   dates: this subject's session dates before its exam, ascending
   *   lightDays: dates that are other exams' days (no new content)
   */
  function build({ curriculum, cards, dates, lightDays }) {
    const out = {};
    if (curriculum.type === 'pe') {
      (curriculum.items || []).forEach(item => { if (item.day) out[item.day] = { parts: [{ kind: 'pe', ref: item.id }], phase: 'pe' }; });
      return out;
    }
    const light = new Set(lightDays || []);
    const usable = dates.filter(d => !light.has(d));
    dates.filter(d => light.has(d)).forEach(d => { out[d] = { parts: [{ kind: 'light' }], phase: 'light' }; });

    const tail = usable.length >= 10 ? 3 : usable.length >= 5 ? 1 : 0; // mock, correction, eve
    const review = usable.length >= 12 ? 2 : 0;
    const contentDates = usable.slice(0, usable.length - tail);
    const items = resolveItems(curriculum, cards);
    const plan = Curriculum.planDays({ type: curriculum.type, items }, contentDates, { reviewDays: review, cards: (cards || []).filter(c => !(c.tags || []).includes('Kanji')) });
    plan.days.forEach(d => { out[d.date] = { parts: d.parts, testFrom: d.testFrom, phase: d.parts.some(p => p.kind === 'review') ? 'review' : 'learn' }; });
    const tailKinds = tail === 3 ? ['mock', 'correction', 'eve'] : tail === 1 ? ['eve'] : [];
    usable.slice(usable.length - tail).forEach((d, i) => { out[d] = { parts: [{ kind: tailKinds[i] }], phase: tailKinds[i] }; });
    return { ...out, __warnings: plan.warnings };
  }

  /*
   * Exclusive end key of a subject's plan: the exam day, or the day after settings.studyUntil
   * when the user wants the content finished earlier (the plan is squeezed to fit, nothing dropped).
   */
  function endKey(examKey, studyUntil) {
    if (!studyUntil || !/^\d{4}-\d{2}-\d{2}$/.test(studyUntil)) return examKey;
    const [y, m, d] = studyUntil.split('-').map(Number);
    const next = new Date(y, m - 1, d + 1);
    const key = next.getFullYear() + '-' + String(next.getMonth() + 1).padStart(2, '0') + '-' + String(next.getDate()).padStart(2, '0');
    return examKey && examKey < key ? examKey : key;
  }

  function label(day, titleOf) {
    if (!day) return '';
    const kind = day.parts[0] && day.parts[0].kind;
    if (kind === 'pe') return titleOf(day.parts[0].ref);
    if (kind === 'light') return 'Ngày thi môn khác: ôn nhẹ phần đã học (15 phút)';
    if (kind === 'mock') return 'Đề thử tổng hợp, bấm giờ';
    if (kind === 'correction') return 'Chữa đề thử + Sổ lỗi sai';
    if (kind === 'eve') return 'Trước thi: chỉ ôn lỗi hay sai, không học mới, ngủ đủ';
    return Curriculum.dayLabel(day, titleOf);
  }

  return { build, label, resolveItems, endKey };
});
