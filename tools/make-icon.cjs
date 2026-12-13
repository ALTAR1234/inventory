// Renders ui/logo.svg to icon.png (512x512) with Electron. Run: electron tools/make-icon.cjs
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs'), path = require('node:path');
app.whenReady().then(async () => {
  const w = new BrowserWindow({ show: false });
  await w.loadURL('about:blank');
  const svg = fs.readFileSync(path.join(__dirname, '..', 'ui', 'logo.svg'), 'utf8');
  const url = await w.webContents.executeJavaScript(`new Promise((res, rej) => { const i = new Image(); i.onload = () => { const c = document.createElement('canvas'); c.width = c.height = 512; c.getContext('2d').drawImage(i, 0, 0, 512, 512); res(c.toDataURL('image/png')); }; i.onerror = rej; i.src = 'data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}'; })`);
  fs.writeFileSync(path.join(__dirname, '..', 'icon.png'), Buffer.from(url.split(',')[1], 'base64'));
  app.quit();
});
