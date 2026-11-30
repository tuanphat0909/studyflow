/*
 * Durable app data: one JSON file owned by the main process.
 *
 * Why not localStorage: when Chromium's storage could not be opened, the page
 * silently saw nothing and showed default settings; any edit would then have
 * overwritten the real data. Here:
 *   - writes are atomic (write a temp file, then rename over the old one)
 *   - one backup per day is kept (and mirrored to the user's study folder)
 *   - a corrupted file is recovered from the newest backup
 *   - if nothing can be read, load() reports an ERROR; it never returns "empty"
 *   - a missing file is a first run only when no backup exists anywhere
 */
const fs = require('node:fs');
const path = require('node:path');

function createStore({ dir, mirrorDir = '', keep = 30, today }) {
  const file = path.join(dir, 'data.json');
  const backupDir = path.join(dir, 'backups');
  let data = null;

  function readJson(p) { return JSON.parse(fs.readFileSync(p, 'utf8')); }
  function backupsNewestFirst(folder) {
    try {
      return fs.readdirSync(folder).filter(f => /^data-\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort().reverse().map(f => path.join(folder, f));
    } catch (e) { return []; }
  }

  function allBackups() {
    return backupsNewestFirst(backupDir).concat(mirrorDir ? backupsNewestFirst(mirrorDir) : []);
  }
  function recover() {
    for (const candidate of allBackups()) {
      try {
        data = readJson(candidate);
        writeAtomic(file, data);
        return { ok: true, data, recoveredFrom: candidate };
      } catch (inner) { /* try the next backup */ }
    }
    return null;
  }

  function load() {
    if (!fs.existsSync(file)) {
      // A missing data file is only a first run when there has NEVER been data. If any backup
      // exists, the file was lost or could not be seen (locked, restricted process): restore it
      // instead of starting from defaults, which the first edit would save over the real data.
      if (allBackups().length) {
        const restored = recover();
        if (restored) return restored;
        data = null;
        return { ok: false, error: 'Không thấy dữ liệu (' + file + ') và không đọc được bản sao lưu. App sẽ không ghi gì để tránh mất dữ liệu.' };
      }
      data = {};
      return { ok: true, data, firstRun: true };
    }
    try {
      data = readJson(file);
      return { ok: true, data };
    } catch (e) {
      const restored = recover();
      if (restored) return restored;
      data = null;
      return { ok: false, error: 'Không đọc được dữ liệu (' + file + '). App sẽ không ghi gì để tránh mất dữ liệu.' };
    }
  }

  function writeAtomic(target, value) {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const tmp = target + '.' + process.pid + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(value));
    fs.renameSync(tmp, target);
  }

  function backup() {
    const name = 'data-' + today() + '.json';
    for (const folder of [backupDir, mirrorDir].filter(Boolean)) {
      try {
        writeAtomic(path.join(folder, name), data);
        backupsNewestFirst(folder).slice(keep).forEach(old => fs.unlinkSync(old));
      } catch (e) { /* a missing mirror (e.g. drive unplugged) must not block saving */ }
    }
  }

  function persist() {
    writeAtomic(file, data);
    backup();
  }

  function ensureLoaded() {
    if (data === null) {
      const r = load();
      if (!r.ok) throw new Error(r.error);
    }
  }

  return {
    load,
    set(key, value) { ensureLoaded(); data[key] = value; persist(); },
    setMany(values) { ensureLoaded(); Object.assign(data, values); persist(); },
    file,
  };
}

module.exports = { createStore };
