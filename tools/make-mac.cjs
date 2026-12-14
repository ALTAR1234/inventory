// Builds "Inventory for Mac" zips on Windows, where electron-builder refuses to make Mac apps.
// Takes Electron's official Mac zip, renames Electron.app to Inventory.app, puts our app.asar, icon
// and Info.plist in, and copies every other file byte-for-byte, keeping the Mac symlinks and
// permissions the framework needs (extracting on Windows would lose them).
//   node tools/make-mac.cjs <electron-darwin.zip> <app.asar> <icon.png> <out.zip>
const fs = require('fs');
const zlib = require('zlib');

const [src, asarPath, iconPath, out] = process.argv.slice(2);
if (!out) { console.error('usage: make-mac.cjs <electron-darwin.zip> <app.asar> <icon.png> <out.zip>'); process.exit(1); }

// ---------- read ----------
function readZip(buf) {
  let e = buf.length - 22;
  while (e >= 0 && buf.readUInt32LE(e) !== 0x06054b50) e--;
  if (e < 0) throw new Error('not a zip');
  const count = buf.readUInt16LE(e + 10);
  let p = buf.readUInt32LE(e + 16);
  const list = [];
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('bad central directory');
    const madeBy = buf.readUInt16LE(p + 4), flags = buf.readUInt16LE(p + 8), method = buf.readUInt16LE(p + 10);
    const time = buf.readUInt16LE(p + 12), date = buf.readUInt16LE(p + 14), crc = buf.readUInt32LE(p + 16);
    const csize = buf.readUInt32LE(p + 20), usize = buf.readUInt32LE(p + 24);
    const nl = buf.readUInt16LE(p + 28), xl = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32);
    const attr = buf.readUInt32LE(p + 38), off = buf.readUInt32LE(p + 42);
    if (csize === 0xffffffff || usize === 0xffffffff || off === 0xffffffff) throw new Error('zip64 not supported');
    const name = buf.toString('utf8', p + 46, p + 46 + nl);
    const lnl = buf.readUInt16LE(off + 26), lxl = buf.readUInt16LE(off + 28);
    const data = buf.subarray(off + 30 + lnl + lxl, off + 30 + lnl + lxl + csize);
    list.push({ name, madeBy, flags, method, time, date, crc, csize, usize, attr, data });
    p += 46 + nl + xl + cl;
  }
  return list;
}
const raw = (en) => (en.method === 0 ? en.data : zlib.inflateRawSync(en.data));

// ---------- write ----------
const CRC = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
function crc32(b) { let c = -1; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ -1) >>> 0; }
function fresh(name, body, mode = 0o100644) {
  const data = zlib.deflateRawSync(body, { level: 9 });
  return { name, madeBy: 0x031e, flags: 0x0800, method: 8, time: 0, date: (2026 - 1980) << 9 | 12 << 5 | 13, crc: crc32(body), csize: data.length, usize: body.length, attr: (mode << 16) >>> 0, data };
}
function writeZip(list, file) {
  const fd = fs.openSync(file, 'w');
  let off = 0; const central = [];
  for (const en of list) {
    const name = Buffer.from(en.name, 'utf8');
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE((en.flags & ~8) | 0x0800, 6); h.writeUInt16LE(en.method, 8);
    h.writeUInt16LE(en.time, 10); h.writeUInt16LE(en.date, 12); h.writeUInt32LE(en.crc, 14); h.writeUInt32LE(en.csize, 18);
    h.writeUInt32LE(en.usize, 22); h.writeUInt16LE(name.length, 26); h.writeUInt16LE(0, 28);
    fs.writeSync(fd, h); fs.writeSync(fd, name); fs.writeSync(fd, en.data);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(en.madeBy, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE((en.flags & ~8) | 0x0800, 8);
    c.writeUInt16LE(en.method, 10); c.writeUInt16LE(en.time, 12); c.writeUInt16LE(en.date, 14); c.writeUInt32LE(en.crc, 16);
    c.writeUInt32LE(en.csize, 20); c.writeUInt32LE(en.usize, 24); c.writeUInt16LE(name.length, 28); c.writeUInt32LE(en.attr, 38); c.writeUInt32LE(off, 42);
    central.push(c, name);
    off += 30 + name.length + en.data.length;
    if (off > 0xfffffff0) throw new Error('zip too big');
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(list.length, 8); end.writeUInt16LE(list.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  fs.writeSync(fd, cd); fs.writeSync(fd, end); fs.closeSync(fd);
}

// ---------- Info.plist ----------
function setKey(plist, key, xml) {
  const re = new RegExp(`\\s*<key>${key}</key>\\s*<(string|array|dict|true|false)[\\s\\S]*?(</\\1>|/>)`);
  plist = plist.replace(re, '');
  return plist.replace(/<\/dict>\s*<\/plist>\s*$/, `\t<key>${key}</key>\n\t${xml}\n</dict>\n</plist>\n`);
}
function plistFor(txt, version) {
  if (!txt.startsWith('<?xml')) throw new Error('Info.plist is not XML');
  const s = (v) => `<string>${v}</string>`;
  txt = setKey(txt, 'CFBundleName', s('Inventory'));
  txt = setKey(txt, 'CFBundleDisplayName', s('Inventory'));
  txt = setKey(txt, 'CFBundleIdentifier', s('com.aireason.inventory'));
  txt = setKey(txt, 'CFBundleShortVersionString', s(version));
  txt = setKey(txt, 'CFBundleVersion', s(version));
  txt = setKey(txt, 'CFBundleIconFile', s('electron.icns'));
  txt = setKey(txt, 'NSCameraUsageDescription', s('Inventory uses the camera only when you press Take a picture, to photograph an item.'));
  txt = setKey(txt, 'NSMicrophoneUsageDescription', s('Inventory never records sound.'));
  txt = setKey(txt, 'LSApplicationCategoryType', s('public.app-category.productivity'));
  txt = setKey(txt, 'CFBundleDocumentTypes', `<array><dict><key>CFBundleTypeName</key><string>Inventory file</string><key>CFBundleTypeRole</key><string>Editor</string><key>CFBundleTypeExtensions</key><array><string>inventory</string></array><key>LSHandlerRank</key><string>Owner</string></dict></array>`);
  return txt;
}

// ---------- icon: a .icns holding our PNG (macOS reads PNG data in ic09/ic10) ----------
function icns(png) {
  const part = (type, body) => { const h = Buffer.alloc(8); h.write(type, 0, 'ascii'); h.writeUInt32BE(8 + body.length, 4); return Buffer.concat([h, body]); };
  const w = png.readUInt32BE(16);
  const body = Buffer.concat([part(w >= 1024 ? 'ic10' : 'ic09', png), part('ic08', png)]);
  const h = Buffer.alloc(8); h.write('icns', 0, 'ascii'); h.writeUInt32BE(8 + body.length, 4);
  return Buffer.concat([h, body]);
}

// ---------- build ----------
const version = JSON.parse(fs.readFileSync(require('path').join(__dirname, '..', 'package.json'), 'utf8')).version;
const input = readZip(fs.readFileSync(src));
const outList = [];
let links = 0, plistDone = false;
for (const en of input) {
  if (!en.name.startsWith('Electron.app/')) continue; // LICENSE files and version at the zip root
  const name = 'Inventory.app/' + en.name.slice('Electron.app/'.length);
  if (name === 'Inventory.app/Contents/Resources/default_app.asar') continue;
  if (name === 'Inventory.app/Contents/Resources/electron.icns') continue;
  if (name === 'Inventory.app/Contents/Info.plist') {
    outList.push(fresh(name, Buffer.from(plistFor(raw(en).toString('utf8'), version)))); plistDone = true; continue;
  }
  if (((en.attr >>> 16) & 0o170000) === 0o120000) links++;
  outList.push({ ...en, name });
}
if (!plistDone) throw new Error('no Info.plist found');
outList.push(fresh('Inventory.app/Contents/Resources/electron.icns', icns(fs.readFileSync(iconPath))));
outList.push(fresh('Inventory.app/Contents/Resources/app.asar', fs.readFileSync(asarPath)));
writeZip(outList, out);

// Read it back to make sure it is a valid zip with every symlink kept.
const check = readZip(fs.readFileSync(out));
const back = check.filter((en) => ((en.attr >>> 16) & 0o170000) === 0o120000).length;
for (const en of check.slice(-3)) if (crc32(raw(en)) !== en.crc) throw new Error('crc mismatch in ' + en.name);
console.log(JSON.stringify({ out, entries: check.length, symlinks: back, symlinksInElectron: links, bytes: fs.statSync(out).size }));
