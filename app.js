/* Trips — personal travel app. Offline-first; optional sync via the user's own Supabase. */
'use strict';
const APP_VERSION = '1.0.0';

// ---------------------------------------------------------------- helpers
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : 'id-' + Date.now().toString(36) + Math.random().toString(36).slice(2));
const pad = (n) => String(n).padStart(2, '0');
const todayISO = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const toDate = (iso) => new Date(iso + 'T00:00:00');
const addDays = (iso, n) => { const d = toDate(iso); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const daysBetween = (a, b) => Math.round((toDate(b) - toDate(a)) / 864e5);
const fmtDay = (iso, opt = { weekday: 'short', day: 'numeric', month: 'short' }) => iso ? toDate(iso).toLocaleDateString(undefined, opt) : '';
const fmtRange = (a, b) => {
  if (!a) return 'No dates yet';
  if (!b || a === b) return fmtDay(a, { day: 'numeric', month: 'short', year: 'numeric' });
  const da = toDate(a), db = toDate(b);
  const sameY = da.getFullYear() === db.getFullYear();
  return `${fmtDay(a, { day: 'numeric', month: 'short', ...(sameY ? {} : { year: 'numeric' }) })} – ${fmtDay(b, { day: 'numeric', month: 'short', year: 'numeric' })}`;
};
const fmtMoney = (n, cur) => {
  try { return new Intl.NumberFormat(undefined, { style: 'currency', currency: cur, maximumFractionDigits: 2 }).format(n); }
  catch { return `${(+n).toFixed(2)} ${cur}`; }
};
const fmtSize = (b) => b > 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB';

function toast(msg, ms = 2200) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('on');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('on'), ms);
}
async function copy(text) {
  try { await navigator.clipboard.writeText(text); toast('Copied ' + text); }
  catch { toast('Copy failed — press and hold to select'); }
}

// ---------------------------------------------------------------- settings
const SETTINGS_KEY = 'travel.settings';
const settings = Object.assign({ home: 'USD', lastTrip: null }, (() => { try { return JSON.parse(localStorage.getItem(SETTINGS_KEY)) || {}; } catch { return {}; } })());
const saveSettings = () => localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
const CURRENCIES = ['USD', 'EUR', 'GBP', 'EGP', 'AED', 'SAR', 'QAR', 'KWD', 'TRY', 'CHF', 'JPY', 'CAD', 'AUD', 'THB', 'MAD', 'JOD'];
const EXP_CATS = [['food', '🍽', 'Food & drink'], ['transport', '🚕', 'Transport'], ['lodging', '🏨', 'Lodging'], ['activities', '🎟', 'Activities'], ['shopping', '🛍', 'Shopping'], ['other', '•', 'Other']];
const BK_TYPES = [['flight', '✈️', 'Flight'], ['hotel', '🏨', 'Hotel'], ['train', '🚆', 'Train'], ['car', '🚗', 'Car'], ['ferry', '⛴', 'Ferry'], ['activity', '🎟', 'Activity'], ['other', '📌', 'Other']];
const bkIcon = (t) => (BK_TYPES.find((x) => x[0] === t) || BK_TYPES[6])[1];
const EMOJIS = ['✈️', '🏖', '🏔', '🏙', '🗽', '🗼', '🏛', '🕌', '⛪', '🌴', '🎿', '🚢', '🏕', '🎓', '💼', '❤️'];
const PACK_CATS = ['Documents', 'Clothes', 'Toiletries', 'Electronics', 'Health', 'Other'];

// ---------------------------------------------------------------- store
const store = { docs: new Map() };
const trips = () => [...store.docs.values()].filter((d) => d.kind === 'trip' && !d.deleted);
const templates = () => [...store.docs.values()].filter((d) => d.kind === 'template' && !d.deleted).sort((a, b) => a.data.name.localeCompare(b.data.name));
const tripFiles = (tripId) => [...store.docs.values()].filter((d) => d.kind === 'file' && !d.deleted && d.data.tripId === tripId).sort((a, b) => (a.data.added || 0) - (b.data.added || 0));
const getTrip = (id) => { const d = store.docs.get(id); return d && d.kind === 'trip' && !d.deleted ? d : null; };

async function loadAll() {
  const all = await DB.all('docs');
  store.docs = new Map(all.map((d) => [d.id, d]));
}
async function saveDoc(doc) {
  doc.updated_at = Math.max(Date.now(), (doc.updated_at || 0) + 1);
  doc.dirty = true;
  // The sync base lives in IndexedDB (sync updates it there); never overwrite it with a stale in-memory copy.
  const cur = await DB.get('docs', doc.id);
  if (cur) doc.base = cur.base;
  store.docs.set(doc.id, doc);
  await DB.put('docs', doc);
  Sync.schedule();
}
function newTrip(fields = {}) {
  return { id: uid(), kind: 'trip', deleted: false, data: Object.assign({ name: 'New trip', destination: '', start: '', end: '', emoji: '✈️', plan: [], bookings: [], packing: [], notes: '', expenses: [], created: Date.now() }, fields) };
}
async function updateTrip(id, fn) {
  const t = getTrip(id); if (!t) return;
  const copy = { ...t, data: structuredClone(t.data) };
  fn(copy.data);
  await saveDoc(copy);
}
async function deleteTrip(id) {
  const t = getTrip(id); if (!t) return;
  for (const f of tripFiles(id)) { await saveDoc({ ...f, deleted: true }); await DB.del('blobs', f.id); }
  await saveDoc({ ...t, deleted: true });
}

// Starter packing template (fixed id so it is never duplicated across devices)
async function ensureStarterTemplate() {
  if (store.docs.has('tpl-essentials')) return;
  if (await DB.meta('starterDone')) return;
  const items = [
    ['Passport / ID', 'Documents'], ['Tickets & booking printouts', 'Documents'], ['Credit cards + some cash', 'Documents'], ['Travel insurance details', 'Documents'],
    ['Phone charger', 'Electronics'], ['Power adapter', 'Electronics'], ['Headphones', 'Electronics'], ['Power bank', 'Electronics'],
    ['Regular medications', 'Health'], ['Toothbrush & toothpaste', 'Toiletries'], ['Deodorant', 'Toiletries'], ['Sunglasses', 'Other'],
    ['Underwear & socks', 'Clothes'], ['Sleepwear', 'Clothes'], ['Comfortable shoes', 'Clothes'],
  ].map(([text, cat]) => ({ id: uid(), text, cat }));
  await saveDoc({ id: 'tpl-essentials', kind: 'template', deleted: false, data: { name: 'Essentials', items } });
  await DB.meta('starterDone', true);
}

// ---------------------------------------------------------------- trip status
function tripStatus(t) {
  const { start, end } = t.data; const today = todayISO();
  if (!start) return { group: 'nodate', label: 'No dates', cls: '' };
  const last = end || start;
  if (today < start) {
    const n = daysBetween(today, start);
    return { group: 'upcoming', label: n === 1 ? 'Tomorrow' : n < 60 ? `In ${n} days` : `In ${Math.round(n / 30.4)} months`, cls: n <= 14 ? 'soon' : '', n };
  }
  if (today <= last) {
    const day = daysBetween(start, today) + 1, total = daysBetween(start, last) + 1;
    return { group: 'now', label: total > 1 ? `Day ${day} of ${total}` : 'Today', cls: 'now' };
  }
  const n = daysBetween(last, today);
  return { group: 'past', label: n < 32 ? `${n} day${n === 1 ? '' : 's'} ago` : fmtDay(last, { month: 'short', year: 'numeric' }), cls: '' };
}
function defaultTripId() {
  const all = trips();
  const now = all.find((t) => tripStatus(t).group === 'now');
  if (now) return now.id;
  if (settings.lastTrip && getTrip(settings.lastTrip)) return settings.lastTrip;
  const up = all.filter((t) => tripStatus(t).group === 'upcoming').sort((a, b) => a.data.start.localeCompare(b.data.start));
  return up[0]?.id || all[0]?.id || null;
}

// ---------------------------------------------------------------- router
const TABS = [['plan', 'Plan'], ['bookings', 'Bookings'], ['packing', 'Packing'], ['notes', 'Notes'], ['files', 'Files'], ['money', 'Money']];
function route() {
  const h = location.hash.replace(/^#\/?/, '');
  const parts = h.split('/');
  if (parts[0] === 'trip' && parts[1]) return { view: 'trip', id: parts[1], tab: parts[2] || 'plan' };
  if (parts[0] === 'search') return { view: 'search' };
  if (parts[0] === 'settings') return { view: 'settings' };
  return { view: 'trips' };
}
let lastView = '';
function render() {
  const r = route();
  $$('#tabbar a').forEach((a) => a.classList.toggle('on', a.dataset.tab === (r.view === 'trip' ? 'trips' : r.view)));
  const app = $('#app');
  const key = r.view + (r.id || '') + (r.tab || '');
  const keepScroll = key === lastView;
  const y = window.scrollY;
  if (r.view === 'trips') app.innerHTML = viewTrips();
  else if (r.view === 'trip') { const t = getTrip(r.id); if (!t) { location.hash = '#/'; return; } settings.lastTrip = t.id; saveSettings(); app.innerHTML = viewTrip(t, r.tab); afterTrip(t, r.tab); }
  else if (r.view === 'search') { if (!keepScroll || !$('#q')) { app.innerHTML = viewSearch(); } runSearch(); }
  else if (r.view === 'settings') app.innerHTML = viewSettings();
  $('#fab').style.display = r.view === 'settings' ? 'none' : '';
  if (keepScroll) window.scrollTo(0, y); else window.scrollTo(0, 0);
  lastView = key;
}

// ---------------------------------------------------------------- views: trips list
function tripRow(t) {
  const s = tripStatus(t);
  return `<a class="row" href="#/trip/${t.id}"><div class="trip-card grow">
    <div class="emoji">${esc(t.data.emoji || '✈️')}</div>
    <div class="grow"><div class="title"><b>${esc(t.data.name)}</b></div>
    <div class="meta">${esc(t.data.destination ? t.data.destination + ' · ' : '')}${esc(fmtRange(t.data.start, t.data.end))}</div></div>
    <span class="pill ${s.cls}">${esc(s.label)}</span></div></a>`;
}
function viewTrips() {
  const all = trips();
  const g = { now: [], upcoming: [], nodate: [], past: [] };
  all.forEach((t) => g[tripStatus(t).group].push(t));
  g.upcoming.sort((a, b) => a.data.start.localeCompare(b.data.start));
  g.past.sort((a, b) => (b.data.end || b.data.start).localeCompare(a.data.end || a.data.start));
  g.nodate.sort((a, b) => (b.data.created || 0) - (a.data.created || 0));
  const sec = (title, list) => list.length ? `<h2 class="section">${title}</h2><div class="group">${list.map(tripRow).join('')}</div>` : '';
  return `<div class="topbar"><span>${syncBadge()}</span><div class="right">
      <button class="icon-btn" data-act="import-note" aria-label="Import from Notes">⇩ Notes</button>
      <button class="icon-btn" data-act="new-trip" aria-label="New trip"><b>New</b></button></div></div>
    <h1 class="large">Trips</h1>
    ${all.length ? '' : `<div class="empty"><div class="big">🧳</div>No trips yet.<br>Tap <b>New</b> to plan one, or <b>⇩ Notes</b> to paste a trip from Apple Notes.</div>
      <div class="toolbar" style="justify-content:center"><button class="btn primary" data-act="new-trip">New trip</button><button class="btn" data-act="import-note">Import from Notes</button></div>`}
    ${sec('Happening now', g.now)}${sec('Upcoming', g.upcoming)}${sec('Not scheduled', g.nodate)}${sec('Past', g.past)}`;
}
function syncBadge() {
  const s = Sync.state;
  if (s.status === 'off') return '';
  const cls = { ok: 'ok', idle: 'ok', busy: 'busy', err: 'err', offline: '', signedout: 'err' }[s.status] || '';
  const txt = { ok: 'Synced', idle: 'Synced', busy: 'Syncing…', err: 'Sync error', offline: 'Offline', signedout: 'Signed out' }[s.status] || '';
  return `<a href="#/settings" class="small muted"><span class="sync-dot ${cls}"></span>${txt}</a>`;
}

// ---------------------------------------------------------------- views: trip
function viewTrip(t, tab) {
  const d = t.data, s = tripStatus(t);
  const body = { plan: tabPlan, bookings: tabBookings, packing: tabPacking, notes: tabNotes, files: tabFiles, money: tabMoney }[tab] || tabPlan;
  return `<div class="topbar"><a class="back" href="#/">Trips</a><div class="right">
      <button class="icon-btn" data-act="share-trip" data-id="${t.id}" aria-label="Share trip as text">Share</button>
      <button class="icon-btn" data-act="edit-trip" data-id="${t.id}">Edit</button></div></div>
    <div class="hero"><span class="emoji">${esc(d.emoji || '✈️')}</span><div class="name">${esc(d.name)}</div>
      ${d.destination ? `<div class="dest">${esc(d.destination)}</div>` : ''}
      <div class="when"><span>${esc(fmtRange(d.start, d.end))}</span><span class="count">${esc(s.label)}</span></div></div>
    <div class="seg-wrap"><div class="seg">${TABS.map(([k, l]) => `<a href="#/trip/${t.id}/${k}" class="${k === tab ? 'on' : ''}">${l}${badge(t, k)}</a>`).join('')}</div></div>
    ${body(t)}`;
}
function badge(t, k) {
  const d = t.data;
  const n = k === 'bookings' ? d.bookings.length : k === 'files' ? tripFiles(t.id).length : k === 'packing' && d.packing.length ? `${d.packing.filter((p) => p.done).length}/${d.packing.length}` : k === 'money' ? d.expenses.length : 0;
  return n ? ` <span style="opacity:.6">${n}</span>` : '';
}
function tripDays(d) {
  if (!d.start) return [];
  const end = d.end && d.end >= d.start ? d.end : d.start;
  const n = Math.min(daysBetween(d.start, end), 120);
  return Array.from({ length: n + 1 }, (_, i) => addDays(d.start, i));
}

function tabPlan(t) {
  const d = t.data, days = tripDays(d), today = todayISO();
  const inRange = new Set(days);
  const byDay = (iso) => d.plan.filter((p) => p.date === iso).sort((a, b) => (a.time || '99').localeCompare(b.time || '99'));
  const bkDay = (iso) => d.bookings.filter((b) => b.date === iso || (b.type === 'hotel' && b.endDate === iso));
  const item = (p) => `<button class="row" data-act="edit-plan" data-id="${t.id}" data-item="${p.id}"><span class="time">${esc(p.time || '')}</span><div class="grow"><div class="title">${linkify(p.text)}</div>${p.place ? `<div class="meta">📍 ${esc(p.place)}</div>` : ''}</div></button>`;
  const bkRow = (b, iso) => `<a class="row" href="#/trip/${t.id}/bookings" data-bk="${b.id}"><span class="time">${esc(iso === b.date ? b.time || '' : '')}</span><div class="grow"><span class="bk-chip">${bkIcon(b.type)} <b>${esc(b.type === 'hotel' && iso === b.endDate ? 'Check out · ' : b.type === 'hotel' ? 'Check in · ' : '')}${esc(b.title)}</b></span>${b.conf ? `<div class="meta">Conf. ${esc(b.conf)}</div>` : ''}</div></a>`;
  let html = days.map((iso, i) => {
    const list = byDay(iso), bks = bkDay(iso);
    return `<div class="day-h ${iso === today ? 'today' : ''}" id="day-${iso}"><span class="d">${esc(fmtDay(iso, { weekday: 'long', day: 'numeric', month: 'short' }))}</span><span class="n">Day ${i + 1}${iso === today ? ' · Today' : ''}</span></div>
      <div class="group">${[...bks.map((b) => [iso === b.date ? b.time || '' : '', bkRow(b, iso)]), ...list.map((p) => [p.time || '', item(p)])].sort((x, y) => (x[0] || '99').localeCompare(y[0] || '99')).map((x) => x[1]).join('')}<button class="row add" data-act="add-plan" data-id="${t.id}" data-date="${iso}">＋ Add to this day</button></div>`;
  }).join('');
  const loose = d.plan.filter((p) => !p.date || !inRange.has(p.date)).sort((a, b) => (a.date || '').localeCompare(b.date || '') || (a.time || '').localeCompare(b.time || ''));
  if (!days.length) html += `<div class="empty small">Add dates to the trip (Edit) to get a day-by-day plan.</div>`;
  html += `<div class="day-h"><span class="d">${days.length ? 'Ideas & unscheduled' : 'Plan'}</span></div><div class="group">${loose.map((p) => item({ ...p, time: p.date ? fmtDay(p.date, { day: 'numeric', month: 'short' }) : p.time })).join('')}<button class="row add" data-act="add-plan" data-id="${t.id}" data-date="">＋ Add idea</button></div>`;
  return html;
}
function linkify(s) {
  return esc(s).replace(/https?:\/\/[^\s<]+/g, (u) => `<a href="${u}" target="_blank" rel="noopener" onclick="event.stopPropagation()">${u.length > 40 ? u.slice(0, 38) + '…' : u}</a>`);
}

function tabBookings(t) {
  const list = [...t.data.bookings].sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999') || (a.time || '').localeCompare(b.time || ''));
  const card = (b) => `<div class="row" data-act="edit-booking" data-id="${t.id}" data-item="${b.id}" role="button" tabindex="0">
      <span class="lead">${bkIcon(b.type)}</span><div class="grow">
      <div class="title"><b>${esc(b.title || 'Booking')}</b></div>
      <div class="meta">${esc([b.date && fmtDay(b.date) + (b.time ? ' ' + b.time : ''), b.endDate && '→ ' + fmtDay(b.endDate), b.place].filter(Boolean).join('  ·  '))}</div>
      ${b.details ? `<div class="meta">${linkify(b.details)}</div>` : ''}
      ${b.conf ? `<div class="conf"><code>${esc(b.conf)}</code><button class="copy-btn" data-act="copy" data-text="${esc(b.conf)}">Copy</button></div>` : ''}
      ${b.link ? `<div class="meta"><a href="${esc(b.link)}" target="_blank" rel="noopener" onclick="event.stopPropagation()">Open link ↗</a></div>` : ''}
      </div></div>`;
  return `<div class="group" style="margin-top:12px">${list.map(card).join('')}<button class="row add" data-act="add-booking" data-id="${t.id}">＋ Add flight, hotel or booking</button></div>
    ${list.length ? '' : '<p class="hint">Keep confirmation numbers here — tap Copy at the check-in desk.</p>'}`;
}

function tabPacking(t) {
  const p = t.data.packing, done = p.filter((x) => x.done).length;
  const cats = [...new Set(p.map((x) => x.cat || 'Other'))].sort((a, b) => (PACK_CATS.indexOf(a) + 1 || 99) - (PACK_CATS.indexOf(b) + 1 || 99));
  const row = (x) => `<div class="row ${x.done ? 'done' : ''}" data-act="toggle-pack" data-id="${t.id}" data-item="${x.id}" role="checkbox" aria-checked="${x.done}" tabindex="0">
      <span class="check">${x.done ? '✓' : ''}</span><div class="grow"><div class="title">${esc(x.text)}</div></div>
      <button class="edit-mini" data-act="edit-pack" data-id="${t.id}" data-item="${x.id}" aria-label="Edit">⋯</button></div>`;
  return `${p.length ? `<div class="sub" style="margin:8px 4px 0">${done} of ${p.length} packed</div><div class="progress"><i style="width:${p.length ? (100 * done / p.length) : 0}%"></i></div>` : ''}
    ${cats.map((c) => `<h2 class="section">${esc(c)}</h2><div class="group">${p.filter((x) => (x.cat || 'Other') === c).map(row).join('')}</div>`).join('')}
    <div class="group" style="margin-top:14px"><form class="field" data-form="add-pack" data-id="${t.id}">
      <input name="text" placeholder="Add item…" autocomplete="off" style="text-align:left" enterkeyhint="done">
      <select name="cat" aria-label="Category">${PACK_CATS.map((c) => `<option>${c}</option>`).join('')}</select>
      <button class="copy-btn" type="submit">Add</button></form></div>
    <div class="toolbar"><button class="btn" data-act="use-template" data-id="${t.id}">Add from template</button>
      ${p.length ? `<button class="btn" data-act="save-template" data-id="${t.id}">Save as template</button><button class="btn" data-act="untick" data-id="${t.id}">Untick all</button>` : ''}</div>`;
}

function tabNotes(t) {
  return `<textarea class="notes" id="notes" data-id="${t.id}" placeholder="Anything about this trip — addresses, ideas, contacts, restaurant tips…">${esc(t.data.notes)}</textarea>
    <p class="hint">Saved automatically as you type.</p>`;
}

function tabFiles(t) {
  const files = tripFiles(t.id);
  return `<div class="toolbar"><label class="btn primary" style="display:inline-flex;align-items:center">＋ Add photo or PDF<input type="file" id="file-in" data-id="${t.id}" accept="image/*,application/pdf,.pdf,.pkpass,.doc,.docx,.txt" multiple hidden></label></div>
    ${files.length ? `<div class="files">${files.map((f) => `<button class="file-tile" data-act="open-file" data-file="${f.id}"><div class="th" data-thumb="${f.id}">${/pdf/.test(f.data.type) ? '📄' : /image/.test(f.data.type) ? '' : '📎'}</div><div class="fn">${esc(f.data.name)}</div></button>`).join('')}</div>`
    : '<div class="empty"><div class="big">🎫</div>Boarding passes, tickets, hotel vouchers, visas — snap a photo or add a PDF. They stay on your devices for offline use.</div>'}`;
}

let rates = null; // {base:'USD', rates:{…}, date}
async function loadRates() {
  rates = await DB.meta('rates') || null;
  const fresh = rates && Date.now() - rates.fetched < 12 * 3600e3;
  if (fresh || !navigator.onLine) return;
  try {
    const r = await fetch('https://open.er-api.com/v6/latest/USD', { cache: 'no-store' });
    const j = await r.json();
    if (j.result === 'success') { rates = { rates: j.rates, date: j.time_last_update_utc, fetched: Date.now() }; await DB.meta('rates', rates); if (route().tab === 'money') render(); }
  } catch { /* offline: use cached */ }
}
function convert(amount, from, to) {
  if (from === to) return amount;
  if (!rates || !rates.rates[from] || !rates.rates[to]) return null;
  return amount / rates.rates[from] * rates.rates[to];
}
function tabMoney(t) {
  const ex = [...t.data.expenses].sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  const home = settings.home;
  const perCur = {};
  ex.forEach((e) => { perCur[e.currency] = (perCur[e.currency] || 0) + (+e.amount || 0); });
  let total = 0, unknown = false;
  const perCat = {};
  ex.forEach((e) => { const v = convert(+e.amount || 0, e.currency, home); if (v == null) unknown = true; else { total += v; perCat[e.cat || 'other'] = (perCat[e.cat || 'other'] || 0) + v; } });
  const max = Math.max(1, ...Object.values(perCat));
  const catName = (c) => (EXP_CATS.find((x) => x[0] === c) || EXP_CATS[5]);
  const multi = Object.keys(perCur).length > 1 || (Object.keys(perCur)[0] && Object.keys(perCur)[0] !== home);
  return `<div class="group" style="margin-top:12px;padding:14px 16px">
      <div class="sub">Total spent${multi ? ' (approx.)' : ''}</div><div class="total">${fmtMoney(total, home)}</div>
      ${multi ? `<div class="small muted">${Object.entries(perCur).map(([c, v]) => fmtMoney(v, c)).join(' · ')}</div>` : ''}
      ${unknown ? '<div class="small" style="color:var(--orange)">Some currencies could not be converted (exchange rates load when online).</div>' : ''}
      ${Object.keys(perCat).length > 1 ? `<div style="margin-top:10px">${Object.entries(perCat).sort((a, b) => b[1] - a[1]).map(([c, v]) => `<div class="bar-row"><span class="l"><span>${catName(c)[1]}</span><span>${catName(c)[2]}</span></span><span class="b"><i style="width:${100 * v / max}%"></i></span><span class="v">${fmtMoney(v, home)}</span></div>`).join('')}</div>` : ''}
    </div>
    <div class="group" style="margin-top:12px">${ex.map((e) => `<button class="row" data-act="edit-expense" data-id="${t.id}" data-item="${e.id}">
      <span class="lead">${catName(e.cat)[1]}</span><div class="grow"><div class="title">${esc(e.text || catName(e.cat)[2])}</div><div class="meta">${esc(fmtDay(e.date))}</div></div>
      <div style="text-align:right"><div class="amt">${fmtMoney(e.amount, e.currency)}</div>${e.currency !== home && convert(+e.amount, e.currency, home) != null ? `<div class="meta">≈ ${fmtMoney(convert(+e.amount, e.currency, home), home)}</div>` : ''}</div></button>`).join('')}
      <button class="row add" data-act="add-expense" data-id="${t.id}">＋ Add expense</button></div>
    ${multi && rates ? `<p class="hint">Converted to ${home} with rates from open.er-api.com (${esc((rates.date || '').slice(5, 16))}). Change the home currency in Settings.</p>` : ''}`;
}

function afterTrip(t, tab) {
  if (tab === 'notes') {
    const ta = $('#notes'); autosize(ta);
    let timer;
    ta.addEventListener('input', () => {
      autosize(ta); clearTimeout(timer);
      timer = setTimeout(() => updateTrip(t.id, (d) => { d.notes = ta.value; }), 600);
    });
    ta.addEventListener('blur', () => { clearTimeout(timer); if (ta.value !== getTrip(t.id)?.data.notes) updateTrip(t.id, (d) => { d.notes = ta.value; }); });
  }
  if (tab === 'files') {
    $('#file-in')?.addEventListener('change', (e) => addFiles(t.id, [...e.target.files]));
    tripFiles(t.id).filter((f) => /image/.test(f.data.type)).forEach(async (f) => {
      const b = await DB.get('blobs', f.id);
      const el = $(`[data-thumb="${f.id}"]`);
      if (el) { if (b) el.style.backgroundImage = `url(${blobURL(f.id, b.blob)})`; else el.textContent = '☁️'; }
    });
  }
  if (tab === 'plan') {
    const el = document.getElementById('day-' + todayISO());
    if (el && lastView !== 'trip' + t.id + tab) setTimeout(() => el.scrollIntoView({ block: 'start' }), 50);
  }
}
function autosize(ta) { if (!ta) return; ta.style.height = 'auto'; ta.style.height = Math.max(ta.scrollHeight + 2, window.innerHeight * 0.55) + 'px'; }
const urlCache = new Map();
function blobURL(id, blob) { if (!urlCache.has(id)) urlCache.set(id, URL.createObjectURL(blob)); return urlCache.get(id); }

// ---------------------------------------------------------------- files
async function addFiles(tripId, files) {
  for (const f of files) {
    if (f.size > 50 * 1024 * 1024) { toast(`${f.name} is over 50 MB — skipped`); continue; }
    const id = uid();
    await DB.put('blobs', { id, blob: f, uploaded: false });
    await saveDoc({ id, kind: 'file', deleted: false, data: { tripId, name: f.name || 'photo.jpg', type: f.type || 'application/octet-stream', size: f.size, added: Date.now() } });
  }
  toast(files.length === 1 ? 'File added' : `${files.length} files added`);
  render();
}
async function openFile(id) {
  const f = store.docs.get(id); if (!f) return;
  let b = await DB.get('blobs', id);
  if (!b) {
    toast('Downloading…');
    try { b = await Sync.download(id); } catch { b = null; }
    if (!b) { toast('Not on this device yet — connect to the internet and sync.'); return; }
  }
  const url = blobURL(id, b.blob);
  const isImg = /image/.test(f.data.type), isPdf = /pdf/.test(f.data.type);
  const v = document.createElement('div');
  v.className = 'viewer';
  v.innerHTML = `<div class="vbar"><button data-v="close">Done</button><span class="nm">${esc(f.data.name)}</span><button data-v="share">Share</button><button data-v="del" style="color:#FF6961">Delete</button></div>
    <div class="vbody">${isImg ? `<img src="${url}" alt="">` : isPdf ? `<iframe src="${url}" title="${esc(f.data.name)}"></iframe>` : `<div style="color:#fff;text-align:center;padding:30px">📎 ${esc(f.data.name)}<br><br><a href="${url}" download="${esc(f.data.name)}" style="color:#64D2FF">Open / save file</a></div>`}</div>`;
  document.body.appendChild(v); document.body.classList.add('sheet-open');
  const close = () => { v.remove(); document.body.classList.remove('sheet-open'); };
  v.addEventListener('click', async (e) => {
    const a = e.target.closest('[data-v]')?.dataset.v;
    if (a === 'close') close();
    if (a === 'share') {
      const file = new File([b.blob], f.data.name, { type: f.data.type });
      if (navigator.canShare && navigator.canShare({ files: [file] })) { try { await navigator.share({ files: [file], title: f.data.name }); } catch {} }
      else { const l = document.createElement('a'); l.href = url; l.download = f.data.name; l.click(); }
    }
    if (a === 'del' && confirm(`Delete “${f.data.name}” from this trip on all your devices?`)) {
      await saveDoc({ ...f, deleted: true }); await DB.del('blobs', id); close(); render(); toast('Deleted');
    }
  });
}

// ---------------------------------------------------------------- sheets (forms)
function sheet({ title, body, onSave, saveLabel = 'Save', onDelete, deleteLabel = 'Delete', onOpen }) {
  const root = $('#sheet-root');
  const bg = document.createElement('div');
  bg.className = 'sheet-bg';
  bg.innerHTML = `<div class="sheet" role="dialog" aria-modal="true" aria-label="${esc(title)}"><div class="grab"></div>
    <div class="sheet-head"><button class="cancel" data-s="cancel">Cancel</button><span class="t">${esc(title)}</span>${onSave ? `<button class="save" data-s="save">${esc(saveLabel)}</button>` : '<span style="min-width:64px"></span>'}</div>
    <form autocomplete="off">${body}${onDelete ? `<div class="group" style="margin-top:22px"><button type="button" class="row danger" data-s="delete">${esc(deleteLabel)}</button></div>` : ''}</form></div>`;
  root.appendChild(bg); document.body.classList.add('sheet-open');
  const form = $('form', bg);
  const close = () => { bg.remove(); if (!$('#sheet-root').children.length) document.body.classList.remove('sheet-open'); };
  const vals = () => Object.fromEntries(new FormData(form).entries());
  const doSave = async () => { const r = await onSave(vals(), form); if (r !== false) close(); };
  bg.addEventListener('click', async (e) => {
    if (e.target === bg) return close();
    const s = e.target.closest('[data-s]')?.dataset.s;
    if (s === 'cancel') close();
    if (s === 'save') doSave();
    if (s === 'delete' && confirm(deleteLabel + '?')) { await onDelete(); close(); }
  });
  form.addEventListener('submit', (e) => { e.preventDefault(); if (onSave) doSave(); });
  if (onOpen) onOpen(form, close);
  const first = $('[autofocus]', form);
  if (first) setTimeout(() => first.focus(), 60);
  return { close, form };
}
const fld = (label, html, cls = '') => `<div class="field ${cls}"><label>${label}</label>${html}</div>`;
const inp = (name, val = '', attrs = '') => `<input name="${name}" value="${esc(val)}" ${attrs}>`;
const sel = (name, opts, val) => `<select name="${name}">${opts.map(([v, l]) => `<option value="${esc(v)}" ${v === val ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;

function tripForm(t) {
  const d = t ? t.data : { name: '', destination: '', start: '', end: '', emoji: '✈️' };
  sheet({
    title: t ? 'Edit trip' : 'New trip',
    saveLabel: t ? 'Save' : 'Create',
    body: `<div class="group">${fld('Trip', inp('name', d.name, 'placeholder="e.g. Rome with family" required autofocus'))}${fld('Where', inp('destination', d.destination, 'placeholder="City, country"'))}
      ${fld('From', inp('start', d.start, 'type="date"'))}${fld('To', inp('end', d.end, 'type="date"'))}</div>
      <h2 class="section">Icon</h2><div class="chips" id="emoji-chips">${EMOJIS.map((e) => `<button type="button" class="chip ${e === d.emoji ? 'on' : ''}" data-emoji="${e}">${e}</button>`).join('')}</div><input type="hidden" name="emoji" value="${esc(d.emoji)}">`,
    onOpen(form) {
      $('#emoji-chips', form).addEventListener('click', (e) => {
        const b = e.target.closest('[data-emoji]'); if (!b) return;
        $$('.chip', form).forEach((c) => c.classList.toggle('on', c === b)); form.emoji.value = b.dataset.emoji;
      });
      form.start.addEventListener('change', () => { if (!form.end.value || form.end.value < form.start.value) form.end.value = form.start.value; });
    },
    async onSave(v) {
      if (!v.name.trim()) { toast('Give the trip a name'); return false; }
      if (v.end && v.start && v.end < v.start) { toast('“To” is before “From”'); return false; }
      if (t) await updateTrip(t.id, (d) => Object.assign(d, { name: v.name.trim(), destination: v.destination.trim(), start: v.start, end: v.end || v.start, emoji: v.emoji }));
      else { const n = newTrip({ name: v.name.trim(), destination: v.destination.trim(), start: v.start, end: v.end || v.start, emoji: v.emoji }); await saveDoc(n); location.hash = `#/trip/${n.id}`; }
      render();
    },
    onDelete: t ? async () => { await deleteTrip(t.id); location.hash = '#/'; toast('Trip deleted'); } : null,
    deleteLabel: 'Delete trip',
  });
}

function planForm(tripId, item, date) {
  const t = getTrip(tripId); const p = item || { text: '', time: '', date: date ?? '', place: '' };
  const days = tripDays(t.data);
  sheet({
    title: item ? 'Edit' : 'Add to plan',
    body: `<div class="group">${fld('What', `<textarea name="text" rows="2" placeholder="e.g. Colosseum tour" autofocus>${esc(p.text)}</textarea>`, 'stack')}
      ${fld('Day', sel('date', [['', 'Unscheduled'], ...days.map((x) => [x, fmtDay(x)]), ...(p.date && !days.includes(p.date) ? [[p.date, fmtDay(p.date)]] : [])], p.date))}
      ${fld('Time', inp('time', p.time, 'type="time"'))}${fld('Where', inp('place', p.place, 'placeholder="Optional"'))}</div>`,
    async onSave(v) {
      if (!v.text.trim()) return false;
      await updateTrip(tripId, (d) => {
        const it = { id: item?.id || uid(), text: v.text.trim(), date: v.date, time: v.time, place: v.place.trim() };
        if (item) d.plan = d.plan.map((x) => x.id === item.id ? it : x); else d.plan.push(it);
      });
      render();
    },
    onDelete: item ? async () => { await updateTrip(tripId, (d) => { d.plan = d.plan.filter((x) => x.id !== item.id); }); render(); } : null,
  });
}

function bookingForm(tripId, item, prefill) {
  const b = item || Object.assign({ type: 'flight', title: '', conf: '', date: getTrip(tripId).data.start || '', time: '', endDate: '', place: '', details: '', link: '' }, prefill || {});
  sheet({
    title: item ? 'Edit booking' : 'New booking',
    body: `<div class="chips" id="bk-types">${BK_TYPES.map(([k, i, l]) => `<button type="button" class="chip ${k === b.type ? 'on' : ''}" data-type="${k}">${i} ${l}</button>`).join('')}</div><input type="hidden" name="type" value="${esc(b.type)}">
      <div class="group">${fld('Title', inp('title', b.title, 'placeholder="e.g. MS777 Cairo → Rome" autofocus'))}
      ${fld('Confirmation', inp('conf', b.conf, 'placeholder="Booking / PNR code" autocapitalize="characters" style="font-family:ui-monospace,Menlo,monospace"'))}
      ${fld('Date', inp('date', b.date, 'type="date"'))}${fld('Time', inp('time', b.time, 'type="time"'))}
      ${fld('<span id="end-l">Until</span>', inp('endDate', b.endDate, 'type="date"'))}
      ${fld('Where', inp('place', b.place, 'placeholder="Address, terminal, seat…"'))}
      ${fld('Link', inp('link', b.link, 'type="url" placeholder="https://"'))}
      ${fld('Details', `<textarea name="details" rows="3" placeholder="Seat, baggage, phone number, cancellation policy…">${esc(b.details)}</textarea>`, 'stack')}</div>`,
    onOpen(form) {
      const lab = () => { $('#end-l', form).textContent = form.type.value === 'hotel' ? 'Check-out' : form.type.value === 'car' ? 'Return' : 'Until'; };
      lab();
      $('#bk-types', form).addEventListener('click', (e) => {
        const c = e.target.closest('[data-type]'); if (!c) return;
        $$('#bk-types .chip', form).forEach((x) => x.classList.toggle('on', x === c)); form.type.value = c.dataset.type; lab();
      });
    },
    async onSave(v) {
      if (!v.title.trim() && !v.conf.trim()) { toast('Add a title or confirmation number'); return false; }
      await updateTrip(tripId, (d) => {
        const it = { id: item?.id || uid(), type: v.type, title: v.title.trim(), conf: v.conf.trim(), date: v.date, time: v.time, endDate: v.endDate, place: v.place.trim(), link: v.link.trim(), details: v.details.trim() };
        if (item) d.bookings = d.bookings.map((x) => x.id === item.id ? it : x); else d.bookings.push(it);
      });
      render();
    },
    onDelete: item ? async () => { await updateTrip(tripId, (d) => { d.bookings = d.bookings.filter((x) => x.id !== item.id); }); render(); } : null,
  });
}

function packForm(tripId, item) {
  sheet({
    title: 'Edit item',
    body: `<div class="group">${fld('Item', inp('text', item.text, 'autofocus'))}${fld('Category', sel('cat', PACK_CATS.map((c) => [c, c]), item.cat || 'Other'))}</div>`,
    async onSave(v) { if (!v.text.trim()) return false; await updateTrip(tripId, (d) => { d.packing = d.packing.map((x) => x.id === item.id ? { ...x, text: v.text.trim(), cat: v.cat } : x); }); render(); },
    onDelete: async () => { await updateTrip(tripId, (d) => { d.packing = d.packing.filter((x) => x.id !== item.id); }); render(); },
  });
}

function expenseForm(tripId, item, prefill) {
  const t = getTrip(tripId);
  const lastCur = t.data.expenses.length ? t.data.expenses[t.data.expenses.length - 1].currency : settings.home;
  const e = item || Object.assign({ amount: '', currency: lastCur, cat: 'food', date: (t.data.start && todayISO() >= t.data.start && todayISO() <= (t.data.end || t.data.start)) ? todayISO() : (t.data.start || todayISO()), text: '' }, prefill || {});
  const curs = [...new Set([e.currency, settings.home, ...CURRENCIES])];
  sheet({
    title: item ? 'Edit expense' : 'New expense',
    body: `<div class="group">${fld('Amount', inp('amount', e.amount, 'type="number" inputmode="decimal" step="0.01" min="0" placeholder="0.00" autofocus required'))}
      ${fld('Currency', sel('currency', curs.map((c) => [c, c]), e.currency))}
      ${fld('Category', sel('cat', EXP_CATS.map(([k, i, l]) => [k, `${i} ${l}`]), e.cat))}
      ${fld('Date', inp('date', e.date, 'type="date"'))}${fld('Note', inp('text', e.text, 'placeholder="e.g. Taxi to hotel"'))}</div>`,
    async onSave(v) {
      const amt = parseFloat(String(v.amount).replace(',', '.'));
      if (!(amt >= 0)) { toast('Enter an amount'); return false; }
      await updateTrip(tripId, (d) => {
        const it = { id: item?.id || uid(), amount: amt, currency: v.currency, cat: v.cat, date: v.date, text: v.text.trim() };
        if (item) d.expenses = d.expenses.map((x) => x.id === item.id ? it : x); else d.expenses.push(it);
      });
      render();
    },
    onDelete: item ? async () => { await updateTrip(tripId, (d) => { d.expenses = d.expenses.filter((x) => x.id !== item.id); }); render(); } : null,
  });
}

function templatePicker(tripId) {
  const list = templates();
  sheet({
    title: 'Packing templates',
    body: list.length ? `<div class="group">${list.map((tp) => `<button type="button" class="row" data-tpl="${tp.id}"><div class="grow"><div class="title">${esc(tp.data.name)}</div><div class="meta">${tp.data.items.length} items</div></div><span class="chev"></span></button>`).join('')}</div><p class="hint">Items already on your list are skipped.</p>`
      : '<div class="empty">No templates yet. Build a list, then tap “Save as template”.</div>',
    onOpen(form, close) {
      form.addEventListener('click', async (e) => {
        const b = e.target.closest('[data-tpl]'); if (!b) return;
        const tp = store.docs.get(b.dataset.tpl);
        let added = 0;
        await updateTrip(tripId, (d) => {
          const have = new Set(d.packing.map((x) => x.text.toLowerCase()));
          tp.data.items.forEach((it) => { if (!have.has(it.text.toLowerCase())) { d.packing.push({ id: uid(), text: it.text, cat: it.cat, done: false }); added++; } });
        });
        close(); render(); toast(`${added} item${added === 1 ? '' : 's'} added`);
      });
    },
  });
}
function saveTemplate(tripId) {
  const t = getTrip(tripId);
  sheet({
    title: 'Save as template',
    body: `<div class="group">${fld('Name', inp('name', '', 'placeholder="e.g. Beach week, Conference" autofocus required'))}</div><p class="hint">Saves the ${t.data.packing.length} items (not their ticks) for future trips.</p>`,
    async onSave(v) {
      if (!v.name.trim()) return false;
      await saveDoc({ id: uid(), kind: 'template', deleted: false, data: { name: v.name.trim(), items: t.data.packing.map((x) => ({ id: uid(), text: x.text, cat: x.cat })) } });
      toast('Template saved');
    },
  });
}

// ---------------------------------------------------------------- quick add
const QA_KINDS = [['plan', '🗓 Plan'], ['booking', '🎫 Booking'], ['packing', '🧳 Pack'], ['expense', '💵 Expense'], ['note', '📝 Note']];
function quickAdd() {
  const all = trips().sort((a, b) => (a.data.start || '9').localeCompare(b.data.start || '9'));
  if (!all.length) return tripForm(null);
  const r = route();
  const tripId = r.view === 'trip' ? r.id : defaultTripId();
  const fromTab = { plan: 'plan', bookings: 'booking', packing: 'packing', money: 'expense', notes: 'note' }[r.tab];
  let kind = fromTab || 'note', manual = false;
  sheet({
    title: 'Quick add',
    saveLabel: 'Add',
    body: `<textarea class="qa-input" name="text" placeholder="Type anything…  e.g.\n“Flight MS777 conf XK7Q2P 3 June 10:15”\n“Taxi 250 EGP”   “pack sunscreen”" autofocus></textarea>
      <div class="chips" id="qa-kinds">${QA_KINDS.map(([k, l]) => `<button type="button" class="chip" data-kind="${k}">${l}</button>`).join('')}</div>
      <div class="group">${fld('Trip', sel('trip', all.map((t) => [t.id, `${t.data.emoji || ''} ${t.data.name}`]), tripId))}</div>
      <p class="hint" id="qa-hint">Section is guessed as you type — tap another to change it.</p>
      <div class="group" style="margin-top:14px"><button type="button" class="row add" data-new-trip>＋ New trip instead</button></div>`,
    onOpen(form, close) {
      const paint = () => $$('#qa-kinds .chip', form).forEach((c) => c.classList.toggle('on', c.dataset.kind === kind));
      paint();
      form.text.addEventListener('input', () => { if (!manual) { const g = Parse.guess(form.text.value); kind = g !== 'note' ? g : fromTab === 'expense' && !bareAmount(form.text.value) ? 'note' : fromTab || 'note'; paint(); } });
      $('#qa-kinds', form).addEventListener('click', (e) => { const c = e.target.closest('[data-kind]'); if (!c) return; kind = c.dataset.kind; manual = true; paint(); });
      $('[data-new-trip]', form).addEventListener('click', () => { close(); tripForm(null); });
      form.text.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) form.requestSubmit(); });
    },
    async onSave(v) {
      const text = v.text.trim(); if (!text) return false;
      const id = v.trip, t = getTrip(id), d = t.data;
      const date = Parse.dates(text)[0]?.iso || '';
      if (kind === 'booking') {
        // Open the full booking form pre-filled, so the conf. number can be checked.
        setTimeout(() => bookingForm(id, null, Parse.booking(text)), 250);
        location.hash = `#/trip/${id}/bookings`; return;
      }
      if (kind === 'expense') {
        const lastCur = d.expenses.length ? d.expenses[d.expenses.length - 1].currency : settings.home;
        const m = Parse.money(text) || (bareAmount(text) != null ? { amount: bareAmount(text), currency: lastCur } : null);
        const note = text.replace(/(E£|\$|€|£|¥)\s?\d[\d,]*(\.\d+)?|\d[\d,]*(\.\d+)?\s?([A-Za-z]{3}|LE|€|\$|£)\b|(?:^|\s)\d+(?:[.,]\d{1,2})?(?=\s|$)/, ' ').replace(/\s+/g, ' ').trim();
        if (!m) { setTimeout(() => expenseForm(id, null, { text }), 250); location.hash = `#/trip/${id}/money`; return; }
        await updateTrip(id, (x) => x.expenses.push({ id: uid(), amount: m.amount, currency: m.currency || settings.home, cat: guessCat(text), date: date || (todayISO() >= (d.start || '') && todayISO() <= (d.end || d.start || '') ? todayISO() : d.start || todayISO()), text: note }));
        location.hash = `#/trip/${id}/money`;
      } else if (kind === 'packing') {
        const items = text.split(/\n|,(?![^(]*\))/).map((s) => s.replace(/^(pack|bring|buy|don'?t forget( to bring)?)\s+/i, '').trim()).filter(Boolean);
        await updateTrip(id, (x) => items.forEach((it) => x.packing.push({ id: uid(), text: it, cat: guessPackCat(it), done: false })));
        location.hash = `#/trip/${id}/packing`;
      } else if (kind === 'plan') {
        const today = todayISO();
        const dd = date || (d.start && today >= d.start && today <= (d.end || d.start) ? today : '');
        await updateTrip(id, (x) => x.plan.push({ id: uid(), text, date: dd, time: Parse.time(text), place: '' }));
        location.hash = `#/trip/${id}/plan`;
      } else {
        await updateTrip(id, (x) => { x.notes = (x.notes ? x.notes.replace(/\s+$/, '') + '\n\n' : '') + text; });
        location.hash = `#/trip/${id}/notes`;
      }
      render(); toast('Added');
    },
  });
}
function bareAmount(t) { const m = /(?:^|\s)(\d+(?:[.,]\d{1,2})?)(?![\d%:.,])/.exec(t); return m ? parseFloat(m[1].replace(',', '.')) : null; }
function guessCat(t) {
  t = t.toLowerCase();
  if (/taxi|uber|careem|bus|metro|train|fuel|gas|parking|toll|flight|ticket to/.test(t)) return 'transport';
  if (/hotel|airbnb|hostel|room/.test(t)) return 'lodging';
  if (/lunch|dinner|breakfast|coffee|cafe|restaurant|food|drink|water|snack/.test(t)) return 'food';
  if (/museum|tour|ticket|entry|show|park/.test(t)) return 'activities';
  if (/shop|gift|souvenir|clothes|mall/.test(t)) return 'shopping';
  return 'other';
}
function guessPackCat(t) {
  t = t.toLowerCase();
  if (/passport|visa|ticket|card|cash|insurance|license|id\b/.test(t)) return 'Documents';
  if (/charger|cable|adapter|phone|laptop|ipad|headphone|camera|power bank|kindle/.test(t)) return 'Electronics';
  if (/tooth|shampoo|soap|deodorant|razor|cream|sunscreen|lotion|perfume/.test(t)) return 'Toiletries';
  if (/medic|pill|tablet|first aid|mask|plaster|inhaler/.test(t)) return 'Health';
  if (/shirt|pants|trouser|sock|underwear|jacket|coat|shoe|dress|swim|hat|scarf|sleep/.test(t)) return 'Clothes';
  return 'Other';
}

// ---------------------------------------------------------------- Apple Notes import
function importNote() {
  const all = trips();
  let draft = null;
  sheet({
    title: 'Import from Notes',
    saveLabel: 'Import',
    body: `<p class="hint" style="margin:0 4px 8px">In Apple Notes open the trip note, tap ⋯ → <b>Copy</b> (or select all and copy), then paste it here. Nothing leaves this device.</p>
      <textarea class="qa-input" name="text" style="min-height:200px" placeholder="Paste a note…" autofocus></textarea>
      <div class="group" style="margin-top:12px">${fld('Into', sel('target', [['new', 'A new trip'], ...all.map((t) => [t.id, t.data.name])], 'new'))}</div>
      <h2 class="section">What I found</h2><div class="preview-box" id="imp-prev"><span class="muted">Paste a note to see a preview.</span></div>
      <p class="hint">The full original text is always kept in the trip’s Notes, so nothing is lost if a line lands in the wrong place.</p>`,
    onOpen(form) {
      const upd = () => {
        draft = form.text.value.trim() ? Parse.note(form.text.value) : null;
        const p = $('#imp-prev', form);
        if (!draft) { p.innerHTML = '<span class="muted">Paste a note to see a preview.</span>'; return; }
        const li = (arr, f) => arr.length ? `<ul>${arr.slice(0, 6).map((x) => `<li>${esc(f(x))}</li>`).join('')}${arr.length > 6 ? `<li class="muted">…and ${arr.length - 6} more</li>` : ''}</ul>` : '';
        p.innerHTML = `<b>${esc(draft.name)}</b><br><span class="muted">${esc(fmtRange(draft.start, draft.end))}</span><br><br>
          🎫 ${draft.bookings.length} booking${draft.bookings.length === 1 ? '' : 's'}${li(draft.bookings, (b) => b.title + (b.conf ? ` [${b.conf}]` : ''))}
          🗓 ${draft.plan.length} plan item${draft.plan.length === 1 ? '' : 's'}${li(draft.plan, (x) => (x.date ? fmtDay(x.date) + ' — ' : '') + x.text)}
          🧳 ${draft.packing.length} packing item${draft.packing.length === 1 ? '' : 's'}${li(draft.packing, (x) => x.text)}
          ${draft.expenses.length ? `💵 ${draft.expenses.length} expenses<br>` : ''}📝 Full text → Notes`;
      };
      form.text.addEventListener('input', upd);
    },
    async onSave(v) {
      if (!draft) return false;
      const items = {
        plan: draft.plan.map((x) => ({ id: uid(), place: '', ...x })),
        bookings: draft.bookings.map((x) => ({ id: uid(), endDate: '', ...x })),
        packing: draft.packing.map((x) => ({ id: uid(), ...x, cat: x.cat || guessPackCat(x.text) })),
        expenses: draft.expenses.map((x) => ({ id: uid(), cat: guessCat(x.text), ...x })),
      };
      const text = v.text.trim();
      let id = v.target;
      if (id === 'new') {
        const n = newTrip({ name: draft.name, start: draft.start, end: draft.end || draft.start, ...items, notes: text, emoji: '✈️' });
        await saveDoc(n); id = n.id;
      } else {
        await updateTrip(id, (d) => {
          d.plan.push(...items.plan); d.bookings.push(...items.bookings); d.packing.push(...items.packing); d.expenses.push(...items.expenses);
          d.notes = (d.notes ? d.notes + '\n\n— Imported from Notes —\n' : '') + text;
          if (!d.start && draft.start) { d.start = draft.start; d.end = draft.end || draft.start; }
        });
      }
      location.hash = `#/trip/${id}`; render(); toast('Imported — check the Plan and Bookings tabs');
    },
  });
}

// ---------------------------------------------------------------- share a trip as text
function tripText(t) {
  const d = t.data, L = [];
  L.push(`${d.emoji || ''} ${d.name}`.trim());
  if (d.destination) L.push(d.destination);
  L.push(fmtRange(d.start, d.end), '');
  if (d.bookings.length) { L.push('BOOKINGS'); d.bookings.forEach((b) => L.push(`${bkIcon(b.type)} ${b.title}${b.date ? ' — ' + fmtDay(b.date) + (b.time ? ' ' + b.time : '') : ''}${b.conf ? ' — Conf. ' + b.conf : ''}`)); L.push(''); }
  const days = tripDays(d);
  if (d.plan.length) {
    L.push('PLAN');
    days.forEach((iso, i) => { const it = d.plan.filter((p) => p.date === iso).sort((a, b) => (a.time || '').localeCompare(b.time || '')); if (it.length) { L.push(`Day ${i + 1} · ${fmtDay(iso)}`); it.forEach((p) => L.push(`  ${p.time ? p.time + ' ' : ''}${p.text}`)); } });
    const loose = d.plan.filter((p) => !days.includes(p.date)); if (loose.length) { L.push('Ideas'); loose.forEach((p) => L.push('  ' + p.text)); }
    L.push('');
  }
  if (d.notes) L.push('NOTES', d.notes);
  return L.join('\n');
}
async function shareTrip(id) {
  const text = tripText(getTrip(id));
  if (navigator.share) { try { await navigator.share({ title: getTrip(id).data.name, text }); return; } catch (e) { if (e.name === 'AbortError') return; } }
  copy(text);
}

// ---------------------------------------------------------------- search
function viewSearch() {
  return `<div class="search-box"><h1 class="large" style="margin-top:0">Search</h1><input id="q" type="search" placeholder="Flights, hotels, notes, packing…" autocomplete="off" enterkeyhint="search"></div><div id="results"></div>`;
}
function runSearch() {
  const q = ($('#q')?.value || '').trim().toLowerCase();
  const out = $('#results'); if (!out) return;
  if (!q) { out.innerHTML = `<div class="empty small">Search every trip at once — confirmation numbers, hotel names, restaurants, notes, packing items.</div>`; return; }
  const words = q.split(/\s+/);
  const hit = (s) => { s = String(s || '').toLowerCase(); return words.every((w) => s.includes(w)); };
  const hl = (s) => { let h = esc(s); words.forEach((w) => { if (w) h = h.replace(new RegExp(`(${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi'), '<mark>$1</mark>'); }); return h; };
  const snip = (s) => { const i = s.toLowerCase().indexOf(words[0]); return (i > 40 ? '…' : '') + s.slice(Math.max(0, i - 40), i + 120).replace(/\n/g, ' ') + (s.length > i + 120 ? '…' : ''); };
  const res = [];
  for (const t of trips()) {
    const d = t.data, link = (tab) => `#/trip/${t.id}/${tab}`;
    if (hit(d.name + ' ' + d.destination)) res.push([link('plan'), '🧳', d.name, d.destination || fmtRange(d.start, d.end)]);
    d.bookings.forEach((b) => { const s = [b.title, b.conf, b.place, b.details].join(' '); if (hit(s)) res.push([link('bookings'), bkIcon(b.type), b.title || 'Booking', `${d.name} · ${b.conf ? 'Conf. ' + b.conf : fmtDay(b.date)}`]); });
    d.plan.forEach((p) => { if (hit(p.text + ' ' + (p.place || ''))) res.push([link('plan'), '🗓', p.text, `${d.name} · ${p.date ? fmtDay(p.date) : 'Unscheduled'}`]); });
    d.packing.forEach((p) => { if (hit(p.text)) res.push([link('packing'), p.done ? '✅' : '⬜️', p.text, `${d.name} · Packing`]); });
    d.expenses.forEach((e) => { if (hit(e.text + ' ' + e.amount + ' ' + e.currency)) res.push([link('money'), '💵', `${e.text || 'Expense'} — ${fmtMoney(e.amount, e.currency)}`, `${d.name} · ${fmtDay(e.date)}`]); });
    if (d.notes && hit(d.notes)) res.push([link('notes'), '📝', snip(d.notes), `${d.name} · Notes`]);
    tripFiles(t.id).forEach((f) => { if (hit(f.data.name)) res.push([link('files'), '📎', f.data.name, `${d.name} · Files`]); });
  }
  out.innerHTML = res.length ? `<div class="group">${res.slice(0, 200).map(([h, i, a, b]) => `<a class="row" href="${h}"><span class="lead">${i}</span><div class="grow"><div class="title">${hl(a)}</div><div class="meta">${hl(b)}</div></div><span class="chev"></span></a>`).join('')}</div>`
    : `<div class="empty small">Nothing found for “${esc(q)}”.</div>`;
}

// ---------------------------------------------------------------- settings
function viewSettings() {
  const c = Sync.cfg() || {}, s = Sync.state;
  const signedIn = !!s.email;
  const last = s.last ? new Date(s.last).toLocaleString() : 'never';
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  return `<h1 class="large" style="margin-top:8px">Settings</h1>
  <h2 class="section">Sync between your devices</h2>
  <div class="group">
    ${c.url ? `<div class="row"><div class="grow"><div class="title"><span class="sync-dot ${s.status === 'ok' || s.status === 'idle' ? 'ok' : s.status === 'busy' ? 'busy' : s.status === 'err' || s.status === 'signedout' ? 'err' : ''}"></span>${signedIn ? esc(s.email) : 'Not signed in'}</div>
      <div class="meta">${s.status === 'err' ? 'Error: ' + esc(s.message) : s.status === 'offline' ? 'Offline — will sync when back online' : 'Last synced: ' + esc(last)}</div></div></div>` : ''}
    ${signedIn ? `<button class="row center" data-act="sync-now">Sync now</button><button class="row center" data-act="setup-link">Set up another device…</button><button class="row danger" data-act="sign-out">Sign out on this device</button>`
      : `<button class="row center" data-act="sync-setup">${c.url ? 'Sign in…' : 'Turn on sync…'}</button>`}
  </div>
  <p class="hint">${c.url ? 'Trips are stored on this device first and copied to your own private Supabase project whenever you are online.' : 'Without sync, trips stay on this device only. Use Export below to move them.'}</p>

  <h2 class="section">Money</h2>
  <div class="group"><div class="field"><label>Home currency</label><select id="home-cur">${CURRENCIES.map((x) => `<option ${x === settings.home ? 'selected' : ''}>${x}</option>`).join('')}</select></div></div>

  <h2 class="section">Your data</h2>
  <div class="group">
    <button class="row" data-act="import-note"><span class="lead">📝</span><div class="grow">Import from Apple Notes</div><span class="chev"></span></button>
    <button class="row" data-act="export"><span class="lead">⬆️</span><div class="grow">Export backup<div class="meta">All trips, templates and files in one file</div></div><span class="chev"></span></button>
    <label class="row"><span class="lead">⬇️</span><div class="grow">Restore from backup<div class="meta">Merges with what is here — nothing is deleted</div></div><span class="chev"></span><input type="file" id="restore-in" accept=".json,application/json" hidden></label>
    <button class="row" data-act="templates"><span class="lead">🧳</span><div class="grow">Packing templates<div class="meta">${templates().length} saved</div></div><span class="chev"></span></button>
  </div>

  <h2 class="section">Put Trips on your Home Screen</h2>
  <div class="group" style="padding:6px 16px 10px">
    ${standalone ? '<p>✅ You are using the installed app.</p>' : ''}
    <p><b>iPhone / iPad</b> (Safari)</p><ol class="steps"><li>Tap the Share button <b>⬆︎</b>.</li><li>Tap <b>Add to Home Screen</b> → <b>Add</b>.</li></ol>
    <p><b>Mac</b> (Safari, macOS Sonoma or later)</p><ol class="steps"><li>Menu <b>File → Add to Dock…</b> → <b>Add</b>.</li><li>It opens in its own window and appears in Launchpad.</li></ol>
    <p class="small muted">Each installed copy keeps its own storage, so sign in to sync once on every device.</p>
  </div>
  <p class="hint" style="text-align:center;margin-top:20px">Trips ${APP_VERSION}</p>`;
}

function syncSetup() {
  const c = Sync.cfg() || {};
  sheet({
    title: 'Sync',
    saveLabel: 'Sign in',
    body: `<p class="hint" style="margin:0 4px 10px">Uses your own free Supabase project, so only you can see the data. The project URL and anon key are in Supabase → Project Settings → API (or open a setup link from another device).</p>
      <div class="group">${fld('Project URL', inp('url', c.url || '', 'type="url" placeholder="https://xxxx.supabase.co" autocapitalize="off" spellcheck="false"'))}
      ${fld('Anon key', inp('key', c.key || '', 'placeholder="eyJ…" autocapitalize="off" spellcheck="false"'))}</div>
      <h2 class="section">Your account</h2>
      <div class="group">${fld('Email', inp('email', '', 'type="email" autocomplete="username" autocapitalize="off"'))}${fld('Password', inp('password', '', 'type="password" autocomplete="current-password"'))}</div>
      <div class="toolbar"><button type="button" class="btn" data-signup>First time? Create account</button></div>
      <p class="hint" id="sync-msg"></p>`,
    onOpen(form, close) {
      $('[data-signup]', form).addEventListener('click', async () => {
        const v = Object.fromEntries(new FormData(form).entries());
        if (!saveCfg(v)) return;
        try {
          const r = await Sync.signUp(v.email.trim(), v.password);
          if (r === 'in') { close(); toast('Account created — syncing'); render(); }
          else $('#sync-msg', form).innerHTML = '📧 Check your email and tap the confirmation link, then come back here and tap <b>Sign in</b>.';
        } catch (e) { $('#sync-msg', form).textContent = '⚠️ ' + e.message; }
      });
    },
    async onSave(v, form) {
      if (!saveCfg(v)) return false;
      try { await Sync.signIn(v.email.trim(), v.password); toast('Signed in — syncing'); render(); }
      catch (e) { $('#sync-msg', form).textContent = '⚠️ ' + e.message; return false; }
    },
  });
}
function saveCfg(v) {
  const url = (v.url || '').trim().replace(/\/+$/, ''), key = (v.key || '').trim();
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(url)) { toast('Project URL should look like https://xxxx.supabase.co'); return false; }
  if (key.length < 30) { toast('Paste the anon (public) key'); return false; }
  const c = Sync.cfg();
  if (!c || c.url !== url || c.key !== key) Sync.setCfg({ url, key });
  return true;
}
function setupLink() {
  const c = Sync.cfg();
  const link = location.origin + location.pathname + '#setup=' + btoa(JSON.stringify({ url: c.url, key: c.key }));
  sheet({
    title: 'Another device',
    body: `<p class="hint" style="margin:0 4px 10px">Send this link to your other iPhone, iPad or Mac (AirDrop or Messages to yourself). Open it there in <b>Safari</b>, then install to the Home Screen and sign in with the same email and password. The link holds only the project address and its public key — not your password.</p>
      <div class="group" style="padding:12px 16px;word-break:break-all;font:13px ui-monospace,Menlo,monospace">${esc(link)}</div>
      <div class="toolbar"><button type="button" class="btn primary" data-share>Share link</button><button type="button" class="btn" data-copy>Copy</button></div>`,
    onOpen(form) {
      $('[data-copy]', form).addEventListener('click', () => copy(link));
      $('[data-share]', form).addEventListener('click', async () => { if (navigator.share) { try { await navigator.share({ url: link, title: 'Trips setup' }); } catch {} } else copy(link); });
    },
  });
}
function manageTemplates() {
  const list = templates();
  sheet({
    title: 'Templates',
    body: list.length ? `<div class="group">${list.map((tp) => `<div class="row"><div class="grow"><div class="title">${esc(tp.data.name)}</div><div class="meta">${esc(tp.data.items.map((i) => i.text).join(', ').slice(0, 120))}</div></div><button type="button" class="copy-btn" style="color:var(--red)" data-del-tpl="${tp.id}">Delete</button></div>`).join('')}</div>`
      : '<div class="empty">No templates. Open a trip’s Packing tab and tap “Save as template”.</div>',
    onOpen(form, close) {
      form.addEventListener('click', async (e) => {
        const b = e.target.closest('[data-del-tpl]'); if (!b) return;
        const tp = store.docs.get(b.dataset.delTpl);
        if (!confirm(`Delete template “${tp.data.name}”?`)) return;
        await saveDoc({ ...tp, deleted: true }); close(); manageTemplates();
      });
    },
  });
}

// ---------------------------------------------------------------- backup
const b64 = (blob) => new Promise((res) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.readAsDataURL(blob); });
async function exportBackup() {
  toast('Preparing backup…');
  const docs = (await DB.all('docs')).filter((d) => !d.deleted).map(({ id, kind, data, updated_at }) => ({ id, kind, data, updated_at }));
  const files = {};
  for (const d of docs.filter((x) => x.kind === 'file')) { const b = await DB.get('blobs', d.id); if (b) files[d.id] = await b64(b.blob); }
  const json = JSON.stringify({ app: 'trips', version: 1, exported: new Date().toISOString(), docs, files });
  const name = `trips-backup-${todayISO()}.json`;
  const file = new File([json], name, { type: 'application/json' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
async function restoreBackup(file) {
  try {
    const j = JSON.parse(await file.text());
    if (j.app !== 'trips' || !Array.isArray(j.docs)) throw new Error('Not a Trips backup file');
    let n = 0;
    for (const d of j.docs) {
      const cur = store.docs.get(d.id);
      if (cur && !cur.deleted && cur.updated_at >= d.updated_at) continue;
      if (d.kind === 'file' && j.files?.[d.id]) {
        const bin = Uint8Array.from(atob(j.files[d.id]), (ch) => ch.charCodeAt(0));
        await DB.put('blobs', { id: d.id, blob: new Blob([bin], { type: d.data.type }), uploaded: false });
      }
      await saveDoc({ id: d.id, kind: d.kind, data: d.data, deleted: false, updated_at: d.updated_at, base: cur?.base });
      n++;
    }
    toast(`Restored ${n} item${n === 1 ? '' : 's'}`); render();
  } catch (e) { toast('Could not restore: ' + e.message, 4000); }
}

// ---------------------------------------------------------------- events
document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-act]'); if (!el) return;
  const a = el.dataset.act, id = el.dataset.id, item = el.dataset.item;
  const t = id ? getTrip(id) : null;
  if (['copy', 'edit-pack'].includes(a)) e.stopPropagation();
  switch (a) {
    case 'quick-add': return quickAdd();
    case 'new-trip': return tripForm(null);
    case 'edit-trip': return tripForm(t);
    case 'share-trip': return shareTrip(id);
    case 'import-note': return importNote();
    case 'add-plan': return planForm(id, null, el.dataset.date);
    case 'edit-plan': return planForm(id, t.data.plan.find((x) => x.id === item));
    case 'add-booking': return bookingForm(id);
    case 'edit-booking': if (e.target.closest('.copy-btn, a')) return; return bookingForm(id, t.data.bookings.find((x) => x.id === item));
    case 'copy': return copy(el.dataset.text);
    case 'toggle-pack': if (e.target.closest('.edit-mini')) return; await updateTrip(id, (d) => { const p = d.packing.find((x) => x.id === item); if (p) p.done = !p.done; }); return render();
    case 'edit-pack': return packForm(id, t.data.packing.find((x) => x.id === item));
    case 'use-template': return templatePicker(id);
    case 'save-template': return saveTemplate(id);
    case 'untick': if (confirm('Untick every item?')) { await updateTrip(id, (d) => d.packing.forEach((p) => { p.done = false; })); render(); } return;
    case 'add-expense': return expenseForm(id);
    case 'edit-expense': return expenseForm(id, t.data.expenses.find((x) => x.id === item));
    case 'open-file': return openFile(el.dataset.file);
    case 'sync-setup': return syncSetup();
    case 'sync-now': Sync.run(); return toast('Syncing…');
    case 'sign-out': if (confirm('Sign out on this device? Your trips stay here and in the cloud.')) { await Sync.signOut(); render(); } return;
    case 'setup-link': return setupLink();
    case 'export': return exportBackup();
    case 'templates': return manageTemplates();
  }
});
document.addEventListener('keydown', (e) => {
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[role=checkbox],[role=button]')) { e.preventDefault(); e.target.click(); }
  if (e.key === 'Escape') { const s = $('#sheet-root').lastElementChild; if (s) $('[data-s=cancel]', s)?.click(); else $('.viewer [data-v=close]')?.click(); }
  if (e.key === 'n' && (e.metaKey || e.ctrlKey) && !$('.sheet-bg')) { e.preventDefault(); quickAdd(); }
});
document.addEventListener('submit', async (e) => {
  const f = e.target.closest('[data-form=add-pack]'); if (!f) return;
  e.preventDefault();
  const text = f.text.value.trim(); if (!text) return;
  const cat = f.cat.value;
  await updateTrip(f.dataset.id, (d) => d.packing.push({ id: uid(), text, cat, done: false }));
  render();
  const again = $('[data-form=add-pack] input'); if (again) { again.focus(); $('[data-form=add-pack] select').value = cat; }
});
document.addEventListener('input', (e) => {
  if (e.target.id === 'q') runSearch();
  if (e.target.matches('[data-form=add-pack] input')) { const s = $('[data-form=add-pack] select'); if (s && !s.dataset.touched) s.value = guessPackCat(e.target.value); }
});
document.addEventListener('change', (e) => {
  if (e.target.id === 'home-cur') { settings.home = e.target.value; saveSettings(); toast('Home currency: ' + settings.home); }
  if (e.target.id === 'restore-in' && e.target.files[0]) restoreBackup(e.target.files[0]);
  if (e.target.matches('[data-form=add-pack] select')) e.target.dataset.touched = '1';
});
window.addEventListener('hashchange', render);
window.addEventListener('docs-changed', async () => { await loadAll(); if (!$('.sheet-bg') && document.activeElement?.id !== 'notes') render(); });
window.addEventListener('blob-ready', () => { if (route().tab === 'files' && !$('.sheet-bg')) render(); });
Sync.on(() => { const r = route(); if (r.view === 'settings' && !$('.sheet-bg')) render(); else if (r.view === 'trips') { const b = $('.topbar span'); if (b) b.innerHTML = syncBadge(); } });

// ---------------------------------------------------------------- service worker + update banner
function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('sw.js').then((reg) => {
    const show = () => { if (reg.waiting && navigator.serviceWorker.controller) $('#update-banner').hidden = false; };
    show();
    reg.addEventListener('updatefound', () => { const w = reg.installing; w?.addEventListener('statechange', () => { if (w.state === 'installed') show(); }); });
    setInterval(() => reg.update().catch(() => {}), 30 * 60e3);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });
    $('#update-reload').onclick = () => { if (reg.waiting) reg.waiting.postMessage('SKIP_WAITING'); else location.reload(); };
  });
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (!reloading) { reloading = true; location.reload(); } });
}

// ---------------------------------------------------------------- boot
(async function boot() {
  // Setup link from another device: #setup=<base64 {url,key}>
  const m = /#setup=([^&]+)/.exec(location.hash);
  if (m) {
    try { const c = JSON.parse(atob(decodeURIComponent(m[1]))); if (c.url && c.key) Sync.setCfg({ url: c.url, key: c.key }); } catch {}
    history.replaceState(null, '', location.pathname + '#/settings');
  }
  if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
  await loadAll();
  await ensureStarterTemplate();
  render();
  registerSW();
  Sync.init().then(() => { if (route().view === 'settings') render(); if (m) toast('Sync details added — now sign in'); });
  loadRates();
})();
