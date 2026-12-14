// Inventory: the whole UI. Renders from the household state that the app replays from the change logs,
// and sends changes back as small {k:'put'|'adj'|'del'} records signed with your name.
'use strict';
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const icon = (n, cls = '') => `<svg class="i ${cls}"><use href="#i-${n}"/></svg>`;
const photoUrl = (f) => (f ? 'photo/' + encodeURIComponent(f) : '');
const uuid = () => crypto.randomUUID();
const num = (v, d = 0) => { const n = Number(v); return Number.isFinite(n) ? n : d; };
const plural = (n, one, many) => `${n} ${n === 1 ? one : many || one + 's'}`;

let ST = { settings: {}, data: { items: [], list: [], members: [], activity: [] } };
let V = { name: 'home' };
let F = { cat: 'all', sub: '', color: '', like: '', loc: '', sort: 'new', q: '' };
let D = null;  // the item being added or edited
let SU = null; // first-run setup
let PF = { loc: '', low: false }; // pantry filters

// ---------- data helpers ----------
const items = () => ST.data.items;
const qty = (i) => num(i.qty, 1);
const tracksStock = (i) => i.cat === 'pantry' || i.lowAt != null && i.lowAt !== '';
const lowAt = (i) => num(i.lowAt, 1);
const isLow = (i) => tracksStock(i) && qty(i) <= lowAt(i);
const daysTo = (d) => Math.ceil((new Date(d + 'T23:59:59') - Date.now()) / 864e5);
const need = (i) => Math.max(1, num(i.keep, lowAt(i) + 1) - qty(i));
const byId = (id) => items().find((i) => i.id === id);
const catName = (c) => CAT[c]?.name || 'Other';
function haystack(i) { return [i.name, i.brand, i.color, i.sub, catName(i.cat), i.loc, i.size, i.notes, i.store, ...(i.tags || [])].join(' ').toLowerCase(); }
function matchesQ(i, q) { const h = haystack(i); return q.toLowerCase().split(/\s+/).filter(Boolean).every((w) => h.includes(w.replace(/s$/, ''))); }
const sum = (list) => list.reduce((a, i) => a + qty(i), 0);
function countBy(list, key) { const m = new Map(); for (const i of list) { const k = typeof key === 'function' ? key(i) : i[key]; if (!k) continue; m.set(k, (m.get(k) || 0) + qty(i)); } return [...m.entries()].sort((a, b) => b[1] - a[1]); }
const places = () => [...new Set([...items().map((i) => i.loc).filter(Boolean), ...Object.values(PLACE_FOR), ...CATS.map((c) => c.place), ...ROOMS, 'Fridge', 'Freezer'])].sort();

function ago(ts) {
  const s = (Date.now() - ts) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return plural(Math.round(s / 60), 'minute') + ' ago';
  if (s < 86400) return plural(Math.round(s / 3600), 'hour') + ' ago';
  if (s < 86400 * 2) return 'yesterday';
  return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: new Date(ts).getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
}
const fmtDate = (ts) => new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
const money = (p, cur) => { if (p == null || p === '') return ''; try { return new Intl.NumberFormat(undefined, { style: 'currency', currency: cur || 'USD' }).format(p); } catch { return '$' + Number(p).toFixed(2); } };
const AV = ['#4F7358', '#2F4858', '#8C5E3C', '#5B4B8A', '#2E6F95', '#9A4D4D', '#6B6B2E', '#3A3A3E'];
function avatar(name) { name = name || '?'; let h = 0; for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0; const ini = name.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase(); return `<span class="avatar" style="background:${AV[h % AV.length]}">${esc(ini)}</span>`; }

// ---------- sending changes ----------
async function apply(changes) {
  try { ST.data = await desk.apply(changes); renderView(); }
  catch (e) { toast(e.message || String(e), true); }
}
const put = (id, f, note) => apply([{ k: 'put', t: 'item', e: id, f, note }]);
function setQty(id, d) {
  const i = byId(id); if (!i) return;
  if (qty(i) + d < 0) return;
  const after = qty(i) + d;
  let note;
  if (d < 0 && tracksStock(i) && after <= lowAt(i)) note = `used ${i.name} (now ${after}, ${after === 0 ? 'out' : 'low'})`;
  return apply([{ k: 'adj', t: 'item', e: id, f: 'qty', d, note }]);
}

// ---------- toast + modal ----------
let toastT;
function toast(msg, err) {
  clearTimeout(toastT);
  $('#layer').querySelector('.toast')?.remove();
  const t = document.createElement('div'); t.className = 'toast' + (err ? ' err' : ''); t.innerHTML = (err ? icon('alert') : icon('check')) + `<span>${esc(msg)}</span>`;
  $('#layer').appendChild(t); toastT = setTimeout(() => t.remove(), err ? 6000 : 3200);
}
function modal(html, cls = '') {
  closeModal();
  const s = document.createElement('div'); s.className = 'scrim'; s.innerHTML = `<div class="modal ${cls}" role="dialog" aria-modal="true">${html}</div>`;
  s.addEventListener('mousedown', (e) => { if (e.target === s) closeModal(); });
  $('#layer').appendChild(s);
  return s;
}
function closeModal() { stopCam(); $('#layer .scrim')?.remove(); }
function confirmBox(title, body, yes, danger) {
  return new Promise((res) => {
    const s = modal(`<h2>${esc(title)}</h2><p class="muted" style="margin:0 0 1.2rem">${body}</p><div class="row"><span class="spacer"></span><button class="btn ghost big" data-no>Cancel</button><button class="btn ${danger ? 'danger' : 'primary'} big" data-yes>${esc(yes)}</button></div>`, 'sm');
    s.querySelector('[data-no]').onclick = () => { closeModal(); res(false); };
    s.querySelector('[data-yes]').onclick = () => { closeModal(); res(true); };
  });
}

// ---------- shell ----------
function render() {
  document.documentElement.dataset.size = ST.settings.textSize || 'large';
  document.documentElement.dataset.os = desk.os;
  if (!ST.settings.setupDone) return renderSetup();
  $('#root').innerHTML = `<div class="app">
    <aside class="side" id="side"></aside>
    <div class="main">
      <div class="top">
        <label class="search">${icon('search')}<input id="q" placeholder='Search everything: "blue shirt", "milk", "garage"…' value="${esc(F.q)}" aria-label="Search">${F.q ? `<button class="x" data-a="clearq" title="Clear search">${icon('x', 'sm')}</button>` : ''}</label>
        <button class="btn primary" data-a="add">${icon('plus')}Add item</button>
      </div>
      <div class="content" id="content"></div>
    </div></div>`;
  renderView();
}
function renderSide() {
  const lows = items().filter(isLow).length;
  const shopN = items().filter(isLow).length + ST.data.list.filter((l) => !l.done).length;
  const n = (v) => (V.name === v || (v === 'items' && V.name === 'item') ? ' on' : '');
  $('#side').innerHTML = `
    <div class="brand"><span class="mark">${icon('box', 'sm')}</span>Inventory</div>
    <button class="nav${n('home')}" data-a="go" data-v="home">${icon('home')}Home</button>
    <button class="nav${n('items')}" data-a="go" data-v="items" data-cat="all">${icon('grid')}All items<span class="n">${sum(items())}</span></button>
    <button class="nav${n('pantry')}" data-a="go" data-v="pantry">${icon('basket')}Pantry${lows ? `<span class="dot">${lows} low</span>` : ''}</button>
    <button class="nav${n('shop')}" data-a="go" data-v="shop">${icon('list')}Shopping list${shopN ? `<span class="n">${shopN}</span>` : ''}</button>
    <button class="nav${n('family')}" data-a="go" data-v="family">${icon('users')}Family</button>
    <button class="nav${n('settings')}" data-a="go" data-v="settings">${icon('gear')}Settings</button>
    <div class="grow"></div>
    <button class="who" data-a="go" data-v="family">${avatar(ST.settings.name)}<div><b>${esc(ST.settings.name || 'You')}</b><small>${ST.settings.shared ? 'Shared with family' : 'On this PC only'}</small></div></button>`;
}
function renderView() {
  if (!ST.settings.setupDone) return;
  if (!$('#content')) return render();
  renderSide();
  const c = $('#content');
  const views = { home: vHome, items: vItems, item: vItem, add: vAdd, pantry: vPantry, shop: vShop, family: vFamily, settings: vSettings };
  c.innerHTML = (views[V.name] || vHome)();
  c.classList.toggle('tight', V.name === 'items');
}
function go(name, extra = {}) {
  V = { name, ...extra };
  if (name !== 'add') { D = null; stopCam(); }
  renderView(); $('#content').scrollTop = 0;
}

// ---------- photos / placeholders ----------
function ph(i, cls = '') {
  if (i.photo) return `<img src="${photoUrl(i.photo)}" alt="" loading="lazy" onerror="this.replaceWith(Object.assign(document.createElement('span'),{className:'noph',innerHTML:'<svg class=&quot;i&quot;><use href=&quot;#i-${CAT[i.cat]?.icon || 'box'}&quot;/></svg>'}))">`;
  return `<span class="noph ${cls}">${icon(CAT[i.cat]?.icon || 'box')}</span>`;
}
function thumb(i) { return `<span class="thumb">${i.photo ? `<img src="${photoUrl(i.photo)}" alt="">` : icon(CAT[i.cat]?.icon || 'box')}</span>`; }
function stepper(i) {
  return `<div class="q"><button class="qb" data-a="qty" data-id="${i.id}" data-d="-1" aria-label="One less ${esc(i.name)}" ${qty(i) <= 0 ? 'disabled' : ''}>${icon('minus')}</button><span class="qv">${qty(i)}</span><button class="qb" data-a="qty" data-id="${i.id}" data-d="1" aria-label="One more ${esc(i.name)}">${icon('plus')}</button></div>`;
}

// ---------- HOME ----------
function vHome() {
  const all = items();
  const h = new Date().getHours();
  const hello = h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
  const lows = all.filter(isLow);
  const soon = all.filter((i) => i.expiry && daysTo(i.expiry) <= 3);
  const cards = CATS.map((c) => {
    const list = all.filter((i) => i.cat === c.id);
    const pics = list.filter((i) => i.photo).sort((a, b) => b.created - a.created).slice(0, 4);
    const subs = countBy(list, 'sub').slice(0, 2).map(([s, n]) => `${n} ${s.toLowerCase()}`).join(' · ');
    const low = c.id === 'pantry' ? list.filter(isLow).length : 0;
    return `<button class="cat" data-a="go" data-v="items" data-cat="${c.id}">
      <div class="ph">${pics.length ? `<div class="mosaic ${pics.length < 4 ? 'one' : ''}">${(pics.length < 4 ? pics.slice(0, 1) : pics).map((p) => `<img src="${photoUrl(p.photo)}" alt="">`).join('')}</div>` : icon(c.icon, 'lg')}</div>
      <div class="cb"><div class="cn">${c.name}</div><div class="cc">${sum(list)}</div><div class="cs">${low ? `<span class="tag low">${low} low</span>` : esc(subs || (list.length ? c.unit : 'Nothing yet'))}</div></div></button>`;
  }).join('');
  const recent = [...all].sort((a, b) => b.created - a.created).slice(0, 5);
  return `<h1>${hello}${ST.settings.name ? ', ' + esc(ST.settings.name) : ''}</h1>
    <p class="sub">${plural(sum(all), 'thing')} at home${lows.length ? ` · ${plural(lows.length, 'pantry item')} running low` : ''}${soon.length ? ` · ${soon.length} expiring soon` : ''}</p>
    <div class="cats">${cards}</div>
    <div class="cols2">
      <div class="card"><h2 class="row">${icon('alert')}Running low</h2>
        ${lows.length ? lows.slice(0, 6).map((i) => `<div class="li">${thumb(i)}<div><div class="t">${esc(i.name)}</div><div class="s">${esc(i.loc || 'Pantry')} · usually keep ${num(i.keep, lowAt(i) + 1)}</div></div><div class="r">${stepper(i)}</div></div>`).join('') + (lows.length > 6 ? `<div class="li"><button class="btn ghost" data-a="go" data-v="pantry">See all ${lows.length}</button></div>` : '')
          : `<div class="empty" style="padding:1.2rem"><b>Nothing is running low</b>Pantry items show up here when you're down to the last one.</div>`}
      </div>
      <div class="card"><h2>Recently added</h2>
        ${recent.length ? recent.map((i) => `<div class="li click" data-a="item" data-id="${i.id}">${thumb(i)}<div style="min-width:0"><div class="t">${esc(i.name)}</div><div class="s">${esc([catName(i.cat), i.sub !== i.name && i.sub, i.loc].filter(Boolean).join(' · '))}${i.addedBy && i.addedBy !== ST.settings.name ? ` · added by ${esc(i.addedBy)}` : ''}</div></div><div class="r"><span class="tag">${ago(i.created)}</span></div></div>`).join('')
          : `<div class="empty" style="padding:1.2rem"><b>No items yet</b>Use Add item to put in your first one.</div>`}
      </div>
    </div>`;
}

// ---------- ITEMS (grid + counts + filters) ----------
function filtered() {
  let list = items();
  if (F.q) list = list.filter((i) => matchesQ(i, F.q));
  if (F.cat !== 'all') list = list.filter((i) => i.cat === F.cat);
  const beforeSub = list;
  if (F.sub) list = list.filter((i) => i.sub === F.sub);
  const beforeAttr = list;
  if (F.color) list = list.filter((i) => i.color === F.color);
  if (F.like === 'yes') list = list.filter((i) => num(i.like) > 0);
  if (F.like === 'no') list = list.filter((i) => num(i.like) < 0);
  if (F.loc) list = list.filter((i) => i.loc === F.loc);
  const sorts = { new: (a, b) => b.created - a.created, name: (a, b) => String(a.name).localeCompare(b.name), qty: (a, b) => qty(b) - qty(a), price: (a, b) => num(b.price) - num(a.price) };
  list = [...list].sort(sorts[F.sort] || sorts.new);
  return { list, beforeSub, beforeAttr };
}
function vItems() {
  const { list, beforeSub, beforeAttr } = filtered();
  const base = F.q ? items().filter((i) => matchesQ(i, F.q)) : items();
  const catChips = [['all', 'All', sum(base)], ...CATS.map((c) => [c.id, c.name, sum(base.filter((i) => i.cat === c.id))])]
    .map(([id, n, c]) => `<button class="fchip ${F.cat === id ? 'on' : ''}" data-a="f" data-k="cat" data-val="${id}">${n} <span class="c">${c}</span></button>`).join('');
  const subs = F.cat !== 'all' ? countBy(beforeSub, 'sub') : [];
  const colors = countBy(beforeAttr, 'color');
  const locs = countBy(beforeAttr, 'loc');
  const what = F.sub ? F.sub.toLowerCase() : F.cat !== 'all' ? (CAT[F.cat].unit === 'pairs' ? 'pairs of shoes' : catName(F.cat).toLowerCase() + ' items') : 'things';
  const total = sum(list);
  const why = [];
  const cb = countBy(list, 'color'); if (cb.length) { const top = cb.slice(0, 4); const rest = total - top.reduce((x, [, n]) => x + n, 0); why.push(top.map(([c, n]) => `${n} ${c.toLowerCase()}`).join(' · ') + (rest > 0 ? ` · ${rest} ${cb.length > 4 ? 'other' : 'no colour set'}` : '')); }
  const liked = sum(list.filter((i) => num(i.like) > 0)), disliked = sum(list.filter((i) => num(i.like) < 0));
  if (liked || disliked) why.push(`${liked} liked, ${disliked} disliked`);
  const lb = countBy(list, 'loc'); if (lb.length) why.push(`${lb[0][1]} in ${lb[0][0].toLowerCase()}`);
  const anyF = F.sub || F.color || F.like || F.loc;
  return `<div class="crumb">${F.q ? `Search results for <b>"${esc(F.q)}"</b>` : F.cat === 'all' ? '<b>All items</b>' : `<button data-a="f" data-k="cat" data-val="all">All items</button>${icon('next', 'sm')}${F.sub ? `<button data-a="f" data-k="sub" data-val="">${catName(F.cat)}</button>${icon('next', 'sm')}<b>${esc(F.sub)}</b>` : `<b>${catName(F.cat)}</b>`}`}</div>
    <div class="filters">${catChips}</div>
    ${subs.length ? `<div class="filters">${subs.map(([s, n]) => `<button class="fchip ${F.sub === s ? 'on' : ''}" data-a="f" data-k="sub" data-val="${esc(s)}">${esc(s)} <span class="c">${n}</span></button>`).join('')}</div>` : ''}
    <div class="filters">
      <select class="select ${F.color ? 'on' : ''}" data-f="color" aria-label="Colour"><option value="">Any colour</option>${colors.map(([c, n]) => `<option value="${esc(c)}" ${F.color === c ? 'selected' : ''}>${esc(c)} (${n})</option>`).join('')}</select>
      <button class="fchip ${F.like === 'yes' ? 'on' : ''}" data-a="f" data-k="like" data-val="yes">${icon('up', 'sm')}Liked</button>
      <button class="fchip ${F.like === 'no' ? 'on' : ''}" data-a="f" data-k="like" data-val="no">${icon('down', 'sm')}Disliked</button>
      <select class="select ${F.loc ? 'on' : ''}" data-f="loc" aria-label="Place"><option value="">Any place</option>${locs.map(([c, n]) => `<option value="${esc(c)}" ${F.loc === c ? 'selected' : ''}>${esc(c)} (${n})</option>`).join('')}</select>
      ${anyF ? `<button class="fchip" data-a="clearf">${icon('x', 'sm')}Clear filters</button>` : ''}
      <span class="spacer"></span>
      <select class="select" data-f="sort" aria-label="Sort">${[['new', 'Newest first'], ['name', 'Name A–Z'], ['qty', 'Most first'], ['price', 'Highest price']].map(([v, n]) => `<option value="${v}" ${F.sort === v ? 'selected' : ''}>${n}</option>`).join('')}</select>
    </div>
    <div class="count-banner"><span class="big">${total}</span><div><div class="what">${esc(F.color ? F.color.toLowerCase() + ' ' : '')}${esc(what)}${F.like === 'yes' ? ' you like' : F.like === 'no' ? " you don't like" : ''}${F.loc ? ' in ' + esc(F.loc.toLowerCase()) : ''}</div><div class="why">${esc(why.join('  |  ')) || 'Add items to see counts here.'}</div></div></div>
    ${list.length ? `<div class="grid">${list.map(card).join('')}</div>` : `<div class="empty"><b>Nothing here${anyF || F.q ? ' with these filters' : ' yet'}</b>${F.q ? 'Try different words.' : 'Use Add item to put something in.'}</div>`}`;
}
function card(i) {
  const like = num(i.like);
  return `<button class="it" data-a="item" data-id="${i.id}">
    <div class="ph">${ph(i)}</div>
    ${like ? `<span class="lk ${like > 0 ? 'yes' : 'no'}">${icon(like > 0 ? 'up' : 'down', 'sm')}</span>` : ''}
    ${qty(i) !== 1 ? `<span class="qty">×${qty(i)}</span>` : ''}
    <div class="ib"><div class="t">${esc(i.name)}</div><div class="s">${i.color ? `<span class="sw" style="background:${swatch(i.color)}"></span>${esc(i.color)} · ` : ''}${esc([i.size, i.loc || i.sub].filter(Boolean).join(' · ') || catName(i.cat))}</div></div></button>`;
}

// ---------- ITEM DETAIL ----------
function vItem() {
  const i = byId(V.id);
  if (!i) return `<div class="empty"><b>That item is gone</b>It may have been removed on another PC. <button class="btn ghost" data-a="go" data-v="items">Back to items</button></div>`;
  const like = num(i.like);
  const p = (k, v, w) => v === '' || v == null ? '' : `<div class="prop ${w ? 'w2' : ''}"><span>${k}</span><span>${v}</span></div>`;
  const exp = i.expiry ? daysTo(i.expiry) : null;
  return `<div class="crumb"><button data-a="back">${icon('back', 'sm')} Back</button><span>·</span><button data-a="go" data-v="items" data-cat="${i.cat}">${catName(i.cat)}</button>${i.sub ? `${icon('next', 'sm')}<button data-a="go" data-v="items" data-cat="${i.cat}" data-sub="${esc(i.sub)}">${esc(i.sub)}</button>` : ''}<span class="spacer"></span><button class="btn ghost" data-a="edit" data-id="${i.id}">${icon('pen')}Edit</button><button class="btn danger" data-a="del" data-id="${i.id}">${icon('trash')}Remove</button></div>
  <div class="detail">
    <div><div class="ph">${ph(i)}</div></div>
    <div>
      <h1 style="font-size:2rem">${esc(i.name)}</h1><div class="muted">${esc([i.brand, 'Added ' + fmtDate(i.created) + (i.addedBy ? ' by ' + i.addedBy : '')].filter(Boolean).join(' · '))}</div>
      <div class="row wrap" style="margin-top:.8rem"><span class="tag acc">${catName(i.cat)}${i.sub ? ' › ' + esc(i.sub) : ''}</span>${(i.tags || []).map((t) => `<span class="tag">${esc(t)}</span>`).join('')}${isLow(i) ? '<span class="tag low">Running low</span>' : ''}${exp != null ? `<span class="tag ${exp < 0 ? 'low' : exp <= 7 ? 'soon' : ''}">${exp < 0 ? 'Expired' : 'Expires'} ${esc(new Date(i.expiry + 'T12:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' }))}</span>` : ''}</div>
      <div class="props">
        <div class="prop"><span>Quantity</span><span>${stepper(i)}</span></div>
        ${p('Size', esc(i.size))}
        ${p('Colour', i.color ? `<span class="sw" style="background:${swatch(i.color)}"></span>${esc(i.color)}` : '')}
        ${p('Brand', esc(i.brand))}
        ${p('Kept in', i.loc ? `${icon('pin', 'sm')}${esc(i.loc)}` : '')}
        ${p('Price', esc(money(i.price, i.currency)))}
        ${tracksStock(i) ? p('Low when', `${lowAt(i)} or fewer`) + p('Usually keep', num(i.keep, lowAt(i) + 1)) : ''}
        ${i.link ? p('Link', `<a data-a="open" data-url="${esc(i.link)}">${icon('link', 'sm')}${esc(i.link.replace(/^https?:\/\/(www\.)?/, '').slice(0, 48))}</a>`, true) : ''}
        ${i.updatedBy && i.updated !== i.created ? p('Last changed', `${esc(ago(i.updated))} by ${esc(i.updatedBy)}`, true) : ''}
      </div>
      <div class="label">Do you like it?</div>
      <div class="likes">
        <button class="likebtn yes ${like > 0 ? 'on' : ''}" data-a="like" data-id="${i.id}" data-v="1">${icon('up')}I like it</button>
        <button class="likebtn no ${like < 0 ? 'on' : ''}" data-a="like" data-id="${i.id}" data-v="-1">${icon('down')}Not for me</button>
      </div>
      <textarea class="notes" id="notes" data-id="${i.id}" placeholder="Notes: why you like it or not, how it fits, what to wear it with…">${esc(i.notes || '')}</textarea>
      <div class="small muted" style="margin-top:.3rem">Notes save when you click away.</div>
    </div>
  </div>`;
}

// ---------- ADD / EDIT ----------
function newDraft(way = 'hand', extra = {}) {
  const cat = F.cat !== 'all' ? F.cat : V.name === 'pantry' ? 'pantry' : '';
  return { way, link: '', src: '', desc: '', busy: '', catAuto: true, f: { name: '', cat, sub: F.sub || '', qty: 1, size: '', color: '', brand: '', loc: cat ? CAT[cat].place : '', price: '', currency: '', link: '', photo: '', tags: '', notes: '', expiry: '', lowAt: '', keep: '' }, ...extra };
}
function vAdd() {
  if (!D) D = newDraft();
  const f = D.f;
  const editing = !!D.id;
  const way = (id, ic, t, s) => `<button class="way ${D.way === id ? 'on' : ''}" data-a="way" data-w="${id}"><span class="ic">${icon(ic)}</span><div>${t}<small>${s}</small></div></button>`;
  const cat = CAT[f.cat];
  const subs = cat ? cat.subs : CATS.flatMap((c) => c.subs);
  const stock = f.cat === 'pantry' || (f.lowAt !== '' && f.lowAt != null);
  const fld = (k, label, attrs = '', cls = '') => `<div class="fl ${cls}"><label for="d-${k}">${label}</label><input class="field" id="d-${k}" data-d="${k}" value="${esc(f[k] ?? '')}" ${attrs}></div>`;
  return `<h1 style="margin-bottom:1rem">${editing ? 'Edit ' + esc(f.name || 'item') : 'Add an item'}</h1>
    ${editing ? '' : `<div class="ways">
      ${way('cam', 'cam', 'Take a picture', 'Uses your webcam')}
      ${way('upload', 'upload', 'Upload a photo', 'From this PC')}
      ${way('link', 'link', 'Paste a link', 'From any store')}
      ${way('hand', 'pen', 'Type it in', 'Fill in by hand')}
    </div>`}
    ${D.way === 'link' && !editing ? `<form class="linkrow" data-form="link"><input class="field" id="link" placeholder="Paste a product link, e.g. https://www.nike.com/t/…" value="${esc(D.link)}" autocomplete="off"><button class="btn dark" ${D.busy ? 'disabled' : ''}>${D.busy === 'link' ? '<span class="busy"></span>Reading…' : 'Read link'}</button></form>` : ''}
    <div class="form">
      <div>
        <div class="ph ${f.photo ? 'has' : ''}">${f.photo ? `<img src="${photoUrl(f.photo)}" alt="">${D.src ? `<span class="src">From ${esc(D.src)}</span>` : ''}` : `<span class="noph">${icon('cam')}<span class="small">No photo yet</span></span>`}</div>
        <div class="row" style="margin-top:.6rem"><button class="btn ghost" style="flex:1" data-a="cam">${icon('cam')}Camera</button><button class="btn ghost" style="flex:1" data-a="upload">${icon('upload')}Upload</button>${f.photo ? `<button class="btn ghost icon" data-a="nophoto" title="Remove photo" aria-label="Remove photo">${icon('x')}</button>` : ''}</div>
      </div>
      <form data-form="item">
        <div class="fgrid">
          ${fld('name', 'Name', 'required placeholder="e.g. Navy wool sweater"', 'w2')}
          ${fld('brand', 'Brand')}
          <div class="fl"><label for="d-cat">Category</label><select class="field" id="d-cat" data-d="cat" required><option value="">Choose…</option>${CATS.map((c) => `<option value="${c.id}" ${f.cat === c.id ? 'selected' : ''}>${c.name}</option>`).join('')}</select></div>
          ${fld('sub', 'Kind', `list="subs" placeholder="e.g. ${esc(subs[0] || '')}"`)}
          <div class="fl"><label for="d-qty">Quantity</label><div class="stepfield"><button type="button" class="qb" data-a="dq" data-d="-1" aria-label="Less">${icon('minus')}</button><input class="field" id="d-qty" data-d="qty" type="number" min="0" step="1" value="${esc(f.qty)}"><button type="button" class="qb" data-a="dq" data-d="1" aria-label="More">${icon('plus')}</button></div></div>
          ${fld('color', 'Colour', 'list="colors" placeholder="e.g. Navy"')}
          ${fld('size', 'Size', 'placeholder="e.g. M, 10, 1 L"')}
          ${fld('loc', 'Kept in', 'list="places" placeholder="e.g. Bedroom closet"')}
          ${fld('price', 'Price', 'inputmode="decimal" placeholder="e.g. 49.99"')}
          ${fld('link', 'Link', 'placeholder="https://…"', 'w2')}
          ${fld('tags', 'Tags', 'placeholder="winter, gift, work"')}
          ${stock ? `${fld('lowAt', 'Low when at or below', 'type="number" min="0" placeholder="1"')}${fld('keep', 'Usually keep', 'type="number" min="1" placeholder="2"')}${fld('expiry', 'Expires', 'type="date"')}` : `<div class="fl"><label>&nbsp;</label><button type="button" class="btn ghost wide" data-a="trackstock">${icon('basket')}Track stock</button></div>`}
          <div class="fl w3"><label for="d-notes">Notes</label><textarea class="field" id="d-notes" data-d="notes" placeholder="Anything worth remembering: do you like it, does it fit…">${esc(f.notes)}</textarea></div>
        </div>
        <div class="ai">${icon('spark')}<div><b>Fill in with AI</b> · looks at the photo${D.way === 'link' ? ' and the store page' : ''} for type, colour and brand. ${ST.settings.hasKey ? 'Uses your Anthropic key.' : 'Needs your own Anthropic key in Settings.'}</div><span class="spacer"></span><button type="button" class="btn ghost" data-a="ai" ${D.busy ? 'disabled' : ''}>${D.busy === 'ai' ? '<span class="busy"></span>Looking…' : 'Identify'}</button></div>
        <div class="row" style="margin-top:1.1rem"><span class="spacer"></span><button type="button" class="btn ghost big" data-a="cancel">Cancel</button><button class="btn primary big" ${D.busy ? 'disabled' : ''}>${icon('check')}${editing ? 'Save changes' : 'Save item'}</button></div>
      </form>
    </div>
    <datalist id="subs">${subs.map((s) => `<option value="${esc(s)}">`).join('')}</datalist>
    <datalist id="colors">${Object.keys(COLORS).map((s) => `<option value="${esc(s)}">`).join('')}</datalist>
    <datalist id="places">${places().map((s) => `<option value="${esc(s)}">`).join('')}</datalist>`;
}
const DRAFT_KEYS = ['name', 'cat', 'sub', 'qty', 'size', 'color', 'brand', 'loc', 'price', 'currency', 'link', 'photo', 'tags', 'notes', 'expiry', 'lowAt', 'keep', 'store'];
function draftFields() {
  const f = D.f, out = {};
  for (const k of DRAFT_KEYS) {
    let v = f[k];
    if (k === 'tags') v = String(v || '').split(',').map((t) => t.trim()).filter(Boolean);
    else if (['qty', 'price', 'lowAt', 'keep'].includes(k)) v = v === '' || v == null ? (k === 'qty' ? 1 : null) : num(String(v).replace(/[^\d.]/g, ''), null);
    else v = String(v ?? '').trim();
    if (k === 'color') v = normColor(v);
    out[k] = v;
  }
  if (out.cat === 'pantry' && out.lowAt == null) out.lowAt = 1;
  return out;
}
async function saveDraft() {
  const f = draftFields();
  if (!f.name) return toast('Give it a name first.', true);
  if (!f.cat) return toast('Choose a category.', true);
  if (D.id) {
    const old = byId(D.id) || {};
    const changed = {};
    for (const [k, v] of Object.entries(f)) if (JSON.stringify(v ?? null) !== JSON.stringify(old[k] ?? (k === 'tags' ? [] : null)) && !(v === '' && old[k] == null)) changed[k] = v;
    if (Object.keys(changed).length) await put(D.id, changed, `edited ${f.name}`);
    const id = D.id; D = null; go('item', { id }); toast('Saved.');
  } else {
    const id = uuid();
    await put(id, { ...f, like: 0 }, `added ${f.name}${f.qty > 1 ? ' ×' + f.qty : ''} to ${catName(f.cat)}`);
    D = null; go('item', { id, from: 'add' }); toast(`Added ${f.name}.`);
  }
}
async function readLink() {
  const url = ($('#link')?.value || '').trim();
  if (!url) return toast('Paste a link first.', true);
  D.link = url; D.busy = 'link'; renderView();
  try {
    const r = await desk.inspect(url);
    const f = D.f;
    const cat = (D.catAuto ? guessCat(r.name + ' ' + r.description) : f.cat) || f.cat || '';
    if (cat !== f.cat && (!f.loc || CATS.some((c) => c.place === f.loc))) f.loc = '';
    Object.assign(f, {
      name: r.name || f.name, brand: r.brand || f.brand || '', price: r.price ?? f.price, currency: r.currency || f.currency, link: url, photo: r.photo || f.photo,
      color: normColor(r.color) || f.color, cat, sub: f.sub || guessSub(cat, r.name), loc: f.loc || (cat ? CAT[cat].place : ''), store: r.store,
    });
    D.src = r.domain; D.desc = [r.name, r.brand && 'Brand: ' + r.brand, r.color && 'Colour: ' + r.color, r.description].filter(Boolean).join('\n');
    toast(r.photo ? `Read ${r.domain}. Check the details and save.` : `Read ${r.domain}, but it had no photo. Add one if you like.`);
  } catch (e) { toast(e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), true); }
  D.busy = ''; renderView();
}
async function aiIdentify() {
  if (!ST.settings.hasKey) { const ok = await confirmBox('Add your Anthropic key', 'AI is optional. To use it, paste your own Anthropic API key in Settings. It is stored encrypted on this PC and only used when you press Identify.', 'Open Settings'); if (ok) go('settings'); return; }
  const f = D.f;
  if (!f.photo && !D.desc && !f.name) return toast('Add a photo or a link first.', true);
  D.busy = 'ai'; renderView();
  try {
    const image = f.photo ? await toJpegDataUrl(photoUrl(f.photo), 1024) : '';
    const text = D.desc || [f.name && 'Name: ' + f.name, f.brand && 'Brand: ' + f.brand].filter(Boolean).join('\n');
    const r = await desk.identify({ image, text });
    if (r.category && CAT[r.category]) { if (!f.cat || f.cat !== r.category) f.loc = f.loc && f.cat ? f.loc : CAT[r.category].place; f.cat = r.category; }
    if (r.subcategory) f.sub = CAT[f.cat]?.subs.find((s) => s.toLowerCase() === r.subcategory.toLowerCase()) || r.subcategory;
    if (r.name && (!f.name || !D.desc)) f.name = r.name;
    if (r.color) f.color = normColor(r.color);
    if (r.brand && !f.brand) f.brand = r.brand;
    if (r.size && !f.size) f.size = r.size;
    if (r.tags?.length && !f.tags) f.tags = r.tags.slice(0, 3).join(', ');
    toast('Filled in from the photo. Check it and save.');
  } catch (e) { toast(e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), true); }
  D.busy = ''; renderView();
}
function toJpegDataUrl(src, max) {
  return new Promise((res, rej) => {
    const im = new Image();
    im.onload = () => { const s = Math.min(1, max / Math.max(im.naturalWidth, im.naturalHeight)); const c = document.createElement('canvas'); c.width = Math.round(im.naturalWidth * s); c.height = Math.round(im.naturalHeight * s); const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(im, 0, 0, c.width, c.height); res(c.toDataURL('image/jpeg', 0.88)); };
    im.onerror = () => rej(new Error("Couldn't read that photo."));
    im.src = src;
  });
}

// ---------- camera (only on when you press the camera button) ----------
let camStream = null;
function stopCam() { if (camStream) { camStream.getTracks().forEach((t) => t.stop()); camStream = null; } }
async function openCam() {
  const s = modal(`<div class="row" style="margin-bottom:.9rem"><h2 style="margin:0">Take a picture</h2><span class="spacer"></span><button class="btn ghost icon" data-a="closecam" aria-label="Close">${icon('x')}</button></div>
    <div class="cam" id="cam"><span><span class="busy"></span> Starting the camera…</span></div>
    <div class="row" style="margin-top:1rem" id="camctl"><span class="muted small">Hold the item in front of the camera with a plain background behind it.</span><span class="spacer"></span><button class="btn primary big" data-a="snap" disabled>${icon('cam')}Take photo</button></div>`);
  try {
    camStream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
    if (!s.isConnected) return stopCam();
    const v = document.createElement('video'); v.autoplay = true; v.playsInline = true; v.muted = true; v.srcObject = camStream;
    $('#cam').replaceChildren(v); s.querySelector('[data-a=snap]').disabled = false;
  } catch (e) {
    $('#cam').innerHTML = `<span style="padding:2rem;text-align:center">No camera could be opened.<br><span class="small">${esc(e.message || e.name)}</span></span>`;
  }
}
async function snap() {
  const v = $('#cam video'); if (!v) return;
  const c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight; c.getContext('2d').drawImage(v, 0, 0);
  stopCam();
  const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.9));
  const url = URL.createObjectURL(blob);
  $('#cam').innerHTML = `<img src="${url}" alt="">`;
  $('#camctl').innerHTML = `<span class="spacer"></span><button class="btn ghost big" data-a="retake">Retake</button><button class="btn primary big" data-a="usephoto">${icon('check')}Use this photo</button>`;
  $('#camctl').dataset.blob = url;
  snap.blob = blob;
}
async function usePhoto() {
  try {
    const f = await desk.photoFromBytes(new Uint8Array(await snap.blob.arrayBuffer()), 'image/jpeg');
    if (!D) D = newDraft('cam');
    D.f.photo = f; D.src = ''; closeModal();
    if (V.name !== 'add') go('add'); else renderView();
  } catch (e) { toast(e.message, true); }
}

// ---------- PANTRY ----------
function vPantry() {
  const all = items().filter((i) => i.cat === 'pantry');
  const locs = countBy(all, 'loc');
  let list = all;
  if (PF.loc) list = list.filter((i) => i.loc === PF.loc);
  if (PF.low) list = list.filter(isLow);
  list = [...list].sort((a, b) => (isLow(b) - isLow(a)) || String(a.name).localeCompare(b.name));
  const lows = all.filter(isLow).length;
  const soon = all.filter((i) => i.expiry && daysTo(i.expiry) <= 7).length;
  return `<div class="pantry"><div>
    <div class="row"><h1>Pantry</h1><span class="spacer"></span><button class="btn ghost" data-a="add" data-cat="pantry">${icon('plus')}Add groceries</button></div>
    <p class="sub" style="margin-bottom:1rem">${plural(all.length, 'item')} · ${lows} running low${soon ? ` · ${soon} expire within a week` : ''}</p>
    <div class="filters"><button class="fchip ${!PF.loc && !PF.low ? 'on' : ''}" data-a="pf" data-k="all">All</button>${locs.map(([l, n]) => `<button class="fchip ${PF.loc === l ? 'on' : ''}" data-a="pf" data-k="loc" data-val="${esc(l)}">${esc(l)} <span class="c">${n}</span></button>`).join('')}<button class="fchip ${PF.low ? 'on' : ''}" data-a="pf" data-k="low">${icon('alert', 'sm')}Low only</button></div>
    ${list.length ? list.map((i) => {
      const e = i.expiry ? daysTo(i.expiry) : null;
      return `<div class="prow ${isLow(i) ? 'low' : ''}">${thumb(i)}<div style="min-width:0"><div class="t" data-a="item" data-id="${i.id}">${esc(i.name)}</div><div class="s">${esc(i.loc || '')}${isLow(i) ? `<span class="tag low">${qty(i) === 0 ? 'Out' : 'Low'}</span>` : ''}${e != null ? `<span class="tag ${e < 0 ? 'low' : e <= 7 ? 'soon' : ''}">${e < 0 ? 'Expired' : e === 0 ? 'Expires today' : 'Expires ' + new Date(i.expiry + 'T12:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</span>` : ''}${i.size ? ` · ${esc(i.size)}` : ''}</div></div><div class="r">${stepper(i)}</div></div>`;
    }).join('') : `<div class="empty"><b>${all.length ? 'Nothing matches' : 'No groceries yet'}</b>${all.length ? '' : 'Add what you keep in the fridge, freezer and cupboards.'}</div>`}
  </div>${shopPanel(false)}</div>`;
}

// ---------- SHOPPING LIST ----------
function shopEntries() {
  const auto = items().filter(isLow).map((i) => ({ auto: true, id: i.id, name: i.name, n: need(i), why: `${qty(i) === 0 ? 'Out' : 'Only ' + qty(i) + ' left'} · ${i.loc || catName(i.cat)}` }));
  const manual = [...ST.data.list].sort((a, b) => (a.done - b.done) || a.created - b.created).map((l) => ({ id: l.id, name: l.name, done: !!l.done, why: l.addedBy && l.addedBy !== ST.settings.name ? 'Added by ' + l.addedBy : '' }));
  return { auto, manual };
}
function shopPanel(big) {
  const { auto, manual } = shopEntries();
  const row = (e) => `<div class="si ${e.done ? 'done' : ''}"><button class="box ${e.done ? 'on' : ''}" data-a="${e.auto ? 'buy' : 'tick'}" data-id="${e.id}" aria-label="${e.done ? 'Untick' : 'Tick'} ${esc(e.name)}">${e.done ? icon('check', 'sm') : ''}</button><span class="txt">${esc(e.name)}${e.n > 1 ? ` ×${e.n}` : ''}${e.why ? `<span class="why">${esc(e.why)}</span>` : ''}</span>${e.auto ? '' : `<button class="x noprint" data-a="unlist" data-id="${e.id}" aria-label="Remove ${esc(e.name)}">${icon('x', 'sm')}</button>`}</div>`;
  const anyDone = manual.some((m) => m.done);
  return `<div class="shop" ${big ? 'style="position:static;max-width:46rem"' : ''}>
    <h2 class="row">${icon('list')}Shopping list</h2>
    <div class="small muted" style="margin:-.4rem 0 .5rem">Low pantry items are added for you. Tick one when you've bought it and it goes back into the pantry.</div>
    ${auto.map(row).join('')}${manual.map(row).join('')}
    ${!auto.length && !manual.length ? '<div class="small muted" style="padding:.8rem 0">Nothing to buy right now.</div>' : ''}
    <form class="addline noprint" data-form="list"><input class="field" id="listadd" placeholder="Add something else…" autocomplete="off"><button class="btn dark icon" aria-label="Add to list">${icon('plus')}</button></form>
    <div class="row wrap noprint" style="margin-top:.8rem"><button class="btn ghost" style="flex:1" data-a="copylist">${icon('copy')}Copy</button><button class="btn ghost" style="flex:1" data-a="printlist">${icon('print')}Print</button>${anyDone ? `<button class="btn ghost wide" data-a="clearticked">${icon('trash')}Clear ticked items</button>` : ''}</div>
  </div>`;
}
function vShop() { return `<h1>Shopping list</h1><p class="sub">Made from what's running low, plus anything you add.</p>${shopPanel(true)}`; }

// ---------- FAMILY ----------
function vFamily() {
  const s = ST.settings, d = ST.data;
  const members = [...d.members].sort((a, b) => (b.id === s.device) - (a.id === s.device) || b.seen - a.seen);
  return `<h1>Family</h1><p class="sub">Everyone in the house can use the same inventory. Each change shows who made it.</p>
  <div class="fam">
    <div class="opt ${s.shared ? '' : 'rec'}">
      <div class="row"><h2 style="margin:0">Shared household folder</h2><span class="tag acc">${s.shared ? 'On' : 'Recommended'}</span></div>
      ${s.shared ? `
        <div class="pathbox">${icon('folder')}<span>${esc(s.dataDir)}</span></div>
        <div class="status">${icon('sync')}Sharing is on. Changes from others appear here within seconds of OneDrive / Google Drive syncing them.</div>
        <div style="margin-top:1rem">${members.map((m) => `<div class="member">${avatar(m.name)}<div><b>${esc(m.name)}</b>${m.id === s.device ? ' (you)' : ''}<div class="s">${esc(m.pc || '')} · ${m.id === s.device ? 'this PC' : 'last opened ' + ago(m.seen || m.updated)}</div></div></div>`).join('')}</div>
        <div class="row wrap" style="margin-top:1rem"><button class="btn ghost" data-a="folder">${icon('folder')}Open folder</button><button class="btn ghost" data-a="sharestop">Stop sharing on this PC</button></div>`
      : `<p style="margin:.6rem 0 .4rem;color:var(--ink2)">Put the inventory in a folder you already share, like a shared OneDrive or Google Drive folder. Everyone's copy of the app reads and writes there. Nothing you've entered is lost; it moves along with you.</p>
        <ol class="steps-ol"><li>Click <b>Share in a folder</b> and pick a shared folder. A <b>Home Inventory</b> folder is made inside it.</li><li>Share that folder with your family in OneDrive or Google Drive.</li><li>They install Inventory and choose <b>Join my family's inventory</b>, then pick the same folder.</li></ol>
        <div class="row wrap" style="margin-top:1rem"><button class="btn primary" data-a="share">${icon('folder')}Share in a folder</button><button class="btn ghost" data-a="join">${icon('users')}Join a family folder</button></div>`}
      <div class="card" style="margin-top:1.2rem;background:var(--panel);border:0"><h2 class="row" style="margin-bottom:.4rem">${icon('download')}The app for your family</h2><p class="small" style="margin:0 0 .8rem;color:var(--ink2)">Send them <b>Inventory Setup 1.0.0.exe</b> for a Windows PC or <b>Inventory for Mac</b> (Apple Silicon or Intel zip) for a Mac (by email, USB stick or the shared folder). No admin rights needed.</p><button class="btn dark" data-a="installer">${icon('folder')}Show the installer file</button></div>
    </div>
    <div style="display:flex;flex-direction:column;gap:1.2rem">
      <div class="opt"><h2>Recent changes</h2>
        ${d.activity.length ? d.activity.slice(0, 12).map((a) => `<div class="act">${avatar(a.by)}<div><b>${esc(a.by === s.name ? 'You' : a.by)}</b> ${esc(a.note)}<time>${ago(a.ts)}</time></div></div>`).join('') : '<div class="muted small">Nothing yet.</div>'}
      </div>
      <div class="opt"><h2>Or send a copy</h2>
        <p style="margin:0 0 1rem;color:var(--ink2)">Save everything, photos included, as one <b>.inventory</b> file. Email it or put it on a USB stick; the other person opens it with Import. Importing adds what's new and never deletes anything.</p>
        <div class="row"><button class="btn ghost" style="flex:1" data-a="export">${icon('file')}Export file</button><button class="btn ghost" style="flex:1" data-a="import">${icon('upload')}Import file</button></div>
      </div>
    </div>
  </div>`;
}

// ---------- SETTINGS ----------
function vSettings() {
  const s = ST.settings;
  return `<h1>Settings</h1><p class="sub">These settings are for this PC only.</p>
  <div class="settings">
    <div class="card"><h2>Your name</h2><p class="small muted" style="margin:-.4rem 0 .8rem">Shown to your family next to the changes you make.</p>
      <form class="row" data-form="name"><input class="field" id="sname" value="${esc(s.name)}" style="max-width:22rem" maxlength="40"><button class="btn dark">Save</button></form></div>
    <div class="card"><h2 class="row">${icon('text')}Text size</h2>
      <div class="seg">${[['normal', 'Normal'], ['large', 'Large'], ['xlarge', 'Extra large']].map(([v, n]) => `<button class="${s.textSize === v ? 'on' : ''}" data-a="size" data-v="${v}">${n}</button>`).join('')}</div></div>
    <div class="card"><h2 class="row">${icon('spark')}AI (optional)</h2>
      <p class="small" style="margin:-.3rem 0 .9rem;color:var(--ink2)">Lets <b>Identify</b> look at a photo or store page and fill in the type, colour and brand. It uses your own Anthropic API key (Claude Opus 5.5) and is only called when you press Identify. The key is encrypted with ${desk.os === 'darwin' ? 'the Mac keychain' : "Windows' protection"} and never leaves this computer except to Anthropic.</p>
      ${s.hasKey ? `<div class="row"><span class="status">${icon('check')}Key saved</span><span class="spacer"></span><button class="btn danger" data-a="clearkey">Remove key</button></div>`
        : `<form class="row" data-form="key"><input class="field" id="skey" type="password" placeholder="Paste your key (sk-ant-…)" autocomplete="off" style="flex:1"><button class="btn dark">${icon('key')}Save key</button></form>`}</div>
    <div class="card"><h2>Your data</h2>
      <div class="pathbox">${icon('folder')}<span>${esc(s.dataDir)}</span></div>
      <p class="small muted" style="margin:0 0 .9rem">Everything is stored here: one change-log file per PC plus a photos folder. ${plural(ST.data.changes || 0, 'change')} so far.</p>
      <div class="row wrap"><button class="btn ghost" data-a="folder">${icon('folder')}Open folder</button><button class="btn ghost" data-a="export">${icon('download')}Back up to a file</button><button class="btn ghost" data-a="import">${icon('upload')}Restore from a file</button><button class="btn ghost" data-a="redo">Run first-time setup again</button></div></div>
  </div>`;
}

// ---------- FIRST-RUN SETUP ----------
function renderSetup() {
  if (!SU) SU = { step: 0, name: ST.settings.name || '', counts: {}, rooms: new Set(), custom: {} };
  const root = $('#root');
  if (SU.step === 0) {
    root.innerHTML = `<div class="setup"><div class="drag"></div><div class="welcome">
      <div class="bigmark">${icon('box', 'lg')}</div>
      <h1>Welcome to Inventory</h1>
      <p class="sub" style="font-size:1.1rem">Keep track of your clothes, shoes, things around the house, groceries and everyday items, and share it with your family.</p>
      <label class="label" for="su-name">What should we call you?</label>
      <input class="field" id="su-name" value="${esc(SU.name)}" placeholder="Your first name" maxlength="40" style="font-size:1.15rem;min-height:3.4rem;margin-bottom:1.4rem">
      <div style="display:flex;flex-direction:column;gap:.8rem">
        <button class="choice primary" data-a="su-new"><span class="ic">${icon('plus', 'lg')}</span><div><b>Start a new inventory</b><small>We'll go through each category with quick tap-to-count buttons. Takes about two minutes.</small></div></button>
        <button class="choice" data-a="su-join"><span class="ic">${icon('users', 'lg')}</span><div><b>Join my family's inventory</b><small>Someone already set it up in a shared OneDrive or Google Drive folder.</small></div></button>
      </div></div></div>`;
    setTimeout(() => $('#su-name')?.focus(), 30);
    return;
  }
  const keep = SU.lastStep === SU.step ? root.querySelector('.setup')?.scrollTop || 0 : 0;
  SU.lastStep = SU.step;
  const c = CATS[SU.step - 1];
  const counts = (SU.counts[c.id] ||= {});
  const labels = [...c.subs, ...(SU.custom[c.id] || [])];
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const grand = Object.values(SU.counts).flatMap((o) => Object.values(o)).reduce((a, b) => a + b, 0);
  root.innerHTML = `<div class="setup"><div class="drag"></div>
    <div class="stepper">${CATS.map((x, i) => `<div class="step ${i + 1 < SU.step ? 'done' : i + 1 === SU.step ? 'now' : ''}"><span class="num">${i + 1 < SU.step ? '✓' : i + 1}</span>${x.name === 'House' ? 'House &amp; rooms' : x.name === 'Pantry' ? 'Groceries' : x.name === 'Everyday' ? 'Everyday items' : x.name}</div>`).join('')}</div>
    <h1>${esc(c.q)}</h1><p class="sub">${esc(c.hint)}</p>
    ${c.id === 'house' ? `<div class="label">Rooms</div><div class="rooms">${ROOMS.map((r) => `<button class="fchip ${SU.rooms.has(r) ? 'on' : ''}" data-a="su-room" data-v="${esc(r)}">${SU.rooms.has(r) ? icon('check', 'sm') : ''}${esc(r)}</button>`).join('')}</div><div class="label">Things</div>` : ''}
    <div class="chips">${labels.map((l) => { const n = counts[l] || 0; return `<div class="chip ${n ? 'on' : ''}"><span class="ic">${icon(c.icon)}</span><span class="nm">${esc(l)}</span><span class="ct">${n ? `<button class="cbtn" data-a="su-c" data-l="${esc(l)}" data-d="-1" aria-label="One less ${esc(l)}">${icon('minus', 'sm')}</button><span class="val">${n}</span>` : ''}<button class="cbtn add" data-a="su-c" data-l="${esc(l)}" data-d="1" aria-label="One more ${esc(l)}">${icon('plus', 'sm')}</button></span></div>`; }).join('')}</div>
    <form class="row" data-form="su-own" style="margin-top:1rem;max-width:40rem"><input class="field" id="su-own" placeholder='Something else? Type it, e.g. "${c.id === 'shoes' ? 'Hiking boots' : c.id === 'pantry' ? 'Oat milk' : c.id === 'house' ? 'Air purifier' : c.id === 'clothes' ? 'Rain jackets' : 'Car keys'}"' autocomplete="off"><button class="btn">${icon('plus')}Add</button></form>
    <div class="foot">
      <button class="btn ghost big" data-a="su-back">${icon('back')}Back</button>
      <span class="muted" style="margin-left:.4rem">${total ? `${plural(total, c.unit === 'pairs' ? 'pair' : 'item')} here · ` : ''}${plural(grand, 'item')} in total</span>
      <span class="spacer"></span>
      ${SU.step < CATS.length ? `<button class="btn ghost big" data-a="su-next">Skip ${esc(c.name.toLowerCase())}</button><button class="btn primary big" data-a="su-next">Next: ${CATS[SU.step].name === 'House' ? 'House &amp; rooms' : CATS[SU.step].name === 'Pantry' ? 'Groceries' : CATS[SU.step].name === 'Everyday' ? 'Everyday items' : CATS[SU.step].name}${icon('next')}</button>` : `<button class="btn primary big" data-a="su-done">${icon('check')}Finish setup</button>`}
    </div></div>`;
  root.querySelector('.setup').scrollTop = keep;
}
async function finishSetup() {
  const changes = [];
  let n = 0;
  for (const c of CATS) for (const [label, count] of Object.entries(SU.counts[c.id] || {})) {
    if (!count) continue;
    n += count;
    const loc = PLACE_FOR[label] && (c.id !== 'house' || !SU.rooms.size || SU.rooms.has(PLACE_FOR[label]) || !ROOMS.includes(PLACE_FOR[label])) ? PLACE_FOR[label] : c.id === 'house' && SU.rooms.size ? [...SU.rooms][0] : c.place;
    const f = { name: label, cat: c.id, sub: label, qty: count, loc, like: 0 };
    if (c.id === 'pantry') { f.lowAt = KEEP[label] && KEEP[label] >= 6 ? 2 : 1; f.keep = Math.max(KEEP[label] || 0, count, f.lowAt + 1); }
    changes.push({ k: 'put', t: 'item', e: uuid(), f });
  }
  if (changes.length) changes[0].note = `set up the inventory with ${plural(n, 'thing')}`;
  try {
    if (changes.length) ST.data = await desk.apply(changes);
    ST.settings = await desk.setSettings({ setupDone: true });
    SU = null; V = { name: 'home' }; render();
    toast(n ? `All set: ${plural(n, 'thing')} added.` : 'All set. Add your first item whenever you like.');
  } catch (e) { toast(e.message, true); }
}

// ---------- events ----------
const A = {
  go: (el) => { if (el.dataset.cat) { F = { ...F, cat: el.dataset.cat, sub: el.dataset.sub || '', color: '', like: '', loc: '' }; if (el.dataset.v === 'items' && !el.closest('#content')) F.q = '', $('#q') && ($('#q').value = ''); } go(el.dataset.v); },
  back: () => (V.from === 'add' ? go('items') : history.length ? go(V.prev || 'items') : go('items')),
  item: (el) => go('item', { id: el.dataset.id, prev: V.name === 'item' ? 'items' : V.name }),
  qty: (el) => setQty(el.dataset.id, num(el.dataset.d)),
  like: (el) => { const i = byId(el.dataset.id); const v = num(el.dataset.v); const nv = num(i.like) === v ? 0 : v; put(i.id, { like: nv }, nv > 0 ? `liked ${i.name}` : nv < 0 ? `marked ${i.name} as not for them` : undefined); },
  open: (el) => desk.open(el.dataset.url),
  f: (el) => { const k = el.dataset.k, v = el.dataset.val; if (k === 'cat') { F.cat = v; F.sub = ''; F.color = ''; F.loc = ''; } else F[k] = F[k] === v && k !== 'sub' ? '' : v; if (V.name !== 'items') go('items'); else renderView(); },
  clearf: () => { F = { ...F, sub: '', color: '', like: '', loc: '' }; renderView(); },
  clearq: () => { F.q = ''; render(); },
  add: (el) => { D = newDraft(el.dataset.cat === 'pantry' ? 'hand' : 'hand'); if (el.dataset.cat) { D.f.cat = el.dataset.cat; D.f.loc = CAT[el.dataset.cat].place; } go('add'); },
  way: (el) => { D.way = el.dataset.w; if (D.way === 'cam') openCam(); else if (D.way === 'upload') A.upload(); renderView(); if (D.way === 'link') setTimeout(() => $('#link')?.focus(), 20); },
  cam: () => openCam(),
  closecam: () => closeModal(),
  snap: () => snap(),
  retake: () => openCam(),
  usephoto: () => usePhoto(),
  upload: async () => { try { const f = await desk.pickPhoto(); if (f) { if (!D) D = newDraft('upload'); D.f.photo = f; D.src = ''; renderView(); } } catch (e) { toast(e.message, true); } },
  nophoto: () => { D.f.photo = ''; D.src = ''; renderView(); },
  dq: (el) => { D.f.qty = Math.max(0, num(D.f.qty, 1) + num(el.dataset.d)); $('#d-qty').value = D.f.qty; },
  trackstock: () => { D.f.lowAt = 1; D.f.keep = Math.max(2, num(D.f.qty, 1)); renderView(); },
  ai: () => aiIdentify(),
  cancel: () => { const id = D?.id; D = null; id ? go('item', { id }) : go(V.prev || 'home'); },
  edit: (el) => { const i = byId(el.dataset.id); D = { id: i.id, way: 'hand', link: '', src: '', desc: '', busy: '', f: { ...Object.fromEntries(DRAFT_KEYS.map((k) => [k, i[k] ?? ''])), qty: qty(i), tags: (i.tags || []).join(', ') } }; go('add', { prev: 'item' }); },
  del: async (el) => { const i = byId(el.dataset.id); if (await confirmBox(`Remove ${i.name}?`, 'It will be removed from the inventory on every PC that shares it.', 'Remove', true)) { await apply([{ k: 'del', t: 'item', e: i.id, note: `removed ${i.name}` }]); go('items'); toast(`Removed ${i.name}.`); } },
  pf: (el) => { const k = el.dataset.k; if (k === 'all') PF = { loc: '', low: false }; else if (k === 'low') PF.low = !PF.low; else PF.loc = PF.loc === el.dataset.val ? '' : el.dataset.val; renderView(); },
  buy: async (el) => { const i = byId(el.dataset.id); const n = need(i); await apply([{ k: 'adj', t: 'item', e: i.id, f: 'qty', d: n, note: `bought ${i.name}${n > 1 ? ' ×' + n : ''}` }]); toast(`${i.name} is back in the pantry (now ${qty(byId(i.id))}).`); },
  tick: (el) => { const l = ST.data.list.find((x) => x.id === el.dataset.id); apply([{ k: 'put', t: 'list', e: l.id, f: { done: !l.done } }]); },
  unlist: (el) => apply([{ k: 'del', t: 'list', e: el.dataset.id }]),
  clearticked: () => apply(ST.data.list.filter((l) => l.done).map((l) => ({ k: 'del', t: 'list', e: l.id }))),
  copylist: async () => { const { auto, manual } = shopEntries(); const text = [...auto, ...manual.filter((m) => !m.done)].map((e) => `- ${e.name}${e.n > 1 ? ' ×' + e.n : ''}`).join('\n'); await navigator.clipboard.writeText(text || '(nothing to buy)'); toast('Shopping list copied. Paste it into a message or note.'); },
  printlist: () => { if (V.name !== 'shop') go('shop'); setTimeout(() => window.print(), 50); },
  share: () => share('start'),
  join: () => share('join'),
  sharestop: async () => { if (!(await confirmBox('Stop sharing on this PC?', 'This PC goes back to its own copy (with everything in it so far). Your family keeps the shared folder.', 'Stop sharing'))) return; const r = await desk.shareStop(); ST.settings = r.settings; ST.data = r.state; renderView(); toast('Sharing is off on this PC.'); },
  folder: () => desk.openFolder(),
  installer: async () => { if (!(await desk.showInstaller())) toast('The installers are in "Downloads\\AIReason Installers" on the PC that built the app.', true); },
  export: async () => { try { const r = await desk.exportFile(); if (r) toast(`Saved ${plural(r.items, 'item')} and ${plural(r.photos, 'photo')} to one file.`); } catch (e) { toast(e.message, true); } },
  import: () => importInto(),
  size: async (el) => { ST.settings = await desk.setSettings({ textSize: el.dataset.v }); document.documentElement.dataset.size = ST.settings.textSize; renderView(); },
  clearkey: async () => { if (await confirmBox('Remove the AI key?', 'Identify will stop working until you add a key again.', 'Remove', true)) { ST.settings = await desk.clearKey(); renderView(); } },
  redo: async () => { if (await confirmBox('Run setup again?', 'Anything you count is added to what you already have. Nothing is removed.', 'Start setup')) { ST.settings = await desk.setSettings({ setupDone: false }); SU = null; render(); } },
  // setup
  'su-new': () => { SU.name = $('#su-name').value.trim(); if (!SU.name) { $('#su-name').focus(); return toast('Type your name first.', true); } desk.setSettings({ name: SU.name }).then((s) => { ST.settings = s; SU.step = 1; renderSetup(); }); },
  'su-join': async () => {
    SU.name = $('#su-name').value.trim(); if (!SU.name) { $('#su-name').focus(); return toast('Type your name first.', true); }
    ST.settings = await desk.setSettings({ name: SU.name });
    await share('join');
    if (ST.settings.shared) { ST.settings = await desk.setSettings({ setupDone: true }); SU = null; render(); toast(`Joined. ${plural(items().length, 'item')} in your family's inventory.`); }
  },
  'su-c': (el) => { const c = CATS[SU.step - 1].id; const o = (SU.counts[c] ||= {}); o[el.dataset.l] = Math.max(0, (o[el.dataset.l] || 0) + num(el.dataset.d)); renderSetup(); },
  'su-room': (el) => { const r = el.dataset.v; SU.rooms.has(r) ? SU.rooms.delete(r) : SU.rooms.add(r); renderSetup(); },
  'su-back': () => { SU.step--; renderSetup(); },
  'su-next': () => { SU.step++; renderSetup(); },
  'su-done': () => finishSetup(),
};
async function share(mode) {
  try {
    const r = await desk.shareChoose(mode);
    if (!r) return;
    ST.settings = r.settings; ST.data = r.state; if (ST.settings.setupDone) renderView();
    toast(mode === 'join' ? 'Joined the shared folder.' : 'Sharing is on. Now share that folder with your family.');
  } catch (e) { toast(e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), true); }
}
async function importInto(file) {
  try {
    const r = file ? await desk.importPath(file) : await desk.importFile();
    if (!r) return;
    ST.data = r.state; renderView();
    toast(r.changes || r.photos ? `Brought in ${plural(r.changes, 'change')} and ${plural(r.photos, 'photo')}${r.from ? ' from ' + r.from : ''}.` : 'Nothing new in that file; you already have all of it.');
  } catch (e) { toast(e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), true); }
}

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-a]');
  if (!el || el.disabled) return;
  const fn = A[el.dataset.a];
  if (fn) { e.preventDefault(); fn(el); }
});
document.addEventListener('submit', async (e) => {
  const form = e.target.closest('[data-form]'); if (!form) return;
  e.preventDefault();
  const k = form.dataset.form;
  if (k === 'item') return saveDraft();
  if (k === 'link') return readLink();
  if (k === 'list') { const v = $('#listadd').value.trim(); if (v) { await apply([{ k: 'put', t: 'list', e: uuid(), f: { name: v, done: false }, note: `put ${v} on the shopping list` }]); $('#listadd')?.focus(); } return; }
  if (k === 'name') { const v = $('#sname').value.trim(); if (!v) return; ST.settings = await desk.setSettings({ name: v }); renderView(); return toast('Name saved.'); }
  if (k === 'key') { try { ST.settings = await desk.setKey($('#skey').value); renderView(); toast('Key saved and encrypted.'); } catch (er) { toast(er.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), true); } return; }
  if (k === 'su-own') { const v = $('#su-own').value.trim(); if (!v) return; const c = CATS[SU.step - 1].id; (SU.custom[c] ||= []); if (!SU.custom[c].includes(v) && !CATS[SU.step - 1].subs.includes(v)) SU.custom[c].push(v); (SU.counts[c] ||= {})[v] = Math.max(1, SU.counts[c][v] || 0); renderSetup(); }
});
let qT;
document.addEventListener('input', (e) => {
  const t = e.target;
  if (t.id === 'q') { clearTimeout(qT); qT = setTimeout(() => { F.q = t.value.trim(); if (F.q) { F.cat = 'all'; F.sub = ''; } if (V.name !== 'items') { V = { name: 'items' }; } renderView(); const xBtn = $('.search .x'); if (!!F.q !== !!xBtn) { const pos = t.selectionStart; render(); const q = $('#q'); q.focus(); q.setSelectionRange(pos, pos); } }, 180); return; }
  if (t.dataset.d && D) { D.f[t.dataset.d] = t.value; if (t.dataset.d === 'cat') D.catAuto = false; if (t.dataset.d === 'cat') { if (!D.f.loc || CATS.some((c) => c.place === D.f.loc)) D.f.loc = CAT[t.value]?.place || ''; renderView(); } }
});
document.addEventListener('change', (e) => {
  const t = e.target;
  if (t.dataset.f) { F[t.dataset.f] = t.value; renderView(); }
  if (t.id === 'notes') { const i = byId(t.dataset.id); if (i && (i.notes || '') !== t.value) put(i.id, { notes: t.value }, `wrote a note on ${i.name}`); }
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && $('#layer .scrim')) closeModal(); });

// Paste an image anywhere on the Add screen to use it as the photo.
document.addEventListener('paste', async (e) => {
  if (V.name !== 'add' || !D) return;
  const file = [...(e.clipboardData?.files || [])].find((f) => f.type.startsWith('image/'));
  if (!file) return;
  e.preventDefault();
  try { D.f.photo = await desk.photoFromBytes(new Uint8Array(await file.arrayBuffer()), file.type); renderView(); } catch (er) { toast(er.message, true); }
});

desk.onState((s) => {
  ST.data = s;
  if (!ST.settings.setupDone) return;
  if (V.name === 'add' || document.activeElement?.id === 'notes' || document.activeElement?.closest?.('form')) return renderSide();
  renderView();
});
desk.onOpenFile(async (f) => { if (ST.settings.setupDone && (await confirmBox('Bring in this Inventory file?', esc(f) + '<br><br>New items and changes in it are added to yours. Nothing is deleted.', 'Import'))) importInto(f); });

(async () => {
  const b = await desk.boot();
  ST = { settings: b.settings, data: b.state };
  render();
})();
