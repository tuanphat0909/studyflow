/*
 * Spaced repetition (Leitner boxes) — which cards to show today, and what
 * happens after an answer.
 *
 * Box 1 cards come back the same day, box 5 cards after two weeks. A correct
 * answer moves a card up one box; a wrong answer sends it back to box 1.
 * Seeing a card again just before you would forget it is what makes it stick,
 * and it spends the limited evening time on the cards you actually miss.
 *
 * State per card: { box: 1..5, due: 'YYYY-MM-DD', seen: n, wrong: n }.
 * Pure functions, no storage: the caller loads and saves the state map.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.SRS = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  const INTERVAL_DAYS = [0, 1, 3, 7, 14]; // index = box - 1
  const MAX_BOX = INTERVAL_DAYS.length;

  function addDays(key, n) {
    const [y, m, d] = key.split('-').map(Number);
    const date = new Date(y, m - 1, d + n);
    return date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0') + '-' + String(date.getDate()).padStart(2, '0');
  }

  function review(state, correct, today) {
    const prev = state || { box: 1, due: today, seen: 0, wrong: 0 };
    // A correct answer only counts as a review when the card is due. Answering the same word
    // right in five study modes on one day is not five days of remembering: without this, a
    // word met for the first time today reached "mastered" (box 4–5) the same evening.
    if (correct && state && prev.due > today) return Object.assign({}, prev, { seen: prev.seen + 1 });
    const box = correct ? Math.min(MAX_BOX, prev.box + 1) : 1;
    return {
      box,
      due: addDays(today, INTERVAL_DAYS[box - 1]),
      seen: prev.seen + 1,
      wrong: prev.wrong + (correct ? 0 : 1),
    };
  }

  /*
   * Today's queue: due cards first (lowest box first, they are the weakest),
   * then unseen cards up to `newLimit`, so a session never starts with a wall
   * of new material while old cards are slipping.
   */
  function queue(cards, states, today, newLimit) {
    const due = [];
    const fresh = [];
    for (const card of cards) {
      const st = states[card.id];
      if (!st) fresh.push(card);
      else if (st.due <= today) due.push(card);
    }
    due.sort((a, b) => states[a.id].box - states[b.id].box || states[a.id].due.localeCompare(states[b.id].due));
    return due.concat(fresh.slice(0, newLimit === undefined ? 20 : newLimit));
  }

  function stats(cards, states, today) {
    let unseen = 0;
    let due = 0;
    let mastered = 0;
    for (const card of cards) {
      const st = states[card.id];
      if (!st) unseen++;
      else {
        if (st.due <= today) due++;
        if (st.box >= 4) mastered++;
      }
    }
    return { total: cards.length, unseen, due, mastered };
  }

  /*
   * The "mistakes notebook": items answered wrong at least once, still-weak ones first
   * (lower box), then the most-missed. A card you got wrong but have since mastered
   * stays listed but sinks, because it is no longer where the risk is.
   */
  function mistakes(items, states, tag) {
    return items
      .filter(it => states[it.id] && states[it.id].wrong > 0 && (!tag || (it.tags || []).includes(tag)))
      .sort((a, b) => {
        const sa = states[a.id];
        const sb = states[b.id];
        const weakA = sa.box >= 4 ? 1 : 0;
        const weakB = sb.box >= 4 ? 1 : 0;
        return weakA - weakB || sb.wrong - sa.wrong || sa.box - sb.box;
      });
  }

  return { review, queue, stats, mistakes, INTERVAL_DAYS, MAX_BOX };
});
