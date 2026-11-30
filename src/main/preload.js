/*
 * Preload: the narrow, explicit bridge between the page and Electron.
 * The page never gets Node or ipcRenderer directly, only these functions,
 * so a bug in page code cannot be turned into access to the file system.
 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('studyflow', {
  store: {
    load: () => ipcRenderer.sendSync('store:load'),
    set: (key, value) => ipcRenderer.invoke('store:set', key, value),
    setMany: values => ipcRenderer.invoke('store:set-many', values),
    onChange: callback => ipcRenderer.on('store:changed', (_e, key, value) => callback(key, value)),
  },
  notify: (title, body) => ipcRenderer.send('notify', { title, body }),
  diag: info => ipcRenderer.send('diag', info),
  getAutostart: () => ipcRenderer.invoke('autostart:get'),
  setAutostart: enabled => ipcRenderer.invoke('autostart:set', enabled),
  appInfo: () => ipcRenderer.invoke('app:info'),
  listPacks: () => ipcRenderer.invoke('packs:list'),
  choosePacksDir: () => ipcRenderer.invoke('packs:choose-dir'),
  openPacksDir: () => ipcRenderer.invoke('packs:open-dir'),
  openPractice: (subjectId, tag) => ipcRenderer.send('practice:open', { subjectId, tag }),
  openExternal: (subjectId, route) => ipcRenderer.invoke('external:open', subjectId, route),
  openLesson: (subjectId, date) => ipcRenderer.send('lesson:open', { subjectId, date }),
  openPath: target => ipcRenderer.invoke('path:open', target),
  pickMaterials: () => ipcRenderer.invoke('materials:pick'),
  outlineMaterials: paths => ipcRenderer.invoke('materials:outline', paths),
  aiStatus: () => ipcRenderer.invoke('ai:status'),
  aiSetKey: key => ipcRenderer.invoke('ai:set-key', key),
  aiClearKey: () => ipcRenderer.invoke('ai:clear-key'),
  aiUnits: (paths, subjectName) => ipcRenderer.invoke('ai:units', { paths, subjectName }),
  aiPack: (paths, subjectId, subjectName) => ipcRenderer.invoke('ai:pack', { paths, subjectId, subjectName }),
});
