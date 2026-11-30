/*
 * Shared look for every StudyFlow page: 3D emoji icons (Microsoft Fluent Emoji, MIT, bundled in
 * assets/emoji so the app works offline), the light/dark theme switch, and a small confetti burst
 * when a session or test is finished. No libraries; loaded before the page script.
 */
(function () {
  'use strict';

  const BASE = '../../assets/emoji/';

  // The pictures bundled in assets/emoji. An unknown name falls back to sparkles instead of
  // showing a broken image.
  const AVAILABLE = new Set(['alarm', 'bed', 'blossom', 'books', 'brain', 'calendar', 'check', 'coffee', 'desktop', 'dinner', 'fire', 'gear',
    'graduation', 'headphone', 'laptop', 'memo', 'moon', 'party', 'pencil', 'ruler', 'school', 'seedling', 'sparkles', 'speech', 'star', 'sunrise', 'tea', 'trophy']);
  // <img> for one emoji; decorative, so alt is empty (the text next to it says what it is).
  function emo(name, cls) {
    const file = AVAILABLE.has(name) ? name : 'sparkles';
    return '<img class="emo' + (cls ? ' ' + cls : '') + '" src="' + BASE + file + '.png" alt="" draggable="false">';
  }

  // Which picture stands for a subject: by id first, then by words in its name.
  function subjectIcon(id, name) {
    const s = (String(id || '') + ' ' + String(name || '')).toLowerCase();
    if (/jpd|japan|nhật|nihongo/.test(s)) return 'blossom';
    if (/mae|math|toán|calculus/.test(s)) return 'ruler';
    if (/react|front|web|wed|wdu/.test(s)) return 'laptop';
    if (/back|server|node|api/.test(s)) return 'desktop';
    if (/exam|thi/.test(s)) return 'memo';
    return 'books';
  }

  // Which picture stands for a calendar block.
  function blockIcon(b, subjectName) {
    if (b.prep) return 'pencil';
    switch (b.type) {
      case 'study': return subjectIcon(b.subjectId, subjectName);
      case 'school': return 'school';
      case 'exam': return 'memo';
      case 'sleep': return 'moon';
      case 'review': return 'brain';
      case 'break': return b.long ? 'coffee' : 'tea';
      case 'rest': {
        const label = String(b.label || '').toLowerCase();
        if (/ăn|cơm|tối|trưa/.test(label)) return 'dinner';
        if (/dậy|sáng/.test(label)) return 'sunrise';
        if (/thi/.test(label)) return 'party';
        return 'headphone';
      }
      default: return 'sparkles';
    }
  }

  // Theme: light by default (the app is meant to feel bright); dark only when chosen.
  function prefs() { try { return (window.SFStorage && window.SFStorage.load('sf.prefs', {})) || {}; } catch (e) { return {}; } }
  function applyTheme() { document.documentElement.dataset.theme = prefs().theme === 'dark' ? 'dark' : 'light'; }
  function toggleTheme() {
    const p = prefs();
    p.theme = p.theme === 'dark' ? 'light' : 'dark';
    if (window.SFStorage) window.SFStorage.save('sf.prefs', p);
    applyTheme();
    return p.theme;
  }

  // Confetti: ~90 paper bits falling for 1.6 s, drawn on a temporary canvas. Respects reduced motion.
  function celebrate() {
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const canvas = document.createElement('canvas');
    canvas.className = 'confetti';
    canvas.width = innerWidth; canvas.height = innerHeight;
    document.body.appendChild(canvas);
    const ctx = canvas.getContext('2d');
    const colors = ['#1fa98d', '#34d1a6', '#ffd25a', '#ff8a5b', '#2f7fd8', '#e05297'];
    const bits = Array.from({ length: 90 }, () => ({
      x: innerWidth / 2 + (Math.random() - 0.5) * 160, y: innerHeight * 0.35,
      vx: (Math.random() - 0.5) * 14, vy: -Math.random() * 12 - 4,
      w: 6 + Math.random() * 6, h: 8 + Math.random() * 8, r: Math.random() * Math.PI, vr: (Math.random() - 0.5) * 0.3,
      c: colors[Math.floor(Math.random() * colors.length)],
    }));
    const start = performance.now();
    (function frame(t) {
      const k = (t - start) / 1600;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      bits.forEach(p => {
        p.vy += 0.35; p.x += p.vx; p.y += p.vy; p.r += p.vr;
        ctx.save(); ctx.globalAlpha = Math.max(0, 1 - k); ctx.translate(p.x, p.y); ctx.rotate(p.r);
        ctx.fillStyle = p.c; ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h); ctx.restore();
      });
      if (k < 1) requestAnimationFrame(frame); else canvas.remove();
    })(start);
  }

  window.UI = { emo, subjectIcon, blockIcon, applyTheme, toggleTheme, celebrate };
  window.celebrate = celebrate;
  applyTheme();
})();
