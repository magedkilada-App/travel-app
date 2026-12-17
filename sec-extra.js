/* Device-aware install steps, Flight tracking, Local tips & phrases, trip cover photos,
   the next-trip countdown card + app-icon badge, and "My people" for sharing. */
'use strict';

// ------------------------------------------------------------ device & browser
const Device = (() => {
  const ua = navigator.userAgent;
  const ipad = /iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const ios = /iPhone|iPod/.test(ua) || ipad;
  const mac = /Macintosh/.test(ua) && !ipad;
  const android = /Android/.test(ua), windows = /Windows/.test(ua), cros = /CrOS/.test(ua), linux = /Linux/.test(ua) && !android;
  const browser = ios ? (/CriOS/.test(ua) ? 'chrome' : /EdgiOS/.test(ua) ? 'edge' : /FxiOS/.test(ua) ? 'firefox' : 'safari')
    : /Edg\//.test(ua) ? 'edge' : /SamsungBrowser/.test(ua) ? 'samsung' : /OPR\//.test(ua) ? 'opera' : /Firefox\//.test(ua) ? 'firefox' : /Chrome\//.test(ua) ? 'chrome' : /Safari\//.test(ua) ? 'safari' : 'other';
  const os = ipad ? 'ipad' : ios ? 'iphone' : mac ? 'mac' : android ? 'android' : windows ? 'windows' : cros ? 'chromeos' : linux ? 'linux' : 'other';
  const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  let deferred = null;   // Chrome / Edge / Android "install app" prompt, offered only when the browser fires it
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferred = e; $$('[data-act=install-now]').forEach((b) => { b.hidden = false; }); });
  window.addEventListener('appinstalled', () => { deferred = null; toast('Trips installed'); });
  const STEPS = {
    'iphone-safari': ['iPhone · Safari', ['Tap the Share button <b>⬆︎</b> (bottom of the screen).', 'Scroll down and tap <b>Add to Home Screen</b> → <b>Add</b>.']],
    'ipad-safari': ['iPad · Safari', ['Tap the Share button <b>⬆︎</b> (top right).', 'Tap <b>Add to Home Screen</b> → <b>Add</b>.']],
    'iphone-chrome': ['iPhone · Chrome', ['Tap the Share button <b>⬆︎</b> at the right of the address bar (iOS 16.4 or later).', 'Tap <b>Add to Home Screen</b> → <b>Add</b>.']],
    'ipad-chrome': ['iPad · Chrome', ['Tap the Share button <b>⬆︎</b> at the right of the address bar (iPadOS 16.4 or later).', 'Tap <b>Add to Home Screen</b> → <b>Add</b>.']],
    'mac-safari': ['Mac · Safari', ['Menu <b>File → Add to Dock…</b> → <b>Add</b> (macOS Sonoma or later).']],
    'mac-chrome': ['Mac · Chrome', ['Click the install icon at the right end of the address bar, <b>or</b>', 'menu <b>⋮ → Cast, save, and share → Install page as app…</b> → <b>Install</b>.', 'Trips then opens in its own window and appears in Launchpad and the Dock.']],
    'desktop-chrome': ['Chrome (Windows, Linux, ChromeOS)', ['Click the install icon at the right end of the address bar, <b>or</b>', 'menu <b>⋮ → Cast, save, and share → Install page as app…</b> → <b>Install</b>.']],
    'desktop-edge': ['Edge (Windows, Mac)', ['Click the install icon in the address bar, <b>or</b>', 'menu <b>⋯ → Apps → Install this site as an app</b> → <b>Install</b>.']],
    'android-chrome': ['Android · Chrome', ['Tap <b>Install</b> if Chrome offers it, <b>or</b>', 'tap <b>⋮</b> (top right) → <b>Add to Home screen</b> → <b>Install</b>.']],
    'android-samsung': ['Android · Samsung Internet', ['Tap <b>☰</b> (bottom right) → <b>Add page to</b> → <b>Home screen</b>.']],
    'android-other': ['Android · other browsers', ['Open this page in <b>Chrome</b>, then follow the Android · Chrome steps.']],
    firefox: ['Firefox', ['Firefox on computers can’t install web apps — open this page in <b>Chrome</b> or <b>Edge</b> instead.']],
  };
  function key() {
    if (os === 'iphone' || os === 'ipad') return `${os}-${browser === 'chrome' ? 'chrome' : 'safari'}`;
    if (os === 'mac') return browser === 'chrome' ? 'mac-chrome' : browser === 'edge' ? 'desktop-edge' : browser === 'firefox' ? 'firefox' : 'mac-safari';
    if (os === 'android') return browser === 'samsung' ? 'android-samsung' : browser === 'chrome' || browser === 'edge' ? 'android-chrome' : 'android-other';
    return browser === 'edge' ? 'desktop-edge' : browser === 'firefox' ? 'firefox' : 'desktop-chrome';
  }
  const block = (k) => `<p><b data-no-tr>${STEPS[k][0]}</b></p><ol class="steps">${STEPS[k][1].map((x) => `<li>${x}</li>`).join('')}</ol>`;
  function installHTML(intro = '') {
    const k = key();
    const others = ['iphone-safari', 'iphone-chrome', 'ipad-safari', 'mac-safari', 'mac-chrome', 'android-chrome', 'desktop-chrome', 'desktop-edge'].filter((x) => x !== k);
    return `<div class="group" style="padding:6px 16px 10px">
      ${intro ? `<p class="small muted">${intro}</p>` : ''}
      ${standalone() ? '<p>✅ You are using the installed app.</p>' : `${block(k)}<button class="btn primary" data-act="install-now" ${deferred ? '' : 'hidden'}>Install Trips</button>`}
      <details style="margin-top:6px"><summary class="small" style="color:var(--blue);cursor:pointer">Steps for other phones and computers</summary>${others.map(block).join('')}</details>
      <p class="small muted">The installed app keeps its own storage, separate from the browser tab: sign in (or open your invite link) once inside it.</p></div>`;
  }
  ACTIONS['install-now'] = async () => { if (!deferred) return; deferred.prompt(); await deferred.userChoice.catch(() => {}); deferred = null; render(); };
  return { ios, ipad, mac, android, os, browser, apple: ios || mac, standalone, installHTML };
})();

// ------------------------------------------------------------ Flight tracking (reads flights from Transportation)
const Flights = (() => {
  const FLIGHT_RE = /\b([A-Z]{2}|[A-Z]\d|\d[A-Z])\s?(\d{1,4})[A-Z]?\b/;
  const flightNo = (x) => { const m = FLIGHT_RE.exec(`${x.title || ''} ${x.details || ''}`.toUpperCase()); return m ? m[1] + m[2] : ''; };
  const depTime = (x) => x.date ? new Date(`${x.date}T${x.time || '00:00'}:00`) : null;
  function left(x) {
    const d = depTime(x); if (!d) return '';
    const ms = d - Date.now();
    if (ms < -6 * 36e5) return '';
    if (ms <= 0) return 'Departure time has passed';
    const days = Math.floor(ms / 864e5), h = Math.floor(ms % 864e5 / 36e5), m = Math.floor(ms % 36e5 / 6e4);
    return 'Departs in ' + (days ? `${days} d ${h} h` : h ? `${h} h ${m} min` : `${m} min`);
  }
  function card(t, x) {
    const no = flightNo(x), cd = left(x), dep = depTime(x), soon = dep && dep - Date.now() > 0 && dep - Date.now() < 48 * 36e5;
    const track = no ? `<div class="toolbar" style="margin:8px 0 0">
        <a class="btn" href="https://www.flightradar24.com/data/flights/${no.toLowerCase()}" target="_blank" rel="noopener">Flightradar24</a>
        <a class="btn" href="https://www.flightaware.com/live/flight/${no}" target="_blank" rel="noopener">FlightAware</a>
        <a class="btn" href="https://www.google.com/search?q=${encodeURIComponent(no + ' flight status')}" target="_blank" rel="noopener">Google</a></div>`
      : '<div class="meta">Add the flight number (e.g. TK70) to the title to get live-tracking links.</div>';
    return `<div class="group" style="margin-bottom:12px"><div class="row" style="cursor:default;align-items:flex-start"><span class="lead">✈️</span><div class="grow">
      <div class="title"><b>${esc(no || x.title || 'Flight')}</b>${x.from || x.to ? ` · ${esc(x.from || '…')} → ${esc(x.to || '…')}` : ''}</div>
      ${x.title && x.title !== no ? `<div class="meta">${esc(x.title)}</div>` : ''}
      ${x.date ? `<div class="meta">Departs <b>${esc(fmtDay(x.date))} ${esc(x.time || '')}</b>${x.endTime ? ` · arrives ${esc(x.endDate && x.endDate !== x.date ? fmtDay(x.endDate) + ' ' : '')}${esc(x.endTime)}` : ''} <span class="muted">(local times)</span></div>` : ''}
      ${cd ? `<div class="meta" style="color:var(--blue)">⏱ ${esc(cd)}</div>` : ''}
      <div class="meta">Terminal / seat: ${esc(x.place || '—')} · Gate: ${esc(x.gate || '—')} <button class="copy-btn" data-act="flight-gate" data-id="${t.id}" data-item="${x.id}">Edit</button></div>
      ${x.conf ? `<div class="conf"><code>${esc(x.conf)}</code><button class="copy-btn" data-act="copy" data-text="${esc(x.conf)}">Copy</button></div>` : ''}
      ${soon ? '<div class="hint-card" style="margin:8px 0 0;box-shadow:none;background:var(--card2)">🛂 Online check-in may be open now — check with the airline.</div>' : ''}
      ${track}</div></div></div>`;
  }
  VIEWS.flights = (t) => {
    const f = sortItems(t.data.transport.filter((x) => x.type === 'flight'));
    if (!f.length) return `<div class="empty small">No flights yet. Add them under Transportation (type ✈️ Flight) and they appear here with live-tracking links.</div><div class="toolbar" style="justify-content:center"><a class="btn primary" href="#/trip/${t.id}/transport">Open Transportation</a></div>`;
    const now = Date.now();
    const up = f.filter((x) => !depTime(x) || depTime(x) - now > -12 * 36e5), past = f.filter((x) => !up.includes(x));
    return `${up.map((x) => card(t, x)).join('')}${past.length ? `<h2 class="section">Earlier flights</h2>${past.map((x) => card(t, x)).join('')}` : ''}
      <p class="hint">Flights come from Transportation — edit them there. Times are as written on the booking (local at each airport); the countdown uses this device’s clock, so it can be off by the time difference. Live status opens on the tracking site.</p>`;
  };
  ACTIONS['flight-gate'] = (el) => {
    const t = getTrip(el.dataset.id), x = t.data.transport.find((y) => y.id === el.dataset.item);
    sheet({
      title: 'Terminal & gate',
      body: `<div class="group">${fld('Terminal / seat', inp('place', x.place || '', 'autofocus'))}${fld('Gate', inp('gate', x.gate || ''))}</div>`,
      async onSave(v) { await updateTrip(t.id, (d) => { const y = d.transport.find((z) => z.id === x.id); if (y) { y.place = v.place.trim(); y.gate = v.gate.trim(); } }); render(); },
    });
  };
  STOP.push('flight-gate');
  return { flightNo };
})();

// ------------------------------------------------------------ Local tips & phrases (typed by members — no translation)
(() => {
  const CATS = ['Money & tipping', 'Plugs & power', 'Phone & internet', 'Getting around', 'Etiquette', 'Safety', 'Other'];
  VIEWS.tips = (t) => {
    const d = t.data;
    const byCat = {};
    d.tips.forEach((x) => { (byCat[x.cat || 'Other'] = byCat[x.cat || 'Other'] || []).push(x); });
    return `<h2 class="section">Tips</h2>
      ${Object.keys(byCat).sort((a, b) => CATS.indexOf(a) - CATS.indexOf(b)).map((c) => `<div class="sub" style="margin:10px 4px 6px">${esc(c)}</div><div class="group">${byCat[c].map((x) => `<div class="row" data-act="tip-edit" data-id="${t.id}" data-item="${x.id}" role="button" tabindex="0"><div class="grow"><div class="title">${linkify(x.text)}</div>${x.link || x.by ? `<div class="meta">${x.link ? `<a href="${esc(x.link)}" target="_blank" rel="noopener" onclick="event.stopPropagation()">Source ↗</a>` : ''}${x.by ? ` · ${esc(x.by)}` : ''}</div>` : ''}</div></div>`).join('')}</div>`).join('')}
      <div class="group" style="margin-top:10px"><button class="row add" data-act="tip-add" data-id="${t.id}">＋ Add a tip (tipping, plugs, SIM, transport passes…)</button></div>
      <h2 class="section">Phrases</h2>
      <div class="group">${d.phrases.map((x) => `<div class="row" data-act="phrase-edit" data-id="${t.id}" data-item="${x.id}" role="button" tabindex="0"><div class="grow"><div class="meta">${esc(x.en)}</div><div class="title" style="font-size:20px" dir="auto"><b>${esc(x.local)}</b></div>${x.pron ? `<div class="meta"><i>${esc(x.pron)}</i></div>` : ''}</div>
        <button class="copy-btn" data-act="phrase-big" data-id="${t.id}" data-item="${x.id}">Show large</button></div>`).join('')}
        <button class="row add" data-act="phrase-add" data-id="${t.id}">＋ Add a phrase</button></div>
      <p class="hint">Everyone on the trip can add and edit. Type the phrases yourselves (from a phrasebook or a local) — the app doesn’t translate. “Show large” fills the screen so you can show it to a taxi driver or shopkeeper.</p>`;
  };
  function tipForm(tripId, x) {
    sheet({
      title: x ? 'Tip' : 'New tip',
      body: `<div class="group">${fld('Tip', `<textarea name="text" rows="3" autofocus placeholder="e.g. Tipping 10% is normal in restaurants">${esc(x?.text || '')}</textarea>`, 'stack')}
        ${fld('Category', sel('cat', CATS.map((c) => [c, c]), x?.cat || 'Other'))}${fld('Source', inp('link', x?.link || '', 'type="url" placeholder="https:// (optional)"'))}</div>`,
      async onSave(v) {
        if (!v.text.trim()) return false;
        await updateTrip(tripId, (d) => { const it = { id: x?.id || uid(), text: v.text.trim(), cat: v.cat, link: v.link.trim(), by: x?.by || (isShared(tripId) ? myName() : '') }; if (x) d.tips = d.tips.map((y) => y.id === x.id ? it : y); else d.tips.push(it); });
        render();
      },
      onDelete: x ? async () => { await updateTrip(tripId, (d) => { d.tips = d.tips.filter((y) => y.id !== x.id); }); render(); } : null,
    });
  }
  function phraseForm(tripId, x) {
    sheet({
      title: x ? 'Phrase' : 'New phrase',
      body: `<div class="group">${fld('English', inp('en', x?.en || '', 'autofocus placeholder="e.g. To this hotel, please"'))}${fld('Local', inp('local', x?.local || '', 'dir="auto" placeholder="Local-language text"'))}${fld('Say it', inp('pron', x?.pron || '', 'placeholder="Pronunciation (optional)"'))}</div>`,
      async onSave(v) {
        if (!v.local.trim() && !v.en.trim()) return false;
        await updateTrip(tripId, (d) => { const it = { id: x?.id || uid(), en: v.en.trim(), local: v.local.trim(), pron: v.pron.trim() }; if (x) d.phrases = d.phrases.map((y) => y.id === x.id ? it : y); else d.phrases.push(it); });
        render();
      },
      onDelete: x ? async () => { await updateTrip(tripId, (d) => { d.phrases = d.phrases.filter((y) => y.id !== x.id); }); render(); } : null,
    });
  }
  function big(x) {
    const v = document.createElement('div');
    v.className = 'viewer big-phrase';
    v.innerHTML = `<div class="vbody" style="flex-direction:column;gap:18px;padding:24px;text-align:center;cursor:pointer"><div dir="auto" style="color:#fff;font-size:min(14vw,96px);font-weight:700;line-height:1.15;overflow-wrap:anywhere">${esc(x.local || x.en)}</div>${x.en ? `<div style="color:#aaa;font-size:20px">${esc(x.en)}</div>` : ''}<div style="color:#777;font-size:14px">Tap to close</div></div>`;
    document.body.appendChild(v); document.body.classList.add('sheet-open');
    v.addEventListener('click', () => { v.remove(); if (!$('#sheet-root').children.length) document.body.classList.remove('sheet-open'); });
  }
  const find = (el, list) => getTrip(el.dataset.id).data[list].find((y) => y.id === el.dataset.item);
  Object.assign(ACTIONS, {
    'tip-add': (el) => tipForm(el.dataset.id), 'tip-edit': (el, e) => { if (e.target.closest('a')) return; tipForm(el.dataset.id, find(el, 'tips')); },
    'phrase-add': (el) => phraseForm(el.dataset.id), 'phrase-edit': (el) => phraseForm(el.dataset.id, find(el, 'phrases')),
    'phrase-big': (el) => big(find(el, 'phrases')),
  });
  STOP.push('phrase-big');
})();

// ------------------------------------------------------------ Trip cover photos (Wikipedia / Wikimedia Commons)
// Only the destination name is sent to Wikipedia. The chosen photo is stored on the trip so everyone sees it,
// and cached on each device for offline use. Credit and licence are shown via ⓘ, as Commons requires.
const Cover = (() => {
  const urls = new Map();        // trip id → object URL of the cached image
  const busy = new Set();
  const mainDest = (d) => (d.destinations[0]?.name || d.destination || '').trim();
  const initials = (s) => (s || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
  const hue = (s) => [...(s || 'x')].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 7);
  const gradient = (s) => `linear-gradient(150deg, hsl(${hue(s)} 70% 45%), hsl(${(hue(s) + 50) % 360} 70% 35%))`;
  const strip = (h) => String(h || '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
  const W = 'https://en.wikipedia.org/w/api.php?format=json&origin=*&', C = 'https://commons.wikimedia.org/w/api.php?format=json&origin=*&';

  async function fileInfo(file) {
    const j = await (await fetch(C + `action=query&prop=imageinfo&iiprop=url|extmetadata&iiurlwidth=1280&titles=${encodeURIComponent('File:' + file)}`)).json();
    const p = Object.values(j.query?.pages || {})[0], ii = p?.imageinfo?.[0];
    if (!ii) return null;
    const m = ii.extmetadata || {};
    return { src: ii.thumburl || ii.url, file, credit: strip(m.Artist?.value) || 'Unknown', license: strip(m.LicenseShortName?.value), licenseUrl: m.LicenseUrl?.value || '', page: ii.descriptionurl };
  }
  async function lookup(name) {
    const j = await (await fetch(W + `action=query&prop=pageimages&piprop=name&redirects=1&titles=${encodeURIComponent(name)}`)).json();
    const p = Object.values(j.query?.pages || {})[0];
    if (!p?.pageimage) return null;
    return fileInfo(p.pageimage);   // files only on English Wikipedia (non-free) return null here and are skipped
  }
  async function cache(t) {
    const c = t.data.cover; if (!c || c.kind === 'none') return;
    const key = c.kind === 'upload' ? c.fileId : 'cover:' + c.src;
    if (urls.get(t.id)?.key === key) return;
    let b = await DB.get('blobs', key);
    if (!b && c.kind === 'upload') { try { b = await Sync.download(c.fileId); } catch {} }
    if (!b && c.src && navigator.onLine) {
      try { const r = await fetch(c.src); if (r.ok) { b = { id: key, blob: await r.blob(), uploaded: true }; await DB.put('blobs', b); } } catch {}
    }
    if (b) { urls.set(t.id, { key, url: URL.createObjectURL(b.blob) }); return true; }
  }
  async function ensure(t) {
    if (busy.has(t.id)) return;
    busy.add(t.id);
    try {
      const d = t.data, name = mainDest(d);
      if (!d.cover && name && navigator.onLine && d.coverFor !== name && canEditTrip(t.id)) {
        const c = await lookup(name).catch(() => null);
        await updateTrip(t.id, (x) => { if (!x.cover) { x.coverFor = name; if (c) x.cover = { kind: 'wiki', ...c, q: name }; } });
        t = getTrip(t.id);
      }
      const a = t && await cache(t), b = t && await ensureUs(t).catch(() => false);
      if (a || b) { const r = route(); if ((r.view === 'trips' || (r.view === 'trip' && !r.sec)) && !$('.sheet-bg')) render(); }
    } finally { busy.delete(t?.id); }
  }
  // ---- us on the photo: a cut-out of the travellers (d.us) laid over whatever photo the trip has
  // A trip with the same people (Maged + Zara) and no picture of them yet gets a copy of the last one used.
  const usUrls = new Map();     // trip id → { key, url }
  const people = (d) => (d.travellers || []).map((x) => (x.name || '').trim().toLowerCase()).filter((n) => n && n !== 'claude').sort().join('|');
  const template = (t) => { const k = people(t.data); if (!k.includes('|')) return null;
    return trips().filter((o) => o.id !== t.id && o.data.us?.fileId && people(o.data) === k).sort((a, b) => (b.data.us.at || 0) - (a.data.us.at || 0))[0] || null; };
  async function usBlob(fileId) {
    let b = await DB.get('blobs', fileId);
    if (!b && navigator.onLine) { try { b = await Sync.download(fileId); } catch {} }
    return b;
  }
  async function putUs(tripId, blob, shape) {
    const id = uid();
    await DB.put('blobs', { id, blob, uploaded: false });
    await saveDoc({ id, kind: 'file', deleted: false, visibility: 'trip', data: { tripId, name: shape === 'cut' ? 'us.png' : 'us.jpg', type: blob.type, size: blob.size, added: Date.now(), docType: 'cover', title: 'Us on the trip photo' } });
    await updateTrip(tripId, (d) => { d.us = { fileId: id, shape, at: Date.now() }; delete d.usOff; });
    usUrls.delete(tripId);
  }
  async function ensureUs(t) {
    const d = t.data;
    if (!d.us && !d.usOff && canEditTrip(t.id) && [null, undefined, '', 'owner'].includes(myRole(t.id))) {   // the owner's device copies it, so no two copies
      const o = template(t), b = o && await usBlob(o.data.us.fileId);
      if (b?.blob && !getTrip(t.id)?.data.us) { await putUs(t.id, b.blob, o.data.us.shape || 'cut'); t = getTrip(t.id); }
    }
    const u = t?.data.us; if (!u?.fileId) { usUrls.delete(t?.id); return false; }
    if (usUrls.get(t.id)?.key === u.fileId) return false;
    const b = await usBlob(u.fileId); if (!b?.blob) return false;
    usUrls.set(t.id, { key: u.fileId, url: URL.createObjectURL(b.blob) });
    return true;
  }
  const usImg = (t, cls) => { const u = t.data.us && usUrls.get(t.id); return u && u.key === t.data.us.fileId ? `<img class="${cls} ${t.data.us.shape === 'round' ? 'round' : 'cut'}" src="${u.url}" alt="" aria-hidden="true">` : ''; };
  // a picture chosen in the app: one with a see-through background (iPhone: touch and hold the people → Copy / Save as sticker)
  // is laid on as a cut-out; an ordinary photo as a round snapshot
  async function prepUs(f) {
    const bm = await createImageBitmap(f), k = Math.min(1, 900 / Math.max(bm.width, bm.height));
    const c = document.createElement('canvas'); c.width = Math.round(bm.width * k); c.height = Math.round(bm.height * k);
    const g = c.getContext('2d'); g.drawImage(bm, 0, 0, c.width, c.height);
    const px = g.getImageData(0, 0, c.width, c.height).data; let clear = 0;
    for (let i = 3; i < px.length; i += 4 * 37) if (px[i] < 20) clear++;
    const shape = clear > px.length / 4 / 37 * 0.08 ? 'cut' : 'round';
    const blob = await new Promise((ok) => c.toBlob(ok, shape === 'cut' ? 'image/png' : 'image/jpeg', 0.88));
    return { blob, shape };
  }
  async function init() { for (const t of trips()) { if (t.data.cover) await cache(t); if (t.data.us) await ensureUs(t).catch(() => {}); } }
  const style = (t) => { const u = urls.get(t.id); return u ? `background-image:linear-gradient(180deg,rgba(0,0,0,.05),rgba(0,0,0,.55)),url('${u.url}')` : `background:${gradient(mainDest(t.data) || t.data.name)}`; };
  function hero(t, s) {
    const d = t.data, u = urls.get(t.id);
    setTimeout(() => ensure(t), 0);
    const us = usImg(t, 'cv-us');
    return `<div class="hero cover${us ? ' has-us' : ''}" style="${style(t)}">
      ${u || us ? '' : `<span class="cv-initials">${esc(initials(mainDest(d) || d.name))}</span>`}${us}
      <div class="cv-top"><button class="cv-btn" data-act="cover-change" data-id="${t.id}" aria-label="Choose another photo for this trip">Change photo</button>${u && d.cover?.kind !== 'upload' ? `<button class="cv-btn" data-act="cover-info" data-id="${t.id}" aria-label="Photo credit and licence">ⓘ</button>` : ''}</div>
      <div class="name">${esc(d.emoji || '')} ${esc(d.name)}</div>
      ${d.destinations.length ? `<div class="dest">${esc(d.destinations.map((x) => x.name).join(' · '))}</div>` : d.destination ? `<div class="dest">${esc(d.destination)}</div>` : ''}
      <div class="when"><span>${esc(fmtRange(d.start, d.end).split(' – ').map((x) => x.replace(/ /g, '\u00a0')).join('\u00a0– '))}</span><span class="count">${esc(s.label)}</span></div></div>`;
  }
  const thumb = (t) => { setTimeout(() => ensure(t), 0); const u = urls.get(t.id); return u ? `<div class="emoji cv-th" style="background:center/cover url('${u.url}')">${usImg(t, 'cv-us-th')}</div>` : `<div class="emoji" style="background:${gradient(mainDest(t.data) || t.data.name)};color:#fff;font-size:18px;font-weight:700">${esc(initials(mainDest(t.data) || t.data.name))}</div>`; };

  const usTitle = (t) => { const n = (t.data.travellers || []).map((x) => (x.name || '').trim()).filter((x) => x && !/^claude$/i.test(x)); return n.length === 2 ? `${n[0]} & ${n[1]}` : 'You'; };
  function changeSheet(tripId) {
    const t = getTrip(tripId), name = mainDest(t.data) || t.data.name;
    let list = [];
    sheet({
      title: 'Trip photo',
      body: `<p class="hint" style="margin:0 4px 8px">Photos of ${esc(name)} from Wikimedia Commons. Only the place name is sent to Wikimedia.</p>
        <div class="cv-grid" id="cv-grid"><div class="small muted">Loading…</div></div>
        <div class="group" style="margin-top:14px"><label class="row add">📷 Use my own photo…<input type="file" accept="image/*" hidden data-own></label>
          <button type="button" class="row add" data-default>↺ Back to the default photo</button><button type="button" class="row add" data-none>No photo (colour only)</button></div>
        <p class="hint">Everyone on the trip sees the photo you choose.</p>
        <h2 class="section">${esc(usTitle(t))} on the photo</h2>
        <div class="group"><label class="row add">👫 ${t.data.us ? 'Use another picture of us…' : 'Add a picture of us…'}<input type="file" accept="image/*" hidden data-us></label>
          ${t.data.us ? '<button type="button" class="row add" data-us-off>Take us off this trip’s photo</button>' : t.data.usOff && template(t) ? '<button type="button" class="row add" data-us-on>Put us back on the photo</button>' : ''}</div>
        <p class="hint">It stays on whatever photo the trip has. New trips with the same people get it too. For a cut-out, on iPhone touch and hold the people in a photo, tap <b>Copy</b> or <b>Save as sticker</b>, and pick that; an ordinary photo goes on as a round snapshot.</p>`,
      async onOpen(form, close) {
        const grid = $('#cv-grid', form);
        const set = async (cover) => { await updateTrip(tripId, (d) => { d.cover = cover; d.coverFor = name; }); urls.delete(tripId); close(); await ensure(getTrip(tripId)); render(); };
        form.addEventListener('click', (e) => { const b = e.target.closest('[data-i]'); if (b) set({ kind: 'commons', ...list[+b.dataset.i], q: name }); });
        $('[data-default]', form).addEventListener('click', async () => { await updateTrip(tripId, (d) => { delete d.cover; delete d.coverFor; }); urls.delete(tripId); close(); ensure(getTrip(tripId)); render(); });
        $('[data-none]', form).addEventListener('click', () => set({ kind: 'none' }));
        $('[data-us]', form).addEventListener('change', async (e) => {
          const f = e.target.files[0]; if (!f) return;
          try { const { blob, shape } = await prepUs(f); await putUs(tripId, blob, shape); } catch { toast('Couldn’t read that picture'); return; }
          close(); await ensureUs(getTrip(tripId)); render();
        });
        $('[data-us-off]', form)?.addEventListener('click', async () => { await updateTrip(tripId, (d) => { delete d.us; d.usOff = true; }); usUrls.delete(tripId); close(); render(); });
        $('[data-us-on]', form)?.addEventListener('click', async () => { await updateTrip(tripId, (d) => { delete d.usOff; }); close(); await ensure(getTrip(tripId)); render(); });
        $('[data-own]', form).addEventListener('change', async (e) => {
          const f = e.target.files[0]; if (!f) return;
          const id = uid();
          await DB.put('blobs', { id, blob: await DB.ownBytes(f), uploaded: false });
          await saveDoc({ id, kind: 'file', deleted: false, visibility: 'trip', data: { tripId, name: f.name || 'cover.jpg', type: f.type || 'image/jpeg', size: f.size, added: Date.now(), docType: 'cover', title: 'Trip photo' } });
          set({ kind: 'upload', fileId: id });
        });
        if (!navigator.onLine) { grid.innerHTML = '<div class="small muted">You’re offline — connect to browse photos, or use your own.</div>'; return; }
        try {
          const j = await (await fetch(C + `action=query&generator=search&gsrnamespace=6&gsrlimit=18&gsrsearch=${encodeURIComponent(name + ' filetype:bitmap')}&prop=imageinfo&iiprop=url|extmetadata&iiurlwidth=1280`)).json();
          list = Object.values(j.query?.pages || {}).sort((a, b) => a.index - b.index).map((p) => { const ii = p.imageinfo?.[0], m = ii?.extmetadata || {}; return ii && { src: ii.thumburl || ii.url, file: p.title.replace(/^File:/, ''), credit: strip(m.Artist?.value) || 'Unknown', license: strip(m.LicenseShortName?.value), licenseUrl: m.LicenseUrl?.value || '', page: ii.descriptionurl }; })
            .filter((x) => x && /\.(jpe?g|png|webp)$/i.test(x.file) && !/logo|map|flag|coat of arms|seal|locator/i.test(x.file));
          grid.innerHTML = list.length ? list.map((x, i) => `<button type="button" class="cv-pick" data-i="${i}" style="background-image:url('${esc(x.src.replace(/\/\d+px-/, '/320px-'))}')" title="${esc(x.file)}"></button>`).join('') : '<div class="small muted">No photos found for this name.</div>';
        } catch { grid.innerHTML = '<div class="small muted">Couldn’t reach Wikimedia Commons — try again later.</div>'; }
      },
    });
  }
  ACTIONS['cover-change'] = (el) => changeSheet(el.dataset.id);
  ACTIONS['cover-info'] = (el) => {
    const c = getTrip(el.dataset.id).data.cover;
    sheet({ title: 'Photo credit', body: `<div class="preview-box">${esc(c.file || '')}<br>By ${esc(c.credit || 'unknown')}${c.license ? ` · ${c.licenseUrl ? `<a href="${esc(c.licenseUrl)}" target="_blank" rel="noopener">${esc(c.license)}</a>` : esc(c.license)}` : ''}<br><a href="${esc(c.page || '#')}" target="_blank" rel="noopener">View on Wikimedia Commons ↗</a></div>` });
  };
  STOP.push('cover-change', 'cover-info');
  return { hero, thumb, init, ensure, style, mainDest };
})();

// ------------------------------------------------------------ Next-trip countdown card + app-icon badge
const Countdown = (() => {
  function nextTrip() {
    const all = trips();
    const now = all.find((t) => tripStatus(t).group === 'now');
    if (now) return now;
    return all.filter((t) => tripStatus(t).group === 'upcoming').sort((a, b) => a.data.start.localeCompare(b.data.start))[0] || null;
  }
  function card() {
    const t = nextTrip(); if (!t) return '';
    const d = t.data, s = tripStatus(t), place = Cover.mainDest(d) || d.name;
    const big = s.group === 'now' ? (d.start === todayISO() ? 'Today!' : s.label) : s.n === 1 ? `${place} tomorrow` : `${place} in ${s.n} days`;
    const today = todayISO();
    const items = datedEntries(t).filter((e) => ['transport', 'housing', 'car'].includes(e.sec) && isFor(t, e.x, meOnTrip(t)?.id) && e.date >= today).sort((a, b) => a.date.localeCompare(b.date) || (a.time || '99').localeCompare(b.time || '99')).slice(0, 2);
    return `<a class="widget" href="#/trip/${t.id}" style="${Cover.style(t)}">
      <div class="w-top">${esc(d.emoji || '✈️')} ${esc(d.name)}</div>
      <div class="w-big">${esc(big)}</div>
      ${items.map((e) => `<div class="w-line">${e.icon} ${esc(fmtDay(e.date, { weekday: 'short', day: 'numeric', month: 'short' }))}${e.time ? ' · ' + esc(e.time) : ''} — ${esc(e.label)}</div>`).join('')}
    </a>`;
  }
  // Badge: days until the next trip. Updated whenever the app opens or syncs; there is no push server.
  async function badge() {
    if (!('setAppBadge' in navigator) || !getPrefs().badge) return;
    const t = nextTrip(), s = t && tripStatus(t);
    try { if (s && s.group === 'upcoming') await navigator.setAppBadge(s.n); else await navigator.clearAppBadge(); } catch {}
  }
  ACTIONS['badge-on'] = async () => {
    if (!('setAppBadge' in navigator)) return toast('This browser can’t show a number on the app icon');
    if ('Notification' in window && Notification.permission === 'default') { try { await Notification.requestPermission(); } catch {} }
    if ('Notification' in window && Notification.permission === 'denied') { toast('Notifications are blocked for Trips, so the icon number can’t show. Allow them in Settings.', 5000); }
    await setPrefs((p) => { p.badge = true; }); await badge(); toast('The app icon shows days until your next trip. It updates when you open the app.', 4500); render();
  };
  ACTIONS['badge-off'] = async () => { await setPrefs((p) => { p.badge = false; }); try { await navigator.clearAppBadge(); } catch {} render(); };
  return { card, badge, nextTrip };
})();

// ------------------------------------------------------------ My people (share a trip with people you already travel with)
const People = (() => {
  // Everyone who is on any trip with me, from the membership rows I can already see
  function all() {
    const me = Sync.state.userId, p = getPrefs().people || {}, seen = new Map();
    for (const m of Sync.allMembers()) if (m.user_id !== me && !seen.has(m.user_id)) seen.set(m.user_id, memberName(m));
    for (const k of Sync.knownPeople()) if (k.person_id !== me && !seen.has(k.person_id)) seen.set(k.person_id, k.name || 'Guest');
    return [...seen].filter(([id]) => !p[id]?.hidden).map(([id, name]) => ({ id, name: p[id]?.name || name, group: p[id]?.group || '' }))
      .sort((a, b) => (a.group || '~').localeCompare(b.group || '~') || a.name.localeCompare(b.name));
  }
  function pickerHTML(tripId) {
    const list = all(); if (!list.length) return '';
    const on = new Set(Sync.membersOf(tripId).map((m) => m.user_id));
    const groups = [...new Set(list.map((x) => x.group).filter(Boolean))];
    return `<h2 class="section">My people</h2>
      ${groups.length ? `<div class="chips">${groups.map((g) => `<button type="button" class="chip small" data-add-group="${esc(g)}">＋ All ${esc(g)}</button>`).join('')}</div>` : ''}
      <div class="group">${list.map((x) => `<label class="row"><input type="checkbox" class="switch" data-person="${x.id}" ${on.has(x.id) ? 'checked' : ''}><div class="grow"><div class="title">${esc(x.name)}</div>${x.group ? `<div class="meta">${esc(x.group)}</div>` : ''}</div></label>`).join('')}</div>
      <p class="hint">People who are on one of your trips already. Tick to add them straight away — no link needed. Untick to remove. Manage names and groups in Settings → My people.</p>`;
  }
  function wire(form, tripId, reopen) {
    form.addEventListener('change', async (e) => {
      const b = e.target.closest('[data-person]'); if (!b) return;
      const p = all().find((x) => x.id === b.dataset.person);
      b.disabled = true;
      try {
        if (b.checked) { await Sync.addMember(tripId, p.id); toast(`${p.name} added`); }
        else if (confirm(`Remove ${p.name} from this trip? They will no longer see it.`)) { await Sync.removeMember(tripId, p.id); toast('Removed'); }
        else b.checked = true;
      } catch (err) { toast(err.message, 5000); b.checked = !b.checked; }
      b.disabled = false; reopen();
    });
    form.addEventListener('click', async (e) => {
      const g = e.target.closest('[data-add-group]'); if (!g) return;
      const on = new Set(Sync.membersOf(tripId).map((m) => m.user_id));
      const todo = all().filter((x) => x.group === g.dataset.addGroup && !on.has(x.id));
      try { for (const x of todo) await Sync.addMember(tripId, x.id); toast(todo.length ? `Added ${todo.length}` : 'Everyone in that group is already on the trip'); } catch (err) { toast(err.message, 5000); }
      reopen();
    });
  }
  function manage() {
    const list = all(), p = getPrefs().people || {};
    const hidden = Object.entries(p).filter(([, v]) => v.hidden).length;
    sheet({
      title: 'My people',
      body: list.length ? `<div class="group">${list.map((x) => `<div class="row"><div class="grow"><div class="title">${esc(x.name)}</div><div class="meta">${esc(x.group || 'No group')}</div></div><button type="button" class="copy-btn" data-edit-p="${x.id}">Edit</button></div>`).join('')}</div>
        ${hidden ? `<div class="toolbar"><button type="button" class="btn" data-unhide>Show ${hidden} removed</button></div>` : ''}<p class="hint">Built from the people on your trips. Names and groups here are only for you.</p>`
        : '<div class="empty small">Once people join one of your trips by invite link, they show up here so you can add them to other trips with one tap.</div>',
      onOpen(form, close) {
        form.addEventListener('click', async (e) => {
          if (e.target.closest('[data-unhide]')) { await setPrefs((q) => { Object.values(q.people || {}).forEach((v) => { delete v.hidden; }); }); close(); manage(); return; }
          const b = e.target.closest('[data-edit-p]'); if (!b) return;
          const x = list.find((y) => y.id === b.dataset.editP);
          close();
          const groups = [...new Set(all().map((y) => y.group).filter(Boolean)), 'Family', 'Friends', 'Work'];
          sheet({
            title: x.name,
            body: `<div class="group">${fld('Name', inp('name', x.name, 'autofocus'))}${fld('Group', `${inp('group', x.group, 'list="pgroups" placeholder="e.g. Family"')}<datalist id="pgroups">${[...new Set(groups)].map((g) => `<option value="${esc(g)}">`).join('')}</datalist>`)}</div>`,
            async onSave(v) { await setPrefs((q) => { q.people = q.people || {}; q.people[x.id] = { ...(q.people[x.id] || {}), name: v.name.trim(), group: v.group.trim() }; }); manage(); },
            onDelete: async () => { await setPrefs((q) => { q.people = q.people || {}; q.people[x.id] = { ...(q.people[x.id] || {}), hidden: true }; }); manage(); },
            deleteLabel: 'Remove from my list',
          });
        });
      },
    });
  }
  ACTIONS['my-people'] = () => manage();
  return { pickerHTML, wire, all };
})();
