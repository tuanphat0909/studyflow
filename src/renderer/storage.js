/*
 * Storage for every StudyFlow page.
 * In the desktop app: the main process's data.json (durable, backed up daily).
 * In a plain browser (development): localStorage.
 *
 * If the desktop data cannot be read, the page runs READ-ONLY: it shows the
 * problem and never saves, so defaults can never overwrite the real data.
 */
(function () {
  'use strict';

  const bridge = window.studyflow && window.studyflow.store;
  const ALL_KEYS = ['sf.settings', 'sf.done', 'sf.fired', 'sf.goals', 'sf.resolved', 'sf.srs', 'sf.activity'];
  let state = null;
  let loadError = '';
  try { state = bridge ? bridge.load() : null; } catch (e) { loadError = String(e && e.message || e); }
  // Inside the desktop app a page without the bridge, or with data that is unexpectedly empty,
  // must NEVER quietly fall back to defaults (that is what showed a blank schedule twice).
  // Reload once; if it still fails, run read-only and say so.
  const isDesktop = /Electron/.test(navigator.userAgent);
  const brokenBridge = isDesktop && !bridge;
  const suspiciousEmpty = Boolean(bridge && state && state.ok && !state.firstRun && !state.data['sf.settings']);
  const broken = brokenBridge || suspiciousEmpty || Boolean(loadError);
  try {
    if (window.studyflow && window.studyflow.diag) {
      window.studyflow.diag({ page: location.pathname.split('/').pop(), bridge: Boolean(bridge), ok: Boolean(state && state.ok), firstRun: Boolean(state && state.firstRun),
        keys: state && state.data ? Object.keys(state.data).length : 0, hasSettings: Boolean(state && state.data && state.data['sf.settings']), loadError, broken });
    }
  } catch (e) { /* diagnostics must never break the page */ }
  let retried = false;
  try { retried = sessionStorage.getItem('sf.retried') === '1'; } catch (e) { retried = true; }
  if (broken && !retried) {
    try { sessionStorage.setItem('sf.retried', '1'); } catch (e) { /* no session storage: just stay read-only */ }
    setTimeout(() => location.reload(), 300);
  } else if (!broken) {
    try { sessionStorage.removeItem('sf.retried'); } catch (e) { /* ignore */ }
  }
  const readOnly = broken || Boolean(bridge && (!state || !state.ok));
  const brokenMessage = brokenBridge ? 'Trang không kết nối được với dữ liệu của app (đang dùng mặc định, sẽ KHÔNG lưu gì). Đóng hẳn app rồi mở lại; nếu vẫn bị, gửi file startup.log trong thư mục dữ liệu.'
    : suspiciousEmpty ? 'Dữ liệu đọc về trống bất thường (sẽ KHÔNG lưu gì để bảo vệ dữ liệu thật). Đóng hẳn app rồi mở lại.'
      : loadError ? 'Lỗi khi đọc dữ liệu: ' + loadError : '';

  // One-time move from the old localStorage into data.json (first run of the file store).
  let migrated = 0;
  if (bridge && state && state.ok && state.firstRun) {
    const old = {};
    ALL_KEYS.forEach(k => {
      try { const raw = localStorage.getItem(k); if (raw) old[k] = JSON.parse(raw); } catch (e) { /* skip unreadable key */ }
    });
    migrated = Object.keys(old).length;
    if (migrated) { Object.assign(state.data, old); bridge.setMany(old); }
  }

  const listeners = [];
  if (bridge) {
    bridge.onChange((key, value) => {
      if (state && state.ok) state.data[key] = value;
      listeners.forEach(fn => fn(key));
    });
  } else {
    window.addEventListener('storage', e => listeners.forEach(fn => fn(e.key)));
  }

  const copy = v => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

  function load(key, fallback) {
    if (bridge || isDesktop) {
      if (readOnly) return fallback;
      return key in state.data ? copy(state.data[key]) : fallback;
    }
    try { const raw = localStorage.getItem(key); return raw ? JSON.parse(raw) : fallback; } catch (e) { return fallback; }
  }

  function save(key, value) {
    if (bridge || isDesktop) {
      if (readOnly || !bridge) return;
      state.data[key] = copy(value);
      bridge.set(key, value);
      return;
    }
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* storage blocked: keep going in memory */ }
  }

  window.SFStorage = {
    load, save,
    readOnly,
    error: readOnly ? brokenMessage || (state && state.error) || 'Không đọc được dữ liệu.' : '',
    recoveredFrom: state && state.recoveredFrom ? state.recoveredFrom : '',
    migrated,
    onChange: fn => listeners.push(fn),
  };
})();
