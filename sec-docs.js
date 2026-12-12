/* Documents (tickets, passports…, with a per-traveller checklist) and Health & insurance.
   Privacy: passports, IDs, visas and personal health details are PRIVATE by default — stored with
   visibility 'private', which the database and the file bucket only release to the person who added
   them. Each item has its own "share with trip members" switch. */
'use strict';
const Docs = (() => {
  const TYPES = [['ticket', '🎫', 'Ticket'], ['boarding', '🛫', 'Boarding pass'], ['booking', '🏨', 'Booking'], ['passport', '🛂', 'Passport'], ['id', '🪪', 'ID card'],
    ['visa', '📑', 'Visa'], ['insurance', '🛡', 'Insurance'], ['health', '💊', 'Prescription / health'], ['other', '📎', 'Other']];
  const PRIVATE_TYPES = ['passport', 'id', 'visa', 'health'];
  const typeOf = (k) => TYPES.find((x) => x[0] === k) || TYPES[TYPES.length - 1];
  const urlCache = new Map();
  const blobURL = (id, blob) => { if (!urlCache.has(id)) urlCache.set(id, URL.createObjectURL(blob)); return urlCache.get(id); };
  const nameOf = (tripId, id) => memberName(Sync.membersOf(tripId).find((m) => m.user_id === id));
  const lockNote = (d) => isPrivate(d)
    ? (isMineDoc(d) ? (d.for_user ? `🔒 You and ${nameOf(d.data.tripId, d.for_user)}` : '🔒 Only you')
      : forMe(d) ? `🔒 Yours · added by ${nameOf(d.data.tripId, d.user_id) || 'someone on the trip'}` : '🔒 Private')
    : isShared(d.data.tripId) ? '👥 Trip members' : '';
  const privateHint = (d) => d.for_user ? `🔒 Private: only you and ${nameOf(d.data.tripId, d.for_user)} can open it — it is filed under their name. Only you can change or delete it.`
    : '🔒 Private: only you can open it. If it belongs to someone on the trip, put their name under Traveller and they can open it too.';

  // ------------------------------------------------------------ saving files
  // Phone photos are 3–6 MB; the free Supabase plan has 1 GB. Big photos are scaled down to a size that
  // still reads sharply full-screen. Tickets and boarding passes keep more pixels and a higher JPEG quality
  // so their barcode / QR stays scannable. Small files, PDFs and wallet passes are kept exactly as they are.
  const PASS_TYPES = ['boarding', 'ticket'];
  async function compress(f, docType) {
    if (!/^image\/(jpeg|jpg|png|heic|heif|webp)$/i.test(f.type || '') || f.size < 1.2 * 1024 * 1024) return f;
    const pass = PASS_TYPES.includes(docType);
    try {
      const bmp = await createImageBitmap(f);
      const s = Math.min(1, (pass ? 3000 : 2400) / Math.max(bmp.width, bmp.height));
      const c = document.createElement('canvas');
      c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
      g.imageSmoothingQuality = 'high'; g.drawImage(bmp, 0, 0, c.width, c.height); bmp.close?.();
      const blob = await new Promise((ok) => c.toBlob(ok, 'image/jpeg', pass ? 0.92 : 0.85));
      if (!blob || blob.size >= f.size) return f;
      return new File([blob], (f.name || 'photo').replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' });
    } catch { return f; }   // a format this browser cannot draw: keep the original
  }
  // Is this picture a passport photo page? Read on this device (the picture never leaves it): its machine-readable
  // code lines or the word PASSPORT. Used before a picture is SHARED with the trip, so a passport photo saved as
  // "other" or "booking", or pasted into a note, stays private. Unsure (offline, slow) = false: saved as chosen.
  // (tickets and bookings often print "Passport no." on them: for those, only the code lines count)
  async function looksLikePassport(f, docType) {
    const pdf = Pdf.isPdf(f);
    if (!pdf && !/^image\//.test(f.type || '')) return false;
    try {
      const slow = (p) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error('slow')), 30000))]);
      // filed as a ticket or booking and plainly one: no need for the slow search for a passport's code lines
      const filed = ['ticket', 'boarding', 'booking'].includes(docType);
      const page = !pdf && filed ? String(await slow(Ocr.read(f, true)) || '') : '';
      if (/\b(?:booking ref|e-?ticket|ticket (?:number|receipt)|boarding pass|itinerary|reservation|check-?in)/i.test(page) && !/<<|P</.test(page) && !MyDocs.mrz(page) && !Extract.personal(page)) return false;
      if (!pdf && await slow(MyDocs.readPassport(f))) return true;
      const text = page || await slow(pdf ? Pdf.text(f) : Ocr.read(f, true));   // a PDF: the text it carries
      const flat = String(text || '').toUpperCase().replace(/\s+/g, '');
      return !!MyDocs.mrz(text) || /P[<«][A-Z]{3}[A-Z<«]{8,}/.test(flat) || (!filed && /PASSPORT|PASSEPORT|PASAPORTE|REISEPASS|หนังสือเดินทาง|جواز/.test(String(text || '').toUpperCase()));
    } catch { return false; }
  }
  async function saveFiles(tripId, files, { docType = 'other', shared = false, title = '', traveller = '', ids: fixedIds = null } = {}) {
    const ids = [];
    for (const [n, orig0] of files.entries()) {
      let orig = orig0, type = docType, share = shared;
      if (share && !PRIVATE_TYPES.includes(type) && await looksLikePassport(orig, type)) {
        type = 'passport'; share = false;
        toast('This looks like a passport, so it was kept private to you (not shared with the trip).', 6000);
      }
      if (orig.size > 50 * 1024 * 1024) { toast(`${orig.name} is over 50 MB — skipped`); continue; }
      const id = fixedIds?.[n] || uid();
      if (store.docs.get(id) && !store.docs.get(id).deleted) { ids.push(id); continue; }   // already saved (a fixed id seen before)
      const f = await compress(orig, type);
      await DB.put('blobs', { id, blob: await DB.ownBytes(f), uploaded: false });
      await saveDoc({ id, kind: 'file', deleted: false, visibility: share ? 'trip' : 'private',
        data: { tripId, name: f.name || 'photo.jpg', type: f.type || 'application/octet-stream', size: f.size, added: Date.now(), docType: type, title: files.length === 1 ? title : '', traveller } });
      ids.push(id);
    }
    return ids;
  }

  // ------------------------------------------------------------ upload
  // A file picked on iPhone can lose its contents a little later (iCloud Drive, Mail attachments):
  // read it straight away into the app's own copy, and say clearly when it cannot be read.
  async function ownCopy(f) {
    const b = await f.arrayBuffer();
    if (!b.byteLength) throw new Error('empty');
    return new File([b], f.name || 'document', { type: f.type || (/\.pdf$/i.test(f.name || '') ? 'application/pdf' : 'application/octet-stream') });
  }
  const readProblem = (f, e) => `Could not read “${f.name || 'the file'}”${e?.message === 'empty' ? ' (it came through empty)' : ''}. If it is in iCloud Drive, open it once in the Files app so it downloads to the iPhone, then add it again — or save it to “On My iPhone” first.`;
  function uploadSheet(tripId, pre = {}, done) {
    let type = pre.docType || 'ticket';
    let shared = !PRIVATE_TYPES.includes(type);
    let touched = false;
    const pasted = [];
    sheet({
      title: 'Add document',
      saveLabel: 'Add',
      body: `${pickButtons()}
        <textarea class="paste-box" data-paste rows="2" aria-label="Paste a PDF or picture here" placeholder="…or touch and hold here, then tap Paste"></textarea>
        <p class="hint" id="up-names">No file chosen.</p>
        <h2 class="section">What is it</h2>
        <div class="chips" id="up-types">${TYPES.map(([k, i, l]) => `<button type="button" class="chip ${k === type ? 'on' : ''}" data-type="${k}">${i} ${l}</button>`).join('')}</div>
        <div class="group">${fld('Title', inp('title', pre.title || '', 'placeholder="e.g. MS777 boarding pass"'))}${travellerField(tripId, pre.traveller || '')}</div>
        <div id="up-share">${shareSwitch(shared, 'Share with trip members', '')}</div>
        <p class="hint" id="up-hint"></p><p class="hint" id="up-read"></p>`,
      onOpen(form) {
        const paintHint = () => {
          $('#up-read', form).textContent = Pics.READABLE.includes(type) ? 'A picture of a booking or ticket is read on this device, to fill in the booking for you to check.' : '';
          $('#up-hint', form).innerHTML = form.elements.shared.checked
            ? 'Everyone on this trip can open it on their devices.'
            : '🔒 Private: only you can open it, on your own signed-in devices. The file is kept in a private storage bucket — no public links.';
        };
        // Files can be chosen, or copied elsewhere (Files, Mail, Photos: Share → Copy) and pasted here
        const names = () => { $('#up-names', form).textContent = pasted.length ? pasted.map((x) => x.name).join(', ') : 'No file chosen.'; };
        const keepable = (f) => f && f.size !== 0;   // pictures, PDFs, wallet passes or any other file
        const named = (f) => f.name && !/^(image|blob)(\.\w+)?$/i.test(f.name) ? f
          : new File([f], `${/pdf/.test(f.type) ? 'Document' : 'Picture'} ${todayISO()}.${/pdf/.test(f.type) ? 'pdf' : (f.type.split('/')[1] || 'jpg').replace('jpeg', 'jpg')}`, { type: f.type });
        const got = (fs) => {
          fs = fs.filter(keepable);
          if (!fs.length) { names(); toast('Nothing to paste — first copy the PDF or picture (in Files, Mail or Photos: Share → Copy)', 5000); return; }
          (async () => { let n = 0; for (const f of fs) { try { pasted.push(await ownCopy(named(f))); n++; } catch (err) { toast(readProblem(f, err), 7000); } } names(); if (n) toast(n === 1 ? 'Added' : `${n} added`); })();
        };
        $('[data-paste]', form).addEventListener('paste', (e) => {
          e.preventDefault(); e.stopPropagation();
          let fs = [...(e.clipboardData?.files || [])];
          if (!fs.filter(keepable).length) fs = Clean.pastedPictures(e.clipboardData?.getData('text/plain') || '')?.pictures || [];   // Apple Notes pictures arrive as text
          got(fs); e.target.value = '';
        });
        wirePick(form, { onFiles: (fs) => { $('#up-names', form).textContent = 'Reading…'; got(fs); }, pasteBox: $('[data-paste]', form) });
        $('#up-types', form).addEventListener('click', (e) => {
          const c = e.target.closest('[data-type]'); if (!c) return;
          type = c.dataset.type; $$('#up-types .chip', form).forEach((x) => x.classList.toggle('on', x === c));
          if (!touched) form.elements.shared.checked = !PRIVATE_TYPES.includes(type);
          paintHint();
        });
        form.elements.shared.addEventListener('change', () => { touched = true; paintHint(); });
        paintHint();
      },
      async onSave(v, form) {
        const files = [...pasted];
        if (!files.length) { toast('Choose a photo or PDF first'); return false; }
        if (form.elements.shared.checked && files.some((f) => /^image\//.test(f.type || ''))) toast('Checking the picture…', 6000);
        const ids = await saveFiles(tripId, files, { docType: type, shared: form.elements.shared.checked, title: v.title.trim(), traveller: v.traveller.trim() });
        toast(ids.length === 1 ? 'Document added' : `${ids.length} documents added`);
        if (done) { done(ids); return; }
        render();
        // a picture of a booking also fills in the booking (read on this device; never passports, IDs, visas, health papers)
        if (Pics.READABLE.includes(type) && ids.length === files.length) Pics.fromDocuments(tripId, ids, files);
      },
    });
  }

  // ------------------------------------------------------------ deleting
  // Plans change and documents expire. Deleting removes the file on every device at their next sync
  // and from the cloud storage, and unlinks it from bookings and the checklist that pointed at it.
  const canDelete = (f) => canEditTrip(f.data.tripId) ? (isMineDoc(f) || !isPrivate(f)) : (isMineDoc(f) && isPrivate(f));
  async function deleteFiles(ids) {
    const fs = ids.map((id) => store.docs.get(id)).filter((f) => f && !f.deleted && canDelete(f));
    const gone = new Set();
    for (const f of fs) { try { await saveDoc({ ...f, deleted: true }); await DB.del('blobs', f.id); gone.add(f.id); } catch (e) { console.warn('delete', f.id, e); } }
    for (const tripId of new Set(fs.filter((f) => gone.has(f.id)).map((f) => f.data.tripId))) {
      const edit = canEditTrip(tripId);
      if (edit) await updateTrip(tripId, (d) => { for (const s of SEC_KEYS) d[s].forEach((x) => { if (x.fileIds) x.fileIds = x.fileIds.filter((y) => !gone.has(y)); }); });
      // checklist and health entries that pointed at it
      for (const c of [...store.docs.values()].filter((x) => x.kind === 'item' && !x.deleted && x.data.tripId === tripId && gone.has(x.data.fileId)))
        if (isMineDoc(c) || (edit && !isPrivate(c))) await updateItem(c.id, (d) => { d.fileId = ''; }).catch(() => {});
    }
    return gone.size;
  }
  const deleteWarning = (fs) => {
    const shared = fs.filter((f) => !isPrivate(f) && isShared(f.data.tripId)).length;
    return (fs.length === 1 ? `Delete “${fs[0].data.title || fs[0].data.name}”?` : `Delete ${fs.length} documents?`)
      + (shared ? `\n\nThey are removed for everyone on the trip.` : '') + `\n\nThis cannot be undone. A copy you shared outside the app (WhatsApp, Photos…) is not affected.`;
  };
  // Expiry date (optional): passports, visas, insurance, tickets for a plan that changed
  const expiredOn = (f) => f.data.expires && f.data.expires < todayISO();

  // ------------------------------------------------------------ viewer
  async function openFile(id) {
    const f = store.docs.get(id); if (!f || f.deleted) return;
    if (Lock.guardsFile(f) && Lock.locked() && !(await Lock.unlock())) return;   // a private passport, ID or insurance file
    let b = await DB.get('blobs', id);
    if (b && !(b.blob?.size > 0)) b = null;   // a picture that lost its bytes on this device (see DB.ownBytes)
    if (!b) {
      toast('Downloading…');
      try { b = await Sync.download(id); } catch { b = null; }
      // still open its details, so it can be renamed or deleted even when the picture itself never arrived
      if (!b?.blob?.size) { toast('This picture is not on this device — it may not have uploaded from the device that added it.', 5000); fileForm(id); return; }
    }
    const url = blobURL(id, b.blob);
    const isImg = /image/.test(f.data.type), isPdf = /pdf/.test(f.data.type);
    const mine = isMineDoc(f);
    const v = document.createElement('div');
    const pass = isImg && PASS_TYPES.includes(f.data.docType);
    v.className = 'viewer' + (isImg ? ' v-img' : '') + (pass ? ' v-pass' : '');
    v.innerHTML = `<div class="vbar"><button class="vback" data-v="close"><span>Back</span></button><span class="nm">${esc(f.data.title || f.data.name)}<br><small style="opacity:.7">${esc(lockNote(f))}</small></span>${mine || !isPrivate(f) ? '<button data-v="info">Details</button>' : ''}<button data-v="share">Share</button>${canDelete(f) ? '<button data-v="del" aria-label="Delete">🗑</button>' : ''}</div>
      <div class="vbody">${isImg ? `<img src="${url}" alt="${esc(f.data.title || f.data.name)}" data-v="zoom">` : isPdf ? `<iframe src="${url}" title="${esc(f.data.name)}"></iframe>` : `<div style="color:#fff;text-align:center;padding:30px">📎 ${esc(f.data.name)}<br><br><a href="${url}" download="${esc(f.data.name)}" style="color:#64D2FF">Open / save file</a></div>`}</div>`;
    if (isImg) v.insertAdjacentHTML('beforeend', `<div class="vtip">${pass ? 'Turn your screen brightness up for the scanner · ' : ''}Tap the picture to zoom</div>`);
    document.body.appendChild(v); document.body.classList.add('sheet-open');
    // keep the screen on while a pass is shown (where the browser allows it)
    let lock = null; if (pass && navigator.wakeLock) navigator.wakeLock.request('screen').then((l) => { lock = l; }).catch(() => {});
    const close = () => { lock?.release().catch(() => {}); v.remove(); if (!$('#sheet-root').children.length) document.body.classList.remove('sheet-open'); };
    v.addEventListener('click', async (e) => {
      const a = e.target.closest('[data-v]')?.dataset.v;
      if (a === 'close') close();
      if (a === 'zoom') v.classList.toggle('zoomed');
      if (a === 'info') { close(); fileForm(id); }
      if (a === 'del') { if (!confirm(deleteWarning([f]))) return; close(); await deleteFiles([id]); render(); toast('Deleted'); }
      if (a === 'share') {
        if (isPrivate(f) && !confirm('This is a private document. Share a copy outside the app?')) return;
        const file = new File([b.blob], f.data.name, { type: f.data.type });
        if (navigator.canShare && navigator.canShare({ files: [file] })) { try { await navigator.share({ files: [file], title: f.data.title || f.data.name }); } catch {} }
        else { const l = document.createElement('a'); l.href = url; l.download = f.data.name; l.click(); }
      }
    });
  }
  function fileForm(id) {
    const f = store.docs.get(id); if (!f) return;
    const mine = isMineDoc(f);
    sheet({
      title: 'Document details',
      body: `${/^image\//.test(f.data.type) && Pics.READABLE.includes(f.data.docType || 'other') && canEditTrip(f.data.tripId) ? '<button type="button" class="btn block" data-fill>🎟 Fill in a booking from this picture</button>' : ''}<div class="chips" id="ff-types">${TYPES.map(([k, i, l]) => `<button type="button" class="chip ${k === (f.data.docType || 'other') ? 'on' : ''}" data-type="${k}">${i} ${l}</button>`).join('')}</div><input type="hidden" name="docType" value="${esc(f.data.docType || 'other')}">
        <div class="group">${fld('Title', inp('title', f.data.title || '', `placeholder="${esc(f.data.name)}"`))}${travellerField(f.data.tripId, f.data.traveller)}${fld('Expires', inp('expires', f.data.expires || '', 'type="date"'))}</div>
        ${expiredOn(f) ? '<p class="hint" style="color:var(--red)">⚠️ Expired — delete it if you no longer need it.</p>' : ''}
        ${mine ? shareSwitch(!isPrivate(f), 'Share with trip members', isPrivate(f) ? privateHint(f) : 'Everyone on this trip can open it. Switching this off removes it from their devices at their next sync.') : `<p class="hint">${isPrivate(f) ? '🔒 Private to whoever added it.' : 'Shared with the trip by whoever added it; only they can make it private.'}</p>`}`,
      onOpen(form, close) {
        $('[data-fill]', form)?.addEventListener('click', async () => {
          const b = await DB.get('blobs', id); if (!b?.blob?.size) { toast('This picture is not on this device — it may not have uploaded from the device that added it.', 5000); return; }
          close(); Pics.fromDocuments(f.data.tripId, [id], [b.blob]);
        });
        $('#ff-types', form).addEventListener('click', (e) => { const c = e.target.closest('[data-type]'); if (!c) return; form.elements.docType.value = c.dataset.type; $$('#ff-types .chip', form).forEach((x) => x.classList.toggle('on', x === c)); });
      },
      async onSave(v, form) {
        let doc = { ...f, data: { ...f.data, docType: v.docType, title: v.title.trim(), traveller: v.traveller.trim(), expires: v.expires || '' } };
        await saveDoc(doc);
        if (mine) {
          const want = form.elements.shared.checked ? 'trip' : 'private';
          if (want !== (f.visibility || 'trip')) {
            if (want === 'trip' && ['passport', 'id', 'visa'].includes(v.docType) && !confirm('Share this with everyone on the trip? They will be able to open and save it.')) return false;
            doc = await setVisibility(store.docs.get(f.id), want);
            toast(want === 'private' ? 'Now private to you' : 'Shared with the trip');
          }
        }
        render();
      },
      onDelete: canDelete(f) ? async () => { await deleteFiles([id]); render(); toast('Deleted'); } : null,
      deleteLabel: isShared(f.data.tripId) && !isPrivate(f) ? 'Delete for everyone' : 'Delete document',
    });
  }

  // ------------------------------------------------------------ document checklist (per traveller)
  // Each entry is its own row (kind 'item', section 'doccheck') so it can be private to its creator.
  const checks = (tripId) => tripItems(tripId, 'doccheck');
  function expiryNote(t, x) {
    if (!x.expiry) return '';
    const end = t.data.end || t.data.start || todayISO();
    const extra = /passport/i.test(x.text) ? ' Many countries require a passport to stay valid for some months beyond your stay — <a href="https://www.iatatravelcentre.com/" target="_blank" rel="noopener" onclick="event.stopPropagation()">check entry rules</a> (IATA Travel Centre) or the destination’s embassy.' : '';
    if (x.expiry < (t.data.start || todayISO())) return `<div class="meta" style="color:var(--red)">⚠️ Expired ${esc(fmtDay(x.expiry, { day: 'numeric', month: 'short', year: 'numeric' }))} — before the trip starts.</div>`;
    if (x.expiry <= end) return `<div class="meta" style="color:var(--red)">⚠️ Expires ${esc(fmtDay(x.expiry, { day: 'numeric', month: 'short', year: 'numeric' }))}, during the trip.</div>`;
    const months = daysBetween(end, x.expiry) / 30.4;
    if (months < 12) return `<div class="meta" style="color:var(--orange)">Valid until ${esc(fmtDay(x.expiry, { day: 'numeric', month: 'short', year: 'numeric' }))} — ${months < 1 ? 'less than a month' : Math.floor(months) + ' month' + (Math.floor(months) === 1 ? '' : 's')} after the trip.${extra}</div>`;
    return `<div class="meta">Valid until ${esc(fmtDay(x.expiry, { day: 'numeric', month: 'short', year: 'numeric' }))}</div>`;
  }
  // Checklist entries of mine still missing a number or expiry that My documents can fill: [entry, values]
  function fillable(t) {
    if (!Sync.state.userId) return [];
    const files = new Set(tripFiles(t.id).map((f) => f.id));
    return checks(t.id).filter((c) => isMineDoc(c) && (!c.data.number || !c.data.expiry)).map((c) => {
      const k = MyDocs.dtypeOf(c.data.text), d = k && MyDocs.forTraveller(t, c.data.traveller || myName(), k);
      if (!d) return null;
      const v = {};
      if (!c.data.number && d.data.number) v.number = d.data.number;
      if (!c.data.expiry && d.data.expiry) v.expiry = d.data.expiry;
      if (Object.keys(v).length && !c.data.fileId && files.has(d.data.fileId)) v.fileId = d.data.fileId;
      return Object.keys(v).length ? [c, v] : null;
    }).filter(Boolean);
  }
  // entries whose traveller's saved passport has only a photo: reading it first lets them fill
  const toRead = (t) => !Sync.state.userId ? [] : MyDocs.unread(checks(t.id).filter((c) => isMineDoc(c) && (!c.data.number || !c.data.expiry) && MyDocs.dtypeOf(c.data.text) === 'passport')
    .map((c) => MyDocs.forTraveller(t, c.data.traveller || myName(), 'passport')).filter(Boolean)).filter((d, i, a) => a.indexOf(d) === i);
  function checklistHTML(t) {
    const list = checks(t.id), canFill = fillable(t).length + toRead(t).length;
    const byWho = {};
    list.forEach((c) => { const k = whoFull(t.id, c.data.traveller || myName()); (byWho[k] = byWho[k] || []).push(c); });
    const row = (c) => {
      const x = c.data, f = x.fileId && store.docs.get(x.fileId);
      return `<div class="row ${x.packed ? 'done' : ''}" data-act="dc-toggle" data-item="${c.id}" role="checkbox" aria-checked="${!!x.packed}" tabindex="0">
        <span class="check">${x.packed ? '✓' : ''}</span><div class="grow"><div class="title">${esc(x.text)}</div>
        ${expiryNote(t, x)}
        <div class="meta">${f && !f.deleted ? `<button class="chip small" data-act="open-file" data-file="${f.id}">${isPrivate(f) ? '🔒' : '📎'} ${esc(f.data.title || f.data.name)}</button> ` : ''}${isPrivate(c) ? '🔒 only you' : isShared(t.id) ? '👥 shared' : ''}</div></div>
        <button class="edit-mini" data-act="dc-edit" data-item="${c.id}" aria-label="Edit">⋯</button></div>`;
    };
    // folded to one line until it is opened; the choice is mine alone, per trip. A paper that runs out is still named.
    const open = !!getPrefs().collapsed?.[t.id]?.includes('checklist-open');
    const late = list.filter((c) => c.data.expiry && c.data.expiry <= (t.data.end || t.data.start || todayISO())).length;
    const head = `<div class="group" style="margin:22px 0 ${open ? 10 : 0}px"><button class="row" data-act="collapse" data-id="${t.id}" data-key="checklist-open" aria-expanded="${open}"><span class="lead">☑️</span><div class="grow"><div class="title"><b>${list.length ? `Checklist · ${list.filter((c) => c.data.packed).length} of ${list.length} ready` : 'Checklist · nothing on it yet'}</b></div>
      ${late ? `<div class="meta" style="color:var(--red)">${late === 1 ? '⚠️ 1 paper expires before the trip ends' : `⚠️ ${late} papers expire before the trip ends`}</div>` : ''}</div><span class="tg-chev">${open ? 'Hide' : 'Show'}<span class="ar">${open ? '▾' : '▸'}</span></span></button></div>`;
    if (!open) return head;
    return `${head}<p class="hint">Tick each one when it is ready.</p>
      ${list.length ? Object.entries(byWho).map(([who, l]) => `${Object.keys(byWho).length > 1 || isShared(t.id) ? `<div class="sub" style="margin:10px 4px 6px">${esc(who)} · ${l.filter((c) => c.data.packed).length} of ${l.length} ticked</div>` : ''}<div class="group">${l.map(row).join('')}</div>`).join('')
        : '<div class="group"><div class="row muted small" style="cursor:default">No checklist yet — start from the template below.</div></div>'}
      <div class="toolbar"><button class="btn primary" data-act="dc-template" data-id="${t.id}">＋ Checklist from template</button><button class="btn" data-act="dc-add" data-id="${t.id}">＋ Item</button>
        ${list.length ? `<button class="btn" data-act="dc-save-template" data-id="${t.id}">Save as template</button>` : ''}${canFill ? `<button class="btn" data-act="dc-fill-all" data-id="${t.id}">✨ Fill in ${canFill} from My documents</button>` : ''}</div>
      <p class="hint">Checklist items, numbers and expiry dates are private to you unless you switch on sharing for an item. Entry rules (visas, passport validity) differ by country — check the <a href="https://www.iatatravelcentre.com/" target="_blank" rel="noopener">IATA Travel Centre</a> or the destination’s official embassy site.</p>`;
  }
  // Passport (ID, visa, licence) checklist entries fill their number, expiry and scan the way insurance fills from
  // its policy — but nothing leaves the device: first from the traveller's saved copy in My documents, otherwise
  // (passports) from the two code lines on a photo of the photo page, read on this device and checked with their
  // own check digits. Only empty boxes are filled; the person checks and saves.
  function wireDocFill(form, tripId) {
    const btn = $('[data-dc-fill]', form), msg = $('#dc-msg', form); if (!btn) return;
    const t = getTrip(tripId), typed = new Set(); let turn = 0;
    form.addEventListener('input', (e) => { if (e.target.name) typed.add(e.target.name); });
    const kind = () => MyDocs.dtypeOf(form.elements.text.value);
    const saved = () => kind() && Sync.state.userId ? MyDocs.forTraveller(t, form.elements.traveller.value.trim() || myName(), kind()) : null;
    const pic = () => { const f = store.docs.get(form.elements.fileId.value); return f && !f.deleted && /^image\//.test(f.data.type || '') ? f : null; };
    const day = (iso) => fmtDay(iso, { day: 'numeric', month: 'short', year: 'numeric' });
    const say = (html) => { msg.innerHTML = html ? `<div class="preview-box" style="margin:8px 0;font-size:14px">${html}</div>` : ''; };
    const paint = () => { btn.hidden = !(saved() || (kind() === 'passport' && pic())); };
    // put values into the empty boxes; report what was filled and what differs from what is typed
    const put = (vals, from) => {
      const done = [], differs = [];
      for (const [k, v, label, show] of vals) {
        if (!v) continue;
        const el = form.elements[k], cur = el.value.trim();
        if (cur === v) continue;
        if (!cur && !typed.has(k)) { el.value = v; el.classList.add('filled'); done.push(label); }
        else if (cur) differs.push(`${label}: <span data-no-tr>${esc(show || v)}</span>`);
      }
      return (done.length ? `<b>✨ Filled in the ${done.join(' and ')} ${from}.</b> <span class="small">Check them, then Save.</span>` : `<b>Nothing new to fill in ${from}.</b>`)
        + (differs.length ? `<div class="small" style="margin-top:6px"><b>It says something different — your entry was kept:</b><div>${differs.join('</div><div>')}</div></div>` : '');
    };
    const fill = async (auto) => {
      const me = ++turn, d = saved(); let photo = null;
      if (d && kind() === 'passport' && MyDocs.unread([d]).length) {
        btn.disabled = true; say('⏳ Reading the passport photo in My documents, on this device…');
        try { const r = photo = await MyDocs.fillFromPhoto(d); if (me !== turn || !form.isConnected) return; if (!r) say('Could not read the code lines on the passport photo in My documents. Type the number and expiry, or link a sharper, straight photo there.'); }
        catch (e) { if (me === turn) say(esc(e.message || 'Could not read the photo.')); }
        finally { if (me === turn) btn.disabled = false; }
        if (me !== turn || !form.isConnected) return;
      }
      if (d) {
        const x = store.docs.get(d.id).data, linkable = x.fileId && [...form.elements.fileId.options].some((o) => o.value === x.fileId);
        say(put([['number', x.number, 'number'], ['expiry', x.expiry, 'expiry', x.expiry && day(x.expiry)], ...(linkable ? [['fileId', x.fileId, 'scan', '']] : [])], photo ? 'from the passport photo in My documents' : 'from My documents')
          + (photo && !photo.sure ? '<div class="small" style="margin-top:6px;color:var(--orange)">⚠️ Compare the number with the passport: L and 1, S and 8, G and 6, Z and 5 can be misread.</div>' : ''));
        if (!(kind() === 'passport' && pic() && (!form.elements.number.value || !form.elements.expiry.value))) return;
      }
      const f = kind() === 'passport' && pic();
      if (!f) { if (!auto && !d) say('Nothing to fill in from: add this person’s passport to My documents, or add a photo of its photo page as the scan.'); return; }
      btn.disabled = true; say('⏳ Reading the passport on this device…');
      try {
        const blob = await MyDocs.blobOf(f.id);
        if (me !== turn || !form.isConnected) return;
        if (!blob) { say('The photo is not on this device yet. Open it once, then try again.'); return; }
        const r = await MyDocs.readPassport(blob);
        if (me !== turn || !form.isConnected) return;
        if (!r) { say('Could not read the two code lines at the bottom of the photo page. Type the number and expiry, or add a sharper, straight photo.'); return; }
        say(put([['number', r.number, 'number'], ['expiry', r.expiry, 'expiry', day(r.expiry)]], 'from the photo') + (r.sure ? '' : '<div class="small" style="margin-top:6px;color:var(--orange)">⚠️ Compare the number with the passport: L and 1, S and 8, G and 6, Z and 5 can be misread.</div>'));
      } catch (e) { if (me === turn) say(esc(e.message || 'Could not read the photo.')); }
      finally { if (me === turn) btn.disabled = false; }
    };
    btn.addEventListener('click', () => fill(false));
    form.elements.text.addEventListener('input', paint);
    form.elements.traveller.addEventListener('input', paint);
    form.elements.fileId.addEventListener('change', () => { paint(); if (kind() === 'passport' && pic() && (!form.elements.number.value || !form.elements.expiry.value)) fill(true); });
    paint();
    // an entry with nothing typed yet: fill it straight away, as insurance does when its policy is attached
    if (!form.elements.number.value && !form.elements.expiry.value && (saved() || (kind() === 'passport' && pic()))) fill(true);
  }
  function checkForm(tripId, c, pre = {}) {
    const x = c ? c.data : { text: '', traveller: pre.traveller || myName(), expiry: '', number: '', fileId: '', packed: false };
    const mine = !c || isMineDoc(c);
    const files = tripFiles(tripId);
    sheet({
      title: c ? 'Checklist item' : 'New checklist item',
      body: `<div class="group">${fld('Item', inp('text', x.text, 'placeholder="e.g. Passport" autofocus'))}${travellerField(tripId, x.traveller)}
        ${fld('Expires', inp('expiry', x.expiry || '', 'type="date"'))}${fld('Number', inp('number', x.number || '', 'placeholder="Optional" autocapitalize="characters"'))}
        ${fld('Scan', sel('fileId', [['', 'None'], ...files.map((f) => [f.id, (isPrivate(f) ? '🔒 ' : '') + (f.data.title || f.data.name)])], x.fileId || ''))}</div>
        <div class="toolbar"><button type="button" class="btn" data-scan>＋ Add a scan</button>${mine ? '<button type="button" class="btn" data-dc-fill hidden>✨ Fill in number and expiry</button>' : ''}</div><div id="dc-msg" role="status"></div>
        ${mine ? shareSwitch(c ? !isPrivate(c) : false, 'Share with trip members', 'Off: only you see this item, its number and its expiry date.') : ''}`,
      onOpen(form) {
        wireDocFill(form, tripId);
        $('[data-scan]', form).addEventListener('click', () => uploadSheet(tripId, { docType: /passport/i.test(form.elements.text.value) ? 'passport' : /visa/i.test(form.elements.text.value) ? 'visa' : /\bid\b|identity/i.test(form.elements.text.value) ? 'id' : 'other', title: form.elements.text.value, traveller: form.elements.traveller.value }, (ids) => {
          const s = form.elements.fileId;
          const f = store.docs.get(ids[0]);
          s.insertAdjacentHTML('beforeend', `<option value="${f.id}">${isPrivate(f) ? '🔒 ' : ''}${esc(f.data.title || f.data.name)}</option>`); s.value = f.id;
          s.dispatchEvent(new Event('change', { bubbles: true }));
        }));
      },
      async onSave(v, form) {
        if (!v.text.trim()) return false;
        const data = { text: v.text.trim(), traveller: v.traveller.trim(), expiry: v.expiry, number: v.number.trim(), fileId: v.fileId };
        const vis = form.elements.shared ? (form.elements.shared.checked ? 'trip' : 'private') : null;
        if (!c) await newItem(tripId, 'doccheck', { ...data, packed: false }, vis || 'private');
        else {
          await updateItem(c.id, (d) => Object.assign(d, data));
          if (vis && mine) await setVisibility(store.docs.get(c.id), vis);
        }
        render();
      },
      onDelete: c && mine ? async () => { await saveDoc({ ...store.docs.get(c.id), deleted: true }); render(); } : null,
    });
  }
  function applyTemplate(tripId) {
    templatePicker(tripId, 'documents', (tp) => {
      sheet({
        title: tp.data.name,
        saveLabel: 'Add',
        body: `<div class="group">${travellerField(tripId, myName())}</div><p class="hint">Adds ${tp.data.items.length} items for this traveller, private to you. Items they already have are skipped. A passport, ID, visa or licence they keep in My documents gets its number and expiry filled in.</p>`,
        async onSave(v) {
          const who = v.traveller.trim() || myName();
          const have = new Set(checks(tripId).filter((c) => whoName(tripId, c.data.traveller || myName()) === whoName(tripId, who)).map((c) => c.data.text.toLowerCase()));
          let n = 0, filled = 0;
          const t = getTrip(tripId), files = new Set(tripFiles(tripId).map((f) => f.id));
          for (const it of tp.data.items) {
            if (have.has(it.text.toLowerCase())) continue;
            // a passport, ID, visa or licence this traveller keeps in My documents: its number, expiry and copy
            const k = MyDocs.dtypeOf(it.text), d = k && Sync.state.userId ? MyDocs.forTraveller(t, who, k) : null;
            const x = d ? { expiry: d.data.expiry || '', number: d.data.number || '', fileId: files.has(d.data.fileId) ? d.data.fileId : '' } : { expiry: '', number: '', fileId: '' };
            if (x.expiry || x.number) filled++;
            await newItem(tripId, 'doccheck', { text: it.text, traveller: who, packed: false, ...x }, 'private'); n++;
          }
          render(); toast(`${n} item${n === 1 ? '' : 's'} added${filled ? ` · ${filled} filled in from My documents` : ''}`, filled ? 4000 : 2500);
        },
      });
    });
  }

  // Select mode: tap several documents, then delete them together
  let picking = null;   // { trip, hash, ids: Set }
  window.addEventListener('hashchange', () => { picking = null; });
  VIEWS.documents = (t) => {
    const files = tripFiles(t.id);
    const expired = files.filter((f) => expiredOn(f) && canDelete(f));
    if (picking && (picking.trip !== t.id || picking.hash !== location.hash)) picking = null;
    if (picking) for (const id of picking.ids) if (!files.some((f) => f.id === id)) picking.ids.delete(id);
    const groups = TYPES.map(([k, i, l]) => [k, i, l, files.filter((f) => (f.data.docType || 'other') === k)]).filter((g) => g[3].length);
    return `${MyDocs.tripHTML(t, ['passport', 'id', 'visa', 'licence', 'other'], 'My documents')}${checklistHTML(t)}
      <h2 class="section">Files</h2>
      ${picking?.trip === t.id
        ? `<div class="toolbar pick-bar"><span class="grow small">${picking.ids.size ? `${picking.ids.size} selected` : 'Tap the documents to delete'}</span>${expired.length ? `<button class="btn" data-act="file-pick-expired" data-id="${t.id}">Select expired</button>` : ''}<button class="btn danger" data-act="file-pick-delete" ${picking.ids.size ? '' : 'disabled'}>🗑 Delete${picking.ids.size ? ' ' + picking.ids.size : ''}</button><button class="btn" data-act="file-pick-cancel">Cancel</button></div>`
        : `<div class="toolbar"><button class="btn primary" data-act="doc-upload" data-id="${t.id}">＋ Add photo or PDF</button>${files.some(canDelete) ? `<button class="btn" data-act="file-pick" data-id="${t.id}">Select…</button>` : ''}</div>
          ${expired.length ? `<div class="preview-box" style="margin:8px 0;color:var(--red)">⚠️ ${expired.length} document${expired.length === 1 ? ' has' : 's have'} expired. <button class="btn" style="margin-left:6px" data-act="file-pick-expired" data-id="${t.id}">Review and delete</button></div>` : ''}`}
      ${groups.length ? groups.map(([k, i, l, fs]) => `<div class="sub" style="margin:12px 4px 6px">${i} ${esc(l)}</div><div class="files">${fs.map((f) => `<button class="file-tile${picking?.trip === t.id ? (picking.ids.has(f.id) ? ' picked' : canDelete(f) ? ' pickable' : ' unpickable') : ''}" data-act="${picking?.trip === t.id ? 'file-pick-toggle' : 'open-file'}" data-file="${f.id}"${picking?.trip === t.id ? ` aria-pressed="${picking.ids.has(f.id)}"` : ''}><div class="th" data-thumb="${f.id}"${urlCache.has(f.id) ? ` style="background-image:url(${urlCache.get(f.id)})"` : ''}>${/pdf/.test(f.data.type) ? '📄' : /image/.test(f.data.type) ? '' : '📎'}</div><div class="fn">${expiredOn(f) ? '<span style="color:var(--red)">⚠️ Expired · </span>' : ''}${isPrivate(f) ? '🔒 ' : ''}${esc(f.data.title || f.data.name)}${f.data.traveller ? ' · ' + esc(f.data.traveller) : ''}</div></button>`).join('')}</div>`).join('')
        : '<div class="empty small">Tickets, boarding passes, bookings, visas, passport scans — snap a photo or add a PDF. They are kept on each device for offline use.</div>'}
      <div class="preview-box" style="margin-top:16px;font-size:14px"><b>What is protected</b><ul>
        <li>🔒 Private documents (passport, ID, visa and health by default) can only be opened by the person who added them — and, when one is filed under another trip member's name (Traveller, or their name in the title), by that person too. The database and the private file bucket check this on every request. There are no public links. Only the person who added it can change or delete it.</li>
        <li>Shared documents can be opened by everyone on this trip, and are saved on their devices for offline use.</li>
        <li>Files are kept unencrypted on each device that has them and in your Supabase project, protected by your sign-in. Anyone who can unlock a device with the app — or who has your Supabase dashboard login — can see what is on it.</li>
        <li>When you attach a policy to an insurance entry, that document is sent to Claude (Anthropic) to fill in the form. Passports, IDs and visas are never sent.</li>
        <li>“Share” in the viewer sends a copy outside the app; the app cannot take that copy back.</li></ul></div>`;
  };
  // A picture already shown is drawn straight into the page (above), so a redraw — after every sync —
  // does not blank the thumbnails while they are read back from the device. Only new ones are read here.
  AFTER.documents = AFTER.health = (t) => {
    tripFiles(t.id).filter((f) => /image/.test(f.data.type) && !urlCache.has(f.id)).forEach(async (f) => {
      const b = await DB.get('blobs', f.id);
      const el = $(`[data-thumb="${f.id}"]`); if (!el) return;
      if (b?.blob?.size) el.style.backgroundImage = `url(${blobURL(f.id, b.blob)})`; else el.textContent = '☁️';
    });
  };

  // ------------------------------------------------------------ Health & insurance
  const CDC = 'https://wwwnc.cdc.gov/travel', WHO = 'https://www.who.int/health-topics/travel-and-health';
  const tel = (n) => n ? `<a href="tel:${esc(n.replace(/[^\d+]/g, ''))}" onclick="event.stopPropagation()">📞 ${esc(n)}</a>` : '';
  // The dates a policy has to span: those of the people it names, when their own journeys (named in the
  // title or details, e.g. "Zara · Thai Airways") show when they leave and return; otherwise the whole trip.
  function coverSpan(t, x) {
    const d = t.data, trip = { start: d.start, end: d.end || d.start, who: '' };
    const has = (text, p) => [p.name, p.full].some((n) => n && new RegExp(`(^|[^\\p{L}\\p{M}])${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{M}])`, 'iu').test(text || ''));
    const who = (d.travellers || []).filter((p) => has(x.people, p));
    if (!who.length || who.length === d.travellers.length) return trip;
    const days = [];
    for (const p of who) {
      const own = d.transport.filter((y) => y.date && has(`${y.title} ${y.details}`, p)).flatMap((y) => [y.date, y.endDate || y.date]).sort();
      if (!own.length || own[0] === own[own.length - 1]) return trip;   // the way there and back are not both known
      days.push(own[0], own[own.length - 1]);
    }
    days.sort();
    return { start: days[0], end: days[days.length - 1], who: who.map((p) => p.name).join(', ') };
  }
  const coverGap = (t, x) => { const s = coverSpan(t, x); return !!(s.start && x.from && x.to && (x.from > s.start || x.to < s.end)); };
  function coverWarning(t, x) {
    const { start, end, who } = coverSpan(t, x);
    if (!start || !x.from || !x.to) return '';
    if (who) return coverGap(t, x) ? `<div class="meta" style="color:var(--red)">⚠️ Cover (${esc(fmtDay(x.from))} – ${esc(fmtDay(x.to))}) does not span ${esc(who)}’s travel dates (${esc(fmtRange(start, end))}).</div>`
      : `<div class="meta" style="color:var(--green)">✓ Covers ${esc(who)}’s travel dates (${esc(fmtRange(start, end))})</div>`;
    if (x.from > start || x.to < (end || start)) return `<div class="meta" style="color:var(--red)">⚠️ Cover (${esc(fmtDay(x.from))} – ${esc(fmtDay(x.to))}) does not span the whole trip (${esc(fmtRange(start, end))}).</div>`;
    return `<div class="meta" style="color:var(--green)">✓ Covers the whole trip</div>`;
  }
  VIEWS.health = (t) => {
    const all = tripItems(t.id, 'health');
    const ins = all.filter((x) => x.data.htype === 'travel'), hi = all.filter((x) => x.data.htype === 'health'), hc = all.filter((x) => x.data.htype === 'check');
    const vis = (c) => isPrivate(c) ? lockNote(c).replace('🔒 Only you', '🔒 only you') : isShared(t.id) ? '👥 shared' : '';
    const file = (id) => { const f = id && store.docs.get(id); return f && !f.deleted ? `<button class="chip small" data-act="open-file" data-file="${f.id}">${isPrivate(f) ? '🔒' : '📎'} ${esc(f.data.title || f.data.name)}</button>` : ''; };
    const insCard = (c) => { const x = c.data; return `<div class="row" data-act="health-edit" data-item="${c.id}" role="button" tabindex="0"><span class="lead">🛡</span><div class="grow">
        <div class="title"><b>${esc(x.insurer || 'Travel insurance')}</b></div>
        ${x.policy ? `<div class="conf"><code>${esc(x.policy)}</code><button class="copy-btn" data-act="copy" data-text="${esc(x.policy)}">Copy</button></div>` : ''}
        ${x.from || x.to ? `<div class="meta">Cover ${esc(fmtRange(x.from, x.to))}</div>` : ''}${coverWarning(t, x)}
        ${x.people ? `<div class="meta">👥 ${esc(x.people)}</div>` : ''}
        ${[['medical', 'Medical'], ['cancel', 'Cancellation'], ['baggage', 'Baggage']].filter(([k]) => x[k]).map(([k, l]) => `<div class="meta">${l}: ${esc(x[k])}</div>`).join('')}
        ${x.phone ? `<div class="meta">24/7: ${tel(x.phone)}</div>` : ''}
        ${x.claim ? `<div class="meta">How to claim: ${linkify(x.claim)}</div>` : ''}
        <div class="meta">${file(x.fileId)} ${vis(c)}</div></div></div>`; };
    const hiCard = (c) => { const x = c.data; return `<div class="row" data-act="health-edit" data-item="${c.id}" role="button" tabindex="0"><span class="lead">🏥</span><div class="grow">
        <div class="title"><b>${esc(x.insurer || 'Health insurance')}</b>${x.traveller ? ` <span class="muted small">· ${esc(whoFull(t.id, x.traveller))}</span>` : ''}</div>
        ${x.member ? `<div class="conf"><code>${esc(x.member)}</code><button class="copy-btn" data-act="copy" data-text="${esc(x.member)}">Copy</button></div>` : ''}
        ${x.from || x.to ? `<div class="meta">Cover ${esc(fmtRange(x.from, x.to))}</div>` : ''}${x.abroad === 'yes' || coverGap(t, { ...x, people: x.traveller }) ? coverWarning(t, { ...x, people: x.traveller }) : ''}
        ${x.phone ? `<div class="meta">International: ${tel(x.phone)}</div>` : ''}
        <div class="meta">Care abroad: ${x.abroad === 'yes' ? '✅ covered' : x.abroad === 'no' ? '❌ not covered' : 'not sure — check with the insurer'}</div>
        ${x.notes ? `<div class="meta" style="white-space:pre-line">${linkify(x.notes)}</div>` : ''}
        <div class="meta">${file(x.fileId)} ${vis(c)}</div></div></div>`; };
    const byWho = {};
    hc.forEach((c) => { const k = whoFull(t.id, c.data.traveller || myName()); (byWho[k] = byWho[k] || []).push(c); });
    const kinds = { vaccination: '💉', medicine: '💊', prescription: '📄', other: '•' };
    return `${MyDocs.tripHTML(t, ['health', 'travel'], 'My insurance')}<h2 class="section">Travel insurance</h2>
      <div class="group">${ins.map(insCard).join('')}<button class="row add" data-act="health-add" data-id="${t.id}" data-h="travel">＋ Add travel insurance policy</button></div>
      <h2 class="section">Health insurance</h2>
      <div class="group">${hi.map(hiCard).join('')}<button class="row add" data-act="health-add" data-id="${t.id}" data-h="health">＋ Add health insurance</button></div>
      <h2 class="section">Health checklist</h2>
      ${Object.entries(byWho).map(([who, l]) => `<div class="sub" style="margin:10px 4px 6px">${esc(who)}</div><div class="group">${l.map((c) => `<div class="row ${c.data.done ? 'done' : ''}" data-act="hc-toggle" data-item="${c.id}" role="checkbox" aria-checked="${!!c.data.done}" tabindex="0"><span class="check">${c.data.done ? '✓' : ''}</span><div class="grow"><div class="title">${kinds[c.data.kind] || '•'} ${esc(c.data.name)}</div>${c.data.notes ? `<div class="meta">${linkify(c.data.notes)}</div>` : ''}<div class="meta">${file(c.data.fileId)} ${vis(c)}</div></div><button class="edit-mini" data-act="health-edit" data-item="${c.id}" aria-label="Edit">⋯</button></div>`).join('')}</div>`).join('')}
      <div class="group" style="margin-top:10px"><button class="row add" data-act="health-add" data-id="${t.id}" data-h="check">＋ Vaccination, medicine or prescription letter</button></div>
      <p class="hint">This app gives no medical advice and does not say which vaccines or medicines you need. For destination advice see <a href="${CDC}" target="_blank" rel="noopener">CDC Travelers’ Health</a> and <a href="${WHO}" target="_blank" rel="noopener">WHO travel and health</a>, and ask your doctor or a travel clinic.</p>
      <p class="hint">Travel insurance is shared with the trip by default; health insurance and the health checklist are private to you unless you switch on sharing for an item.</p>`;
  };
  // Fills an insurance form from its policy (PDF or photo). Claude reads it through the trips-read-doc
  // Supabase function; the person checks the boxes and saves. Passports, IDs and visas are never sent.
  async function policyPayload(f) {
    let b = await DB.get('blobs', f.id);
    if (!b?.blob?.size) b = await Sync.download(f.id).catch(() => null);
    if (!b?.blob?.size) throw new Error('This document is not on this device');
    let blob = b.blob, type = f.data.type || '';
    if (/image/.test(type)) {                         // a JPEG of readable size (iPhone HEIC included)
      const bmp = await createImageBitmap(blob).catch(() => { throw new Error('This picture could not be opened'); });
      const k = Math.min(1, 2000 / Math.max(bmp.width, bmp.height)), cv = document.createElement('canvas');
      cv.width = Math.round(bmp.width * k); cv.height = Math.round(bmp.height * k);
      const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height); g.drawImage(bmp, 0, 0, cv.width, cv.height);
      blob = await new Promise((r) => cv.toBlob(r, 'image/jpeg', 0.88)); type = 'image/jpeg';
      if (!blob) throw new Error('This picture could not be opened');
    } else if (/pdf/.test(type) || /\.pdf$/i.test(f.data.name || '')) type = 'application/pdf';
    else throw new Error('Only a PDF or a picture can be read');
    if (blob.size > 7 * 1024 * 1024) throw new Error('This file is over 7 MB — too big to read');
    const url = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => no(new Error('This document could not be opened')); r.readAsDataURL(blob); });
    return { type, data: url.slice(url.indexOf(',') + 1) };
  }
  async function readPolicy(f, kind) {
    if (!navigator.onLine) throw new Error('You are offline');
    const c = Sync.cfg(), token = await Sync.token?.();
    if (!c?.url || !token) throw new Error('Sign in under Settings first');
    const body = JSON.stringify({ kind, ...(await policyPayload(f)) });
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 120000);
    try {
      const r = await fetch(`${c.url.replace(/\/$/, '')}/functions/v1/trips-read-doc`, { method: 'POST', signal: ctl.signal,
        headers: { 'Content-Type': 'application/json', apikey: c.key, Authorization: `Bearer ${token}` }, body });
      if (r.status === 422) throw new Error('The document could not be opened — it may be locked with a password');
      if (!r.ok) throw new Error('Reading is not available right now');
      return await r.json();
    } catch (e) { throw e.name === 'AbortError' ? new Error('It took too long') : e instanceof TypeError ? new Error('No connection') : e; }
    finally { clearTimeout(timer); }
  }
  // Attaching a policy fills in the boxes that are empty or still hold the app's own suggestion
  function wirePolicyFill(form, tripId, c, htype) {
    const btn = $('[data-fill]', form), msg = $('#fill-msg', form); if (!btn) return;
    const typed = new Set(); let turn = 0;
    form.addEventListener('input', (e) => { if (e.target.name) typed.add(e.target.name); });
    const doc = () => { const f = store.docs.get(form.elements.fileId.value); return f && !f.deleted && !['passport', 'id', 'visa'].includes(f.data.docType) ? f : null; };
    const suggested = c ? [] : ['from', 'to', 'traveller'];
    const LABEL = { insurer: 'Insurer', policy: 'Policy no.', from: 'Cover from', to: 'Cover to', people: 'People', phone: htype === 'travel' ? '24/7 phone' : 'Int’l phone',
      medical: 'Medical', cancel: 'Cancellation', baggage: 'Baggage', claim: 'How to claim', traveller: 'Traveller', member: 'Member no.', abroad: 'Care abroad' };
    const about = '<p class="hint">Attach the policy and the boxes are filled in for you. The document is sent to Claude (Anthropic) to be read.</p>';
    const day = (v) => /^\d{4}-\d\d-\d\d$/.test(v) && !isNaN(Date.parse(v));
    // "MS POTCHANEE PANPHET" on the policy is Zara (Potchanee) on the trip
    const person = (v) => { const w = v.toLowerCase().split(/[\s,.]+/); return tripTravellers(tripId).find((x) => [x.name, x.full].some((n) => n && n.toLowerCase().split(/\s+/).every((p) => w.includes(p))))?.name || v; };
    const fill = async () => {
      const f = doc(); if (!f) return;
      const me = ++turn; btn.disabled = true;
      msg.innerHTML = '<p class="hint">⏳ Reading the policy… this can take a minute.</p>';
      try {
        const out = await readPolicy(f, htype);
        if (me !== turn || !form.isConnected) return;
        if (!out.is_policy) { msg.innerHTML = '<p class="hint">This does not look like an insurance policy, so nothing was filled in.</p>'; return; }
        const done = [], differs = [], kept = [];
        for (let [k, v] of Object.entries(out.fields || {})) {
          const el = form.elements[k]; if (!v || !el || !LABEL[k]) continue;
          if ((k === 'from' || k === 'to') && !day(v)) continue;
          if (k === 'abroad' && !/^(yes|no)$/.test(v)) continue;
          if (k === 'traveller') v = person(v);
          const cur = el.value.trim(); if (cur === v) continue;
          if (!typed.has(k) && (!cur || suggested.includes(k))) { el.value = v; el.classList.add('filled'); done.push(k); }
          else if (cur) differs.push([LABEL[k], v]);
        }
        // dates the app suggested from the trip, which the policy did not confirm
        if (!c && htype === 'travel') for (const k of ['from', 'to']) if (!day(out.fields?.[k] || '') && !typed.has(k)) { form.elements[k].value = ''; kept.push(k); }
        const missing = ['insurer', htype === 'travel' ? 'policy' : 'member', 'phone', ...kept].filter((k) => !form.elements[k].value.trim()).map((k) => LABEL[k]);
        msg.innerHTML = `<div class="preview-box" style="margin:8px 0;font-size:14px">${done.length ? '<b>✨ Filled in from the policy</b><div class="small">Check the policy number, dates and phone number against the document before you save.</div>' : '<b>Nothing new to fill in.</b>'}
          ${differs.length ? `<div class="small" style="margin-top:6px"><b>The policy says something different — your entry was kept:</b>${differs.map(([l, v]) => `<div><span>${esc(l)}</span>: <span data-no-tr>${esc(v)}</span></div>`).join('')}</div>` : ''}
          ${missing.length ? `<div class="small" style="margin-top:6px"><b>Not found in the policy:</b> ${missing.map((l) => `<span>${esc(l)}</span>`).join(', ')}</div>` : ''}</div>`;
      } catch (e) {
        if (me === turn && form.isConnected) msg.innerHTML = `<p class="hint" style="color:var(--red)"><span>${esc(e.message)}</span>. <span>Fill in the boxes by hand, or tap “Fill in from the policy” to try again.</span></p>`;
      } finally { if (me === turn) btn.disabled = false; }
    };
    form.elements.fileId.addEventListener('change', () => { turn++; btn.disabled = false; btn.hidden = !doc(); msg.innerHTML = about; fill(); });
    btn.hidden = !doc(); btn.addEventListener('click', fill); msg.innerHTML = about;
  }

  function healthForm(tripId, c, htype) {
    htype = c ? c.data.htype : htype;
    const x = c ? c.data : { traveller: myName(), kind: 'vaccination' };
    const mine = !c || isMineDoc(c);
    const defShared = htype === 'travel';
    const files = tripFiles(tripId);
    const fileSel = fld(htype === 'travel' ? 'Policy PDF' : htype === 'health' ? 'Card / policy' : 'Linked document', sel('fileId', [['', 'None'], ...files.map((f) => [f.id, (isPrivate(f) ? '🔒 ' : '') + (f.data.title || f.data.name)])], x.fileId || ''));
    const bodies = {
      travel: `<div class="group">${fld('Insurer', inp('insurer', x.insurer, 'autofocus'))}${fld('Policy no.', inp('policy', x.policy, 'autocapitalize="characters"'))}
        ${fld('Cover from', inp('from', x.from || getTrip(tripId).data.start || '', 'type="date"'))}${fld('Cover to', inp('to', x.to || getTrip(tripId).data.end || '', 'type="date"'))}
        ${fld('People', inp('people', x.people, 'placeholder="Who is covered"'))}${fld('24/7 phone', inp('phone', x.phone, 'type="tel" placeholder="+44 …"'))}</div>
        <h2 class="section">Cover limits</h2><div class="group">${fld('Medical', inp('medical', x.medical, 'placeholder="e.g. €1,000,000"'))}${fld('Cancellation', inp('cancel', x.cancel))}${fld('Baggage', inp('baggage', x.baggage))}</div>
        <div class="group" style="margin-top:12px">${fld('How to claim', `<textarea name="claim" rows="3" placeholder="Steps, website, email">${esc(x.claim || '')}</textarea>`, 'stack')}${fileSel}</div>`,
      health: `<div class="group">${fld('Insurer', inp('insurer', x.insurer, 'autofocus'))}${travellerField(tripId, x.traveller)}${fld('Member no.', inp('member', x.member))}
        ${fld('Cover from', inp('from', x.from, 'type="date"'))}${fld('Cover to', inp('to', x.to, 'type="date"'))}
        ${fld('Int’l phone', inp('phone', x.phone, 'type="tel"'))}${fld('Care abroad', sel('abroad', [['', 'Not sure'], ['yes', 'Yes, covered'], ['no', 'No']], x.abroad || ''))}${fld('Notes', `<textarea name="notes" rows="3">${esc(x.notes || '')}</textarea>`, 'stack')}${fileSel}</div>`,
      check: `<div class="chips" id="hc-kinds">${[['vaccination', '💉 Vaccination'], ['medicine', '💊 Medicine'], ['prescription', '📄 Prescription / letter'], ['other', '• Other']].map(([k, l]) => `<button type="button" class="chip ${k === x.kind ? 'on' : ''}" data-k="${k}">${l}</button>`).join('')}</div><input type="hidden" name="kind" value="${esc(x.kind || 'other')}">
        <div class="group">${fld('Name', inp('name', x.name, 'autofocus placeholder="As written by your doctor"'))}${travellerField(tripId, x.traveller)}${fld('Notes', `<textarea name="notes" rows="2" placeholder="Date given, dose as prescribed, where it is packed…">${esc(x.notes || '')}</textarea>`, 'stack')}${fileSel}</div>`,
    };
    sheet({
      title: { travel: 'Travel insurance', health: 'Health insurance', check: 'Health checklist item' }[htype],
      body: bodies[htype] + `<div class="toolbar"><button type="button" class="btn" data-scan>＋ Add a document</button>${htype !== 'check' && mine ? '<button type="button" class="btn" data-fill hidden>✨ Fill in from the policy</button>' : ''}</div>${htype !== 'check' ? '<div id="fill-msg" role="status"></div>' : ''}` + (mine ? shareSwitch(c ? !isPrivate(c) : defShared, 'Share with trip members', htype === 'travel' ? 'On by default so everyone travelling can find the policy and the emergency number.' : 'Off by default: only you see it.') : ''),
      onOpen(form) {
        $('#hc-kinds', form)?.addEventListener('click', (e) => { const b = e.target.closest('[data-k]'); if (!b) return; form.elements.kind.value = b.dataset.k; $$('#hc-kinds .chip', form).forEach((y) => y.classList.toggle('on', y === b)); });
        $('[data-scan]', form).addEventListener('click', () => uploadSheet(tripId, { docType: htype === 'travel' ? 'insurance' : 'health', title: form.elements.insurer?.value || form.elements.name?.value || '' }, (ids) => {
          const s = form.elements.fileId, f = store.docs.get(ids[0]);
          s.insertAdjacentHTML('beforeend', `<option value="${f.id}">${isPrivate(f) ? '🔒 ' : ''}${esc(f.data.title || f.data.name)}</option>`); s.value = f.id;
          s.dispatchEvent(new Event('change', { bubbles: true }));
        }));
        wirePolicyFill(form, tripId, c, htype);
      },
      async onSave(v, form) {
        if (c && !mine && isPrivate(c)) { toast(`Only ${nameOf(tripId, c.user_id) || 'the person who added it'} can change this`); return false; }
        const data = { htype };
        for (const [k, val] of Object.entries(v)) if (k !== 'shared') data[k] = String(val).trim();
        if (!(data.insurer || data.name || data.policy)) { toast(htype === 'check' ? 'Give it a name' : 'Add the insurer'); return false; }
        if (data.from && data.to && data.to < data.from) { toast('Cover end is before cover start'); return false; }
        const vis = form.elements.shared ? (form.elements.shared.checked ? 'trip' : 'private') : null;
        if (!c) await newItem(tripId, 'health', { ...data, done: false }, vis || (defShared ? 'trip' : 'private'));
        else { await updateItem(c.id, (d) => Object.assign(d, data)); if (vis && mine) await setVisibility(store.docs.get(c.id), vis); }
        // the card or policy belongs to the same person as the entry, so they can open it too
        const lf = htype === 'health' && data.traveller && store.docs.get(data.fileId);
        if (lf && !lf.deleted && isMineDoc(lf) && isPrivate(lf) && !lf.data.traveller) await saveDoc({ ...lf, data: { ...lf.data, traveller: data.traveller } });
        render();
      },
      onDelete: c && mine ? async () => { await saveDoc({ ...store.docs.get(c.id), deleted: true }); render(); } : null,
    });
  }

  const tripOfItem = (el) => el.dataset.id || store.docs.get(el.dataset.item)?.data.tripId;
  Object.assign(ACTIONS, {
    'open-file': (el) => openFile(el.dataset.file),
    'file-pick': (el) => { picking = { trip: el.dataset.id, hash: location.hash, ids: new Set() }; render(); },
    'file-pick-expired': (el) => { picking = { trip: el.dataset.id, hash: location.hash, ids: new Set(tripFiles(el.dataset.id).filter((f) => expiredOn(f) && canDelete(f)).map((f) => f.id)) }; render(); },
    'file-pick-cancel': () => { picking = null; render(); },
    'file-pick-toggle': (el) => {
      const f = store.docs.get(el.dataset.file); if (!picking || !f) return;
      if (!canDelete(f)) { toast(isPrivate(f) ? 'Only the person who added it can delete it' : 'View only — you cannot delete it'); return; }
      picking.ids.has(f.id) ? picking.ids.delete(f.id) : picking.ids.add(f.id); render();
    },
    'file-pick-delete': async () => {
      const fs = [...(picking?.ids || [])].map((id) => store.docs.get(id)).filter(Boolean);
      if (!fs.length || !confirm(deleteWarning(fs))) return;
      const n = await deleteFiles(fs.map((f) => f.id)); picking = null; render(); toast(`Deleted ${n}`);
    },
    'doc-upload': (el) => uploadSheet(el.dataset.id),
    'dc-template': (el) => applyTemplate(el.dataset.id),
    'dc-add': (el) => checkForm(el.dataset.id),
    'dc-fill-all': async (el) => {
      const t = getTrip(el.dataset.id), photos = toRead(t);
      if (photos.length) { toast('Reading the passport photo on this device…', 60000); for (const d of photos) await MyDocs.fillFromPhoto(d).catch((e) => console.warn('passport read', e)); }
      const list = fillable(t);
      if (!list.length) { toast('Could not read the code lines on the passport photo. Open the passport in My documents and type the number and expiry, or link a sharper, straight photo.', 6000); render(); return; }
      for (const [c, v] of list) await updateItem(c.id, (d) => Object.assign(d, v));
      render(); toast(`Filled in ${list.length} from My documents. Compare each number with the passport${photos.length ? ' (read from a photo: L and 1, S and 8 can be misread)' : ''}.`, 6000);
    },
    'dc-edit': (el) => { const c = store.docs.get(el.dataset.item); checkForm(c.data.tripId, c); },
    'dc-toggle': async (el, e) => { if (e.target.closest('.edit-mini, [data-act=open-file], a')) return; await updateItem(el.dataset.item, (d) => { d.packed = !d.packed; }); render(); },
    'dc-save-template': (el) => saveTemplate(checks(el.dataset.id).map((c) => ({ text: c.data.text, cat: 'Documents' })).filter((x, i, a) => a.findIndex((y) => y.text.toLowerCase() === x.text.toLowerCase()) === i), 'documents'),
    'health-add': (el) => healthForm(el.dataset.id, null, el.dataset.h),
    'health-edit': (el, e) => { if (e.target.closest('.copy-btn, a, [data-act=open-file]') && !e.target.closest('.edit-mini')) return; const c = store.docs.get(el.dataset.item); healthForm(tripOfItem(el), c); },
    'hc-toggle': async (el, e) => { if (e.target.closest('.edit-mini, [data-act=open-file], a')) return; await updateItem(el.dataset.item, (d) => { d.done = !d.done; }); render(); },
  });
  STOP.push('dc-edit', 'health-edit');

  // Tickets and boarding passes, one tap from the trip's front page (they open offline)
  function passesStrip(t) {
    const fs = tripFiles(t.id).filter((f) => PASS_TYPES.includes(f.data.docType));
    if (!fs.length) return '';
    return `<div class="passes" role="group" aria-label="Tickets and boarding passes">${fs.map((f) => `<button class="pass-chip" data-act="open-file" data-file="${f.id}">${typeOf(f.data.docType)[1]} ${esc(f.data.title || f.data.traveller || typeOf(f.data.docType)[2])}${f.data.title && f.data.traveller ? ' · ' + esc(f.data.traveller) : ''}</button>`).join('')}</div>`;
  }

  return { uploadSheet, openFile, saveFiles, ownCopy, readProblem, deleteFiles, deleteWarning, coverSpan, coverGap, passesStrip, TYPES, PRIVATE_TYPES };
})();
