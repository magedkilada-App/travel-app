/* A picture of a booking → the booking itself.
   Wherever the picture is added (a booking section, Documents, Import), its text is read ON THIS DEVICE, the
   filled-in booking is shown for one confirming tap, and the picture stays attached to it. If the trip already
   has that place, updating it is offered instead of adding a second one.
   Passports, IDs, visas, insurance and health papers are never read here. */
'use strict';
const Pics = (() => {
  const READABLE = ['ticket', 'boarding', 'booking', 'other'];           // document types that may hold a booking
  const SECS = ['food', 'activities', 'housing', 'transport', 'car'];
  const MAIN = ['title', 'from', 'to', 'date', 'time', 'endDate', 'endTime', 'place', 'conf', 'details'];
  const ADD = { transport: 'Add a ticket', housing: 'Add a place to stay', food: 'Add a restaurant reservation', activities: 'Add an event ticket', car: 'Add a car booking' };
  const fileType = (sec) => ['transport', 'activities'].includes(sec) ? 'ticket' : 'booking';   // where it is filed in Documents
  const isPic = (f) => /^image\//.test(f?.type || '') || Pdf.isPdf(f);   // pictures and PDFs are both read
  // the words on screen say “PDF” when every file read was a PDF, else “picture”
  const wordsFor = (files) => files.length && files.every((f) => Pdf.isPdf(f)) ? (str) => str.replace(/\b(the|your|The|Your) picture\b/g, '$1 PDF') : (str) => str;

  // ------------------------------------------------------------ reading
  // → [{ file, id, clean, text }]; what could not be read has empty text
  async function scan(pics, say = (m) => toast(m, 90000)) {
    const out = []; let error = null;
    for (const [n, p] of pics.entries()) {
      say(Pdf.isPdf(p.file) ? `📄 Reading the PDF${pics.length > 1 ? ` (${n + 1} of ${pics.length})` : ''}…` : `📷 Reading the picture${pics.length > 1 ? ` (${n + 1} of ${pics.length})` : ''}… The first time takes a little longer.`);
      try { out.push({ ...p, ...(await Ocr.scan(p.file)) }); } catch (e) { error = e; out.push({ ...p, clean: '', text: '' }); }
    }
    toast.hide();
    return { read: out, error };
  }
  // The cleaned text leaves out words the reader was unsure of. A departure time beside the plane icon can be one of
  // them ("19:25 ✈ 00:40" read as "00:40"): when the full text has both times for the same flight, take them from there.
  const found = (p, start, sec) => {
    const a = Extract.bookings(p.clean, start, sec), b = Extract.bookings(p.text, start, sec);
    if (!a.length) return b;
    for (const x of a) {
      const y = b.find((z) => z.sec === x.sec && z.data.title === x.data.title);
      if (x.sec !== 'transport' || !y || x.data.endTime || !y.data.endTime) continue;
      for (const k of ['date', 'time', 'endDate', 'endTime']) x.data[k] = y.data[k] || x.data[k];
    }
    return a;
  };
  function bookingsOf(read, start, sec = '') {
    const out = [];
    read.forEach((p, i) => found(p, start, sec).forEach((b) => {
      const same = out.find((x) => x.sec === b.sec && x.data.date === b.data.date && x.data.title.toLowerCase() === b.data.title.toLowerCase());
      if (same) same.pics.push(i); else out.push({ ...b, pics: [i] });
    }));
    return out;
  }
  // The trip a picture belongs to: the one whose dates hold the booking, else the next (or current) trip.
  // A new trip only when there is none ahead, or the booking names a date outside every trip.
  function pickTrip(read) {
    const all = trips().filter((t) => canEditTrip(t.id)), today = todayISO();
    const ahead = all.filter((t) => (t.data.end || t.data.start || '') >= today).sort((a, b) => a.data.start.localeCompare(b.data.start));
    const holds = (t) => t.data.start && bookingsOf(read, t.data.start).some((b) => b.data.date && b.data.date >= addDays(t.data.start, -1) && b.data.date <= addDays(t.data.end || t.data.start, 1));
    const hit = [...ahead, ...all.filter((t) => !ahead.includes(t))].find(holds);
    if (hit) return hit.id;
    if (read.some((p) => /\b20\d\d\b/.test(p.clean) && bookingsOf([p], '').some((b) => b.data.date))) return 'new';
    return (ahead.find((t) => t.id === settings.lastTrip) || ahead[0])?.id || 'new';
  }

  // ------------------------------------------------------------ already on the trip?
  const within = (a, b) => { const [s, l] = a.length <= b.length ? [a, b] : [b, a]; return s.length > 0 && s.every((w) => l.includes(w)); };
  const days = (a, b) => a && b ? Math.abs(daysBetween(a, b)) : 5;
  // The entry for the same place, whatever its date and time. byAddress: same address under another name.
  function existing(t, sec, data, used = new Set()) {
    if (!t) return null;
    const w = todoWords(data.title), no = (x) => (/\b([A-Z]{2}|[A-Z]\d|\d[A-Z])\s?0*(\d{1,4})\b/.exec(x || '') || []).slice(1).join('');
    const low = (s) => String(s || '').trim().toLowerCase();
    const all = t.data[sec].filter((x) => !used.has(x.id) && x.type !== 'parking');
    const list = all.filter((x) => {
      if (data.conf && x.conf && x.conf.toUpperCase() === data.conf.toUpperCase()) return sec !== 'transport' || no(x.title) === no(data.title);
      if (sec === 'transport') return no(data.title) && no(x.title) === no(data.title) && days(x.date, data.date) <= 5;
      return (within(w, todoWords(x.title)) || (!w.length && low(x.title) && low(x.title) === low(data.title))) && !(data.conf && x.conf);          // two different references are two bookings
    });
    const near = (l) => [...l].sort((a, b) => days(a.date, data.date) - days(b.date, data.date))[0];
    if (list.length) return near(list);
    const addr = sec !== 'transport' && sec !== 'car' && near(all.filter((x) => Extract.sameAddress(x.place, data.place) === 'same' && !(data.conf && x.conf)));
    return addr ? { ...addr, byAddress: true } : null;
  }
  // Lines of the day plan that name the same place ("Dinner at Blue Anchor — not booked")
  const planLines = (t, sec, data) => { const w = todoWords(data.title); return t && w.length && ['food', 'activities'].includes(sec) ? t.data.itinerary.filter((x) => { const l = todoWords(x.text); return w.every((y) => l.includes(y)) || (l.length && l.every((y) => w.includes(y))); }) : []; };

  // Takes "not booked yet" and the like out of a text
  const NOT_BOOKED = /(?:(?:status|booking|reservation)\s*:\s*)?(?:⚠️?\s*)?(?:\b(?:not (?:yet )?(?:been )?(?:booked|reserved|confirmed)(?: yet)?|unbooked|to be (?:booked|reserved)|(?:still )?(?:needs?|have|has) to (?:be )?(?:booked?|reserved?)(?: a table)?|(?:still )?needs? (?:a )?(?:booking|reservation)|(?:booking|reservation) needed|no (?:booking|reservation)(?! (?:needed|required|necessary))(?: yet)?))\b/i;
  function unbook(s) {
    if (!s || !NOT_BOOKED.test(s)) return s || '';
    const g = new RegExp(NOT_BOOKED.source, 'gi');
    return s.split('\n').map((l) => {
      if (!NOT_BOOKED.test(l)) return l;
      return l.replace(new RegExp(`[([]\\s*${NOT_BOOKED.source}\\s*[)\\]]`, 'gi'), '').replace(g, '\u0001')
        .replace(/\s*[·,;|–—-]?\s*\u0001\s*(?=[·,;|–—.-]|$)/g, '').replace(/\u0001/g, '').replace(/^[\s·,;|–—.-]+/, '').replace(/\s{2,}/g, ' ').trim();
    }).filter((l, i, a) => l || a.length === 1).join('\n');
  }
  const keepsPlace = (old, data) => !!old?.place && Extract.sameAddress(old.place, data.place) === 'number';
  // The values to save: what the picture says, over what was there. Notes keep what was typed.
  function merged(old, data) {
    if (!old) return { ...data };
    const out = {};
    for (const k of new Set([...Object.keys(old), ...Object.keys(data)])) out[k] = data[k] || (['title', 'details', 'conf', 'place'].includes(k) ? unbook(old[k]) : old[k]);
    const kept = unbook(old.details), add = (data.details || '').split(' · ').filter((x) => x && !kept.toLowerCase().includes(x.toLowerCase()));
    if (keepsPlace(old, data)) out.place = old.place;                         // a misread house number must not replace a good one
    out.details = [kept, add.join(' · ')].filter(Boolean).join(kept.includes('\n') ? '\n' : ' · ');
    return out;
  }
  const DATA = [...MAIN, 'link', 'spot', 'phone', 'price', 'car', 'insurance', 'fuel', 'mileage', 'dropPlace', 'gate'];
  const changes = (old, data) => { const v = merged(old, data); return DATA.filter((k) => (v[k] || '') !== (old[k] || '')); };
  // Writes a booking over the planned entry it belongs to
  function apply(y, data, fileIds = []) {
    const v = merged(y, data);
    if ((v.place || '') !== (y.place || '') && y.locQ === '__manual') { delete y.locQ; delete y.loc; }   // a new address is looked up again
    for (const k of DATA) if (v[k] !== undefined) y[k] = v[k];
    if (data.type && !y.type) y.type = data.type;
    if (data.bring?.length) y.bring = [...new Set([...(y.bring || []), ...data.bring])];
    return attachTo(y, fileIds);   // a passport picture becomes a reminder, not an attachment
  }
  async function update(tripId, sec, id, data, fileIds) {
    let out = null;
    await updateTrip(tripId, (d) => { const y = d[sec].find((x) => x.id === id); if (y) out = structuredClone(apply(y, data, fileIds)); });
    return out;
  }
  // Asked when a new entry is typed for a place that is on the trip already → 'update', 'add' or '' (back to the form)
  function askTwin(old, sec, data) {
    return new Promise((ok) => {
      let ans = '';
      const v = merged(old, data), names = Object.fromEntries(fieldsOf(sec, old.type || data.type)), ch = changes(old, data).filter((k) => names[k]);
      const { form, close } = sheet({
        title: 'Already on the trip',
        body: `<div class="hint-card"><div class="small">${old.byAddress ? 'The same address is already on the trip:' : 'This is already on the trip:'}</div><div><b data-no-tr>${esc(old.title)}</b>${old.date ? ` · ${esc(fmtDay(old.date))} ${esc(old.time || '')}` : ''}</div></div>
          ${ch.length ? `<div class="hint-card">${ch.map((k) => `<div class="small" style="margin:4px 0"><span>${esc(names[k])}</span>: ${old[k] ? `<s class="muted" data-no-tr>${esc(show(k, old[k]))}</s> → ` : ''}<span data-no-tr>${esc(show(k, v[k]))}</span></div>`).join('')}</div>` : ''}
          <button type="button" class="btn ${old.byAddress ? '' : 'primary'} block" data-twin-a="update">Update it</button>
          <button type="button" class="btn ${old.byAddress ? 'primary' : ''} block" data-twin-a="add" style="margin-top:10px">Add a second one</button>`,
      });
      const bg = form.closest('.sheet-bg');
      form.addEventListener('click', (e) => { const b = e.target.closest('[data-twin-a]'); if (b) { ans = b.dataset.twinA; close(); } });
      const o = new MutationObserver(() => { if (!bg.isConnected) { o.disconnect(); ok(ans); } });
      o.observe($('#sheet-root'), { childList: true });
    });
  }
  // A house number the reader was unsure of, with the line it was read from
  const doubtOf = (read, b) => b.data.place && b.pics.flatMap((n) => read[n].doubts || []).find((d) => b.data.place.includes(`${d.pick} ${d.next.replace(/[^\p{L}\p{M}\d]+$/u, '')}`)) || null;
  const swapNumber = (place, d, n) => { const k = d.next.replace(/[^\p{L}\p{M}\d]+$/u, ''); return d.alts.reduce((s, a) => s.replace(`${a} ${k}`, `${n} ${k}`), place); };
  const doubtHTML = (d, place) => `<div class="pic-doubt"><div>${d.sure ? 'Read from this line:' : '⚠️ The house number was hard to read. Please check it:'}</div>${d.img ? `<img src="${d.img}" alt="">` : ''}${d.alts.length > 1 ? `<div class="chips">${d.alts.map((a) => `<button type="button" class="chip small ${swapNumber(place, d, a) === place ? 'on' : ''}" data-num="${a}" data-no-tr>${a}</button>`).join('')}</div>` : ''}</div>`;
  const show = (k, v) => !v ? '—' : /date/i.test(k) ? fmtDay(v, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) : v;

  // ------------------------------------------------------------ the confirm step
  // read: from scan(). Pictures with an id are in Documents already; the others are saved on confirming.
  function confirmSheet(tripId, read, { fixed = !!tripId, onDone, sec = '' } = {}) {
    let id = tripId || pickTrip(read), items = [];
    const w = wordsFor(read.map((p) => p.file));
    const all = trips().filter((t) => canEditTrip(t.id)), trip = () => id === 'new' ? null : getTrip(id);
    const aim = (b) => { b.match = existing(trip(), b.sec, { ...b.data, ...b.edit }, new Set(items.filter((x) => x !== b && x.update && x.match).map((x) => x.match.id))); b.doubt = doubtOf(read, b); b.update = !!b.match && !b.match.byAddress; b.plans = planLines(trip(), b.sec, { ...b.data, ...b.edit }); b.edit = b.edit || {}; };
    // a dinner show or a food tour can read as either: added in Food or in Activities, it stays there
    const either = ['food', 'activities'];
    const load = () => { items = bookingsOf(read, trip()?.data.start || '', sec); if (either.includes(sec)) items.forEach((b) => { if (either.includes(b.sec)) b.sec = sec; }); items.forEach(aim); };
    load();
    if (!items.length) return false;
    const urls = read.map((p) => URL.createObjectURL(p.file)), fresh = read.some((p) => !p.id);
    // chosen here; else as it was; else the one traveller whose name is on the ticket
    const whoFor = (b) => {
      if (b.who) return b.who;
      if (b.update && b.match?.who) return b.match.who;
      const text = b.pics.map((n) => read[n]?.text || '').join(' ').toLowerCase().split(/[^\p{L}]+/u);
      const on = goers(trip()).filter((p) => [p.name, p.full].some((n) => n && text.includes(n.trim().toLowerCase().split(/\s+/)[0])));
      return on.length === 1 ? [on[0].id] : [];
    };
    const typeOf = (b) => { const ty = SEC[b.sec].types; return (b.update && b.match?.type) || (ty ? (ty.some((x) => x[0] === b.data.type) ? b.data.type : b.sec === 'transport' ? 'other' : ty[0][0]) : undefined); };
    const card = (b, i) => {
      const old = b.update ? b.match : null, v = { ...merged(old, b.data), ...b.edit }, d = trip()?.data;
      const fields = fieldsOf(b.sec, typeOf(b)).filter(([k]) => MAIN.includes(k) || b.data[k]);
      const out = d?.start && v.date && (v.date < d.start || v.date > (d.end || d.start));
      return `<div class="pic-book">
        <div class="pic-top"><select data-psec="${i}" aria-label="Which section">${SECS.map((s) => `<option value="${s}" ${s === b.sec ? 'selected' : ''}>${SEC[s].icon} ${esc(SEC[s].label)}</option>`).join('')}</select>
          ${b.pics.map((n) => `<img src="${urls[n]}" alt="">`).join('')}</div>
        ${b.match ? `<div class="hint-card"><div class="small">${b.match.byAddress ? 'The same address is already on the trip:' : 'This is already on the trip:'}</div><div><b data-no-tr>${esc(b.match.title)}</b>${b.match.date ? ` · ${esc(fmtDay(b.match.date))} ${esc(b.match.time || '')}` : ''}</div>
          <div class="chips"><button type="button" class="chip small ${b.update ? 'on' : ''}" data-pmode="${i}" data-up="1">Update it</button><button type="button" class="chip small ${b.update ? '' : 'on'}" data-pmode="${i}">Add a second one</button></div></div>` : ''}
        <div class="group">${fields.map(([k, label, kind]) => {
          const type = ['date', 'time', 'url', 'tel'].includes(kind) ? `type="${kind}"` : '', name = `b${i}_${k}`;
          const was = old && (old[k] || '') !== (v[k] || '') ? `<div class="was">${old[k] ? `was: <s data-no-tr>${esc(show(k, old[k]))}</s>` : 'new'}</div>` : '';
          return (k === 'place' ? fld(label, `<textarea class="oneline" name="${name}" data-pk="${k}" data-pi="${i}" rows="1">${esc(v[k] || '')}</textarea>`, 'stack') : kind === 'textarea' ? fld(label, `<textarea name="${name}" data-pk="${k}" data-pi="${i}" rows="2">${esc(v[k] || '')}</textarea>`, 'stack') : fld(label, inp(name, v[k] || '', `${type} data-pk="${k}" data-pi="${i}"`), k === 'title' ? 'stack' : '')) + was
            + (k !== 'place' ? '' : keepsPlace(old, b.data) && b.edit.place === undefined ? `<div class="pic-doubt"><div>${w('Your address is kept: the picture only differs in the number. It reads:')}</div><div data-no-tr>${esc(b.data.place)}</div><div class="chips"><button type="button" class="chip small" data-useaddr="${i}">Use the picture’s address</button></div></div>` : b.doubt && v.place ? `<div data-dbt="${i}">${doubtHTML(b.doubt, v.place)}</div>` : '');
        }).join('')}</div>
        ${b.warnDay ? `<p class="hint" style="color:var(--orange)">⚠️ ${w('The picture')} says ${esc(b.warnDay)}, but this date is a ${esc(fmtDay(b.data.date, { weekday: 'long' }))}. Check the date.</p>` : ''}
        ${out ? '<p class="hint" style="color:var(--orange)">⚠️ This date is outside the trip.</p>' : ''}
        ${b.sec === 'transport' && goers(trip()).length > 1 ? `<div class="small muted" style="margin:10px 4px 4px">Who is it for?</div><div class="chips">${whoChips(trip(), whoFor(b), i)}</div>` : ''}
        ${b.plans.map((x) => `<label class="row" style="gap:10px;background:var(--card);border-radius:12px;margin-top:8px"><input type="checkbox" name="b${i}_plan_${esc(x.id)}" ${x.text.length <= 70 && (!b.match || NOT_BOOKED.test(x.text) || (b.match.date && x.date === b.match.date)) ? 'checked' : ''} style="width:22px;height:22px;flex:none"><div class="grow"><div class="small">Take the old plan off the itinerary:</div><div class="meta" data-no-tr>${esc([x.date && fmtDay(x.date), x.time, x.text].filter(Boolean).join(' · '))}</div></div></label>`).join('')}
      </div>`;
    };
    const label = () => items.length > 1 ? `Save ${items.length} bookings` : items[0].update ? 'Update it' : `Add to ${SEC[items[0].sec].label}`;
    sheet({
      title: w('From your picture'),
      saveLabel: 'Save',
      body: `${fixed ? '' : `<div class="group" style="margin-bottom:10px">${fld('Into', sel('ptrip', [...all.map((t) => [t.id, t.data.name]), ['new', 'A new trip']], id))}</div>`}
        <p class="hint" style="margin:0 4px 10px">Read on this device. Check it, then tap the blue button.</p><div data-pcards></div>
        <div class="pic-go"><button type="submit" class="btn primary block" data-pgo></button></div>
        ${fresh ? `${shareSwitch(true, w('Share the picture with trip members'), '')}<button type="button" class="btn block" data-pkeep style="margin-top:10px">${w('Only keep the picture, in Documents')}</button>` : `<p class="hint">${w('The picture is already in Documents. Cancel leaves it there and changes nothing else.')}</p>`}`,
      onOpen(form, close) {
        const paint = () => { $('[data-pcards]', form).innerHTML = items.map(card).join('') || '<div class="small muted">No booking details found.</div>'; $('[data-pgo]', form).textContent = items.length ? label() : 'Save'; $$('textarea.oneline', form).forEach(growBox); };
        paint(); form.addEventListener('pics-paint', paint);
        form.addEventListener('input', (e) => { const k = e.target.dataset.pk; if (k) items[+e.target.dataset.pi].edit[k] = e.target.value; });
        form.addEventListener('change', (e) => {
          if (e.target.name === 'ptrip') { id = e.target.value; load(); paint(); }
          if (e.target.dataset.psec != null) { const b = items[+e.target.dataset.psec], typed = b.edit; b.sec = e.target.value; b.edit = typed; aim(b); paint(); }
        });
        form.addEventListener('click', async (e) => {
          const m = e.target.closest('[data-pmode]');
          if (m) { const b = items[+m.dataset.pmode]; b.update = !!m.dataset.up; paint(); }
          const wh = e.target.closest('[data-who-n]');
          if (wh) { const b = items[+wh.dataset.whoN]; b.who = whoPick(trip(), whoFor(b), wh.dataset.who); paint(); }
          const num = e.target.closest('[data-num]'), ua = e.target.closest('[data-useaddr]');
          if (num) { const b = items[+num.closest('[data-dbt]').dataset.dbt]; b.edit.place = swapNumber(b.edit.place ?? b.data.place, b.doubt, num.dataset.num); paint(); }
          if (ua) { const b = items[+ua.dataset.useaddr]; b.edit.place = b.data.place; paint(); }
          if (e.target.closest('[data-pkeep]')) {
            e.target.disabled = true;
            try { const to = await target(items); await savePics(to, 'ticket', '', form.elements.shared.checked); close(); onDone?.(); location.hash = `#/trip/${to}/documents`; render(); toast('Picture kept in Documents', 3500); }
            catch (err) { e.target.disabled = false; toast('Could not save: ' + (err?.message || err), 6000); }
          }
        });
      },
      async onSave(v, form) {
        if (!items.length) { toast('Nothing to save yet'); return false; }
        const vals = items.map((b, i) => Object.fromEntries(Object.entries(v).filter(([k]) => k.startsWith(`b${i}_`) && !k.startsWith(`b${i}_plan_`)).map(([k, x]) => [k.slice(`b${i}_`.length), x.trim()])));
        if (vals.some((x) => !x.title && !x.from && !x.conf)) { toast('Add the name first'); return false; }
        // a name corrected here may turn out to be on the trip already: show the choice before saving
        let again = false;
        items.forEach((b) => { if (!b.match) { aim(b); again = again || !!b.match; } });
        if (again) { form.dispatchEvent(new Event('pics-paint')); toast('Already on the trip — update it, or add a second one?', 4000); return false; }
        const to = await target(vals.map((data) => ({ data })));
        // the pictures first: if anything fails later they are safe in Documents
        const kind = /boarding\s*pass/i.test(read.map((p) => p.text).join(' ')) ? 'boarding' : items.every((b) => fileType(b.sec) === 'ticket') ? 'ticket' : 'booking';
        await savePics(to, kind, items.length === 1 ? vals[0].title : '', form.elements.shared ? form.elements.shared.checked : true, (i) => namesOf(items.map((b, n) => ({ sec: b.sec, title: vals[n].title || '', on: b.pics.includes(i) })).filter((m) => m.on)));
        const saved = [];
        await updateTrip(to, (d) => items.forEach((b, i) => {
          const files = b.pics.map((n) => read[n].id).filter(Boolean), y = b.update && d[b.sec].find((x) => x.id === b.match.id);
          let it;
          if (y) {
            if (vals[i].place !== undefined && vals[i].place !== (y.place || '') && y.locQ === '__manual') { delete y.locQ; delete y.loc; }   // a new address is looked up again
            it = Object.assign(y, vals[i]);
          } else { it = { title: '', date: '', time: '', endDate: '', endTime: '', place: '', conf: '', link: '', details: '', ...b.data, ...vals[i], id: uid() }; it.type = typeOf(b); d[b.sec].push(it); }
          if (b.sec === 'transport' && id === to && goers(trip()).length > 1 && (b.who || whoFor(b).length)) it.who = whoFor(b);
          attachTo(it, files);
          const off = new Set(Object.keys(v).filter((k) => k.startsWith(`b${i}_plan_`)).map((k) => k.slice(`b${i}_plan_`.length)));
          if (off.size) d.itinerary = d.itinerary.filter((x) => !off.has(x.id));
          saved.push({ sec: b.sec, updated: !!y, ...structuredClone(it) });
        }));
        onDone?.();
        location.hash = `#/trip/${to}/${saved[0].sec}`; render();
        told(to, saved);
        offerTodoTicks(to, saved);
        for (const s of saved) Places.autoLocate(to, s.sec, s.id);
      },
    });
    async function target(list) {
      if (id !== 'new') return id;
      const ds = list.flatMap((b) => [b.data.date, b.data.endDate]).filter(Boolean).sort();
      const n = newTrip({ name: 'New trip', start: ds[0] || '', end: ds[ds.length - 1] || '' }); await saveDoc(n); return id = n.id;
    }
    async function savePics(to, docType, title, shared, titleOf = () => title) {
      for (const [i, p] of read.entries()) {
        if (p.id) {   // in Documents already: give it the booking's name if it has none
          const f = store.docs.get(p.id);
          if (f && !f.deleted && !f.data.title && titleOf(i) && isMineDoc(f)) await saveDoc({ ...f, data: { ...f.data, title: titleOf(i) } });
        } else p.id = (await Docs.saveFiles(to, [p.file], { docType, shared, title: titleOf(i) }))[0] || '';
      }
    }
    return true;
  }
  // "Saved in Food · Open"
  function told(tripId, saved) {
    const secs = [...new Set(saved.map((s) => SEC[s.sec].label))], one = saved[0];
    toast.link(`${saved.every((s) => s.updated) ? 'Updated in' : 'Saved in'} ${secs.join(', ')}`, 'Open', () => openEntry(getTrip(tripId), one.sec, one.id));
  }

  // A picture that cannot be read as a booking of its own (an airline app showing airports as cut-off names)
  // may still name bookings already on the trip: their reference, or a flight number. It is attached to them.
  function known(tripId, read) {
    const d = getTrip(tripId)?.data; if (!d) return [];
    // letters and digits a photo's scan mixes up (XS49F0 for XS49FO, M845 for MS45) count as the same
    const fold = (t) => t.toUpperCase().replace(/[0Q]/g, 'O').replace(/[1L|]/g, 'I').replace(/[5S8B]/g, 'S').replace(/2/g, 'Z');
    const raw = read.map((p) => p.text || '').join('\n'), text = fold(raw), tight = fold(raw.replace(/[^A-Za-z0-9\n]/g, ''));
    const word = (w) => { w = fold(w); return new RegExp(`(^|[^A-Z0-9])${w}([^A-Z0-9]|$)`).test(text) || w.length >= 6 && tight.includes(w); };
    // a flight number as printed; folded (MS45 / MS48 / M845 look alike) it is only a hint
    const exact = (w) => new RegExp(`(^|[^A-Z0-9])${w.replace(/^(..)0*(\d)/, '$1\\s?0*$2')}([^A-Z0-9]|$)`).test(raw.toUpperCase());   // EK385 = EK0385
    // the airline's flight numbers the picture prints: a ticket that names others (an old EK375 for a changed EK385)
    // is not this flight's, even with the same reference on the same day
    const printed = (code) => new Set([...raw.toUpperCase().matchAll(new RegExp(`(?:^|[^A-Z0-9])${code}\\s?0*(\\d{1,4})(?![0-9])`, 'g'))].map((m) => +m[1]));
    const otherFlight = (no) => { const m = /^([A-Z0-9]{2})(\d{1,4})$/.exec(no || ''); if (!m) return false; const p = printed(m[1]); return p.size > 0 && !p.has(+m[2]); };
    // airline apps print the month above the day: "DEC" / "25 2026"
    const stacked = raw.replace(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b[^\n]*\n[^\d\n]*?(\d{1,2})\s+(20\d\d)\b/gi, '\n$2 $1 $3 ');
    const days = new Set(Parse.dates(stacked).map((x) => x.iso.slice(5)));
    // the flight's day, or the day before (the second leg of a connection: CAI → IST → HKG)
    const onDay = (x) => !!x.date && (days.has(x.date.slice(5)) || days.has(addDays(x.date, -1).slice(5)));
    const refOf = (x) => (x.conf || '').trim().toUpperCase();
    const out = [];
    for (const sec of SECS) for (const x of d[sec] || []) {
      const ref = refOf(x), no = sec === 'transport' && /^([A-Z0-9]{2}\s?\d{1,4})\b/.exec((x.title || '').toUpperCase())?.[1].replace(/\s/, '');
      if (otherFlight(no)) continue;
      const codes = sec === 'transport' ? [x.from, x.to].map((v) => /\(([A-Z]{3})\)/.exec(v || '')?.[1]).filter(Boolean) : [];
      const byRef = ref.length >= 5 && /^[A-Z0-9-]+$/.test(ref) && word(ref);
      // sure: its exact flight number, its two airports on its day, its reference on its day,
      // or a flight number blurred by the scan together with its reference or day
      const sure = (no && exact(no)) || (no && word(no) && (byRef || onDay(x))) || (codes.length === 2 && codes.every((c) => word(c)) && onDay(x)) || (byRef && onDay(x));
      if (byRef || sure) out.push({ sec, id: x.id, title: x.title, updated: true, sure: !!sure, ref });
    }
    // the same booking's other flight on a day the picture shows, when the scan lost its number and reference
    const refs = new Set(out.map((m) => m.ref).filter((r) => r.length >= 5));
    for (const x of d.transport || []) if (!out.some((m) => m.id === x.id) && refs.has(refOf(x)) && onDay(x) && !otherFlight(/^([A-Z0-9]{2}\s?\d{1,4})\b/.exec((x.title || '').toUpperCase())?.[1].replace(/\s/, ''))) out.push({ sec: 'transport', id: x.id, title: x.title, updated: true, sure: true });
    // a reference shared by a whole e-ticket only counts for the flights the picture shows
    const sure = out.filter((m) => m.sure);
    return sure.length ? sure : out;
  }
  // a picture is named after what it shows, so the chip under the booking says "EK924 + EK376", not "IMG_6057.jpeg"
  const namesOf = (ms) => ms.length === 1 ? ms[0].title : ms.every((m) => m.sec === 'transport' && /^\S+\d/.test(m.title)) ? ms.map((m) => m.title.split(' ')[0]).join(' + ') : '';
  async function linkKnown(tripId, read, docType = 'booking') {
    const found = known(tripId, read); if (!found.length) return false;
    // each picture goes on the bookings it shows itself (two e-ticket pages: outbound and return); one that
    // shows none of them alone goes on all of them
    const own = read.map((p) => { const k = read.length > 1 ? known(tripId, [p]) : found; return k.length ? k : found; });
    for (const [i, p] of read.entries()) {
      if (!p.id) { p.id = (await Docs.saveFiles(tripId, [p.file], { docType, shared: true, title: namesOf(own[i]) }))[0] || ''; continue; }
      const f = store.docs.get(p.id), title = namesOf(own[i]);
      if (f && !f.deleted && !f.data.title && title) await saveDoc({ ...f, data: { ...f.data, title } }, true);
    }
    await updateTrip(tripId, (d) => read.forEach((p, i) => { if (p.id) own[i].forEach((m) => { const y = d[m.sec].find((x) => x.id === m.id); if (y) attachTo(y, [p.id]); }); }));
    render();
    const w = wordsFor(read.map((p) => p.file));
    toast.link(`${w('The picture')} is attached to ${found.map((m) => m.title).join(', ')}`, 'Open', () => openEntry(getTrip(tripId), found[0].sec, found[0].id));
    return true;
  }

  // ------------------------------------------------------------ the ways in
  async function copies(files) {
    const out = [];
    for (const f of [...files].filter(isPic)) { try { out.push({ file: await Docs.ownCopy(f) }); } catch (err) { toast(Docs.readProblem(f, err), 7000); } }
    return out;
  }
  // From a booking section: "Add from a picture"
  async function fromSection(tripId, sec, files) {
    const pics = await copies(files); if (!pics.length) return;
    const { read, error } = await scan(pics);
    if (confirmSheet(tripId, read, { sec })) return;
    if (read.some((p) => Extract.personal(p.text))) return toast('This looks like a passport or ID, so it was not used. Add it under Documents.', 6000);
    if (await linkKnown(tripId, read, fileType(sec))) return;   // a booking already on the trip
    // not understood: the picture is still kept, on a form to fill in by hand
    const fileIds = await Docs.saveFiles(tripId, read.map((p) => p.file), { docType: fileType(sec), shared: true });
    itemForm(tripId, sec, null, { fileIds });
    const w = wordsFor(pics.map((p) => p.file));
    toast(error ? `${w('The picture')} is kept, but could not be read: ${error.message || error}` : w('The picture is attached, but I could not make out the booking. Please type the details.'), 7000);
  }
  // From Documents: the picture is saved there already
  async function fromDocuments(tripId, ids, files) {
    const pics = ids.map((id, i) => ({ id, file: files[i] })).filter((p) => p.id && isPic(p.file)); if (!pics.length) return;
    const { read, error } = await scan(pics);
    if (!getTrip(tripId) || confirmSheet(tripId, read) || await linkKnown(tripId, read)) return;
    const w = wordsFor(pics.map((p) => p.file));
    toast(error ? `${w('The picture')} stays in Documents, but could not be read: ${error.message || error}` : w('No booking details found in it. The picture stays in Documents.'), 5000);
  }
  // From Import, where no trip may be open. false = nothing found
  async function fromImport(tripId, pics, onDone, say, onlyBookings = false) {
    const { read, error } = await scan(pics.map((file) => ({ file })), say);
    if (error && read.every((p) => !p.text)) throw error;
    // asked only for the text: the confirm step is for a page that is one booking, not for a trip note or a list
    if (onlyBookings && !read.every((p) => { const r = Extract.run(p.clean); return r.items.length === 1 && Extract.bookings(p.clean, '').length === 1; })) return false;
    if (confirmSheet(tripId, read, { fixed: !!tripId, onDone })) return true;
    if (!onlyBookings && tripId && await linkKnown(tripId, read, /boarding\s*pass/i.test(read.map((p) => p.text).join(' ')) ? 'boarding' : 'ticket')) { onDone?.(); return true; }
    return false;
  }
  // From an open booking form: fill it in, showing what changed
  async function fillForm(form, tripId, sec, item, ids) {
    const pics = [];
    for (const id of ids) { const f = store.docs.get(id), b = f && READABLE.includes(f.data.docType) && isPic(f.data) && await DB.get('blobs', id); if (b?.blob?.size) pics.push({ id, file: b.blob }); }
    if (!pics.length) return false;
    const { read, error } = await scan(pics);
    const list = bookingsOf(read, getTrip(tripId)?.data.start || '', sec), b = list.find((x) => x.sec === sec);
    if (!form.isConnected) { confirmSheet(tripId, read); return false; }     // saved or closed meanwhile
    const box = $('[data-pic-note]', form);
    const w = wordsFor(pics.map((p) => p.file));
    if (!list.length) { toast(error ? `${w('The picture')} is attached, but could not be read: ${error.message || error}` : w('The picture is attached. No booking details found in it.'), 5000); return false; }
    const match = !item && b && existing(getTrip(tripId), sec, b.data);
    if (!b || match || list.length > 1) {    // another kind of booking, several, or one that is already there
      const top = form.closest('.sheet-bg');
      box.innerHTML = `<div class="hint-card"><div class="small">${match ? `<b data-no-tr>${esc(match.title)}</b> is already on this trip.` : list.length > 1 ? `${w('The picture')} holds ${list.length} bookings.` : `${w('The picture')} looks like a booking for ${esc(SEC[list[0].sec].label)}.`}</div><button type="button" class="btn small" data-pic-go style="margin:8px 0">${match ? 'Update that one' : 'Show it'}</button></div>`;
      $('[data-pic-go]', box).addEventListener('click', () => { $('[data-s=cancel]', top).click(); confirmSheet(tripId, read); });
      box.scrollIntoView({ block: 'center', behavior: 'smooth' });
      if (!b || list.length > 1 || match) return false;
    }
    const before = {}, names = Object.fromEntries(fieldsOf(sec, form.elements.type?.value));
    for (const k of Object.keys(names)) if (form.elements[k]) before[k] = form.elements[k].value;
    const v = merged(before, b.data), dbt = doubtOf(read, b), ch = Object.keys(before).filter((k) => (v[k] || '') !== before[k]);
    ch.forEach((k) => { form.elements[k].value = v[k] || ''; });
    box.innerHTML = `<div class="hint-card"><div class="small"><b>${w('Filled in from the picture.')}</b> Check it, then tap Save.</div>${ch.map((k) => `<div class="small"><span>${esc(names[k])}</span>: ${before[k] ? `<s class="muted" data-no-tr>${esc(show(k, before[k]))}</s> → ` : ''}<span data-no-tr>${esc(show(k, v[k]))}</span></div>`).join('')}${keepsPlace(before, b.data) ? `<div class="pic-doubt"><div>${w('Your address is kept: the picture only differs in the number. It reads:')}</div><div data-no-tr>${esc(b.data.place)}</div></div>` : dbt ? `<div data-dbt>${doubtHTML(dbt, v.place)}</div>` : ''}${ch.length ? '<button type="button" class="btn small" data-pic-undo style="margin:8px 0">Undo</button>' : ''}</div>`;
    box.onclick = (e) => { const n = e.target.closest('[data-num]'); if (!n) return; form.elements.place.value = swapNumber(form.elements.place.value, dbt, n.dataset.num); $('[data-dbt]', box).innerHTML = doubtHTML(dbt, form.elements.place.value); };
    $('[data-pic-undo]', box)?.addEventListener('click', () => { ch.forEach((k) => { form.elements[k].value = before[k]; }); box.innerHTML = ''; });
    box.scrollIntoView({ block: 'center', behavior: 'smooth' });
    return true;
  }

  // The button at the top of a booking section: pick the picture, check what was read, done
  function addSheet(tripId, sec) {
    sheet({
      title: ADD[sec],
      body: `${pickButtons()}
        <textarea class="paste-box" data-paste rows="2" aria-label="Paste a PDF or picture here" placeholder="…or touch and hold here, then tap Paste"></textarea>
        <p class="hint">The details are filled in for you to check, and the picture or PDF is kept in Documents and attached to the booking by itself.</p>`,
      onOpen(form, close) {
        const go = (fs) => {
          fs = [...fs].filter(isPic);
          if (!fs.length) return toast('Choose a photo or PDF first');
          close(); fromSection(tripId, sec, fs).catch((err) => toast('Could not save: ' + (err?.message || err), 6000));
        };
        const box = $('[data-paste]', form);
        box.addEventListener('paste', (e) => {
          e.preventDefault(); e.stopPropagation();
          let fs = [...(e.clipboardData?.files || [])];
          if (!fs.length) fs = Clean.pastedPictures(e.clipboardData?.getData('text/plain') || '')?.pictures || [];
          go(fs);
        });
        wirePick(form, { onFiles: go, pasteBox: box });
      },
    });
  }
  return { READABLE, ADD, known, found, fromDocuments, fromImport, fromSection, addSheet, fillForm, told, unbook, existing, pickTrip, merged, changes, apply, update, askTwin };
})();
