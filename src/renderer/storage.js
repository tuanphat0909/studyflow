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
  const state = bridge ? bridge.load() : null;
  const readOnly = Boolean(bridge && (!state || !state.ok));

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
    if (bridge) {
      if (readOnly) return fallback;
      return key in state.data ? copy(state.data[key]) : fallback;
    }
    try { const raw = localStorage.getItem(key); return raw ? JSON.parse(raw) : fallback; } catch (e) { return fallback; }
  }

  function save(key, value) {
    if (bridge) {
      if (readOnly) return;
      state.data[key] = copy(value);
      bridge.set(key, value);
      return;
    }
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* storage blocked: keep going in memory */ }
  }

  window.SFStorage = {
    load, save,
    readOnly,
    error: readOnly ? (state && state.error) || 'Không đọc được dữ liệu.' : '',
    recoveredFrom: state && state.recoveredFrom ? state.recoveredFrom : '',
    migrated,
    onChange: fn => listeners.push(fn),
  };
})();
