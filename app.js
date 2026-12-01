/* Trips — personal travel app. Offline-first; sync + sharing via the user's own Supabase. */
'use strict';
const APP_VERSION = '2.0.0';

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
  const sameY = toDate(a).getFullYear() === toDate(b).getFullYear();
  return `${fmtDay(a, { day: 'numeric', month: 'short', ...(sameY ? {} : { year: 'numeric' }) })} – ${fmtDay(b, { day: 'numeric', month: 'short', year: 'numeric' })}`;
};
const fmtMoney = (n, cur) => {
  try { return new Intl.NumberFormat(undefined, { style: 'currency', currency: cur, maximumFractionDigits: 2 }).format(n); }
  catch { return `${(+n).toFixed(2)} ${cur}`; }
};
const b64url = (s) => btoa(unescape(encodeURIComponent(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64url = (s) => decodeURIComponent(escape(atob(s.replace(/-/g, '+').replace(/_/g, '/'))));
const appURL = () => location.origin + location.pathname;

function toast(msg, ms = 2200) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('on');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('on'), ms);
}
async function copy(text, label) {
  try { await navigator.clipboard.writeText(text); toast('Copied ' + (label || text)); }
  catch { toast('Copy failed — press and hold to select'); }
}

// ---------------------------------------------------------------- settings & constants
const SETTINGS_KEY = 'travel.settings';
const settings = Object.assign({ home: 'USD', lastTrip: null }, (() => { try { return JSON.parse(localStorage.getItem(SETTINGS_KEY)) || {}; } catch { return {}; } })());
const saveSettings = () => localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
const CURRENCIES = ['USD', 'EUR', 'GBP', 'EGP', 'AED', 'SAR', 'QAR', 'KWD', 'TRY', 'CHF', 'JPY', 'CAD', 'AUD', 'THB', 'MAD', 'JOD'];
const EXP_CATS = [['food', '🍽', 'Food & drink'], ['transport', '🚕', 'Transport'], ['lodging', '🏨', 'Housing'], ['activities', '🎟', 'Activities'], ['shopping', '🛍', 'Shopping'], ['other', '•', 'Other']];
const EMOJIS = ['✈️', '🏖', '🏔', '🏙', '🗽', '🗼', '🏛', '🕌', '⛪', '🌴', '🎿', '🚢', '🏕', '🎓', '💼', '❤️'];
const PACK_CATS = ['Documents', 'Clothes', 'Toiletries', 'Electronics', 'Health', 'Other'];
const TODO_GROUP = 'To do';

// The five trip sections (in the order the user asked for) + their form fields.
// Field: [key, label, kind|placeholder]
const SEC = {
  transport: {
    label: 'Transportation', tab: 'Transport', icon: '🚆', add: 'Add flight, taxi, ferry, train…',
    empty: 'Flights, taxis, ferries, trains, car rentals — with confirmation numbers to copy at the desk.',
    types: [['flight', '✈️', 'Flight'], ['taxi', '🚕', 'Taxi / transfer'], ['train', '🚆', 'Train'], ['ferry', '⛴', 'Ferry'], ['car', '🚗', 'Car rental'], ['bus', '🚌', 'Bus'], ['other', '🧭', 'Other']],
    fields: [['title', 'Title', 'e.g. MS777 or Taxi to hotel'], ['from', 'From', 'City, airport, station'], ['to', 'To', 'City, airport, station'],
      ['date', 'Departs', 'date'], ['time', 'Time', 'time'], ['endDate', 'Arrives', 'date'], ['endTime', 'Time', 'time'],
      ['conf', 'Confirmation', 'Booking / PNR code'], ['place', 'Seat / terminal', 'Optional'], ['link', 'Link', 'url'], ['details', 'Details', 'textarea']],
  },
  housing: {
    label: 'Housing', tab: 'Housing', icon: '🏨', add: 'Add hotel or place to stay',
    empty: 'Hotels, apartments, staying with family — address, check-in and check-out.',
    types: [['hotel', '🏨', 'Hotel'], ['apartment', '🏠', 'Apartment'], ['family', '👪', 'Family / friends'], ['other', '🛏', 'Other']],
    fields: [['title', 'Name', 'e.g. Hotel Artemide'], ['place', 'Address', 'Street, city'], ['date', 'Check-in', 'date'], ['time', 'Time', 'time'],
      ['endDate', 'Check-out', 'date'], ['endTime', 'Time', 'time'], ['conf', 'Confirmation', 'Booking number'], ['link', 'Link', 'url'], ['details', 'Details', 'textarea']],
  },
  activities: {
    label: 'Activities', tab: 'Activities', icon: '🎟', add: 'Add activity, tour or sight',
    empty: 'Sights, tours, museums, shows — with date, time and tickets.',
    fields: [['title', 'What', 'e.g. Colosseum tour'], ['date', 'Date', 'date'], ['time', 'Time', 'time'], ['place', 'Where', 'Meeting point / address'],
      ['conf', 'Ticket / booking #', 'Optional'], ['link', 'Link', 'url'], ['details', 'Details', 'textarea']],
  },
  food: {
    label: 'Food', tab: 'Food', icon: '🍽', add: 'Add restaurant or café',
    empty: 'Restaurants, cafés and reservations — or places you want to try.',
    fields: [['title', 'Place', 'e.g. Da Enzo'], ['date', 'Date', 'date'], ['time', 'Time', 'time'], ['place', 'Address', 'Optional'],
      ['conf', 'Reservation #', 'Optional'], ['link', 'Link', 'url'], ['details', 'Notes', 'textarea']],
  },
};
const SEC_KEYS = ['transport', 'housing', 'activities', 'food'];
const TABS = [['transport', 'Transport'], ['housing', 'Housing'], ['activities', 'Activities'], ['food', 'Food'], ['todo', 'To-do'],
  ['days', 'Days'], ['notes', 'Notes'], ['files', 'Files'], ['money', 'Money']];
const typeInfo = (sec, type) => { const s = SEC[sec]; return (s.types || []).find((x) => x[0] === type) || [type, s.icon, s.label]; };

// ---------------------------------------------------------------- store
const store = { docs: new Map() };
const trips = () => [...store.docs.values()].filter((d) => d.kind === 'trip' && !d.deleted);
const templates = () => [...store.docs.values()].filter((d) => d.kind === 'template' && !d.deleted).sort((a, b) => a.data.name.localeCompare(b.data.name));
const tripFiles = (tripId) => [...store.docs.values()].filter((d) => d.kind === 'file' && !d.deleted && d.data.tripId === tripId).sort((a, b) => (a.data.added || 0) - (b.data.added || 0));
const getTrip = (id) => { const d = store.docs.get(id); return d && d.kind === 'trip' && !d.deleted ? d : null; };

// Fold the first version's bookings / plan / packing into the five sections.
// Nothing is dropped: every old item becomes exactly one new item (same id).
const FOOD_WORDS = /\b(restaurant|dinner|lunch|breakfast|brunch|caf[eé]|coffee|bistro|trattoria|osteria|pizzeria|gelato|bakery|food|eat)\b/i;
function migrateTrip(d) {
  let changed = false;
  for (const k of [...SEC_KEYS, 'todo', 'expenses']) if (!Array.isArray(d[k])) { d[k] = []; changed = true; }
  if (typeof d.notes !== 'string') { d.notes = d.notes ? String(d.notes) : ''; changed = true; }
  const have = new Set([...SEC_KEYS, 'todo'].flatMap((k) => d[k].map((x) => x.id)));
  const blank = { title: '', date: '', time: '', endDate: '', endTime: '', place: '', conf: '', details: '', link: '' };
  for (const b of d.bookings || []) {
    if (have.has(b.id)) continue;
    const sec = Parse.section(b.title || '', b.type);
    const it = { ...blank, id: b.id, title: b.title || '', conf: b.conf || '', date: b.date || '', time: b.time || '', endDate: b.endDate || '', place: b.place || '', details: b.details || '', link: b.link || '' };
    if (sec === 'transport') Object.assign(it, { type: SEC.transport.types.some((t) => t[0] === b.type) ? b.type : Parse.bookingType(b.title || ''), ...Parse.fromTo(b.title || '') });
    if (sec === 'transport' && !SEC.transport.types.some((t) => t[0] === it.type)) it.type = 'other';
    if (sec === 'housing') it.type = 'hotel';
    d[sec].push(it);
  }
  for (const p of d.plan || []) {
    if (have.has(p.id)) continue;
    const sec = Parse.section(p.text || '', '');
    const it = { ...blank, id: p.id, title: p.text || '', date: p.date || '', time: p.time || '', place: p.place || '' };
    if (sec === 'transport') Object.assign(it, { type: Parse.bookingType(p.text || ''), ...Parse.fromTo(p.text || '') });
    if (sec === 'transport' && !SEC.transport.types.some((t) => t[0] === it.type)) it.type = 'other';
    if (sec === 'housing') it.type = 'hotel';
    d[sec].push(it);
  }
  for (const x of d.packing || []) {
    if (have.has(x.id)) continue;
    d.todo.push({ id: x.id, text: x.text, done: !!x.done, group: x.cat || 'Other' });
  }
  if (d.bookings || d.plan || d.packing) { delete d.bookings; delete d.plan; delete d.packing; changed = true; }
  if (d.schema !== 2) { d.schema = 2; changed = true; }
  return changed;
}

async function loadAll() {
  const all = await DB.all('docs');
  store.docs = new Map(all.map((d) => [d.id, d]));
  for (const d of all) {
    if (d.kind !== 'trip' || d.deleted) continue;
    const copy = structuredClone(d.data);
    if (migrateTrip(copy)) await saveDoc({ ...d, data: copy });
  }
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
  return { id: uid(), kind: 'trip', deleted: false, data: Object.assign({ name: 'New trip', destination: '', start: '', end: '', emoji: '✈️', transport: [], housing: [], activities: [], food: [], todo: [], notes: '', expenses: [], created: Date.now(), schema: 2 }, fields) };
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
const isShared = (id) => Sync.membersOf(id).length > 1;
const myRole = (id) => Sync.roleIn(id); // 'owner' | 'editor' | null (not on the server yet)
const canManage = (id) => myRole(id) !== 'editor';

// Starter packing template (fixed id so it is never duplicated across devices)
async function ensureStarterTemplate() {
  if (store.docs.has('tpl-essentials') || await DB.meta('starterDone')) return;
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
    return { group: 'upcoming', label: n === 1 ? 'Tomorrow' : n < 60 ? `In ${n} days` : `In ${Math.round(n / 30.4)} months`, cls: n <= 14 ? 'soon' : '' };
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
const inTrip = (d, iso) => d.start && iso >= d.start && iso <= (d.end || d.start);
const defaultDate = (d) => inTrip(d, todayISO()) ? todayISO() : '';

// ---------------------------------------------------------------- router
function route() {
  const h = location.hash.replace(/^#\/?/, '');
  const parts = h.split('/');
  if (parts[0] === 'trip' && parts[1]) {
    let tab = parts[2] || 'transport';
    tab = { plan: 'days', bookings: 'transport', packing: 'todo' }[tab] || tab; // old links
    return { view: 'trip', id: parts[1], tab };
  }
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
  else if (r.view === 'trip') {
    const t = getTrip(r.id);
    if (!t) { location.hash = '#/'; return; }
    settings.lastTrip = t.id; saveSettings();
    app.innerHTML = viewTrip(t, r.tab); afterTrip(t, r.tab);
  } else if (r.view === 'search') { if (!keepScroll || !$('#q')) app.innerHTML = viewSearch(); runSearch(); }
  else if (r.view === 'settings') app.innerHTML = viewSettings();
  $('#fab').style.display = r.view === 'settings' ? 'none' : '';
  if (keepScroll) window.scrollTo(0, y); else window.scrollTo(0, 0);
  lastView = key;
}

// ---------------------------------------------------------------- views: trips list
function tripRow(t) {
  const s = tripStatus(t);
  const n = Sync.membersOf(t.id).length;
  return `<a class="row" href="#/trip/${t.id}"><div class="trip-card grow">
    <div class="emoji">${esc(t.data.emoji || '✈️')}</div>
    <div class="grow"><div class="title"><b>${esc(t.data.name)}</b></div>
    <div class="meta">${esc(t.data.destination ? t.data.destination + ' · ' : '')}${esc(fmtRange(t.data.start, t.data.end))}${n > 1 ? ` · 👥 ${n}` : ''}</div></div>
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
  return `<div class="topbar"><span id="sync-badge">${syncBadge()}</span><div class="right">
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
  const txt = { ok: 'Synced', idle: 'Synced', busy: 'Syncing…', err: 'Sync problem', offline: 'Offline', signedout: 'Signed out' }[s.status] || '';
  return `<a href="#/settings" class="small muted"><span class="sync-dot ${cls}"></span>${txt}</a>`;
}

// ---------------------------------------------------------------- views: trip
function viewTrip(t, tab) {
  const d = t.data, s = tripStatus(t);
  const body = SEC[tab] ? (x) => tabSection(x, tab) : ({ todo: tabTodo, days: tabDays, notes: tabNotes, files: tabFiles, money: tabMoney }[tab] || ((x) => tabSection(x, 'transport')));
  const people = Sync.membersOf(t.id);
  return `<div class="topbar"><a class="back" href="#/">Trips</a><div class="right">
      <button class="icon-btn" data-act="people" data-id="${t.id}" aria-label="Share trip">${people.length > 1 ? `👥 ${people.length}` : 'Share'}</button>
      <button class="icon-btn" data-act="edit-trip" data-id="${t.id}">Edit</button></div></div>
    <div class="hero"><span class="emoji">${esc(d.emoji || '✈️')}</span><div class="name">${esc(d.name)}</div>
      ${d.destination ? `<div class="dest">${esc(d.destination)}</div>` : ''}
      <div class="when"><span>${esc(fmtRange(d.start, d.end))}</span><span class="count">${esc(s.label)}</span></div></div>
    <div class="seg-wrap"><div class="seg">${TABS.map(([k, l]) => `<a href="#/trip/${t.id}/${k}" class="${k === tab ? 'on' : ''}">${l}${badge(t, k)}</a>`).join('')}</div></div>
    ${body(t)}`;
}
function badge(t, k) {
  const d = t.data;
  let n = 0;
  if (SEC[k]) n = d[k].length;
  else if (k === 'todo' && d.todo.length) n = `${d.todo.filter((x) => x.done).length}/${d.todo.length}`;
  else if (k === 'files') n = tripFiles(t.id).length;
  else if (k === 'money') n = d.expenses.length;
  return n ? ` <span style="opacity:.6">${n}</span>` : '';
}
function tripDays(d) {
  if (!d.start) return [];
  const end = d.end && d.end >= d.start ? d.end : d.start;
  const n = Math.min(daysBetween(d.start, end), 120);
  return Array.from({ length: n + 1 }, (_, i) => addDays(d.start, i));
}
function linkify(s) {
  return esc(s).replace(/https?:\/\/[^\s<]+/g, (u) => `<a href="${u}" target="_blank" rel="noopener" onclick="event.stopPropagation()">${u.length > 40 ? u.slice(0, 38) + '…' : u}</a>`);
}
const sortItems = (list) => [...list].sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999') || (a.time || '99').localeCompare(b.time || '99'));

function itemCard(t, sec, x) {
  const [, icon] = typeInfo(sec, x.type);
  const when = [];
  if (x.date) when.push(fmtDay(x.date) + (x.time ? ' ' + x.time : ''));
  if (x.endDate || x.endTime) when.push((sec === 'housing' ? 'until ' : '→ ') + (x.endDate ? fmtDay(x.endDate) : '') + (x.endTime ? ' ' + x.endTime : ''));
  const route = sec === 'transport' && (x.from || x.to) ? `${x.from || '…'} → ${x.to || '…'}` : '';
  return `<div class="row" data-act="edit-item" data-id="${t.id}" data-sec="${sec}" data-item="${x.id}" role="button" tabindex="0">
    <span class="lead">${icon}</span><div class="grow">
    <div class="title"><b>${esc(x.title || route || typeInfo(sec, x.type)[2])}</b></div>
    ${route && x.title ? `<div class="meta">${esc(route)}</div>` : ''}
    ${when.length ? `<div class="meta">${esc(when.join('  '))}</div>` : ''}
    ${x.place ? `<div class="meta">📍 ${esc(x.place)}</div>` : ''}
    ${x.details ? `<div class="meta">${linkify(x.details)}</div>` : ''}
    ${x.conf ? `<div class="conf"><code>${esc(x.conf)}</code><button class="copy-btn" data-act="copy" data-text="${esc(x.conf)}">Copy</button></div>` : ''}
    ${x.link ? `<div class="meta"><a href="${esc(x.link)}" target="_blank" rel="noopener" onclick="event.stopPropagation()">Open link ↗</a></div>` : ''}
    </div></div>`;
}
function tabSection(t, sec) {
  const list = sortItems(t.data[sec]);
  const dated = list.filter((x) => x.date), undated = list.filter((x) => !x.date);
  const add = `<button class="row add" data-act="add-item" data-id="${t.id}" data-sec="${sec}">＋ ${esc(SEC[sec].add)}</button>`;
  if (!list.length) return `<div class="group" style="margin-top:12px">${add}</div><p class="hint">${esc(SEC[sec].empty)}</p>`;
  return `${dated.length ? `<div class="group" style="margin-top:12px">${dated.map((x) => itemCard(t, sec, x)).join('')}</div>` : ''}
    ${undated.length ? `<h2 class="section">${dated.length ? 'No date yet' : SEC[sec].label}</h2><div class="group">${undated.map((x) => itemCard(t, sec, x)).join('')}</div>` : ''}
    <div class="group" style="margin-top:12px">${add}</div>`;
}

// Days: everything with a date, day by day (read-only overview; tap to edit)
function tabDays(t) {
  const d = t.data, today = todayISO();
  const entries = [];
  for (const sec of SEC_KEYS) for (const x of d[sec]) {
    const [, icon] = typeInfo(sec, x.type);
    if (x.date) entries.push({ date: x.date, time: x.time, sec, x, icon, label: (sec === 'housing' ? 'Check in · ' : '') + (x.title || (x.from || x.to ? `${x.from} → ${x.to}` : SEC[sec].label)) });
    if (x.endDate && x.endDate !== x.date && (sec === 'housing' || sec === 'transport')) entries.push({ date: x.endDate, time: x.endTime, sec, x, icon, label: (sec === 'housing' ? 'Check out · ' : 'Arrive · ') + (x.title || SEC[sec].label) });
  }
  const days = [...new Set([...tripDays(d), ...entries.map((e) => e.date)])].sort();
  if (!days.length) return `<div class="empty small">Add trip dates (Edit) or give items a date, and they appear here day by day.</div>`;
  return days.map((iso) => {
    const list = entries.filter((e) => e.date === iso).sort((a, b) => (a.time || '99').localeCompare(b.time || '99'));
    const n = d.start ? daysBetween(d.start, iso) + 1 : 0;
    return `<div class="day-h ${iso === today ? 'today' : ''}" id="day-${iso}"><span class="d">${esc(fmtDay(iso, { weekday: 'long', day: 'numeric', month: 'short' }))}</span><span class="n">${inTrip(d, iso) ? `Day ${n}` : ''}${iso === today ? ' · Today' : ''}</span></div>
      <div class="group">${list.length ? list.map((e) => `<button class="row" data-act="edit-item" data-id="${t.id}" data-sec="${e.sec}" data-item="${e.x.id}"><span class="time">${esc(e.time || '')}</span><span class="lead" style="width:26px;font-size:20px">${e.icon}</span><div class="grow"><div class="title">${esc(e.label)}</div>${e.x.conf ? `<div class="meta">Conf. ${esc(e.x.conf)}</div>` : e.x.place ? `<div class="meta">📍 ${esc(e.x.place)}</div>` : ''}</div></button>`).join('')
        : '<div class="row muted small" style="cursor:default">Nothing planned</div>'}</div>`;
  }).join('');
}

function tabTodo(t) {
  const p = t.data.todo, done = p.filter((x) => x.done).length;
  const row = (x) => `<div class="row ${x.done ? 'done' : ''}" data-act="toggle-todo" data-id="${t.id}" data-item="${x.id}" role="checkbox" aria-checked="${x.done}" tabindex="0">
      <span class="check">${x.done ? '✓' : ''}</span><div class="grow"><div class="title">${esc(x.text)}</div>${x.due ? `<div class="meta">by ${esc(fmtDay(x.due))}</div>` : ''}</div>
      <button class="edit-mini" data-act="edit-todo" data-id="${t.id}" data-item="${x.id}" aria-label="Edit">⋯</button></div>`;
  const todos = p.filter((x) => x.group === TODO_GROUP);
  const cats = [...new Set(p.filter((x) => x.group !== TODO_GROUP).map((x) => x.group || 'Other'))].sort((a, b) => (PACK_CATS.indexOf(a) + 1 || 99) - (PACK_CATS.indexOf(b) + 1 || 99));
  return `${p.length ? `<div class="sub" style="margin:8px 4px 0">${done} of ${p.length} done</div><div class="progress"><i style="width:${100 * done / p.length}%"></i></div>` : ''}
    ${todos.length ? `<h2 class="section">To do</h2><div class="group">${todos.map(row).join('')}</div>` : ''}
    ${cats.map((c) => `<h2 class="section">Packing · ${esc(c)}</h2><div class="group">${p.filter((x) => (x.group || 'Other') === c).map(row).join('')}</div>`).join('')}
    <div class="group" style="margin-top:14px"><form class="field" data-form="add-todo" data-id="${t.id}">
      <input name="text" placeholder="Add to-do or packing item…" autocomplete="off" style="text-align:left" enterkeyhint="done">
      <select name="group" aria-label="List">${[TODO_GROUP, ...PACK_CATS].map((c) => `<option value="${c}">${c === TODO_GROUP ? c : 'Pack · ' + c}</option>`).join('')}</select>
      <button class="copy-btn" type="submit">Add</button></form></div>
    <div class="toolbar"><button class="btn" data-act="use-template" data-id="${t.id}">Add packing template</button>
      ${p.length ? `<button class="btn" data-act="save-template" data-id="${t.id}">Save packing as template</button><button class="btn" data-act="untick" data-id="${t.id}">Untick all</button>` : ''}</div>`;
}

function tabNotes(t) {
  return `<textarea class="notes" id="notes" data-id="${t.id}" placeholder="Anything about this trip — addresses, ideas, contacts, tips…">${esc(t.data.notes)}</textarea>
    <p class="hint">Saved automatically as you type.${isShared(t.id) ? ' Everyone on this trip can see and edit these notes.' : ''}</p>`;
}

function tabFiles(t) {
  const files = tripFiles(t.id);
  return `<div class="toolbar"><label class="btn primary" style="display:inline-flex;align-items:center">＋ Add photo or PDF<input type="file" id="file-in" data-id="${t.id}" accept="image/*,application/pdf,.pdf,.pkpass,.doc,.docx,.txt" multiple hidden></label></div>
    ${files.length ? `<div class="files">${files.map((f) => `<button class="file-tile" data-act="open-file" data-file="${f.id}"><div class="th" data-thumb="${f.id}">${/pdf/.test(f.data.type) ? '📄' : /image/.test(f.data.type) ? '' : '📎'}</div><div class="fn">${esc(f.data.name)}</div></button>`).join('')}</div>`
    : '<div class="empty"><div class="big">🎫</div>Boarding passes, tickets, hotel vouchers, visas — snap a photo or add a PDF. They are kept on the device for offline use.</div>'}`;
}

let rates = null;
async function loadRates() {
  rates = await DB.meta('rates') || null;
  if ((rates && Date.now() - rates.fetched < 12 * 3600e3) || !navigator.onLine) return;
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
  const perCur = {}, perCat = {};
  let total = 0, unknown = false;
  ex.forEach((e) => { perCur[e.currency] = (perCur[e.currency] || 0) + (+e.amount || 0); });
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
      <span class="lead">${catName(e.cat)[1]}</span><div class="grow"><div class="title">${esc(e.text || catName(e.cat)[2])}</div><div class="meta">${esc(fmtDay(e.date))}${e.by ? ' · ' + esc(e.by) : ''}</div></div>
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
  if (tab === 'days') {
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
    if (a === 'del' && confirm(`Delete “${f.data.name}” from this trip${isShared(f.data.tripId) ? ' for everyone' : ' on all your devices'}?`)) {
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
    <div class="sheet-head"><button class="cancel" data-s="cancel">${onSave ? 'Cancel' : 'Close'}</button><span class="t">${esc(title)}</span>${onSave ? `<button class="save" data-s="save">${esc(saveLabel)}</button>` : '<span style="min-width:64px"></span>'}</div>
    <form autocomplete="off">${body}${onDelete ? `<div class="group" style="margin-top:22px"><button type="button" class="row danger" data-s="delete">${esc(deleteLabel)}</button></div>` : ''}</form></div>`;
  root.appendChild(bg); document.body.classList.add('sheet-open');
  const form = $('form', bg);
  const close = () => { bg.remove(); if (!$('#sheet-root').children.length) document.body.classList.remove('sheet-open'); };
  const vals = () => Object.fromEntries(new FormData(form).entries());
  let saving = false;
  const doSave = async () => { if (saving) return; saving = true; try { const r = await onSave(vals(), form); if (r !== false) close(); } finally { saving = false; } };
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
  const owner = !t || canManage(t.id);
  sheet({
    title: t ? 'Edit trip' : 'New trip',
    saveLabel: t ? 'Save' : 'Create',
    body: `<div class="group">${fld('Trip', inp('name', d.name, 'placeholder="e.g. Rome with family" required autofocus'))}${fld('Where', inp('destination', d.destination, 'placeholder="City, country"'))}
      ${fld('From', inp('start', d.start, 'type="date"'))}${fld('To', inp('end', d.end, 'type="date"'))}</div>
      <h2 class="section">Icon</h2><div class="chips" id="emoji-chips">${EMOJIS.map((e) => `<button type="button" class="chip ${e === d.emoji ? 'on' : ''}" data-emoji="${e}">${e}</button>`).join('')}</div><input type="hidden" name="emoji" value="${esc(d.emoji)}">`,
    onOpen(form) {
      $('#emoji-chips', form).addEventListener('click', (e) => {
        const b = e.target.closest('[data-emoji]'); if (!b) return;
        $$('.chip', form).forEach((c) => c.classList.toggle('on', c === b)); form.elements.emoji.value = b.dataset.emoji;
      });
      form.elements.start.addEventListener('change', () => { if (!form.elements.end.value || form.elements.end.value < form.elements.start.value) form.elements.end.value = form.elements.start.value; });
    },
    async onSave(v) {
      if (!v.name.trim()) { toast('Give the trip a name'); return false; }
      if (v.end && v.start && v.end < v.start) { toast('“To” is before “From”'); return false; }
      if (t) await updateTrip(t.id, (x) => Object.assign(x, { name: v.name.trim(), destination: v.destination.trim(), start: v.start, end: v.end || v.start, emoji: v.emoji }));
      else { const n = newTrip({ name: v.name.trim(), destination: v.destination.trim(), start: v.start, end: v.end || v.start, emoji: v.emoji }); await saveDoc(n); location.hash = `#/trip/${n.id}`; }
      render();
    },
    onDelete: !t ? null : owner
      ? async () => { await deleteTrip(t.id); location.hash = '#/'; toast('Trip deleted'); }
      : async () => { try { await Sync.removeMember(t.id, Sync.state.userId); location.hash = '#/'; toast('You left the trip'); } catch (e) { toast(e.message, 4000); } },
    deleteLabel: owner ? (t && isShared(t.id) ? 'Delete trip for everyone' : 'Delete trip') : 'Leave this trip',
  });
}

// One form for Transportation, Housing, Activities and Food
function itemForm(tripId, sec, item, prefill) {
  const S = SEC[sec], t = getTrip(tripId);
  const x = item || Object.assign({ type: S.types ? S.types[0][0] : '', title: '', from: '', to: '', date: defaultDate(t.data) || '', time: '', endDate: '', endTime: '', place: '', conf: '', link: '', details: '' }, prefill || {});
  if (!item && sec === 'housing' && !prefill?.date && t.data.start) { x.date = t.data.start; x.endDate = t.data.end || ''; }
  const fieldHTML = ([k, label, kind]) => {
    if (kind === 'textarea') return fld(label, `<textarea name="${k}" rows="3" placeholder="${sec === 'transport' ? 'Baggage, seat, phone number…' : 'Anything useful'}">${esc(x[k])}</textarea>`, 'stack');
    if (kind === 'date' || kind === 'time') return fld(label, inp(k, x[k], `type="${kind}"`));
    if (kind === 'url') return fld(label, inp(k, x[k], 'type="url" placeholder="https://"'));
    const extra = k === 'conf' ? ' autocapitalize="characters" style="font-family:ui-monospace,Menlo,monospace"' : k === 'title' ? ' autofocus' : '';
    return fld(label, inp(k, x[k], `placeholder="${esc(kind)}"${extra}`));
  };
  sheet({
    title: (item ? 'Edit · ' : 'New · ') + S.label,
    body: `${S.types ? `<div class="chips" id="types">${S.types.map(([k, i, l]) => `<button type="button" class="chip ${k === x.type ? 'on' : ''}" data-type="${k}">${i} ${l}</button>`).join('')}</div><input type="hidden" name="type" value="${esc(x.type)}">` : ''}
      <div class="group">${S.fields.map(fieldHTML).join('')}</div>
      ${!item ? `<p class="hint">Paid already? Add the cost under Money.</p>` : ''}`,
    onOpen(form) {
      $('#types', form)?.addEventListener('click', (e) => {
        const c = e.target.closest('[data-type]'); if (!c) return;
        $$('#types .chip', form).forEach((y) => y.classList.toggle('on', y === c)); form.elements.type.value = c.dataset.type;
      });
      const dEl = form.elements.date, eEl = form.elements.endDate;
      if (dEl && eEl) dEl.addEventListener('change', () => { if (eEl.value && eEl.value < dEl.value) eEl.value = dEl.value; });
    },
    async onSave(v) {
      if (!Object.entries(v).some(([k, val]) => k !== 'type' && String(val).trim())) { toast('Nothing to save yet'); return false; }
      const it = { id: item?.id || uid() };
      if (S.types) it.type = v.type;
      for (const [k] of S.fields) it[k] = String(v[k] ?? '').trim();
      if (sec === 'transport' && !it.title && !it.from && !it.to && !it.conf) { toast('Add a title, a route or a confirmation number'); return false; }
      await updateTrip(tripId, (d) => {
        if (item) d[sec] = d[sec].map((y) => y.id === item.id ? { ...y, ...it } : y); else d[sec].push(it);
      });
      if (location.hash.split('/')[3] !== 'days') location.hash = `#/trip/${tripId}/${sec}`;
      render();
    },
    onDelete: item ? async () => { await updateTrip(tripId, (d) => { d[sec] = d[sec].filter((y) => y.id !== item.id); }); render(); } : null,
  });
}

function todoForm(tripId, item) {
  sheet({
    title: 'Edit item',
    body: `<div class="group">${fld('Item', inp('text', item.text, 'autofocus'))}${fld('List', sel('group', [[TODO_GROUP, TODO_GROUP], ...PACK_CATS.map((c) => [c, 'Packing · ' + c])], item.group || TODO_GROUP))}
      ${fld('Due', inp('due', item.due || '', 'type="date"'))}</div>`,
    async onSave(v) { if (!v.text.trim()) return false; await updateTrip(tripId, (d) => { d.todo = d.todo.map((x) => x.id === item.id ? { ...x, text: v.text.trim(), group: v.group, due: v.due } : x); }); render(); },
    onDelete: async () => { await updateTrip(tripId, (d) => { d.todo = d.todo.filter((x) => x.id !== item.id); }); render(); },
  });
}

function expenseForm(tripId, item, prefill) {
  const t = getTrip(tripId);
  const lastCur = t.data.expenses.length ? t.data.expenses[t.data.expenses.length - 1].currency : settings.home;
  const e = item || Object.assign({ amount: '', currency: lastCur, cat: 'food', date: defaultDate(t.data) || t.data.start || todayISO(), text: '' }, prefill || {});
  const curs = [...new Set([e.currency, settings.home, ...CURRENCIES])];
  sheet({
    title: item ? 'Edit expense' : 'New expense',
    body: `<div class="group">${fld('Amount', inp('amount', e.amount, 'type="number" inputmode="decimal" step="0.01" min="0" placeholder="0.00" autofocus required'))}
      ${fld('Currency', sel('currency', curs.map((c) => [c, c]), e.currency))}
      ${fld('Category', sel('cat', EXP_CATS.map(([k, i, l]) => [k, `${i} ${l}`]), e.cat))}
      ${fld('Date', inp('date', e.date, 'type="date"'))}${fld('Note', inp('text', e.text, 'placeholder="e.g. Taxi to hotel"'))}</div>
      ${item?.by ? `<p class="hint">Added by ${esc(item.by)}</p>` : ''}`,
    async onSave(v) {
      const amt = parseFloat(String(v.amount).replace(',', '.'));
      if (!(amt >= 0)) { toast('Enter an amount'); return false; }
      await updateTrip(tripId, (d) => {
        const it = { id: item?.id || uid(), amount: amt, currency: v.currency, cat: v.cat, date: v.date, text: v.text.trim(), by: item?.by || myName() };
        if (item) d.expenses = d.expenses.map((x) => x.id === item.id ? it : x); else d.expenses.push(it);
      });
      render();
    },
    onDelete: item ? async () => { await updateTrip(tripId, (d) => { d.expenses = d.expenses.filter((x) => x.id !== item.id); }); render(); } : null,
  });
}
const myName = () => (Sync.state.userId && isAnyShared() ? (Sync.state.name || (Sync.state.email || '').split('@')[0]) : '');
const isAnyShared = () => trips().some((t) => isShared(t.id));

function templatePicker(tripId) {
  const list = templates();
  sheet({
    title: 'Packing templates',
    body: list.length ? `<div class="group">${list.map((tp) => `<button type="button" class="row" data-tpl="${tp.id}"><div class="grow"><div class="title">${esc(tp.data.name)}</div><div class="meta">${tp.data.items.length} items</div></div><span class="chev"></span></button>`).join('')}</div><p class="hint">Items already on the list are skipped.</p>`
      : '<div class="empty">No templates yet. Build a packing list, then tap “Save packing as template”.</div>',
    onOpen(form, close) {
      form.addEventListener('click', async (e) => {
        const b = e.target.closest('[data-tpl]'); if (!b) return;
        const tp = store.docs.get(b.dataset.tpl);
        let added = 0;
        await updateTrip(tripId, (d) => {
          const have = new Set(d.todo.map((x) => x.text.toLowerCase()));
          tp.data.items.forEach((it) => { if (!have.has(it.text.toLowerCase())) { d.todo.push({ id: uid(), text: it.text, group: it.cat || 'Other', done: false }); added++; } });
        });
        close(); render(); toast(`${added} item${added === 1 ? '' : 's'} added`);
      });
    },
  });
}
function saveTemplate(tripId) {
  const t = getTrip(tripId);
  const items = t.data.todo.filter((x) => x.group !== TODO_GROUP);
  if (!items.length) return toast('Add packing items first (choose a “Pack ·” list)');
  sheet({
    title: 'Save as template',
    body: `<div class="group">${fld('Name', inp('name', '', 'placeholder="e.g. Beach week, Conference" autofocus required'))}</div><p class="hint">Saves the ${items.length} packing items (not their ticks, not the to-dos) for future trips.</p>`,
    async onSave(v) {
      if (!v.name.trim()) return false;
      await saveDoc({ id: uid(), kind: 'template', deleted: false, data: { name: v.name.trim(), items: items.map((x) => ({ id: uid(), text: x.text, cat: x.group })) } });
      toast('Template saved');
    },
  });
}

// ---------------------------------------------------------------- quick add
const QA_KINDS = [['transport', '🚆 Transport'], ['housing', '🏨 Housing'], ['activities', '🎟 Activity'], ['food', '🍽 Food'], ['todo', '✅ To-do'], ['expense', '💵 Expense'], ['note', '📝 Note']];
function quickAdd() {
  const all = trips().sort((a, b) => (a.data.start || '9').localeCompare(b.data.start || '9'));
  if (!all.length) return tripForm(null);
  const r = route();
  const tripId = r.view === 'trip' ? r.id : defaultTripId();
  const fromTab = { transport: 'transport', housing: 'housing', activities: 'activities', food: 'food', todo: 'todo', money: 'expense', notes: 'note' }[r.tab];
  let kind = fromTab || 'note', manual = false;
  sheet({
    title: 'Quick add',
    saveLabel: 'Add',
    body: `<textarea class="qa-input" name="text" placeholder="Type anything…  e.g.\n“Flight MS777 conf XK7Q2P 3 June 10:15”\n“Dinner at Roscioli 8pm”   “Taxi 250 EGP”\n“pack sunscreen”   “renew passport”" autofocus></textarea>
      <div class="chips" id="qa-kinds">${QA_KINDS.map(([k, l]) => `<button type="button" class="chip" data-kind="${k}">${l}</button>`).join('')}</div>
      <div class="group">${fld('Trip', sel('trip', all.map((t) => [t.id, `${t.data.emoji || ''} ${t.data.name}`]), tripId))}</div>
      <p class="hint">The section is guessed as you type — tap another to change it.</p>
      <div class="group" style="margin-top:14px"><button type="button" class="row add" data-new-trip>＋ New trip instead</button></div>`,
    onOpen(form, close) {
      const paint = () => $$('#qa-kinds .chip', form).forEach((c) => c.classList.toggle('on', c.dataset.kind === kind));
      paint();
      const ta = form.elements.text;
      ta.addEventListener('input', () => { if (!manual) { const g = Parse.guess(ta.value); kind = g !== 'note' ? g : fromTab === 'expense' && bareAmount(ta.value) == null ? 'note' : fromTab || 'note'; paint(); } });
      $('#qa-kinds', form).addEventListener('click', (e) => { const c = e.target.closest('[data-kind]'); if (!c) return; kind = c.dataset.kind; manual = true; paint(); });
      $('[data-new-trip]', form).addEventListener('click', () => { close(); tripForm(null); });
      ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) form.requestSubmit(); });
    },
    async onSave(v) {
      const text = v.text.trim(); if (!text) return false;
      const id = v.trip, d = getTrip(id).data;
      const date = Parse.dates(text)[0]?.iso || '';
      if (SEC[kind]) {
        // Open the full form pre-filled, so dates and confirmation numbers can be checked.
        const b = Parse.booking(text);
        const pre = { title: b.title, conf: b.conf, date: b.date || defaultDate(d), time: b.time, link: b.link };
        if (kind === 'transport') Object.assign(pre, { type: SEC.transport.types.some((x) => x[0] === b.type) ? b.type : 'other', ...Parse.fromTo(text) });
        if (kind === 'housing') pre.type = /airbnb|apartment|flat/i.test(text) ? 'apartment' : 'hotel';
        location.hash = `#/trip/${id}/${kind}`;
        setTimeout(() => itemForm(id, kind, null, pre), 250);
        return;
      }
      if (kind === 'expense') {
        const lastCur = d.expenses.length ? d.expenses[d.expenses.length - 1].currency : settings.home;
        const m = Parse.money(text) || (bareAmount(text) != null ? { amount: bareAmount(text), currency: lastCur } : null);
        const note = text.replace(/(E£|\$|€|£|¥)\s?\d[\d,]*(\.\d+)?|\d[\d,]*(\.\d+)?\s?([A-Za-z]{3}|LE|€|\$|£)\b|(?:^|\s)\d+(?:[.,]\d{1,2})?(?=\s|$)/, ' ').replace(/\s+/g, ' ').trim();
        location.hash = `#/trip/${id}/money`;
        if (!m) { setTimeout(() => expenseForm(id, null, { text }), 250); return; }
        await updateTrip(id, (x) => x.expenses.push({ id: uid(), amount: m.amount, currency: m.currency || settings.home, cat: guessCat(text), date: date || defaultDate(d) || d.start || todayISO(), text: note, by: myName() }));
      } else if (kind === 'todo') {
        const items = text.split(/\n|,(?![^(]*\))/).map((s) => s.trim()).filter(Boolean);
        await updateTrip(id, (x) => items.forEach((it) => {
          const pack = /^(pack|bring)\b/i.test(it) || /^(pack|bring)\b/i.test(text);
          const clean = it.replace(/^(pack|bring|to ?do:?|don'?t forget( to( bring)?)?)\s+/i, '');
          x.todo.push({ id: uid(), text: clean.charAt(0).toUpperCase() + clean.slice(1), group: pack ? guessPackCat(clean) : TODO_GROUP, done: false });
        }));
        location.hash = `#/trip/${id}/todo`;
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
  if (/taxi|uber|careem|bus|metro|train|fuel|gas|parking|toll|flight|ferry/.test(t)) return 'transport';
  if (/hotel|airbnb|hostel|room/.test(t)) return 'lodging';
  if (/lunch|dinner|breakfast|coffee|cafe|restaurant|food|drink|water|snack|gelato/.test(t)) return 'food';
  if (/museum|tour|ticket|entry|show|park/.test(t)) return 'activities';
  if (/shop|gift|souvenir|clothes|mall/.test(t)) return 'shopping';
  return 'other';
}
function guessPackCat(t) {
  t = t.toLowerCase();
  if (/passport|visa|ticket|card|cash|insurance|license|\bid\b/.test(t)) return 'Documents';
  if (/charger|cable|adapter|phone|laptop|ipad|headphone|camera|power bank|kindle/.test(t)) return 'Electronics';
  if (/tooth|shampoo|soap|deodorant|razor|cream|sunscreen|lotion|perfume/.test(t)) return 'Toiletries';
  if (/medic|pill|tablet|first aid|mask|plaster|inhaler/.test(t)) return 'Health';
  if (/shirt|pants|trouser|sock|underwear|jacket|coat|shoe|dress|swim|hat|scarf|sleep/.test(t)) return 'Clothes';
  return 'Other';
}

// ---------------------------------------------------------------- Apple Notes import
function importNote() {
  const all = trips();
  let draft = null, folded = null;
  sheet({
    title: 'Import from Notes',
    saveLabel: 'Import',
    body: `<p class="hint" style="margin:0 4px 8px">In Apple Notes open the trip note, select all and copy, then paste it here. Nothing leaves this device.</p>
      <textarea class="qa-input" name="text" style="min-height:200px" placeholder="Paste a note…" autofocus></textarea>
      <div class="group" style="margin-top:12px">${fld('Into', sel('target', [['new', 'A new trip'], ...all.map((t) => [t.id, t.data.name])], 'new'))}</div>
      <h2 class="section">What I found</h2><div class="preview-box" id="imp-prev"><span class="muted">Paste a note to see a preview.</span></div>
      <p class="hint">The full original text is always kept in the trip’s Notes, so nothing is lost if a line lands in the wrong section.</p>`,
    onOpen(form) {
      form.elements.text.addEventListener('input', () => {
        const txt = form.elements.text.value;
        draft = txt.trim() ? Parse.note(txt) : null;
        const p = $('#imp-prev', form);
        if (!draft) { p.innerHTML = '<span class="muted">Paste a note to see a preview.</span>'; folded = null; return; }
        folded = {
          bookings: draft.bookings.map((x) => ({ id: uid(), ...x })),
          plan: draft.plan.map((x) => ({ id: uid(), ...x })),
          packing: draft.packing.map((x) => ({ id: uid(), ...x, cat: x.cat || guessPackCat(x.text) })),
        };
        migrateTrip(folded);
        const li = (arr, f) => arr.length ? `<ul>${arr.slice(0, 5).map((x) => `<li>${esc(f(x))}</li>`).join('')}${arr.length > 5 ? `<li class="muted">…and ${arr.length - 5} more</li>` : ''}</ul>` : '';
        const it = (x) => (x.date ? fmtDay(x.date) + ' — ' : '') + x.title + (x.conf ? ` [${x.conf}]` : '');
        p.innerHTML = `<b>${esc(draft.name)}</b><br><span class="muted">${esc(fmtRange(draft.start, draft.end))}</span><br><br>
          ${SEC_KEYS.map((k) => folded[k].length ? `${SEC[k].icon} ${SEC[k].label}: ${folded[k].length}${li(folded[k], it)}` : '').join('')}
          ${folded.todo.length ? `✅ To-do / packing: ${folded.todo.length}${li(folded.todo, (x) => x.text)}` : ''}
          ${draft.expenses.length ? `💵 ${draft.expenses.length} expenses<br>` : ''}📝 Full text → Notes`;
      });
    },
    async onSave(v) {
      if (!draft || !folded) return false;
      const expenses = draft.expenses.map((x) => ({ id: uid(), cat: guessCat(x.text), ...x }));
      const text = v.text.trim();
      let id = v.target;
      if (id === 'new') {
        const n = newTrip({ name: draft.name, start: draft.start, end: draft.end || draft.start, transport: folded.transport, housing: folded.housing, activities: folded.activities, food: folded.food, todo: folded.todo, expenses, notes: text });
        await saveDoc(n); id = n.id;
      } else {
        await updateTrip(id, (d) => {
          for (const k of [...SEC_KEYS, 'todo']) d[k].push(...folded[k]);
          d.expenses.push(...expenses);
          d.notes = (d.notes ? d.notes + '\n\n— Imported from Notes —\n' : '') + text;
          if (!d.start && draft.start) { d.start = draft.start; d.end = draft.end || draft.start; }
        });
      }
      location.hash = `#/trip/${id}/days`; render(); toast('Imported — check each section');
    },
  });
}

// ---------------------------------------------------------------- trip as text
function tripText(t) {
  const d = t.data, L = [];
  L.push(`${d.emoji || ''} ${d.name}`.trim());
  if (d.destination) L.push(d.destination);
  L.push(fmtRange(d.start, d.end), '');
  for (const sec of SEC_KEYS) {
    if (!d[sec].length) continue;
    L.push(SEC[sec].label.toUpperCase());
    sortItems(d[sec]).forEach((x) => L.push(`${typeInfo(sec, x.type)[1]} ${x.title || `${x.from} → ${x.to}`}${x.date ? ' — ' + fmtDay(x.date) + (x.time ? ' ' + x.time : '') : ''}${x.place ? ' — ' + x.place : ''}${x.conf ? ' — Conf. ' + x.conf : ''}`));
    L.push('');
  }
  const open = d.todo.filter((x) => !x.done);
  if (open.length) { L.push('TO DO'); open.forEach((x) => L.push('☐ ' + x.text)); L.push(''); }
  if (d.notes) L.push('NOTES', d.notes);
  return L.join('\n');
}
async function shareTripText(id) {
  const text = tripText(getTrip(id));
  if (navigator.share) { try { await navigator.share({ title: getTrip(id).data.name, text }); return; } catch (e) { if (e.name === 'AbortError') return; } }
  copy(text, 'trip as text');
}

// ---------------------------------------------------------------- sharing: people on a trip
function peopleSheet(tripId) {
  const t = getTrip(tripId);
  const s = Sync.state;
  if (s.status === 'off' || !s.userId) {
    return sheet({
      title: 'Share trip',
      body: `<div class="preview-box">To let family and friends see and edit <b>${esc(t.data.name)}</b>, first turn on sync in Settings (one time).</div>
        <div class="toolbar"><button type="button" class="btn primary" data-go-settings>Open Settings</button><button type="button" class="btn" data-text>Send as text instead</button></div>`,
      onOpen(form, close) {
        $('[data-go-settings]', form).addEventListener('click', () => { close(); location.hash = '#/settings'; });
        $('[data-text]', form).addEventListener('click', () => shareTripText(tripId));
      },
    });
  }
  const people = Sync.membersOf(tripId);
  const role = myRole(tripId);
  const owner = role !== 'editor';
  const who = (m) => m.name || (m.email ? m.email.split('@')[0] : 'Guest');
  sheet({
    title: 'People on this trip',
    body: `<div class="group">${people.length ? people.map((m) => `<div class="row"><span class="lead">${m.role === 'owner' ? '👑' : '👤'}</span><div class="grow"><div class="title">${esc(who(m))}${m.user_id === s.userId ? ' <span class="muted">(you)</span>' : ''}</div><div class="meta">${m.role === 'owner' ? 'Owner' : 'Can view and edit'}</div></div>
        ${owner && m.role !== 'owner' ? `<button type="button" class="copy-btn" style="color:var(--red)" data-remove="${m.user_id}" data-name="${esc(who(m))}">Remove</button>` : ''}</div>`).join('')
        : `<div class="row muted small" style="cursor:default">Only you, so far.</div>`}</div>
      ${owner ? `<div class="toolbar"><button type="button" class="btn primary block" data-invite>＋ Invite family or friends</button></div>
        <p class="hint">You get a link to send by WhatsApp, Messages or email. Whoever opens it types their name and can then see and edit this trip on their phone — no password needed. Links work for 30 days.</p>
        <div id="invite-out"></div>
        ${people.length > 1 ? '<div class="toolbar"><button type="button" class="btn danger" data-cancel-links>Cancel all invite links</button></div>' : ''}`
        : `<p class="hint">${esc(who(people.find((m) => m.role === 'owner') || {}))} owns this trip. Ask them to invite more people.</p>`}
      <div class="group" style="margin-top:18px"><button type="button" class="row center" data-text>Send trip as text (read-only)</button>
        ${!owner ? '<button type="button" class="row danger" data-leave>Leave this trip</button>' : ''}</div>`,
    onOpen(form, close) {
      $('[data-text]', form).addEventListener('click', () => shareTripText(tripId));
      $('[data-invite]', form)?.addEventListener('click', async (e) => {
        const btn = e.currentTarget; btn.disabled = true; btn.textContent = 'Creating link…';
        try {
          const token = await Sync.createInvite(tripId);
          const c = Sync.cfg();
          const link = `${appURL()}#join=${b64url(JSON.stringify({ u: c.url, k: c.key, t: token, n: t.data.name }))}`;
          const msg = `Join my trip “${t.data.name}” on Trips — open this link, type your name, and you can see and add to the plan:`;
          $('#invite-out', form).innerHTML = `<div class="group" style="padding:12px 16px;word-break:break-all;font:12px ui-monospace,Menlo,monospace">${esc(link)}</div>
            <div class="toolbar"><button type="button" class="btn primary" data-share-link>Send link…</button><button type="button" class="btn" data-copy-link>Copy link</button></div>`;
          $('[data-copy-link]', form).addEventListener('click', () => copy(msg + '\n' + link, 'invite link'));
          $('[data-share-link]', form).addEventListener('click', async () => { if (navigator.share) { try { await navigator.share({ title: t.data.name, text: msg, url: link }); } catch {} } else copy(msg + '\n' + link, 'invite link'); });
          btn.textContent = '＋ New invite link';
        } catch (err) { toast(err.message, 4500); btn.textContent = '＋ Invite family or friends'; }
        btn.disabled = false;
      });
      $('[data-cancel-links]', form)?.addEventListener('click', async () => {
        if (!confirm('Cancel every invite link for this trip? People already on the trip stay.')) return;
        try { await Sync.cancelInvites(tripId); toast('Invite links cancelled'); } catch (err) { toast(err.message, 4000); }
      });
      form.addEventListener('click', async (e) => {
        const b = e.target.closest('[data-remove]'); if (!b) return;
        if (!confirm(`Remove ${b.dataset.name} from this trip? They will no longer see it.`)) return;
        try { await Sync.removeMember(tripId, b.dataset.remove); close(); peopleSheet(tripId); toast('Removed'); } catch (err) { toast(err.message, 4000); }
      });
      $('[data-leave]', form)?.addEventListener('click', async () => {
        if (!confirm('Leave this trip? It will disappear from your devices.')) return;
        try { await Sync.removeMember(tripId, s.userId); close(); location.hash = '#/'; toast('You left the trip'); } catch (err) { toast(err.message, 4000); }
      });
    },
  });
  Sync.run(); // refresh the list in the background
}

// Opening an invite link: #join=<base64url {u,k,t,n}>
async function handleJoin(info) {
  const PENDING = 'travel.pendingJoin';
  localStorage.setItem(PENDING, JSON.stringify(info));
  const accept = async (name) => {
    const tripId = await Sync.acceptInvite(info.t, name);
    localStorage.removeItem(PENDING);
    await loadAll();
    location.hash = tripId && getTrip(tripId) ? `#/trip/${tripId}` : '#/';
    render(); toast(`You joined “${info.n || 'the trip'}”`);
  };
  const signedIn = !!Sync.state.userId;
  sheet({
    title: 'Join trip',
    saveLabel: 'Join',
    body: `<div class="hero" style="margin-top:4px"><div class="name">${esc(info.n || 'A trip')}</div><div class="dest">You’ve been invited to see and edit this trip.</div></div>
      <div class="group">${fld('Your name', inp('name', Sync.state.name || '', 'placeholder="e.g. Mona" autofocus autocomplete="given-name"'))}</div>
      <p class="hint">${signedIn ? 'It will be added to your trips.' : 'That’s all — no email or password. To use the trip on another phone or iPad, open the same link there.'}</p>
      ${signedIn ? '' : '<div class="group" style="margin-top:16px"><button type="button" class="row center" data-have-account>I already have a Trips account</button></div>'}
      <p class="hint" id="join-msg"></p>`,
    onOpen(form, close) {
      $('[data-have-account]', form)?.addEventListener('click', () => { close(); signInSheet(); });
    },
    async onSave(v, form) {
      const name = v.name.trim();
      if (!name) { toast('Type your name so the others know who you are'); return false; }
      try {
        if (!Sync.state.userId) await Sync.joinAsGuest(name);
        await accept(name);
      } catch (e) {
        if (/expired|cancelled/i.test(e.message)) localStorage.removeItem(PENDING);
        $('#join-msg', form).textContent = '⚠️ ' + (/anonymous/i.test(e.message) ? 'Joining by link is switched off in this Supabase project (Auth → Anonymous sign-ins).' : e.message);
        return false;
      }
    },
  });
}
async function resumePendingJoin() {
  try {
    const info = JSON.parse(localStorage.getItem('travel.pendingJoin') || 'null');
    if (info && Sync.state.userId) handleJoin(info);
  } catch {}
}

// ---------------------------------------------------------------- search
function viewSearch() {
  return `<div class="search-box"><h1 class="large" style="margin-top:0">Search</h1><input id="q" type="search" placeholder="Flights, hotels, restaurants, notes…" autocomplete="off" enterkeyhint="search"></div><div id="results"></div>`;
}
function runSearch() {
  const q = ($('#q')?.value || '').trim().toLowerCase();
  const out = $('#results'); if (!out) return;
  if (!q) { out.innerHTML = `<div class="empty small">Search every trip at once — confirmation numbers, hotel names, restaurants, notes, to-dos.</div>`; return; }
  const words = q.split(/\s+/);
  const hit = (s) => { s = String(s || '').toLowerCase(); return words.every((w) => s.includes(w)); };
  const hl = (s) => { let h = esc(s); words.forEach((w) => { if (w) h = h.replace(new RegExp(`(${esc(w).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi'), '<mark>$1</mark>'); }); return h; };
  const snip = (s) => { const i = s.toLowerCase().indexOf(words[0]); return (i > 40 ? '…' : '') + s.slice(Math.max(0, i - 40), i + 120).replace(/\n/g, ' ') + (s.length > i + 120 ? '…' : ''); };
  const res = [];
  for (const t of trips()) {
    const d = t.data, link = (tab) => `#/trip/${t.id}/${tab}`;
    if (hit(d.name + ' ' + d.destination)) res.push([link('days'), '🧳', d.name, d.destination || fmtRange(d.start, d.end)]);
    for (const sec of SEC_KEYS) d[sec].forEach((x) => {
      if (hit([x.title, x.from, x.to, x.conf, x.place, x.details].join(' '))) res.push([link(sec), typeInfo(sec, x.type)[1], x.title || `${x.from} → ${x.to}`, `${d.name} · ${SEC[sec].label}${x.conf ? ' · Conf. ' + x.conf : x.date ? ' · ' + fmtDay(x.date) : ''}`]);
    });
    d.todo.forEach((p) => { if (hit(p.text)) res.push([link('todo'), p.done ? '✅' : '⬜️', p.text, `${d.name} · ${p.group === TODO_GROUP ? 'To do' : 'Packing'}`]); });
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
  const signedIn = !!s.userId;
  const last = s.last ? new Date(s.last).toLocaleString() : 'never';
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const dot = s.status === 'ok' || s.status === 'idle' ? 'ok' : s.status === 'busy' ? 'busy' : s.status === 'err' || s.status === 'signedout' ? 'err' : '';
  return `<h1 class="large" style="margin-top:8px">Settings</h1>
  <h2 class="section">Sync & sharing</h2>
  <div class="group">
    ${c.url ? `<div class="row" style="cursor:default"><div class="grow"><div class="title"><span class="sync-dot ${dot}"></span>${signedIn ? esc(s.name || s.email || 'Guest') : 'Not signed in'}</div>
      <div class="meta">${signedIn ? (s.anon ? 'Joined by invite link (this device only)' : esc(s.email || '')) + ' · ' : ''}${s.status === 'err' ? 'Problem: ' + esc(s.message) : s.status === 'offline' ? 'Offline — will sync when back online' : 'Last synced: ' + esc(last)}</div></div></div>` : ''}
    ${signedIn ? `<button class="row center" data-act="set-name">Change my name</button><button class="row center" data-act="sync-now">Sync now</button>
        ${s.anon ? '' : '<button class="row center" data-act="setup-link">Set up my other devices…</button>'}
        <button class="row danger" data-act="sign-out">Sign out on this device</button>`
      : `<button class="row center" data-act="sync-setup">${c.url ? 'Sign in…' : 'Turn on sync…'}</button>`}
  </div>
  <p class="hint">${c.url ? 'Trips are saved on this device first and copied to your own private Supabase project whenever you are online. Shared trips update live for everyone on them.' : 'Without sync, trips stay on this device only and cannot be shared. Use Export below to move them.'}</p>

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
    <p><b>Mac</b> (Safari, macOS Sonoma or later)</p><ol class="steps"><li>Menu <b>File → Add to Dock…</b> → <b>Add</b>.</li></ol>
    <p class="small muted">The installed app keeps its own storage, separate from the Safari tab: sign in (or open your invite link) once inside it.</p>
  </div>
  <p class="hint" style="text-align:center;margin-top:20px">Trips ${APP_VERSION}</p>`;
}

function signInSheet() {
  const c = Sync.cfg() || {};
  const needCfg = !c.url;
  sheet({
    title: needCfg ? 'Turn on sync' : 'Sign in',
    saveLabel: 'Sign in',
    body: `${needCfg ? `<p class="hint" style="margin:0 4px 10px">Uses your own free Supabase project, so only you — and the people you invite — can see your trips. The Project URL and anon public key are in Supabase → Project Settings → API.</p>` : ''}
      <div class="group" ${needCfg ? '' : 'hidden'}>${fld('Project URL', inp('url', c.url || '', 'type="url" placeholder="https://xxxx.supabase.co" autocapitalize="off" spellcheck="false"'))}
      ${fld('Anon key', inp('key', c.key || '', 'placeholder="eyJ…" autocapitalize="off" spellcheck="false"'))}</div>
      <h2 class="section">Your account</h2>
      <div class="group">${fld('Email', inp('email', '', 'type="email" autocomplete="username" autocapitalize="off"'))}${fld('Password', inp('password', '', 'type="password" autocomplete="current-password"'))}
      ${fld('Your name', inp('name', '', 'placeholder="Shown to people you share with" autocomplete="given-name"'))}</div>
      <div class="toolbar"><button type="button" class="btn" data-signup>First time? Create account</button>${needCfg ? '' : '<button type="button" class="btn" data-edit-cfg>Project settings</button>'}</div>
      <p class="hint" id="sync-msg"></p>`,
    onOpen(form, close) {
      $('[data-edit-cfg]', form)?.addEventListener('click', () => { form.querySelector('.group[hidden]')?.removeAttribute('hidden'); });
      $('[data-signup]', form).addEventListener('click', async () => {
        const v = Object.fromEntries(new FormData(form).entries());
        if (!saveCfg(v)) return;
        if (v.password.length < 8) { $('#sync-msg', form).textContent = '⚠️ Choose a password of at least 8 characters.'; return; }
        try {
          const r = await Sync.signUp(v.email.trim(), v.password, v.name.trim());
          if (r === 'in') { close(); toast('Account created — syncing'); render(); resumePendingJoin(); }
          else $('#sync-msg', form).innerHTML = '📧 Check your email and tap the confirmation link, then come back here and tap <b>Sign in</b>.';
        } catch (e) { $('#sync-msg', form).textContent = '⚠️ ' + e.message; }
      });
    },
    async onSave(v, form) {
      if (!saveCfg(v)) return false;
      try {
        await Sync.signIn(v.email.trim(), v.password);
        if (v.name.trim() && v.name.trim() !== Sync.state.name) await Sync.setName(v.name.trim()).catch(() => {});
        toast('Signed in — syncing'); render(); resumePendingJoin();
      } catch (e) { $('#sync-msg', form).textContent = '⚠️ ' + e.message; return false; }
    },
  });
}
function saveCfg(v) {
  const url = (v.url || '').trim().replace(/\/+$/, ''), key = (v.key || '').trim();
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(url)) { toast('Project URL should look like https://xxxx.supabase.co'); return false; }
  if (key.length < 30) { toast('Paste the anon (public) key'); return false; }
  Sync.setCfg({ url, key });
  return true;
}
function nameSheet() {
  sheet({
    title: 'Your name',
    body: `<div class="group">${fld('Name', inp('name', Sync.state.name, 'autofocus'))}</div><p class="hint">Shown to the people on your shared trips.</p>`,
    async onSave(v) { if (!v.name.trim()) return false; try { await Sync.setName(v.name.trim()); toast('Saved'); render(); } catch (e) { toast(e.message, 4000); return false; } },
  });
}
function setupLink() {
  const c = Sync.cfg();
  const link = appURL() + '#setup=' + b64url(JSON.stringify({ url: c.url, key: c.key }));
  sheet({
    title: 'Your other devices',
    body: `<p class="hint" style="margin:0 4px 10px">Send this link to your own iPhone, iPad or Mac (AirDrop or Messages to yourself). Open it in <b>Safari</b>, add Trips to the Home Screen, then sign in with the same email and password. The link holds only the project address and its public key — not your password. To share a trip with someone else, use <b>Share</b> inside the trip instead.</p>
      <div class="group" style="padding:12px 16px;word-break:break-all;font:13px ui-monospace,Menlo,monospace">${esc(link)}</div>
      <div class="toolbar"><button type="button" class="btn primary" data-share>Send link…</button><button type="button" class="btn" data-copy>Copy</button></div>`,
    onOpen(form) {
      $('[data-copy]', form).addEventListener('click', () => copy(link, 'setup link'));
      $('[data-share]', form).addEventListener('click', async () => { if (navigator.share) { try { await navigator.share({ url: link, title: 'Trips setup' }); } catch {} } else copy(link, 'setup link'); });
    },
  });
}
function manageTemplates() {
  const list = templates();
  sheet({
    title: 'Templates',
    body: list.length ? `<div class="group">${list.map((tp) => `<div class="row"><div class="grow"><div class="title">${esc(tp.data.name)}</div><div class="meta">${esc(tp.data.items.map((i) => i.text).join(', ').slice(0, 120))}</div></div><button type="button" class="copy-btn" style="color:var(--red)" data-del-tpl="${tp.id}">Delete</button></div>`).join('')}</div>`
      : '<div class="empty">No templates. Open a trip’s To-do tab and tap “Save packing as template”.</div>',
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
  const json = JSON.stringify({ app: 'trips', version: 2, exported: new Date().toISOString(), docs, files });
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
      if (d.kind === 'trip') migrateTrip(d.data);
      await saveDoc({ id: d.id, kind: d.kind, data: d.data, deleted: false, updated_at: d.updated_at });
      n++;
    }
    toast(`Restored ${n} item${n === 1 ? '' : 's'}`); render();
  } catch (e) { toast('Could not restore: ' + e.message, 4000); }
}

// ---------------------------------------------------------------- events
document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-act]'); if (!el) return;
  const a = el.dataset.act, id = el.dataset.id, item = el.dataset.item, sec = el.dataset.sec;
  const t = id ? getTrip(id) : null;
  if (['copy', 'edit-todo'].includes(a)) e.stopPropagation();
  switch (a) {
    case 'quick-add': return quickAdd();
    case 'new-trip': return tripForm(null);
    case 'edit-trip': return tripForm(t);
    case 'people': return peopleSheet(id);
    case 'import-note': return importNote();
    case 'add-item': return itemForm(id, sec);
    case 'edit-item': if (e.target.closest('.copy-btn, a')) return; return itemForm(id, sec, t.data[sec].find((x) => x.id === item));
    case 'copy': return copy(el.dataset.text);
    case 'toggle-todo': if (e.target.closest('.edit-mini')) return; await updateTrip(id, (d) => { const p = d.todo.find((x) => x.id === item); if (p) p.done = !p.done; }); return render();
    case 'edit-todo': return todoForm(id, t.data.todo.find((x) => x.id === item));
    case 'use-template': return templatePicker(id);
    case 'save-template': return saveTemplate(id);
    case 'untick': if (confirm('Untick every item?')) { await updateTrip(id, (d) => d.todo.forEach((p) => { p.done = false; })); render(); } return;
    case 'add-expense': return expenseForm(id);
    case 'edit-expense': return expenseForm(id, t.data.expenses.find((x) => x.id === item));
    case 'open-file': return openFile(el.dataset.file);
    case 'sync-setup': return signInSheet();
    case 'set-name': return nameSheet();
    case 'sync-now': Sync.run(); return toast('Syncing…');
    case 'sign-out': if (confirm('Sign out on this device? Your trips stay in the cloud; shared trips stay shared.')) { await Sync.signOut(); render(); } return;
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
  const f = e.target.closest('[data-form=add-todo]'); if (!f) return;
  e.preventDefault();
  const text = f.elements.text.value.trim(); if (!text) return;
  const group = f.elements.group.value;
  await updateTrip(f.dataset.id, (d) => d.todo.push({ id: uid(), text, group, done: false }));
  render();
  const again = $('[data-form=add-todo] input'); if (again) { again.focus(); $('[data-form=add-todo] select').value = group; }
});
document.addEventListener('input', (e) => {
  if (e.target.id === 'q') runSearch();
  if (e.target.matches('[data-form=add-todo] input')) {
    const s = $('[data-form=add-todo] select');
    if (s && !s.dataset.touched) s.value = /^(pack|bring)\b/i.test(e.target.value) || guessPackCat(e.target.value) !== 'Other' ? guessPackCat(e.target.value.replace(/^(pack|bring)\s+/i, '')) : TODO_GROUP;
  }
});
document.addEventListener('change', (e) => {
  if (e.target.id === 'home-cur') { settings.home = e.target.value; saveSettings(); toast('Home currency: ' + settings.home); }
  if (e.target.id === 'restore-in' && e.target.files[0]) restoreBackup(e.target.files[0]);
  if (e.target.matches('[data-form=add-todo] select')) e.target.dataset.touched = '1';
});
window.addEventListener('hashchange', render);
window.addEventListener('docs-changed', async () => { await loadAll(); if (!$('.sheet-bg') && document.activeElement?.id !== 'notes' && document.activeElement?.closest?.('[data-form]') == null) render(); });
window.addEventListener('blob-ready', () => { if (route().tab === 'files' && !$('.sheet-bg')) render(); });
Sync.on(() => {
  const r = route();
  if (r.view === 'settings' && !$('.sheet-bg')) render();
  else { const b = $('#sync-badge'); if (b) b.innerHTML = syncBadge(); }
});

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
  }).catch(() => {});
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (!reloading) { reloading = true; location.reload(); } });
}

// ---------------------------------------------------------------- boot
(async function boot() {
  let join = null, setup = false;
  const m = /#(setup|join)=([^&]+)/.exec(location.hash);
  if (m) {
    try {
      const raw = (() => { try { return unb64url(m[2]); } catch { return atob(decodeURIComponent(m[2])); } })();
      const c = JSON.parse(raw);
      const url = c.url || c.u, key = c.key || c.k;
      if (url && key) Sync.setCfg({ url, key });
      if (m[1] === 'join' && c.t) join = { t: c.t, n: c.n || '' }; else setup = true;
    } catch { toast('That link looks incomplete — ask for it again.'); }
    history.replaceState(null, '', location.pathname + (setup ? '#/settings' : '#/'));
  }
  if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
  await loadAll();
  await ensureStarterTemplate();
  render();
  registerSW();
  await Sync.init();
  render();
  if (join) handleJoin(join);
  else if (setup) toast(Sync.state.userId ? 'Already signed in' : 'Sync details added — now sign in');
  else resumePendingJoin();
  loadRates();
})();
