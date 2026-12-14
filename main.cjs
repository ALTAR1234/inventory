// Inventory desktop app. The UI is served from the app itself over inv://app/. The household's data is a
// folder of change logs + photos (see store.cjs): by default %APPDATA%\Inventory\household, or a shared
// OneDrive / Google Drive folder when the family shares one. Settings that belong to this PC only (your
// name, which folder, the optional Anthropic key, encrypted with Windows' or the Mac keychain's own protection) live in
// %APPDATA%\Inventory\settings.json.
const { app, BrowserWindow, protocol, net, shell, ipcMain, dialog, safeStorage, session } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');
const { Store } = require('./store.cjs');
const links = require('./links.cjs');

// For testing two family members on one PC: --profile=<folder> keeps a separate settings + data folder.
const profileArg = process.argv.find((a) => a.startsWith('--profile='));
if (profileArg) app.setPath('userData', path.resolve(profileArg.slice(10)));

protocol.registerSchemesAsPrivileged([{ scheme: 'inv', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);
if (!app.requestSingleInstanceLock()) app.quit();

const UI = path.join(__dirname, 'ui');
const BAR = { color: '#00000000', symbolColor: '#0E0E0F', height: 44 };
const MAC = process.platform === 'darwin';
const SETUP = MAC ? (process.arch === 'arm64' ? 'Inventory for Mac (Apple Silicon).zip' : 'Inventory for Mac (Intel).zip') : 'Inventory Setup 1.0.0.exe';
const web = (u) => /^https?:\/\//i.test(String(u || ''));

// ---------- this PC's settings ----------
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
let settings = {};
function loadSettings() {
  try { settings = JSON.parse(fs.readFileSync(settingsFile(), 'utf8')) || {}; } catch { settings = {}; }
  if (!settings.device) settings.device = crypto.randomBytes(5).toString('hex');
  if (!settings.dataDir) settings.dataDir = path.join(app.getPath('userData'), 'household');
  if (!settings.textSize) settings.textSize = 'large';
  saveSettings();
}
function saveSettings() {
  fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
  fs.writeFileSync(settingsFile(), JSON.stringify(settings, null, 1));
}
const publicSettings = () => ({
  name: settings.name || '', setupDone: !!settings.setupDone, dataDir: settings.dataDir, shared: !!settings.shared,
  textSize: settings.textSize, hasKey: !!settings.key, device: settings.device, pcName: os.hostname(),
  localDir: path.join(app.getPath('userData'), 'household'), installer: installerPath(),
});

// ---------- the household data ----------
let store;
function openStore() {
  store = new Store(settings.dataDir, settings.device, settings.name || 'Someone');
  touchMember();
}
// Writes "who uses this inventory" (name + PC + last seen) at most every few hours.
function touchMember() {
  if (!settings.name) return;
  const me = store.state().members.find((m) => m.id === settings.device);
  if (me && me.name === settings.name && me.pc === os.hostname() && Date.now() - (me.seen || 0) < 6 * 3600e3) return;
  store.apply({ k: 'put', t: 'member', e: settings.device, f: { name: settings.name, pc: os.hostname(), seen: Date.now() } });
}
const push = () => { if (win && !win.isDestroyed()) win.webContents.send('state', store.state()); };
setInterval(() => {
  if (!store) return;
  try { if (store.changedOnDisk()) { store.reload(); push(); } } catch {}
}, 3000);

function installerPath() {
  const p = path.join(app.getPath('downloads'), 'AIReason Installers', SETUP);
  return fs.existsSync(p) ? p : '';
}

// ---------- window ----------
let win;
function createWindow() {
  win = new BrowserWindow({
    width: 1440, height: 940, minWidth: 1040, minHeight: 700, show: false,
    title: 'Inventory', icon: path.join(__dirname, 'icon.png'), backgroundColor: '#ffffff',
    // Mac keeps its own red/yellow/green buttons at the top left; Windows draws its buttons over the top bar.
    ...(MAC ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 20, y: 20 } } : { titleBarStyle: 'hidden', titleBarOverlay: BAR }),
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: true },
  });
  win.once('ready-to-show', () => win.show());
  win.webContents.on('did-finish-load', () => { if (pendingFile) { win.webContents.send('open-file', pendingFile); pendingFile = null; } });
  win.webContents.setWindowOpenHandler(({ url }) => { if (web(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (url.startsWith('inv://app/')) return; e.preventDefault(); if (web(url)) shell.openExternal(url); });
  win.loadURL('inv://app/index.html');
}

// The camera is only ever asked for by the page when you press "Take a picture". Nothing else
// (microphone, location, notifications…) is allowed.
function permissions() {
  const ok = (wc, perm, details) => perm === 'media' && String(wc?.getURL?.() || '').startsWith('inv://app/') && !(details?.mediaTypes || []).includes('audio');
  session.defaultSession.setPermissionRequestHandler((wc, perm, cb, details) => cb(ok(wc, perm, details)));
  session.defaultSession.setPermissionCheckHandler((wc, perm) => perm === 'media' && String(wc?.getURL?.() || '').startsWith('inv://app/'));
}

// ---------- photos ----------
const save = (buf, ext) => store.savePhoto(buf, ext);
function extOf(type) { return { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif', 'image/avif': '.avif' }[String(type).toLowerCase()] || null; }

// ---------- optional AI (your own Anthropic key) ----------
function getKey() {
  if (!settings.key) return null;
  try { return safeStorage.decryptString(Buffer.from(settings.key, 'base64')); } catch { return null; }
}
const AI_SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['name', 'category', 'subcategory', 'color', 'brand', 'size', 'tags'],
  properties: {
    name: { type: 'string', description: 'Short everyday name, e.g. "Navy crew-neck sweater"' },
    category: { type: 'string', enum: ['clothes', 'shoes', 'house', 'pantry', 'everyday'] },
    subcategory: { type: 'string', description: 'Plural kind, e.g. "Sweaters", "Sneakers", "Lamps", "Coffee", "Headphones"' },
    color: { type: 'string', description: 'Main colour in plain words, e.g. "Navy", or "" if unclear' },
    brand: { type: 'string', description: 'Brand if visible or stated, else ""' },
    size: { type: 'string', description: 'Size if visible or stated, else ""' },
    tags: { type: 'array', items: { type: 'string' }, description: 'Up to 3 short tags, e.g. "winter", "cotton"' },
  },
};
async function identify({ image, text }) {
  const key = getKey();
  if (!key) throw new Error('Add your Anthropic API key in Settings to use AI.');
  const mod = require('@anthropic-ai/sdk');
  const Anthropic = mod.default || mod;
  const client = new Anthropic({ apiKey: key, timeout: 90_000, maxRetries: 1 });
  const content = [];
  const m = /^data:(image\/(?:jpeg|png|webp|gif));base64,(.+)$/.exec(String(image || ''));
  if (m) content.push({ type: 'image', source: { type: 'base64', media_type: m[1], data: m[2] } });
  content.push({ type: 'text', text: `This is something a person owns at home and wants to add to their home inventory.${text ? `\nWhat we know already (from a store page or the person):\n${String(text).slice(0, 3000)}` : ''}\nIdentify it: what kind of thing it is, its main colour, and the brand if you can see or read it. Leave a field empty rather than guessing.` });
  let res;
  try {
    res = await client.beta.messages.create({
      model: 'claude-opus-5-5',
      max_tokens: 4000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'low', format: { type: 'json_schema', schema: AI_SCHEMA } },
      messages: [{ role: 'user', content }],
    });
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) throw new Error('Anthropic says that key is not valid. Check it in Settings.');
    if (e instanceof Anthropic.RateLimitError) throw new Error('Too many requests right now. Try again in a minute.');
    if (e instanceof Anthropic.APIError) throw new Error(`AI request failed (${e.status ?? 'network'}).`);
    throw e;
  }
  if (res.stop_reason === 'refusal') throw new Error("The AI couldn't help with that photo.");
  const t = res.content.find((b) => b.type === 'text');
  if (!t) throw new Error('No answer from the AI.');
  return JSON.parse(t.text);
}

// ---------- IPC (only from the app's own page) ----------
const fromApp = (e) => win && !win.isDestroyed() && e.sender === win.webContents && String(e.senderFrame?.url || '').startsWith('inv://app/');
const handle = (name, fn) => ipcMain.handle(name, (e, ...a) => { if (!fromApp(e)) throw new Error('Not allowed.'); return fn(...a); });

handle('boot', () => ({ settings: publicSettings(), state: store.state() }));
handle('apply', (changes) => { store.apply(changes); return store.state(); });
handle('settings:set', (patch) => {
  if (patch && typeof patch.name === 'string' && patch.name.trim()) { settings.name = patch.name.trim().slice(0, 40); store.who = settings.name; touchMember(); }
  if (patch && ['normal', 'large', 'xlarge'].includes(patch.textSize)) settings.textSize = patch.textSize;
  if (patch && typeof patch.setupDone === 'boolean') settings.setupDone = patch.setupDone;
  saveSettings();
  return publicSettings();
});
handle('ai:setKey', (key) => {
  key = String(key || '').trim();
  if (!/^sk-ant-[A-Za-z0-9_-]{20,}$/.test(key)) throw new Error("That doesn't look like an Anthropic API key (it starts with sk-ant-).");
  if (!safeStorage.isEncryptionAvailable()) throw new Error("This computer can't protect the key, so it wasn't saved.");
  settings.key = safeStorage.encryptString(key).toString('base64'); saveSettings();
  return publicSettings();
});
handle('ai:clearKey', () => { delete settings.key; saveSettings(); return publicSettings(); });
handle('ai:identify', (input) => identify(input || {}));
handle('link:inspect', (url) => links.inspect(url, save));
handle('photo:fromBytes', (bytes, type) => { const ext = extOf(type); const f = ext && save(Buffer.from(bytes), ext); if (!f) throw new Error("That isn't a photo the app can use."); return f; });
handle('photo:pick', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Choose a photo', properties: ['openFile'], filters: [{ name: 'Photos', extensions: ['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif'] }] });
  if (r.canceled || !r.filePaths[0]) return null;
  const ext = path.extname(r.filePaths[0]).toLowerCase().replace('.jpeg', '.jpg');
  return save(fs.readFileSync(r.filePaths[0]), ext);
});
handle('open', (url) => { if (web(url)) shell.openExternal(url); });
handle('folder', () => shell.openPath(settings.dataDir));
handle('installer:show', () => { const p = installerPath(); if (p) shell.showItemInFolder(p); return !!p; });

// One-file export/import (also the backup).
handle('file:export', async () => {
  const r = await dialog.showSaveDialog(win, { title: 'Save the inventory as one file', defaultPath: path.join(app.getPath('documents'), `Home inventory ${new Date().toISOString().slice(0, 10)}.inventory`), filters: [{ name: 'Inventory file', extensions: ['inventory'] }] });
  if (r.canceled || !r.filePath) return null;
  return { ...store.exportTo(r.filePath), file: r.filePath };
});
async function importFile(file) {
  if (!file) {
    const r = await dialog.showOpenDialog(win, { title: 'Open an Inventory file', properties: ['openFile'], filters: [{ name: 'Inventory file', extensions: ['inventory'] }] });
    if (r.canceled || !r.filePaths[0]) return null;
    file = r.filePaths[0];
  }
  const res = store.importFrom(file);
  return { ...res, state: store.state() };
}
handle('file:import', () => importFile());

// Sharing: move the household data into a folder everyone syncs (OneDrive, Google Drive…).
function looksLikeInventory(dir) { try { return fs.readdirSync(dir).some((f) => f.endsWith('.jsonl')); } catch { return false; } }
handle('share:choose', async (mode) => {
  // INVENTORY_TEST_FOLDER lets automated tests skip the folder picker.
  const r = process.env.INVENTORY_TEST_FOLDER ? { filePaths: [process.env.INVENTORY_TEST_FOLDER] } : await dialog.showOpenDialog(win, {
    title: mode === 'join' ? "Choose your family's shared Inventory folder" : 'Choose a folder that your family shares (OneDrive, Google Drive…)',
    properties: ['openDirectory', 'createDirectory'], defaultPath: process.env.OneDrive || app.getPath('home'),
  });
  if (r.canceled || !r.filePaths[0]) return null;
  let dir = r.filePaths[0];
  if (!looksLikeInventory(dir)) {
    const inside = path.join(dir, 'Home Inventory');
    if (looksLikeInventory(inside) || mode !== 'join') dir = inside;
    else throw new Error("That folder doesn't have a shared inventory in it yet. Pick the \"Home Inventory\" folder your family member shared.");
  }
  if (path.resolve(dir) === path.resolve(settings.dataDir)) return { settings: publicSettings(), state: store.state() };
  store.copyInto(dir); // nothing you've entered is lost: it's merged into the shared folder
  settings.dataDir = dir; settings.shared = true; saveSettings();
  openStore();
  return { settings: publicSettings(), state: store.state() };
});
handle('share:stop', () => {
  const local = path.join(app.getPath('userData'), 'household');
  if (path.resolve(local) !== path.resolve(settings.dataDir)) store.copyInto(local); // keep a full copy on this PC
  settings.dataDir = local; settings.shared = false; saveSettings();
  openStore();
  return { settings: publicSettings(), state: store.state() };
});

// A .inventory file opened from Finder (Mac) or Explorer (Windows) is offered for import once the page is ready.
let pendingFile = process.argv.find((a) => a.toLowerCase().endsWith('.inventory')) || null;
app.on('open-file', (e, f) => {
  e.preventDefault();
  if (win && !win.webContents.isLoading()) win.webContents.send('open-file', f); else pendingFile = f;
});

app.on('second-instance', (e, argv) => {
  if (!win) return;
  if (win.isMinimized()) win.restore(); win.focus();
  const f = argv.find((a) => a.toLowerCase().endsWith('.inventory'));
  if (f) win.webContents.send('open-file', f);
});
handle('file:importPath', (f) => importFile(String(f || '')));

app.whenReady().then(() => {
  app.setAppUserModelId('com.aireason.inventory');
  loadSettings();
  openStore();
  permissions();
  protocol.handle('inv', async (req) => {
    const u = new URL(req.url);
    let file = null;
    // Photos are served from the same origin as the page (inv://app/photo/…) so the page can resize them for AI.
    if (u.host === 'app' && u.pathname.startsWith('/photo/')) file = store.photoPath(decodeURIComponent(u.pathname.slice(7)));
    else if (u.host === 'app') {
      file = path.normalize(path.join(UI, decodeURIComponent(u.pathname)));
      if (!file.startsWith(UI + path.sep)) file = null;
    }
    if (!file || !fs.existsSync(file)) return new Response('Not found', { status: 404 });
    const r = await net.fetch(pathToFileURL(file).toString());
    // No caching of the app's own pages, so an updated install never shows an old screen.
    const h = new Headers(r.headers); if (!u.pathname.startsWith('/photo/')) h.set('cache-control', 'no-store');
    return new Response(r.body, { status: r.status, headers: h });
  });
  createWindow();
});
app.on('window-all-closed', () => app.quit());
