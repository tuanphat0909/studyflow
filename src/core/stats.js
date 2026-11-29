/*
 * Study statistics: which days you actually studied, and your streak.
 *
 * A day counts as active when at least one calendar session was ticked done,
 * or at least MIN_REVIEWS flashcards/problems were reviewed in practice.
 * Today without activity yet does NOT break the streak: the day is not over.
 * Pure functions; dates are 'YYYY-MM-DD' strings.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Stats = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  const MIN_REVIEWS = 10;

  function shift(key, n) {
    const [y, m, d] = key.split('-').map(Number);
    const date = new Date(y, m - 1, d + n);
    return date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0') + '-' + String(date.getDate()).padStart(2, '0');
  }

  // done: { blockId: timestamp } where ids start with the date; activity: { date: { reviews } }
  function activeDays(done, activity) {
    const days = new Set();
    Object.keys(done || {}).forEach(id => { if (/^\d{4}-\d{2}-\d{2}/.test(id)) days.add(id.slice(0, 10)); });
    Object.keys(activity || {}).forEach(d => { if ((activity[d].reviews || 0) >= MIN_REVIEWS) days.add(d); });
    return Array.from(days).sort();
  }

  function streak(days, today) {
    const set = new Set(days);
    const activeToday = set.has(today);
    let current = 0;
    for (let d = activeToday ? today : shift(today, -1); set.has(d); d = shift(d, -1)) current++;
    let best = 0;
    let run = 0;
    let prev = null;
    for (const d of Array.from(set).sort()) {
      run = prev && shift(prev, 1) === d ? run + 1 : 1;
      best = Math.max(best, run);
      prev = d;
    }
    return { current, best, activeToday };
  }

  function logReview(activity, today) {
    const next = Object.assign({}, activity);
    next[today] = { reviews: ((activity[today] && activity[today].reviews) || 0) + 1 };
    return next;
  }

  const BEHIND_BELOW = 0.7;        // less than 70% of a subject's sessions so far = falling behind
  const JUST_FINISHED_MIN = 180;   // older than 3 hours: the missed-session banner takes over

  /*
   * Week summary for the Sunday review. Only sessions up to `today` count, so the
   * rest of the week is never reported as "behind" before it has happened.
   * days: [{ key, blocks }] from the scheduler.
   */
  function weekSummary({ days, done, activity, today }) {
    const subjects = {};
    let planned = 0;
    let completed = 0;
    let reviews = 0;
    for (const day of days) {
      if (activity && activity[day.key]) reviews += activity[day.key].reviews || 0;
      if (day.key > today) continue;
      for (const b of day.blocks) {
        if (b.type !== 'study' || !b.subjectId) continue;
        const s = subjects[b.subjectId] || (subjects[b.subjectId] = { planned: 0, done: 0, minutes: 0 });
        s.planned++;
        planned++;
        if (done[b.id]) { s.done++; completed++; s.minutes += b.end - b.start; }
      }
    }
    // Worst first: the summary leads with the one subject that needs attention most.
    const rateOf = id => subjects[id].done / subjects[id].planned;
    const behind = Object.keys(subjects)
      .filter(id => subjects[id].planned >= 2 && rateOf(id) < BEHIND_BELOW)
      .sort((a, b) => rateOf(a) - rateOf(b));
    return { subjects, rate: planned ? completed / planned : 0, reviews, behind };
  }

  // The study block of `day` that ended most recently (within 3 h) and is not ticked yet.
  function justFinished(day, done, nowMin) {
    let best = null;
    for (const b of day.blocks) {
      if (b.type !== 'study' || done[b.id] || b.end > nowMin || nowMin - b.end > JUST_FINISHED_MIN) continue;
      if (!best || b.end > best.end) best = b;
    }
    return best;
  }

  return { activeDays, streak, logReview, weekSummary, justFinished, MIN_REVIEWS };
});
