/*
 * Game state shared by every lesson (pure logic, no DOM, unit-tested):
 *   - mistake memory across days: a question once missed is "to fix"; missing it again is a
 *     REPEAT (costs more), answering it right later REDEEMS it
 *   - coins, XP, items bought in the shop, the daily streak, daily quests, titles, collection
 *   - the weak-point category of a question (particles, numbers, question words…) with a tip
 *
 * State (saved by the page as 'sf.game'):
 *   { xp, coins, items: { heart, hint, clock }, mistakes: { key: { n, cat, sub, ok, t, ex } },
 *     fixed, repeats, catErrors: { cat: n }, days: [dateKey], quest: { d, ids, c, claimed },
 *     perfectDays, bestCombo, col: { subjectId: [cardId] } }
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.GameState = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  const MAX_MISTAKES = 400;

  function fresh() {
    return { xp: 0, coins: 20, items: { heart: 0, hint: 2, clock: 0 }, mistakes: {}, fixed: 0, repeats: 0, catErrors: {},
      days: [], quest: null, perfectDays: 0, bestCombo: 0, col: {} };
  }
  // Older saves ({ score, obstacles, fixed }) keep their points as XP.
  function normalize(g) {
    const n = fresh();
    const out = Object.assign(n, g || {});
    if (g && g.score && !g.xp) out.xp = g.score;
    out.items = Object.assign({ heart: 0, hint: 2, clock: 0 }, out.items || {});
    ['mistakes', 'catErrors', 'col'].forEach(k => { if (!out[k] || typeof out[k] !== 'object') out[k] = {}; });
    if (!Array.isArray(out.days)) out.days = [];
    delete out.score; delete out.obstacles;
    return out;
  }

  // ---------- mistakes ----------
  function hash(s) { let h = 2166136261; for (const c of String(s)) { h ^= c.codePointAt(0); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); }
  function answerOf(ex) {
    if (ex.options) return ex.options[ex.answer];
    if (ex.type === 'cloze') { const m = String(ex.q).match(/\{([^}]*)\}/g) || []; return m.join(''); }
    return String(ex.value != null ? ex.value : (ex.accept || [])[0] || '');
  }
  // The same question asked again (options are reshuffled) has the same key.
  function keyOf(ex) { return hash((ex.type || '') + '|' + (ex.audio || '') + '|' + ex.q + '|' + answerOf(ex)); }

  function prior(g, ex) { const m = g.mistakes[keyOf(ex)]; return m && !m.ok ? m : null; }
  // Returns true when this is a repeat (the question was already waiting to be fixed).
  function markWrong(g, ex, cat, sub, now) {
    const k = keyOf(ex);
    const m = g.mistakes[k];
    const repeat = Boolean(m && !m.ok);
    g.mistakes[k] = { n: (m ? m.n : 0) + 1, cat, sub, ok: false, t: now || Date.now(), ex: strip(ex) };
    g.catErrors[cat] = (g.catErrors[cat] || 0) + 1;
    if (repeat) g.repeats = (g.repeats || 0) + 1;
    trim(g);
    return repeat;
  }
  // Returns true when this answer fixed a mistake.
  function markRight(g, ex) {
    const m = g.mistakes[keyOf(ex)];
    if (m && !m.ok) { m.ok = true; g.fixed = (g.fixed || 0) + 1; return true; }
    return false;
  }
  function toFix(g, sub) { return Object.keys(g.mistakes).map(k => Object.assign({ key: k }, g.mistakes[k])).filter(m => !m.ok && (!sub || m.sub === sub)); }
  // Only what is needed to ask the question again.
  function strip(ex) {
    const keep = ['type', 'kind', 'q', 'vi', 'options', 'answer', 'audio', 'value', 'accept', 'display', 'steps', 'why', 'say', 'cardId', 'tol'];
    const o = {};
    keep.forEach(k => { if (ex[k] !== undefined) o[k] = ex[k]; });
    return o;
  }
  function trim(g) {
    const keys = Object.keys(g.mistakes);
    if (keys.length <= MAX_MISTAKES) return;
    // Drop the oldest fixed ones first, then the oldest of all.
    keys.sort((a, b) => (g.mistakes[b].ok - g.mistakes[a].ok) || g.mistakes[a].t - g.mistakes[b].t);
    keys.slice(0, keys.length - MAX_MISTAKES).forEach(k => delete g.mistakes[k]);
  }

  // ---------- practice order: every item right once, misses come back ----------
  /*
   * retryQueue(n): items 0..n-1. A miss waits in a retry line; after a RIGHT answer the oldest
   * waiting miss comes next, after a miss a new item comes (never the same question twice in a
   * row). done() only when every item has been answered right.
   */
  function retryQueue(n) {
    const fresh = Array.from({ length: n }, (_, k) => k);
    const retry = [];
    const cleared = new Set();
    let lastOk = false;
    return {
      next() {
        if (cleared.size >= n) return null;
        if (lastOk && retry.length) return retry.shift();
        if (fresh.length) return fresh.shift();
        return retry.length ? retry.shift() : null;
      },
      hit(i) { cleared.add(i); lastOk = true; },
      miss(i) { if (!retry.includes(i)) retry.push(i); lastOk = false; },
      done: () => cleared.size >= n,
      cleared: () => cleared.size,
      waiting: () => retry.length,
    };
  }

  // ---------- weak-point categories ----------
  const PARTICLES = new Set(['は', 'が', 'を', 'に', 'へ', 'で', 'と', 'も', 'の', 'か', 'から', 'まで', 'より', 'や', 'ね', 'よ', '']);
  const KOSOADO = /^(これ|それ|あれ|どれ|この|その|あの|どの|ここ|そこ|あそこ|どこ|こちら|そちら|あちら|どちら)$/;
  const QWORD = /(なん|なに|だれ|どこ|いつ|いくら|いくつ|どちら|どんな|どう|どのくらい|どうして|なぜ)/;
  const NUMBER = /([0-9０-９]|じ|ふん|ぷん|がつ|にち|さい|えん|ひゃく|せん|まん|つ$|かい$|ようび)/;
  const CONJ = /(ません|ました|かった|くない|くなかった|じゃ|でした|て$|で$|たい|ながら|ましょう)/;
  function categoryOf(ex) {
    if (ex.cat) return ex.cat;
    if (ex.cardId) return ex.kanji ? 'kanji' : 'vocab';
    if (ex.type === 'listen') return 'listen';
    if (ex.kind === 'pick') return 'sentence';
    if (ex.kind === 'slot') return 'adjnoun';
    if (ex.type === 'cloze') {
      const blanks = (String(ex.q).match(/\{([^}]*)\}/g) || []).map(b => b.slice(1, -1).split('|')[0]);
      if (blanks.length && blanks.every(b => PARTICLES.has(b))) return 'particle';
      if (blanks.some(b => KOSOADO.test(b))) return 'kosoado';
      if (blanks.some(b => QWORD.test(b))) return 'qword';
      if (ex.level || blanks.some(b => CONJ.test(b))) return 'conj';
      if (blanks.some(b => NUMBER.test(b))) return 'number';
      return 'grammar';
    }
    return 'grammar';
  }
  // Names and the rule to remember for each Japanese category (MAE uses its topic titles).
  const CATS = {
    particle: ['Trợ từ', 'は chủ đề · が chủ ngữ (あります, すき) · を tân ngữ · に thời điểm có số / nơi tồn tại · へ hướng đi · で nơi hành động / phương tiện · と cùng ai · も cũng · の của · から～まで từ…đến'],
    kosoado: ['こ・そ・あ・ど', 'これ/それ/あれ đứng một mình · この/その/あの + danh từ · ここ/そこ/あそこ là nơi chốn · こ gần người nói, そ gần người nghe, あ xa cả hai'],
    qword: ['Từ để hỏi', 'なん/なに: cái gì · だれ: ai · どこ: đâu · いつ: khi nào · いくら: giá · いくつ: mấy cái · どちら: hướng nào/lịch sự · どんな: như thế nào · どうして: tại sao'],
    number: ['Số đếm & giờ, ngày', 'Nhớ các cách đọc đặc biệt: よじ, くじ, ついたち, ふつか, はつか, はたち, さんびゃく, はっせん · ～ふん/～ぷん đổi theo số'],
    conj: ['Chia động từ / tính từ', 'Vます → ません / ました / ませんでした · Aい → くない / かった (いい → よくない) · Aな/N → じゃありません / でした · thể て theo nhóm'],
    adjnoun: ['Tính từ + danh từ', 'Tính từ い đứng thẳng trước danh từ (ふるい まち) · tính từ な thêm な (しずかな まち)'],
    sentence: ['Hiểu nghĩa cả câu', 'Đọc hết câu, so từng chỗ: khẳng định/phủ định, trợ từ, từ vựng'],
    listen: ['Nghe', 'Nghe phần đuôi câu (です/ません/か) và trợ từ trước, rồi mới nghe từ vựng'],
    vocab: ['Nghĩa từ vựng', 'Ôn lại thẻ từ của bài, để ý các từ dễ nhầm đứng cạnh nhau'],
    kanji: ['Kanji', 'Âm Hán Việt giúp đoán nghĩa · chú ý cách đọc đặc biệt và âm ngắt っ'],
    grammar: ['Mẫu ngữ pháp', 'Đọc lại công thức và ví dụ của mẫu, rồi làm lại câu đã sai'],
  };
  function catName(cat, topicTitle) { return CATS[cat] ? CATS[cat][0] : (topicTitle ? topicTitle(cat) : cat); }
  function catTip(cat) { return CATS[cat] ? CATS[cat][1] : ''; }

  // ---------- rewards ----------
  // Coins for one right answer: 1, ×2 in fever, +3 when it fixes an old mistake.
  function coinsForRight(fever, redeemed) { return (fever ? 2 : 1) + (redeemed ? 3 : 0); }
  function xpForRight(combo) { return 10 + Math.min(combo, 10); }
  const FEVER_AT = 5;

  // Stars of a round (0 = not passed).
  function roundStars(mode, r) {
    // Practice and speed end only when every item is right: stars from the misses on the way.
    if (mode === 'prac' || mode === 'speed') return r.wrong === 0 ? 3 : r.wrong <= 2 ? 2 : 1;
    if (mode === 'chase') return r.hearts <= 0 ? 0 : Math.max(1, 3 - r.wrong);
    if (mode === 'mock') { const s = r.total ? r.ok / r.total * 10 : 0; return s >= 9 ? 3 : s >= 7 ? 2 : s >= 5 ? 1 : 0; }
    if (mode === 'game') { const x = r.total ? r.ok / r.total : 0; return x >= 0.9 ? 3 : x >= 0.75 ? 2 : x >= 0.6 ? 1 : 0; }
    const x = r.total ? r.firstOk / r.total : 0; // boss / exam: right at the first try
    return x >= 0.9 ? 3 : x >= 0.7 ? 2 : x >= 0.5 ? 1 : 0;
  }

  // ---------- days, streak, titles ----------
  function addDay(g, day) { if (!g.days.includes(day)) { g.days.push(day); g.days.sort(); return true; } return false; }
  function streak(g, today) {
    const set = new Set(g.days);
    const d = new Date(today + 'T00:00:00');
    if (!set.has(today)) d.setDate(d.getDate() - 1); // today not played yet: the streak is still alive
    let n = 0;
    for (;;) {
      const k = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
      if (!set.has(k)) return n;
      n++;
      d.setDate(d.getDate() - 1);
    }
  }
  const TITLES = [[0, '入門', 'Mới vào nghề'], [500, '見習い', 'Học trò chăm'], [1500, '初段', 'Lên đai'], [3500, '師範', 'Giỏi đều'], [7000, '名人', 'Cao thủ']];
  function title(xp) {
    let i = 0;
    while (i + 1 < TITLES.length && xp >= TITLES[i + 1][0]) i++;
    const next = TITLES[i + 1] || null;
    return { jp: TITLES[i][1], vi: TITLES[i][2], from: TITLES[i][0], next: next ? { at: next[0], jp: next[1], vi: next[2] } : null };
  }

  // ---------- daily quests ----------
  const QUESTS = [
    ['ok', 30, 'Trả lời đúng 30 câu', '✅'],
    ['fix', 3, 'Rửa sạch 3 lỗi trong Sổ điểm yếu', '🧹'],
    ['combo', 10, 'Đạt combo 10 câu liên tiếp', '🔥'],
    ['prac', 2, 'Qua 2 vòng Luyện tập', '🎯'],
    ['game', 1, 'Qua 1 màn game (bóng bay / mưa chữ / ghép thẻ)', '🎈'],
    ['col', 8, 'Sưu tập 8 từ hoặc Kanji mới', '📚'],
    ['speed', 1, 'Qua 1 vòng Tốc độ', '⚡'],
    ['boss', 1, 'Hạ Boss cuối buổi', '👹'],
  ];
  const QUEST_COINS = 15;
  const PERFECT_COINS = 20;
  function questState(g, today) {
    if (!g.quest || g.quest.d !== today) {
      let h = parseInt(hash(today), 36) >>> 0;
      const ids = [];
      while (ids.length < 3) { const j = h % QUESTS.length; if (!ids.includes(j)) ids.push(j); h = (Math.imul(h ^ (h >>> 13), 2654435761) >>> 0) + 7; }
      g.quest = { d: today, ids, c: {}, claimed: [] };
    }
    return g.quest;
  }
  function questBump(g, today, kind, n) { const q = questState(g, today); q.c[kind] = (q.c[kind] || 0) + (n || 1); }
  function questMax(g, today, kind, v) { const q = questState(g, today); q.c[kind] = Math.max(q.c[kind] || 0, v); }
  function questList(g, today) {
    const q = questState(g, today);
    return q.ids.map(j => { const [kind, need, text, icon] = QUESTS[j]; const have = Math.min(need, q.c[kind] || 0); return { j, kind, need, text, icon, have, done: have >= need, claimed: q.claimed.includes(j) }; });
  }
  // Returns the coins given (0 when not claimable).
  function claimQuest(g, today, j) {
    const q = questState(g, today);
    const item = questList(g, today).find(x => x.j === j);
    if (!item || !item.done || item.claimed) return 0;
    q.claimed.push(j);
    let coins = QUEST_COINS;
    if (q.ids.every(x => q.claimed.includes(x))) { coins += PERFECT_COINS; g.perfectDays = (g.perfectDays || 0) + 1; }
    g.coins += coins;
    return coins;
  }

  // ---------- shop ----------
  const SHOP = [
    ['heart', '🧧', 'Bùa thêm mạng', '+1 ❤️ cho một vòng Luyện tập / Đuổi bắt / Boss', 30],
    ['hint', '💡', 'Vé gợi ý', 'Loại 2 đáp án sai của một câu trắc nghiệm', 12],
    ['clock', '⏱️', 'Đồng hồ', '+5 giây cho câu đang làm (Tốc độ / Đuổi bắt)', 20],
  ];
  function buy(g, id) {
    const it = SHOP.find(x => x[0] === id);
    if (!it || g.coins < it[4]) return false;
    g.coins -= it[4];
    g.items[id] = (g.items[id] || 0) + 1;
    return true;
  }
  function useItem(g, id) { if ((g.items[id] || 0) <= 0) return false; g.items[id]--; return true; }

  // ---------- collection ----------
  function collect(g, sub, cardId) {
    g.col[sub] = g.col[sub] || [];
    if (g.col[sub].includes(cardId)) return false;
    g.col[sub].push(cardId);
    return true;
  }

  return { retryQueue, fresh, normalize, keyOf, answerOf, prior, markWrong, markRight, toFix, categoryOf, catName, catTip, CATS,
    coinsForRight, xpForRight, FEVER_AT, roundStars, addDay, streak, title, TITLES, QUESTS, questState, questBump, questMax,
    questList, claimQuest, SHOP, buy, useItem, collect };
});
