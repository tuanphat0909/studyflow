/*
 * The study buddy: a rice-ball (onigiri) drawn in SVG with four moods, and what it says
 * depending on how the learner is doing (mistakes to fix, streak, quests).
 */
(function () {
  'use strict';

  const FACES = {
    normal: '<circle cx="42" cy="62" r="4"/><circle cx="66" cy="62" r="4"/><path d="M48 72q6 5 12 0" stroke="#2a2420" stroke-width="3" fill="none" stroke-linecap="round"/>',
    happy: '<path d="M36 63q6-8 12 0M60 63q6-8 12 0" stroke="#2a2420" stroke-width="3.5" fill="none" stroke-linecap="round"/><path d="M46 70q8 9 16 0z" fill="#e8505b" stroke="#2a2420" stroke-width="2.5" stroke-linejoin="round"/>',
    sad: '<path d="M36 60l10 3M72 60l-10 3" stroke="#2a2420" stroke-width="3.5" stroke-linecap="round"/><path d="M48 76q6-5 12 0" stroke="#2a2420" stroke-width="3" fill="none" stroke-linecap="round"/><path d="M38 66q-3 7 1 10" stroke="#5bb0e8" stroke-width="3" fill="none" stroke-linecap="round"/>',
    wow: '<circle cx="42" cy="61" r="6.5" fill="#fff" stroke="#2a2420" stroke-width="3"/><circle cx="66" cy="61" r="6.5" fill="#fff" stroke="#2a2420" stroke-width="3"/><circle cx="43" cy="62" r="2.6"/><circle cx="67" cy="62" r="2.6"/><ellipse cx="54" cy="75" rx="5" ry="6" fill="#e8505b" stroke="#2a2420" stroke-width="2.5"/>',
  };
  function svg(mood) {
    return '<svg class="pet-svg" viewBox="0 0 108 108" aria-hidden="true">' +
      '<path d="M54 8C70 8 100 62 100 80c0 14-12 20-46 20S8 94 8 80C8 62 38 8 54 8z" fill="#fffdf8" stroke="#2a2420" stroke-width="3.5" stroke-linejoin="round"/>' +
      '<path d="M30 74h48v24c-8 1.5-16 2-24 2s-16-.5-24-2z" fill="#22362b" stroke="#2a2420" stroke-width="3" stroke-linejoin="round"/>' +
      '<ellipse cx="33" cy="70" rx="6" ry="3.5" fill="#f6b3bd"/><ellipse cx="75" cy="70" rx="6" ry="3.5" fill="#f6b3bd"/>' +
      '<circle cx="64" cy="26" r="3" fill="#ffd25a"/>' +
      '<g fill="#2a2420">' + (FACES[mood] || FACES.normal) + '</g></svg>';
  }

  // What the buddy says on the lesson map.
  function line(s) {
    if (s.toFix >= 10) return 'Em có <b>' + s.toFix + '</b> lỗi chưa sửa. Mở 📕 Sổ điểm yếu ôn theo nhóm nhé, mỗi lỗi rửa sạch được +3🪙!';
    if (s.questsLeft === 0 && s.questsTotal) return '<b>Ngày hoàn hảo!</b> Đủ cả 3 nhiệm vụ rồi. Ngủ sớm để não ghi nhớ nhé 🌙';
    if (s.streak >= 3) return 'Chuỗi <b>' + s.streak + ' ngày</b> liên tiếp 🔥 Đừng để đứt nhé!';
    if (s.toFix > 0) return 'Còn <b>' + s.toFix + '</b> lỗi chờ sửa. Câu từng sai mà sai lại sẽ mất <b>2 ❤️</b> đó!';
    if (s.firstVisit) return 'Chào em! Đi từng chặng một: học trước, chơi game, rồi Luyện tập 3 mạng. Cuối buổi là Boss!';
    return 'Hôm nay học tiếp chặng <b>' + (s.nextName || 'kế tiếp') + '</b> nhé. Cố lên!';
  }
  // After a round.
  function resultLine(stars, extra) {
    if (stars === 3) return 'Hoàn hảo! ' + (extra || 'Không sai câu nào đáng kể.');
    if (stars === 2) return 'Tốt lắm! ' + (extra || 'Sửa thêm vài lỗi là lên 3 sao.');
    if (stars === 1) return 'Qua màn rồi! ' + (extra || 'Ôn lại các câu sai bên dưới nhé.');
    return 'Chưa qua màn. ' + (extra || 'Xem lại các câu sai rồi thử lại, lần này chắc chắn được!');
  }
  function moodFor(stars) { return stars === 3 ? 'wow' : stars >= 1 ? 'happy' : 'sad'; }

  window.Pet = { svg, line, resultLine, moodFor };
})();
