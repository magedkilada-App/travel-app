/* Places & time: destinations, weather (Open-Meteo), map (Leaflet + OpenStreetMap), offline-map help,
   day-by-day itinerary, calendar and .ics export.
   Privacy: only place names / addresses and dates leave the device — place names and dates to
   Open-Meteo, place names / addresses to OpenStreetMap Nominatim (max 1 request a second, cached,
   looked up once on save). Map tiles load only while the map is on screen; nothing is prefetched. */
'use strict';
const Places = (() => {
  const wx = new Map();      // dest id → { key, fetched, days:[{date,max,min,rain,code,kind}] }
  const SEC_COLOR = { car: '#30B0C7', transport: '#0A84FF', housing: '#AF52DE', activities: '#FF9500', food: '#FF3B30', itinerary: '#00A6A6', todo: '#8E8E93', destination: '#34C759' };
  const SEC_LABEL = { car: 'Car & parking', transport: 'Transportation', housing: 'Housing', activities: 'Activities', food: 'Food', itinerary: 'Plan', todo: 'To-do', destination: 'Destination' };

  async function init() {
    for (const r of await DB.all('meta')) if (r.k.startsWith('wx:')) wx.set(r.k.slice(3), r.v);
  }

  // ------------------------------------------------------------ weather codes & units
  const WMO = (c) => c == null ? ['·', ''] : c === 0 ? ['☀️', 'Clear'] : c <= 2 ? ['🌤', 'Partly cloudy'] : c === 3 ? ['☁️', 'Cloudy'] : c <= 48 ? ['🌫', 'Fog']
    : c <= 57 ? ['🌦', 'Drizzle'] : c <= 67 ? ['🌧', 'Rain'] : c <= 77 ? ['🌨', 'Snow'] : c <= 82 ? ['🌧', 'Showers'] : c <= 86 ? ['🌨', 'Snow showers'] : ['⛈', 'Thunderstorms'];
  const deg = (c) => c == null ? '–' : settings.units === 'F' ? Math.round(c * 9 / 5 + 32) + '°' : Math.round(c) + '°';
  const unit = () => settings.units === 'F' ? '°F' : '°C';

  // ------------------------------------------------------------ destinations
  async function geocodeCity(name) {
    const r = await fetch(`https://geocoding-api.open-meteo.com/v1/search?count=6&language=en&format=json&name=${encodeURIComponent(name)}`);
    const j = await r.json();
    return (j.results || []).map((x) => ({ name: x.name, lat: x.latitude, lon: x.longitude, cc: x.country_code, country: x.country, admin1: x.admin1, tz: x.timezone }));
  }
  const destLabel = (x) => [x.name, x.admin1 && x.admin1 !== x.name ? x.admin1 : '', x.country].filter(Boolean).join(', ');
  function destForm(tripId, dest) {
    const t = getTrip(tripId), d = t.data;
    let picked = dest && dest.lat != null ? dest : null;
    sheet({
      title: dest ? 'Destination' : 'Add destination',
      body: `<div class="group">${fld('Place', inp('q', dest ? dest.name : '', 'placeholder="City, e.g. Florence" autofocus enterkeyhint="search"'))}</div>
        <div class="group" id="dest-res" style="margin-top:8px"></div>
        <div class="group" style="margin-top:12px">${fld('Arrive', inp('start', dest?.start || (d.destinations.length ? d.destinations[d.destinations.length - 1].end : d.start) || '', 'type="date"'))}${fld('Leave', inp('end', dest?.end || d.end || '', 'type="date"'))}</div>
        <p class="hint">Only the place name is sent to Open-Meteo to find it on the map; the dates are used for the forecast.</p>`,
      onOpen(form) {
        const res = $('#dest-res', form);
        const paint = (list) => { res.innerHTML = list.map((x, i) => `<button type="button" class="row" data-i="${i}"><span class="lead">${picked && picked.lat === x.lat && picked.lon === x.lon ? '✓' : '📍'}</span><div class="grow"><div class="title">${esc(x.name)}</div><div class="meta">${esc(destLabel(x))}</div></div></button>`).join(''); res.style.display = list.length ? '' : 'none'; };
        let list = picked ? [picked] : [];
        paint(list);
        let tm;
        const search = async () => { const q = form.elements.q.value.trim(); if (q.length < 2) return; try { list = await geocodeCity(q); picked = list[0] || null; paint(list); } catch { res.innerHTML = '<div class="row muted small">Can’t search offline — the name is kept and looked up later.</div>'; } };
        form.elements.q.addEventListener('input', () => { clearTimeout(tm); tm = setTimeout(search, 450); });
        form.elements.q.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); search(); } });
        res.addEventListener('click', (e) => { const b = e.target.closest('[data-i]'); if (!b) return; picked = list[+b.dataset.i]; form.elements.q.value = picked.name; paint(list); });
        form.elements.start.addEventListener('change', () => { if (!form.elements.end.value || form.elements.end.value < form.elements.start.value) form.elements.end.value = form.elements.start.value; });
      },
      async onSave(v) {
        const name = v.q.trim(); if (!name) return false;
        if (v.end && v.start && v.end < v.start) { toast('“Leave” is before “Arrive”'); return false; }
        const it = { id: dest?.id || uid(), name: picked && picked.name.toLowerCase() === name.toLowerCase() ? picked.name : name, start: v.start, end: v.end || v.start };
        if (picked && picked.name.toLowerCase() === name.toLowerCase()) Object.assign(it, { lat: picked.lat, lon: picked.lon, cc: picked.cc, country: picked.country, admin1: picked.admin1 || '', tz: picked.tz });
        await updateTrip(tripId, (x) => {
          if (dest) x.destinations = x.destinations.map((y) => y.id === dest.id ? it : y); else x.destinations.push(it);
          x.destinations.sort((a, b) => (a.start || '9').localeCompare(b.start || '9'));
          if (x.destinations.length === 1 && !x.destination) x.destination = it.name;
        });
        render();
      },
      onDelete: dest ? async () => { await updateTrip(tripId, (x) => { x.destinations = x.destinations.filter((y) => y.id !== dest.id); }); wx.delete(dest.id); render(); } : null,
    });
  }
  async function ensureCoords(t) {
    const missing = t.data.destinations.filter((x) => x.lat == null && !x.lookedUp && x.name);
    if (!missing.length || !navigator.onLine || !canEditTrip(t.id)) return; // viewers: the owner's devices fill these in
    const found = {};
    for (const m of missing) { try { found[m.id] = (await geocodeCity(m.name))[0] || null; } catch { return; } }
    await updateTrip(t.id, (d) => d.destinations.forEach((x) => {
      if (!(x.id in found)) return;
      const f = found[x.id]; x.lookedUp = true;
      if (f) Object.assign(x, { lat: f.lat, lon: f.lon, cc: f.cc, country: f.country, admin1: f.admin1 || '', tz: f.tz });
    }));
  }

  // ------------------------------------------------------------ forecast + typical weather
  const destRange = (t, x) => { const s = x.start || t.data.start, e = x.end || x.start || t.data.end || s; return [s, e]; };
  async function fetchWeather(t, x) {
    if (x.lat == null || !navigator.onLine) return false;
    const today = todayISO(), horizon = addDays(today, 15);
    let [s, e] = destRange(t, x);
    if (!s) { s = today; e = addDays(today, 6); }
    if (e < today) return false;                       // trip over: nothing to forecast
    if (s < today) s = today;
    if (daysBetween(s, e) > 30) e = addDays(s, 30);
    const key = `${x.lat},${x.lon},${s},${e}`;
    const cur = wx.get(x.id);
    const needsForecast = s <= horizon;
    if (cur && cur.key === key && Date.now() - cur.fetched < (!cur.days.length ? 10 * 60e3 : needsForecast ? 3 * 3600e3 : 20 * 864e5)) return false;   // nothing came back: try again soon
    const days = [];
    if (needsForecast) {
      const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${x.lat}&longitude=${x.lon}&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=16`);
      const j = await r.json();
      (j.daily?.time || []).forEach((dt, i) => { if (dt >= s && dt <= e) days.push({ date: dt, max: j.daily.temperature_2m_max[i], min: j.daily.temperature_2m_min[i], rain: j.daily.precipitation_probability_max[i], code: j.daily.weather_code[i], kind: 'forecast' }); });
    }
    const typStart = needsForecast ? addDays(horizon, 1) : s;
    if (typStart <= e) {
      // Typical weather: the same calendar dates averaged over the last 3 years (Open-Meteo historical archive)
      const y0 = new Date().getFullYear();
      const shift = (iso, k) => `${+iso.slice(0, 4) - k}${iso.slice(4)}`.replace(/-02-29$/, '-02-28');
      const years = [];
      for (let k = 1; k <= 3; k++) {
        // both ends move back by the same number of years, so dates across New Year stay in order (26 Dec → 2 Jan)
        const back = k + (+typStart.slice(0, 4) - y0), a = shift(typStart, back), b = shift(e, back);
        try {
          const r = await fetch(`https://archive-api.open-meteo.com/v1/archive?latitude=${x.lat}&longitude=${x.lon}&start_date=${a}&end_date=${b}&daily=temperature_2m_max,temperature_2m_min,precipitation_sum&timezone=auto`);
          const j = await r.json(); if (j.daily) years.push(j.daily);
        } catch {}
      }
      if (years.length) {
        const n = daysBetween(typStart, e) + 1;
        for (let i = 0; i < n; i++) {
          const vals = (k) => years.map((y) => y[k]?.[i]).filter((v) => v != null);
          const avg = (a) => a.length ? a.reduce((p, q) => p + q, 0) / a.length : null;
          const wet = vals('precipitation_sum');
          const share = wet.length ? Math.round(100 * wet.filter((v) => v >= 1).length / wet.length) : null;
          days.push({ date: addDays(typStart, i), max: avg(vals('temperature_2m_max')), min: avg(vals('temperature_2m_min')), rain: share, code: share == null ? null : share >= 67 ? 61 : share >= 34 ? 80 : 1, kind: 'typical', years: years.length });
        }
      }
    }
    const rec = { key, fetched: Date.now(), days };
    wx.set(x.id, rec); await DB.meta('wx:' + x.id, rec);
    return true;
  }
  async function refreshWeather(t) {
    await ensureCoords(t);
    t = getTrip(t.id); if (!t) return;
    let changed = false;
    for (const x of t.data.destinations) { try { changed = await fetchWeather(t, x) || changed; } catch {} }
    const s = route().sec;
    if (changed && route().id === t.id && ['weather', 'packing', 'itinerary'].includes(s) && !$('.sheet-bg')) render();
  }
  const dayWx = (t, iso) => { const x = destOn(t.data, iso) || (t.data.destinations.length === 1 ? t.data.destinations[0] : null); return x ? wx.get(x.id)?.days.find((y) => y.date === iso) : null; };

  // Packing hints from the weather: suggestions only, added one at a time with a tap.
  const HINTS = [
    ['hot', 'Sunscreen', 'Toiletries', /sunscreen|sun cream|spf/], ['hot', 'Sunglasses', 'Other', /sunglass/], ['hot', 'Sun hat', 'Clothes', /\bhat\b|cap\b/],
    ['cold', 'Warm jacket', 'Clothes', /jacket|coat|parka/], ['freezing', 'Gloves', 'Clothes', /glove/], ['freezing', 'Warm hat', 'Clothes', /beanie|warm hat|woolly/],
    ['wet', 'Umbrella', 'Other', /umbrella/], ['wet', 'Rain jacket', 'Clothes', /rain ?(jacket|coat)|raincoat|waterproof jacket/],
    ['snow', 'Waterproof boots', 'Clothes', /boots/],
  ];
  function hintsFor(t, x) {
    const r = wx.get(x.id); if (!r || !r.days.length) return null;
    const max = Math.max(...r.days.map((d) => d.max ?? -99)), min = Math.min(...r.days.map((d) => d.min ?? 99));
    const wet = r.days.some((d) => (d.rain ?? 0) >= 50), snow = r.days.some((d) => d.code >= 71 && d.code <= 86);
    const why = new Set();
    if (max >= 26) why.add('hot'); if (min <= 10) why.add('cold'); if (min <= 2) why.add('freezing'); if (wet) why.add('wet'); if (snow) why.add('snow');
    const typical = r.days.some((d) => d.kind === 'typical');
    const have = t.data.packing.map((p) => p.text.toLowerCase());
    const items = HINTS.filter(([w, , , re]) => why.has(w) && !have.some((h) => re.test(h)));
    const words = [max >= 26 && `up to ${deg(max)}`, min <= 10 && `down to ${deg(min)}`, wet && (typical ? 'rain on many past days' : 'rain likely'), snow && 'snow possible'].filter(Boolean);
    return { items, words, typical };
  }
  function packingHints(t) {
    const out = t.data.destinations.map((x) => { const h = hintsFor(t, x); return h && h.items.length ? `<div class="hint-card"><div class="small"><b>${esc(x.name)}</b> — ${esc(h.words.join(', '))}${h.typical ? ' (typical for these dates)' : ' (forecast)'}</div>
      <div class="chips">${h.items.map(([, text, cat]) => `<button class="chip small" data-act="add-hint" data-id="${t.id}" data-text="${esc(text)}" data-cat="${cat}">＋ ${esc(text)}</button>`).join('')}</div></div>` : ''; }).join('');
    return out ? `<h2 class="section">Weather suggestions</h2>${out}` : '';
  }

  VIEWS.weather = (t) => {
    const d = t.data;
    const card = (x) => {
      const r = wx.get(x.id), [s, e] = destRange(t, x);
      const h = hintsFor(t, x);
      let body;
      if (x.lat == null) body = `<div class="row muted small" style="cursor:default">${x.lookedUp ? 'Couldn’t find this place — tap to choose it from a list.' : navigator.onLine ? 'Finding the place…' : 'Will look up the forecast when you’re online.'}</div>`;
      else if (e && e < todayISO()) body = '<div class="row muted small" style="cursor:default">These dates are in the past.</div>';
      else if (!r) body = `<div class="row muted small" style="cursor:default">${navigator.onLine ? 'Loading weather…' : 'No weather saved on this device yet — connect to load it.'}</div>`;
      else if (!r.days.length) body = '<div class="row muted small" style="cursor:default">Couldn’t get the weather for these dates. It will try again later.</div>';
      else {
        const kinds = new Set(r.days.map((y) => y.kind));
        body = `<div class="wx-strip">${r.days.map((y) => `<div class="wx-day ${y.kind}"><div class="small muted">${esc(fmtDay(y.date, { weekday: 'short' }))} ${toDate(y.date).getDate()}</div><div class="wx-i" title="${esc(WMO(y.code)[1])}">${WMO(y.code)[0]}</div><div><b>${deg(y.max)}</b> <span class="muted">${deg(y.min)}</span></div><div class="small" style="color:var(--blue)">${y.rain != null ? '💧' + y.rain + '%' : ''}</div></div>`).join('')}</div>
          <div class="hint" style="margin:0 16px 10px">${kinds.has('forecast') ? 'Forecast' : ''}${kinds.size > 1 ? ' then ' : ''}${kinds.has('typical') ? `<b>typical weather</b> — the average for these dates over the past ${r.days.find((y) => y.kind === 'typical').years} years, not a forecast; 💧 = share of past days with rain` : ' — 💧 = chance of rain'}. Updated ${esc(new Date(r.fetched).toLocaleString(I18N.locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }))}.</div>`;
      }
      return `<div class="group" style="margin-bottom:12px"><div class="row" data-act="dest-edit" data-id="${t.id}" data-item="${x.id}" role="button" tabindex="0"><span class="lead">📍</span><div class="grow"><div class="title"><b>${esc(x.name)}</b>${x.country ? ` <span class="muted small">${esc(x.country)}</span>` : ''}</div><div class="meta">${esc(fmtRange(s, e))}</div></div><span class="muted small">Edit</span></div>
        ${body}
        ${h && h.items.length ? `<div style="padding:0 16px 12px"><div class="small muted">Pack for ${esc(h.words.join(', '))}:</div><div class="chips">${h.items.map(([, text, cat]) => `<button class="chip small" data-act="add-hint" data-id="${t.id}" data-text="${esc(text)}" data-cat="${cat}">＋ ${esc(text)}</button>`).join('')}</div></div>` : ''}</div>`;
    };
    return `<div class="seg" style="margin-bottom:12px"><a href="javascript:void 0" data-act="units" data-u="C" class="${settings.units !== 'F' ? 'on' : ''}">°C</a><a href="javascript:void 0" data-act="units" data-u="F" class="${settings.units === 'F' ? 'on' : ''}">°F</a></div>
      ${d.destinations.map(card).join('') || '<p class="hint">Add each place you’ll stay, with its dates, to see its weather.</p>'}
      <div class="group"><button class="row add" data-act="dest-add" data-id="${t.id}">＋ Add destination</button></div>
      <p class="hint">Forecasts reach about 16 days ahead; further out you see typical weather for those dates instead. Saved on this device for offline use. Weather data by <a href="https://open-meteo.com" target="_blank" rel="noopener">Open-Meteo</a>.</p>`;
  };
  AFTER.weather = AFTER.packing = (t) => { refreshWeather(t); };

  // ------------------------------------------------------------ locations: map links + Nominatim
  function coordsFromText(s) {
    if (!s) return null;
    const pick = (a, b) => { const lat = +a, lon = +b; return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && !(lat === 0 && lon === 0) ? { lat, lon } : null; };
    let m = /[?&](?:ll|q|sll|daddr|query|destination)=(-?\d{1,2}\.\d+),\s*(-?\d{1,3}\.\d+)/.exec(s); if (m) return pick(m[1], m[2]);
    m = /@(-?\d{1,2}\.\d+),(-?\d{1,3}\.\d+)/.exec(s); if (m) return pick(m[1], m[2]);
    m = /!3d(-?\d{1,2}\.\d+)!4d(-?\d{1,3}\.\d+)/.exec(s); if (m) return pick(m[1], m[2]);
    m = /^\s*(-?\d{1,2}\.\d{3,}),\s*(-?\d{1,3}\.\d{3,})\s*$/.exec(s); if (m) return pick(m[1], m[2]);
    return null;
  }
  const isMapLink = (s) => /https?:\/\/(maps\.apple\.com|(www\.)?google\.[a-z.]+\/maps|maps\.google\.|maps\.app\.goo\.gl|goo\.gl\/maps)/i.test(s || '');
  let lastNom = 0, nomChain = Promise.resolve();
  function nominatim(q) {
    const job = nomChain.then(async () => {
      const key = 'geo2:' + q.toLowerCase();   // geo2: results know which are airports
      const hit = await DB.meta(key);
      if (hit) return hit;
      const wait = lastNom + 1100 - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      lastNom = Date.now();
      const r = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&accept-language=en&q=${encodeURIComponent(q)}`);
      if (!r.ok) throw new Error('Place search is busy — try again in a minute');
      const list = (await r.json()).map((x) => ({ lat: +x.lat, lon: +x.lon, label: x.display_name.split(', ').slice(0, 3).join(', '), full: x.display_name, airport: x.category === 'aeroway' && x.type === 'aerodrome' }));
      await DB.meta(key, list);
      return list;
    });
    nomChain = job.catch(() => {});
    return job;
  }
  // The text a location is looked up from, per item (kept with the item so it is looked up only once)
  // "Hong Kong (HKG)": a flight's end is its airport, not the city's centre
  // the query made below from "Name (ABC)": typed text such as "Hotel near the airport" never has the capital code
  const AIRPORT_Q = /^(.*\S) ([A-Z]{3}) airport$/;
  const airportOf = (v) => { const m = /^(.*?)\s*\(([A-Z]{3})\)\s*$/.exec(v || ''); return m && m[1].trim() ? { name: m[1].trim(), code: m[2] } : null; };
  async function findAirport(q) {
    const [, name, code] = AIRPORT_Q.exec(q);
    for (const s of [q, `${code} airport`, `${name} airport`]) {
      const hit = (await nominatim(s)).find((r) => r.airport);
      if (hit) return hit;
    }
    return (await nominatim(name))[0] || null;   // no airport found: the city, as before
  }
  function queryFor(t, sec, x, key) {
    if (sec === 'transport') { const v = (key === 'loc' ? x.from : x.to) || '', a = airportOf(v); return a ? `${a.name} ${a.code} airport` : v; }
    if (sec === 'car' && key === 'loc2') return x.type === 'parking' ? '' : x.dropPlace || '';
    const near = (destOn(t.data, x.date || '') || t.data.destinations[0])?.name || t.data.destination || '';
    if (x.place) return x.place;
    if (sec === 'itinerary') return '';
    return x.title ? (near ? `${x.title}, ${near}` : x.title) : '';
  }
  async function autoLocate(tripId, sec, id) {
    const t = getTrip(tripId); if (!t) return;
    const list = sec === 'itinerary' ? t.data.itinerary : t.data[sec];
    const x = list?.find((y) => y.id === id); if (!x) return;
    for (const key of sec === 'transport' || sec === 'car' ? ['loc', 'loc2'] : ['loc']) {
      if (x[key + 'Q'] === '__manual') continue;
      const q = queryFor(t, sec, x, key).trim();
      if (!q) { if (x[key] || x[key + 'Q']) await setLoc(tripId, sec, id, key, null, ''); continue; }
      if (x[key + 'Q'] === q) continue;                  // already looked up for this text
      const direct = coordsFromText(q) || coordsFromText(x.link) ;
      if (direct) { await setLoc(tripId, sec, id, key, { ...direct, label: x.title || 'Pinned place' }, q); continue; }
      if (isMapLink(q)) { await setLoc(tripId, sec, id, key, null, q); toast('Short map links can’t be read — tap Set pin to place it on the map', 3500); continue; }
      if (!navigator.onLine) continue;                    // try again on a later save or visit
      try {
        const r = sec === 'transport' && AIRPORT_Q.test(q) ? await findAirport(q) : (await nominatim(q))[0];
        await setLoc(tripId, sec, id, key, r ? { lat: r.lat, lon: r.lon, label: r.label } : null, q);
      } catch {}
    }
  }
  async function setLoc(tripId, sec, id, key, loc, q) {
    if (!canEditTrip(tripId)) return;
    await updateTrip(tripId, (d) => { const y = (sec === 'itinerary' ? d.itinerary : d[sec]).find((z) => z.id === id); if (y) { y[key] = loc; y[key + 'Q'] = q; } });
    if (route().sec === 'map' && !$('.sheet-bg')) render();
  }
  // Items saved offline (or by older versions) are located the next time the map is opened online.
  async function locateMissing(t) {
    if (!navigator.onLine) return;
    for (const sec of [...SEC_KEYS, 'itinerary']) for (const x of (sec === 'itinerary' ? t.data.itinerary : t.data[sec])) {
      const keys = sec === 'transport' || sec === 'car' ? ['loc', 'loc2'] : ['loc'];
      if (keys.some((k) => x[k + 'Q'] !== '__manual' && x[k + 'Q'] !== queryFor(t, sec, x, k).trim())) await autoLocate(t.id, sec, x.id);
    }
  }
  function pickLocation(q, d, cb) {
    sheet({
      title: 'Find on the map',
      body: `<div class="group">${fld('Search', inp('q', q || '', 'placeholder="Address, place name, or paste a Maps link" autofocus enterkeyhint="search"'))}</div>
        <div class="group" id="loc-res" style="margin-top:8px"><div class="row muted small" style="cursor:default">Type and press Search.</div></div>
        <div class="toolbar"><button type="button" class="btn primary" data-go>Search</button><button type="button" class="btn danger" data-clear>Remove location</button></div>
        <p class="hint">Only what you type here is sent to OpenStreetMap’s place search.</p>`,
      onOpen(form, close) {
        let list = [];
        const res = $('#loc-res', form);
        const go = async () => {
          const s = form.elements.q.value.trim(); if (!s) return;
          const c = coordsFromText(s);
          if (c) { list = [{ ...c, label: 'Pinned place (from link)' }]; }
          else if (isMapLink(s)) { res.innerHTML = '<div class="row muted small" style="cursor:default">Short share links can’t be read. Open the link, copy the address and search for it instead.</div>'; return; }
          else {
            res.innerHTML = '<div class="row muted small" style="cursor:default">Searching…</div>';
            try { list = await nominatim(s); } catch (e) { res.innerHTML = `<div class="row muted small" style="cursor:default">${esc(navigator.onLine ? e.message : 'You’re offline.')}</div>`; return; }
          }
          res.innerHTML = list.length ? list.map((x, i) => `<button type="button" class="row" data-i="${i}"><span class="lead">📍</span><div class="grow"><div class="title">${esc(x.label)}</div>${x.full ? `<div class="meta">${esc(x.full)}</div>` : ''}</div></button>`).join('') : '<div class="row muted small" style="cursor:default">Nothing found. Try a shorter name or add the city.</div>';
        };
        $('[data-go]', form).addEventListener('click', go);
        form.elements.q.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } });
        res.addEventListener('click', (e) => { const b = e.target.closest('[data-i]'); if (!b) return; const x = list[+b.dataset.i]; cb({ lat: x.lat, lon: x.lon, label: x.label }); close(); });
        $('[data-clear]', form).addEventListener('click', () => { cb(null); close(); });
        if (q) go();
      },
    });
  }
  const appleURL = (p) => `https://maps.apple.com/?ll=${p.lat},${p.lon}&q=${encodeURIComponent(p.name || 'Place')}`;
  const googleURL = (p) => `https://www.google.com/maps/search/?api=1&query=${p.lat},${p.lon}`;
  // "Open places in": the user's own choice (per-user preference); Google Maps on non-Apple devices until they choose
  const mapsApp = () => getPrefs().maps || (Device.apple ? 'apple' : 'google');
  function mapsURL(p, name, directions) {
    if (mapsApp() === 'apple') return directions ? `https://maps.apple.com/?daddr=${p.lat},${p.lon}` : appleURL({ ...p, name });
    return directions ? `https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lon}` : googleURL(p);
  }
  // A typed address → the chosen maps app (with the restaurant / hotel name, so it finds the place and not just the building)
  function addressURL(sec, title, a) {
    const q = encodeURIComponent(['food', 'housing', 'activities'].includes(sec) && title && !a.toLowerCase().includes(title.toLowerCase()) ? `${title}, ${a}` : a);
    return mapsApp() === 'apple' ? `https://maps.apple.com/?q=${q}` : `https://www.google.com/maps/search/?api=1&query=${q}`;
  }
  const placeLink = (sec, title, a) => /https?:\/\//.test(a) ? `📍 ${linkify(a)}`
    : `<a href="${addressURL(sec, title, a)}" target="_blank" rel="noopener" onclick="event.stopPropagation()">📍 ${esc(a)}</a>`;
  // On Apple devices go straight to the Maps app: the web address would stop at Apple's Maps website first
  const appURL = (url) => Device.apple && url.startsWith('https://maps.apple.com/?') ? url.replace('https://maps.apple.com/', 'maps://') : null;
  function openMaps(url) { const app = appURL(url); if (app) location.href = app; else window.open(url, '_blank', 'noopener'); }
  document.addEventListener('click', (e) => {
    const a = e.target.closest?.('a[href^="https://maps.apple.com/?"]');
    if (!a || !Device.apple || e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault(); e.stopPropagation(); openMaps(a.href);
  }, true);
  const mapLinks = (p) => { const pri = mapsApp() === 'apple' ? ['Apple Maps', appleURL(p)] : ['Google Maps', googleURL(p)], sec = mapsApp() === 'apple' ? ['Google Maps', googleURL(p)] : ['Apple Maps', appleURL(p)];
    return `<a href="${pri[1]}" target="_blank" rel="noopener" onclick="event.stopPropagation()">${pri[0]}</a> · <a href="${sec[1]}" target="_blank" rel="noopener" onclick="event.stopPropagation()" class="muted">${sec[0]}</a>`; };

  // ------------------------------------------------------------ map
  function points(t) {
    const d = t.data, out = [];
    for (const sec of SEC_KEYS) for (const x of d[sec]) {
      const name = x.title || (sec === 'transport' ? `${x.from || '…'} → ${x.to || '…'}` : SEC[sec].label);
      const icon = typeInfo(sec, x.type)[1];
      if (x.loc) out.push({ sec, id: x.id, lat: x.loc.lat, lon: x.loc.lon, name: sec === 'transport' ? `${name} · from ${x.from || ''}` : sec === 'car' && x.type !== 'parking' ? `${name} · pick-up` : name, date: x.date, time: x.time, icon, addr: x.place || x.loc.label });
      if (x.loc2) out.push({ sec, id: x.id, lat: x.loc2.lat, lon: x.loc2.lon, name: sec === 'car' ? `${name} · drop-off` : `${name} · to ${x.to || ''}`, date: x.endDate || x.date, time: x.endTime, icon, addr: x.dropPlace || x.loc2.label });
      if (!x.loc && !x.loc2 && (x.place || x.from || x.to)) out.push({ sec, id: x.id, name, date: x.date, icon, addr: x.place || [x.from, x.to].filter(Boolean).join(' → '), missing: true });
    }
    for (const x of d.itinerary) if (x.loc) out.push({ sec: 'itinerary', id: x.id, lat: x.loc.lat, lon: x.loc.lon, name: x.text, date: x.date, time: x.time, icon: '📍', addr: x.place || x.loc.label });
    for (const x of d.destinations) if (x.lat != null) out.push({ sec: 'destination', id: x.id, lat: x.lat, lon: x.lon, name: x.name, date: x.start, icon: '🏙', addr: destLabel(x) });
    return out;
  }
  const mapView = {};   // trip id → {center, zoom}
  let map = null;
  VIEWS.map = (t) => {
    const pts = points(t);
    const off = new Set(settings.mapOff || []);
    const secs = [...new Set(pts.map((p) => p.sec))];
    const listed = pts.filter((p) => !off.has(p.sec)).sort((a, b) => (a.date || '9').localeCompare(b.date || '9'));
    return `${Device.apple && !getPrefs().maps ? `<div class="hint-card"><b>Open places in…</b><div class="toolbar" style="margin:8px 0 0"><button class="btn" data-act="maps-pick" data-v="apple">Apple Maps</button><button class="btn" data-act="maps-pick" data-v="google">Google Maps</button></div><div class="small muted">Just for you — change it any time in Settings.</div></div>` : ''}${navigator.onLine ? '' : '<div class="preview-box" style="margin-bottom:10px">📴 You’re offline, so the map can’t load. Your places are listed below with their addresses and map links — the links open Apple or Google Maps, which work offline if you downloaded an offline map (see below).</div>'}
      <div class="chips">${secs.map((s) => `<button class="chip small ${off.has(s) ? '' : 'on'}" data-act="map-filter" data-sec="${s}" style="${off.has(s) ? '' : `background:${SEC_COLOR[s]}`}">${esc(SEC_LABEL[s])}</button>`).join('')}
        ${pts.some((p) => p.date && p.lat != null) ? `<button class="chip small ${settings.mapLine ? 'on' : ''}" data-act="map-line">〰 Date order</button>` : ''}</div>
      ${navigator.onLine ? '<div id="map" class="map"></div>' : ''}
      <h2 class="section">Places</h2>
      <div class="group">${listed.map((p) => `<div class="row" data-act="map-open" data-id="${t.id}" data-sec="${p.sec}" data-item="${p.id}" role="button" tabindex="0"><span class="lead">${p.icon}</span><div class="grow"><div class="title">${esc(p.name)}</div>
        <div class="meta">${esc([SEC_LABEL[p.sec], p.date ? fmtDay(p.date) + (p.time ? ' ' + p.time : '') : ''].filter(Boolean).join(' · '))}</div>${p.addr ? `<div class="meta">${esc(p.addr)}</div>` : ''}
        ${p.missing ? '<div class="meta" style="color:var(--orange)">Not on the map yet — open it and tap Set pin</div>' : `<div class="meta">${mapLinks(p)}</div>`}</div></div>`).join('')
        || '<div class="row muted small" style="cursor:default">No places yet. Add addresses to housing, activities and food, or destinations under Weather.</div>'}</div>
      ${offlineMapSuggestion(t)}
      ${offlineHelp()}
      <p class="hint">Places are looked up once from their address when saved. Map data © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors.</p>`;
  };
  AFTER.map = (t, same) => {
    locateMissing(t);
    const el = $('#map'); if (!el || typeof L === 'undefined') return;
    if (map) { try { map.remove(); } catch {} map = null; }
    const off = new Set(settings.mapOff || []);
    const pts = points(t).filter((p) => p.lat != null && !off.has(p.sec));
    map = L.map(el, { zoomControl: true, attributionControl: true, tap: true });
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' }).addTo(map);
    const layer = [];
    for (const p of pts) {
      const icon = L.divIcon({ className: 'pin', html: `<span style="background:${SEC_COLOR[p.sec]}">${p.icon}</span>`, iconSize: [34, 34], iconAnchor: [17, 17] });
      const m = L.marker([p.lat, p.lon], { icon, title: p.name }).addTo(map);
      m.bindPopup(`<b>${esc(p.name)}</b><br><span style="color:#666">${esc(SEC_LABEL[p.sec])}${p.date ? ' · ' + esc(fmtDay(p.date)) + (p.time ? ' ' + esc(p.time) : '') : ''}</span><br><a href="${mapsApp() === 'apple' ? appleURL(p) : googleURL(p)}" target="_blank" rel="noopener">Open in ${mapsApp() === 'apple' ? 'Apple Maps' : 'Google Maps'}</a><br><a href="${mapsApp() === 'apple' ? googleURL(p) : appleURL(p)}" target="_blank" rel="noopener" style="color:#888">or ${mapsApp() === 'apple' ? 'Google Maps' : 'Apple Maps'}</a>`);
      layer.push([p.lat, p.lon]);
    }
    if (settings.mapLine) {
      const seq = pts.filter((p) => p.date && p.sec !== 'destination').sort((a, b) => a.date.localeCompare(b.date) || (a.time || '99').localeCompare(b.time || '99'));
      if (seq.length > 1) L.polyline(seq.map((p) => [p.lat, p.lon]), { color: '#0A84FF', weight: 3, opacity: .7, dashArray: '6 6' }).addTo(map);
    }
    const v = mapView[t.id];
    if (same && v) map.setView(v.center, v.zoom);
    else if (layer.length > 1) map.fitBounds(layer, { padding: [30, 30], maxZoom: 15 });
    else if (layer.length === 1) map.setView(layer[0], 14);
    else map.setView([30, 15], 2);
    map.on('moveend', () => { mapView[t.id] = { center: map.getCenter(), zoom: map.getZoom() }; });
  };

  // ------------------------------------------------------------ offline maps (help + one-tap to-do; never downloads anything itself)
  function offlineHelp() {
    return `<h2 class="section">Offline maps</h2><div class="group" style="padding:6px 16px 10px;font-size:15px">
      <p>This app doesn’t download map tiles. Before you go, save the area in your maps app while on Wi-Fi:</p>
      <p><b>Apple Maps</b> (iOS 17 or later)</p><ol class="steps"><li>Tap your profile picture or initials (next to the search field).</li><li>Tap <b>Offline Maps</b> → <b>Download New Map</b>.</li><li>Adjust the area and tap <b>Download</b>.</li></ol>
      <p><b>Google Maps</b></p><ol class="steps"><li>Tap your profile picture or initial (top right).</li><li>Tap <b>Offline maps</b> → <b>Select your own map</b>.</li><li>Adjust the area and tap <b>Download</b>.</li></ol>
      <p class="small muted">Offline maps take storage and can expire — open the app before the trip to check they’re up to date. Menu names can change between versions. Sources: <a href="https://support.apple.com/en-us/HT213829" target="_blank" rel="noopener">Apple Support</a>, <a href="https://support.google.com/maps/answer/7358957" target="_blank" rel="noopener">Google Maps Help</a>.</p></div>`;
  }
  function offlineMapSuggestion(t) {
    const d = t.data, today = todayISO();
    if (!d.start || (d.end || d.start) < today || daysBetween(today, d.start) > 10) return '';
    const todo = d.todo.map((x) => x.text.toLowerCase());
    const dests = (d.destinations.length ? d.destinations : [{ name: d.destination || d.name, start: d.start }]).filter((x) => x.name && !todo.some((y) => y.includes('offline map') && y.includes(x.name.toLowerCase())));
    if (!dests.length) return '';
    return `<div class="hint-card" style="margin-top:12px"><div class="small">🗺 Departure is close. Want a reminder to save offline maps?</div><div class="chips">${dests.map((x) => `<button class="chip small" data-act="offline-todo" data-id="${t.id}" data-name="${esc(x.name)}" data-due="${esc(x.start && x.start > today ? addDays(x.start, -1) : today)}">＋ To-do: offline map for ${esc(x.name)}</button>`).join('')}</div></div>`;
  }

  // ------------------------------------------------------------ itinerary
  function dayEntries(t, iso, pid) {
    const all = datedEntries(t).filter((e) => e.date === iso && (e.sec === 'todo' || isFor(t, e.x, pid)));
    const timed = all.filter((e) => e.time).sort((a, b) => a.time.localeCompare(b.time));
    const order = t.data.dayOrder[iso] || [];
    const untimed = all.filter((e) => !e.time).sort((a, b) => ((order.indexOf(a.key) + 1) || 999) - ((order.indexOf(b.key) + 1) || 999));
    return { timed, untimed };
  }
  const locOf = (e) => e.key.endsWith(':end') ? e.x.loc2 || e.x.loc : e.sec === 'transport' ? e.x.loc : e.x.loc;
  const struck = (e) => e.sec === 'todo' && e.x.done ? 'strike' : '';
  // The address under each stop of the day; tapping it opens the chosen maps app
  function addressLine(e) {
    if (e.sec === 'transport' || e.sec === 'todo') return '';   // a flight's "place" is its seat or terminal
    const a = ((e.sec === 'car' && e.key.endsWith(':end') && e.x.dropPlace) || e.x.place || '').trim();
    if (!a) return '';
    return `<div class="meta">${placeLink(e.sec, e.x.title, a)}</div>`;
  }
  // The time beside a flight or train is its departure; say so, and say when it lands
  function tripTimes(e) {
    const x = e.x;
    if (e.sec !== 'transport' || e.key.endsWith(':end') || !x.time || !x.endTime) return '';
    const other = x.endDate && x.endDate !== x.date ? fmtDay(x.endDate) + ' ' : '';
    return `<div class="meta"><span>Departs</span> <b>${esc(x.time)}</b> <span>· arrives</span> <b>${esc(other + x.endTime)}</b></div>`;
  }
  function entryRow(t, e, iso, canMove, idx, n) {
    return `<div class="row" data-act="open-entry" data-id="${t.id}" data-sec="${e.sec}" data-item="${e.x.id}" role="button" tabindex="0" style="border-left:4px solid ${SEC_COLOR[e.sec]}">
      <span class="time">${esc(e.time || '')}</span><div class="grow"><div class="title ${struck(e)}">${e.icon} ${esc(e.label)}</div>${e.sec === 'todo' ? '' : whoTag(t, e.x)}${tripTimes(e)}
      <div class="meta">${esc(e.sec === 'itinerary' ? 'Plan' : e.sec === 'todo' ? 'To-do' : SEC[e.sec].label)}${e.x.conf ? ' · ' + esc(e.x.conf) : ''}</div>${addressLine(e)}</div>
      ${(() => {
        const dots = canMove ? `<button class="edit-mini" data-act="day-change" data-id="${t.id}" data-sec="${e.sec}" data-item="${e.x.id}" aria-label="Move to another day">⋯</button>` : '';
        if (e.time || n < 2) return dots;
        const mv = (dir, label, glyph, off) => `<button class="edit-mini" data-act="day-move" data-id="${t.id}" data-day="${iso}" data-key="${esc(e.key)}" data-dir="${dir}" aria-label="${label}" ${off ? 'disabled' : ''}>${glyph}</button>`;
        return `<span class="mv">${dots}${mv(-1, 'Move up', '↑', idx === 0)}${mv(1, 'Move down', '↓', idx === n - 1)}</span>`;   // one narrow column, so the text keeps its width on a phone
      })()}</div>`;
  }
  function directions(stops) {
    if (!stops.length) return '';
    const ll = (p) => `${p.lat},${p.lon}`;
    const g = stops.length === 1 ? `https://www.google.com/maps/dir/?api=1&destination=${ll(stops[0])}`
      : `https://www.google.com/maps/dir/?api=1&origin=${ll(stops[0])}&destination=${ll(stops[stops.length - 1])}${stops.length > 2 ? '&waypoints=' + stops.slice(1, -1).slice(0, 8).map(ll).join('%7C') : ''}`;
    const a = `https://maps.apple.com/?daddr=${ll(stops[0])}`;
    const ap = `<a href="${a}" target="_blank" rel="noopener">Apple Maps</a> (to first stop)`, gp = `<a href="${g}" target="_blank" rel="noopener">Google Maps</a>${stops.length > 1 ? ` (all ${Math.min(stops.length, 10)} stops)` : ''}`;
    return `<div class="small" style="margin:6px 4px 0">🧭 Directions: ${mapsApp() === 'apple' ? ap + ' · ' + gp : gp + ' · ' + ap}</div>`;
  }
  VIEWS.itinerary = (t) => {
    const d = t.data, days = tripDays(d), today = todayISO();
    const pid = whose(t, 'plan'), all = datedEntries(t).filter((e) => e.sec === 'todo' || isFor(t, e.x, pid));
    const before = all.filter((e) => d.start && e.date < d.start), after = all.filter((e) => d.start && e.date > (d.end || d.start));
    const loose = d.itinerary.filter((x) => !x.date && isFor(t, x, pid));
    const listOf = (es) => `<div class="group">${es.sort((a, b) => a.date.localeCompare(b.date) || (a.time || '').localeCompare(b.time || '')).map((e) => `<div class="row" data-act="open-entry" data-id="${t.id}" data-sec="${e.sec}" data-item="${e.x.id}" role="button" tabindex="0"><span class="time">${esc(fmtDay(e.date, { day: 'numeric', month: 'short' }))}</span><div class="grow"><div class="title ${struck(e)}">${e.icon} ${esc(e.label)}</div></div></div>`).join('')}</div>`;
    if (!days.length) return `<div class="empty small">Add the trip’s dates (Edit on the trip page) to see it day by day.</div>${loose.length ? `<div class="group">${loose.map((x) => `<div class="row" data-act="edit-plan" data-id="${t.id}" data-item="${x.id}" role="button" tabindex="0"><span class="lead">📍</span><div class="grow">${esc(x.text)}</div></div>`).join('')}</div>` : ''}`;
    return `${whoseChips(t, 'plan')}${before.length ? `<h2 class="section">Before the trip</h2>${listOf(before)}` : ''}
      ${days.map((iso, i) => {
        const { timed, untimed } = dayEntries(t, iso, pid);
        const dest = destOn(d, iso), w = dayWx(t, iso);
        const stops = [...timed, ...untimed].map(locOf).filter(Boolean);
        return `<div class="day-card" id="day-${iso}"><div class="day-h ${iso === today ? 'today' : ''}"><span class="d">Day ${i + 1} · ${esc(fmtDay(iso))}</span>
            <span class="n">${dest ? esc(dest.name) : ''}${w ? ` ${WMO(w.code)[0]} ${deg(w.max)}/${deg(w.min)}${w.kind === 'typical' ? '*' : ''}` : ''}</span></div>
          <div class="group">${timed.map((e) => entryRow(t, e, iso, !e.key.endsWith(':end'), 0, 0)).join('')}
            ${untimed.map((e, k) => entryRow(t, e, iso, !e.key.endsWith(':end'), k, untimed.length)).join('')}
            <button class="row add small" data-act="add-plan" data-id="${t.id}" data-day="${iso}">＋ Add plan</button></div>
          ${directions(stops)}</div>`;
      }).join('')}
      ${after.length ? `<h2 class="section">After the trip</h2>${listOf(after)}` : ''}
      ${loose.length ? `<h2 class="section">Not on a day yet</h2><div class="group">${loose.map((x) => `<div class="row" data-act="edit-plan" data-id="${t.id}" data-item="${x.id}" role="button" tabindex="0"><span class="lead">📍</span><div class="grow">${esc(x.text)}</div></div>`).join('')}</div>` : ''}
      <p class="hint">Everything with a date — bookings, plans and dated to-dos — shows here automatically. Tap an item to open it. Use ↑ ↓ to order things without a time, ⋯ to move one to another day. ${t.data.destinations.length ? '* = typical weather, not a forecast.' : ''}</p>`;
  };
  AFTER.itinerary = (t, same) => {
    refreshWeather(t);
    if (!same) { const el = document.getElementById('day-' + todayISO()); if (el) setTimeout(() => el.scrollIntoView({ block: 'start' }), 60); }
  };
  function planForm(tripId, item, day) {
    const x = item || { text: '', date: day || '', time: '', place: '' };
    const t = getTrip(tripId), pick = { ...x };
    sheet({
      title: item ? 'Plan' : 'Add plan',
      body: `<div class="group">${fld('What', inp('text', x.text, 'placeholder="e.g. Walk around Trastevere" autofocus'))}
        ${fld('Day', sel('date', [['', 'No day yet'], ...tripDays(t.data).map((iso, i) => [iso, `Day ${i + 1} · ${fmtDay(iso)}`])], x.date))}
        ${fld('Time', inp('time', x.time, 'type="time"'))}${fld('Where', inp('place', x.place, 'placeholder="Address or Maps link (optional)"'))}</div>${whoBox(t, whoOf(t, x))}`,
      onOpen(form) { whoBind(form, t, pick); },
      async onSave(v) {
        if (!v.text.trim()) return false;
        const it = { ...(item || {}), id: item?.id || uid(), text: v.text.trim(), date: v.date, time: v.time, place: v.place.trim(), ...(pick.who ? { who: pick.who } : {}) };
        await updateTrip(tripId, (d) => { if (item) d.itinerary = d.itinerary.map((y) => y.id === item.id ? it : y); else d.itinerary.push(it); });
        autoLocate(tripId, 'itinerary', it.id);
        render();
      },
      onDelete: item ? async () => { await updateTrip(tripId, (d) => { d.itinerary = d.itinerary.filter((y) => y.id !== item.id); }); render(); } : null,
    });
  }
  function moveDaySheet(tripId, sec, id) {
    const t = getTrip(tripId), d = t.data;
    const x = sec === 'itinerary' ? d.itinerary.find((y) => y.id === id) : sec === 'todo' ? d.todo.find((y) => y.id === id) : d[sec].find((y) => y.id === id);
    if (!x) return;
    const cur = sec === 'todo' ? x.due : x.date;
    sheet({
      title: 'Move to another day',
      body: `<div class="group">${tripDays(d).map((iso, i) => `<button type="button" class="row" data-day="${iso}"><span class="lead">${iso === cur ? '✓' : ''}</span><div class="grow">Day ${i + 1} · ${esc(fmtDay(iso))}</div></button>`).join('')}</div>
        ${SEC[sec] && x.endDate ? '<p class="hint">The end date moves by the same number of days.</p>' : ''}`,
      onOpen(form, close) {
        form.addEventListener('click', async (e) => {
          const b = e.target.closest('[data-day]'); if (!b) return;
          const to = b.dataset.day;
          await updateTrip(tripId, (dd) => {
            const y = sec === 'itinerary' ? dd.itinerary.find((z) => z.id === id) : sec === 'todo' ? dd.todo.find((z) => z.id === id) : dd[sec].find((z) => z.id === id);
            if (!y) return;
            if (sec === 'todo') y.due = to;
            else { if (y.endDate && y.date) y.endDate = addDays(y.endDate, daysBetween(y.date, to)); y.date = to; }
          });
          close(); render(); toast('Moved to ' + fmtDay(to));
        });
      },
    });
  }

  // ------------------------------------------------------------ calendar
  function calItems(t, iso) {
    const out = datedEntries(t).filter((e) => e.date === iso && !(e.sec === 'housing'));
    // hotel nights: one band per night from check-in up to the night before check-out
    for (const x of t.data.housing) {
      if (!x.date) continue;
      const last = x.endDate && x.endDate > x.date ? addDays(x.endDate, -1) : x.date;
      if (iso >= x.date && iso <= last) out.push({ key: 'housing:' + x.id, sec: 'housing', x, icon: typeInfo('housing', x.type)[1], date: iso, time: iso === x.date ? x.time : '', label: x.title || 'Stay', band: true, first: iso === x.date, lastN: iso === last });
    }
    return out.sort((a, b) => (b.band ? 1 : 0) - (a.band ? 1 : 0) || (a.time || '99').localeCompare(b.time || '99'));
  }
  const chip = (t, e, full) => `<button class="cal-chip ${e.band ? 'band' : ''} ${e.first ? 'first' : ''} ${e.lastN ? 'last' : ''} ${struck(e)}" style="--c:${SEC_COLOR[e.sec]}" data-act="open-entry" data-id="${t.id}" data-sec="${e.sec}" data-item="${e.x.id}" title="${esc(e.label)}">${full && e.time ? `<b>${esc(e.time)}</b> ` : ''}${e.icon} ${esc(e.label)}</button>`;
  VIEWS.calendar = (t) => {
    const d = t.data;
    const days = tripDays(d);
    if (!days.length) return '<div class="empty small">Add the trip’s dates to see the calendar.</div>';
    const wide = matchMedia('(min-width: 700px)').matches;
    const mode = wide ? (settings.calMode || 'month') : 'list';
    const legend = `<div class="chips small">${['transport', 'housing', 'activities', 'food', 'itinerary', 'todo'].map((s) => `<span class="legend"><i style="background:${SEC_COLOR[s]}"></i>${SEC_LABEL[s]}</span>`).join('')}</div>`;
    const tools = `<div class="toolbar">${wide ? `<div class="seg"><a href="javascript:void 0" data-act="cal-mode" data-m="week" class="${mode === 'week' ? 'on' : ''}">Week</a><a href="javascript:void 0" data-act="cal-mode" data-m="month" class="${mode === 'month' ? 'on' : ''}">Month</a></div>` : ''}<button class="btn" data-act="ics" data-id="${t.id}">📅 Add to Calendar (.ics)</button></div>${Device.apple ? '' : '<p class="hint" style="margin-top:0">Google Calendar: save the .ics file, then on a computer open calendar.google.com → ⚙ Settings → Import &amp; export → Import.</p>'}`;
    if (mode === 'list') {
      return `${legend}${tools}${days.map((iso, i) => { const it = calItems(t, iso); return `<div class="cal-row ${iso === todayISO() ? 'today' : ''}"><div class="cal-date"><b>${toDate(iso).getDate()}</b><span>${esc(fmtDay(iso, { weekday: 'short' }))}</span></div><div class="cal-items">${it.map((e) => chip(t, e, true)).join('') || '<span class="muted small">—</span>'}</div></div>`; }).join('')}
        <p class="hint">Tap anything to open it. Turn the iPad or use a Mac for the week and month grid.</p>`;
    }
    // grid: whole weeks (Mon–Sun) covering the trip (week) or its months (month)
    const first = mode === 'month' ? `${d.start.slice(0, 7)}-01` : d.start;
    const lastDay = d.end || d.start;
    const last = mode === 'month' ? (() => { const x = toDate(lastDay); return isoOf(new Date(x.getFullYear(), x.getMonth() + 1, 0)); })() : lastDay;
    const monday = (iso) => addDays(iso, -((toDate(iso).getDay() + 6) % 7));
    const cells = [];
    for (let iso = monday(first); iso <= last || (toDate(iso).getDay() !== 1); iso = addDays(iso, 1)) cells.push(iso);
    const head = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((x) => `<div class="cal-hd">${x}</div>`).join('');
    let lastMonth = '';
    const body = cells.map((iso) => {
      const inT = inTrip(d, iso), it = inT || mode === 'month' ? calItems(t, iso) : [];
      const mo = iso.slice(0, 7), label = mo !== lastMonth && toDate(iso).getDate() <= 7 && iso.slice(8) === '01' ? toDate(iso).toLocaleDateString(I18N.locale, { month: 'short' }) + ' ' : '';
      if (iso.slice(8) === '01') lastMonth = mo;
      const max = mode === 'month' ? 3 : 20;
      return `<div class="cal-cell ${inT ? 'in' : ''} ${iso === todayISO() ? 'today' : ''}"><div class="cal-n">${esc(label)}${toDate(iso).getDate()}</div>${it.slice(0, max).map((e) => chip(t, e, mode === 'week')).join('')}${it.length > max ? `<div class="small muted">+${it.length - max} more</div>` : ''}</div>`;
    }).join('');
    return `${legend}${tools}<div class="cal-grid ${mode}">${head}${body}</div><p class="hint">Tap anything to open it. Hotel nights show as bands from check-in to the last night.</p>`;
  };
  // .ics: built on the device and handed to the share sheet / Calendar — only when tapped.
  // Times are written in UTC from the place each thing happens: a flight leaves in its departure airport's zone
  // and lands in its arrival airport's zone; anything else uses the zone of the destination it is in. Without a
  // zone (an airport not in the list, no destination added) a time is left "floating", as before.
  const AIRPORT_TZ = (() => {
    const z = {
      'Africa/Cairo': 'CAI HRG SSH LXR ASW HBE RMF SPX', 'Asia/Dubai': 'DXB DWC AUH SHJ RKT', 'Asia/Qatar': 'DOH', 'Asia/Riyadh': 'RUH JED DMM MED',
      'Asia/Bahrain': 'BAH', 'Asia/Kuwait': 'KWI', 'Asia/Muscat': 'MCT', 'Asia/Amman': 'AMM', 'Asia/Beirut': 'BEY', 'Asia/Jerusalem': 'TLV',
      'Europe/Istanbul': 'IST SAW AYT ESB ADB', 'Asia/Bangkok': 'BKK DMK HKT CNX USM KBV', 'Asia/Hong_Kong': 'HKG', 'Asia/Macau': 'MFM',
      'Asia/Singapore': 'SIN', 'Asia/Kuala_Lumpur': 'KUL', 'Asia/Jakarta': 'CGK', 'Asia/Makassar': 'DPS', 'Asia/Manila': 'MNL',
      'Asia/Ho_Chi_Minh': 'SGN HAN DAD', 'Asia/Phnom_Penh': 'PNH', 'Asia/Tokyo': 'NRT HND KIX ITM CTS FUK NGO', 'Asia/Seoul': 'ICN GMP',
      'Asia/Shanghai': 'PEK PKX PVG SHA CAN SZX CTU', 'Asia/Taipei': 'TPE', 'Asia/Kolkata': 'DEL BOM BLR MAA', 'Asia/Colombo': 'CMB',
      'Indian/Maldives': 'MLE', 'Asia/Kathmandu': 'KTM',
      'Europe/London': 'LHR LGW STN LTN MAN EDI', 'Europe/Paris': 'CDG ORY NCE MRS LYS TLS BOD AJA BIA CLY', 'Europe/Vienna': 'VIE SZG INN',
      'Europe/Budapest': 'BUD', 'Europe/Berlin': 'BER MUC FRA HAM DUS', 'Europe/Amsterdam': 'AMS', 'Europe/Brussels': 'BRU', 'Europe/Zurich': 'ZRH GVA',
      'Europe/Rome': 'FCO MXP LIN VCE NAP', 'Europe/Madrid': 'MAD BCN AGP PMI', 'Europe/Lisbon': 'LIS OPO', 'Europe/Athens': 'ATH', 'Europe/Prague': 'PRG',
      'Europe/Warsaw': 'WAW KRK', 'Europe/Copenhagen': 'CPH', 'Europe/Stockholm': 'ARN', 'Europe/Oslo': 'OSL', 'Europe/Helsinki': 'HEL', 'Europe/Dublin': 'DUB',
      'America/New_York': 'JFK EWR LGA BOS MIA IAD', 'America/Chicago': 'ORD', 'America/Los_Angeles': 'LAX SFO', 'America/Toronto': 'YYZ',
      'Africa/Johannesburg': 'JNB CPT', 'Africa/Nairobi': 'NBO', 'Africa/Casablanca': 'CMN RAK', 'Africa/Addis_Ababa': 'ADD',
      'Australia/Sydney': 'SYD', 'Australia/Melbourne': 'MEL',
    };
    const m = {}; for (const [tz, codes] of Object.entries(z)) for (const c of codes.split(' ')) m[c] = tz; return m;
  })();
  // The zone of a place's text: an airport code ("Dubai (DXB)" or just "DXB"), else a destination named in it
  function zoneOfText(d, text) {
    const s = String(text || ''), code = (/\(([A-Z]{3})\)/.exec(s) || /^\s*([A-Z]{3})\s*$/.exec(s) || [])[1];
    if (code && AIRPORT_TZ[code]) return AIRPORT_TZ[code];
    const low = s.toLowerCase(), word = (w) => new RegExp(`(^|[^\\p{L}])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\p{L}])`, 'u').test(low);
    return d.destinations.find((x) => x.tz && x.name && word(x.name.split(',')[0].trim().toLowerCase()))?.tz || '';
  }
  // The zone for something on a day: its place, else the destination for that day, else the trip's only zone
  function zoneOfDay(d, iso, place) {
    const zs = [...new Set(d.destinations.map((x) => x.tz).filter(Boolean))];
    return (place && zoneOfText(d, place)) || destOn(d, iso)?.tz || (zs.length === 1 ? zs[0] : '');
  }
  // Local wall time in a zone → UTC "YYYYMMDDTHHMMSSZ" (handles summer time)
  function utcStamp(iso, time, tz) {
    const [y, mo, da] = iso.split('-').map(Number), [h, mi] = time.split(':').map(Number);
    const want = Date.UTC(y, mo - 1, da, h, mi);
    const f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
    const off = (ms) => { const p = Object.fromEntries(f.formatToParts(new Date(ms)).map((x) => [x.type, x.value])); return Date.UTC(+p.year, p.month - 1, +p.day, +p.hour % 24, +p.minute) - ms; };
    let ms = want - off(want); ms = want - off(ms);
    return new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  }
  function ics(t) {
    const d = t.data, L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Trips//Travel app//EN', 'CALSCALE:GREGORIAN', `X-WR-CALNAME:${icsText(d.name)}`];
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
    const dt = (iso, time) => time ? `${iso.replace(/-/g, '')}T${time.replace(':', '')}00` : iso.replace(/-/g, '');
    const at = (iso, time, tz) => tz ? `:${utcStamp(iso, time, tz)}` : `:${dt(iso, time)}`;
    const plusMin = (iso, time, mins) => { const x = new Date(`${iso}T${time}:00`); x.setMinutes(x.getMinutes() + mins); return [isoOf(x), `${pad(x.getHours())}:${pad(x.getMinutes())}`]; };
    // tz / endTz: zones for the start and the end; both or neither, so a time is never half UTC, half floating
    const ev = (id, title, iso, time, endIso, endTime, where, desc, tz = '', endTz = tz) => {
      L.push('BEGIN:VEVENT', `UID:${id}-${iso.replace(/-/g, '')}@trips`, `DTSTAMP:${stamp}`, `SUMMARY:${icsText(title)}`);
      if (time) {
        const [ei, et] = endIso && endTime ? [endIso, endTime] : plusMin(iso, time, 90);
        const z1 = tz && endTz ? tz : '', z2 = tz && endTz ? (endIso && endTime ? endTz : tz) : '';
        L.push(`DTSTART${at(iso, time, z1)}`, `DTEND${at(ei, et, z2)}`);
      } else L.push(`DTSTART;VALUE=DATE:${dt(iso)}`, `DTEND;VALUE=DATE:${dt(endIso && endIso > iso ? endIso : addDays(iso, 1))}`);
      if (where) L.push(`LOCATION:${icsText(where)}`);
      if (desc) L.push(`DESCRIPTION:${icsText(desc)}`);
      L.push('END:VEVENT');
    };
    for (const sec of SEC_KEYS) for (const x of d[sec]) {
      if (!x.date) continue;
      const title = `${typeInfo(sec, x.type)[1]} ${x.title || `${x.from || ''} → ${x.to || ''}`}`;
      const desc = [x.conf && 'Confirmation: ' + x.conf, x.details, x.link].filter(Boolean).join('\n');
      if (sec === 'housing') ev(x.id, title, x.date, '', x.endDate || addDays(x.date, 1), '', x.place, desc);
      else if (sec === 'car' && !x.time) ev(x.id, title, x.date, '', x.endDate ? addDays(x.endDate, 1) : '', '', x.place, desc);
      else if (sec === 'transport' || sec === 'car') {
        const hasEnd = x.time && x.endTime;
        const tz = (x.from && zoneOfText(d, x.from)) || zoneOfDay(d, x.date, x.place);
        const endTz = (x.to && zoneOfText(d, x.to)) || (x.type === 'flight' ? '' : tz);
        ev(x.id, title, x.date, x.time, hasEnd ? (x.endDate || x.date) : '', hasEnd ? x.endTime : '', [x.from, x.to].filter(Boolean).join(' → '), desc, tz, hasEnd ? endTz : tz);
      } else ev(x.id, title, x.date, x.time, '', '', x.place, desc, zoneOfDay(d, x.date, x.place));
    }
    for (const x of d.itinerary) if (x.date) ev(x.id, '📍 ' + x.text, x.date, x.time, '', '', x.place, '', zoneOfDay(d, x.date, x.place));
    L.push('END:VCALENDAR');
    return L.map(fold).join('\r\n');
  }
  const icsText = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
  function fold(line) { const out = []; let s = line; while (new TextEncoder().encode(s).length > 74) { let n = 74; while (new TextEncoder().encode(s.slice(0, n)).length > 74) n--; out.push(s.slice(0, n)); s = ' ' + s.slice(n); } out.push(s); return out.join('\r\n'); }

  Object.assign(ACTIONS, {
    'dest-add': (el) => destForm(el.dataset.id),
    'dest-edit': (el) => destForm(el.dataset.id, getTrip(el.dataset.id).data.destinations.find((x) => x.id === el.dataset.item)),
    units: (el) => { settings.units = el.dataset.u; saveSettings(); render(); },
    'add-hint': async (el) => {
      const text = el.dataset.text;
      await updateTrip(el.dataset.id, (d) => { if (!d.packing.some((p) => p.text.toLowerCase() === text.toLowerCase())) d.packing.push({ id: uid(), text, cat: el.dataset.cat, done: false }); });
      render(); toast(`Added “${text}” to Packing`);
    },
    'map-filter': (el) => { const s = new Set(settings.mapOff || []); s.has(el.dataset.sec) ? s.delete(el.dataset.sec) : s.add(el.dataset.sec); settings.mapOff = [...s]; saveSettings(); render(); },
    'map-line': () => { settings.mapLine = !settings.mapLine; saveSettings(); render(); },
    'map-open': (el, e) => { if (e.target.closest('a')) return; const t = getTrip(el.dataset.id); if (el.dataset.sec === 'destination') return destForm(t.id, t.data.destinations.find((x) => x.id === el.dataset.item)); openEntry(t, el.dataset.sec, el.dataset.item); },
    'offline-todo': async (el) => {
      await updateTrip(el.dataset.id, (d) => d.todo.push({ id: uid(), text: `Download offline map for ${el.dataset.name}`, done: false, due: el.dataset.due }));
      render(); toast('Added to To-do');
    },
    'add-plan': (el) => planForm(el.dataset.id, null, el.dataset.day),
    'edit-plan': (el) => { const t = getTrip(el.dataset.id); planForm(t.id, t.data.itinerary.find((x) => x.id === el.dataset.item)); },
    'day-move': async (el) => {
      const { id, day, key, dir } = el.dataset;
      const t = getTrip(id), of = (p) => dayEntries(t, day, p).untimed.map((e) => e.key), keys = of(), seen = of(whose(t, 'plan'));
      const i = keys.indexOf(key), j = keys.indexOf(seen[seen.indexOf(key) + +dir]);   // the next one on screen, which may skip another traveller's
      if (i < 0 || j < 0) return;
      [keys[i], keys[j]] = [keys[j], keys[i]];
      await updateTrip(id, (d) => { d.dayOrder = { ...d.dayOrder, [day]: keys }; });
      render();
    },
    'day-change': (el) => moveDaySheet(el.dataset.id, el.dataset.sec, el.dataset.item),
    'cal-mode': (el) => { settings.calMode = el.dataset.m; saveSettings(); render(); },
    'maps-pick': async (el) => { await setPrefs((p) => { p.maps = el.dataset.v; }); render(); },
    ics: (el) => { const t = getTrip(el.dataset.id); shareOrDownload(`${t.data.name.replace(/[^\w\- ]+/g, '').trim() || 'trip'}.ics`, 'text/calendar', ics(t)); },
  });
  STOP.push('day-move', 'day-change');

  function weatherLine(t) {
    const now = todayISO();
    const x = destOn(t.data, inTrip(t.data, now) ? now : t.data.start || now) || t.data.destinations[0];
    if (!x) return '';
    const r = wx.get(x.id), day = r?.days?.[0];
    return day ? `${x.name} ${WMO(day.code)[0]} ${deg(day.max)}/${deg(day.min)}${day.kind === 'typical' ? ' typical' : ''}` : x.name;
  }
  return { weatherLine, mapsURL, mapsApp, addressURL, placeLink, openMaps, init, autoLocate, pickLocation, packingHints, offlineMapSuggestion, refreshWeather, coordsFromText, ics };
})();
