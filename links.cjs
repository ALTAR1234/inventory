// Reads a product page: OpenGraph + JSON-LD for name, photo, brand, price and colour.
// Adapted from the Wishlist app. If a plain fetch comes back thin, the page is opened in a hidden,
// sandboxed window (no access to the app or your data) and read from there.
const { BrowserWindow, net } = require('electron');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36';
const web = (u) => /^https?:\/\//i.test(String(u || ''));
const EXT = { 'image/jpeg': '.jpg', 'image/jpg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif', 'image/avif': '.avif' };
async function get(url, ms = 15000, accept) {
  const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), ms);
  try {
    return await net.fetch(url, { signal: ctrl.signal, headers: { 'user-agent': UA, 'accept-language': 'en-US,en;q=0.9', ...(accept ? { accept } : {}) } });
  } finally { clearTimeout(t); }
}
async function downloadImage(url, save) {
  if (!web(url)) return null;
  try {
    const r = await get(url, 20000, 'image/jpeg,image/png,image/webp,image/*;q=0.8');
    if (!r.ok) return null;
    let type = (r.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    const buf = Buffer.from(await r.arrayBuffer());
    if (!EXT[type]) type = sniff(buf);
    return EXT[type] ? save(buf, EXT[type]) : null;
  } catch { return null; }
}
function sniff(b) {
  if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg';
  if (b[0] === 0x89 && b[1] === 0x50) return 'image/png';
  if (b.slice(0, 4).toString() === 'RIFF' && b.slice(8, 12).toString() === 'WEBP') return 'image/webp';
  if (b.slice(0, 3).toString() === 'GIF') return 'image/gif';
  if (b[0] === 0 && b[1] === 0 && b[2] === 1 && b[3] === 0) return 'image/x-icon';
  return '';
}
// ---------- reading a product page ----------
const decode = (s) => String(s || '').replace(/&(#x[0-9a-f]+|#\d+|amp|quot|apos|lt|gt|nbsp|#39);/gi, (m, e) => {
  e = e.toLowerCase();
  if (e[0] === '#') { const n = e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(n) ? String.fromCodePoint(n) : m; }
  return { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ' }[e] ?? m;
}).replace(/\s+/g, ' ').trim();
function meta(html, ...keys) {
  for (const k of keys) {
    const re1 = new RegExp(`<meta[^>]+(?:property|name|itemprop)=["']${k}["'][^>]*content=["']([^"']*)["']`, 'i');
    const re2 = new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name|itemprop)=["']${k}["']`, 'i');
    const m = html.match(re1) || html.match(re2);
    if (m && m[1].trim()) return decode(m[1]);
  }
  return '';
}
function ldProduct(html) {
  const out = [];
  for (const m of html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try { out.push(JSON.parse(m[1].trim())); } catch {}
  }
  const seen = new Set();
  const walk = (o) => {
    if (!o || typeof o !== 'object' || seen.has(o)) return null; seen.add(o);
    if (Array.isArray(o)) { for (const x of o) { const r = walk(x); if (r) return r; } return null; }
    const t = [].concat(o['@type'] || []).map(String);
    if (t.some((x) => /^(Product|ProductGroup|IndividualProduct)$/i.test(x))) return o;
    for (const v of Object.values(o)) { const r = walk(v); if (r) return r; }
    return null;
  };
  return walk(out);
}
const firstImg = (i) => (typeof i === 'string' ? i : Array.isArray(i) ? firstImg(i[0]) : i && typeof i === 'object' ? i.url || i.contentUrl || '' : '');
function parsePrice(s) {
  const m = String(s ?? '').replace(/,(?=\d{3}\b)/g, '').match(/(\d+(?:[.,]\d{1,2})?)/);
  return m ? Math.round(parseFloat(m[1].replace(',', '.')) * 100) / 100 : null;
}
function cleanTitle(t, site) {
  t = decode(t).replace(/^Amazon\.[a-z.]+\s*:\s*/i, '').replace(/\s*:\s*[^:]{2,40}$/, (s) => (/amazon/i.test(t) || /:\s*(Electronics|Home|Kitchen|Clothing|Toys|Books|Sports)/i.test(s) ? '' : s));
  const parts = t.split(/\s+[|–—]\s+|\s+-\s+(?=[^-]*$)/);
  if (parts.length > 1 && site && new RegExp(site.split(/[ .]/)[0], 'i').test(parts[parts.length - 1])) parts.pop();
  return parts.join(' - ').trim().slice(0, 200);
}
function abs(u, base) { try { return new URL(decode(u), base).toString(); } catch { return ''; } }
function render(url) {
  return new Promise((resolve) => {
    const w = new BrowserWindow({ show: false, width: 1280, height: 900, webPreferences: { partition: 'persist:pages', sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: true, images: false } });
    w.webContents.setAudioMuted(true);
    w.webContents.setUserAgent(UA);
    w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    w.webContents.session.on('will-download', (e) => e.preventDefault());
    let done = false;
    const finish = async () => {
      if (done) return; done = true;
      let out = null;
      try {
        out = await w.webContents.executeJavaScript(`(() => {
          const t = (s) => document.querySelector(s)?.textContent?.trim() || '';
          const a = (s, k) => document.querySelector(s)?.getAttribute(k) || '';
          let price = t('#corePrice_feature_div .a-offscreen') || t('#corePriceDisplay_desktop_feature_div .a-offscreen') || t('.priceView-customer-price span') || t('[data-testid="currentPrice-container"]') || t('[data-test="product-price"]') || t('[itemprop=price]') || a('[itemprop=price]', 'content');
          if (!price) for (const el of document.querySelectorAll('[class*=price i],[id*=price i],[data-testid*=price i]')) { const x = el.textContent.trim(); if (/^[$€£]\\s?\\d[\\d,]*(\\.\\d{2})?$/.test(x)) { price = x; break; } }
          const title = t('#productTitle') || t('h1');
          const img = a('#landingImage', 'data-old-hires') || a('#landingImage', 'src') || a('meta[property="og:image"]', 'content');
          return { html: document.documentElement.outerHTML.slice(0, 4000000), title, price, img, url: location.href };
        })()`);
      } catch {}
      if (!w.isDestroyed()) w.destroy();
      resolve(out);
    };
    w.webContents.once('did-finish-load', () => setTimeout(finish, 2500));
    w.webContents.once('did-fail-load', (e, code, desc, u, main) => { if (main) setTimeout(finish, 500); });
    setTimeout(finish, 25000);
    w.loadURL(url).catch(() => {});
  });
}

async function inspect(url, save) {
  url = String(url || '').trim();
  if (!web(url)) throw new Error('Paste a full link that starts with https://');
  const host = new URL(url).hostname.replace(/^www\./, '');
  let first = null;
  try { first = await read(url, host, await fetchHtml(url)); } catch {}
  if (first && first.title && first.price != null && first.imageUrl) return finishInspect(first, host, save);
  const page = await render(url);
  let second = null;
  if (page) {
    second = await read(page.url || url, host, { html: page.html, ok: true, status: 200, url: page.url || url });
    if (page.title && (!second.title || second.title.length < 6)) second.title = cleanTitle(page.title, second.site);
    if (page.price && second.price == null) second.price = parsePrice(page.price);
    if (page.img && !second.imageUrl && web(page.img)) second.imageUrl = page.img;
    if (/^(amazon\.com|robot check|access denied|just a moment|products|sorry)/i.test(second.title)) second.title = '';
  }
  const best = { ...(first || {}), ...Object.fromEntries(Object.entries(second || {}).filter(([, v]) => v != null && v !== '')) };
  for (const k of ['title', 'price', 'imageUrl']) if ((best[k] == null || best[k] === '') && first && first[k] != null && first[k] !== '') best[k] = first[k];
  if (!best.title && !best.imageUrl && best.price == null) throw new Error(first || second ? "That store didn't share the product details. Fill them in yourself, and drop in a photo." : "Couldn't reach that page. You can fill in the details yourself.");
  return finishInspect(best, host, save);
}
async function fetchHtml(url) {
  const r = await get(url, 15000, 'text/html,application/xhtml+xml,*/*;q=0.8');
  return { html: (await r.text()).slice(0, 4e6), ok: r.ok, status: r.status, url: r.url || url };
}
async function finishInspect(b, host, save) {
  const photo = b.imageUrl ? await downloadImage(b.imageUrl, save) : null;
  return { name: b.title || '', price: b.price ?? null, currency: b.currency || '', photo, brand: b.brand || '', color: b.color || '', store: storeName(b.site, host), domain: host, description: b.description || '' };
}
async function read(url, host, { html, url: finalUrl }) {
  const base = finalUrl || url;
  const site = meta(html, 'og:site_name') || host;
  const p = ldProduct(html) || {};
  const offers = [].concat(p.offers || []).flatMap((o) => (o && o.offers ? [].concat(o.offers) : [o])).filter(Boolean);
  let title = cleanTitle(p.name || meta(html, 'og:title', 'twitter:title') || (html.match(/<title[^>]*>([^<]*)/i) || [])[1] || '', site);
  if (/^(amazon\.com|robot check|access denied|just a moment)/i.test(title)) title = '';
  let image = firstImg(p.image) || meta(html, 'og:image', 'og:image:secure_url', 'twitter:image', 'twitter:image:src');
  if (!image) {
    const m = html.match(/"hiRes":"(https:[^"]+)"/) || html.match(/data-old-hires=["'](https:[^"']+)["']/) || html.match(/id=["']landingImage["'][^>]+src=["']([^"']+)["']/) || html.match(/<link[^>]+rel=["']image_src["'][^>]+href=["']([^"']+)["']/i);
    if (m) image = m[1];
  }
  let price = null, currency = '';
  for (const o of offers) { price = parsePrice(o.price ?? o.lowPrice ?? o.priceSpecification?.price); currency = o.priceCurrency || ''; if (price != null) break; }
  if (price == null) { price = parsePrice(meta(html, 'product:price:amount', 'og:price:amount', 'price')); currency = currency || meta(html, 'product:price:currency', 'og:price:currency'); }
  if (price == null) { const m = html.match(/class=["']a-offscreen["']>\s*\$?([\d,]+\.\d{2})/); if (m) price = parsePrice(m[1]); }
  if (price === 0) price = null;
  if (/^(amazon\.com|robot check|access denied|just a moment|sorry|attention required)/i.test(title)) title = '';
  let color = typeof p.color === 'string' ? p.color : '';
  if (!color) for (const v of [].concat(p.hasVariant || [])) if (v && typeof v.color === 'string') { color = v.color; break; }
  if (!color) color = meta(html, 'product:color', 'og:color', 'color');
  if (!color) { const m = html.match(/"(?:colou?r|colorDescription|selectedColor)"\s*:\s*"([^"]{2,40})"/i); if (m) color = decode(m[1]); }
  const description = decode(p.description || meta(html, 'og:description', 'description')).slice(0, 400);
  return { title, price, currency: String(currency).slice(0, 3).toUpperCase(), imageUrl: image ? abs(image, base) : '', site, brand: typeof p.brand === 'string' ? p.brand : p.brand?.name || meta(html, 'product:brand', 'og:brand'), color: color.slice(0, 40), description };
}
function storeName(site, host) {
  if (site && site !== host && site.length < 40) return site.replace(/\.com$/i, '');
  const core = host.split('.').slice(-2)[0];
  return core.charAt(0).toUpperCase() + core.slice(1);
}
module.exports = { inspect, downloadImage };
