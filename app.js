/* Trips — personal travel app. Offline-first; sync + sharing via the user's own Supabase.
   Core: helpers, data model, trip home, booking sections, lists, notes, quick add, search,
   settings, sharing. Section modules (sec-*.js) add views and actions; main.js boots. */
'use strict';
const APP_VERSION = '4.0.0';
const BUILD = 126;   // = VERSION in sw.js (test/sync-sim.js checks they match)
const VIEWS = {};    // section key → (trip) => html
const AFTER = {};    // section key → (trip, sameView) => void, after render
const ACTIONS = {};  // data-act → (el, event) => void

// ---------------------------------------------------------------- helpers
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : 'id-' + Date.now().toString(36) + Math.random().toString(36).slice(2));
const pad = (n) => String(n).padStart(2, '0');
const isoOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const todayISO = () => isoOf(new Date());
const toDate = (iso) => new Date(iso + 'T00:00:00');
const addDays = (iso, n) => { const d = toDate(iso); d.setDate(d.getDate() + n); return isoOf(d); };
const daysBetween = (a, b) => Math.round((toDate(b) - toDate(a)) / 864e5);
const fmtDay = (iso, opt = { weekday: 'short', day: 'numeric', month: 'short' }) => iso ? toDate(iso).toLocaleDateString(I18N.locale, opt) : '';
const fmtRange = (a, b) => {
  if (!a) return 'No dates yet';
  if (!b || a === b) return fmtDay(a, { day: 'numeric', month: 'short', year: 'numeric' });
  const sameY = toDate(a).getFullYear() === toDate(b).getFullYear();
  return `${fmtDay(a, { day: 'numeric', month: 'short', ...(sameY ? {} : { year: 'numeric' }) })} – ${fmtDay(b, { day: 'numeric', month: 'short', year: 'numeric' })}`;
};
const fmtMoney = (n, cur) => {
  try { return new Intl.NumberFormat(I18N.locale, { style: 'currency', currency: cur, maximumFractionDigits: 2 }).format(n); }
  catch { return `${(+n).toFixed(2)} ${cur}`; }
};
const b64url = (s) => btoa(unescape(encodeURIComponent(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64url = (s) => decodeURIComponent(escape(atob(s.replace(/-/g, '+').replace(/_/g, '/'))));
const appURL = () => location.origin + location.pathname;
const linkify = (s) => esc(s).replace(/https?:\/\/[^\s<]+/g, (u) => `<a href="${u}" target="_blank" rel="noopener" onclick="event.stopPropagation()">${u.length > 40 ? u.slice(0, 38) + '…' : u}</a>`);

function toast(msg, ms = 2200) {
  const t = $('#toast'); t.textContent = msg; t.classList.remove('act'); t.classList.add('on');
  clearTimeout(toast._t); toast._t = setTimeout(toast.hide, ms);
}
toast.hide = () => $('#toast').classList.remove('on', 'act');
// A message with something to tap, e.g. "Saved in Food · Open"
toast.link = (msg, label, fn, ms = 10000) => {
  toast(msg, ms);
  const b = document.createElement('button'); b.type = 'button'; b.textContent = label;
  b.addEventListener('click', () => { toast.hide(); fn(); });
  $('#toast').append(' ', b); $('#toast').classList.add('act');
};
async function copy(text, label) {
  let ok = false;
  try { await navigator.clipboard.writeText(text); ok = true; } catch { ok = copyFallback(text); }
  toast(ok ? 'Copied ' + (label || text) : 'Copy failed — press and hold to select');
}
// Some browsers refuse the clipboard API (no permission, or an embedded window): copy from a hidden text box instead
function copyFallback(text) {
  const back = document.activeElement, ta = document.createElement('textarea');
  ta.value = text; ta.readOnly = true;
  ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0;font-size:16px';   // 16px: no zoom on iPhone
  document.body.append(ta);
  try { ta.focus({ preventScroll: true }); ta.select(); ta.setSelectionRange(0, text.length); return document.execCommand('copy'); }
  catch { return false; }
  finally { ta.remove(); back?.focus?.({ preventScroll: true }); }
}
async function shareOrDownload(name, type, content) {
  const file = new File([content], name, { type });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

// ---------------------------------------------------------------- settings & constants
const SETTINGS_KEY = 'travel.settings';
const settings = Object.assign({ home: 'USD', lastTrip: null, units: 'C' }, (() => { try { return JSON.parse(localStorage.getItem(SETTINGS_KEY)) || {}; } catch { return {}; } })());
const saveSettings = () => localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
const CURRENCIES = ['USD', 'EUR', 'GBP', 'EGP', 'AED', 'SAR', 'QAR', 'KWD', 'BHD', 'OMR', 'JOD', 'TRY', 'CHF', 'JPY', 'CNY', 'INR', 'CAD', 'AUD', 'THB', 'MAD', 'TND', 'GEL', 'SEK', 'NOK', 'DKK', 'CZK', 'HUF', 'PLN', 'SGD', 'MYR', 'IDR', 'KRW', 'ZAR', 'MXN', 'BRL', 'HKD', 'NZD', 'TWD', 'VND', 'PHP', 'LBP', 'RON', 'ISK'];
const EXP_CATS = [['transport', '🚆', 'Transport'], ['lodging', '🏨', 'Housing'], ['activities', '🎟', 'Activities'], ['food', '🍽', 'Food'], ['shopping', '🛍', 'Shopping'], ['other', '•', 'Other']];
const EMOJIS = ['✈️', '🏖', '🏔', '🏙', '🗽', '🗼', '🏛', '🕌', '⛪', '🌴', '🎿', '🚢', '🏕', '🎓', '💼', '❤️'];
const PACK_CATS = ['Clothes', 'Toiletries', 'Electronics', 'Health', 'Documents', 'Other'];

// Booking-like sections share one model and one form.
const SEC = {
  transport: {
    label: 'Transportation', icon: '🚆', add: 'Add flight, taxi, ferry, train…', color: '#0A84FF',
    empty: 'Flights, taxis, ferries, trains, car rentals — with confirmation numbers to copy at the desk.',
    types: [['flight', '✈️', 'Flight'], ['taxi', '🚕', 'Taxi / transfer'], ['train', '🚆', 'Train'], ['ferry', '⛴', 'Ferry'], ['bus', '🚌', 'Bus'], ['other', '🧭', 'Other']],
    fields: [['title', 'Title', 'e.g. MS777 or Taxi to hotel'], ['from', 'From', 'City, airport, station'], ['to', 'To', 'City, airport, station'],
      ['date', 'Departs', 'date'], ['time', 'Time', 'time'], ['endDate', 'Arrives', 'date'], ['endTime', 'Time', 'time'],
      ['conf', 'Confirmation', 'Booking / PNR code'], ['place', 'Seat / terminal', 'Optional'], ['gate', 'Gate', 'Optional'], ['price', 'Price', 'money'], ['link', 'Link', 'url'], ['details', 'Details', 'textarea']],
  },
  car: {
    label: 'Car rental & parking', icon: '🚗', add: 'Add car rental or parking booking', color: '#30B0C7',
    empty: 'Rental cars (pick-up, drop-off, insurance, fuel) and parking — booked car parks, or “I parked here” to find the car again.',
    types: [['rental', '🚗', 'Car rental'], ['parking', '🅿️', 'Parking']],
    fieldsByType: {
      rental: [['title', 'Company', 'e.g. Hertz'], ['conf', 'Confirmation', 'Booking number'], ['place', 'Pick-up at', 'Address or airport desk'], ['date', 'Pick-up', 'date'], ['time', 'Time', 'time'],
        ['dropPlace', 'Drop-off at', 'Leave blank if the same'], ['endDate', 'Drop-off', 'date'], ['endTime', 'Time', 'time'], ['car', 'Car', 'e.g. VW Golf or similar'],
        ['insurance', 'Insurance', 'Cover and excess, e.g. CDW, €1,200 excess'], ['fuel', 'Fuel policy', 'e.g. Full to full'], ['mileage', 'Mileage', 'e.g. Unlimited'],
        ['phone', 'Phone', 'tel'], ['price', 'Price', 'money'], ['link', 'Link', 'url'], ['details', 'Details', 'textarea']],
      parking: [['title', 'Car park', 'e.g. Airport P3, or Parked car'], ['place', 'Address', 'Street, city'], ['date', 'From', 'date'], ['time', 'Time', 'time'],
        ['endDate', 'Until', 'date'], ['endTime', 'Time', 'time'], ['spot', 'Level / bay', 'e.g. Level 2, bay 41'], ['paidUntil', 'Paid until', 'datetime-local'],
        ['conf', 'Confirmation', 'Optional'], ['price', 'Price', 'money'], ['details', 'Notes', 'textarea']],
    },
  },
  housing: {
    label: 'Housing', icon: '🏨', add: 'Add hotel or place to stay', color: '#AF52DE',
    empty: 'Hotels, apartments, staying with family — address, check-in and check-out.',
    types: [['hotel', '🏨', 'Hotel'], ['apartment', '🏠', 'Apartment'], ['family', '👪', 'Family / friends'], ['other', '🛏', 'Other']],
    fields: [['title', 'Name', 'e.g. Hotel Artemide'], ['place', 'Address', 'Street, city — or paste a Maps link'], ['date', 'Check-in', 'date'], ['time', 'Time', 'time'],
      ['endDate', 'Check-out', 'date'], ['endTime', 'Time', 'time'], ['conf', 'Confirmation', 'Booking number'], ['price', 'Price', 'money'], ['link', 'Link', 'url'], ['details', 'Details', 'textarea']],
  },
  activities: {
    label: 'Activities', icon: '🎟', add: 'Add activity, tour or sight', color: '#FF9500',
    empty: 'Sights, tours, museums, shows — with date, time and tickets.',
    fields: [['title', 'What', 'e.g. Colosseum tour'], ['date', 'Date', 'date'], ['time', 'Time', 'time'], ['place', 'Where', 'Address, or paste a Maps link'],
      ['conf', 'Ticket / booking #', 'Optional'], ['price', 'Price', 'money'], ['link', 'Link', 'url'], ['details', 'Details', 'textarea']],
  },
  food: {
    label: 'Food', icon: '🍽', add: 'Add restaurant or café', color: '#FF3B30',
    empty: 'Restaurants, cafés and reservations — or places you want to try.',
    fields: [['title', 'Place', 'e.g. Da Enzo'], ['date', 'Date', 'date'], ['time', 'Time', 'time'], ['place', 'Address', 'Optional, or paste a Maps link'],
      ['conf', 'Reservation #', 'Optional'], ['link', 'Link', 'url'], ['details', 'Notes', 'textarea']],
  },
};
const SEC_KEYS = ['transport', 'car', 'housing', 'activities', 'food'];
const fieldsOf = (sec, type) => SEC[sec].fieldsByType ? SEC[sec].fieldsByType[type] || Object.values(SEC[sec].fieldsByType)[0] : SEC[sec].fields;
const SECTIONS = [
  ['itinerary', 'Itinerary', '🗓'], ['suggest', 'Suggestions', '💡'], ['transport', 'Transportation', '🚆'], ['car', 'Car rental & parking', '🚗'], ['flights', 'Flight tracking', '🛫'], ['housing', 'Housing', '🏨'],
  ['activities', 'Activities', '🎟'], ['food', 'Food', '🍽'], ['map', 'Map', '🗺'], ['weather', 'Weather', '⛅️'],
  ['todo', 'To-do list', '✅'], ['packing', 'Packing list', '🧳'], ['shopping', 'Shopping list', '🛍'], ['notes', 'Notes', '📝'], ['tips', 'Local tips & phrases', '💬'],
  ['documents', 'Documents', '🛂'], ['health', 'Health & insurance', '🩺'], ['expenses', 'Expenses', '💵'], ['currency', 'Currency', '💱'],
  ['calendar', 'Calendar', '📅'],
];
const GROUPS = [
  ['go', 'Getting around and staying', ['itinerary', 'suggest', 'transport', 'car', 'flights', 'housing', 'activities', 'food', 'map', 'weather']],
  ['lists', 'Lists', ['todo', 'packing', 'shopping', 'notes', 'tips']],
  ['papers', 'Paperwork and money', ['documents', 'health', 'expenses', 'currency']],
];
const secName = (k) => (SECTIONS.find((s) => s[0] === k) || [k, k])[1];
const typeInfo = (sec, type) => { const s = SEC[sec]; return (s.types || []).find((x) => x[0] === type) || [type, s.icon, s.label]; };

// ---------------------------------------------------------------- store
const store = { docs: new Map() };
const trips = () => [...store.docs.values()].filter((d) => d.kind === 'trip' && !d.deleted);
const templates = (type = 'packing') => [...store.docs.values()].filter((d) => d.kind === 'template' && !d.deleted && (d.data.type || 'packing') === type && (d.data.type !== 'prefs')).sort((a, b) => a.data.name.localeCompare(b.data.name));
const tripFiles = (tripId) => [...store.docs.values()].filter((d) => d.kind === 'file' && !d.deleted && d.data.tripId === tripId).sort((a, b) => (a.data.added || 0) - (b.data.added || 0));
const tripItems = (tripId, section) => [...store.docs.values()].filter((d) => d.kind === 'item' && !d.deleted && d.data.tripId === tripId && d.data.section === section).sort((a, b) => (a.data.added || 0) - (b.data.added || 0));
const getTrip = (id) => { const d = store.docs.get(id); return d && d.kind === 'trip' && !d.deleted ? d : null; };
const isMineDoc = (d) => !d.user_id || d.user_id === Sync.state.userId;
const isPrivate = (d) => d.visibility === 'private';
// A private document can belong to someone else on the trip ("Zara's passport", added by Maged): that
// person may open it too — the database enforces it (supabase/add-for-person.sql). Who it is for comes
// from its Traveller field, or failing that from a member's name standing alone in its title.
// Only documents and health & insurance entries; only whoever added it can change or delete it.
const forKind = (d) => d.kind === 'file' || (d.kind === 'item' && d.data?.section === 'health');
function forUserOf(d) {
  if (!Sync.state.userId || !forKind(d) || !isPrivate(d) || !isMineDoc(d) || !d.data?.tripId) return null;
  const others = tripMembers(d.data.tripId).filter((m) => m.user_id !== Sync.state.userId);
  if (!others.length) return null;
  const same = (a, b) => { const x = String(a || '').trim().toLowerCase(), y = String(b || '').trim().toLowerCase(); if (!x || !y) return false;
    if (x === y) return true; const tx = travellerOf(d.data.tripId, x), ty = travellerOf(d.data.tripId, y); return !!tx && tx === ty; };
  const names = (m) => { const t = travellerForUser(d.data.tripId, m.user_id) || travellerOf(d.data.tripId, memberName(m)); return [memberName(m), t?.name, t?.full].filter(Boolean); };
  if (d.data.traveller) return others.find((m) => names(m).some((n) => same(n, d.data.traveller)))?.user_id || null;
  const title = ` ${[d.data.title || d.data.name || d.data.insurer, d.data.people].filter(Boolean).join(' · ').toLowerCase()} `;   // travel insurance names its People
  const hit = others.filter((m) => names(m).some((n) => new RegExp(`[^\\p{L}\\p{M}]${n.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:'s|’s)?[^\\p{L}\\p{M}]`, 'u').test(title)));
  return hit.length === 1 ? hit[0].user_id : null;
}
const forMe = (d) => !!d.for_user && d.for_user === Sync.state.userId;
// Keep every private document of mine pointed at the right person (members join later, names get fixed)
async function linkForPeople() {
  for (const d of [...store.docs.values()]) {
    if (d.deleted || !forKind(d) || !isPrivate(d) || !isMineDoc(d)) continue;
    const want = forUserOf(d);
    if ((d.for_user || null) !== want) await saveDoc({ ...d, for_user: want }, true);
  }
}

// One-way upgrades of a trip's data; every old item ends up somewhere, ids kept.
function migrateTrip(d, tripId) {
  const before = structuredClone(d);
  for (const k of [...SEC_KEYS, 'todo', 'packing', 'expenses', 'shopping', 'itinerary', 'destinations', 'notebook', 'settlements', 'tips', 'phrases', 'travellers']) if (!Array.isArray(d[k])) d[k] = [];
  if (!d.dayOrder || typeof d.dayOrder !== 'object' || Array.isArray(d.dayOrder)) d.dayOrder = {};
  const have = new Set(SEC_KEYS.flatMap((k) => d[k].map((x) => x.id)));
  const blank = { title: '', date: '', time: '', endDate: '', endTime: '', place: '', conf: '', details: '', link: '' };
  const fit = (sec, it, text, type) => {
    if (sec === 'transport') { Object.assign(it, { type: SEC.transport.types.some((t) => t[0] === type) ? type : Parse.bookingType(text), ...Parse.fromTo(text) }); if (!SEC.transport.types.some((t) => t[0] === it.type)) it.type = 'other'; }
    if (sec === 'housing') it.type = 'hotel';
    return it;
  };
  // v1 bookings / plan → the four booking sections
  for (const b of d.bookings || []) {
    if (have.has(b.id)) continue;
    const sec = Parse.section(b.title || '', b.type);
    d[sec].push(fit(sec, { ...blank, id: b.id, title: b.title || '', conf: b.conf || '', date: b.date || '', time: b.time || '', endDate: b.endDate || '', place: b.place || '', details: b.details || '', link: b.link || '' }, b.title || '', b.type));
  }
  for (const p of d.plan || []) {
    if (have.has(p.id)) continue;
    const sec = Parse.section(p.text || '', '');
    d[sec].push(fit(sec, { ...blank, id: p.id, title: p.text || '', date: p.date || '', time: p.time || '', place: p.place || '' }, p.text || '', ''));
  }
  delete d.bookings; delete d.plan;
  // v1 packing already has this shape; v2 kept packing inside To-do (group = category)
  d.packing = d.packing.map((x) => ({ id: x.id, text: x.text || '', cat: x.cat || 'Other', done: !!x.done, ...(Array.isArray(x.who) && x.who.length ? { who: x.who } : {}) }));
  const packIds = new Set(d.packing.map((x) => x.id));
  const keep = [];
  for (const x of d.todo) {
    if (x.group && x.group !== 'To do') { if (!packIds.has(x.id)) d.packing.push({ id: x.id, text: x.text, cat: x.group, done: !!x.done }); }
    else keep.push({ id: x.id, text: x.text, done: !!x.done, due: x.due || '' });
  }
  d.todo = keep;
  // single free-text notes → first note in the Notes section
  if (typeof d.notes === 'string') {
    if (d.notes.trim() && !d.notebook.some((n) => n.id === tripId + '-notes')) d.notebook.unshift({ id: tripId + '-notes', title: 'Trip notes', body: d.notes, updated: Date.now() });
    delete d.notes;
  }
  // v3 → v4: car rentals get their own section (pick-up = From, drop-off = To)
  const cars = d.transport.filter((x) => x.type === 'car');
  if (cars.length) {
    const haveCar = new Set(d.car.map((x) => x.id));
    for (const x of cars) if (!haveCar.has(x.id)) {
      const { from, to, loc, loc2, locQ, loc2Q, ...rest } = x;
      d.car.push({ ...rest, type: 'rental', place: x.place && !from ? x.place : from || '', dropPlace: to || '', loc: loc || null, locQ: locQ || '', loc2: loc2 || null, loc2Q: loc2Q || '', details: [x.details, x.place && from ? 'Seat / terminal: ' + x.place : ''].filter(Boolean).join('\n') });
    }
    d.transport = d.transport.filter((x) => x.type !== 'car');
  }
  // text pasted as HTML / RTF by older versions → plain text (safe: only strings that are clearly markup)
  const tidy = (o, keys) => keys.forEach((k) => { if (Clean.looksMarkup(o[k])) o[k] = Clean.toText(o[k]); });
  d.notebook.forEach((n) => tidy(n, ['title', 'body']));
  SEC_KEYS.forEach((k) => d[k].forEach((x) => tidy(x, ['title', 'details', 'place'])));
  ['todo', 'packing', 'shopping', 'itinerary'].forEach((k) => d[k].forEach((x) => tidy(x, ['text'])));
  d.tips.forEach((x) => tidy(x, ['text']));
  tidy(d, ['name']);
  if (!d.destinations.length && d.destination) d.destinations.push({ id: tripId + '-dest', name: d.destination, start: d.start || '', end: d.end || d.start || '' });
  d.schema = 4;
  // Not compared as text: the cloud hands fields back in its own order, so every trip looked upgraded on every
  // load, and two open devices saved it back and forth for ever, undoing each other's changes
  return !Merge.eq(d, before);
}

// One-time repair: photos pasted from Apple Notes by older versions were saved as text (encoded picture bytes in
// a title or note — megabytes each). Turn them back into pictures in the trip's Documents and take the text out.
// The picture ids come from the data itself, so two devices repairing the same trip make the same files.
const picId = (tripId, run) => { let h = 2166136261; for (let i = 0; i < run.length; i += 7) { h ^= run.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; } return `pic-${tripId.slice(0, 8)}-${h.toString(36)}-${run.length.toString(36)}`; };
async function repairPastedPictures() {
  for (const t of trips()) {
    if (!canEditTrip(t.id)) continue;
    const found = [];   // { run, file }
    const fix = (o, k) => {
      const pp = Clean.pastedPictures(o?.[k]); if (!pp) return false;
      pp.runs.forEach((run) => { const file = Clean.pastedPictures(run + ' ')?.pictures[0]; if (file) found.push({ run, file }); });
      o[k] = k === 'body' ? pp.text.trim() : pp.text.replace(/\s+/g, ' ').trim();
      return true;
    };
    const d = structuredClone(t.data);
    let changed = false;
    const empty = (x) => !Object.entries(x).some(([k, v]) => !['id', 'time', 'date', 'type', 'endDate', 'endTime'].includes(k) && v && (typeof v !== 'object' || (Array.isArray(v) ? v.length : Object.keys(v).length)));
    for (const k of SEC_KEYS) {
      const before = d[k].length;
      d[k] = d[k].filter((x) => { const hit = ['title', 'details', 'place', 'conf'].map((f) => fix(x, f)).some(Boolean); changed ||= hit; return !(hit && empty(x)); });
      changed ||= d[k].length !== before;
    }
    for (const n of d.notebook) changed = ['title', 'body'].map((f) => fix(n, f)).some(Boolean) || changed;
    for (const k of ['todo', 'packing', 'shopping', 'itinerary', 'tips']) d[k].forEach((x) => { changed = fix(x, 'text') || changed; });
    if (!changed) continue;
    const seen = new Set(), files = [], ids = [];
    for (const { run, file } of found) { const id = picId(t.id, run); if (seen.has(id)) continue; seen.add(id); files.push(file); ids.push(id); }
    if (files.length) await Docs.saveFiles(t.id, files, { docType: 'other', shared: true, title: '', ids });
    await updateTrip(t.id, (x) => { Object.assign(x, d); });
    toast(files.length ? `${files.length} photo${files.length === 1 ? '' : 's'} pasted into “${t.data.name}” were saved as text — they are now pictures in its Documents.` : `Removed picture data that was pasted as text into “${t.data.name}”.`, 7000);
  }
}

async function loadAll() {
  const all = await DB.all('docs');
  store.docs = new Map(all.map((d) => [d.id, d]));
  for (const d of all) {
    if (d.kind !== 'trip' || d.deleted) continue;
    const c = structuredClone(d.data);
    if (migrateTrip(c, d.id)) await saveDoc({ ...d, data: c }, true);
  }
}
async function saveDoc(doc, quiet) {
  const tid = tripIdOf(doc);
  if (tid && !canEditTrip(tid) && !(doc.visibility === 'private' && isMineDoc(doc))) {
    if (quiet) return;
    toast(VIEW_ONLY_MSG, 3500);
    throw new Error('view only');
  }
  const startAt = doc.updated_at || 0, mem = store.docs.get(doc.id);
  doc.updated_at = Math.max(Date.now(), startAt + 1);
  doc.dirty = true;
  const cur = await DB.get('docs', doc.id);   // the sync base lives in IndexedDB; never overwrite it with a stale copy
  if (cur) {
    // A sync stored a newer copy than the one this change was made on (the screen had not caught up yet).
    // Saving the old copy with the new base would undo everything the newer copy brought, on every device:
    // merge instead, so only this change is new.
    if (mem && mem !== doc && !cur.deleted && cur.data && doc.data && (cur.updated_at || 0) > startAt && (mem.updated_at || 0) === startAt) {
      doc.data = Merge.merge3(mem.data, doc.data, cur.data, true);
      doc.updated_at = Math.max(doc.updated_at, cur.updated_at + 1);
    }
    doc.base = cur.base; doc.rev = cur.rev; if (cur.user_id && !doc.user_id) doc.user_id = cur.user_id;
  }
  if (doc.kind === 'trip' && Sync.state.userId && doc.data?.lastBy !== Sync.state.userId) doc.data = { ...doc.data, lastBy: Sync.state.userId };
  if (forKind(doc) && isMineDoc(doc)) doc.for_user = forUserOf(doc);
  store.docs.set(doc.id, doc);
  await DB.put('docs', doc);
  Sync.schedule();
}
function newTrip(fields = {}) {
  const id = uid();
  const data = Object.assign({ name: 'New trip', destination: '', start: '', end: '', emoji: '✈️', created: Date.now() }, fields);
  migrateTrip(data, id);
  return { id, kind: 'trip', deleted: false, data };
}
async function updateTrip(id, fn) {
  const t = getTrip(id); if (!t) return;
  const c = { ...t, data: structuredClone(t.data) };
  fn(c.data);
  await saveDoc(c);
}
async function newItem(tripId, section, data, visibility = 'trip') {
  const doc = { id: uid(), kind: 'item', deleted: false, visibility, data: { tripId, section, added: Date.now(), ...data } };
  await saveDoc(doc); return doc;
}
async function updateItem(id, fn) {
  const d = store.docs.get(id); if (!d) return;
  const c = { ...d, data: structuredClone(d.data) };
  fn(c.data);
  await saveDoc(c);
}
async function deleteTrip(id) {
  const t = getTrip(id); if (!t) return;
  for (const f of tripFiles(id)) if (isMineDoc(f) || !isPrivate(f)) { await saveDoc({ ...f, deleted: true }); await DB.del('blobs', f.id); }
  for (const it of [...store.docs.values()].filter((d) => d.kind === 'item' && !d.deleted && d.data.tripId === id)) await saveDoc({ ...it, deleted: true });
  await saveDoc({ ...t, deleted: true });
}
// Changing who can see a document / item. Making a shared thing private gives it a new id,
// so copies already on other people's devices are removed (the old id becomes a deletion).
async function setVisibility(doc, vis) {
  if ((doc.visibility || 'trip') === vis) return doc;
  const reached = doc.base !== undefined || !!doc.user_id;   // has it ever been on the server?
  if (vis === 'trip' || !reached) { const n = { ...doc, visibility: vis }; await saveDoc(n); return n; }
  const n = { id: uid(), kind: doc.kind, deleted: false, visibility: vis, data: structuredClone(doc.data) };
  if (doc.kind === 'file') { const b = await DB.get('blobs', doc.id); if (b) await DB.put('blobs', { id: n.id, blob: b.blob, uploaded: false }); }
  await saveDoc(n);
  await saveDoc({ ...doc, deleted: true });
  if (doc.kind === 'file') {
    await DB.del('blobs', doc.id);
    await updateTrip(doc.data.tripId, (d) => { for (const s of SEC_KEYS) d[s].forEach((x) => { if (x.fileIds) x.fileIds = x.fileIds.map((f) => f === doc.id ? n.id : f); }); });
    for (const it of [...store.docs.values()].filter((x) => x.kind === 'item' && !x.deleted && x.data.fileId === doc.id)) await updateItem(it.id, (dd) => { dd.fileId = n.id; });
  }
  return n;
}
const isShared = (id) => Sync.membersOf(id).length > 1;
const myRole = (id) => Sync.roleIn(id);
const canManage = (id) => { const r = myRole(id); return !r || r === 'owner'; };   // not shared yet, or I own it
const canEditTrip = (id) => myRole(id) !== 'viewer';                                  // owner, editor, or not shared
const tripIdOf = (doc) => doc.kind === 'trip' ? doc.id : doc.data?.tripId || null;
const VIEW_ONLY_MSG = '👀 View only — ask the trip owner if something needs changing';
const memberName = (m) => m ? (m.name || (m.email ? m.email.split('@')[0] : 'Guest')) : '';
const tripMembers = (id) => Sync.membersOf(id);
const myName = () => Sync.state.name || (Sync.state.email || '').split('@')[0] || 'Me';

// Per-user preferences. Signed in: a personal row (kind 'template', no trip) that only I can read, so it
// follows me to my other devices and never changes anyone else's view. Signed out: this device only.
const PREFS_LOCAL = 'travel.prefs';
const prefsId = () => Sync.state.userId ? 'prefs-' + Sync.state.userId : null;
function getPrefs() {
  const id = prefsId(), d = id && store.docs.get(id);
  if (d && !d.deleted) return d.data;
  try { return JSON.parse(localStorage.getItem(PREFS_LOCAL)) || {}; } catch { return {}; }
}
async function setPrefs(fn) {
  const p = structuredClone(getPrefs()); fn(p); p.type = 'prefs'; p.name = 'prefs';
  const id = prefsId();
  if (id) { const cur = store.docs.get(id); await saveDoc({ ...(cur || { id, kind: 'template', deleted: false }), data: p }); }
  else localStorage.setItem(PREFS_LOCAL, JSON.stringify(p));
}

// Starter templates (fixed ids so they are never duplicated across devices)
async function ensureStarterTemplates() {
  // Older versions used the same template ids for everyone, which the database rejects for a second person.
  // Give never-synced copies a new id so they can sync.
  for (const old of ['tpl-essentials', 'tpl-documents']) {
    const d = store.docs.get(old);
    if (d && !d.deleted && d.base === undefined && !d.user_id && Sync.state.userId) {
      const n = { ...d, id: `${old}-${Sync.state.userId}` };
      delete n.base; delete n.dirty;
      store.docs.delete(old); await DB.del('docs', old);
      if (!store.docs.has(n.id)) await saveDoc(n);
    }
  }
  if (!await DB.meta('starterDone')) {
    const items = [['Underwear & socks', 'Clothes'], ['Sleepwear', 'Clothes'], ['Comfortable shoes', 'Clothes'], ['Toothbrush & toothpaste', 'Toiletries'], ['Deodorant', 'Toiletries'],
      ['Phone charger', 'Electronics'], ['Power adapter', 'Electronics'], ['Headphones', 'Electronics'], ['Power bank', 'Electronics'], ['Regular medications', 'Health'], ['Sunglasses', 'Other']]
      .map(([text, cat]) => ({ id: uid(), text, cat }));
    await saveDoc({ id: uid(), kind: 'template', deleted: false, data: { name: 'Essentials', type: 'packing', items } });
    await DB.meta('starterDone', true);
  }
  if (!await DB.meta('starterDocsDone')) {
    const items = ['Passport', 'Visa', 'National ID', 'Printed tickets / boarding passes', 'Hotel confirmations', 'Insurance card',
      'Driving licence / International Driving Permit', 'Vaccination certificate', 'Credit / debit cards', 'Cash'].map((text) => ({ id: uid(), text, cat: 'Documents' }));
    await saveDoc({ id: uid(), kind: 'template', deleted: false, data: { name: 'Travel documents', type: 'documents', items } });
    await DB.meta('starterDocsDone', true);
  }
}

// ---------------------------------------------------------------- trip status & dates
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
const inTrip = (d, iso) => d.start && iso >= d.start && iso <= (d.end || d.start);
const defaultDate = (d) => inTrip(d, todayISO()) ? todayISO() : '';
function tripDays(d) {
  if (!d.start) return [];
  const end = d.end && d.end >= d.start ? d.end : d.start;
  return Array.from({ length: Math.min(daysBetween(d.start, end), 120) + 1 }, (_, i) => addDays(d.start, i));
}
const destOn = (d, iso) => d.destinations.find((x) => x.start && iso >= x.start && iso <= (x.end || x.start));
const sortItems = (list) => [...list].sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999') || (a.time || '99').localeCompare(b.time || '99'));

// Every dated thing on a trip, for Itinerary / Calendar / .ics — one source, nothing copied
function datedEntries(t) {
  const d = t.data, out = [];
  for (const sec of SEC_KEYS) for (const x of d[sec]) {
    const icon = typeInfo(sec, x.type)[1];
    const name = x.title || (x.from || x.to ? `${x.from || '…'} → ${x.to || '…'}` : SEC[sec].label);
    const pre = sec === 'housing' ? 'Check in · ' : sec === 'car' ? (x.type === 'parking' ? 'Parking · ' : 'Pick up car · ') : '';
    const post = sec === 'housing' ? 'Check out · ' : sec === 'car' ? (x.type === 'parking' ? 'Parking ends · ' : 'Drop off car · ') : 'Arrive · ';
    if (x.date) out.push({ key: sec + ':' + x.id, sec, x, icon, date: x.date, time: x.time || '', label: pre + name });
    if (x.endDate && (x.endDate !== x.date || (sec === 'car' && x.endTime)) && (sec === 'housing' || sec === 'transport' || sec === 'car')) out.push({ key: sec + ':' + x.id + ':end', sec, x, icon, date: x.endDate, time: x.endTime || '', label: post + name });
  }
  for (const x of d.itinerary) if (x.date) out.push({ key: 'itinerary:' + x.id, sec: 'itinerary', x, icon: '📍', date: x.date, time: x.time || '', label: x.text });
  for (const x of d.todo) if (x.due) out.push({ key: 'todo:' + x.id, sec: 'todo', x, icon: x.done ? '✅' : '⬜️', date: x.due, time: '', label: x.text });
  return out;
}
function openEntry(t, sec, id) {
  if (SEC[sec]) { location.hash = `#/trip/${t.id}/${sec}`; return setTimeout(() => itemForm(t.id, sec, getTrip(t.id).data[sec].find((y) => y.id === id)), 120); }
  if (sec === 'itinerary') return ACTIONS['edit-plan']({ dataset: { id: t.id, item: id } });
  if (sec === 'todo') { location.hash = `#/trip/${t.id}/todo`; return setTimeout(() => todoForm(t.id, getTrip(t.id).data.todo.find((y) => y.id === id)), 120); }
}

// ---------------------------------------------------------------- router
function route() {
  const parts = location.hash.replace(/^#\/?/, '').split('/');
  if (parts[0] === 'trip' && parts[1]) {
    let sec = parts[2] || '';
    sec = { plan: 'itinerary', days: 'itinerary', bookings: 'transport', money: 'expenses', files: 'documents' }[sec] || sec;
    return { view: 'trip', id: parts[1], sec };
  }
  if (parts[0] === 'search') return { view: 'search' };
  if (parts[0] === 'settings') return { view: 'settings' };
  if (parts[0] === 'mydocs') return { view: 'mydocs', id: parts[1] || '' };
  return { view: 'trips' };
}
let lastView = '';
// Hover / keyboard-focus descriptions for every control that has an aria-label
const TIP_SEL = 'button[aria-label], a[aria-label], [role=button][aria-label]';
function addTips(root = document) {
  root.querySelectorAll(TIP_SEL).forEach((el) => {
    const l = el.getAttribute('aria-label');
    if (el.dataset.tip !== l) { el.dataset.tip = l; el.title = l; }
  });
}
new MutationObserver((ms) => { if (ms.some((m) => m.addedNodes.length)) requestAnimationFrame(() => addTips()); }).observe(document.documentElement, { childList: true, subtree: true });

function render() {
  const r = route();
  $$('#tabbar a').forEach((a) => a.classList.toggle('on', a.dataset.tab === (r.view === 'trip' ? 'trips' : r.view === 'mydocs' ? 'settings' : r.view)));
  const app = $('#app');
  const key = r.view + (r.id || '') + (r.sec || '');
  const same = key === lastView;
  const y = window.scrollY;
  if (r.view === 'trips') app.innerHTML = viewTrips();
  else if (r.view === 'trip') {
    const t = getTrip(r.id);
    if (!t) { location.hash = '#/'; return; }
    settings.lastTrip = t.id; saveSettings();
    app.innerHTML = (canEditTrip(t.id) ? '' : `<div class="view-only-bar" role="note">👀 <b>View only</b> — you can see everything on this trip, but only ${esc(memberName(Sync.membersOf(t.id).find((m) => m.role === 'owner')) || 'the owner')} and the people they allow can change it.</div>`)
      + (r.sec ? viewSection(t, r.sec) : viewTripHome(t));
    lastView = key;
    if (r.sec && AFTER[r.sec] && !(Lock.guards(r.sec) && Lock.locked())) AFTER[r.sec](t, same);
  } else if (r.view === 'search') { if (!same || !$('#q')) app.innerHTML = viewSearch(); runSearch(); }
  else if (r.view === 'settings') { app.innerHTML = viewSettings(); showBuild(); }
  else if (r.view === 'mydocs') app.innerHTML = Lock.locked() ? Lock.page() : MyDocs.view(r.id);
  document.body.classList.toggle('view-only', r.view === 'trip' && !!getTrip(r.id) && !canEditTrip(r.id));
  $('#fab').style.display = r.view === 'settings' || r.view === 'mydocs' ? 'none' : '';
  window.scrollTo(0, same ? y : 0);
  lastView = key;
  Trail.button();
}

// ---------------------------------------------------------------- Back
// The pages opened one after another, and where each was scrolled to, so Back returns to the same spot
const Trail = (() => {
  let list = [];
  const norm = (h) => (!h || h === '#' ? '#/' : h);
  const exists = (h) => { const m = /^#\/trip\/([^/]+)/.exec(h); return !m || !!getTrip(m[1]); };
  // one level up, for a page opened directly (a link, or after a reload)
  const up = () => { const r = route(); return r.view === 'trips' ? '' : r.view === 'trip' && r.sec ? `#/trip/${r.id}` : '#/'; };
  const prev = (from = norm(location.hash)) => { for (let i = list.length - 2; i >= 0; i--) if (exists(list[i].h) && list[i].h !== from) return list[i]; return null; };
  function moved(e) {
    const h = norm(location.hash);
    if (!list.length) list = [{ h: norm(new URL(e.oldURL).hash), y: 0 }];
    const cur = list[list.length - 1];
    if (cur.h !== h) { cur.y = window.scrollY; cur.q = $('#q')?.value || ''; }
    // returning to the page before this one — by Back, a swipe or the link at the top — steps back along the trail
    const to = cur.h !== h && prev(cur.h), back = to && to.h === h ? to : null;
    if (back) list.length = list.indexOf(back) + 1;
    else if (cur.h !== h) { list.push({ h, y: 0 }); if (list.length > 60) list.shift(); }
    render();
    if (!back) return;
    if (back.q && $('#q')) { $('#q').value = back.q; runSearch(); }
    const go = () => { if (norm(location.hash) === h) window.scrollTo(0, back.y); };
    go(); setTimeout(go, 90);   // again once pictures are in and the itinerary has jumped to today
  }
  function back() { const h = prev()?.h || up(); if (h) location.replace(h); }
  function button() { const b = $('#tab-back'); if (b) b.disabled = !(prev() || up()); }
  if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
  return { moved, back, button };
})();
ACTIONS['go-back'] = () => Trail.back();

// ---------------------------------------------------------------- trips list
function tripRow(t) {
  const s = tripStatus(t);
  const n = Sync.membersOf(t.id).length;
  return `<a class="row" href="#/trip/${t.id}"><div class="trip-card grow">
    ${Cover.thumb(t)}
    <div class="grow"><div class="title"><b>${esc(t.data.name)}</b></div>
    <div class="meta">${esc(t.data.destination ? t.data.destination + ' · ' : '')}${esc(fmtRange(t.data.start, t.data.end))}${n > 1 ? ` · 👥 ${n}` : ''}</div></div>
    ${Unseen.dot(Unseen.anyIn(t.id))}<span class="pill ${s.cls}">${esc(s.label)}</span></div></a>`;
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
      <button class="icon-btn" data-act="import-note" aria-label="Import a trip from Apple Notes or pasted text">⇩ Notes</button>
      <button class="icon-btn" data-act="new-trip" aria-label="Plan a new trip"><b>New</b></button></div></div>
    <h1 class="large">Trips</h1>
    ${Countdown.card()}${Countdown.nextTrip() && 'setAppBadge' in navigator && !getPrefs().badge ? '<div class="toolbar" style="justify-content:center;margin-top:-4px"><button class="btn small" data-act="badge-on">🔢 Show days-left on the app icon</button></div>' : ''}
    ${all.length ? '' : `<div class="empty"><div class="big">🧳</div>No trips yet.<br>Tap <b>New</b> to plan one, or <b>⇩ Notes</b> to paste a trip from Apple Notes.</div>
      <div class="toolbar" style="justify-content:center"><button class="btn primary" data-act="new-trip">New trip</button><button class="btn" data-act="import-note">Import from Notes</button></div>`}
    ${sec('Happening now', g.now)}${sec('Upcoming', g.upcoming)}${sec('Not scheduled', g.nodate)}${sec('Past', g.past)}`;
}
function syncBadge() {
  const s = Sync.state;
  if (s.status === 'off') return '';
  const cls = { ok: 'ok', idle: 'ok', busy: 'busy', err: 'err', offline: '', signedout: 'err' }[s.status] || '';
  const txt = { ok: 'Synced', idle: 'Synced', busy: 'Syncing…', err: 'Sync problem', offline: 'Offline', signedout: 'Signed out' }[s.status] || '';
  if (s.status === 'signedout') return `<a href="#/settings" class="sync-btn"><b>Sign in</b><small><span class="sync-dot err"></span><span>${txt}</span></small></a>`;
  const at = cls === 'ok' && s.last ? new Date(s.last) : null, today = at && at.toDateString() === new Date().toDateString();
  const when = at ? ' ' + (today ? at.toLocaleTimeString(I18N.locale, { hour: '2-digit', minute: '2-digit' }) : at.toLocaleDateString(I18N.locale, { day: 'numeric', month: 'short' })) : '';
  return `<button class="sync-btn" data-act="sync-now" aria-label="Sync now"><b>↻ <span>Sync</span></b><small><span class="sync-dot ${cls}"></span><span>${txt}</span>${when}</small></button>`;
}

// ---------------------------------------------------------------- trip home + section pages
// One line per tile so the trip page shows where things stand without opening anything
// counts: Thai has no plural, so "3 nights" is "3 คืน"
const PLURAL_TH = { day: 'วัน', expense: 'รายการ', file: 'ไฟล์', flight: 'เที่ยวบิน', item: 'รายการ', night: 'คืน', note: 'โน้ต', parking: 'ที่จอดรถ',
  phrase: 'วลี', place: 'แห่ง', planned: 'รายการที่วางแผนไว้', rental: 'รถเช่า', stay: 'ที่พัก', tip: 'เคล็ดลับ', taxi: 'แท็กซี่', train: 'รถไฟ',
  ferry: 'เรือ', bus: 'รถบัส', other: 'รายการ', trip: 'การเดินทาง' };
const plural = (n, one, many = one + 's') => I18N.lang === 'th' && PLURAL_TH[one] ? `${n} ${PLURAL_TH[one]}` : `${n} ${n === 1 ? one : many}`;
function tileStatus(t, k) {
  const d = t.data;
  const ofDone = (list, word) => list.length ? `${list.filter((x) => x.done).length} of ${list.length} ${word}` : '';
  switch (k) {
    case 'itinerary': { const n = tripDays(d).length; if (!n) return 'Add dates'; const s = tripStatus(t); return s.group === 'now' ? s.label : plural(n, 'day'); }
    case 'transport': {
      if (!d.transport.length) return '';
      const by = {}; d.transport.forEach((x) => { by[x.type || 'other'] = (by[x.type || 'other'] || 0) + 1; });
      return Object.entries(by).map(([ty, n]) => plural(n, (typeInfo('transport', ty)[2] || 'trip').toLowerCase().split(' /')[0])).join(', ');
    }
    case 'car': { const r = d.car.filter((x) => x.type !== 'parking').length, p = d.car.filter((x) => x.type === 'parking').length; return [r && plural(r, 'rental'), p && plural(p, 'parking', 'parking')].filter(Boolean).join(', '); }
    case 'flights': { const f = d.transport.filter((x) => x.type === 'flight'); if (!f.length) return ''; const now = todayISO(); const nx = sortItems(f).find((x) => x.date >= now); return nx ? `Next: ${fmtDay(nx.date, { day: 'numeric', month: 'short' })}${nx.time ? ' ' + nx.time : ''}` : plural(f.length, 'flight'); }
    case 'housing': { if (!d.housing.length) return ''; const nights = d.housing.reduce((a, x) => a + (x.date && x.endDate > x.date ? daysBetween(x.date, x.endDate) : 0), 0); return plural(d.housing.length, 'stay') + (nights ? ` · ${plural(nights, 'night')}` : ''); }
    case 'activities': return d.activities.length ? plural(d.activities.length, 'planned', 'planned') : '';
    case 'food': return d.food.length ? plural(d.food.length, 'place') : '';
    case 'map': { const n = [...SEC_KEYS.flatMap((s) => d[s]), ...d.itinerary].filter((x) => x.loc || x.loc2).length; return n ? plural(n, 'place') + ' pinned' : ''; }
    case 'weather': return Places.weatherLine(t);
    case 'todo': { const left = d.todo.filter((x) => !x.done).length; return d.todo.length ? (left ? `${left} left` : 'All done ✓') : ''; }
    case 'packing': return ofDone(myPacking(t, meOnTrip(t)?.id || ''), 'packed');
    case 'shopping': return ofDone(shopList(t), 'bought');
    case 'notes': return d.notebook.length ? plural(d.notebook.length, 'note') : '';
    case 'tips': return [d.tips.length && plural(d.tips.length, 'tip'), d.phrases.length && plural(d.phrases.length, 'phrase')].filter(Boolean).join(', ');
    case 'documents': { const f = tripFiles(t.id).length, c = tripItems(t.id, 'doccheck'), m = MyDocs.forTrip(t, ['passport', 'id', 'visa', 'licence', 'other']);
      const warn = m.some((x) => ['red', 'orange'].includes(MyDocs.check(t, x.data).level));
      return [m.length && (warn ? '⚠️ ' : '') + plural(m.length, 'document'), f && plural(f, 'file'), c.length && `checklist ${c.filter((x) => x.data.packed).length} of ${c.length}`].filter(Boolean).join(' · '); }
    case 'health': { const h = tripItems(t.id, 'health'), m = MyDocs.forTrip(t, ['health', 'travel']);
      const gap = h.some((x) => x.data.htype === 'travel' && Docs.coverGap(t, x.data)) || m.some((x) => MyDocs.check(t, x.data).level === 'red');
      return h.length + m.length ? (gap ? '⚠️ Cover gap' : plural(h.length + m.length, 'item')) : ''; }
    case 'suggest': return Suggest.tileLine(t);
    case 'expenses': return Money.totalLine(t);
    case 'currency': return Money.rateLine(t);
  }
  return '';
}
function viewTripHome(t) {
  const d = t.data, s = tripStatus(t);
  const people = Sync.membersOf(t.id);
  const col = new Set(getPrefs().collapsed?.[t.id] || []);
  const name = (k) => SECTIONS.find((x) => x[0] === k);
  const groups = GROUPS.map(([g, title, keys]) => {
    const gc = col.has('g:' + g);
    const open = keys.filter((k) => !col.has(k)), shut = keys.filter((k) => col.has(k));
    return `<div class="tgroup"><button class="tg-head" data-act="collapse" data-id="${t.id}" data-key="g:${g}" aria-expanded="${!gc}"><span>${esc(title)}</span><span class="tg-chev">${gc ? 'Show' : 'Hide'}<span class="ar">${gc ? '▸' : '▾'}</span></span></button>
      ${gc ? `<div class="small muted" style="margin:-4px 4px 10px">${keys.length} sections hidden — tap the heading to show</div>` : `
      <div class="tiles">${open.map((k) => { const [, l, i] = name(k); const st = tileStatus(t, k); return `<div class="tile-wrap"><a class="tile" href="#/trip/${t.id}/${k}">${Unseen.dot(Unseen.has(t.id, k))}<span class="ti-i">${i}</span><span class="ti-l">${esc(l)}</span><span class="ti-s">${esc(st || '—')}</span></a><button class="ti-x" data-act="collapse" data-id="${t.id}" data-key="${k}" aria-label="Collapse ${esc(l)}">–</button></div>`; }).join('')}</div>
      ${shut.length ? `<div class="group slim">${shut.map((k) => { const [, l, i] = name(k); return `<button class="row" data-act="collapse" data-id="${t.id}" data-key="${k}"><span class="lead small">${i}</span>${Unseen.dot(Unseen.has(t.id, k))}<div class="grow small">${esc(l)} <span class="muted">· ${esc(tileStatus(t, k) || '—')}</span></div><span class="tg-chev show">Show<span class="ar">▸</span></span></button>`; }).join('')}</div>` : ''}`}</div>`;
  }).join('');
  return `<div class="topbar"><a class="back" href="#/">Trips</a><div class="right">
      <a class="icon-btn lb" href="#/trip/${t.id}/calendar" aria-label="Calendar — every day of the trip"><span class="ib-i">📅</span><span class="ib-l">Calendar</span></a>
      <button class="icon-btn lb" data-act="people" data-id="${t.id}" aria-label="${people.length > 1 ? `People on this trip (${people.length}) — share or invite` : 'Share this trip with family or friends'}">${people.length > 1 ? `<span class="ib-i">👥 ${people.length}</span><span class="ib-l">People</span>` : '<span class="ib-i">Share</span>'}</button>
      <button class="icon-btn lb" data-act="edit-trip" data-id="${t.id}" aria-label="Edit trip name, dates and places"><span class="ib-i">Edit</span></button></div></div>
    ${Cover.hero(t, s)}
    ${Suggest.homeRow(t)}
    ${nextUp(t)}
    ${Docs.passesStrip(t)}
    ${MyDocs.homeWarning(t)}
    ${listsStrip(t)}
    ${canEditTrip(t.id) ? '<div class="group" style="margin-bottom:12px"><button class="row" data-act="import-note"><span class="lead">📝</span><div class="grow"><div class="title"><b>Add a note or booking</b></div><div class="meta">Paste from Apple Notes or an email, or add a photo or PDF</div></div><span class="chev"></span></button></div>' : ''}
    ${groups}
    <p class="hint">Tap – on a tile to tuck away a section you don’t use. It only changes your own view; nothing is deleted.</p>`;
}
// The lists in use, within reach at the top of the trip (their tiles are further down the page)
function listsStrip(t) {
  const d = t.data, left = (l) => l.filter((x) => !x.done).length;
  const shop = shopList(t), chips = [['shopping', '🛍', 'Shopping', left(shop), shop.length], ['todo', '✅', 'To-do', left(d.todo), d.todo.length], ['packing', '🧳', 'Packing', left(myPacking(t, meOnTrip(t)?.id || '')), myPacking(t, meOnTrip(t)?.id || '').length],
    ['expenses', '💵', 'Expenses', d.expenses.length, d.expenses.length]].filter((c) => c[4]);
  const who = Travellers.chip(t);
  return chips.length || who ? `<div class="passes" role="group" aria-label="Travellers and lists">${who}${chips.map(([k, i, l, n]) => `<a class="pass-chip" href="#/trip/${t.id}/${k}">${i} <span>${l}</span> <b>${n || '✓'}</b></a>`).join('')}</div>` : '';
}
// "Next up": the next dated thing from now for the person looking (not another traveller's flight), so the trip home is useful at a glance
function nextUp(t) {
  const now = todayISO(), hm = new Date().toTimeString().slice(0, 5), pid = whose(t, 'next'), chips = whoseChips(t, 'next');
  const all = datedEntries(t).filter((x) => x.sec !== 'todo' && (x.date > now || (x.date === now && (!x.time || x.time >= hm))))
    .sort((a, b) => a.date.localeCompare(b.date) || (a.time || '99').localeCompare(b.time || '99'));
  if (!all.length) return '';
  const e = all.find((x) => isFor(t, x.x, pid)), p = goers(t).find((x) => x.id === pid);
  const head = `<span>${p ? (p === meOnTrip(t) ? 'Next up for you' : `Next up for ${esc(p.name)}`) : 'Next up'}</span>`;
  if (!e) return `${chips}<div class="group" style="margin-bottom:12px"><div class="row" style="cursor:default"><span class="lead">✓</span><div class="grow"><div class="meta">${head}</div><div class="title">Nothing more planned</div></div></div></div>`;
  return `${chips}<div class="group" style="margin-bottom:12px"><div class="row" data-act="open-entry" data-id="${t.id}" data-sec="${e.sec}" data-item="${e.x.id}" role="button" tabindex="0">
    <span class="lead">${e.icon}</span><div class="grow"><div class="meta">${head} · <span>${esc(e.date === now ? 'Today' : fmtDay(e.date))}</span>${e.time ? ' ' + esc(e.time) : ''}</div><div class="title"><b>${esc(e.label)}</b></div>
    ${e.x.conf ? `<div class="conf"><code>${esc(e.x.conf)}</code><button class="copy-btn" data-act="copy" data-text="${esc(e.x.conf)}">Copy</button></div>` : ''}</div><span class="chev"></span></div></div>`;
}
function viewSection(t, sec) {
  Unseen.seen(t.id, sec);
  const body = Lock.guards(sec) && Lock.locked() ? Lock.screen() : SEC[sec] ? tabSection(t, sec) : VIEWS[sec] ? VIEWS[sec](t) : '<div class="empty">Unknown section</div>';
  const short = t.data.name.length > 18 ? t.data.name.slice(0, 17) + '…' : t.data.name;
  return `<div class="topbar"><a class="back" href="#/trip/${t.id}">${esc(short)}</a><div class="right">
      <button class="icon-btn" data-act="people" data-id="${t.id}" aria-label="Share trip">${isShared(t.id) ? `👥 ${Sync.membersOf(t.id).length}` : 'Share'}</button></div></div>
    <h1 class="large">${esc(secName(sec))}</h1>${body}`;
}

// ---------------------------------------------------------------- booking-like sections
// Passports, IDs, visas, insurance and health papers live under Documents only, never on a booking or
// an activity. An entry shows a reminder to bring the passport / ID / visa instead (x.bring). Older
// entries that had such a paper attached get the reminder from it until they are next saved.
const BRING = [['passport', '🛂', 'Bring your passport'], ['id', '🪪', 'Bring your ID card'], ['visa', '📑', 'Bring your visa']];
const PAPER_TYPES = ['passport', 'id', 'visa', 'insurance', 'health'];
const paperType = (fid) => { const f = store.docs.get(fid); return f && !f.deleted && PAPER_TYPES.includes(f.data.docType) ? f.data.docType : ''; };
// → { files: ids that may stay on the entry, bring: reminders those papers stand for }
function splitPapers(ids) {
  const files = [], bring = [];
  for (const id of ids || []) { const p = paperType(id); if (!p) files.push(id); else if (BRING.some((b) => b[0] === p)) bring.push(p); }
  return { files, bring };
}
const bringOf = (x) => BRING.map((b) => b[0]).filter((k) => (x.bring || []).includes(k) || splitPapers(x.fileIds).bring.includes(k));
// pictures added to an entry: confirmations are attached, papers become a reminder
function attachTo(y, ids) {
  const { files, bring } = splitPapers(ids);
  y.fileIds = [...new Set([...(y.fileIds || []), ...files])];
  if (bring.length) y.bring = [...new Set([...(y.bring || []), ...bring])];
  return y;
}
function fileChips(x) {
  const bring = bringOf(x).map((k) => BRING.find((b) => b[0] === k));
  const files = splitPapers(x.fileIds).files.map((fid) => store.docs.get(fid)).filter((f) => f && !f.deleted);
  if (!bring.length && !files.length) return '';
  return `${bring.map(([, i, l]) => `<div class="meta"><span>${i}</span> <b>${l}</b> · <span>kept under Documents</span></div>`).join('')}
    ${files.length ? `<div class="chips" style="padding:6px 0 0">${files.map((f) => `<button class="chip small" data-act="open-file" data-file="${f.id}">${isPrivate(f) ? '🔒' : '📎'} ${esc(f.data.title || f.data.name)}</button>`).join('')}</div>` : ''}`;
}
function itemCard(t, sec, x) {
  const [, icon] = typeInfo(sec, x.type);
  const when = [];
  if (x.date) when.push(fmtDay(x.date) + (x.time ? ' ' + x.time : ''));
  if (x.endDate || x.endTime) when.push((sec === 'housing' || x.type === 'parking' ? 'until ' : sec === 'car' ? 'drop-off ' : '→ ') + (x.endDate ? fmtDay(x.endDate) : '') + (x.endTime ? ' ' + x.endTime : ''));
  const rt = sec === 'transport' && (x.from || x.to) ? `${x.from || '…'} → ${x.to || '…'}` : '';
  const extra = [x.car && `🚘 ${x.car}`, x.insurance && `🛡 ${x.insurance}`, x.fuel && `⛽ ${x.fuel}`, x.mileage && `🛣 ${x.mileage}`, x.spot && `🅿️ ${x.spot}`, x.gate && `Gate ${x.gate}`].filter(Boolean);
  const paid = x.paidUntil ? paidLeft(x.paidUntil) : '';
  const nav = sec === 'car' && x.loc ? `<a href="${Places.mapsURL(x.loc, x.title || 'Car', true)}" target="_blank" rel="noopener" onclick="event.stopPropagation()">🧭 Navigate ${x.type === 'parking' ? 'back to the car' : 'to pick-up'}</a>` : '';
  return `<div class="row entry" data-act="edit-item" data-id="${t.id}" data-sec="${sec}" data-item="${x.id}" role="button" tabindex="0">
    <span class="lead">${icon}</span><div class="grow">
    <div class="title"><b>${esc(x.title || rt || typeInfo(sec, x.type)[2])}</b></div>
    ${whoTag(t, x)}
    ${rt && x.title ? `<div class="meta">${esc(rt)}</div>` : ''}
    ${when.length ? `<div class="meta">${esc(when.join('  '))}</div>` : ''}
    ${x.place ? `<div class="meta">${sec === 'transport' ? '📍 ' + linkify(x.place) : Places.placeLink(sec, x.title, x.place) + (x.dropPlace ? ' → ' + Places.placeLink(sec, '', x.dropPlace) : '')}</div>` : ''}
    ${extra.length ? `<div class="meta">${esc(extra.join(' · '))}</div>` : ''}
    ${paid ? `<div class="meta" style="color:${/expired/.test(paid) ? 'var(--red)' : 'var(--orange)'}">⏱ ${esc(paid)}</div>` : ''}
    ${x.details ? `<div class="meta notes">${linkify(x.details)}</div>` : ''}
    ${x.conf ? `<div class="conf"><code>${esc(x.conf)}</code><button class="copy-btn" data-act="copy" data-text="${esc(x.conf)}">Copy</button></div>` : ''}
    ${x.phone ? `<div class="meta"><a href="tel:${esc(x.phone.replace(/[^\d+]/g, ''))}" onclick="event.stopPropagation()">📞 ${esc(x.phone)}</a></div>` : ''}
    ${x.link ? `<div class="meta"><a href="${esc(x.link)}" target="_blank" rel="noopener" onclick="event.stopPropagation()">${/(^|\.)alltrails\.com$/i.test((() => { try { return new URL(x.link).hostname; } catch { return ''; } })()) ? '🥾 Open in AllTrails ↗' : 'Open link ↗'}</a></div>` : ''}
    ${nav ? `<div class="meta">${nav}</div>` : ''}
    ${sec === 'car' && x.type === 'rental' ? licenceChip(t) : ''}
    ${x.price ? `<div class="meta">${fmtMoney(+x.price, x.currency || settings.home)} ${x.expenseId ? '· ✓ in Expenses' : `<button class="copy-btn" data-act="item-expense" data-id="${t.id}" data-sec="${sec}" data-item="${x.id}">Add to Expenses</button>`}</div>` : ''}
    ${fileChips(x)}
    </div></div>`;
}
function paidLeft(iso) {
  const ms = new Date(iso) - Date.now();
  if (isNaN(ms)) return '';
  if (ms <= 0) return `Paid time expired ${new Date(iso).toLocaleTimeString(I18N.locale, { hour: '2-digit', minute: '2-digit' })}`;
  const h = Math.floor(ms / 36e5), m = Math.floor(ms % 36e5 / 6e4);
  return `Paid until ${new Date(iso).toLocaleString(I18N.locale, { weekday: 'short', hour: '2-digit', minute: '2-digit' })} · ${h ? h + ' h ' : ''}${m} min left`;
}
function licenceChip(t) {
  const c = tripItems(t.id, 'doccheck').find((x) => /driv|permit|idp/i.test(x.data.text));
  return c ? `<div class="meta"><a href="#/trip/${t.id}/documents" onclick="event.stopPropagation()">🪪 ${esc(c.data.text)}${c.data.packed ? ' ✓ packed' : ' — not ticked yet'}</a></div>`
    : `<div class="meta"><a href="#/trip/${t.id}/documents" onclick="event.stopPropagation()">🪪 Add driving licence / permit to the documents checklist</a></div>`;
}
function tabSection(t, sec) {
  const list = sortItems(t.data[sec]);
  const dated = list.filter((x) => x.date), undated = list.filter((x) => !x.date);
  const add = `<button class="row add" data-act="add-item" data-id="${t.id}" data-sec="${sec}">＋ ${esc(SEC[sec].add)}</button>${sec === 'car' ? `<button class="row add" data-act="parked-here" data-id="${t.id}">📍 I parked here</button>` : ''}`;
  // first thing on the page: the ticket or booking itself, which fills in the entry and is kept in Documents
  const pic = `<button class="btn primary block" data-act="add-pic" data-id="${t.id}" data-sec="${sec}" style="margin:0 0 14px">📷 ${esc(Pics.ADD[sec])} (photo or PDF)</button>`;
  if (!list.length) return `${pic}<div class="group">${add}</div><p class="hint">${esc(SEC[sec].empty)}</p>`;
  return `${pic}${dated.length ? `<div class="group">${dated.map((x) => itemCard(t, sec, x)).join('')}</div>` : ''}
    ${undated.length ? `<h2 class="section">${dated.length ? 'No date yet' : SEC[sec].label}</h2><div class="group">${undated.map((x) => itemCard(t, sec, x)).join('')}</div>` : ''}
    <div class="group" style="margin-top:12px">${add}</div>`;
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
  const doSave = async () => {
    if (saving) return; saving = true;
    form.querySelectorAll('input[type=date]').forEach(fixYear);
    try { const r = await onSave(vals(), form); if (r !== false) close(); }
    catch (e) { console.warn('save', e); if (e?.message !== 'view only') toast('Could not save: ' + (e?.message || e), 6000); }
    finally { saving = false; }
  };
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
  if (first && matchMedia('(pointer:fine)').matches) setTimeout(() => first.focus(), 60);
  else if (first) setTimeout(() => first.focus(), 60);
  return { close, form };
}
// A year typed short is saved by the browser as year 6 or 26. "26" means 2026; anything else takes the year that
// puts the date nearest the open trip (or today). Expiry dates are never guessed.
function fixYear(el) {
  const m = /^(\d{4,6})-(\d\d-\d\d)$/.exec(el?.value || ''), y = m ? +m[1] : 0;
  if (!m || (y >= 1900 && y < 2200)) return;
  if (y >= 10 && y < 100) { el.value = `${2000 + y}-${m[2]}`; return; }
  if (/^expir/.test(el.name)) return;
  const near = getTrip(/^#\/trip\/([^/]+)/.exec(location.hash)?.[1])?.data.start || todayISO(), n = +near.slice(0, 4);
  el.value = [n - 1, n, n + 1].map((x) => `${x}-${m[2]}`).sort((a, b) => Math.abs(daysBetween(near, a)) - Math.abs(daysBetween(near, b)))[0];
}
document.addEventListener('focusout', (e) => { if (e.target.matches?.('input[type=date]')) fixYear(e.target); });
const fld = (label, html, cls = '') => `<div class="field ${cls}"><label>${label}</label>${html}</div>`;
const inp = (name, val = '', attrs = '') => `<input name="${name}" value="${esc(val)}" ${attrs}>`;
const sel = (name, opts, val) => `<select name="${name}">${opts.map(([v, l]) => `<option value="${esc(v)}" ${v === val ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
const memberOpts = (tripId, blankLabel) => [['', blankLabel], ...tripMembers(tripId).map((m) => [m.user_id, memberName(m) + (m.user_id === Sync.state.userId ? ' (me)' : '')])];
const shareSwitch = (on, label, hint) => `<div class="group" style="margin-top:14px"><label class="field"><span class="grow" style="text-align:left">${label}</span><input type="checkbox" name="shared" class="switch" ${on ? 'checked' : ''}></label></div>${hint ? `<p class="hint">${hint}</p>` : ''}`;
// Travellers on a trip, each with the name everyone uses (e.g. "Zara") and optionally a full first name
// ("Potchanee"). Anything recorded under either name is shown under the one person.
const tripTravellers = (tripId) => getTrip(tripId)?.data.travellers || [];
function travellerOf(tripId, v) {
  const k = String(v || '').trim().toLowerCase(); if (!k) return null;
  return tripTravellers(tripId).find((x) => x.name.toLowerCase() === k || (x.full || '').toLowerCase() === k || `${x.name} (${x.full})`.toLowerCase() === k)
    || travellerForUser(tripId, memberByName(tripId, k)?.user_id);   // a login's name or email stands for its traveller
}
// Each traveller is one login (email). Set under Travellers ("Login"), or found by name: the traveller's name
// matches the member's name, its first word, or their email (before the @).
const lowS = (v) => String(v || '').trim().toLowerCase();
const memberKeys = (m) => { const n = lowS(m.name), e = lowS(m.email); return [n, n.split(/\s+/)[0], e, e.split('@')[0]].filter(Boolean); };
// "Maged" is magedkilada@gmail.com; "Potchanee" is potchanee.t@…: an email that starts with the name counts too
// How well a login fits a name: 3 exact, 2 the email starts with it, 1 the same but a "+" alias address
// (name+claude@…), 0 not at all. The closest fit wins; a tie links no one.
const memberFit = (m, v) => { const k = lowS(v); if (!k) return 0; if (memberKeys(m).includes(k)) return 3;
  const local = lowS(m.email).split('@')[0]; if (k.length < 3 || !local) return 0;
  return local.startsWith(k) || local.split(/[._+-]/).includes(k) ? (local.includes('+') ? 1 : 2) : 0; };
const memberIs = (m, v) => memberFit(m, v) > 0;
function bestFit(ms, names) {
  const scored = ms.map((m) => [m, Math.max(0, ...names.map((n) => memberFit(m, n)))]).filter(([, f]) => f > 0);
  const top = Math.max(0, ...scored.map(([, f]) => f)), best = scored.filter(([, f]) => f === top);
  return best.length === 1 ? best[0][0] : null;
}
const memberByName = (tripId, k) => bestFit(tripMembers(tripId), [k]);
function travellerUser(tripId, x) {
  if (!x) return null;
  const ms = tripMembers(tripId);
  if (x.uid) return ms.some((m) => m.user_id === x.uid) ? x.uid : null;
  const claimed = new Set(tripTravellers(tripId).map((y) => y.uid).filter((u) => u && u !== '-'));
  const names = (y) => [y.name, y.full, ...(y.aka || [])];
  const m = bestFit(ms.filter((z) => !claimed.has(z.user_id)), names(x));
  if (!m) return null;
  // and no other traveller on the trip fits that login as well or better
  const mine = Math.max(...names(x).map((n) => memberFit(m, n)));
  const rivals = tripTravellers(tripId).filter((y) => y !== x && !y.uid && Math.max(0, ...names(y).map((n) => memberFit(m, n))) >= mine);
  return rivals.length ? null : m.user_id;
}
const travellerForUser = (tripId, uid) => uid ? tripTravellers(tripId).find((x) => travellerUser(tripId, x) === uid) || null : null;
const whoName = (tripId, v) => travellerOf(tripId, v)?.name || v;                       // short name for lists
const whoFull = (tripId, v) => { const x = travellerOf(tripId, v); return x ? (x.full ? `${x.name} (${x.full})` : x.name) : v; };
// Whose booking or plan it is: x.who = traveller ids. Empty = everyone. Not chosen yet: a title or note that starts
// with one traveller's name ("Zara: Bangkok → Vienna", "Zara’s flight home · …") is taken as theirs.
const goers = (t) => (t?.data.travellers || []).filter((p) => p.name && !/^claude$/i.test(p.name.trim()));
function whoOf(t, x) {
  const all = goers(t); if (all.length < 2 || !x) return [];
  let ids = Array.isArray(x.who) ? all.filter((p) => x.who.includes(p.id)).map((p) => p.id) : null;
  if (!ids) {
    const rx = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const starts = (s, p) => [p.name, p.full].filter(Boolean).some((n) => new RegExp(`^\\s*${rx(n.trim())}(?![\\p{L}\\p{N}])(?!\\s*(?:and\\b|&|\\+|,|/|และ))`, 'iu').test(s || ''));
    const p = [x.title || x.text, x.details].map((s) => all.find((y) => starts(s, y))).find(Boolean);
    ids = p ? [p.id] : [];
  }
  return ids.length === all.length ? [] : ids;
}
const whoNames = (t, x) => whoOf(t, x).map((id) => goers(t).find((p) => p.id === id).name).join(' + ');
const whoTag = (t, x) => { const n = whoNames(t, x); return n ? `<div class="meta"><span>👤</span> <span data-no-tr>${esc(n)}</span></div>` : ''; };
// Is it for this traveller (or for everyone)? No traveller = no filter
const isFor = (t, x, pid) => { const w = pid ? whoOf(t, x) : []; return !w.length || w.includes(pid); };
const meOnTrip = (t) => { const me = travellerForUser(t.id, Sync.state.userId); return me && goers(t).includes(me) ? me : null; };
// Whose plans are on screen: mine first, then whoever is tapped. Kept until the app is opened again.
// where: 'next' (Next up) or 'plan' (Itinerary, which can also show Everyone). Someone who is not travelling sees everyone's.
const whoseView = new Map();
function whose(t, where) {
  if (goers(t).length < 2) return '';
  const v = whoseView.get(where + ':' + t.id);
  return v === 'all' || goers(t).some((p) => p.id === v) ? (v === 'all' ? '' : v) : meOnTrip(t)?.id || '';
}
function whoseChips(t, where) {
  const all = goers(t), me = meOnTrip(t), now = whose(t, where); if (all.length < 2) return '';
  const list = [...all].sort((a, b) => (b === me) - (a === me)).map((p) => [p.id, p === me ? 'You' : p.name, p !== me]);
  if (where === 'plan' || !me) list.push(['all', 'Everyone']);
  return `<div class="chips whose" role="group" aria-label="Whose plans to show">${list.map(([id, l, raw]) => { const on = id === (now || 'all'); return `<button type="button" class="chip small ${on ? 'on' : ''}" data-act="whose" data-id="${t.id}" data-where="${where}" data-p="${id}" aria-pressed="${on}"${raw ? ' data-no-tr' : ''}>${esc(l)}</button>`; }).join('')}</div>`;
}
// "Who is it for?": Everyone, or one or more of the travellers. state.who is what gets saved
const whoChips = (t, ids, n = '') => [['', 'Everyone', !ids.length], ...goers(t).map((p) => [p.id, p.name, ids.includes(p.id)])]
  .map(([id, l, on]) => `<button type="button" class="chip ${on ? 'on' : ''}" data-who="${esc(id)}" data-who-n="${n}" aria-pressed="${on}"${id ? ' data-no-tr' : ''}>${esc(l)}</button>`).join('');
const whoPick = (t, ids, id) => { const all = goers(t).length; if (!id) return []; const w = ids.includes(id) ? ids.filter((y) => y !== id) : [...ids, id]; return w.length === all ? [] : w; };
const whoBox = (t, ids) => goers(t).length < 2 ? '' : `<h2 class="section">Who is it for?</h2><div class="chips" data-who-box>${whoChips(t, ids)}</div><p class="hint">Next up and Itinerary show each person their own plans first.</p>`;
function whoBind(form, t, state) {
  const box = $('[data-who-box]', form); if (!box) return;
  box.addEventListener('click', (e) => { const c = e.target.closest('[data-who]'); if (!c) return; state.who = whoPick(t, state.who || whoOf(t, state), c.dataset.who); box.innerHTML = whoChips(t, state.who); });
}
// My travellers: one personal list of the people I travel with, to pick from on every trip. It is kept in
// my preferences (so it follows me to my devices and nobody else sees it), and anyone named on one of my
// trips is in it without being typed again. Removed ones stay as hidden entries so a trip does not bring them back.
const Travellers = (() => {
  const low = (v) => String(v || '').trim().toLowerCase();
  const names = (x) => [x.name, x.full, ...(x.aka || [])].map(low).filter(Boolean);
  const same = (a, b) => low(a.name) === low(b.name) || names(a).includes(low(b.name)) || names(b).includes(low(a.name));
  const find = (list, x) => list.find((y) => low(y.name) === low(x.name)) || list.find((y) => same(y, x));
  const label = (x) => `<div class="title">${esc(x.name)}</div>${x.full ? `<div class="meta">${esc(x.full)}</div>` : ''}`;
  const byName = (a, b) => a.name.localeCompare(b.name);
  function everyone() {
    const list = structuredClone(getPrefs().travellers || []);
    const add = (x) => { const y = find(list, x); if (!y) list.push({ id: x.id || uid(), name: x.name, full: x.full || '' }); else if (!y.full && x.full && low(x.full) !== low(y.name)) y.full = x.full; };
    for (const d of store.docs.values()) if (d.kind === 'trip' && !d.deleted) (d.data.travellers || []).forEach(add);
    // me, unless a traveller on one of my trips already is my login ("Maged" = magedkilada@…)
    const trips = [...store.docs.values()].filter((d) => d.kind === 'trip' && !d.deleted);
    if (myName() !== 'Me' && !trips.some((t) => travellerForUser(t.id, Sync.state.userId))) add({ id: 'me', name: myName() });
    return list;
  }
  const all = () => everyone().filter((x) => !x.hidden).sort(byName);
  // keep people in the list even if the trip they were typed on is deleted later
  async function remember(people) {
    const list = structuredClone(getPrefs().travellers || []); let n = 0;
    for (const p of people) {
      const y = find(list, p);
      if (!y) { list.push({ id: uid(), name: p.name, full: p.full || '' }); n++; }
      else if (y.hidden || (!y.full && p.full)) { delete y.hidden; y.full = y.full || p.full || ''; n++; }
    }
    if (n) await setPrefs((q) => { q.travellers = list; });
  }
  const newHTML = `<div class="group" style="margin-top:14px">${fld('New person', inp('tvName', '', 'placeholder="Name you use, e.g. Zara" autocapitalize="words"'))}${fld('Full first name', inp('tvFull', '', 'placeholder="Only if different, e.g. Potchanee" autocapitalize="words"'))}
    <button type="button" class="row center" data-tv-add>＋ Add to the list</button></div>`;
  const pickerHTML = () => `<div class="group" data-tv-list></div>${newHTML}
    <p class="hint">Tick who is going. The list is yours and is the same for every trip. Ticking someone does not send them the trip — use Share for that.</p>`;
  // Draws the list inside a form; value() gives who is ticked, as travellers of the trip
  function wire(form, current) {
    let list = all(), on = [...current];
    for (const x of current) if (!find(list, x)) list.push({ ...x });   // on this trip, though removed from my list
    const box = $('[data-tv-list]', form), { tvName, tvFull } = form.elements;
    const draw = () => { box.innerHTML = list.map((x) => `<label class="row"><div class="grow">${label(x)}</div><input type="checkbox" class="switch" data-tv="${esc(x.id)}" aria-label="${esc(x.name)}" ${find(on, x) ? 'checked' : ''}></label>`).join('') || '<div class="row muted small" style="cursor:default">No one yet. Add the first person below.</div>'; };
    const tick = (x) => { if (!find(on, x)) on.push({ id: uid(), name: x.name, full: x.full || '' }); };
    const addNew = () => {
      const p = { id: uid(), name: tvName.value.trim(), full: tvFull.value.trim() }; if (!p.name) return false;
      let x = find(list, p); if (!x) { x = p; list.push(x); } else if (!x.full && p.full) x.full = p.full;
      tick(x); tvName.value = ''; tvFull.value = ''; draw(); return true;
    };
    box.addEventListener('change', (e) => {
      const x = list.find((y) => y.id === e.target.dataset.tv); if (!x) return;
      if (e.target.checked) tick(x); else { const y = find(on, x); on = on.filter((z) => z !== y); }
    });
    $('[data-tv-add]', form).addEventListener('click', () => { if (!addNew()) { toast('Type a name first'); tvName.focus(); } });
    for (const el of [tvName, tvFull]) el.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addNew(); } });
    draw();
    return { value() { addNew(); return on; } };   // a name typed but not yet added counts too
  }
  // Only what I changed, so someone another person added meanwhile stays
  const apply = (d, before, after) => {
    const gone = before.filter((x) => !after.includes(x)).map((x) => x.id);
    d.travellers = d.travellers.filter((x) => !gone.includes(x.id));
    after.forEach((x) => { if (!before.includes(x) && !find(d.travellers, x)) d.travellers.push(x); });
  };
  // From the trip page: who is going
  function tripSheet(tripId) {
    const t = getTrip(tripId); if (!t) return;
    const before = t.data.travellers; let pick;
    if (!canEditTrip(tripId)) return sheet({ title: 'Travellers', body: `<div class="group">${before.map((x) => `<div class="row">${`<div class="grow">${label(x)}</div>`}</div>`).join('')}</div>` });
    const ms = tripMembers(tripId);
    const logins = ms.length && before.length ? `<div class="sub" style="margin:14px 4px 6px">Login</div><div class="group">${before.map((x) => fld(esc(x.name),
        sel('uid-' + x.id, [['', 'Not on the app'], ...ms.map((m) => [m.user_id, `${memberName(m)}${m.email ? ' · ' + m.email : ''}${m.user_id === Sync.state.userId ? ' (me)' : ''}`])], travellerUser(tripId, x) || ''))).join('')}</div>
      <p class="hint">Each traveller’s login (their email on the app). Their documents and private files follow them by it. Found by name when you leave it.</p>` : '';
    const party = before.filter((x) => goers(t).includes(x)), partner = (x) => (x.party && party.find((y) => y !== x && y.party === x.party)?.id) || '';
    const couples = party.length < 2 ? '' : `<div class="sub" style="margin:14px 4px 6px">Couples and families</div><div class="group">${party.map((x) => fld(esc(x.name),
        sel('pt-' + x.id, [['', 'On their own'], ...party.filter((y) => y !== x).map((y) => [y.id, `Counts as one with ${y.name}`])], partner(x)))).join('')}</div>
      <p class="hint">People who go together count as one when a change needs approval: one answer is enough, and the latest one counts. Set it for one of them.</p>`;
    sheet({ title: 'Travellers', body: pickerHTML() + logins + couples, onOpen(form) { pick = wire(form, before); },
      async onSave(v) {
        const after = pick.value(); await remember(after);
        const shown = Object.fromEntries(before.map((x) => [x.id, travellerUser(tripId, x) || '']));
        await updateTrip(tripId, (d) => {
          apply(d, before, after);
          for (const x of d.travellers) { const k = 'uid-' + x.id; if (!(k in v)) continue;
            if (v[k] === shown[x.id]) continue;   // unchanged: a link found by name stays found by name
            if (v[k]) { d.travellers.forEach((y) => { if (y !== x && y.uid === v[k]) delete y.uid; }); x.uid = v[k]; } else x.uid = '-'; }   // '-': not on the app
          for (const x of party) { const k = v['pt-' + x.id]; if (k !== undefined && k !== partner(x)) Approvals.join(d.travellers, x.id, k, uid()); }
        });
        render();
      } });
  }
  // Settings: the list itself
  function manage() {
    const list = all();
    sheet({ title: 'My travellers',
      body: `<div class="group">${list.map((x) => `<button type="button" class="row" data-tv-edit="${esc(x.id)}"><span class="lead">👤</span><div class="grow">${label(x)}</div><span class="chev"></span></button>`).join('') || '<div class="row muted small" style="cursor:default">No one yet. Add the first person below.</div>'}</div>${newHTML}
        <p class="hint">The people you travel with, ready to tick on any trip. Only you see this list. People already named on your trips are added by themselves.</p>`,
      onOpen(form, close) {
        const { tvName, tvFull } = form.elements;
        const add = async () => {
          const p = { name: tvName.value.trim(), full: tvFull.value.trim() }; if (!p.name) { toast('Type a name first'); tvName.focus(); return; }
          if (find(all(), p)) { toast(`${p.name} is already in the list`); return; }
          await remember([p]); close(); manage();
        };
        $('[data-tv-add]', form).addEventListener('click', add);
        for (const el of [tvName, tvFull]) el.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } });
        form.addEventListener('click', (e) => { const b = e.target.closest('[data-tv-edit]'); if (b) { close(); edit(list.find((x) => x.id === b.dataset.tvEdit)); } });
      } });
  }
  function edit(x) {
    const put = (fn) => setPrefs((q) => { q.travellers = q.travellers || []; let y = find(q.travellers, x); if (!y) { y = { id: x.id === 'me' ? uid() : x.id, name: x.name, full: x.full || '' }; q.travellers.push(y); } fn(y); });
    sheet({ title: x.name,
      body: `<div class="group">${fld('Name', inp('name', x.name, 'autofocus autocapitalize="words"'))}${fld('Full first name', inp('full', x.full, 'placeholder="Only if different, e.g. Potchanee" autocapitalize="words"'))}</div><p class="hint">Trips you have already made keep the name they have.</p>`,
      async onSave(v) {
        const name = v.name.trim(); if (!name) { toast('Type a name first'); return false; }
        const other = all().find((y) => y.id !== x.id && low(y.name) === low(name)); if (other) { toast(`${name} is already in the list`); return false; }
        await put((y) => { if (low(y.name) !== low(name)) y.aka = [...new Set([...(y.aka || []), y.name])]; y.name = name; y.full = v.full.trim(); });
        manage();
      },
      onDelete: async () => { await put((y) => { y.hidden = true; }); manage(); },
      deleteLabel: 'Remove from my list' });
  }
  const chip = (t) => !t.data.travellers.length && !canEditTrip(t.id) ? '' : `<button class="pass-chip" data-act="trip-travellers" data-id="${t.id}">👥 ${t.data.travellers.length ? `<span data-no-tr>${esc(t.data.travellers.map((x) => x.name).join(', '))}</span>` : '<span>Who is going?</span>'}</button>`;
  return { all, remember, pickerHTML, wire, apply, tripSheet, manage, chip };
})();
function travellerField(tripId, val) {
  const names = [...new Set([...tripTravellers(tripId).map((x) => x.name), myName(), ...tripMembers(tripId).map(memberName)])].filter(Boolean);
  val = whoName(tripId, val);
  return fld('Traveller', `${inp('traveller', val || '', 'list="travellers" placeholder="Who is this for?"')}<datalist id="travellers">${names.map((n) => `<option value="${esc(n)}">`).join('')}</datalist>`);
}

function tripForm(t) {
  const d = t ? t.data : { name: '', destination: '', start: '', end: '', emoji: '✈️' };
  const owner = !t || canManage(t.id);
  const going = t ? t.data.travellers : Travellers.all().filter((x) => x.name === myName()).map((x) => ({ id: uid(), name: x.name, full: x.full || '' }));   // a new trip starts with me on it
  let pick;
  sheet({
    title: t ? 'Edit trip' : 'New trip',
    saveLabel: t ? 'Save' : 'Create',
    body: `<div class="group">${fld('Trip', inp('name', d.name, 'placeholder="e.g. Rome with family" required autofocus'))}${fld('Where', inp('destination', d.destination, 'placeholder="Main city, country"'))}
      ${fld('From', inp('start', d.start, 'type="date"'))}${fld('To', inp('end', d.end, 'type="date"'))}</div>
      <p class="hint">Visiting several places? Add each one with its dates under Weather.</p>
      <h2 class="section">Travellers</h2>
      ${Travellers.pickerHTML()}
      <h2 class="section">Icon</h2><div class="chips" id="emoji-chips">${EMOJIS.map((e) => `<button type="button" class="chip ${e === d.emoji ? 'on' : ''}" data-emoji="${e}">${e}</button>`).join('')}</div><input type="hidden" name="emoji" value="${esc(d.emoji)}">`,
    onOpen(form) {
      pick = Travellers.wire(form, going);
      $('#emoji-chips', form).addEventListener('click', (e) => {
        const b = e.target.closest('[data-emoji]'); if (!b) return;
        $$('.chip', form).forEach((c) => c.classList.toggle('on', c === b)); form.elements.emoji.value = b.dataset.emoji;
      });
      form.elements.start.addEventListener('change', () => { if (!form.elements.end.value || form.elements.end.value < form.elements.start.value) form.elements.end.value = form.elements.start.value; });
    },
    async onSave(v) {
      if (!v.name.trim()) { toast('Give the trip a name'); return false; }
      if (v.end && v.start && v.end < v.start) { toast('“To” is before “From”'); return false; }
      // A wrong year typed in a date makes a trip of hundreds of days: ask before saving it
      if (v.start && v.end && daysBetween(v.start, v.end) > 60 && !confirm(`This trip is ${daysBetween(v.start, v.end) + 1} days long: ${fmtDay(v.start, { day: 'numeric', month: 'short', year: 'numeric' })} to ${fmtDay(v.end, { day: 'numeric', month: 'short', year: 'numeric' })}. Check the years. Save anyway?`)) return false;
      if (!t && v.start && (v.end || v.start) < todayISO() && !confirm(`These dates are in the past (${fmtDay(v.end || v.start, { month: 'short', year: 'numeric' })}). Check the year. Save anyway?`)) return false;
      const f = { name: v.name.trim(), destination: v.destination.trim(), start: v.start, end: v.end || v.start, emoji: v.emoji }, who = pick.value();
      await Travellers.remember(who);
      if (t) await updateTrip(t.id, (x) => {
        // a trip with one destination keeps it in step with the trip's own place and dates
        const single = x.destinations.length <= 1 && (!x.destinations[0] || x.destinations[0].name === x.destination);
        Object.assign(x, f);
        Travellers.apply(x, going, who);
        if (single && f.destination) x.destinations = [{ ...(x.destinations[0] || { id: t.id + '-dest' }), name: f.destination, start: f.start, end: f.end }];
      });
      else { const n = newTrip({ ...f, travellers: who }); await saveDoc(n); location.hash = `#/trip/${n.id}`; }
      render();
    },
    onDelete: !t ? null : owner
      ? async () => {
        const n = tripFiles(t.id).length;
        if (n && !confirm(`This trip holds ${n} document${n === 1 ? '' : 's'} (photos or PDFs, such as passports or tickets). They are deleted with it.\n\nDelete them too?`)) return;
        await deleteTrip(t.id); location.hash = '#/'; toast('Trip deleted');
      }
      : async () => { try { await Sync.removeMember(t.id, Sync.state.userId); location.hash = '#/'; toast('You left the trip'); } catch (e) { toast(e.message, 4000); } },
    deleteLabel: owner ? (t && isShared(t.id) ? 'Delete trip for everyone' : 'Delete trip') : 'Leave this trip',
  });
}

// One form for Transportation, Housing, Activities and Food
function itemForm(tripId, sec, item, prefill, draft) {
  const S = SEC[sec], t = getTrip(tripId);
  if (!t) return;
  const x = draft || (item ? structuredClone(item) : Object.assign({ type: S.types ? S.types[0][0] : '', title: '', from: '', to: '', date: defaultDate(t.data) || '', time: '', endDate: '', endTime: '', place: '', conf: '', link: '', details: '', fileIds: [] }, prefill || {}));
  if (!item && !draft && sec === 'housing' && !prefill?.date && t.data.start) { x.date = t.data.start; x.endDate = t.data.end || ''; }
  x.bring = bringOf(x);
  x.fileIds = splitPapers(x.fileIds).files;   // a passport attached earlier comes off when this is saved; the reminder stays
  const fields = fieldsOf(sec, x.type);
  const twoLoc = sec === 'transport' || (sec === 'car' && x.type !== 'parking');
  const canBring = !(sec === 'car' && x.type === 'parking');
  const pickHTML = () => tripFiles(tripId).filter((f) => !paperType(f.id)).map((f) => `<button type="button" class="chip ${x.fileIds.includes(f.id) ? 'on' : ''}" data-fid="${f.id}">${x.fileIds.includes(f.id) ? '✓' : '＋'} ${isPrivate(f) ? '🔒' : '📎'} ${esc(f.data.title || f.data.name)}</button>`).join('') || '<span class="small muted">No tickets or confirmations on this trip yet.</span>';
  const bringHTML = () => BRING.map(([k, i, l]) => `<button type="button" class="chip ${x.bring.includes(k) ? 'on' : ''}" data-bring="${k}"><span>${i}</span> <span>${l}</span></button>`).join('');
  const locRow = (key, label) => fld(label, `<div class="grow"><div class="small muted" data-loc-label="${key}">${esc(x[key]?.label || 'Found on save')}</div><div class="loc-btns"><button type="button" class="copy-btn" data-open-loc="${key}">Maps ↗</button><button type="button" class="copy-btn" data-find-loc="${key}">Set pin</button></div></div>`);
  const cur = x.currency || Money.localCurrency(t) || settings.home;
  const fieldHTML = ([k, label, kind]) => {
    if (kind === 'textarea') return fld(label, `<textarea name="${k}" rows="3" placeholder="${sec === 'transport' ? 'Baggage, seat, phone number…' : 'Anything useful'}">${esc(x[k])}</textarea>`, 'stack');
    if (kind === 'date' || kind === 'time' || kind === 'datetime-local') return fld(label, inp(k, x[k], `type="${kind}"`));
    if (kind === 'url') return fld(label, inp(k, x[k], 'type="url" placeholder="https://"'));
    if (kind === 'tel') return fld(label, inp(k, x[k], 'type="tel" placeholder="+…"'));
    if (kind === 'money') return fld(label, inp(k, x[k], 'type="number" inputmode="decimal" step="0.01" min="0" placeholder="Optional"') + sel('currency', [...new Set([cur, settings.home, ...CURRENCIES])].map((c) => [c, c]), cur));
    const extra = k === 'conf' ? ' autocapitalize="characters" style="font-family:ui-monospace,Menlo,monospace"' : k === 'title' ? ' autofocus' : '';
    return fld(label, inp(k, x[k], `placeholder="${esc(kind)}"${extra}`));
  };
  const { close } = sheet({
    title: (item ? 'Edit · ' : 'New · ') + S.label,
    body: `<div data-pic-note></div>${S.types ? `<div class="chips" id="types">${S.types.map(([k, i, l]) => `<button type="button" class="chip ${k === x.type ? 'on' : ''}" data-type="${k}">${i} ${l}</button>`).join('')}</div><input type="hidden" name="type" value="${esc(x.type)}">` : ''}
      <div class="group">${fields.map(fieldHTML).join('')}</div>
      ${whoBox(t, whoOf(t, x))}
      <h2 class="section">On the map</h2>
      <div class="group">${twoLoc ? locRow('loc', sec === 'car' ? 'Pick-up' : 'From') + locRow('loc2', sec === 'car' ? 'Drop-off' : 'To') : locRow('loc', 'Location')}</div>
      <p class="hint">Looked up once from the ${sec === 'transport' ? 'From / To' : 'address or name'} when you save. Tap Set pin to pick the right place, or paste an Apple / Google Maps link as the address.</p>
      <h2 class="section">${sec === 'car' && x.type === 'parking' ? 'Photo of the spot / ticket' : 'Documents'}</h2>
        ${sec === 'car' && x.type === 'parking' ? '' : '<p class="hint">Tap to attach a ticket or confirmation (✓ = attached). Passports, IDs, visas and insurance stay under Documents.</p>'}
        <div class="chips" id="file-pick">${pickHTML()}</div>
        ${canBring ? `<h2 class="section">Remind to bring</h2><div class="chips" id="bring-pick">${bringHTML()}</div>` : ''}
        <div class="toolbar"><button type="button" class="btn" data-upload-here>＋ ${sec === 'car' && x.type === 'parking' ? 'Add photo' : sec === 'food' ? 'Add picture of the reservation' : 'Add ticket or confirmation'}</button></div>`,
    onOpen(form) {
      whoBind(form, t, x);
      $('#types', form)?.addEventListener('click', (e) => {
        const c = e.target.closest('[data-type]'); if (!c) return;
        if (S.fieldsByType && c.dataset.type !== x.type) {       // different fields: reopen with what was typed so far
          const v = Object.fromEntries(new FormData(form).entries());
          close(); itemForm(tripId, sec, item, null, { ...x, ...v, type: c.dataset.type }); return;
        }
        $$('#types .chip', form).forEach((y) => y.classList.toggle('on', y === c)); form.elements.type.value = c.dataset.type;
      });
      $('#file-pick', form)?.addEventListener('click', (e) => {
        const c = e.target.closest('[data-fid]'); if (!c) return;
        const id = c.dataset.fid;
        x.fileIds = x.fileIds.includes(id) ? x.fileIds.filter((y) => y !== id) : [...x.fileIds, id];
        $('#file-pick', form).innerHTML = pickHTML();
      });
      $('#bring-pick', form)?.addEventListener('click', (e) => {
        const c = e.target.closest('[data-bring]'); if (!c) return;
        const k = c.dataset.bring;
        x.bring = x.bring.includes(k) ? x.bring.filter((y) => y !== k) : [...x.bring, k];
        $('#bring-pick', form).innerHTML = bringHTML();
      });
      $('[data-upload-here]', form)?.addEventListener('click', () => {
        Docs.uploadSheet(tripId, { docType: sec === 'transport' ? 'ticket' : sec === 'car' && x.type === 'parking' ? 'other' : 'booking', title: form.elements.title.value || (x.type === 'parking' ? 'Parking spot' : '') }, async (all) => {
          attachTo(x, all); const ids = splitPapers(all).files;
          $('#file-pick', form).innerHTML = pickHTML(); if ($('#bring-pick', form)) $('#bring-pick', form).innerHTML = bringHTML();
          if (!ids.length) { toast('Kept under Documents, with a reminder to bring it', 4000); return; }
          if (!(sec === 'car' && x.type === 'parking') && await Pics.fillForm(form, tripId, sec, item, ids)) x.filled = true;
        });
      });
      form.addEventListener('click', (e) => {
        const b = e.target.closest('[data-find-loc], [data-open-loc]'); if (!b) return;
        const key = b.dataset.findLoc || b.dataset.openLoc;
        const el = (n) => form.elements[n]?.value || '';
        const q = sec === 'transport' ? (key === 'loc' ? el('from') : el('to')) : key === 'loc2' ? (el('dropPlace') || el('place')) : (el('place') || el('title'));
        if (b.dataset.openLoc) {
          const link = q.match(/https?:\/\/\S+/)?.[0];
          if (link) Places.openMaps(link);
          else if (q.trim()) Places.openMaps(Places.addressURL(sec, key === 'loc' ? el('title') : '', q.trim()));
          else if (x[key]) Places.openMaps(Places.mapsURL(x[key], x[key].label));
          else toast('Add an address first');
          return;
        }
        Places.pickLocation(q, t.data, (loc) => { x[key] = loc; x[key + 'Q'] = '__manual'; $(`[data-loc-label="${key}"]`, form).textContent = loc ? loc.label : 'Not set'; });
      });
      const dEl = form.elements.date, eEl = form.elements.endDate;
      if (dEl && eEl) dEl.addEventListener('change', () => { if (eEl.value && eEl.value < dEl.value) eEl.value = dEl.value; });
    },
    async onSave(v) {
      if (!Object.entries(v).some(([k, val]) => k !== 'type' && k !== 'currency' && String(val).trim())) { toast('Nothing to save yet'); return false; }
      const it = { id: item?.id || uid(), fileIds: x.fileIds };
      if (canBring && (x.bring.length || item?.bring)) it.bring = x.bring;
      if (S.types) it.type = v.type;
      for (const [k] of fields) it[k] = String(v[k] ?? '').trim();
      if (v.currency) it.currency = v.currency;
      if (x.who) it.who = x.who;
      for (const k of ['loc', 'loc2', 'locQ', 'loc2Q', 'parkedAt']) if (x[k] !== undefined) it[k] = x[k];
      if (sec === 'transport' && !it.title && !it.from && !it.to && !it.conf) { toast('Add a title, a route or a confirmation number'); return false; }
      // typed in new, but the place is on the trip already (planned, not booked yet): update it or add a second one?
      const twin = !item && it.type !== 'parking' && Pics.existing(getTrip(tripId), sec, it);
      if (twin) {
        const a = await Pics.askTwin(twin, sec, it);
        if (!a) return false;
        if (a === 'update') {
          const y = await Pics.update(tripId, sec, twin.id, it, it.fileIds);
          Places.autoLocate(tripId, sec, twin.id);
          render(); Pics.told(tripId, [{ sec, updated: true, ...y }]); offerTodoTicks(tripId, [{ sec, ...y }]);
          return;
        }
      }
      await updateTrip(tripId, (d) => {
        if (item) d[sec] = d[sec].map((y) => y.id === item.id ? { ...y, ...it } : y); else d[sec].push(it);
      });
      Places.autoLocate(tripId, sec, it.id);
      render();
      if (x.filled) Pics.told(tripId, [{ sec, updated: !!item, ...it }]);
      if (!item || x.filled) offerTodoTicks(tripId, [{ sec, ...it }]);
    },
    onDelete: item ? async () => {
      await updateTrip(tripId, (d) => { d[sec] = d[sec].filter((y) => y.id !== item.id); });
      // a booking that is cancelled usually takes its ticket / voucher with it — but a file may also be
      // attached to another booking, so only the ones nothing else uses are offered
      const td = getTrip(tripId)?.data;
      const others = new Set([...(td ? SEC_KEYS.flatMap((k) => td[k].flatMap((y) => y.fileIds || [])) : []), td?.cover?.fileId,
        ...[...store.docs.values()].filter((x) => x.kind === 'item' && !x.deleted && x.data.tripId === tripId && x.data.fileId).map((x) => x.data.fileId)]);
      const files = (item.fileIds || []).map((id) => store.docs.get(id)).filter((f) => f && !f.deleted && !others.has(f.id) && (isMineDoc(f) || !isPrivate(f)));
      if (files.length && confirm(`Also delete the ${files.length === 1 ? 'document' : files.length + ' documents'} attached to it?\n\n${files.map((f) => '• ' + (f.data.title || f.data.name)).join('\n')}\n\nCancel = keep ${files.length === 1 ? 'it' : 'them'} in Documents.`)) await Docs.deleteFiles(files.map((f) => f.id));
      render();
    } : null,
  });
}
// "I parked here": the location is read only when the button is tapped (the browser asks permission then)
function parkedHere(tripId) {
  if (!navigator.geolocation) return toast('This browser can’t share your location');
  toast('Finding where you are…', 6000);
  navigator.geolocation.getCurrentPosition((pos) => {
    const now = new Date();
    const loc = { lat: +pos.coords.latitude.toFixed(6), lon: +pos.coords.longitude.toFixed(6), label: `Parked here (±${Math.round(pos.coords.accuracy)} m)` };
    toast('Location saved — add the level or bay if you like');
    itemForm(tripId, 'car', null, null, { type: 'parking', title: 'Parked car', place: '', date: isoOf(now), time: `${pad(now.getHours())}:${pad(now.getMinutes())}`, endDate: '', endTime: '', spot: '', paidUntil: '', conf: '', price: '', details: '', fileIds: [], loc, locQ: '__manual', parkedAt: Date.now() });
  }, (err) => toast(err.code === 1 ? 'Location permission was declined — you can type the address instead' : 'Couldn’t get your location — try again outside', 4500), { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 });
}

// ---------------------------------------------------------------- checklists: To-do, Packing, Shopping
function checkRow(t, list, x, meta = '', extra = '') {
  return `<div class="row checkrow ${x.done ? 'done' : ''}" data-act="toggle" data-list="${list}" data-id="${t.id}" data-item="${x.id}" role="checkbox" aria-checked="${!!x.done}" tabindex="0">
    <span class="check">${x.done ? '✓' : ''}</span><div class="grow"><div class="title">${esc(x.text)}</div>${meta}</div>${extra}
    <button class="edit-mini" data-act="edit-${list}" data-id="${t.id}" data-item="${x.id}" aria-label="Edit">⋯</button></div>`;
}
// To-do and Shopping: a ticked item stays in its place with a line through it; it only goes when Remove is tapped
const removeDone = (t, list, x) => x.done ? `<button class="copy-btn danger" data-act="remove-done" data-list="${list}" data-id="${t.id}" data-item="${x.id}" aria-label="Remove “${esc(x.text)}”">Remove</button>` : '';
const removeAllDone = (t, list, word) => { const n = (list === 'shopping' ? shopList(t) : t.data[list]).filter((x) => x.done).length; return n ? `<div class="toolbar"><button class="btn" data-act="remove-all-done" data-list="${list}" data-id="${t.id}">Remove all ${word} (${n})</button></div>` : ''; };
const progress = (list, word) => list.length ? `<div class="sub" style="margin:0 4px">${list.filter((x) => x.done).length} of ${list.length} ${word}</div><div class="progress"><i style="width:${100 * list.filter((x) => x.done).length / list.length}%"></i></div>` : '';
// A text box that starts as one line and grows with what is typed; Enter saves, as in a one-line box
const growBox = (el) => { el.style.height = 'auto'; el.style.height = el.scrollHeight + 'px'; };
document.addEventListener('input', (e) => { if (e.target.matches?.('textarea.oneline')) growBox(e.target); });
document.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing && e.target.matches?.('textarea.oneline')) { e.preventDefault(); e.target.form.requestSubmit(); } });
const addBar = (t, form, ph, extra = '') => `<div class="group" style="margin-top:14px"><form class="field add-bar" data-form="${form}" data-id="${t.id}"><textarea class="oneline" name="text" rows="1" placeholder="${ph}" autocomplete="off" enterkeyhint="done"></textarea>${extra}<button class="copy-btn" type="submit">Add</button></form></div>`;

VIEWS.todo = (t) => {
  const p = t.data.todo;
  const all = [...p].sort((a, b) => (a.due || '9').localeCompare(b.due || '9'));
  const meta = (x) => x.due ? `<div class="meta" style="${!x.done && x.due < todayISO() ? 'color:var(--red)' : ''}">by ${esc(fmtDay(x.due))}</div>` : '';
  return `${progress(p, 'done')}
    ${all.length ? `<div class="group" style="margin-top:10px">${all.map((x) => checkRow(t, 'todo', x, meta(x), removeDone(t, 'todo', x))).join('')}</div>` : ''}
    ${removeAllDone(t, 'todo', 'done')}
    ${addBar(t, 'add-todo', 'Add a to-do… (e.g. renew passport)')}
    ${Places.offlineMapSuggestion(t)}
    <p class="hint">Things to do before or during the trip. Tap one to tick it off; tap again to untick. Tap ⋯ to give one a date — it then shows on the Itinerary and Calendar.</p>`;
};
// Each traveller packs from their own list (x.who = traveller ids, as on bookings; none = for everyone).
// On a trip with two or more travellers the page is one folding list per person, mine first and open,
// then "For everyone" (also open: it holds most items, and folded it looked like an empty list). Whether a list is open is my own choice, per trip (prefs.collapsed, key pack-flip-<id>; "For everyone" is pack-flip-for-all, so a fold opened under v116 is not flipped shut).
const packFor = (t) => meOnTrip(t)?.id || '';
const myPacking = (t, pid = packFor(t)) => t.data.packing.filter((x) => isFor(t, x, pid));
VIEWS.packing = (t) => {
  const all = t.data.packing, people = goers(t), me = meOnTrip(t);
  const byCat = (p) => [...new Set(p.map((x) => x.cat || 'Other'))].sort((a, b) => (PACK_CATS.indexOf(a) + 1 || 99) - (PACK_CATS.indexOf(b) + 1 || 99))
    .map((c) => `<h2 class="section">${esc(c)}</h2><div class="group">${p.filter((x) => (x.cat || 'Other') === c).map((x) => checkRow(t, 'packing', x)).join('')}</div>`).join('');
  const tools = `<div class="toolbar"><button class="btn" data-act="use-template" data-id="${t.id}">Add from template</button>
      ${all.length ? `<button class="btn" data-act="save-template" data-id="${t.id}">Save as template</button><button class="btn" data-act="untick" data-id="${t.id}">Untick all</button>` : ''}</div>
    <p class="hint">Passport, tickets and other papers have their own checklist under Documents.</p>`;
  const catSel = `<select name="cat" aria-label="Category">${PACK_CATS.map((c) => `<option>${c}</option>`).join('')}</select>`;
  if (people.length < 2) return `${progress(all, 'packed')}${Places.packingHints(t)}${byCat(all)}${addBar(t, 'add-packing', 'Add item…', catSel)}${tools}`;
  const flipped = getPrefs().collapsed?.[t.id] || [];
  const order = [...people].sort((a, b) => (b === me) - (a === me));
  const lists = [...order.map((p) => [p.id, p.name, all.filter((x) => { const w = whoOf(t, x); return w.length && w.includes(p.id); }), p === me || !me]),
    ['for-all', 'For everyone', all.filter((x) => !whoOf(t, x).length), true]].filter(([id, , p]) => p.length || id === me?.id || id === 'for-all'); // someone else's empty list is left out (e.g. a traveller who lives there); "Whose list" below can still start one
  const fold = ([id, label, p, openByDefault]) => {
    const open = openByDefault !== flipped.includes('pack-flip-' + id);
    const done = p.filter((x) => x.done).length;
    return `<div class="group" style="margin:16px 0 ${open ? 6 : 0}px"><button class="row" data-act="collapse" data-id="${t.id}" data-key="pack-flip-${esc(id)}" aria-expanded="${open}"><span class="lead">🧳</span><div class="grow"><div class="title"><b${id === 'for-all' ? '' : ' data-no-tr'}>${esc(label)}</b>${me && id === me.id ? ' <span>(you)</span>' : ''}</div><div class="meta">${p.length ? `${done} of ${p.length} packed` : 'Nothing on it yet'}</div></div><span class="tg-chev">${open ? 'Hide' : 'Show'}<span class="ar">${open ? '▾' : '▸'}</span></span></button></div>${open ? byCat(p) : ''}`;
  };
  const forSel = `<select name="pfor" aria-label="Whose list">${order.map((p) => `<option value="${esc(p.id)}"${p === me ? ' selected' : ''}>${esc(p.name)}</option>`).join('')}<option value=""${me ? '' : ' selected'}>Everyone</option></select>`;
  return `${Places.packingHints(t)}${lists.map(fold).join('')}${addBar(t, 'add-packing', 'Add item…', catSel + forSel)}${tools}`;
};
// Who a shopping item can be for: the trip's travellers, or (none listed yet) its members
const shopPeople = (tripId) => { const tr = tripTravellers(tripId).map((x) => x.name); return tr.length ? tr : [...new Set([myName(), ...tripMembers(tripId).map(memberName)])].filter(Boolean); };
// "Hormone for Zara" names its person; "gift for the office" names nobody on the trip
const shopFor = (tripId, text) => shopPeople(tripId).find((n) => new RegExp(`(^|\\s)for ${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'iu').test(text)) || '';
// A group called "For Zara" is the person's own heading, not a separate group
const shopCatPerson = (tripId, cat) => shopPeople(tripId).find((n) => `for ${n}`.toLowerCase() === String(cat || '').trim().toLowerCase()) || '';
const shopWhom = (tripId, x) => whoName(tripId, x.forWhom) || shopCatPerson(tripId, x.cat);
const shopCat = (tripId, x) => shopCatPerson(tripId, x.cat) ? '' : x.cat || '';
const newShop = (tripId, text, forWhom) => ({ id: uid(), text, done: false, forWhom: forWhom || shopFor(tripId, text), addedBy: Sync.state.userId || '' });
// "Only me" shopping items (e.g. a gift for someone on the trip) are private rows of their own, which the
// database shows only to whoever added them (as private documents). Shared items stay inside the trip.
const myShop = (tripId) => tripItems(tripId, 'myshop').filter(isMineDoc).map((d) => ({ ...d.data, id: d.id, priv: true }));
const shopList = (t) => [...t.data.shopping, ...myShop(t.id)];
const isPrivShop = (id) => { const d = store.docs.get(id); return !!d && d.kind === 'item' && d.data.section === 'myshop'; };
const shopFields = (x) => { const { id, priv, tripId, section, added, expenseId, ...rest } = x; return rest; };
VIEWS.shopping = (t) => {
  const p = shopList(t);
  const people = Object.fromEntries(tripMembers(t.id).map((m) => [m.user_id, memberName(m)]));
  const meta = (x, underPerson) => {
    const bits = [x.priv && '🔒 Only you can see this', !underPerson && x.forWhom && `for ${whoName(t.id, x.forWhom)}`, x.price && `≈ ${fmtMoney(+x.price, x.currency || settings.home)}`, x.buyer && `${people[x.buyer] || 'someone'} buys`, x.due && !x.done && `by ${fmtDay(x.due)}`, x.addedBy && x.addedBy !== Sync.state.userId && people[x.addedBy] && `added by ${people[x.addedBy]}`].filter(Boolean);
    return `${bits.length ? `<div class="meta">${esc(bits.join(' · '))}</div>` : ''}${x.where ? `<div class="meta where">${esc(`at ${x.where}`)}</div>` : ''}${x.notes ? `<div class="meta notes">${linkify(x.notes)}</div>` : ''}${x.expenseId ? '<div class="meta">✓ in Expenses</div>' : ''}${x.done ? `<div class="shop-acts">${!x.expenseId && !x.priv ? `<button class="copy-btn" data-act="shop-expense" data-id="${t.id}" data-item="${x.id}">Log as expense</button>` : ''}${removeDone(t, 'shopping', x)}</div>` : ''}`;
  };
  return `${progress(p, 'bought')}
    ${(() => {
      const who = shopPeople(t.id), key = (x) => { const c = shopCat(t.id, x), w = shopWhom(t.id, x); return c ? `c:${c}` : who.includes(w) ? `p:${w}` : 'c:'; };
      const keys = [...who.map((n) => `p:${n}`), ...new Set(p.map(key).filter((k) => k[0] === 'c' && k !== 'c:')), 'c:'];
      return keys.map((k) => {
        const rows = p.filter((x) => key(x) === k), name = k.slice(2), person = k[0] === 'p';
        if (!rows.length && !person) return '';
        return `<div class="shop-head"><span class="sub">${person ? `For ${esc(name)}` : esc(name || 'Other')}</span>${canEditTrip(t.id) ? `<button class="copy-btn" data-act="new-shopping" data-id="${t.id}" data-who="${person ? esc(name) : ''}" data-cat="${person ? '' : esc(name)}">+ Add</button>` : ''}</div>
          ${rows.length ? `<div class="group">${rows.map((x) => checkRow(t, 'shopping', x, meta(x, person))).join('')}</div>` : person && !p.some((x) => shopWhom(t.id, x) === name) ? '<p class="hint shop-empty">Nothing on it yet</p>' : ''}`;
      }).join('');
    })()}
    ${removeAllDone(t, 'shopping', 'bought')}
    ${addBar(t, 'add-shopping', 'Add item…', `<select name="who" aria-label="For">${[['', 'For anyone'], ...shopPeople(t.id).map((n) => [n, `For ${n}`])].map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join('')}</select>`)}
    <p class="hint">Everyone on the trip can add for anyone, and change or remove any item. Tap ⋯ to change who it’s for, where to buy, a rough price and who’s buying. Once ticked, “Log as expense” fills in an expense for you to check.</p>
    <p class="hint">🔒 To keep an item to yourself, such as a gift, tap ⋯ and turn on “Only me”. No one else on the trip can see it.</p>`;
};
function todoForm(tripId, item) {
  if (!item) return;
  sheet({
    title: 'Edit to-do',
    body: `<div class="group">${fld('To-do', inp('text', item.text, 'autofocus'))}${fld('Date', inp('due', item.due || '', 'type="date"'))}</div>`,
    async onSave(v) { if (!v.text.trim()) return false; await updateTrip(tripId, (d) => { d.todo = d.todo.map((x) => x.id === item.id ? { ...x, text: v.text.trim(), due: v.due } : x); }); render(); },
    onDelete: async () => { await updateTrip(tripId, (d) => { d.todo = d.todo.filter((x) => x.id !== item.id); }); render(); },
  });
}
function packForm(tripId, item) {
  const t = getTrip(tripId), state = { ...item };
  sheet({
    title: 'Edit item',
    body: `<div class="group">${fld('Item', inp('text', item.text, 'autofocus'))}${fld('Category', sel('cat', PACK_CATS.map((c) => [c, c]), item.cat || 'Other'))}</div>${goers(t).length < 2 ? '' : `<h2 class="section">Whose list?</h2><div class="chips" data-who-box>${whoChips(t, whoOf(t, item))}</div>`}`,
    onOpen(form) { whoBind(form, t, state); },
    async onSave(v) {
      if (!v.text.trim()) return false;
      const who = state.who ?? whoOf(t, item);
      await updateTrip(tripId, (d) => { d.packing = d.packing.map((x) => { if (x.id !== item.id) return x; const y = { ...x, text: v.text.trim(), cat: v.cat }; if (who.length) y.who = who; else delete y.who; return y; }); });
      render();
    },
    onDelete: async () => { await updateTrip(tripId, (d) => { d.packing = d.packing.filter((x) => x.id !== item.id); }); render(); },
  });
}
function shopForm(tripId, item, preset = {}) {
  const t = getTrip(tripId), isNew = !item;
  item = item || { text: '', ...preset };
  const people = shopPeople(tripId), whom = shopWhom(tripId, item), other = whom && !people.includes(whom);
  const cur = item.currency || Money.localCurrency(t) || settings.home;
  sheet({
    title: 'Shopping item',
    onOpen: (form) => growBox(form.elements.text),
    body: `<div class="group">${fld('Item', `<textarea class="oneline" name="text" rows="1" autofocus>${esc(item.text)}</textarea>`, 'stack')}${fld('For', sel('who', [['', 'Anyone'], ...people.map((n) => [n, n]), ['*', 'Someone else…']], other ? '*' : whom))}
      <div data-who-other ${other ? '' : 'hidden'}>${fld('Name', inp('forWhom', other ? whom : '', 'placeholder="e.g. Mum, the office"'))}</div>
      ${fld('Group', `${inp('cat', shopCat(tripId, item), 'list="shop-cats" placeholder="e.g. Electronics (optional)"')}<datalist id="shop-cats">${[...new Set(t.data.shopping.map((x) => shopCat(tripId, x)).filter(Boolean))].map((c) => `<option value="${esc(c)}">`).join('')}</datalist>`)}
      ${fld('Where', inp('where', item.where || '', 'placeholder="Shop or area"'))}${fld('Needed by', inp('due', item.due || '', 'type="date"'))}
      ${fld('Price (est.)', inp('price', item.price || '', 'type="number" inputmode="decimal" step="0.01" min="0"'))}
      ${fld('Currency', sel('currency', [...new Set([cur, settings.home, ...CURRENCIES])].map((c) => [c, c]), cur))}
      ${tripMembers(tripId).length ? fld('Who buys', sel('buyer', memberOpts(tripId, 'Anyone'), item.buyer || '')) : ''}</div>
      <div class="group" style="margin-top:12px">${fld('Notes', `<textarea name="notes" rows="2" placeholder="Size, model, voltage…">${esc(item.notes || '')}</textarea>`, 'stack')}</div>
      <div class="group" style="margin-top:12px"><label class="field"><span class="grow" style="text-align:left">🔒 Only me</span><input type="checkbox" name="priv" class="switch" ${item.priv ? 'checked' : ''}></label></div>
      <p class="hint">Only you will see this item, for example a gift for someone on the trip. It is not counted in Expenses.</p>`,
    async onSave(v) {
      if (!v.text.trim()) return false;
      const set = (x) => ({ ...x, text: v.text.replace(/\s+/g, ' ').trim(), forWhom: v.who === '*' ? v.forWhom.trim() : v.who, cat: v.cat.trim(), where: v.where.trim(), due: v.due, notes: v.notes.trim(), price: v.price, currency: v.currency, buyer: v.buyer ?? x.buyer ?? '' });
      const priv = !!v.priv;
      if (priv && item.priv) await updateItem(item.id, (d) => Object.assign(d, set(d)));
      else if (priv) {   // new private item, or a shared one made private: it leaves the shared list
        const { id, ...base } = isNew ? newShop(tripId, '') : shopFields(item);
        await newItem(tripId, 'myshop', set(base), 'private');
        if (!isNew) await updateTrip(tripId, (d) => { d.shopping = d.shopping.filter((x) => x.id !== item.id); });
      } else if (item.priv) {   // shared again: everyone sees it from now on
        const doc = store.docs.get(item.id);
        await updateTrip(tripId, (d) => { d.shopping.push(set({ ...shopFields(item), id: uid() })); });
        if (doc) await saveDoc({ ...doc, deleted: true });
      } else await updateTrip(tripId, (d) => { if (isNew) d.shopping.push(set(newShop(tripId, v.text.trim()))); else d.shopping = d.shopping.map((x) => x.id === item.id ? set(x) : x); });
      render();
    },
    onDelete: isNew ? null : async () => {
      if (item.priv) { const doc = store.docs.get(item.id); if (doc) await saveDoc({ ...doc, deleted: true }); }
      else await updateTrip(tripId, (d) => { d.shopping = d.shopping.filter((x) => x.id !== item.id); });
      render();
    },
  });
}

function templatePicker(tripId, type = 'packing', onPick) {
  const list = templates(type);
  sheet({
    title: type === 'documents' ? 'Document checklists' : 'Packing templates',
    body: list.length ? `<div class="group">${list.map((tp) => `<button type="button" class="row" data-tpl="${tp.id}"><div class="grow"><div class="title">${esc(tp.data.name)}</div><div class="meta">${tp.data.items.length} items</div></div><span class="chev"></span></button>`).join('')}</div><p class="hint">Items already on the list are skipped.</p>`
      : '<div class="empty">No templates yet. Build a list, then tap “Save as template”.</div>',
    onOpen(form, close) {
      form.addEventListener('click', async (e) => {
        const b = e.target.closest('[data-tpl]'); if (!b) return;
        const tp = store.docs.get(b.dataset.tpl);
        close();
        if (onPick) return onPick(tp);
        let added = 0;
        await updateTrip(tripId, (d) => {
          const pid = packFor(getTrip(tripId));
          const have = new Set(d.packing.filter((x) => isFor(getTrip(tripId), x, pid)).map((x) => x.text.toLowerCase()));
          tp.data.items.forEach((it) => { if (!have.has(it.text.toLowerCase())) { d.packing.push({ id: uid(), text: it.text, cat: it.cat || 'Other', done: false, ...(pid ? { who: [pid] } : {}) }); added++; } });
        });
        render(); toast(`${added} item${added === 1 ? '' : 's'} added`);
      });
    },
  });
}
function saveTemplate(items, type = 'packing') {
  if (!items.length) return toast('The list is empty');
  sheet({
    title: 'Save as template',
    body: `<div class="group">${fld('Name', inp('name', '', 'placeholder="e.g. Beach week, Conference" autofocus required'))}</div><p class="hint">Saves the ${items.length} items (not their ticks or personal details) for future trips.</p>`,
    async onSave(v) {
      if (!v.name.trim()) return false;
      await saveDoc({ id: uid(), kind: 'template', deleted: false, data: { name: v.name.trim(), type, items: items.map((x) => ({ id: uid(), text: x.text, cat: x.cat || 'Other' })) } });
      toast('Template saved');
    },
  });
}

// ---------------------------------------------------------------- Notes (several per trip)
function renderNoteBody(n, tripId) {
  return (n.body || '').split('\n').map((line, i) => {
    const m = /^\s*[-*]\s\[( |x|X)\]\s?(.*)$/.exec(line);
    if (m) return `<div class="note-line ck" data-act="note-check" data-id="${tripId}" data-item="${n.id}" data-line="${i}" role="checkbox" aria-checked="${m[1] !== ' '}" tabindex="0"><span class="check sm">${m[1] !== ' ' ? '✓' : ''}</span><span class="${m[1] !== ' ' ? 'muted strike' : ''}">${linkify(m[2])}</span></div>`;
    const b = /^\s*[-*•]\s+(.*)$/.exec(line);
    if (b) return `<div class="note-line bullet">${linkify(b[1])}</div>`;
    return line.trim() ? `<div class="note-line">${linkify(line)}</div>` : '<div class="note-gap"></div>';
  }).join('');
}
VIEWS.notes = (t) => {
  const list = [...t.data.notebook].sort((a, b) => (b.updated || 0) - (a.updated || 0));
  return `${list.map((n) => `<div class="group note-card"><div class="row" data-act="edit-note" data-id="${t.id}" data-item="${n.id}" role="button" tabindex="0"><div class="grow"><div class="title"><b>${esc(n.title || 'Untitled')}</b></div><div class="meta">${n.updated ? 'Edited ' + esc(new Date(n.updated).toLocaleDateString(I18N.locale)) : ''}${n.by ? ' · ' + esc(n.by) : ''}</div></div><span class="muted small">Edit</span></div>
      <div class="note-body">${renderNoteBody(n, t.id)}</div></div>`).join('')}
    <div class="group" style="margin-top:12px"><button class="row add" data-act="add-note" data-id="${t.id}">＋ New note</button></div>
    <p class="hint">Write “- [ ] item” for a tickable checklist and “- item” for bullets. Links open with a tap.${isShared(t.id) ? ' Everyone on this trip can see and edit notes.' : ''}</p>`;
};
function noteForm(tripId, note) {
  const n = note || { title: '', body: '' };
  sheet({
    title: note ? 'Edit note' : 'New note',
    body: `<div class="group">${fld('Title', inp('title', n.title, `placeholder="e.g. Restaurant tips" ${note ? '' : 'autofocus'}`))}</div>
      <textarea class="notes" name="body" style="margin-top:12px;min-height:45vh" placeholder="Write anything…&#10;- [ ] checklist item&#10;- bullet">${esc(n.body)}</textarea>`,
    async onSave(v) {
      if (!v.title.trim() && !v.body.trim()) return note ? undefined : false;
      await updateTrip(tripId, (d) => {
        const it = { id: note?.id || uid(), title: v.title.trim(), body: v.body, updated: Date.now(), by: isShared(tripId) ? myName() : '' };
        if (note) d.notebook = d.notebook.map((x) => x.id === note.id ? it : x); else d.notebook.push(it);
      });
      render();
    },
    onDelete: note ? async () => { await updateTrip(tripId, (d) => { d.notebook = d.notebook.filter((x) => x.id !== note.id); }); render(); } : null,
  });
}

// ---------------------------------------------------------------- quick add
const QA_KINDS = [['transport', '🚆 Transport'], ['car', '🚗 Car / parking'], ['housing', '🏨 Housing'], ['activities', '🎟 Activity'], ['food', '🍽 Food'], ['todo', '✅ To-do'], ['packing', '🧳 Pack'], ['shopping', '🛍 Buy'], ['expense', '💵 Expense'], ['note', '📝 Note']];
function quickAdd() {
  const all = trips().filter((t) => canEditTrip(t.id)).sort((a, b) => (a.data.start || '9').localeCompare(b.data.start || '9'));
  if (!all.length) return tripForm(null);
  const r = route();
  const tripId = r.view === 'trip' ? r.id : defaultTripId();
  const fromTab = { car: 'car', transport: 'transport', housing: 'housing', activities: 'activities', food: 'food', todo: 'todo', packing: 'packing', shopping: 'shopping', expenses: 'expense', notes: 'note' }[r.sec];
  let kind = fromTab || 'note', manual = false;
  sheet({
    title: 'Quick add',
    saveLabel: 'Add',
    body: `<textarea class="qa-input" name="text" placeholder="Type anything…  e.g.\n“Flight MS777 conf XK7Q2P 3 June 10:15”\n“Dinner at Roscioli 8pm”   “Taxi 250 EGP”\n“pack sunscreen”   “buy gift for Mum”" autofocus></textarea>
      ${pickButtons()}
      <div class="chips" id="qa-kinds">${QA_KINDS.map(([k, l]) => `<button type="button" class="chip" data-kind="${k}">${l}</button>`).join('')}</div>
      <div class="group">${fld('Trip', sel('trip', all.map((t) => [t.id, `${t.data.emoji || ''} ${t.data.name}`]), tripId))}</div>
      <p class="hint">The section is guessed as you type — tap another to change it.</p>
      <div class="group" style="margin-top:14px"><button type="button" class="row add" data-new-trip>＋ New trip instead</button></div>`,
    onOpen(form, close) {
      const paint = () => $$('#qa-kinds .chip', form).forEach((c) => c.classList.toggle('on', c.dataset.kind === kind));
      paint();
      const ta = form.elements.text;
      ta.addEventListener('input', () => { if (!manual) { const g = Parse.guess(ta.value); kind = g !== 'note' ? g : fromTab === 'expense' && Money.bareAmount(ta.value) == null ? 'note' : fromTab || 'note'; paint(); } });
      $('#qa-kinds', form).addEventListener('click', (e) => { const c = e.target.closest('[data-kind]'); if (!c) return; kind = c.dataset.kind; manual = true; paint(); });
      $('[data-new-trip]', form).addEventListener('click', () => { close(); tripForm(null); });
      // a picture, PDF or file goes to the chosen trip's "Add a note or booking", which reads a booking or keeps it
      const toImport = async (fs) => {
        // the app's own copy first: a file from iCloud Drive or Mail can lose its contents a little later
        const copies = [];
        for (const f of fs) { try { copies.push(await Docs.ownCopy(f)); } catch (err) { toast(Docs.readProblem(f, err), 7000); } }
        if (!copies.length) return;
        fs = copies;
        close();
        const id = form.elements.trip.value;
        if (!(route().view === 'trip' && route().id === id)) location.hash = `#/trip/${id}`;
        setTimeout(() => importNote(fs), 250);
      };
      wirePick(form, { onFiles: toImport, pasteBox: ta, onText: (t) => { ta.value = (ta.value.trim() ? ta.value.trim() + '\n' : '') + t; ta.dispatchEvent(new Event('input')); } });
      ta.addEventListener('paste', (e) => { const fs = [...(e.clipboardData?.files || [])]; if (fs.length) { e.preventDefault(); toImport(fs); } });
      ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) form.requestSubmit(); });
    },
    async onSave(v) {
      const text = v.text.trim(); if (!text) return false;
      const id = v.trip, d = getTrip(id).data;
      if (kind === 'transport' && /car rental|rental car|hertz|avis|sixt|europcar|enterprise|budget rent|parking|car park/i.test(text)) kind = 'car';
      if (SEC[kind]) {
        const b = Parse.booking(text);
        const pre = { title: b.title, conf: b.conf, date: b.date || defaultDate(d), time: b.time, link: b.link };
        if (kind === 'transport') Object.assign(pre, { type: SEC.transport.types.some((x) => x[0] === b.type) ? b.type : 'other', ...Parse.fromTo(text) });
        if (kind === 'housing') pre.type = /airbnb|apartment|flat/i.test(text) ? 'apartment' : 'hotel';
        if (kind === 'car') pre.type = /park/i.test(text) ? 'parking' : 'rental';
        location.hash = `#/trip/${id}/${kind}`;
        setTimeout(() => itemForm(id, kind, null, pre), 250);
        return;
      }
      if (kind === 'expense') { location.hash = `#/trip/${id}/expenses`; setTimeout(() => Money.quickExpense(id, text), 250); return; }
      const lines = text.split(/\n|,(?![^(]*\))/).map((s) => s.trim()).filter(Boolean);
      const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
      if (kind === 'packing') {
        await updateTrip(id, (x) => lines.forEach((it) => { const c = it.replace(/^(pack|bring|don'?t forget( to)?( pack| bring)?)\s+/i, ''); x.packing.push({ id: uid(), text: cap(c), cat: guessPackCat(c), done: false }); }));
      } else if (kind === 'shopping') {
        await updateTrip(id, (x) => lines.forEach((it) => { const c = it.replace(/^(buy|get)\s+/i, ''); x.shopping.push(newShop(id, cap(c))); }));
      } else if (kind === 'todo') {
        await updateTrip(id, (x) => lines.forEach((it) => x.todo.push({ id: uid(), text: cap(it.replace(/^(to ?do:?)\s+/i, '')), done: false, due: Parse.dates(it)[0]?.iso || '' })));
      } else {
        await updateTrip(id, (x) => { x.notebook.push({ id: uid(), title: text.split('\n')[0].slice(0, 60), body: text, updated: Date.now(), by: isShared(id) ? myName() : '' }); });
        kind = 'notes';
      }
      location.hash = `#/trip/${id}/${kind}`;
      render(); toast('Added');
    },
  });
}
function guessPackCat(t) {
  t = t.toLowerCase();
  if (/passport|visa|ticket|card|cash|insurance|license|licence|\bid\b/.test(t)) return 'Documents';
  if (/charger|cable|adapter|phone|laptop|ipad|headphone|camera|power bank|kindle/.test(t)) return 'Electronics';
  if (/tooth|shampoo|soap|deodorant|razor|cream|sunscreen|lotion|perfume/.test(t)) return 'Toiletries';
  if (/medic|pill|tablet|first aid|mask|plaster|inhaler/.test(t)) return 'Health';
  if (/shirt|pants|trouser|sock|underwear|jacket|coat|shoe|dress|swim|hat|scarf|sleep|umbrella|raincoat|sweater|jumper|fleece|glove/.test(t)) return 'Clothes';
  return 'Other';
}

// ---------------------------------------------------------------- Apple Notes import
// Paste → preview → tick what to keep. Booking text is read as blocks (Extract); nothing unclear is guessed
// into a section — it stays in a note with the original wording.
const IMP_SECS = {
  transport: ['✈️', 'Flight / transport', [['title', 'Title'], ['date', 'Departs', 'date'], ['time', 'Time', 'time'], ['endDate', 'Arrives', 'date'], ['endTime', 'Time', 'time'], ['conf', 'Booking ref'], ['place', 'Terminal']]],
  housing: ['🏨', 'Hotel', [['title', 'Name'], ['date', 'Check-in', 'date'], ['endDate', 'Check-out', 'date'], ['conf', 'Confirmation'], ['place', 'Address']]],
  food: ['🍽', 'Restaurant', [['title', 'Place'], ['date', 'Date', 'date'], ['time', 'Time', 'time'], ['conf', 'Reservation #']]],
  activities: ['🎟', 'Activity', [['title', 'What'], ['date', 'Date', 'date'], ['time', 'Time', 'time'], ['conf', 'Ticket #']]],
  health: ['🛡', 'Travel insurance', [['insurer', 'Insurer'], ['policy', 'Policy no.'], ['from', 'Cover from', 'date'], ['to', 'Cover to', 'date']]],
  doc: ['🔒', 'Private number', [['text', 'What'], ['number', 'Number']]],
  plan: ['📍', 'Itinerary', [['text', 'Plan'], ['date', 'Day', 'date'], ['time', 'Time', 'time']]],
  packing: ['🧳', 'Packing', [['text', 'Item']]],
  shopping: ['🛍', 'Shopping', [['text', 'Item'], ['cat', 'Group']]],
  expense: ['💵', 'Expense', [['text', 'What'], ['amount', 'Amount', 'number'], ['currency', 'Currency']]],
};
// PDF confirmations: the text a PDF carries is read ON THIS DEVICE with PDF.js (Mozilla), kept in vendor/pdfjs
// and loaded only the first time a PDF is read. A scanned PDF (pages that are only pictures) has its first
// pages drawn and read like a photo.
const Pdf = (() => {
  let lib = null;
  const isPdf = (f) => /pdf/i.test(f?.type || '') || /\.pdf$/i.test(f?.name || '');
  const load = () => (lib ||= import(new URL('vendor/pdfjs/pdf.min.mjs', location.href).href).then((m) => {
    m.GlobalWorkerOptions.workerSrc = new URL('vendor/pdfjs/pdf.worker.min.mjs', location.href).href;
    return m;
  }).catch(() => { lib = null; throw new Error('Could not load the PDF reader. Check the internet connection and try again.'); }));
  async function open(file) {
    const m = await load();
    const task = m.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false, enableXfa: false, stopAtErrors: false });
    const doc = await task.promise;
    doc.close = () => (task.destroy?.() || doc.cleanup?.());   // frees the reader's worker memory
    return doc;
  }
  // the PDF's own text, line by line in reading order
  async function text(file, maxPages = 8) {
    const doc = await open(file), pages = [];
    try {
      for (let n = 1; n <= Math.min(doc.numPages, maxPages); n++) {
        const { items } = await (await doc.getPage(n)).getTextContent();
        const lines = []; let cur = null;
        for (const it of items) {
          if (typeof it.str !== 'string') continue;
          const [, , , , x, y] = it.transform, size = it.height || 10;
          if (!cur || Math.abs(cur.y - y) > size * 0.4) { cur = { y, s: '', end: x }; lines.push(cur); }
          if (it.str) { if (cur.s && x - cur.end > size * 0.15 && !/\s$/.test(cur.s)) cur.s += ' '; cur.s += it.str; cur.end = x + (it.width || 0); }
          if (it.hasEOL) cur = null;
        }
        pages.push(lines.map((l) => l.s.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n'));
      }
    } finally { doc.close(); }
    return pages.join('\n\n').trim();
  }
  // the first pages drawn as pictures, for a scanned PDF
  async function pictures(file, maxPages = 3) {
    const doc = await open(file), out = [];
    try {
      for (let n = 1; n <= Math.min(doc.numPages, maxPages); n++) {
        const page = await doc.getPage(n), v1 = page.getViewport({ scale: 1 });
        const vp = page.getViewport({ scale: Math.min(3, 2400 / Math.max(v1.width, v1.height)) });
        const c = document.createElement('canvas'); c.width = Math.round(vp.width); c.height = Math.round(vp.height);
        const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
        await page.render({ canvasContext: g, viewport: vp }).promise;
        out.push(c);
      }
    } finally { doc.close(); }
    return out;
  }
  // a PDF that has real text in it (not only scanned pages)
  const hasText = (s) => (String(s || '').match(/\p{L}/gu) || []).length >= 25;
  return { isPdf, text, pictures, hasText };
})();
// Screenshots and photos of bookings: the text is read ON THIS DEVICE with Tesseract.js.
// Only the reader itself (~5 MB, once, then cached by the browser) comes from the internet; the picture never leaves.
const Ocr = (() => {
  const SRC = 'https://cdn.jsdelivr.net/npm/tesseract.js@6.0.1/dist/tesseract.min.js';
  const SRI = 'sha384-r1ru3tcf6FhnCFR4B7pIFG+BhFF9LlFtz/P1y4pblWn3AGs9y3lBx5SKLNf4+rED';
  let loading = null;
  const script = () => window.Tesseract ? Promise.resolve() : new Promise((ok, no) => {
    // Subresource Integrity: the browser refuses this script if the CDN ever serves anything but this exact file
    const el = document.createElement('script'); el.src = SRC; el.integrity = SRI; el.crossOrigin = 'anonymous'; el.onload = ok;
    el.onerror = () => { el.remove(); no(new Error('Could not download the text reader. Check the internet connection and try again.')); };
    document.head.appendChild(el);
  });
  // A failed download inside the reader never settles by itself: give up after a while, so the next try starts afresh
  const worker = () => (loading ||= script().then(() => Promise.race([
    window.Tesseract.createWorker('eng', 1, { errorHandler: (e) => console.warn('ocr', e) }),
    new Promise((_, no) => setTimeout(() => no(new Error('The text reader did not start. Check the internet connection and try again.')), 90000)),
  ])).catch((e) => { loading = null; throw e; }));
  // One reading at a time, each with its own settings: the passport check reads with only the letters of a passport's
  // code lines, and can still be busy when the same picture is read as a ticket.
  // layout 6: the page as one block, so a ticket's table is read row by row; 3: the reader finds the columns itself
  let last = Promise.resolve();
  const recognize = (img, out, { layout = '6', letters = '' } = {}) => {
    const job = last.then(async () => {
      const w = await worker();
      await w.setParameters({ tessedit_char_whitelist: letters, tessedit_pageseg_mode: layout });
      return w.recognize(img, {}, out);
    });
    last = job.catch(() => {});
    return job;
  };
  // A camera photo is far bigger than the reader needs; a smaller copy is read many times faster
  async function sized(file) {
    try {
      const bmp = await createImageBitmap(file), s = 2400 / Math.max(bmp.width, bmp.height);
      if (s >= 1) { bmp.close?.(); return file; }
      const c = document.createElement('canvas'); c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.imageSmoothingQuality = 'high'; g.drawImage(bmp, 0, 0, c.width, c.height); bmp.close?.();
      return c;
    } catch { return file; }
  }
  // text: everything read. clean: without the scraps read off photos, maps and icons (the reader is unsure of those)
  // a PDF: its own text when it has some, else its first pages read like photos
  // quick: one reading only (is this a passport?)
  async function scan(file, quick = false) {
    if (!Pdf.isPdf(file)) return scanPicture(file, quick);
    const own = await Pdf.text(file);
    if (Pdf.hasText(own)) return { text: own, clean: own, doubts: [] };
    const parts = [];
    for (const c of await Pdf.pictures(file)) parts.push(await scanPicture(c, quick));
    return { text: parts.map((p) => p.text).join('\n\n').trim(), clean: parts.map((p) => p.clean).join('\n\n').trim(), doubts: parts.flatMap((p) => p.doubts) };
  }
  async function scanPicture(file, quick) {
    const src = await sized(file), first = await readOne(src);
    // A printed ticket has its flights on grey bands, which the reader garbles: when the page has shaded areas and
    // reads like a ticket or booking, it is read again with the shading taken out, and the fuller reading is kept.
    if (quick || !/ticket|flight|passenger|boarding|itinerary|reservation|booking/i.test(first.text)) return first;
    try {
      const c = await unshaded(file);
      let best = first;
      const better = (r) => { if (filled(r) > filled(best)) best = r; };
      if (c) better(await readOne(c));
      if (!filled(best)) better(await readOne(c || src, '3'));   // nothing found: once more, letting the reader find the columns
      return best;
    } catch (e) { console.warn('second reading', e); return first; }
  }
  // how much of a booking a reading gives
  const filled = (r) => Extract.bookings(r.clean, '').reduce((n, b) => n + 1 + ['date', 'time', 'endDate', 'endTime', 'conf', 'place'].filter((k) => b.data[k]).length, 0);
  async function readOne(src, layout) {
    const { data } = await recognize(src, { text: true, blocks: true }, { layout });
    const { clean, doubts } = Extract.readLines((data.blocks || []).flatMap((b) => b.paragraphs).flatMap((p) => p.lines));
    const text = (data.text || '').replace(/[ \t]+\n/g, '\n').trim();
    // a doubtful house number is shown for checking with the line it was read from
    for (const d of doubts) { try { d.img = await crop(src, d.box); } catch {} }
    return { text, clean: clean || text, doubts };
  }
  // The picture with grey bands and shadows evened out to white; null when the page has none, or is a dark screen
  async function unshaded(file) {
    const bmp = await createImageBitmap(file), s = Math.min(2, 2400 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas'); c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
    const g = c.getContext('2d', { willReadFrequently: true }); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.imageSmoothingQuality = 'high'; g.drawImage(bmp, 0, 0, c.width, c.height); bmp.close?.();
    const d = g.getImageData(0, 0, c.width, c.height);
    if (!Extract.evenOut(d.data, c.width, c.height)) return null;
    g.putImageData(d, 0, 0);
    return c;
  }
  async function crop(src, b) {
    const im = src instanceof Blob ? await createImageBitmap(src) : src, pad = (b.y1 - b.y0) * 0.3 | 0;
    const x = Math.max(0, b.x0 - pad), y = Math.max(0, b.y0 - pad), w = Math.min(im.width - x, b.x1 - b.x0 + 2 * pad), h = Math.min(im.height - y, b.y1 - b.y0 + 2 * pad);
    const c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d').drawImage(im, x, y, w, h, 0, 0, w, h);
    return c.toDataURL('image/png');
  }
  // The two code lines at the bottom of a passport photo page: read the lower part of the picture, enlarged, in
  // grey, with only the letters those lines use. Upside-down photos are tried too. Returns the text of each try.
  async function mrzTexts(file) {
    const bmp = await createImageBitmap(file), out = [];
    const variants = [[0.55, 0], [0.55, 180], [0, 0]];   // [where the crop starts (share of height), rotation]
    try {
      for (const [from, rot] of variants) {
        const sy = rot ? 0 : Math.round(bmp.height * from), sh = bmp.height - (rot ? Math.round(bmp.height * from) : sy) || bmp.height;
        const sc = Math.min(3, 2200 / bmp.width), c = document.createElement('canvas');
        c.width = Math.round(bmp.width * sc); c.height = Math.round(sh * sc);
        const g = c.getContext('2d'); g.filter = 'grayscale(1) contrast(1.4)';
        if (rot) { g.translate(c.width, c.height); g.rotate(Math.PI); }
        g.drawImage(bmp, 0, sy, bmp.width, sh, 0, 0, c.width, c.height);
        const { data } = await recognize(c, { text: true }, { letters: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789<' });
        out.push(data.text || '');
        if (typeof MyDocs !== 'undefined' && MyDocs.mrz(data.text)) break;
      }
    } finally {
      bmp.close?.();
    }
    return out;
  }
  return { scan, read: async (file, quick) => (await scan(file, quick)).text, mrzTexts };
})();
const imageFiles = (list) => [...(list || [])].filter((f) => /^image\//.test(f.type) || Pdf.isPdf(f));   // pictures and PDFs: both can be read
// The same four ways in wherever something can be added: the photo library, the camera, Files (a PDF or
// any other file) and the clipboard. One mixed "photo or PDF" picker left iPhones without a Photos choice.
const pickButtons = () => `<div class="pick4" data-pick4>
  <label class="pick-b" role="button" tabindex="0"><span>🖼</span>Photos<input type="file" accept="image/*" multiple hidden data-pick></label>
  <label class="pick-b" role="button" tabindex="0"><span>📸</span>Camera<input type="file" accept="image/*" capture="environment" hidden data-pick></label>
  <label class="pick-b" role="button" tabindex="0"><span>📄</span>PDF or file<input type="file" multiple hidden data-pick></label>
  <button type="button" class="pick-b" data-pick-paste><span>📋</span>Paste</button></div>`;
const pastedName = (t) => `Pasted ${/pdf/.test(t) ? 'document' : 'picture'} ${todayISO()}.${/pdf/.test(t) ? 'pdf' : (t.split('/')[1] || 'png').replace('jpeg', 'jpg')}`;
// onFiles(files) gets what was picked or pasted; onText(text) gets pasted text where text is welcome;
// pasteBox is where "touch and hold → Paste" works when the browser cannot read the clipboard itself.
function wirePick(root, { onFiles, onText, pasteBox }) {
  const box = $('[data-pick4]', root); if (!box) return;
  box.addEventListener('change', (e) => {
    if (!e.target.matches('[data-pick]')) return;
    const fs = [...e.target.files]; e.target.value = '';
    if (fs.length) onFiles(fs);
  });
  box.addEventListener('keydown', (e) => { const l = e.target.closest('label.pick-b'); if (l && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); $('input', l).click(); } });
  $('[data-pick-paste]', box).addEventListener('click', async () => {
    const fallback = () => { pasteBox?.focus(); toast(pasteBox ? 'Touch and hold the box, then tap Paste' : 'First copy the picture, PDF or text (in Photos, Files or Mail: Share → Copy)', 5000); };
    if (!navigator.clipboard?.read) return fallback();
    try {
      const fs = []; let text = '';
      for (const item of await navigator.clipboard.read()) {
        const t = item.types.find((x) => /^image\/|application\/pdf/.test(x));
        if (t) { const b = await item.getType(t); fs.push(new File([b], pastedName(t), { type: t })); }
        else if (item.types.includes('text/plain')) text += await (await item.getType('text/plain')).text();
      }
      if (fs.length) onFiles(fs);
      else if (text.trim() && onText) onText(text);
      else if (text.trim()) { const pp = Clean.pastedPictures(text); if (pp?.pictures.length) onFiles(pp.pictures); else toast('That is text — copy the picture or PDF itself (Share → Copy)', 5000); }
      else fallback();
    } catch { fallback(); }
  });
}
// A file dropped anywhere must never make the browser leave Trips to show it; a picture opens Import.
window.addEventListener('dragover', (e) => { if (e.dataTransfer?.types?.includes('Files')) e.preventDefault(); });
window.addEventListener('drop', (e) => {
  if (!e.dataTransfer?.files?.length) return;
  e.preventDefault();
  if (e.target.closest?.('[data-imp-drop]')) return; // the Import sheet handles its own drops
  const imgs = imageFiles(e.dataTransfer.files);
  if (imgs.length && !document.querySelector('[data-imp-drop]')) importNote(imgs);
  else if (!imgs.length) toast('To add a file, open the trip’s Documents section');
});

// ---------------------------------------------------------------- bookings tick off matching to-dos
// After a booking is saved, open to-dos it settles ("Book Tai Woo dinner") are OFFERED for ticking —
// never ticked silently. A match needs the place's own name, or a booking verb + the same kind of thing
// (dinner / hotel / flight…) on the same day or with no day given.
const TODO_GENERIC = new Set('restaurant seafood dinner lunch breakfast brunch table hotel flight flights booking book reserve reservation confirm confirmed the and for with from at to of in on our my trip room rooms night nights ticket tickets tour visit cafe café bar grill kitchen dining airport airlines airways express station terminal centre center city hong kong new'.split(' '));
const todoWords = (str) => (String(str || '').toLowerCase().match(/\p{L}[\p{L}'’-]+/gu) || []).filter((w) => w.length >= 3 && !TODO_GENERIC.has(w));
const TODO_VERB = /\b(book|re-?book|reserve|reservation|confirm|arrange|organi[sz]e|sort out|get tickets?|buy tickets?)\b/i;
const TODO_KIND = {
  food: /\b(restaurant|dinner|lunch|breakfast|brunch|table|eat|meal|seafood|dim sum)\b/i,
  housing: /\b(hotel|room|stay|airbnb|accommodation|apartment|guest ?house)\b/i,
  transport: /\b(flights?|plane|train|ferry|bus|coach|taxi|transfer|airport)\b/i,
  car: /\b(car|rental|hire|parking)\b/i,
  activities: /\b(tickets?|tour|museum|show|visit|entry|admission|excursion)\b/i,
};
function todosSettledBy(tripId, booked) {
  const t = getTrip(tripId); if (!t) return [];
  const out = [];
  for (const td of t.data.todo.filter((x) => !x.done)) {
    const tw = new Set(todoWords(td.text)), day = td.due || Parse.dates(td.text)[0]?.iso || '';
    for (const b of booked) {
      const label = b.title || [b.from, b.to].filter(Boolean).join(' → ');
      const named = todoWords(label).some((w) => tw.has(w));
      const kind = TODO_KIND[b.sec]?.test(td.text), verb = TODO_VERB.test(td.text);
      const sameDay = !!(day && b.date && day === b.date), dayOk = !day || sameDay;
      if ((named && (verb || kind || sameDay)) || (verb && kind && dayOk)) { out.push({ todo: td, by: label + (b.date ? ' · ' + fmtDay(b.date) : '') }); break; }
    }
  }
  return out;
}
function offerTodoTicks(tripId, booked) {
  const found = todosSettledBy(tripId, booked.filter((b) => ['transport', 'housing', 'food', 'activities', 'car'].includes(b.sec)));
  if (!found.length) return;
  setTimeout(() => sheet({
    title: found.length === 1 ? 'Tick this to-do?' : `Tick ${found.length} to-dos?`,
    saveLabel: 'Tick',
    body: `<p class="hint" style="margin:0 4px 10px">${found.length === 1 ? 'This to-do looks' : 'These to-dos look'} done by what you just added. Untick any that aren’t.</p>
      <div class="group">${found.map(({ todo, by }) => `<label class="row" style="gap:10px"><input type="checkbox" name="t_${esc(todo.id)}" checked style="width:22px;height:22px;flex:none">
        <div class="grow"><div class="title">${esc(todo.text)}</div><div class="meta">Booked: ${esc(by)}</div></div></label>`).join('')}</div>`,
    async onSave(v) {
      const ids = new Set(Object.keys(v).filter((k) => k.startsWith('t_')).map((k) => k.slice(2)));
      if (!ids.size) return;
      await updateTrip(tripId, (d) => d.todo.forEach((x) => { if (ids.has(x.id)) x.done = true; }));
      render(); toast(`Ticked ${ids.size} to-do${ids.size === 1 ? '' : 's'} ✓`);
    },
  }), 350);
}

// Bookings found in a paste can be moved to another section before importing
const IMP_MOVABLE = ['transport', 'housing', 'food', 'activities', 'plan'];
function moveImp(x, sec) {
  if (sec === x.sec || !IMP_MOVABLE.includes(sec)) return;
  const d = x.data;
  if (sec === 'plan') d.text = d.text || d.title || '';
  else d.title = d.title || d.text || '';
  if (sec === 'transport') d.type = SEC.transport.types.some((t) => t[0] === d.type) ? d.type : 'other';
  else if (sec === 'housing') d.type = SEC.housing.types.some((t) => t[0] === d.type) ? d.type : 'hotel';
  else d.type = undefined;
  x.sec = sec;
}
function importNote(initialImages) {
  const all = trips().filter((t) => canEditTrip(t.id));
  // opened inside a trip: everything goes into that trip, nothing to choose
  const here = route().view === 'trip' && all.find((t) => t.id === route().id);
  let res = null, timer = null;
  let pendingPics = false;
  let kept = [], keptURLs = [], keepType = 'ticket', keepTitle = '', keepShared = true, keepTouched = false;
  const saveKept = (tripId) => Docs.saveFiles(tripId, kept, { docType: keepType, title: keepTitle.trim(),
    shared: keepTouched ? keepShared : !Docs.PRIVATE_TYPES.includes(keepType) });
  // Bookings that are on the chosen trip already: each planned entry is matched once
  let target = () => here || null;
  const twins = () => {
    const t = target(), used = new Set();
    for (const x of res?.items || []) {
      x.twin = t && SEC_KEYS.includes(x.sec) && !x.off ? Pics.existing(t, x.sec, x.data, used) : null;
      if (!x.twin) continue;
      used.add(x.twin.id); x.same = !Pics.changes(x.twin, x.data).length;
      if (x.second === undefined) x.second = !!x.twin.byAddress;
    }
  };
  const paint = (form) => {
    const p = $('#imp-prev', form);
    target = () => here || getTrip(form.elements.target?.value) || null;
    // bookings were found in the text after all: undo the automatic choice of trip made for pictures alone
    const tg = form.elements.target;
    // (a trip note with photos in it); a note whose dates fall in a trip you have stays with that trip
    if (res?.items?.length && tg?.dataset.auto && !tg.dataset.touched) {
      const t = getTrip(tg.value)?.data;
      if (t?.start && res.start && (res.start > (t.end || t.start) || (res.end || res.start) < t.start)) tg.value = all.find((y) => y.data.start && res.start <= (y.data.end || y.data.start) && (res.end || res.start) >= y.data.start)?.id || 'new';
    }
    if (!res) { p.innerHTML = '<div class="preview-box"><span class="muted">Paste a note or booking emails to see what I find.</span></div>'; return; }
    const order = Object.keys(IMP_SECS);
    const its = res.items.map((x, i) => ({ x, i })).sort((a, b) => order.indexOf(a.x.sec) - order.indexOf(b.x.sec));
    const priv = res.items.some((x) => x.private);
    const keep = form.elements.keepFull ? form.elements.keepFull.checked : !priv;
    const secPick = (x, i) => IMP_MOVABLE.includes(x.sec) ? `<select class="imp-sec" data-sec="${i}" aria-label="Which section">${IMP_MOVABLE.map((k) => `<option value="${k}" ${k === x.sec ? 'selected' : ''}>${IMP_SECS[k][0]} ${esc(IMP_SECS[k][1])}</option>`).join('')}</select>` : '';
    twins();
    const twinBox = (x, i) => !x.twin ? '' : x.same ? '<div class="meta">✓ Already on the trip, nothing to change</div>'
      : `<div class="imp-twin"><div class="small">This is already on the trip: <b data-no-tr>${esc(x.twin.title)}</b>${x.twin.date ? ` · ${esc(fmtDay(x.twin.date))} ${esc(x.twin.time || '')}` : ''}</div><div class="chips"><button type="button" class="chip small ${x.second ? '' : 'on'}" data-twin="${i}" data-up="1">Update it</button><button type="button" class="chip small ${x.second ? 'on' : ''}" data-twin="${i}">Add a second one</button></div></div>`;
    p.innerHTML = `<div class="preview-box" style="margin-bottom:8px">${res.name ? `<b>${esc(res.name)}</b><br>` : ''}<span class="muted">${esc(fmtRange(res.start, res.end) || 'No dates found')}</span> · ${res.items.length} item${res.items.length === 1 ? '' : 's'} found${res.unsorted.length ? ` · ${res.unsorted.length} line${res.unsorted.length === 1 ? '' : 's'} not understood (kept in a note)` : ''}</div>
      ${its.map(({ x, i }) => { const [icon, label, fields] = IMP_SECS[x.sec] || IMP_SECS.activities; return `<div class="imp-it ${x.off ? 'off' : ''}" data-i="${i}">
        <div class="imp-top"><label class="imp-head"><input type="checkbox" data-pick="${i}" ${x.off ? '' : 'checked'}> ${icon} <b>${esc(label)}</b>${x.private ? ' <span class="muted small">· only you will see it</span>' : ''}</label>${secPick(x, i)}</div>
        <div class="imp-f">${fields.map(([k, l, type]) => `<label><span>${esc(l)}</span><input data-k="${k}" ${type ? `type="${type}"` : ''} value="${esc(x.data[k] ?? '')}"></label>`).join('')}</div>
        ${x.data.details ? `<div class="meta">${esc(x.data.details)}</div>` : ''}${twinBox(x, i)}</div>`; }).join('') || '<div class="small muted">No bookings or plans recognised.</div>'}
      <button type="button" class="btn" data-imp-add style="margin:2px 4px 6px">＋ Add a booking by hand</button>
      ${res.unsorted.length ? `<details style="margin:8px 4px"><summary class="small" style="cursor:pointer">Not understood — will be kept in a note</summary><div class="small muted" style="white-space:pre-wrap;margin-top:4px">${esc(res.unsorted.join('\n'))}</div></details>` : ''}
      <label class="row" style="margin-top:8px;border-radius:10px;background:var(--card)"><input type="checkbox" class="switch" name="keepFull" ${keep ? 'checked' : ''}><div class="grow small">Also keep the full pasted text as a note${priv ? '<div class="meta">Off because it holds ticket / loyalty numbers — notes are visible to everyone on the trip</div>' : ''}</div></label>`;
  };
  sheet({
    title: here ? 'Add to this trip' : 'Import from Notes',
    saveLabel: here ? 'Add' : 'Import',
    body: `<div data-imp-drop><p class="hint" style="margin:0 4px 8px">Paste a trip note or booking confirmations (e-tickets, hotel or restaurant emails, insurance) — or a <b>screenshot</b> of one. A picture of a booking is read on this device and filled in for you; other pictures (passports, IDs) are only kept. You can untick or fix anything before it is saved.</p>
      <textarea class="qa-input" name="text" data-imp-text style="min-height:160px" placeholder="Paste text or a screenshot here…" autofocus></textarea>
      ${pickButtons()}
      <div id="img-choice"></div>
      <p class="small" id="ocr-msg" style="margin:4px"></p></div>
      <div id="imp-kept"></div>
      ${here ? `<input type="hidden" name="target" value="${here.id}"><p class="hint">Goes into <b data-no-tr>${esc(here.data.name)}</b></p>`
        : `<div class="group" style="margin-top:12px">${fld('Into', sel('target', [['new', 'A new trip'], ...all.map((t) => [t.id, t.data.name])], 'new'))}</div>`}
      <h2 class="section">What I found</h2><div id="imp-prev"></div>`,
    onOpen(form, close) {
      paint(form);
      const ta = form.elements.text, msg = $('#ocr-msg', form);
      // Pictures to keep as they are (saved as Documents of the chosen trip)
      const paintKept = () => {
        const box = $('#imp-kept', form);
        if (!kept.length) { box.innerHTML = ''; return; }
        // Pictures belong to a trip you already have (a passport for the coming trip), not a new empty
        // "Imported trip" that is easy to delete as clutter — and its Documents with it.
        const tg = form.elements.target;
        if (tg.value === 'new' && !tg.dataset.touched && all.length) {
          const today = todayISO();
          const ahead = (t) => (t.data.end || t.data.start || '') >= today;
          const next = [...all].filter(ahead).sort((a, b) => (a.data.start || '').localeCompare(b.data.start || ''))[0];
          const last = all.find((t) => t.id === settings.lastTrip && ahead(t));
          if (last || next) { tg.value = (last || next).id; tg.dataset.auto = '1'; paint(form); }
        }
        keptURLs.forEach((u) => URL.revokeObjectURL(u)); keptURLs = kept.map((f) => URL.createObjectURL(f));
        const priv = Docs.PRIVATE_TYPES.includes(keepType);
        const shared = keepTouched ? keepShared : !priv;
        box.innerHTML = `<h2 class="section">Pictures to keep</h2>
          <div class="kept-thumbs">${kept.map((f, i) => `<div class="kept-th" ${!/^image\//.test(f.type) ? `style="display:grid;place-items:center;font-size:34px">${/pdf/.test(f.type) ? '📄' : '📎'}` : `style="background-image:url('${keptURLs[i]}')">`}<button type="button" data-unkeep="${i}" aria-label="Don’t keep this picture">×</button></div>`).join('')}</div>
          <div class="chips" id="kept-types">${Docs.TYPES.map(([k, i, l]) => `<button type="button" class="chip ${k === keepType ? 'on' : ''}" data-ktype="${k}">${i} ${l}</button>`).join('')}</div>
          <div class="group">${fld('Title', inp('keepTitle', keepTitle, 'placeholder="e.g. MS777 boarding pass"'))}</div>
          <div class="group" style="margin-top:10px"><label class="field"><span class="grow" style="text-align:left">Share with trip members</span><input type="checkbox" class="switch" id="keep-shared" ${shared ? 'checked' : ''}></label></div>
          <p class="hint">${shared ? 'Everyone on the trip can open it, and it is saved on their devices for offline use.' : '🔒 Only you can open it, on your own signed-in devices. It is kept in your private storage — no public links.'}</p>`;
      };
      form.elements.target.addEventListener('change', (e) => { e.target.dataset.touched = '1'; paint(form); });
      $('#imp-kept', form).addEventListener('click', (e) => {
        const t = e.target.closest('[data-ktype]'), u = e.target.closest('[data-unkeep]');
        if (t) { keepType = t.dataset.ktype; paintKept(); }
        if (u) { kept.splice(+u.dataset.unkeep, 1); paintKept(); }
      });
      $('#imp-kept', form).addEventListener('input', (e) => {
        if (e.target.name === 'keepTitle') keepTitle = e.target.value;
        if (e.target.id === 'keep-shared') { keepTouched = true; keepShared = e.target.checked; paintKept(); }
      });
      // A picture arrived: ask what to do with it
      const askImages = (files) => {
        const imgs = imageFiles(files); if (!imgs.length) return;
        const box = $('#img-choice', form);
        pendingPics = true;
        const what = imgs.every((f) => Pdf.isPdf(f)) ? (imgs.length === 1 ? '📄 A PDF' : `📄 ${imgs.length} PDFs`) : imgs.length === 1 ? '📷 A picture' : `📷 ${imgs.length} pictures`;
        box.innerHTML = `<div class="img-choice"><div class="small"><b>${what}</b> — what should I do?</div>
          <div class="ic-btns"><button type="button" class="btn primary" data-ic="book">🎟 A booking or ticket: fill it in</button><button type="button" class="btn" data-ic="keep">🛂 Passport, ID or other: only keep it</button><button type="button" class="btn" data-ic="read">📝 Only read the text</button></div>
          <div class="small muted">A booking is read on this device, shown for you to check, and the picture stays attached to it. Passports, IDs, visas and health papers: choose “only keep it” and they are not read.</div></div>`;
        box.scrollIntoView({ block: 'center', behavior: 'smooth' });
        box.onclick = async (e) => {
          const c = e.target.closest('[data-ic]')?.dataset.ic; if (!c) return;
          box.innerHTML = ''; box.onclick = null; msg.textContent = ''; pendingPics = false;
          if (c === 'book' || c === 'read') {
            const tg = form.elements.target;
            try {
              // the confirm step opens on top; once saved, Import closes too unless there is more to import here
              if (await Pics.fromImport(here?.id || (tg.dataset.touched && tg.value !== 'new' ? tg.value : null), imgs, () => { if (!ta.value.trim() && !kept.length) close(); }, (m) => { msg.textContent = m; }, c === 'read')) { msg.textContent = ''; return; }
              if (c === 'read') { await readImages(imgs); return; }
              msg.textContent = '⚠️ I could not make out a booking in that picture. It will be kept in Documents; you can add the booking by hand.';
            } catch (err) { if (c === 'read') { msg.textContent = '⚠️ ' + (err.message || err); return; } msg.textContent = `⚠️ The picture could not be read (${err.message || err}). It will be kept in Documents.`; }
            keepType = 'booking';
          }
          kept.push(...imgs); paintKept();
        };
      };
      const readImages = async (files) => {
        const imgs = imageFiles(files);
        if (!imgs.length) return '';
        let all = '';
        for (const [n, f] of imgs.entries()) {
          msg.textContent = Pdf.isPdf(f) ? '📄 Reading the PDF…' : `📷 Reading picture ${imgs.length > 1 ? `${n + 1} of ${imgs.length}` : ''}… (the first time takes a little longer)`;
          try {
            const txt = await Ocr.read(f);
            if (!txt) { msg.textContent = '⚠️ No text found in that picture.'; continue; }
            ta.value = (ta.value.trim() ? ta.value.trim() + '\n\n' : '') + txt; all += txt + '\n';
            ta.dispatchEvent(new Event('input'));
            msg.textContent = '✅ Text read from the picture — check what I found below. You can fix the text above if a word was misread.';
          } catch (e) { msg.textContent = '⚠️ ' + (e.message || e); return all; }
        }
        return all;
      };
      const addFiles = async (list) => {
        const copies = [];
        for (const f of [...(list || [])]) { try { copies.push(await Docs.ownCopy(f)); } catch (err) { toast(Docs.readProblem(f, err), 7000); } }
        // any other file (a Word document, a wallet pass…) cannot be read: it is kept in Documents
        const other = copies.filter((f) => !imageFiles([f]).length);
        if (other.length) { kept.push(...other); if (!kept.some((f) => imageFiles([f]).length)) keepType = 'other'; paintKept(); }
        askImages(copies);   // PDFs get the same choice as pictures: read the booking, or only keep it
      };
      wirePick(form, { onFiles: addFiles, pasteBox: ta, onText: (t) => { ta.value = (ta.value.trim() ? ta.value.trim() + '\n\n' : '') + t; ta.dispatchEvent(new Event('input')); } });
      ta.addEventListener('paste', (e) => { const fs = [...(e.clipboardData?.files || [])]; if (fs.length) { e.preventDefault(); addFiles(fs); } });
      const zone = $('[data-imp-drop]', form);
      zone.addEventListener('dragover', (e) => { e.preventDefault(); zone.classList.add('drop-on'); });
      zone.addEventListener('dragleave', () => zone.classList.remove('drop-on'));
      zone.addEventListener('drop', (e) => { e.preventDefault(); zone.classList.remove('drop-on'); addFiles(e.dataTransfer.files); });
      if (initialImages?.length) addFiles(initialImages);
      form.elements.text.addEventListener('input', () => {
        // a note pasted with photos: the photos arrive as encoded text — take them out and offer them as pictures
        const pp = Clean.pastedPictures(ta.value);
        if (pp) {
          ta.value = pp.text.trim();
          msg.textContent = pp.pictures.length ? '' : `⚠️ ${pp.runs.length === 1 ? 'A picture' : pp.runs.length + ' pictures'} in the paste came as text and could not be read back — add them with 📷.`;
          if (pp.pictures.length) askImages(pp.pictures);
        }
        clearTimeout(timer);
        timer = setTimeout(() => { const txt = form.elements.text.value; res = txt.trim() ? Parse.forTrip(getTrip(form.elements.target.value)?.data.start, () => Extract.run(txt)) : null; paint(form); }, 250);
      });
      $('#imp-prev', form).addEventListener('click', (e) => {
        const tw = e.target.closest('[data-twin]');
        if (tw && res) { res.items[+tw.dataset.twin].second = !tw.dataset.up; paint(form); return; }
        if (!e.target.closest('[data-imp-add]') || !res) return;
        const txt = form.elements.text.value;
        res.items.push({ sec: Parse.guess(txt) === 'food' ? 'food' : 'activities', data: { title: Parse.venue(txt), date: res.start || '', time: '', conf: '', place: '', link: '', details: '' } });
        paint(form);
        const boxes = form.querySelectorAll('#imp-prev .imp-it');
        boxes[boxes.length - 1]?.querySelector('input[data-k]')?.focus();
      });
      $('#imp-prev', form).addEventListener('input', (e) => {
        const box = e.target.closest('.imp-it'); if (!box || !res) return;
        const x = res.items[+box.dataset.i];
        if (e.target.dataset.sec != null) { moveImp(x, e.target.value); paint(form); return; }
        if (e.target.dataset.pick != null) { x.off = !e.target.checked; box.classList.toggle('off', x.off); }
        else if (e.target.dataset.k) x.data[e.target.dataset.k] = e.target.type === 'number' ? parseFloat(e.target.value) || 0 : e.target.value;
      });
    },
    async onSave(v, form) {
      // a picture still waiting for "what should I do?": Add means the first choice, read it as a booking
      if (pendingPics) { $('#img-choice [data-ic="book"]', form)?.click(); return false; }
      if (!res && !kept.length) { toast('Paste some text or add a picture first'); return false; }
      if (!res) {   // only pictures to keep
        let id = v.target;
        if (id === 'new') { const n = newTrip({ name: 'Imported trip' }); await saveDoc(n); id = n.id; }
        await saveKept(id);
        location.hash = `#/trip/${id}/documents`; render(); toast(kept.length === 1 ? 'Picture kept in Documents' : `${kept.length} pictures kept in Documents`, 3500);
        return;
      }
      // a name corrected here may turn out to be on the trip already: show the choice before saving
      const was = res.items.map((x) => x.twin?.id || ''); twins();
      if (res.items.some((x, i) => x.twin && !x.same && x.twin.id !== was[i])) { paint(form); $('.imp-twin', form)?.scrollIntoView({ block: 'center', behavior: 'smooth' }); toast('Already on the trip — update it, or add a second one?', 4000); return false; }
      const picked = res.items.filter((x) => !x.off);
      const text = v.text.trim();
      const noteBody = form.elements.keepFull?.checked ? text : res.unsorted.join('\n');
      const blank = { title: '', date: '', time: '', endDate: '', endTime: '', place: '', conf: '', link: '', details: '' };
      let id = v.target;
      if (id === 'new') {
        const n = newTrip({ name: res.name || 'Imported trip', start: res.start, end: res.end || res.start });
        await saveDoc(n); id = n.id;
      }
      // pictures kept with a single booking belong to it
      const keptIds = kept.length ? await saveKept(id) : [], books = picked.filter((x) => SEC_KEYS.includes(x.sec));
      const attach = books.length === 1 && ['booking', 'ticket', 'boarding'].includes(keepType) ? keptIds : [];
      const done = [];
      await updateTrip(id, (d) => {
        const dup = (k, it) => d[k].some((y) => (y.title || y.text || '').trim().toLowerCase() === (it.title || it.text || '').trim().toLowerCase() && (y.date || '') === (it.date || ''));
        for (const x of picked) {
          if (SEC_KEYS.includes(x.sec)) {
            const y = x.twin && (x.same || !x.second) && d[x.sec].find((z) => z.id === x.twin.id);
            if (y) { Pics.apply(y, x.data, attach); done.push({ sec: x.sec, updated: true, ...structuredClone(y) }); continue; }
            const it = attachTo({ ...blank, ...x.data, id: uid(), fileIds: [] }, attach);
            if (x.sec === 'transport' && !SEC.transport.types.some((t) => t[0] === it.type)) it.type = 'other';
            if (x.sec === 'housing') it.type = it.type || 'hotel';
            if (x.second || !dup(x.sec, it)) { d[x.sec].push(it); done.push({ sec: x.sec, ...structuredClone(it) }); }
          } else if (x.sec === 'plan') { const it = { id: uid(), text: x.data.text, date: x.data.date || '', time: x.data.time || '', place: '' }; if (!dup('itinerary', it)) d.itinerary.push(it); }
          else if (x.sec === 'shopping') {
            const to = /^for\s+(.+)$/i.exec(x.data.cat || '')?.[1] || '', who = /^(me|you|myself)$/i.test(to) ? myName() : to, it = { id: uid(), text: x.data.text.trim(), cat: x.data.cat || '', forWhom: who, where: '', due: '', notes: '', price: '', done: !!x.data.done };
            if (it.text && !dup('shopping', it)) d.shopping.push(it);
          }
          else if (x.sec === 'packing') d.packing.push({ id: uid(), text: x.data.text, cat: guessPackCat(x.data.text), done: !!x.data.done });
          else if (x.sec === 'expense') d.expenses.push({ id: uid(), amount: +x.data.amount || 0, currency: x.data.currency || settings.home, cat: Money.guessCat(x.data.text), date: x.data.date || '', text: x.data.text, by: '' });
        }
        if (noteBody) d.notebook.push({ id: uid(), title: form.elements.keepFull?.checked ? 'Imported text' : 'Not sorted — from your paste', body: noteBody, updated: Date.now(), by: isShared(id) ? myName() : '' });
        if (!d.start && res.start) { d.start = res.start; d.end = res.end || res.start; }
      });
      for (const x of picked) {
        if (x.sec === 'health') await newItem(id, 'health', { ...x.data }, 'private');
        if (x.sec === 'doc') await newItem(id, 'doccheck', { text: x.data.text, traveller: myName(), number: x.data.number, expiry: '', fileId: '', packed: false }, 'private');
      }
      if (done.length && done.length === picked.length) { location.hash = `#/trip/${id}/${done[0].sec}`; render(); Pics.told(id, done); }
      else { location.hash = `#/trip/${id}`; render(); toast(`Imported ${picked.length} item${picked.length === 1 ? '' : 's'}${kept.length ? ` · ${kept.length} picture${kept.length === 1 ? '' : 's'} kept` : ''}`); }
      offerTodoTicks(id, picked.map((x) => ({ sec: x.sec, ...x.data })));
    },
  });
}

// ---------------------------------------------------------------- trip as text
function tripText(t) {
  const d = t.data, L = [];
  L.push(`${d.emoji || ''} ${d.name}`.trim());
  if (d.destinations.length) L.push(d.destinations.map((x) => x.name).join(' · '));
  L.push(fmtRange(d.start, d.end), '');
  for (const sec of SEC_KEYS) {
    if (!d[sec].length) continue;
    L.push(SEC[sec].label.toUpperCase());
    sortItems(d[sec]).forEach((x) => L.push(`${typeInfo(sec, x.type)[1]} ${x.title || `${x.from} → ${x.to}`}${x.date ? ' — ' + fmtDay(x.date) + (x.time ? ' ' + x.time : '') : ''}${x.place ? ' — ' + x.place : ''}${x.conf ? ' — Conf. ' + x.conf : ''}`));
    L.push('');
  }
  const open = d.todo.filter((x) => !x.done);
  if (open.length) { L.push('TO DO'); open.forEach((x) => L.push('☐ ' + x.text)); L.push(''); }
  for (const n of d.notebook) L.push((n.title || 'Note').toUpperCase(), n.body, '');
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
  const owner = canManage(tripId);
  const roleLabel = (m) => m.role === 'owner' ? 'Owner' : m.role === 'viewer' ? 'Can view only' : 'Can view and edit';
  const rolePick = (m) => `<select class="imp-sec" data-role="${m.user_id}" aria-label="What ${esc(memberName(m))} may do"><option value="editor" ${m.role !== 'viewer' ? 'selected' : ''}>Can edit</option><option value="viewer" ${m.role === 'viewer' ? 'selected' : ''}>View only</option></select>`;
  sheet({
    title: 'People on this trip',
    body: `<div class="group">${people.length ? people.map((m) => `<div class="row"><span class="lead">${m.role === 'owner' ? '👑' : '👤'}</span><div class="grow"><div class="title">${esc(memberName(m))}${m.user_id === s.userId ? ' <span class="muted">(you)</span>' : ''}</div><div class="meta">${roleLabel(m)}</div></div>
        ${owner && m.role !== 'owner' ? rolePick(m) : ''}
        ${owner && m.role !== 'owner' ? `<button type="button" class="copy-btn" style="color:var(--red)" data-remove="${m.user_id}" data-name="${esc(memberName(m))}">Remove</button>` : ''}</div>`).join('')
        : `<div class="row muted small" style="cursor:default">Only you, so far.</div>`}</div>
      ${owner ? `<div class="group" style="margin-top:14px">${fld('People who join with the next link', sel('inviteRole', [['editor', 'Can view and edit'], ['viewer', 'Can view only']], 'editor'))}
        ${fld('Their language', sel('inviteLang', [['en', 'English'], ['th', 'ไทย (Thai)']], I18N.lang))}</div>
        <div class="toolbar"><button type="button" class="btn primary block" data-invite>＋ Invite family or friends</button></div>
        <p class="hint">You get a link to send by WhatsApp, Messages or email yourself. Whoever opens it types their name and can then see this trip — and change it, if you chose “Can view and edit”. No password needed. You can change what each person may do here at any time. Links work for 30 days. Passport scans and health details stay private to whoever added them unless they switch on sharing for that item.</p>
        <div id="invite-out"></div>
        ${people.length > 1 ? '<div class="toolbar"><button type="button" class="btn danger" data-cancel-links>Cancel all invite links</button></div>' : ''}
        ${People.pickerHTML(tripId)}`
        : `<p class="hint">${esc(memberName(people.find((m) => m.role === 'owner')))} owns this trip. Ask them to invite more people.</p>`}
      <div class="group" style="margin-top:18px"><button type="button" class="row center" data-text>Send trip as text (read-only)</button>
        ${!owner ? '<button type="button" class="row danger" data-leave>Leave this trip</button>' : ''}</div>`,
    onOpen(form, close) {
      if (owner) People.wire(form, tripId, () => { close(); peopleSheet(tripId); });
      $$('[data-text]', form).forEach((b) => b.addEventListener('click', () => shareTripText(tripId)));
      $('[data-invite]', form)?.addEventListener('click', async (e) => {
        const btn = e.currentTarget; btn.disabled = true; btn.textContent = 'Creating link…';
        try {
          const role = form.elements.inviteRole?.value === 'viewer' ? 'viewer' : 'editor';
          const token = await Sync.createInvite(tripId, role);
          const c = Sync.cfg();
          const l = form.elements.inviteLang?.value === 'th' ? 'th' : 'en';
          const link = `${appURL()}#join=${b64url(JSON.stringify({ u: c.url, k: c.key, t: token, n: t.data.name, l }))}`;
          const msg = l === 'th' ? (role === 'viewer'
            ? `ติดตามทริป “${t.data.name}” ใน Trips — เปิดลิงก์นี้แล้วพิมพ์ชื่อของคุณ เพื่อดูแผนการเดินทางที่อัปเดตอยู่เสมอ:`
            : `มาร่วมทริป “${t.data.name}” ใน Trips กัน — เปิดลิงก์นี้ พิมพ์ชื่อของคุณ แล้วคุณจะดูและเพิ่มแผนการเดินทางได้:`)
            : role === 'viewer'
            ? `Follow my trip “${t.data.name}” on Trips — open this link and type your name to see the plan as it changes:`
            : `Join my trip “${t.data.name}” on Trips — open this link, type your name, and you can see and add to the plan:`;
          $('#invite-out', form).innerHTML = `<div class="group" style="padding:12px 16px;word-break:break-all;font:12px ui-monospace,Menlo,monospace">${esc(link)}</div>
            <div class="toolbar"><button type="button" class="btn primary" data-share-link>Send link…</button><button type="button" class="btn" data-copy-link>Copy link</button></div>`;
          $('[data-copy-link]', form).addEventListener('click', () => copy(msg + '\n' + link, 'invite link'));
          $('[data-share-link]', form).addEventListener('click', async () => { if (navigator.share) { try { await navigator.share({ title: t.data.name, text: msg, url: link }); } catch {} } else copy(msg + '\n' + link, 'invite link'); });
          btn.textContent = '＋ New invite link';
          $('#invite-out', form).insertAdjacentHTML('afterbegin', `<p class="hint" style="margin:0 4px 6px">This link lets people <b>${role === 'viewer' ? 'view only' : 'view and edit'}</b>.</p>`);
        } catch (err) { toast(err.message, 4500); btn.textContent = '＋ Invite family or friends'; }
        btn.disabled = false;
      });
      $('[data-cancel-links]', form)?.addEventListener('click', async () => {
        if (!confirm('Cancel every invite link for this trip? People already on the trip stay.')) return;
        try { await Sync.cancelInvites(tripId); toast('Invite links cancelled'); } catch (err) { toast(err.message, 4000); }
      });
      form.addEventListener('change', async (e) => {
        const r = e.target.closest('[data-role]'); if (!r) return;
        r.disabled = true;
        try { await Sync.setRole(tripId, r.dataset.role, r.value); toast(r.value === 'viewer' ? 'Now view only' : 'Can edit now'); close(); peopleSheet(tripId); }
        catch (err) { toast(err.message, 5000); r.value = r.value === 'viewer' ? 'editor' : 'viewer'; r.disabled = false; }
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
  Sync.run();
}
async function handleJoin(info) {
  const PENDING = 'travel.pendingJoin';
  localStorage.setItem(PENDING, JSON.stringify(info));
  if (info.l && !localStorage.getItem('travel.lang')) I18N.set(info.l);
  const signedIn = !!Sync.state.userId;
  sheet({
    title: 'Join trip',
    saveLabel: 'Join',
    body: `${I18N.pickerHTML()}<div class="hero" style="margin-top:4px"><div class="name">${esc(info.n || 'A trip')}</div><div class="dest">You’ve been invited to see and edit this trip.</div></div>
      <div class="group">${fld('Your name', inp('name', Sync.state.name || '', 'placeholder="e.g. Mona" autofocus autocomplete="given-name"'))}</div>
      <p class="hint">${signedIn ? 'It will be added to your trips.' : 'That’s all — no email or password. To use the trip on another phone or iPad, open the same link there.'}</p>
      ${signedIn ? '' : '<div class="group" style="margin-top:16px"><button type="button" class="row center" data-have-account>I already have a Trips account</button></div>'}
      <p class="hint" id="join-msg"></p>
      ${Device.standalone() ? '' : `<h2 class="section">Put Trips on this device</h2>${Device.installHTML('Join first, then install — or install first and open the invite link again inside the app.')}`}`,
    onOpen(form, close) { $('[data-have-account]', form)?.addEventListener('click', () => { close(); signInSheet(); }); },
    async onSave(v, form) {
      const name = v.name.trim();
      if (!name) { toast('Type your name so the others know who you are'); return false; }
      try {
        if (!Sync.state.userId) await Sync.joinAsGuest(name);
        const tripId = await Sync.acceptInvite(info.t, name);
        localStorage.removeItem(PENDING);
        await loadAll();
        location.hash = tripId && getTrip(tripId) ? `#/trip/${tripId}` : '#/';
        render(); toast(`You joined “${info.n || 'the trip'}”`);
      } catch (e) {
        if (/expired|cancelled/i.test(e.message)) localStorage.removeItem(PENDING);
        $('#join-msg', form).textContent = '⚠️ ' + (/anonymous/i.test(e.message) ? 'Joining by link is switched off in this Supabase project (Auth → Anonymous sign-ins).' : e.message);
        return false;
      }
    },
  });
}
function resumePendingJoin() {
  try { const info = JSON.parse(localStorage.getItem('travel.pendingJoin') || 'null'); if (info && Sync.state.userId) handleJoin(info); } catch {}
}

// ---------------------------------------------------------------- search
function viewSearch() {
  return `<div class="search-box"><h1 class="large" style="margin-top:0">Search</h1><input id="q" type="search" placeholder="Flights, hotels, restaurants, notes…" autocomplete="off" enterkeyhint="search"></div><div id="results"></div>`;
}
function runSearch() {
  const q = ($('#q')?.value || '').trim().toLowerCase();
  const out = $('#results'); if (!out) return;
  if (!q) { out.innerHTML = `<div class="empty small">Search every trip at once — confirmation numbers, hotels, restaurants, notes, lists, documents.</div>`; return; }
  const words = q.split(/\s+/);
  const hit = (s) => { s = String(s || '').toLowerCase(); return words.every((w) => s.includes(w)); };
  const hl = (s) => { let h = esc(s); words.forEach((w) => { if (w) h = h.replace(new RegExp(`(${esc(w).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi'), '<mark>$1</mark>'); }); return h; };
  const snip = (s) => { const i = Math.max(0, s.toLowerCase().indexOf(words[0])); return (i > 40 ? '…' : '') + s.slice(Math.max(0, i - 40), i + 120).replace(/\n/g, ' ') + (s.length > i + 120 ? '…' : ''); };
  const res = [];
  for (const t of trips()) {
    const d = t.data, link = (s) => `#/trip/${t.id}/${s}`;
    if (hit(d.name + ' ' + d.destination + ' ' + d.destinations.map((x) => x.name).join(' '))) res.push([`#/trip/${t.id}`, '🧳', d.name, fmtRange(d.start, d.end)]);
    for (const sec of SEC_KEYS) d[sec].forEach((x) => {
      if (hit([x.title, x.from, x.to, x.conf, x.place, x.dropPlace, x.car, x.spot, x.details].join(' '))) res.push([link(sec), typeInfo(sec, x.type)[1], x.title || `${x.from} → ${x.to}`, `${d.name} · ${SEC[sec].label}${x.conf ? ' · Conf. ' + x.conf : x.date ? ' · ' + fmtDay(x.date) : ''}`]);
    });
    [['todo', 'To-do'], ['packing', 'Packing'], ['shopping', 'Shopping']].forEach(([k, l]) => d[k].forEach((p) => { if (hit(p.text + ' ' + (p.forWhom || '') + ' ' + (p.where || ''))) res.push([link(k), p.done ? '✅' : '⬜️', p.text, `${d.name} · ${l}`]); }));
    d.itinerary.forEach((x) => { if (hit(x.text)) res.push([link('itinerary'), '📍', x.text, `${d.name} · Itinerary${x.date ? ' · ' + fmtDay(x.date) : ''}`]); });
    d.expenses.forEach((e) => { if (hit(e.text + ' ' + e.amount + ' ' + e.currency)) res.push([link('expenses'), '💵', `${e.text || 'Expense'} — ${fmtMoney(e.amount, e.currency)}`, `${d.name} · ${fmtDay(e.date)}`]); });
    d.notebook.forEach((n) => { if (hit(n.title + ' ' + n.body)) res.push([link('notes'), '📝', n.title && hit(n.title) ? n.title : snip(n.body), `${d.name} · Notes${n.title ? ' · ' + n.title : ''}`]); });
    tripFiles(t.id).forEach((f) => { if (hit(f.data.name + ' ' + (f.data.title || '') + ' ' + (f.data.traveller || ''))) res.push([link('documents'), isPrivate(f) ? '🔒' : '📎', f.data.title || f.data.name, `${d.name} · Documents`]); });
    tripItems(t.id, 'health').forEach((h) => { if (hit([h.data.name, h.data.insurer, h.data.notes, h.data.traveller].join(' '))) res.push([link('health'), '🩺', h.data.name || h.data.insurer || 'Health item', `${d.name} · Health & insurance`]); });
  }
  out.innerHTML = res.length ? `<div class="group">${res.slice(0, 200).map(([h, i, a, b]) => `<a class="row" href="${h}"><span class="lead">${i}</span><div class="grow"><div class="title">${hl(a)}</div><div class="meta">${hl(b)}</div></div><span class="chev"></span></a>`).join('')}</div>`
    : `<div class="empty small">Nothing found for “${esc(q)}”.</div>`;
}

// ---------------------------------------------------------------- settings
function viewSettings() {
  const c = Sync.cfg() || {}, s = Sync.state;
  const signedIn = !!s.userId;
  const last = s.last ? new Date(s.last).toLocaleString(I18N.locale) : 'never';
  const dot = s.status === 'ok' || s.status === 'idle' ? 'ok' : s.status === 'busy' ? 'busy' : s.status === 'err' || s.status === 'signedout' ? 'err' : '';
  const nDocs = signedIn ? MyDocs.all().length : 0;
  return `<h1 class="large" style="margin-top:8px">Settings</h1>
  <div class="group" style="margin-top:12px"><a class="row" href="#/mydocs"><span class="lead">🛂</span><div class="grow"><div class="title"><b>My documents</b></div><div class="meta">${nDocs ? plural(nDocs, 'document') + ' · ' : ''}Passport, ID and insurance, kept once for every trip</div></div><span class="chev"></span></a></div>
  <h2 class="section">App version</h2>
  <div class="group"><div class="row" style="cursor:default"><span class="lead">🔄</span><div class="grow"><div class="title"><b>Version <span data-build></span></b></div><div class="meta" data-newest>Checking for a newer version…</div></div><button type="button" class="btn primary" data-act="force-update">Update now</button></div></div>

  <h2 class="section">Sync & sharing</h2>
  <div class="group">
    ${c.url ? `<div class="row" style="cursor:default"><div class="grow"><div class="title"><span class="sync-dot ${dot}"></span>${signedIn ? esc(s.name || s.email || 'Guest') : 'Not signed in'}</div>
      <div class="meta">${signedIn ? (s.anon ? 'Joined by invite link (this device only)' : esc(s.email || '')) + ' · ' : ''}${s.status === 'err' ? 'Problem: ' + esc(s.message) : s.status === 'offline' ? 'Offline — will sync when back online' : 'Last synced: ' + esc(last)} · project ${esc((/^https:\/\/([a-z0-9]{4})/.exec(c.url) || [])[1] || '?')}…</div></div></div>` : ''}
    ${signedIn ? `<button class="row center" data-act="set-name">Change my name</button>
        ${s.anon ? '' : '<button class="row center" data-act="setup-link">Set up my other devices…</button><button class="row center" data-act="change-password">Change password</button>'}
        <button class="row danger" data-act="sign-out">Sign out on this device</button>`
      : `<button class="row center" data-act="sync-setup">${c.url ? 'Sign in…' : 'Turn on sync…'}</button>`}
  </div>
  <p class="hint">${c.url ? 'Trips are saved on this device first and copied to your own private Supabase project whenever you are online. Shared trips update live for everyone on them.' : 'Without sync, trips stay on this device only and cannot be shared. Use Export below to move them.'}</p>

  <h2 class="section">Language and units</h2>
  <div class="group"><div class="field"><label data-no-tr>Language · ภาษา</label>${I18N.pickerHTML()}</div>
    <label class="field"><span class="grow" style="text-align:left">Translate what people write<div class="meta muted small">In English, what people write in Thai is shown in English; in Thai, what they write in English is shown in Thai. Marked 🌐. Translated once by Claude and saved in the trip.</div></span><input type="checkbox" id="thai-en" class="switch" ${ThaiEn.on ? 'checked' : ''}></label>
    <div class="field"><label>Home currency</label><select id="home-cur">${CURRENCIES.map((x) => `<option ${x === settings.home ? 'selected' : ''}>${x}</option>`).join('')}</select></div>
    <div class="field"><label>Temperature</label><select id="units">${[['C', '°C'], ['F', '°F']].map(([v, l]) => `<option value="${v}" ${v === settings.units ? 'selected' : ''}>${l}</option>`).join('')}</select></div></div>

  <h2 class="section">Your data</h2>
  <div class="group">
    <button class="row" data-act="import-note"><span class="lead">📝</span><div class="grow">Import from Apple Notes</div><span class="chev"></span></button>
    <button class="row" data-act="export"><span class="lead">⬆️</span><div class="grow">Export backup<div class="meta">All trips, templates and files in one file</div></div><span class="chev"></span></button>
    <button class="row" data-act="export-claude"><span class="lead">🤖</span><div class="grow">Export a trip for Claude to review<div class="meta">The plan only — no private items, passport numbers or files. Restore Claude’s refined file below.</div></div><span class="chev"></span></button>
    <label class="row"><span class="lead">⬇️</span><div class="grow">Restore backup / import a trip file<div class="meta">Merges with what is here — nothing is deleted</div></div><span class="chev"></span><input type="file" id="restore-in" accept=".json,application/json" hidden></label>
    <button class="row" data-act="my-travellers"><span class="lead">👥</span><div class="grow">My travellers<div class="meta">The people you travel with, to tick on any trip</div></div><span class="chev"></span></button>
    <button class="row" data-act="templates"><span class="lead">🧳</span><div class="grow">Templates<div class="meta">${templates('packing').length} packing · ${templates('documents').length} document checklists</div></div><span class="chev"></span></button>
  </div>

  <h2 class="section">Just for me</h2>
  <div class="group">
    <div class="field"><label>Open places in</label><select id="maps-app">${[['', Device.apple ? 'Ask me' : 'Google Maps (default)'], ['apple', 'Apple Maps'], ['google', 'Google Maps']].map(([v, l]) => `<option value="${v}" ${v === (getPrefs().maps || '') ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
    ${'setAppBadge' in navigator ? `<button class="row" data-act="${getPrefs().badge ? 'badge-off' : 'badge-on'}"><span class="lead">🔢</span><div class="grow">Days-left on the app icon<div class="meta">${getPrefs().badge ? 'On — updates when you open the app. Tap to turn off.' : 'Off'}</div></div></button>` : ''}
    ${Lock.settingsRow()}
    ${signedIn ? '<button class="row" data-act="my-people"><span class="lead">👥</span><div class="grow">My people<div class="meta">Rename, group, add to trips with one tap</div></div><span class="chev"></span></button>' : ''}
  </div>
  <p class="hint">${signedIn ? "Saved to your account, so your other devices use the same choices." : "Saved on this device (sign in to use them on your other devices too)."} Collapsed sections on trip pages are also just for you.</p>

  <h2 class="section">Install Trips on a device</h2>
  ${Device.installHTML()}
  <p class="hint" style="text-align:center;margin-top:20px">Trips ${APP_VERSION} (v${BUILD}) · Weather data by <a href="https://open-meteo.com" target="_blank" rel="noopener">Open-Meteo</a> · <a href="https://www.exchangerate-api.com" target="_blank" rel="noopener">Rates By Exchange Rate API</a> · Map data © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors</p>`;
}
function signInSheet() {
  const c = Sync.cfg() || {};
  const needCfg = !c.url;
  sheet({
    title: needCfg ? 'Turn on sync' : 'Sign in',
    saveLabel: 'Sign in',
    body: `${needCfg ? `<div class="hint-card" style="margin-top:0"><b>Setting up a new device or browser?</b><br>On a device that’s already signed in, open <b>Settings → Set up my other devices…</b>, send yourself the link and open it here — or paste it below.
        <div class="group" style="margin-top:8px">${fld('Setup link', inp('setupLink', '', 'placeholder="Paste the setup or invite link" autocapitalize="off" spellcheck="false"'))}</div><div class="small" id="setup-msg"></div></div>
        <p class="hint" style="margin:0 4px 10px">First time ever? Sync uses your own free Supabase project: the Project URL and anon public key are in Supabase → Project Settings → API.</p>` : ''}
      <div class="group" ${needCfg ? '' : 'hidden'}>${fld('Project URL', inp('url', c.url || '', 'type="url" placeholder="https://xxxx.supabase.co" autocapitalize="off" spellcheck="false"'))}
      ${fld('Anon key', inp('key', c.key || '', 'placeholder="eyJ… or sb_publishable_…" autocapitalize="off" spellcheck="false"'))}</div>
      <h2 class="section">Your account</h2>
      <div class="group">${fld('Email', inp('email', '', 'type="email" autocomplete="username" autocapitalize="off"'))}${fld('Password', inp('password', '', 'type="password" autocomplete="current-password"'))}
      ${fld('Your name', inp('name', '', 'placeholder="Shown to people you share with" autocomplete="given-name"'))}</div>
      <div class="toolbar"><button type="button" class="btn" data-signup>First time? Create account</button><button type="button" class="btn" data-forgot>Forgot password?</button>${needCfg ? '' : '<button type="button" class="btn" data-edit-cfg>Project settings</button>'}</div>
      <p class="hint" id="sync-msg"></p>`,
    onOpen(form, close) {
      $('[data-edit-cfg]', form)?.addEventListener('click', () => { form.querySelector('.group[hidden]')?.removeAttribute('hidden'); });
      // A setup link (#setup=…) or invite link (#join=…) carries the project address and its public key
      form.elements.setupLink?.addEventListener('input', () => {
        const m = /#(setup|join)=([^&\s]+)/.exec(form.elements.setupLink.value.trim()), msg = $('#setup-msg', form);
        if (!m) { msg.textContent = form.elements.setupLink.value.trim() ? '⚠️ That doesn’t look like a Trips setup link.' : ''; return; }
        try {
          const c = JSON.parse((() => { try { return unb64url(m[2]); } catch { return atob(decodeURIComponent(m[2])); } })());
          form.elements.url.value = c.url || c.u || ''; form.elements.key.value = c.key || c.k || '';
          // an invite link pasted into a newly installed app: join with just a name, no account needed
          if (m[1] === 'join' && c.t && !Sync.state.userId && (c.url || c.u) && (c.key || c.k)) {
            Sync.setCfg({ url: c.url || c.u, key: c.key || c.k }); close();
            handleJoin({ t: c.t, n: c.n || '', l: c.l || '' }); return;
          }
          if (m[1] === 'join' && c.t) localStorage.setItem('travel.pendingJoin', JSON.stringify({ t: c.t, n: c.n || '' }));
          msg.innerHTML = '✅ Project filled in — now type your email and password and tap <b>Sign in</b>.'; $('#sync-msg', form).textContent = '';
          form.elements.email.focus();
        } catch { msg.textContent = '⚠️ That link looks incomplete — send it again.'; }
      });
      $('[data-forgot]', form).addEventListener('click', async (e) => {
        const v = Object.fromEntries(new FormData(form).entries()), msg = $('#sync-msg', form);
        if (!(v.url || '').trim() && !(v.key || '').trim()) { msg.innerHTML = '⚠️ First paste the setup link at the top, so this browser knows your sync project.'; return; }
        if (!/\S+@\S+\.\S+/.test(v.email || '')) { msg.textContent = '⚠️ Type your email address first.'; form.elements.email.focus(); return; }
        if (!saveCfg(v)) return;
        e.currentTarget.disabled = true;
        try {
          await Sync.sendReset(v.email.trim());
          msg.innerHTML = '📧 If that email has a Trips account, a reset link is on its way (check Junk too). <b>Open it in this same browser</b>: in Mail, right-click the link → Copy Link, then paste it into this browser’s address bar. The link works once and expires after about an hour.';
        } catch (err) { msg.textContent = '⚠️ ' + (/rate|seconds|too many/i.test(err.message) ? 'Too many emails just now — wait a minute and try again.' : err.message); }
        e.currentTarget.disabled = false;
      });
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
      if (!(v.url || '').trim() && !(v.key || '').trim()) { $('#sync-msg', form).innerHTML = '⚠️ This browser doesn’t know your sync project yet. Paste the setup link at the top (from <b>Settings → Set up my other devices…</b> on a signed-in device).'; form.elements.setupLink?.focus(); return false; }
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
  if (/service_role|sb_secret_/.test(key) || /"role":"service_role"/.test((() => { try { return atob(key.split('.')[1]); } catch { return ''; } })())) { toast('That is the SECRET key — use the anon / publishable key instead', 5000); return false; }
  Sync.setCfg({ url, key });
  return true;
}
// New password: after a reset link (tokens) or from Settings while signed in (tokens = null)
function passwordSheet(tokens) {
  const needCfg = tokens && !Sync.cfg();
  sheet({
    title: tokens ? 'Set a new password' : 'Change password',
    saveLabel: tokens ? 'Save and sign in' : 'Save',
    body: `${needCfg ? `<div class="hint-card" style="margin-top:0">This browser doesn’t know your sync project yet. Paste the setup link (from <b>Settings → Set up my other devices…</b> on a signed-in device), or open the reset link in the browser where you asked for it.
        <div class="group" style="margin-top:8px">${fld('Setup link', inp('setupLink', '', 'autocapitalize="off" spellcheck="false" placeholder="Paste the setup link"'))}</div></div>` : ''}
      <div class="group">${fld('New password', `<input name="pw" type="password" autocomplete="new-password" minlength="8" autofocus style="flex:1"><button type="button" class="copy-btn" data-show aria-label="Show or hide the password">Show</button>`)}</div>
      <p class="hint">At least 8 characters. Your browser or iCloud Passwords can save it for your other devices.</p><p class="hint" id="pw-msg"></p>`,
    onOpen(form) {
      $('[data-show]', form).addEventListener('click', (e) => { const i = form.elements.pw; i.type = i.type === 'password' ? 'text' : 'password'; e.currentTarget.textContent = i.type === 'password' ? 'Show' : 'Hide'; });
    },
    async onSave(v, form) {
      const msg = $('#pw-msg', form);
      if ((v.pw || '').length < 8) { msg.textContent = '⚠️ Use at least 8 characters.'; return false; }
      if (needCfg) {
        const m = /#(setup|join)=([^&\s]+)/.exec((v.setupLink || '').trim());
        try { const c = JSON.parse(unb64url(m[2])); Sync.setCfg({ url: c.url || c.u, key: c.key || c.k }); } catch { msg.textContent = '⚠️ Paste the setup link first.'; return false; }
      }
      try {
        if (tokens) { await Sync.recover(tokens, v.pw); toast('Password saved — you’re signed in'); }
        else { await Sync.changePassword(v.pw); toast('Password changed'); }
        render();
      } catch (e) { msg.textContent = '⚠️ ' + e.message; return false; }
    },
  });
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
    body: `<p class="hint" style="margin:0 4px 10px">Send this link to your own iPhone, iPad or Mac (AirDrop or Messages to yourself). Open it in Safari or Chrome, install Trips (steps below), then sign in with the same email and password. The link holds only the project address and its public key — not your password. To share a trip with someone else, use <b>Share</b> inside the trip instead.</p>
      <div class="group" style="padding:12px 16px;word-break:break-all;font:13px ui-monospace,Menlo,monospace">${esc(link)}</div>
      <div class="toolbar"><button type="button" class="btn primary" data-share>Send link…</button><button type="button" class="btn" data-copy>Copy</button></div>
      <h2 class="section">Installing Trips</h2>${Device.installHTML()}`,
    onOpen(form) {
      $('[data-copy]', form).addEventListener('click', () => copy(link, 'setup link'));
      $('[data-share]', form).addEventListener('click', async () => { if (navigator.share) { try { await navigator.share({ url: link, title: 'Trips setup' }); } catch {} } else copy(link, 'setup link'); });
    },
  });
}
function manageTemplates() {
  const list = [...templates('packing'), ...templates('documents')];
  sheet({
    title: 'Templates',
    body: list.length ? `<div class="group">${list.map((tp) => `<div class="row"><div class="grow"><div class="title">${esc(tp.data.name)} <span class="muted small">${tp.data.type === 'documents' ? 'documents' : 'packing'}</span></div><div class="meta">${esc(tp.data.items.map((i) => i.text).join(', ').slice(0, 120))}</div></div><button type="button" class="copy-btn" style="color:var(--red)" data-del-tpl="${tp.id}">Delete</button></div>`).join('')}</div>`
      : '<div class="empty">No templates. Open a trip’s Packing list and tap “Save as template”.</div>',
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
  const docs = (await DB.all('docs')).filter((d) => !d.deleted).map(({ id, kind, data, updated_at, visibility }) => ({ id, kind, data, updated_at, visibility }));
  const files = {};
  for (const d of docs.filter((x) => x.kind === 'file')) { const b = await DB.get('blobs', d.id); if (b) files[d.id] = await b64(b.blob); }
  await shareOrDownload(`trips-backup-${todayISO()}.json`, 'application/json', JSON.stringify({ app: 'trips', version: 3, exported: new Date().toISOString(), docs, files }));
}
// ---------------------------------------------------------------- review by Claude
// One trip's plan (the trip document only: bookings, itinerary, lists, notes, expenses). Private items
// (passports, insurance, loyalty numbers) and attached files are separate records and are NOT included.
// The file carries the plan twice: `base` as exported and `data` for Claude to edit. Restoring merges
// item by item (Merge.merge3), so anything changed in the app since the export is kept — and where both
// changed the same field, the app's version wins.
const CLAUDE_HOWTO = [
  'Trip plan exported from the Trips app for review and refinement.',
  'Edit ONLY "data". Leave "base" exactly as it is: the app uses it to keep changes made on the phone since this export.',
  'Keep every existing item\'s "id". Give each new item a new unique id string (e.g. "c-" plus random letters). Remove an item by deleting it from its list.',
  'Use the same fields as existing items in the same list. Dates YYYY-MM-DD, times HH:MM (24 h).',
  'Lists: transport, housing, food, activities, car = bookings; itinerary = day plan; todo, packing, shopping = checklists (done true/false); notebook = notes; tips/phrases = local tips; expenses = money.',
  'Save the result as a NEW .json file and restore it in Trips → Settings → Restore backup.',
];
function exportForClaude(tripId) {
  const all = trips().sort((a, b) => (a.data.start || '9').localeCompare(b.data.start || '9'));
  if (!all.length) { toast('No trips yet'); return; }
  const go = async (id) => {
    const t = getTrip(id); if (!t) return;
    const data = structuredClone(t.data);
    const slug = (t.data.name || 'trip').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 40) || 'trip';
    const out = { app: 'trips', kind: 'trip-plan', version: 1, exported: new Date().toISOString(), howTo: CLAUDE_HOWTO,
      trip: { id: t.id, name: t.data.name, updated_at: t.updated_at }, base: data, data: structuredClone(data) };
    await shareOrDownload(`trip-${slug}-for-claude-${todayISO()}.json`, 'application/json', JSON.stringify(out, null, 1));
    toast('Saved — keep it outside the travel-app folder (e.g. Desktop)', 4000);
  };
  if (tripId || all.length === 1) return go(tripId || all[0].id);
  const r = route();
  sheet({
    title: 'Export for Claude',
    saveLabel: 'Export',
    body: `<div class="group">${fld('Trip', sel('trip', all.map((t) => [t.id, `${t.data.emoji || ''} ${t.data.name}`]), r.view === 'trip' && r.id ? r.id : defaultTripId()))}</div>
      <p class="hint">Only the plan is exported: bookings, itinerary, to-do / packing / shopping lists, notes, tips and expenses. Passport and ID numbers, insurance details, loyalty numbers and attached files are left out.</p>
      <p class="hint">Then ask Claude to read the file and refine the trip. When it gives you a refined file, restore it in Settings → Restore backup: it is merged item by item, and anything you changed meanwhile is kept.</p>`,
    async onSave(v) { await go(v.trip); },
  });
}
// Compare a refined plan with the version it was made from: '' when nothing changed
// sug = one of Claude's suggestions: its new items always get the same ids, so two devices applying it leave one copy;
// and data.patch means base and plan hold only the items it touches (tools/split-plan.mjs), not the whole trip
function planDiff(t, base0, edited0, sug) {
  const edited = structuredClone(edited0), base = structuredClone(base0), patch = !!sug?.data.patch;
  if (!patch) { migrateTrip(edited, t.id); migrateTrip(base, t.id); }
  const LISTS = [...SEC_KEYS, 'todo', 'packing', 'shopping', 'expenses', 'itinerary', 'destinations', 'notebook', 'tips', 'phrases', 'travellers'];
  for (const k of LISTS) (edited[k] || []).forEach((it, i) => { if (it && typeof it === 'object' && !it.id) it.id = sug ? `${sug.id}-${k}-${i}` : uid(); });
  // What Claude changed, compared with the export
  let added = 0, changed = 0, removed = 0;
  for (const k of LISTS) {
    const bm = new Map((base[k] || []).map((x) => [x.id, x])), em = new Map((edited[k] || []).map((x) => [x.id, x]));
    for (const [id, x] of em) { if (!bm.has(id)) added++; else if (!Merge.eq(bm.get(id), x)) changed++; }
    for (const id of bm.keys()) if (!em.has(id)) removed++;
  }
  const details = ['name', 'start', 'end', 'destination', 'emoji', 'cover', 'us'].filter((k) => !Merge.eq(base[k], edited[k])).length;
  const parts = [added && `${added} added`, changed && `${changed} changed`, removed && `${removed} removed`, details && 'trip details updated'].filter(Boolean).join(', ');
  return { parts, base, edited };
}
// Merge item by item: what changed in the app since `base` is kept; where both changed a field, the app wins
async function applyPlan(t, base, edited) {
  await updateTrip(t.id, (d) => {
    const m = Merge.merge3(base, structuredClone(d), edited, true);
    for (const k of Object.keys(d)) delete d[k];
    Object.assign(d, m);
    migrateTrip(d, t.id);
  });
}
async function mergeTripPlan(j) {
  const t = getTrip(j.trip?.id) || trips().find((x) => x.data.name.trim().toLowerCase() === String(j.trip?.name || '').trim().toLowerCase());
  if (!t) throw new Error(`The trip “${j.trip?.name || '?'}” isn’t on this device.`);
  if (!canEditTrip(t.id)) { toast(VIEW_ONLY_MSG, 4000); return; }
  if (!j.data || typeof j.data !== 'object' || !j.base || typeof j.base !== 'object') throw new Error('This trip file is incomplete.');
  const { parts, base, edited } = planDiff(t, j.base, j.data);
  if (!parts) { toast('That file has no changes to apply'); return; }
  if (!confirm(`Apply the refinements to “${t.data.name}”?\n\n${parts}.\n\nAnything you changed in the app since the export is kept.`)) return;
  await applyPlan(t, base, edited);
  await loadAll(); location.hash = `#/trip/${t.id}`; render();
  toast(`Refinements applied: ${parts}`, 4000);
}

// Claude's suggestions: Claude has its own login and is added to a trip like any other person. It never edits the
// trip itself: it leaves one item (section 'claude') per change, with a line saying what it is, who it affects and
// the items it touches before and after. They are approved like any other suggestion: sec-suggest.js.
async function restoreBackup(file) {
  try {
    const j = JSON.parse(await file.text());
    if (j.app === 'trips' && j.kind === 'trip-plan') return await mergeTripPlan(j);
    if (j.app !== 'trips' || !Array.isArray(j.docs)) throw new Error('Not a Trips backup file');
    let n = 0;
    // A trip file whose trip isn't here yet but has the same name as one of mine: offer to merge into mine
    const remap = {};
    for (const d of j.docs.filter((x) => x.kind === 'trip' && !store.docs.get(x.id))) {
      const same = trips().find((t) => t.data.name.trim().toLowerCase() === (d.data.name || '').trim().toLowerCase());
      if (same && confirm(`You already have a trip called “${same.data.name}”. Add the imported bookings and lists to it?\n\nOK = add to my existing trip · Cancel = import as a separate trip`)) remap[d.id] = same.id;
    }
    for (const d of j.docs) if (d.data?.tripId && remap[d.data.tripId]) d.data.tripId = remap[d.data.tripId];
    for (const [from, to] of Object.entries(remap)) {
      const inc = j.docs.find((x) => x.id === from).data;
      migrateTrip(inc, to);
      await updateTrip(to, (x) => {
        for (const k of [...SEC_KEYS, 'todo', 'packing', 'shopping', 'expenses', 'itinerary', 'notebook', 'tips', 'phrases']) {
          const have = new Set(x[k].map((y) => y.id)), txt = new Set(x[k].map((y) => (y.title || y.text || '').trim().toLowerCase()).filter(Boolean));
          for (const y of inc[k] || []) if (!have.has(y.id) && !txt.has((y.title || y.text || '').trim().toLowerCase())) x[k].push(y);
        }
        for (const y of inc.destinations || []) {
          const mine = x.destinations.find((z) => z.name.toLowerCase() === y.name.toLowerCase());
          if (!mine) x.destinations.push(y);
          else { if (!mine.start) mine.start = y.start; if (!mine.end) mine.end = y.end; }
        }
        for (const y of inc.travellers || []) { const m = x.travellers.find((z) => z.name.toLowerCase() === y.name.toLowerCase()); if (!m) x.travellers.push(y); else if (!m.full && y.full) m.full = y.full; }
        if (!x.start) x.start = inc.start; if (!x.end) x.end = inc.end;
        if (!x.destination) x.destination = inc.destination;
        if (!x.emoji || x.emoji === '✈️') x.emoji = inc.emoji || x.emoji;
      });
      n++;
    }
    for (const d of j.docs) {
      if (remap[d.id]) continue;
      const cur = store.docs.get(d.id);
      if (cur && !cur.deleted && cur.updated_at >= d.updated_at) continue;
      if (d.kind === 'file' && j.files?.[d.id]) {
        const bin = Uint8Array.from(atob(j.files[d.id]), (ch) => ch.charCodeAt(0));
        await DB.put('blobs', { id: d.id, blob: new Blob([bin], { type: d.data.type }), uploaded: false });
      }
      if (d.kind === 'trip') migrateTrip(d.data, d.id);
      await saveDoc({ id: d.id, kind: d.kind, data: d.data, deleted: false, updated_at: d.updated_at, visibility: d.visibility || 'trip' });
      n++;
    }
    await loadAll();
    const tripDocs = j.docs.filter((x) => x.kind === 'trip');
    toast(`Imported ${n} item${n === 1 ? '' : 's'}`);
    if (tripDocs.length === 1) { const id = Object.values(remap)[0] || tripDocs[0].id; if (getTrip(id)) { location.hash = `#/trip/${id}`; return; } }
    render();
  } catch (e) { toast('Could not restore: ' + e.message, 4000); }
}

// ---------------------------------------------------------------- core actions
Object.assign(ACTIONS, {
  'quick-add': () => quickAdd(),
  collapse: async (el) => {
    const { id, key } = el.dataset;
    await setPrefs((p) => { p.collapsed = p.collapsed || {}; const l = new Set(p.collapsed[id] || []); l.has(key) ? l.delete(key) : l.add(key); p.collapsed[id] = [...l]; });
    render();
  },
  'new-trip': () => tripForm(null),
  'trip-travellers': (el) => Travellers.tripSheet(el.dataset.id),
  'my-travellers': () => Travellers.manage(),
  'edit-trip': (el) => tripForm(getTrip(el.dataset.id)),
  people: (el) => peopleSheet(el.dataset.id),
  'import-note': () => importNote(),
  'open-entry': (el, e) => { if (e.target.closest('.copy-btn')) return; openEntry(getTrip(el.dataset.id), el.dataset.sec, el.dataset.item); },
  'add-item': (el) => itemForm(el.dataset.id, el.dataset.sec),
  'add-pic': (el) => Pics.addSheet(el.dataset.id, el.dataset.sec),
  'parked-here': (el) => parkedHere(el.dataset.id),
  'item-expense': (el) => { const t = getTrip(el.dataset.id), x = t.data[el.dataset.sec].find((y) => y.id === el.dataset.item); Money.expenseForm(t.id, null, { amount: x.price, currency: x.currency || settings.home, cat: el.dataset.sec === 'housing' ? 'lodging' : el.dataset.sec === 'car' || el.dataset.sec === 'transport' ? 'transport' : el.dataset.sec, text: x.title || typeInfo(el.dataset.sec, x.type)[2], date: x.date || todayISO(), payer: tripMembers(t.id).length > 1 ? Sync.state.userId : '', fromItem: { sec: el.dataset.sec, id: x.id } }); },
  'edit-item': (el, e) => { if (e.target.closest('.copy-btn, a')) return; const t = getTrip(el.dataset.id); itemForm(t.id, el.dataset.sec, t.data[el.dataset.sec].find((x) => x.id === el.dataset.item)); },
  copy: (el) => copy(el.dataset.text),
  toggle: async (el, e) => {
    if (e.target.closest('.edit-mini, .copy-btn')) return;
    const list = el.dataset.list;
    let nowDone = false;
    if (list === 'shopping' && isPrivShop(el.dataset.item)) await updateItem(el.dataset.item, (p) => { p.done = !p.done; nowDone = p.done; });
    else await updateTrip(el.dataset.id, (d) => { const p = d[list].find((x) => x.id === el.dataset.item); if (p) { p.done = !p.done; nowDone = p.done; } });
    render();
    if (list === 'shopping' && nowDone && !isPrivShop(el.dataset.item)) toast('Bought — tap “Log as expense” to add what it cost');
  },
  'edit-todo': (el) => todoForm(el.dataset.id, getTrip(el.dataset.id).data.todo.find((x) => x.id === el.dataset.item)),
  // Only the list entry goes: an expense logged from a shopping item is its own record and stays
  'remove-done': async (el) => { const k = el.dataset.list; if (k === 'shopping' && isPrivShop(el.dataset.item)) { await saveDoc({ ...store.docs.get(el.dataset.item), deleted: true }); render(); return; } await updateTrip(el.dataset.id, (d) => { d[k] = d[k].filter((x) => x.id !== el.dataset.item); }); render(); },
  'remove-all-done': async (el) => {
    const k = el.dataset.list, t = getTrip(el.dataset.id), ids = new Set((k === 'shopping' ? shopList(t) : t.data[k]).filter((x) => x.done).map((x) => x.id));
    const ask = k === 'shopping' ? `Remove all bought items (${ids.size}) for good? Expenses already logged stay.` : `Remove all done to-dos (${ids.size}) for good?`;
    if (!ids.size || !confirm(ask)) return;
    await updateTrip(el.dataset.id, (d) => { d[k] = d[k].filter((x) => !ids.has(x.id)); });
    for (const id of ids) if (isPrivShop(id)) await saveDoc({ ...store.docs.get(id), deleted: true });
    render();
  },
  'edit-packing': (el) => packForm(el.dataset.id, getTrip(el.dataset.id).data.packing.find((x) => x.id === el.dataset.item)),
  'edit-shopping': (el) => shopForm(el.dataset.id, shopList(getTrip(el.dataset.id)).find((x) => x.id === el.dataset.item)),
  'new-shopping': (el) => shopForm(el.dataset.id, null, { forWhom: el.dataset.who, cat: el.dataset.cat }),
  'shop-expense': (el) => Money.fromShopping(el.dataset.id, el.dataset.item),
  'use-template': (el) => templatePicker(el.dataset.id),
  'save-template': (el) => saveTemplate(myPacking(getTrip(el.dataset.id))),
  untick: async (el) => { if (confirm('Untick every item?')) { await updateTrip(el.dataset.id, (d) => d.packing.forEach((p) => { p.done = false; })); render(); } },
  'add-note': (el) => noteForm(el.dataset.id),
  'edit-note': (el) => noteForm(el.dataset.id, getTrip(el.dataset.id).data.notebook.find((x) => x.id === el.dataset.item)),
  'note-check': async (el, e) => {
    if (e.target.closest('a')) return;
    await updateTrip(el.dataset.id, (d) => {
      const n = d.notebook.find((x) => x.id === el.dataset.item); if (!n) return;
      const lines = n.body.split('\n'); const i = +el.dataset.line;
      lines[i] = lines[i].replace(/\[( |x|X)\]/, (m, c) => c === ' ' ? '[x]' : '[ ]');
      n.body = lines.join('\n'); n.updated = Date.now();
    });
    render();
  },
  'sync-setup': () => signInSheet(),
  'set-name': () => nameSheet(),
  'change-password': () => passwordSheet(null),
  'sync-now': async () => {
    toast('Syncing…'); await Sync.run();
    const s = Sync.state;
    if (s.status === 'ok') toast('Everything is synced'); else if (s.status === 'err') toast('Sync problem: ' + s.message, 6000); else if (s.status === 'offline') toast(s.message, 4000);
  },
  'sign-out': async () => { if (confirm('Sign out on this device? Your trips stay in the cloud; shared trips stay shared.')) { await Sync.signOut(); render(); } },
  'setup-link': () => setupLink(),
  export: () => exportBackup(),
  'export-claude': () => exportForClaude(),
  templates: () => manageTemplates(),
});

// ---------------------------------------------------------------- events
const STOP = ['item-expense', 'collapse', 'copy', 'edit-todo', 'remove-done', 'edit-packing', 'edit-shopping', 'shop-expense', 'open-file'];
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]'); if (!el) return;
  if (STOP.includes(el.dataset.act)) e.stopPropagation();
  const fn = ACTIONS[el.dataset.act];
  if (fn) fn(el, e);
});
document.addEventListener('keydown', (e) => {
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[role=checkbox],[role=button]')) { e.preventDefault(); e.target.click(); }
  if (e.key === 'Escape') { const s = $('#sheet-root').lastElementChild; if (s) $('[data-s=cancel]', s)?.click(); else $('.viewer [data-v=close]')?.click(); }
  if (e.key === 'n' && (e.metaKey || e.ctrlKey) && !$('.sheet-bg')) { e.preventDefault(); quickAdd(); }
});
document.addEventListener('submit', async (e) => {
  const f = e.target.closest('[data-form]'); if (!f || !/^add-(todo|packing|shopping)$/.test(f.dataset.form)) return;
  e.preventDefault();
  const list = f.dataset.form.slice(4);
  const text = f.elements.text.value.replace(/\s+/g, ' ').trim(); if (!text) return;
  const cat = f.elements.cat?.value, who = f.elements.who?.value, pfor = f.elements.pfor?.value;
  await updateTrip(f.dataset.id, (d) => {
    if (list === 'packing') d.packing.push({ id: uid(), text, cat, done: false, ...(pfor ? { who: [pfor] } : {}) });
    else if (list === 'todo') d.todo.push({ id: uid(), text, done: false, due: Parse.dates(text)[0]?.iso || '' });
    else d.shopping.push(newShop(f.dataset.id, text, who));
  });
  render();
  const again = $(`[data-form=add-${list}] [name=text]`); if (again) { again.focus(); if (cat) $(`[data-form=add-${list}] select`).value = cat; if (who) $(`[data-form=add-${list}] select`).value = who; const pf = $(`[data-form=add-${list}] [name=pfor]`); if (pf && pfor !== undefined) pf.value = pfor; }
});
document.addEventListener('change', (e) => {
  const box = e.target.name === 'who' && e.target.closest('form, .sheet')?.querySelector('[data-who-other]');
  if (box) { box.hidden = e.target.value !== '*'; if (!box.hidden) box.querySelector('input').focus(); }
});
document.addEventListener('input', (e) => {
  if (e.target.id === 'q') runSearch();
  if (e.target.matches('[data-form=add-packing] [name=text]')) { const s = $('[data-form=add-packing] select'); if (s && !s.dataset.touched) s.value = guessPackCat(e.target.value); }
});
document.addEventListener('change', (e) => {
  if (e.target.id === 'thai-en') { ThaiEn.set(e.target.checked); toast(e.target.checked ? 'What people write will be translated' : 'What people write is shown as written'); }
  if (e.target.id === 'home-cur') { settings.home = e.target.value; saveSettings(); toast('Home currency: ' + settings.home); }
  if (e.target.id === 'units') { settings.units = e.target.value; saveSettings(); }
  if (e.target.id === 'maps-app') { const v = e.target.value; setPrefs((p) => { if (v) p.maps = v; else delete p.maps; }); }
  if (e.target.id === 'restore-in' && e.target.files[0]) restoreBackup(e.target.files[0]);
  if (e.target.matches('[data-form=add-packing] select')) e.target.dataset.touched = '1';
});
window.addEventListener('hashchange', (e) => Trail.moved(e));
window.addEventListener('docs-changed', async () => {
  await loadAll();
  await linkForPeople().catch((e) => console.warn('link', e));
  await MyDocs.relink().catch((e) => console.warn('mydocs link', e));
  const busy = $('.sheet-bg') || $('.viewer') || document.activeElement?.closest?.('[data-form]') || document.activeElement?.closest?.('.conv');
  if (!busy) render();
});
window.addEventListener('view-only-reverted', (e) => toast(`👀 View only — ${e.detail} change${e.detail === 1 ? '' : 's'} on a shared trip could not be saved and ${e.detail === 1 ? 'was' : 'were'} undone`, 5000));
// ---------------------------------------------------------------- "Zara added …"
// When a sync brings in changes someone else made, say who and what, once per sync.
const CHANGE_NOUN = { transport: 'booking', car: 'car booking', housing: 'stay', activities: 'activity', food: 'restaurant', todo: 'to-do',
  packing: 'packing item', shopping: 'shopping item', expenses: 'expense', itinerary: 'itinerary entry', destinations: 'place',
  notebook: 'note', tips: 'tip', phrases: 'phrase', travellers: 'traveller' };
const ITEM_NOUN = { doccheck: 'a documents checklist entry', health: 'health & insurance details', claude: 'suggestions from Claude', suggest: 'a suggestion' };
function describeTripChanges(before, after) {
  const out = [], q = (s) => `“${String(s).length > 50 ? String(s).slice(0, 49) + '…' : s}”`;
  const name = (k, x) => x.title || x.text || x.name || (k === 'expenses' ? `${x.amount} ${x.currency}` : '');
  for (const k of Object.keys(CHANGE_NOUN)) {
    const was = new Map((before?.[k] || []).map((x) => [x.id, x])), now = after?.[k] || [];
    for (const x of now) {
      const o = was.get(x.id), n = name(k, x);
      if (!o) out.push(`added ${CHANGE_NOUN[k]} ${q(n)}`);
      else if (!Merge.eq(o, x)) {
        const onlyDone = Merge.eq({ ...o, done: 0 }, { ...x, done: 0 });
        out.push(onlyDone ? `${x.done ? 'ticked' : 'unticked'} ${q(n)}` : `changed ${CHANGE_NOUN[k]} ${q(n)}`);
      }
      was.delete(x.id);
    }
    for (const x of was.values()) out.push(`removed ${CHANGE_NOUN[k]} ${q(name(k, x))}`);
  }
  if (['name', 'start', 'end', 'destination'].some((k) => !Merge.eq(before?.[k], after?.[k]))) out.push('changed the trip name or dates');
  return out;
}
// ---------------------------------------------------------------- green dots: what others added since I last looked
// A sync that brings in someone else's additions or changes lights a green dot on that section's tile (and on the
// trip in the trips list) until I open the section. Kept per person on each device (not synced between devices).
const Unseen = (() => {
  const key = () => 'travel.unseen.' + (Sync.state.userId || 'local');
  const read = () => { try { return JSON.parse(localStorage.getItem(key()) || '{}') || {}; } catch { return {}; } };
  const write = (o) => { try { localStorage.setItem(key(), JSON.stringify(o)); } catch {} };
  const TRIP_TILE = { transport: 'transport', car: 'car', housing: 'housing', activities: 'activities', food: 'food', todo: 'todo', packing: 'packing', shopping: 'shopping',
    expenses: 'expenses', settlements: 'expenses', itinerary: 'itinerary', notebook: 'notes', tips: 'tips', phrases: 'tips' };
  const ITEM_TILE = { doccheck: 'documents', health: 'health', suggest: 'suggest', claude: 'suggest' };
  function tilesOf(c) {
    const out = new Set();
    if (c.deleted) return out;
    if (c.kind === 'file') out.add('documents');
    else if (c.kind === 'item') { if (ITEM_TILE[c.after?.section]) out.add(ITEM_TILE[c.after.section]); }
    else if (c.kind === 'trip') for (const [k, tile] of Object.entries(TRIP_TILE)) {
      const was = new Map((c.before?.[k] || []).map((x) => [x.id, x]));
      for (const x of c.after?.[k] || []) {
        if (was.has(x.id) && Merge.eq(was.get(x.id), x)) continue;
        out.add(tile);
        if (SEC_KEYS.includes(k) && x.date) out.add('itinerary');   // a dated booking shows on the itinerary too
        if (k === 'transport' && x.type === 'flight') out.add('flights');
      }
    }
    return out;
  }
  function note(list) {
    const o = read(), r = route(); let n = 0;
    for (const c of list) {
      if (!c.tripId || !c.by || c.by === Sync.state.userId) continue;
      for (const s of tilesOf(c)) {
        if (r.view === 'trip' && r.id === c.tripId && r.sec === s) continue;   // already looking at it
        (o[c.tripId] ||= {})[s] = Date.now(); n++;
      }
    }
    if (n) write(o);
    return n;
  }
  const has = (tripId, sec) => !!read()[tripId]?.[sec];
  const anyIn = (tripId) => Object.keys(read()[tripId] || {}).length > 0;
  function seen(tripId, sec) { const o = read(); if (!o[tripId]?.[sec]) return; delete o[tripId][sec]; if (!Object.keys(o[tripId]).length) delete o[tripId]; write(o); }
  const dot = (on) => on ? '<span class="ti-dot" role="img" aria-label="New"></span>' : '';
  return { note, has, anyIn, seen, dot };
})();
// While a form or document is open the notice waits, so it never covers what is being filled in
let heldChanges = [], heldTimer = null;
function showRemoteChanges(list) {
  heldChanges.push(...list); clearTimeout(heldTimer);
  if ($('.sheet-bg') || $('.viewer')) { heldTimer = setTimeout(() => showRemoteChanges([]), 1000); return; }
  list = heldChanges; heldChanges = [];
  const groups = new Map();
  for (const c of list) {
    if (!c.tripId || !getTrip(c.tripId)) continue;
    const key = c.tripId + '|' + c.by;
    const lines = groups.get(key) || []; groups.set(key, lines);
    if (c.kind === 'trip') lines.push(...describeTripChanges(c.before, c.after));
    else if (c.isNew && !c.deleted) lines.push(c.kind === 'file' ? `added a file “${c.after?.name || 'document'}”` : `added ${ITEM_NOUN[c.after?.section] || 'an item'}`);
  }
  for (const [key, lines] of groups) {
    if (!lines.length) continue;
    const [tripId, by] = key.split('|'), t = getTrip(tripId);
    const who = memberName(Sync.membersOf(tripId).find((m) => m.user_id === by)) || 'Someone on the trip';
    let box = $('#remote-notice');
    if (!box) { box = document.createElement('div'); box.id = 'remote-notice'; box.setAttribute('role', 'status'); document.body.append(box); }
    const shown = lines.slice(0, 4), more = lines.length - shown.length;
    box.innerHTML = `<div class="rn-head">👤 <b>${esc(who)}</b> updated <b>${esc(t.data.name)}</b></div>
      <ul>${shown.map((l) => `<li>${esc(l[0].toUpperCase() + l.slice(1))}</li>`).join('')}${more > 0 ? `<li class="muted">and ${more} more</li>` : ''}</ul>
      <div class="small muted">Already saved on this device.</div>
      <div class="rn-btns"><button type="button" data-rn="ok">OK</button><button type="button" class="primary" data-rn="open">Open trip</button></div>`;
    box.hidden = false;
    box.onclick = (e) => {
      const b = e.target.closest('[data-rn]'); if (!b) return;
      box.hidden = true;
      if (b.dataset.rn === 'open') location.hash = `#/trip/${tripId}`;
    };
  }
}
window.addEventListener('lang-changed', () => render()); // dates and numbers are drawn in the chosen language
window.addEventListener('remote-changes', async (e) => { await loadAll(); showRemoteChanges(e.detail || []); if (Unseen.note(e.detail || []) && !$('.sheet-bg') && !$('.viewer')) render(); Suggest.reconcile().then((n) => { if (n && !$('.sheet-bg')) render(); }).catch(() => {}); });
window.addEventListener('blob-ready', () => { const s = route().sec; if ((s === 'documents' || s === 'health') && !$('.sheet-bg') && !$('.viewer')) render(); });
Sync.on(() => {
  Countdown.badge();
  const r = route();
  if (r.view === 'settings' && !$('.sheet-bg')) render();
  else { const b = $('#sync-badge'); if (b) b.innerHTML = syncBadge(); }
});

// ---------------------------------------------------------------- service worker + update banner
// The version this device runs (its cache name, trips-vNN), shown in Settings
// Settings is redrawn after every sync: the last answer is kept, so the line does not go back to "Checking…" each time.
let newestSeen = { v: 0, at: 0 };
const savedBuild = async () => !('caches' in window) ? 0 : (await caches.keys()).filter((k) => /^trips-v\d+$/.test(k)).map((k) => +k.slice(7)).sort((a, b) => b - a)[0] || 0;
function newestLine(newest) {
  const m = $('[data-newest]'); if (!m) return;
  const text = newest > BUILD ? `Version ${newest} is ready: tap Update now` : newest ? '✓ This is the newest version' : 'Could not check: no internet connection';
  if (m.textContent !== I18N.tr(text)) m.textContent = text;
  m.style.color = newest > BUILD ? 'var(--red)' : '';
}
async function showBuild() {
  const el = $('[data-build]'); if (!el) return;
  el.textContent = String(BUILD);
  if (newestSeen.v) newestLine(newestSeen.v);   // before anything waits, so nothing flashes
  // the code running now; when the saved copy for next time is older, say so (Update now replaces it)
  const v = await savedBuild();
  if (v && v < BUILD) el.textContent = `${BUILD} (saved copy ${v})`;
  if (newestSeen.v && Date.now() - newestSeen.at < 60e3) return;
  const newest = await newestOnline();
  if (newest) newestSeen = { v: newest, at: Date.now() };
  newestLine(newest);
}
// The newest version on the website (sw.js is never served from the saved copy); 0 when it cannot be reached
async function newestOnline() {
  try { return +(/trips-v(\d+)/.exec(await (await fetch('sw.js?t=' + Date.now(), { cache: 'no-store', signal: AbortSignal.timeout?.(8000) })).text()) || [])[1] || 0; } catch { return 0; }
}
// Go straight to the newest version: drop this device's saved copy of the app and load it again (trips and data stay)
async function freshLoad() {
  try { await Promise.race([Sync.run?.(), new Promise((ok) => setTimeout(ok, 5000))]); } catch {}
  for (const r of (await navigator.serviceWorker?.getRegistrations?.()) || []) await r.unregister();
  // the browser keeps its own copies for some minutes too: replace them
  const files = ['./', ...[...document.querySelectorAll('script[src], link[rel=stylesheet]')].map((e) => e.src || e.href).filter((u) => u.startsWith(location.origin))];
  await Promise.all(files.map((u) => fetch(u, { cache: 'reload' }).catch(() => {})));
  if ('caches' in window) for (const k of await caches.keys()) if (/^trips-v/.test(k)) await caches.delete(k);
  try { sessionStorage.setItem('trips-updated', '1'); } catch {}   // the reloaded app says it is done
  location.reload();
}
ACTIONS.whose = (el) => { whoseView.set(el.dataset.where + ':' + el.dataset.id, el.dataset.p); render(); };
ACTIONS['force-update'] = async (el) => {
  if (el.disabled) return;
  el.disabled = true;
  try {
    const newest = await newestOnline(), saved = await savedBuild();
    if (!newest) { toast('No internet connection: the app stays as it is', 4000); return; }   // never drop the saved copy offline
    newestSeen = { v: newest, at: Date.now() }; newestLine(newest);
    if (newest <= BUILD && !(saved && saved < BUILD)) { toast('✅ You already have the newest version', 4000); return; }   // nothing to download: no reload
    if (!confirm('Load the newest version of the app now? Your trips and documents stay; only the app itself is downloaded again.')) return;
    toast('Updating…', 8000);
    await freshLoad();
  } finally { el.disabled = false; }
};
// After an update: say that it finished, and which version it is now
function updateDone() {
  try { if (!sessionStorage.getItem('trips-updated')) return; sessionStorage.removeItem('trips-updated'); } catch { return; }
  toast(`✅ Updated: you now have version ${BUILD}`, 5000);
}
// The version number of a waiting worker (0 when it does not answer: workers before v77, which are older anyway)
function swVersion(w) {
  return new Promise((res) => {
    const ch = new MessageChannel();
    const t = setTimeout(() => res(0), 3000);
    ch.port1.onmessage = (e) => { clearTimeout(t); res(+String(e.data).replace(/\D/g, '') || 0); };
    try { w.postMessage('VERSION', [ch.port2]); } catch { clearTimeout(t); res(0); }
  });
}
function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('sw.js').then((reg) => {
    let offered = 0;
    // A waiting worker is not always newer: a CDN edge can briefly serve an older sw.js, and iOS can keep a
    // worker waiting after Reload. Offer the banner only for a newer version; take the same version quietly.
    const show = async () => {
      const w = reg.waiting;
      if (!w || !navigator.serviceWorker.controller) return;
      const v = await swVersion(w) || await newestOnline();   // iOS: a sleeping worker may not answer
      if (reg.waiting !== w) return;
      if (v > BUILD) { offered = v; $('#update-banner').hidden = false; }
      else if (v === BUILD) w.postMessage('SKIP_WAITING');
    };
    show();
    // the website has a newer version but no worker offered it: show the banner anyway
    const look = async () => { const n = await newestOnline(); if (n > BUILD) { offered = Math.max(offered, n); $('#update-banner').hidden = false; } };
    setTimeout(look, 20e3);
    reg.addEventListener('updatefound', () => { const w = reg.installing; w?.addEventListener('statechange', () => { if (w.state === 'installed') show(); }); });
    setInterval(() => reg.update().catch(() => {}), 30 * 60e3);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { reg.update().catch(() => {}); setTimeout(look, 20e3); } });
    $('#update-reload').onclick = async () => {
      $('#update-banner').hidden = true;
      // tapped Reload for this same version a few minutes ago and it is still waiting (iOS): load it fresh instead
      let last = {}; try { last = JSON.parse(localStorage.getItem('trips-upd-tap') || '{}'); } catch {}
      try { localStorage.setItem('trips-upd-tap', JSON.stringify({ v: offered, at: Date.now() })); } catch {}
      // … or the waiting one is missing or no longer the newest: go straight to the newest, not one step at a time
      const newest = await newestOnline(), ready = reg.waiting ? await swVersion(reg.waiting) : 0;
      if (newest && (ready < newest || (last.v === offered && Date.now() - last.at < 10 * 60e3))) { toast('Updating…', 8000); return freshLoad(); }
      if (reg.waiting) reg.waiting.postMessage('SKIP_WAITING');
      setTimeout(() => location.reload(), 2500); // iOS does not always fire controllerchange
    };
  }).catch(() => {});
  // with no worker in charge at the start (first visit, or just updated) this page is already the newest: no second reload
  let reloading = false, had = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (!had) { had = true; return; } if (!reloading) { reloading = true; location.reload(); } });
}
