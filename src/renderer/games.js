/*
 * Arcade mini games for vocabulary and kanji (no libraries, no images: shapes are CSS).
 *
 *   balloon  4 balloons rise; pop the one with the answer before it flies away. Faster as you score.
 *   mole     3 moles pop out of 9 holes holding options; hit the right one before it hides.
 *   rain     words fall; press the button with their meaning before they reach the ground.
 *
 * Every game takes the same shape of input and reports each answer, so the lesson page decides
 * what is asked (meaning → word, kanji → meaning…) and records it (SRS, mistakes, score):
 *   Games.run(kind, host, {
 *     next(): { id, prompt, right, options[] , say }   (balloon, mole: one question at a time)
 *     items: [{ id, jp, vi, say }]                      (rain: the pool of words that may fall)
 *     goal, onResult(item, ok), onEnd({ right, wrong, combo }), speak(text) })
 * Keys: 1–4 pick a balloon / mole, 1–6 a rain button. The game stops by itself when its host
 * leaves the page (another section opened).
 */
(function () {
  'use strict';

  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const shuffle = list => { const a = list.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const sfx = () => (window.UI && window.UI.sfx) || { good() {}, bad() {}, pop() {}, combo() {} };
  const COLORS = ['#ff7a8a', '#ffb347', '#5bc8f5', '#8be08b', '#c59bff', '#ffd25a'];

  // Shared bits: score line, a running loop that stops when the host is gone, key handling.
  function frame(host, opts, title) {
    const st = { right: 0, wrong: 0, combo: 0, best: 0, over: false, keys: null };
    host.innerHTML = '<div class="game-hud"><strong>' + esc(title) + '</strong><span class="g-score">0/' + opts.goal + '</span><span class="g-combo"></span></div><div class="game-body"></div>';
    const body = host.querySelector('.game-body');
    const hud = () => {
      host.querySelector('.g-score').textContent = st.right + '/' + opts.goal;
      host.querySelector('.g-combo').textContent = st.combo >= 3 ? 'Combo x' + st.combo : '';
    };
    const result = (item, ok) => {
      if (ok) { st.right++; st.combo++; st.best = Math.max(st.best, st.combo); if (st.combo >= 3) sfx().combo(st.combo); else sfx().pop(); }
      else { st.wrong++; st.combo = 0; sfx().bad(); }
      hud();
      if (opts.onResult) opts.onResult(item, ok);
    };
    const end = () => {
      if (st.over) return;
      st.over = true;
      if (st.keys) document.removeEventListener('keydown', st.keys);
      if (opts.onEnd) opts.onEnd({ right: st.right, wrong: st.wrong, combo: st.best });
    };
    const alive = () => !st.over && host.isConnected && !(opts.paused && opts.paused());
    const gone = () => st.over || !host.isConnected;
    // Animation frames drive the game; a backup timer steps it when the page is visible but no
    // frame came for 100 ms (some windows paint rarely). A minimized window (page hidden) gets
    // neither, so the game pauses while nobody can see it.
    const loop = step => {
      let last = performance.now();
      const run = now => {
        const dt = Math.min(0.12, Math.max(0, (now - last) / 1000));
        last = now;
        if (alive()) step(dt);
      };
      const tick = () => {
        if (gone()) { if (st.keys) document.removeEventListener('keydown', st.keys); return; }
        run(performance.now());
        requestAnimationFrame(tick);
      };
      const backup = setInterval(() => {
        if (gone()) { clearInterval(backup); return; }
        if (document.visibilityState === 'visible' && performance.now() - last > 100) run(performance.now());
      }, 50);
      requestAnimationFrame(tick);
    };
    const onKeys = fn => {
      st.keys = e => { if (gone()) return; if (e.target.closest && e.target.closest('input, textarea')) return; fn(e); };
      document.addEventListener('keydown', st.keys);
    };
    return { st, body, result, end, loop, onKeys, done: () => st.right >= opts.goal };
  }

  // ---------- balloon ----------
  function balloon(host, opts) {
    const g = frame(host, opts, 'Bắn bóng bay');
    g.body.innerHTML = '<div class="g-prompt"></div><div class="arena sky"></div><p class="g-fb muted small">Bấm vào quả bóng có đáp án (hoặc phím 1–4).</p>';
    const arena = g.body.querySelector('.arena');
    const prompt = g.body.querySelector('.g-prompt');
    const fb = g.body.querySelector('.g-fb');
    let wave = null;
    const start = () => {
      if (g.done()) return g.end();
      const q = opts.next();
      prompt.textContent = q.prompt;
      arena.innerHTML = '';
      const H = arena.clientHeight || 320;
      const W = arena.clientWidth || 600;
      const lanes = shuffle([0, 1, 2, 3]);
      const colors = shuffle(COLORS);
      // Speeds up as you score, gently, and stops getting faster after a while.
      const speed = Math.min(80, 50 + g.st.right * 2.2);
      wave = { q, done: false, bs: q.options.map((text, j) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'balloon';
        b.style.setProperty('--b', colors[j]);
        b.innerHTML = '<span class="b-num">' + (j + 1) + '</span><span class="b-text' + (text.length > 4 ? ' long' : '') + '">' + esc(text) + '</span>';
        b._text = text;
        b._y = H + 10 + Math.random() * 60;
        b._v = speed * (0.85 + Math.random() * 0.3);
        b.style.left = Math.max(4, (lanes[j] + 0.5) * (W / 4) - 44) + 'px';
        b.style.transform = 'translateY(' + b._y + 'px)';
        b.addEventListener('click', () => tap(b));
        arena.appendChild(b);
        return b;
      }) };
    };
    const target = () => wave.bs.find(b => b._text === wave.q.right);
    const tap = b => {
      if (!wave || wave.done) return;
      wave.done = true;
      const ok = b._text === wave.q.right;
      if (opts.speak && wave.q.say) opts.speak(wave.q.say);
      if (ok) { b.classList.add('pop'); fb.textContent = '✓ ' + wave.q.prompt + ' = ' + wave.q.right; fb.className = 'g-fb ok'; }
      else { b.classList.add('wrong'); target().classList.add('hint'); fb.textContent = '✗ ' + wave.q.prompt + ' = ' + wave.q.right; fb.className = 'g-fb no'; }
      g.result(wave.q, ok);
      setTimeout(start, ok ? 450 : 1300);
    };
    g.onKeys(e => { if (/^[1-4]$/.test(e.key) && wave && !wave.done && wave.bs[e.key - 1]) tap(wave.bs[e.key - 1]); });
    g.loop(dt => {
      if (!wave || wave.done) return;
      wave.bs.forEach(b => { b._y -= b._v * dt; b.style.transform = 'translateY(' + b._y + 'px)'; });
      const t = target();
      if (t && t._y < -100) {
        // The right balloon flew away: a miss.
        wave.done = true;
        fb.textContent = '✗ Bay mất rồi! ' + wave.q.prompt + ' = ' + wave.q.right; fb.className = 'g-fb no';
        if (opts.speak && wave.q.say) opts.speak(wave.q.say);
        g.result(wave.q, false);
        setTimeout(start, 1300);
      }
    });
    start();
  }

  // ---------- whack-a-mole ----------
  function mole(host, opts) {
    const g = frame(host, opts, 'Đập chuột');
    g.body.innerHTML = '<div class="g-prompt"></div><div class="arena field"><div class="holes">' +
      Array.from({ length: 9 }, () => '<div class="hole"><button type="button" class="mole"><span class="m-num"></span><span class="m-sign"></span></button></div>').join('') +
      '</div></div><p class="g-fb muted small">Đập con chuột cầm đáp án đúng trước khi nó trốn (phím 1–3).</p>';
    const holes = Array.from(g.body.querySelectorAll('.hole'));
    const prompt = g.body.querySelector('.g-prompt');
    const fb = g.body.querySelector('.g-fb');
    let rd = null;
    const down = () => holes.forEach(h => h.classList.remove('up', 'hit', 'wrong', 'hint'));
    const round = () => {
      if (g.done()) return g.end();
      down();
      const q = opts.next();
      prompt.textContent = q.prompt;
      const opts3 = shuffle([q.right].concat(shuffle(q.options.filter(o => o !== q.right)).slice(0, 2)));
      const picked = shuffle(holes).slice(0, opts3.length);
      rd = { q, t: 0, stay: Math.max(1.6, 3.4 - g.st.right * 0.1), done: false, picked };
      picked.forEach((h, j) => {
        h._text = opts3[j];
        h.querySelector('.m-sign').textContent = opts3[j];
        h.querySelector('.m-sign').classList.toggle('long', opts3[j].length > 4);
        h.querySelector('.m-num').textContent = j + 1;
        setTimeout(() => h.classList.add('up'), Math.random() * 200);
      });
    };
    const settle = (h, ok, why) => {
      rd.done = true;
      if (opts.speak && rd.q.say) opts.speak(rd.q.say);
      if (h) h.classList.add(ok ? 'hit' : 'wrong');
      if (!ok) { const t = rd.picked.find(x => x._text === rd.q.right); if (t) t.classList.add('hint'); }
      fb.textContent = (ok ? '✓ ' : '✗ ' + (why || '')) + rd.q.prompt + ' = ' + rd.q.right;
      fb.className = 'g-fb ' + (ok ? 'ok' : 'no');
      g.result(rd.q, ok);
      setTimeout(round, ok ? 500 : 1400);
    };
    holes.forEach(h => h.querySelector('.mole').addEventListener('click', () => {
      if (!rd || rd.done || !h.classList.contains('up')) return;
      settle(h, h._text === rd.q.right);
    }));
    g.onKeys(e => { if (/^[1-3]$/.test(e.key) && rd && !rd.done && rd.picked[e.key - 1]) settle(rd.picked[e.key - 1], rd.picked[e.key - 1]._text === rd.q.right); });
    g.loop(dt => {
      if (!rd || rd.done) return;
      rd.t += dt;
      if (rd.t > rd.stay) { down(); settle(null, false, 'Trốn mất rồi! '); }
    });
    round();
  }

  // ---------- word rain ----------
  function rain(host, opts) {
    const g = frame(host, opts, 'Mưa chữ');
    g.body.innerHTML = '<div class="arena rain"><div class="ground"></div></div><div class="rain-btns"></div><p class="g-fb muted small">Bấm đúng nghĩa để phá giọt mưa trước khi chạm đất (phím 1–6).</p>';
    const arena = g.body.querySelector('.arena');
    const btns = g.body.querySelector('.rain-btns');
    const fb = g.body.querySelector('.g-fb');
    const pool = opts.items.slice();
    let drops = [];
    let spawnIn = 0.4;
    // Six buttons; a falling word is always one of the six, so an answer is always on screen.
    let set = shuffle(pool).slice(0, Math.min(6, pool.length));
    const falling = it => drops.some(d => d.it === it);
    const fresh = () => { const c = shuffle(pool.filter(x => !set.includes(x))); return c[0] || null; };
    const paint = () => {
      btns.innerHTML = set.map((it, j) => '<button type="button" class="rain-btn" data-j="' + j + '"><span class="b-num">' + (j + 1) + '</span>' + esc(it.vi) + '</button>').join('');
      btns.querySelectorAll('.rain-btn').forEach(b => b.addEventListener('click', () => press(Number(b.dataset.j))));
    };
    const replace = j => {
      const it = set[j];
      if (falling(it) || pool.length <= 6) return;
      const n = fresh();
      if (n) { set[j] = n; paint(); }
    };
    const remove = (d, cls) => { drops = drops.filter(x => x !== d); d.el.classList.add(cls); setTimeout(() => d.el.remove(), 350); };
    const spawn = () => {
      if (drops.length >= 3 || g.done()) return;
      const cand = set.filter(it => !falling(it));
      if (!cand.length) return;
      const it = cand[Math.floor(Math.random() * cand.length)];
      const el = document.createElement('div');
      el.className = 'drop';
      el.textContent = it.jp;
      const W = arena.clientWidth || 600;
      el.style.left = (20 + Math.random() * Math.max(40, W - 160)) + 'px';
      arena.appendChild(el);
      drops.push({ it, el, y: -40, v: 34 + g.st.right * 2.2 });
    };
    const press = j => {
      const it = set[j];
      if (!it) return;
      const d = drops.slice().sort((a, b) => b.y - a.y).find(x => x.it === it);
      if (d) {
        remove(d, 'burst');
        if (opts.speak) opts.speak(it.say || it.jp);
        fb.textContent = '✓ ' + it.jp + ' = ' + it.vi; fb.className = 'g-fb ok';
        g.result(it, true);
        setTimeout(() => replace(j), 300);
        if (g.done()) setTimeout(g.end, 400);
      } else {
        // Pressed a meaning that is not falling: a miss on the lowest drop (the one in danger).
        const low = drops.slice().sort((a, b) => b.y - a.y)[0];
        const b = btns.querySelector('[data-j="' + j + '"]');
        if (b) { b.classList.add('wrong'); setTimeout(() => b.classList.remove('wrong'), 400); }
        sfx().bad();
        if (low) { fb.textContent = '✗ ' + low.it.jp + ' = ' + low.it.vi; fb.className = 'g-fb no'; }
      }
    };
    g.onKeys(e => { if (/^[1-6]$/.test(e.key)) press(Number(e.key) - 1); });
    paint();
    g.loop(dt => {
      spawnIn -= dt;
      if (spawnIn <= 0) { spawn(); spawnIn = Math.max(0.9, 2.2 - g.st.right * 0.05); }
      const H = (arena.clientHeight || 340) - 46;
      drops.slice().forEach(d => {
        d.y += d.v * dt;
        d.el.style.transform = 'translateY(' + d.y + 'px)';
        if (d.y >= H) {
          remove(d, 'splash');
          fb.textContent = '✗ Chạm đất! ' + d.it.jp + ' = ' + d.it.vi; fb.className = 'g-fb no';
          if (opts.speak) opts.speak(d.it.say || d.it.jp);
          g.result(d.it, false);
          const j = set.indexOf(d.it);
          if (j >= 0) setTimeout(() => replace(j), 300);
        }
      });
    });
  }

  const KINDS = { balloon, mole, rain };
  window.Games = {
    run(kind, host, opts) { (KINDS[kind] || balloon)(host, opts); },
    names: { balloon: 'Bắn bóng bay', mole: 'Đập chuột', rain: 'Mưa chữ' },
  };
})();
