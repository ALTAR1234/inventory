// The household's data is a folder of change logs plus a photos/ folder.
//
// Every copy of the app (one per PC) writes ONLY its own file, log-<device>.jsonl, one change per line,
// signed with the person's name. To see the inventory, the app reads every log in the folder and replays
// all changes in time order. Because no two PCs ever write the same file, a folder synced by OneDrive or
// Google Drive can be shared by the whole family without anyone overwriting anyone else.
//
// Change kinds:  put  (set some fields of a thing)   adj  (add/subtract from a number, e.g. +1 milk)
//                del  (remove a thing)
// Thing types:   item, list (manual shopping-list entries), member (who uses this inventory)
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');

class Store {
  constructor(dir, device, who) {
    this.dir = dir; this.device = device; this.who = who;
    this.ops = []; this.ids = new Set(); this.sig = ''; this.lastTs = 0;
    fs.mkdirSync(this.photoDir, { recursive: true });
    this.reload();
  }
  get photoDir() { return path.join(this.dir, 'photos'); }
  get myLog() { return path.join(this.dir, `log-${this.device}.jsonl`); }

  logFiles() {
    try { return fs.readdirSync(this.dir).filter((f) => f.endsWith('.jsonl')).sort(); } catch { return []; }
  }
  // Only other PCs' files count: our own writes are already in memory.
  signature() {
    const mine = path.basename(this.myLog);
    return this.logFiles().filter((f) => f !== mine).map((f) => { try { const s = fs.statSync(path.join(this.dir, f)); return `${f}:${s.size}:${s.mtimeMs}`; } catch { return f; } }).join('|');
  }
  reload() {
    const ops = []; const ids = new Set();
    for (const f of this.logFiles()) {
      let text = '';
      try { text = fs.readFileSync(path.join(this.dir, f), 'utf8'); } catch { continue; }
      for (const line of text.split('\n')) {
        if (!line.trim()) continue;
        let o; try { o = JSON.parse(line); } catch { continue; } // a half-synced last line is skipped until it arrives
        if (!o || !o.id || ids.has(o.id) || !o.t || !o.k) continue;
        ids.add(o.id); ops.push(o);
      }
    }
    ops.sort((a, b) => a.ts - b.ts || (a.id < b.id ? -1 : 1));
    this.ops = ops; this.ids = ids; this.sig = this.signature();
    for (const o of ops) if (o.dev === this.device && o.ts > this.lastTs) this.lastTs = o.ts;
  }
  // True if another PC's log changed since we last read (checked every few seconds).
  changedOnDisk() { const s = this.signature(); return s !== this.sig; }

  apply(list) {
    const out = [];
    for (const c of [].concat(list || [])) {
      if (!c || !['put', 'adj', 'del'].includes(c.k) || !['item', 'list', 'member'].includes(c.t) || typeof c.e !== 'string') throw new Error('Bad change.');
      const ts = Math.max(Date.now(), this.lastTs + 1); this.lastTs = ts;
      const o = { id: crypto.randomUUID(), ts, dev: this.device, by: this.who, k: c.k, t: c.t, e: c.e.slice(0, 80) };
      if (c.k === 'put') o.f = clean(c.f);
      if (c.k === 'adj') { o.f = String(c.f).slice(0, 30); o.d = Number(c.d) || 0; }
      if (c.note) o.note = String(c.note).slice(0, 200);
      out.push(o);
    }
    if (!out.length) return;
    fs.mkdirSync(this.dir, { recursive: true });
    fs.appendFileSync(this.myLog, out.map((o) => JSON.stringify(o)).join('\n') + '\n');
    for (const o of out) { this.ops.push(o); this.ids.add(o.id); }
  }

  // Replays every change in time order. A later put wins per field; adj adds up, so two people
  // tapping +1 at the same time both count.
  state() {
    const ents = new Map();
    this.ops.sort((a, b) => a.ts - b.ts || (a.id < b.id ? -1 : 1)); // same order on every PC
    for (const o of this.ops) {
      const key = o.t + ':' + o.e;
      let e = ents.get(key);
      if (!e) { e = { t: o.t, id: o.e, f: {}, gone: false, created: o.ts, by: o.by, updated: o.ts, updatedBy: o.by }; ents.set(key, e); }
      if (o.k === 'put') { Object.assign(e.f, o.f); e.gone = false; }
      else if (o.k === 'adj') { e.f[o.f] = Math.max(0, Math.round(((Number(e.f[o.f]) || 0) + o.d) * 100) / 100); }
      else if (o.k === 'del') e.gone = true;
      e.updated = o.ts; e.updatedBy = o.by;
    }
    const pick = (t) => [...ents.values()].filter((e) => e.t === t && !e.gone).map((e) => ({ ...e.f, id: e.id, created: e.created, addedBy: e.by, updated: e.updated, updatedBy: e.updatedBy }));
    const activity = this.ops.filter((o) => o.note).slice(-60).reverse().map((o) => ({ ts: o.ts, by: o.by, dev: o.dev, note: o.note }));
    return { items: pick('item'), list: pick('list'), members: pick('member'), activity, device: this.device, dir: this.dir, changes: this.ops.length };
  }

  // ----- photos -----
  savePhoto(buf, ext) {
    if (!buf || buf.length < 60 || buf.length > 15e6) return null;
    fs.mkdirSync(this.photoDir, { recursive: true });
    const file = crypto.createHash('sha1').update(buf).digest('hex').slice(0, 24) + ext;
    const p = path.join(this.photoDir, file);
    if (!fs.existsSync(p)) fs.writeFileSync(p, buf);
    return file;
  }
  photoPath(file) {
    const p = path.normalize(path.join(this.photoDir, String(file || '')));
    return p.startsWith(this.photoDir + path.sep) ? p : null;
  }

  // ----- one-file export / import (.inventory = gzipped JSON: every change + every photo) -----
  exportTo(file) {
    const photos = {};
    try { for (const f of fs.readdirSync(this.photoDir)) photos[f] = fs.readFileSync(path.join(this.photoDir, f)).toString('base64'); } catch {}
    const body = JSON.stringify({ format: 'inventory', version: 1, exported: Date.now(), by: this.who, ops: this.ops, photos });
    fs.writeFileSync(file, zlib.gzipSync(Buffer.from(body), { level: 6 }));
    return { items: this.state().items.length, photos: Object.keys(photos).length };
  }
  importFrom(file) {
    const d = readPack(file);
    const fresh = d.ops.filter((o) => o && o.id && !this.ids.has(o.id) && o.t && o.k);
    let photos = 0;
    fs.mkdirSync(this.photoDir, { recursive: true });
    for (const [name, b64] of Object.entries(d.photos || {})) {
      if (!/^[a-f0-9]{8,40}\.(jpg|jpeg|png|webp|gif|avif)$/i.test(name)) continue;
      const p = path.join(this.photoDir, name);
      if (!fs.existsSync(p)) { fs.writeFileSync(p, Buffer.from(b64, 'base64')); photos++; }
    }
    if (fresh.length) {
      // Imported changes keep their original authors and times, in a file of their own.
      const name = `imported-${new Date().toISOString().slice(0, 10)}-${crypto.randomBytes(3).toString('hex')}.jsonl`;
      fs.writeFileSync(path.join(this.dir, name), fresh.map((o) => JSON.stringify(o)).join('\n') + '\n');
    }
    this.reload();
    return { changes: fresh.length, photos, from: d.by || '' };
  }

  // Copies this folder's logs and photos into another folder (used when starting / stopping sharing).
  copyInto(dest) {
    fs.mkdirSync(path.join(dest, 'photos'), { recursive: true });
    for (const f of this.logFiles()) {
      const to = path.join(dest, f);
      if (!fs.existsSync(to)) fs.copyFileSync(path.join(this.dir, f), to);
      else mergeLog(path.join(this.dir, f), to);
    }
    try { for (const f of fs.readdirSync(this.photoDir)) { const to = path.join(dest, 'photos', f); if (!fs.existsSync(to)) fs.copyFileSync(path.join(this.photoDir, f), to); } } catch {}
  }
}

function readPack(file) {
  const raw = fs.readFileSync(file);
  let text;
  try { text = zlib.gunzipSync(raw).toString('utf8'); } catch { text = raw.toString('utf8'); }
  const d = JSON.parse(text);
  if (!d || d.format !== 'inventory' || !Array.isArray(d.ops)) throw new Error("That file isn't an Inventory file.");
  return d;
}
function mergeLog(from, to) {
  const have = new Set(fs.readFileSync(to, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l).id; } catch { return ''; } }));
  const add = fs.readFileSync(from, 'utf8').split('\n').filter((l) => { try { return l && !have.has(JSON.parse(l).id); } catch { return false; } });
  if (add.length) fs.appendFileSync(to, add.join('\n') + '\n');
}
function clean(f) {
  const out = {};
  if (!f || typeof f !== 'object') return out;
  for (const [k, v] of Object.entries(f)) {
    if (!/^[a-zA-Z]{1,24}$/.test(k)) continue;
    if (v == null || typeof v === 'number' || typeof v === 'boolean') out[k] = v;
    else if (typeof v === 'string') out[k] = v.slice(0, 4000);
    else if (Array.isArray(v)) out[k] = v.slice(0, 40).map((x) => String(x).slice(0, 60));
  }
  return out;
}

module.exports = { Store, readPack };
