// The page's only way to reach the app: read/change the inventory, photos, product links, AI, sharing.
const { ipcRenderer, contextBridge } = require('electron');
const call = (name) => (...a) => ipcRenderer.invoke(name, ...a);

contextBridge.exposeInMainWorld('desk', {
  os: process.platform,
  boot: call('boot'),
  apply: call('apply'),
  setSettings: call('settings:set'),
  setKey: call('ai:setKey'),
  clearKey: call('ai:clearKey'),
  identify: call('ai:identify'),
  inspect: call('link:inspect'),
  photoFromBytes: call('photo:fromBytes'),
  pickPhoto: call('photo:pick'),
  open: call('open'),
  openFolder: call('folder'),
  showInstaller: call('installer:show'),
  exportFile: call('file:export'),
  importFile: call('file:import'),
  importPath: call('file:importPath'),
  shareChoose: call('share:choose'),
  shareStop: call('share:stop'),
  onState: (fn) => ipcRenderer.on('state', (e, s) => fn(s)),
  onOpenFile: (fn) => ipcRenderer.on('open-file', (e, f) => fn(f)),
});
