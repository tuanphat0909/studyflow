/*
 * Re-plan after missed sessions ("reflow"), for one subject.
 *
 * Missed goals are queued in front of the remaining ones and everything shifts
 * to the next free sessions. Rules, in order of importance:
 *   1. Mock exam, correction and exam-eve sessions are pinned to their dates.
 *   2. Missed work comes first: it is what the next lessons build on.
 *   3. If there are not enough sessions left, second-pass reviews are merged first
 *      (least harm), then new lessons are doubled up, with a warning.
 *   4. Exam-day "light" goals are not carried over: the day has passed.
 * Pure function: the caller decides which sessions were missed (the user confirms).
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Reflow = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  // Tied to an exam date: never moved. "Ngày thi" goals stay on their day when upcoming
  // and are dropped (not carried) when missed.
  const PINNED = /^(Đề thử|Chữa đề|Trước thi|Ngày thi)/;
  const DROP_WHEN_MISSED = /^Ngày thi/;
  const REVIEW = /^Ôn lần 2/;
  const LEARN = /^Học: /;
  const RECALL = /\s·\s*Nhắc lại 10′:.*$/;

  const isPinned = t => PINNED.test(String(t || ''));

  function mergeReview(a, b) {
    const items = [a, b].map(t => t.replace(/^Ôn lần 2[^:]*:\s*/, '')).join(' + ');
    return 'Ôn lần 2 (gộp), tự kiểm tra (che đáp án): ' + items;
  }
  function mergeLearn(a, b) {
    return 'Học (dồn): ' + [a, b].map(t => t.replace(RECALL, '').replace(/^Học(?: \(dồn\))?:\s*/, '')).join(' + ');
  }

  // Merge one adjacent pair to free a session; reviews first, then lessons. Returns false if impossible.
  function mergeOnce(queue) {
    for (const [test, merge] of [[REVIEW, mergeReview], [t => LEARN.test(t) || /^Học \(dồn\)/.test(t), mergeLearn]]) {
      const matches = typeof test === 'function' ? test : t => test.test(t);
      // Prefer the latest pair: it leaves the next few days (closest to what was missed) intact.
      for (let i = queue.length - 2; i >= 0; i--) {
        if (matches(queue[i]) && matches(queue[i + 1])) {
          queue.splice(i, 2, merge(queue[i], queue[i + 1]));
          return merge === mergeLearn ? 'learn' : 'review';
        }
      }
    }
    return false;
  }

  /*
   * reflow({ goals: { date: text }, missedDates: [...], futureDates: [...] })
   *  -> { goals: { date: text } for futureDates, cleared: [missed dates], warnings }
   */
  function reflow(input) {
    const goals = input.goals || {};
    const missed = (input.missedDates || []).slice().sort();
    const future = (input.futureDates || []).slice().sort();
    const warnings = [];

    const carried = missed.map(d => goals[d]).filter(t => t && !DROP_WHEN_MISSED.test(t) && !isPinned(t));
    const freeSlots = future.filter(d => !isPinned(goals[d]));
    const queue = carried.concat(freeSlots.map(d => goals[d]).filter(Boolean));

    let doubled = 0;
    while (queue.length > freeSlots.length) {
      const kind = mergeOnce(queue);
      if (!kind) break;
      if (kind === 'learn') doubled++;
    }
    if (doubled) warnings.push('Không đủ buổi trước ngày thi: phải dồn ' + doubled + ' buổi có 2 nội dung học mới.');
    if (queue.length > freeSlots.length) warnings.push('Không còn buổi trống trước ngày thi cho ' + (queue.length - freeSlots.length) + ' nội dung.');

    const out = {};
    future.forEach(d => { if (isPinned(goals[d])) out[d] = goals[d]; });
    freeSlots.forEach((d, i) => { if (queue[i]) out[d] = queue[i]; });
    return { goals: out, cleared: missed, warnings };
  }

  return { reflow, isPinned };
});
