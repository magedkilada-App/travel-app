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
  const isPic = (f) => /^image\//.test(f?.type || '');

  // ------------------------------------------------------------ reading
  // → [{ file, id, clean, text }]; what could not be read has empty text
  async function scan(pics, say = (m) => toast(m, 90000)) {
    const out = []; let error = null;
    for (const [n, p] of pics.entries()) {
      say(`📷 Reading the picture${pics.length > 1 ? ` (${n + 1} of ${pics.length})` : ''}… The first time takes a little longer.`);
      try { out.push({ ...p, ...(await Ocr.scan(p.file)) }); } catch (e) { error = e; out.push({ ...p, clean: '', text: '' }); }
    }
    toast.hide();
    return { read: out, error };
  }
  const found = (p, start) => { const a = Extract.bookings(p.clean, start); return a.length ? a : Extract.bookings(p.text, start); };
  function bookingsOf(read, start) {
    const out = [];
    read.forEach((p, i) => found(p, start).forEach((b) => {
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
  function existing(t, sec, data) {
    if (!t) return null;
    const w = todoWords(data.title), no = (x) => (/\b([A-Z]{2}|[A-Z]\d|\d[A-Z])\s?0*(\d{1,4})\b/.exec(x || '') || []).slice(1).join('');
    const list = t.data[sec].filter((x) => {
      if (data.conf && x.conf && x.conf.toUpperCase() === data.conf.toUpperCase()) return sec !== 'transport' || no(x.title) === no(data.title);
      if (sec === 'transport') return no(data.title) && no(x.title) === no(data.title) && days(x.date, data.date) <= 5;
      return within(w, todoWords(x.title)) && !(data.conf && x.conf);          // two different references are two bookings
    });
    return list.sort((a, b) => days(a.date, data.date) - days(b.date, data.date))[0] || null;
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
  // The values to save: what the picture says, over what was there. Notes keep what was typed.
  function merged(old, data) {
    if (!old) return { ...data };
    const out = {};
    for (const k of new Set([...Object.keys(old), ...Object.keys(data)])) out[k] = data[k] || (['title', 'details', 'conf', 'place'].includes(k) ? unbook(old[k]) : old[k]);
    const kept = unbook(old.details), add = (data.details || '').split(' · ').filter((x) => x && !kept.toLowerCase().includes(x.toLowerCase()));
    out.details = [kept, add.join(' · ')].filter(Boolean).join(kept.includes('\n') ? '\n' : ' · ');
    return out;
  }
  const show = (k, v) => !v ? '—' : /date/i.test(k) ? fmtDay(v, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) : v;

  // ------------------------------------------------------------ the confirm step
  // read: from scan(). Pictures with an id are in Documents already; the others are saved on confirming.
  function confirmSheet(tripId, read, { fixed = !!tripId, onDone } = {}) {
    let id = tripId || pickTrip(read), items = [];
    const all = trips().filter((t) => canEditTrip(t.id)), trip = () => id === 'new' ? null : getTrip(id);
    const aim = (b) => { b.match = existing(trip(), b.sec, b.data); b.update = !!b.match; b.plans = planLines(trip(), b.sec, b.data); b.edit = {}; };
    const load = () => { items = bookingsOf(read, trip()?.data.start || ''); items.forEach(aim); };
    load();
    if (!items.length) return false;
    const urls = read.map((p) => URL.createObjectURL(p.file)), fresh = read.some((p) => !p.id);
    const typeOf = (b) => { const ty = SEC[b.sec].types; return (b.update && b.match?.type) || (ty ? (ty.some((x) => x[0] === b.data.type) ? b.data.type : b.sec === 'transport' ? 'other' : ty[0][0]) : undefined); };
    const card = (b, i) => {
      const old = b.update ? b.match : null, v = { ...merged(old, b.data), ...b.edit }, d = trip()?.data;
      const fields = fieldsOf(b.sec, typeOf(b)).filter(([k]) => MAIN.includes(k) || b.data[k]);
      const out = d?.start && v.date && (v.date < d.start || v.date > (d.end || d.start));
      return `<div class="pic-book">
        <div class="pic-top"><select data-psec="${i}" aria-label="Which section">${SECS.map((s) => `<option value="${s}" ${s === b.sec ? 'selected' : ''}>${SEC[s].icon} ${esc(SEC[s].label)}</option>`).join('')}</select>
          ${b.pics.map((n) => `<img src="${urls[n]}" alt="">`).join('')}</div>
        ${b.match ? `<div class="hint-card"><div class="small">This is already on the trip:</div><div><b data-no-tr>${esc(b.match.title)}</b>${b.match.date ? ` · ${esc(fmtDay(b.match.date))} ${esc(b.match.time || '')}` : ''}</div>
          <div class="chips"><button type="button" class="chip small ${b.update ? 'on' : ''}" data-pmode="${i}" data-up="1">Update it</button><button type="button" class="chip small ${b.update ? '' : 'on'}" data-pmode="${i}">Add a second one</button></div></div>` : ''}
        <div class="group">${fields.map(([k, label, kind]) => {
          const type = ['date', 'time', 'url', 'tel'].includes(kind) ? `type="${kind}"` : '', name = `b${i}_${k}`;
          const was = old && (old[k] || '') !== (v[k] || '') ? `<div class="was">${old[k] ? `was: <s data-no-tr>${esc(show(k, old[k]))}</s>` : 'new'}</div>` : '';
          return (k === 'place' ? fld(label, `<textarea class="oneline" name="${name}" data-pk="${k}" data-pi="${i}" rows="1">${esc(v[k] || '')}</textarea>`, 'stack') : kind === 'textarea' ? fld(label, `<textarea name="${name}" data-pk="${k}" data-pi="${i}" rows="2">${esc(v[k] || '')}</textarea>`, 'stack') : fld(label, inp(name, v[k] || '', `${type} data-pk="${k}" data-pi="${i}"`), k === 'title' ? 'stack' : '')) + was;
        }).join('')}</div>
        ${b.warnDay ? `<p class="hint" style="color:var(--orange)">⚠️ The picture says ${esc(b.warnDay)}, but this date is a ${esc(fmtDay(b.data.date, { weekday: 'long' }))}. Check the date.</p>` : ''}
        ${out ? '<p class="hint" style="color:var(--orange)">⚠️ This date is outside the trip.</p>' : ''}
        ${b.plans.map((x) => `<label class="row" style="gap:10px;background:var(--card);border-radius:12px;margin-top:8px"><input type="checkbox" name="b${i}_plan_${esc(x.id)}" ${x.text.length <= 70 && (!b.match || NOT_BOOKED.test(x.text) || (b.match.date && x.date === b.match.date)) ? 'checked' : ''} style="width:22px;height:22px;flex:none"><div class="grow"><div class="small">Take the old plan off the itinerary:</div><div class="meta" data-no-tr>${esc([x.date && fmtDay(x.date), x.time, x.text].filter(Boolean).join(' · '))}</div></div></label>`).join('')}
      </div>`;
    };
    const label = () => items.length > 1 ? `Save ${items.length} bookings` : items[0].update ? 'Update it' : `Add to ${SEC[items[0].sec].label}`;
    sheet({
      title: 'From your picture',
      saveLabel: 'Save',
      body: `${fixed ? '' : `<div class="group" style="margin-bottom:10px">${fld('Into', sel('ptrip', [...all.map((t) => [t.id, t.data.name]), ['new', 'A new trip']], id))}</div>`}
        <p class="hint" style="margin:0 4px 10px">Read on this device. Check it, then tap the blue button.</p><div data-pcards></div>
        <div class="pic-go"><button type="submit" class="btn primary block" data-pgo></button></div>
        ${fresh ? `${shareSwitch(true, 'Share the picture with trip members', '')}<button type="button" class="btn block" data-pkeep style="margin-top:10px">Only keep the picture, in Documents</button>` : '<p class="hint">The picture is already in Documents. Cancel leaves it there and changes nothing else.</p>'}`,
      onOpen(form, close) {
        const paint = () => { $('[data-pcards]', form).innerHTML = items.map(card).join('') || '<div class="small muted">No booking details found.</div>'; $('[data-pgo]', form).textContent = items.length ? label() : 'Save'; $$('textarea.oneline', form).forEach(growBox); };
        paint();
        form.addEventListener('input', (e) => { const k = e.target.dataset.pk; if (k) items[+e.target.dataset.pi].edit[k] = e.target.value; });
        form.addEventListener('change', (e) => {
          if (e.target.name === 'ptrip') { id = e.target.value; load(); paint(); }
          if (e.target.dataset.psec != null) { const b = items[+e.target.dataset.psec], typed = b.edit; b.sec = e.target.value; aim(b); b.edit = typed; paint(); }
        });
        form.addEventListener('click', async (e) => {
          const m = e.target.closest('[data-pmode]');
          if (m) { const b = items[+m.dataset.pmode]; b.update = !!m.dataset.up; paint(); }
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
        const to = await target(vals.map((data) => ({ data })));
        // the pictures first: if anything fails later they are safe in Documents
        const kind = /boarding\s*pass/i.test(read.map((p) => p.text).join(' ')) ? 'boarding' : items.every((b) => b.sec === 'transport') ? 'ticket' : 'booking';
        await savePics(to, kind, items.length === 1 ? vals[0].title : '', form.elements.shared ? form.elements.shared.checked : true, (i) => vals[items.findIndex((b) => b.pics.includes(i))]?.title || '');
        const saved = [];
        await updateTrip(to, (d) => items.forEach((b, i) => {
          const files = b.pics.map((n) => read[n].id).filter(Boolean), y = b.update && d[b.sec].find((x) => x.id === b.match.id);
          let it;
          if (y) {
            if (vals[i].place !== undefined && vals[i].place !== (y.place || '') && y.locQ === '__manual') { delete y.locQ; delete y.loc; }   // a new address is looked up again
            it = Object.assign(y, vals[i]);
          } else { it = { title: '', date: '', time: '', endDate: '', endTime: '', place: '', conf: '', link: '', details: '', ...b.data, ...vals[i], id: uid() }; it.type = typeOf(b); d[b.sec].push(it); }
          it.fileIds = [...new Set([...(it.fileIds || []), ...files])];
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
    if (confirmSheet(tripId, read)) return;
    if (read.some((p) => Extract.personal(p.text))) return toast('This looks like a passport or ID, so it was not used. Add it under Documents.', 6000);
    // not understood: the picture is still kept, on a form to fill in by hand
    const fileIds = await Docs.saveFiles(tripId, read.map((p) => p.file), { docType: sec === 'transport' ? 'ticket' : 'booking', shared: true });
    itemForm(tripId, sec, null, { fileIds });
    toast(error ? `The picture is kept, but could not be read: ${error.message || error}` : 'The picture is attached, but I could not make out the booking. Please type the details.', 7000);
  }
  // From Documents: the picture is saved there already
  async function fromDocuments(tripId, ids, files) {
    const pics = ids.map((id, i) => ({ id, file: files[i] })).filter((p) => p.id && isPic(p.file)); if (!pics.length) return;
    const { read, error } = await scan(pics);
    if (!getTrip(tripId) || confirmSheet(tripId, read)) return;
    toast(error ? `The picture stays in Documents, but could not be read: ${error.message || error}` : 'No booking details found in it. The picture stays in Documents.', 5000);
  }
  // From Import, where no trip may be open. false = nothing found
  async function fromImport(tripId, pics, onDone, say) {
    const { read, error } = await scan(pics.map((file) => ({ file })), say);
    if (error && read.every((p) => !p.text)) throw error;
    return confirmSheet(tripId, read, { fixed: !!tripId, onDone });
  }
  // From an open booking form: fill it in, showing what changed
  async function fillForm(form, tripId, sec, item, ids) {
    const pics = [];
    for (const id of ids) { const f = store.docs.get(id), b = f && READABLE.includes(f.data.docType) && isPic(f.data) && await DB.get('blobs', id); if (b?.blob?.size) pics.push({ id, file: b.blob }); }
    if (!pics.length) return false;
    const { read, error } = await scan(pics);
    const list = bookingsOf(read, getTrip(tripId)?.data.start || ''), b = list.find((x) => x.sec === sec);
    if (!form.isConnected) { confirmSheet(tripId, read); return false; }     // saved or closed meanwhile
    const box = $('[data-pic-note]', form);
    if (!list.length) { toast(error ? `The picture is attached, but could not be read: ${error.message || error}` : 'The picture is attached. No booking details found in it.', 5000); return false; }
    const match = !item && b && existing(getTrip(tripId), sec, b.data);
    if (!b || match || list.length > 1) {    // another kind of booking, several, or one that is already there
      const top = form.closest('.sheet-bg');
      box.innerHTML = `<div class="hint-card"><div class="small">${match ? `<b data-no-tr>${esc(match.title)}</b> is already on this trip.` : list.length > 1 ? `The picture holds ${list.length} bookings.` : `The picture looks like a booking for ${esc(SEC[list[0].sec].label)}.`}</div><button type="button" class="btn small" data-pic-go style="margin:8px 0">${match ? 'Update that one' : 'Show it'}</button></div>`;
      $('[data-pic-go]', box).addEventListener('click', () => { $('[data-s=cancel]', top).click(); confirmSheet(tripId, read); });
      box.scrollIntoView({ block: 'center', behavior: 'smooth' });
      if (!b || list.length > 1 || match) return false;
    }
    const before = {}, names = Object.fromEntries(fieldsOf(sec, form.elements.type?.value));
    for (const k of Object.keys(names)) if (form.elements[k]) before[k] = form.elements[k].value;
    const v = merged(before, b.data), ch = Object.keys(before).filter((k) => (v[k] || '') !== before[k]);
    ch.forEach((k) => { form.elements[k].value = v[k] || ''; });
    box.innerHTML = `<div class="hint-card"><div class="small"><b>Filled in from the picture.</b> Check it, then tap Save.</div>${ch.map((k) => `<div class="small"><span>${esc(names[k])}</span>: ${before[k] ? `<s class="muted" data-no-tr>${esc(show(k, before[k]))}</s> → ` : ''}<span data-no-tr>${esc(show(k, v[k]))}</span></div>`).join('')}${ch.length ? '<button type="button" class="btn small" data-pic-undo style="margin:8px 0">Undo</button>' : ''}</div>`;
    $('[data-pic-undo]', box)?.addEventListener('click', () => { ch.forEach((k) => { form.elements[k].value = before[k]; }); box.innerHTML = ''; });
    box.scrollIntoView({ block: 'center', behavior: 'smooth' });
    return true;
  }

  document.addEventListener('change', (e) => {
    const i = e.target.closest?.('[data-pic-sec]'); if (!i) return;
    const files = [...i.files]; i.value = '';
    if (files.length) fromSection(i.dataset.id, i.dataset.picSec, files).catch((err) => toast('Could not save: ' + (err?.message || err), 6000));
  });
  return { READABLE, fromDocuments, fromImport, fromSection, fillForm, told, unbook, existing, pickTrip };
})();
