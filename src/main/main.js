/*
 * Electron main process: owns the window, the tray icon, native notifications
 * and the "start with Windows" setting. All planning logic stays in the renderer
 * (src/core/scheduler.js) so the app also runs in a plain browser for development.
 */
const { app, BrowserWindow, Tray, Menu, Notification, ipcMain, nativeImage, shell, dialog, safeStorage } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { listPacks, listCurricula, curriculumPaths } = require('./packs');
const { readMaterial } = require('./materials');
const AI = require('./ai');
const Outline = require('../core/outline');
const { createStore } = require('./store');

// ---------- durable data (see store.js for why this is not localStorage) ----------
const STORE_KEY = /^sf\.[a-z]+$/;
let store = null;
let storeState = null;
function localDay() {
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
function openStore() {
  const packs = readConfig().packsDir;
  // Backups are mirrored next to the packs folder, i.e. inside the user's own study folder.
  // A run with its own --user-data-dir (checks on a copy of the data) must never write into the
  // user's real backup folder: it would replace today's real backup with the copy.
  const ownDataDir = process.argv.some(a => a.startsWith('--user-data-dir'));
  const mirrorDir = packs && !ownDataDir ? path.join(path.dirname(packs), 'backups') : '';
  store = createStore({ dir: app.getPath('userData'), mirrorDir, today: localDay });
  storeState = store.load();
  startupLog('start', {
    version: app.getVersion(), argv: process.argv.slice(1), cwd: process.cwd(), userData: app.getPath('userData'),
    store: { ok: storeState.ok, firstRun: Boolean(storeState.firstRun), keys: storeState.data ? Object.keys(storeState.data).length : 0,
      evening: storeState.data && storeState.data['sf.settings'] ? storeState.data['sf.settings'].eveningStart : null,
      recoveredFrom: storeState.recoveredFrom || '', error: storeState.error || '' },
    packsDir: packs || '(default)',
  });
}

// One line per event in <userData>/startup.log (last 300 lines): what each start and each page
// actually saw. Two "blank schedule" reports could not be reproduced; next time there is evidence.
function startupLog(event, info) {
  try {
    const file = path.join(app.getPath('userData'), 'startup.log');
    const line = new Date().toISOString() + ' ' + event + ' ' + JSON.stringify(info) + '\n';
    let old = '';
    try { old = fs.readFileSync(file, 'utf8'); } catch (e) { /* first line */ }
    fs.writeFileSync(file, old.split('\n').filter(Boolean).slice(-299).join('\n') + (old ? '\n' : '') + line);
  } catch (e) { /* logging must never stop the app */ }
}
function broadcast(sender, key, value) {
  BrowserWindow.getAllWindows().forEach(w => {
    if (!w.isDestroyed() && w.webContents !== sender) w.webContents.send('store:changed', key, value);
  });
}

// Files the user picked in a dialog this session: the page may only ask to read these.
const pickedFiles = new Set();
async function readPicked(paths) {
  const list = (Array.isArray(paths) ? paths : []).filter(p => pickedFiles.has(p));
  const materials = [];
  const errors = [];
  for (const p of list) {
    try { materials.push(await readMaterial(p)); } catch (e) { errors.push(path.basename(p) + ': ' + e.message); }
  }
  return { materials, errors };
}
function aiClient() {
  const key = AI.loadKey(safeStorage, app.getPath('userData'));
  if (!key) throw new Error('Chưa có API key. Thêm key trong Cài đặt → AI.');
  const Anthropic = require('@anthropic-ai/sdk');
  return new (Anthropic.default || Anthropic)({ apiKey: key });
}
async function withAi(job) {
  const Anthropic = require('@anthropic-ai/sdk');
  try { return { ok: true, value: await job(aiClient()) }; } catch (e) { return { ok: false, error: AI.friendlyError(e, Anthropic.default || Anthropic) }; }
}

const APP_ID = 'com.tuanphat.studyflow';
const ASSETS = path.join(__dirname, '..', '..', 'assets');

// --hidden: start quietly in the tray (main window hidden). Windows the user opens later
// (lesson, practice) still show. --no-windows: never show any window (automated checks only).
const NO_WINDOWS = process.argv.includes('--no-windows');
const START_HIDDEN = NO_WINDOWS || process.argv.includes('--hidden');
let win = null;
let tray = null;
let quitting = false;
let trayHintShown = false;

// A second launch (e.g. clicking the shortcut while it already runs in the tray)
// should focus the existing window, not start another copy with its own reminders.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', showWindow);
  app.whenReady().then(start);
}

// Windows needs an AppUserModelID for toast notifications to show the app name and icon.
app.setAppUserModelId(APP_ID);

function start() {
  Menu.setApplicationMenu(null);
  openStore();      // before any window: pages read it synchronously on load
  registerIpc();
  createWindow();
  createTray();
  if (app.isPackaged && !app.getLoginItemSettings().openAtLogin && !hasAskedAutostart()) {
    setAutostart(true); // first run of the installed app: start with Windows by default
  }
}

function createWindow() {
  win = new BrowserWindow({
    width: 1180,
    height: 880,
    minWidth: 420,
    minHeight: 560,
    title: 'StudyFlow',
    icon: path.join(ASSETS, 'icon.png'),
    backgroundColor: '#141513',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      // Reminders run on a 1s timer in the renderer; without this Chromium slows
      // timers in hidden windows and a reminder could arrive a minute late.
      backgroundThrottling: false,
    },
  });

  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  // --hidden / --no-windows: start in the tray without showing the main window.
  win.once('ready-to-show', () => { if (!START_HIDDEN) win.show(); });

  // Closing hides to the tray so reminders keep working; "Thoát" in the tray quits for real.
  win.on('close', event => {
    if (quitting) return;
    event.preventDefault();
    win.hide();
    if (!trayHintShown) {
      trayHintShown = true;
      notify('StudyFlow vẫn đang chạy', 'App nằm dưới khay hệ thống để tiếp tục nhắc giờ. Chuột phải icon để thoát hẳn.');
    }
  });

  // Links (if any are ever added) open in the real browser, never inside the app window.
  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });
}

function createTray() {
  tray = new Tray(nativeImage.createFromPath(path.join(ASSETS, 'tray.png')));
  tray.setToolTip('StudyFlow');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Mở StudyFlow', click: showWindow },
    { type: 'separator' },
    { label: 'Thoát', click: () => { quitting = true; app.quit(); } },
  ]));
  tray.on('click', showWindow);
}

function showWindow() {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function notify(title, body) {
  if (!Notification.isSupported()) return;
  const n = new Notification({ title, body, icon: path.join(ASSETS, 'icon.png') });
  n.on('click', showWindow);
  n.show();
}

// ---------- start with Windows ----------
function loginItemOptions(enabled) {
  // In development the executable is electron.exe, so the app folder must be passed as an argument.
  return app.isPackaged
    ? { openAtLogin: enabled }
    : { openAtLogin: enabled, path: process.execPath, args: [path.resolve(__dirname, '..', '..')] };
}
function setAutostart(enabled) {
  app.setLoginItemSettings(loginItemOptions(enabled));
  markAskedAutostart();
  return getAutostart();
}
function getAutostart() {
  return app.getLoginItemSettings(loginItemOptions(true)).openAtLogin;
}

// Remember that the default was applied once, so turning it off in Settings sticks.
const flagFile = () => path.join(app.getPath('userData'), 'autostart-initialized');
function hasAskedAutostart() { return fs.existsSync(flagFile()); }
function markAskedAutostart() {
  try { fs.writeFileSync(flagFile(), new Date().toISOString()); } catch (e) { /* not critical */ }
}

// ---------- app config (main-process only: paths the page must not choose freely) ----------
const configFile = () => path.join(app.getPath('userData'), 'config.json');
function readConfig() {
  try { return JSON.parse(fs.readFileSync(configFile(), 'utf8')); } catch (e) { return {}; }
}
function writeConfig(patch) {
  const next = Object.assign(readConfig(), patch);
  fs.writeFileSync(configFile(), JSON.stringify(next, null, 2));
  return next;
}
function packsDir() {
  return readConfig().packsDir || path.join(app.getPath('userData'), 'packs');
}

// ---------- study windows ----------
const practiceWindows = new Map();
function openPractice(subjectId, tag) {
  const key = String(subjectId);
  const existing = practiceWindows.get(key);
  const query = { subject: key, tag: tag ? String(tag) : '' };
  if (existing && !existing.isDestroyed()) {
    existing.loadFile(path.join(__dirname, '..', 'renderer', 'practice.html'), { query });
    if (!NO_WINDOWS) { existing.show(); existing.focus(); }
    return;
  }
  const w = new BrowserWindow({
    show: !NO_WINDOWS,
    width: 980, height: 820, minWidth: 420, minHeight: 520, title: 'StudyFlow · Ôn tập',
    icon: path.join(ASSETS, 'icon.png'), backgroundColor: '#141513',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  w.loadFile(path.join(__dirname, '..', 'renderer', 'practice.html'), { query });
  w.on('closed', () => practiceWindows.delete(key));
  practiceWindows.set(key, w);
}

// The lesson window: today's lesson for one subject, opened from a calendar session.
const lessonWindows = new Map();
function openLesson(subjectId, date) {
  const key = subjectId;
  const query = { subject: subjectId, date };
  const existing = lessonWindows.get(key);
  if (existing && !existing.isDestroyed()) {
    existing.loadFile(path.join(__dirname, '..', 'renderer', 'lesson.html'), { query });
    if (!NO_WINDOWS) { existing.show(); existing.focus(); }
    return;
  }
  const w = new BrowserWindow({
    show: !NO_WINDOWS, width: 1040, height: 880, minWidth: 420, minHeight: 520, title: 'StudyFlow · Buổi học',
    icon: path.join(ASSETS, 'icon.png'), backgroundColor: '#141513',
    // Automated checks (--no-windows) never show the window; without this the games' animation
    // frames would not run there. A shown window is unaffected.
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: !NO_WINDOWS },
  });
  w.loadFile(path.join(__dirname, '..', 'renderer', 'lesson.html'), { query });
  w.on('closed', () => lessonWindows.delete(key));
  lessonWindows.set(key, w);
}

// An external study app (e.g. Hanaso) runs in its own window with no access to StudyFlow's bridge.
function openExternal(subjectId, route) {
  const pack = listPacks(packsDir()).find(p => p.subjectId === subjectId && p.external);
  if (!pack) return false;
  const w = new BrowserWindow({
    show: !NO_WINDOWS,
    width: 1200, height: 860, title: pack.external.title, icon: path.join(ASSETS, 'icon.png'),
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  // Optional in-app route of the external study app, e.g. #vocab-4 or #qa-5 (Hanasō's hash router).
  const hash = /^#[a-z]+(?:-[0-9a-z-]+)?$/i.test(String(route || '')) ? String(route).slice(1) : '';
  w.loadFile(pack.external.path, hash ? { hash } : undefined);
  w.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
  return true;
}

// ---------- IPC (the only things the renderer is allowed to ask for) ----------
function registerIpc() {
  // Read synchronously at page start, so the first render already has the real data.
  ipcMain.on('store:load', e => { e.returnValue = storeState; });
  ipcMain.handle('store:set', (e, key, value) => {
    if (!storeState.ok) return { ok: false, error: storeState.error };
    if (!STORE_KEY.test(String(key))) return { ok: false, error: 'invalid key' };
    try {
      store.set(key, value);
      storeState.data[key] = value;
      broadcast(e.sender, key, value);
      return { ok: true };
    } catch (err) { return { ok: false, error: err.message }; }
  });
  ipcMain.handle('store:set-many', (e, values) => {
    if (!storeState.ok) return { ok: false, error: storeState.error };
    const clean = {};
    Object.keys(values || {}).filter(k => STORE_KEY.test(k)).forEach(k => { clean[k] = values[k]; });
    try { store.setMany(clean); Object.assign(storeState.data, clean); return { ok: true }; } catch (err) { return { ok: false, error: err.message }; }
  });

  ipcMain.handle('packs:list', () => ({ dir: packsDir(), packs: listPacks(packsDir()), curricula: listCurricula(packsDir()) }));
  // Open an exam folder or notes file, but only one that a curriculum names and that exists.
  ipcMain.handle('path:open', (_e, target) => {
    const resolved = path.resolve(String(target || ''));
    if (!curriculumPaths(listCurricula(packsDir())).has(resolved) || !fs.existsSync(resolved)) return 'not allowed';
    return shell.openPath(resolved);
  });
  ipcMain.on('lesson:open', (_e, p) => { if (p && typeof p.subjectId === 'string') openLesson(p.subjectId, String(p.date || '')); });
  ipcMain.handle('packs:choose-dir', async () => {
    const result = await dialog.showOpenDialog(win, { title: 'Chọn thư mục gói ôn tập', properties: ['openDirectory'] });
    if (result.canceled || !result.filePaths[0]) return { dir: packsDir() };
    writeConfig({ packsDir: result.filePaths[0] });
    return { dir: packsDir() };
  });
  ipcMain.handle('packs:open-dir', () => {
    fs.mkdirSync(packsDir(), { recursive: true });
    return shell.openPath(packsDir());
  });
  ipcMain.on('practice:open', (_e, p) => { if (p && typeof p.subjectId === 'string') openPractice(p.subjectId, p.tag); });
  ipcMain.handle('external:open', (_e, subjectId, route) => openExternal(String(subjectId), route));

  // ----- materials -> units (offline) -----
  ipcMain.handle('materials:pick', async () => {
    const result = await dialog.showOpenDialog(win, {
      title: 'Chọn tài liệu môn học',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Tài liệu', extensions: ['pdf', 'docx', 'pptx', 'txt', 'md'] }],
    });
    if (result.canceled) return [];
    result.filePaths.forEach(p => pickedFiles.add(p));
    return result.filePaths.map(p => ({ path: p, name: path.basename(p) }));
  });
  ipcMain.handle('materials:outline', async (_e, paths) => {
    const { materials, errors } = await readPicked(paths);
    const r = Outline.unitsFromDocuments(materials);
    return { units: r.units, methods: r.methods, errors };
  });

  // ----- AI (user's own key, encrypted at rest) -----
  ipcMain.handle('ai:status', () => ({
    available: safeStorage.isEncryptionAvailable(),
    hasKey: Boolean(AI.loadKey(safeStorage, app.getPath('userData'))),
    model: AI.MODEL,
  }));
  ipcMain.handle('ai:set-key', (_e, key) => {
    try { AI.saveKey(safeStorage, app.getPath('userData'), key); return { ok: true }; } catch (e) { return { ok: false, error: e.message }; }
  });
  ipcMain.handle('ai:clear-key', () => { AI.clearKey(app.getPath('userData')); return { ok: true }; });
  ipcMain.handle('ai:units', async (_e, p) => {
    const { materials, errors } = await readPicked(p && p.paths);
    if (!materials.length) return { ok: false, error: errors[0] || 'Chưa chọn tài liệu.' };
    return withAi(client => AI.analyzeUnits(client, materials, String(p.subjectName || '')));
  });
  ipcMain.handle('ai:pack', async (_e, p) => {
    const { materials, errors } = await readPicked(p && p.paths);
    if (!materials.length) return { ok: false, error: errors[0] || 'Chưa chọn tài liệu.' };
    const subject = { id: String(p.subjectId || 'subject').replace(/[^a-z0-9_-]/gi, ''), name: String(p.subjectName || '') };
    return withAi(async client => {
      const pack = await AI.generatePack(client, materials, subject);
      fs.mkdirSync(packsDir(), { recursive: true });
      const file = path.join(packsDir(), pack.id + '.json');
      fs.writeFileSync(file, JSON.stringify(pack, null, 1));
      return { file, cards: pack.cards.length, problems: pack.problems.length };
    });
  });
  ipcMain.on('notify', (_event, payload) => {
    if (!payload || typeof payload.title !== 'string') return;
    notify(payload.title.slice(0, 120), String(payload.body || '').slice(0, 300));
  });
  ipcMain.handle('autostart:get', () => getAutostart());
  ipcMain.handle('autostart:set', (_event, enabled) => setAutostart(Boolean(enabled)));
  ipcMain.handle('app:info', () => ({ version: app.getVersion(), packaged: app.isPackaged }));
  ipcMain.on('diag', (_e, info) => startupLog('page', info && typeof info === 'object' ? info : { info: String(info) }));
}

app.on('before-quit', () => { quitting = true; });
app.on('window-all-closed', () => { /* stay alive in the tray */ });
