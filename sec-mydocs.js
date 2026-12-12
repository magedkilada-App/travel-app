/* My documents: passports, IDs, visas, licences and insurance kept ONCE per person and shown on every trip
   whose travellers include the person they belong to, with their expiry or cover checked against that trip.
   Each document is a personal row (kind 'template', no trip, data.type 'mydoc'): the database releases it only
   to the person who added it, it follows them to their other devices, and it never reaches the trip, the
   other members or Claude. A copy of the document itself (photo or PDF) can be linked from any trip's files. */
'use strict';
const MyDocs = (() => {
  const KINDS = [['passport', '🛂', 'Passport'], ['id', '🪪', 'ID card'], ['visa', '📑', 'Visa or residence permit'], ['licence', '🚗', 'Driving licence'],
    ['health', '🏥', 'Health insurance'], ['travel', '🛡', 'Travel insurance (yearly)'], ['other', '📎', 'Other document']];
  const INSURANCE = ['health', 'travel'];
  const kindOf = (k) => KINDS.find((x) => x[0] === k) || KINDS[KINDS.length - 1];
  const day = (iso) => fmtDay(iso, { day: 'numeric', month: 'short', year: 'numeric' });
  const low = (v) => String(v || '').trim().toLowerCase();

  // Mine, plus those another traveller keeps for me (the database lets me read them, never change them)
  const all = () => [...store.docs.values()].filter((d) => d.kind === 'template' && !d.deleted && d.data?.type === 'mydoc' && (isMineDoc(d) || forMe(d)))
    .sort((a, b) => (low(a.data.person) || '~').localeCompare(low(b.data.person) || '~') || KINDS.findIndex((k) => k[0] === a.data.dtype) - KINDS.findIndex((k) => k[0] === b.data.dtype));
  const personOf = (x) => (x.person || '').trim() || myName();
  // The names I go by: my login name (and its first word) and my name as a member of each of my trips
  function myNames() {
    const out = new Set([low(myName()), low(myName()).split(/\s+/)[0], low(Sync.state.email), low(Sync.state.email).split('@')[0]]);
    for (const t of trips()) {
      const m = Sync.membersOf(t.id).find((x) => x.user_id === Sync.state.userId); if (m) out.add(low(memberName(m)));
      const tr = travellerForUser(t.id, Sync.state.userId); if (tr) [tr.name, tr.full].forEach((n) => n && out.add(low(n)));
    }
    out.delete(''); return out;
  }
  const isMe = (name) => myNames().has(low(name));
  // Which of a trip's travellers is me
  function meOn(t) {
    const linked = travellerForUser(t.id, Sync.state.userId); if (linked) return linked;
    const tr = t.data.travellers || [], mine = myNames();
    const hit = tr.find((p) => [p.name, p.full, ...(p.aka || [])].some((n) => n && mine.has(low(n))));
    if (hit) return hit;
    // one traveller who is none of the trip's other members: on my own trip, that is me
    const others = new Set(Sync.membersOf(t.id).filter((m) => m.user_id !== Sync.state.userId).map((m) => low(memberName(m))));
    return tr.length === 1 && ![tr[0].name, tr[0].full].some((n) => n && others.has(low(n))) ? tr[0] : null;
  }
  const trips = () => [...store.docs.values()].filter((d) => d.kind === 'trip' && !d.deleted);
  // A member of any of my trips, by user id or by name (as a member or as a traveller on that trip)
  function userName(uid) { for (const t of trips()) { const m = Sync.membersOf(t.id).find((x) => x.user_id === uid); if (m) return memberName(m); } return 'another traveller'; }
  function userOf(name) {
    const n = low(name); if (!n || n === low(myName())) return null;
    const ids = new Set();
    for (const t of trips()) for (const m of Sync.membersOf(t.id)) {
      if (m.user_id === Sync.state.userId) continue;
      const tr = travellerForUser(t.id, m.user_id) || travellerOf(t.id, memberName(m));
      if ([...memberKeys(m), tr?.name, tr?.full, ...(tr?.aka || [])].some((v) => v && low(v) === n) || (travellerOf(t.id, name) && travellerOf(t.id, name) === tr)) ids.add(m.user_id);
    }
    return ids.size === 1 ? [...ids][0] : null;
  }
  // The one other person this document is for, so they can read it on their own devices
  const forUser = (d) => { const p = people(d.data); return p.length === 1 ? userOf(p[0]) : null; };
  const people = (x) => personOf(x).split(/\s*[,&+]\s*|\s+and\s+/i).map((s) => s.trim()).filter(Boolean);
  const title = (x) => x.name || kindOf(x.dtype)[2];

  // The trip's name for one of the document's people, or null when that person is not travelling
  function onTrip(t, name) {
    const tr = t.data.travellers || [];
    if (!tr.length) return isMe(name) ? name : null;   // no traveller list yet: my own documents
    const hit = travellerOf(t.id, name) || tr.find((p) => [p.name, p.full, ...(p.aka || [])].some((n) => n && low(n) === low(name))) || (isMe(name) ? meOn(t) : null);
    return hit ? hit.name : null;
  }
  const forTrip = (t, kinds) => all().filter((d) => (!kinds || kinds.includes(d.data.dtype)) && people(d.data).some((n) => onTrip(t, n)));
  // One traveller's saved document of a kind on this trip (the one valid longest), to fill in a checklist entry
  function forTraveller(t, name, dtype) {
    const want = low(onTrip(t, name || myName()) || name || myName());
    return forTrip(t, [dtype]).filter((d) => people(d.data).some((n) => low(onTrip(t, n)) === want))
      .sort((a, b) => (b.data.expiry || '').localeCompare(a.data.expiry || ''))[0] || null;
  }
  // What kind of document a checklist entry is about, from its text ("Passport", "Visa for Japan"…)
  const dtypeOf = (text) => /passport|جواز|หนังสือเดินทาง/i.test(text) ? 'passport' : /\bvisa\b|residence|permit|วีซ่า/i.test(text) ? 'visa'
    : /licen[cs]e|driving|ใบขับขี่/i.test(text) ? 'licence' : /\bid\b|identity|national|บัตรประชาชน/i.test(text) ? 'id' : null;

  // { level: 'red' | 'orange' | 'ok' | '', text }
  function check(t, x) {
    const start = t.data.start || todayISO(), end = t.data.end || start;
    if (INSURANCE.includes(x.dtype)) {
      const until = x.expiry, from = x.from;
      if (!until && !from) return { level: '', text: 'Add the cover dates to check them against this trip.' };
      const who = people(x).map((n) => onTrip(t, n)).filter(Boolean).join(', ');
      const span = Docs.coverSpan(t, { people: who });
      const s = span.start || start, e = span.end || end;
      const range = `${from ? day(from) : '…'} – ${until ? day(until) : '…'}`;
      if (until && until < s) return { level: 'red', text: `Cover ended ${day(until)}, before ${span.who ? span.who + '’s travel' : 'the trip'}.` };
      if ((from && from > s) || (until && until < e)) return { level: 'red', text: `Cover (${range}) does not span ${span.who ? span.who + '’s travel dates' : 'the whole trip'} (${fmtRange(s, e)}).` };
      if (x.dtype === 'health' && x.abroad === 'no') return { level: 'orange', text: 'Covers the dates, but not care abroad. Consider travel insurance.' };
      if (x.dtype === 'health' && x.abroad !== 'yes') return { level: 'orange', text: 'Covers the dates. Check with the insurer that it pays for care abroad.' };
      return { level: 'ok', text: `✓ Covers ${span.who ? span.who + '’s travel dates' : 'the whole trip'}` };
    }
    if (!x.expiry) return { level: '', text: 'Add the expiry date to check it against this trip.' };
    if (x.expiry < start) return { level: 'red', text: `Expired ${day(x.expiry)}, before the trip starts.` };
    if (x.expiry <= end) return { level: 'red', text: `Expires ${day(x.expiry)}, during the trip.` };
    const months = daysBetween(end, x.expiry) / 30.4;
    if (x.dtype === 'passport' && months < 6) return { level: 'red', text: `Valid until ${day(x.expiry)}: only ${months < 1 ? 'days' : Math.floor(months) + ' month' + (Math.floor(months) === 1 ? '' : 's')} after the trip. Many countries refuse passports with less than 3–6 months left.` };
    if (months < 12) return { level: 'orange', text: `Valid until ${day(x.expiry)}, ${months < 1 ? 'less than a month' : Math.floor(months) + ' month' + (Math.floor(months) === 1 ? '' : 's')} after the trip.` };
    return { level: 'ok', text: `Valid until ${day(x.expiry)}` };
  }
  const COLOR = { red: 'var(--red)', orange: 'var(--orange)', ok: 'var(--green)', '': 'var(--muted, #8e8e93)' };
  const fileChip = (id) => { const f = id && store.docs.get(id); return f && !f.deleted ? `<button class="chip small" data-act="open-file" data-file="${f.id}">${isPrivate(f) ? '🔒' : '📎'} ${esc(f.data.title || f.data.name)}</button>` : ''; };
  const lockNote = (d) => !isMineDoc(d) ? `🔒 kept by ${esc(userName(d.user_id))} for you` : d.for_user ? `🔒 you and ${esc(userName(d.for_user))}` : '🔒 only you';
  const numberLine = (x) => x.number ? `<div class="conf"><code>${esc(x.number)}</code><button class="copy-btn" data-act="copy" data-text="${esc(x.number)}">Copy</button></div>` : '';

  function card(d, t) {
    const x = d.data, [, icon] = kindOf(x.dtype), c = t ? check(t, x) : null;
    const who = t ? people(x).map((n) => onTrip(t, n) || n).join(', ') : people(x).map((n) => isMe(n) ? 'You' : n).join(', ');
    const dates = INSURANCE.includes(x.dtype) ? (x.from || x.expiry ? `Cover ${fmtRange(x.from, x.expiry)}` : '') : x.expiry ? `Expires ${day(x.expiry)}` : '';
    return `<div class="row" data-act="mydoc-edit" data-item="${d.id}" role="button" tabindex="0"><span class="lead">${icon}</span><div class="grow">
      <div class="title"><b>${esc(title(x))}</b> <span class="muted small">· ${esc(who)}</span></div>
      ${numberLine(x)}
      ${c ? `<div class="meta" style="color:${COLOR[c.level]}">${c.level === 'red' || c.level === 'orange' ? '⚠️ ' : ''}${esc(c.text)}</div>` : dates ? `<div class="meta">${esc(dates)}</div>` : ''}
      ${x.phone ? `<div class="meta"><a href="tel:${esc(x.phone.replace(/[^\d+]/g, ''))}" onclick="event.stopPropagation()">📞 ${esc(x.phone)}</a></div>` : ''}
      ${x.notes ? `<div class="meta" style="white-space:pre-line">${linkify(x.notes)}</div>` : ''}
      <div class="meta">${fileChip(x.fileId)} ${lockNote(d)}</div></div></div>`;
  }

  // The block at the top of a trip's Documents or Health & insurance section
  function tripHTML(t, kinds, heading) {
    if (!Sync.state.userId) return '';
    const list = forTrip(t, kinds), more = offer(t).filter((c) => kinds.includes(c.dtype));
    return `<h2 class="section">${esc(heading)}</h2>
      <div class="group">${list.map((d) => card(d, t)).join('')}${more.length ? `<button class="row add" data-act="mydoc-import" data-trip="${t.id}">＋ Bring in ${esc(whoList(more))}’s from your other trips</button>` : ''}${list.length || more.length ? '' : `<div class="row muted small" style="cursor:default">None of your saved documents belong to this trip’s travellers yet.</div>`}
        <a class="row add" href="#/mydocs/${t.id}">${list.length ? 'Open My documents' : '＋ Add to My documents'}</a></div>
      <p class="hint">From <a href="#/mydocs">My documents</a>: kept once, shown on every trip of the person they belong to. Only the person who added a document and the person it belongs to can see it.</p>`;
  }
  // Problems worth seeing on the trip's home page
  function homeWarning(t) {
    if (!Sync.state.userId) return '';
    const bad = forTrip(t).map((d) => ({ d, c: check(t, d.data) })).filter((r) => r.c.level === 'red' || r.c.level === 'orange');
    if (!bad.length) return '';
    const sec = (d) => INSURANCE.includes(d.data.dtype) ? 'health' : 'documents';
    return `<div class="group" style="margin-bottom:12px">${bad.map(({ d, c }) => `<a class="row" href="#/trip/${t.id}/${sec(d)}"><span class="lead">${kindOf(d.data.dtype)[1]}</span><div class="grow">
      <div class="title"><b>${esc(title(d.data))}</b> <span class="muted small">· ${esc(people(d.data).map((n) => onTrip(t, n) || n).join(', '))}</span></div>
      <div class="meta" style="color:${COLOR[c.level]}">⚠️ ${esc(c.text)}</div></div><span class="chev"></span></a>`).join('')}</div>`;
  }

  // The page itself (#/mydocs)
  function view(tripId) {
    const t = tripId && getTrip(tripId);
    if (!Sync.state.userId) return `<div class="topbar"><a class="back" href="#/settings">Settings</a></div><h1 class="large">My documents</h1>
      <p class="hint">Sign in under Settings to keep your passport, ID and insurance once and see them on every trip.</p>`;
    const list = t ? forTrip(t) : all(), byWho = {};
    list.forEach((d) => { const k = people(d.data).map((n) => isMe(n) ? 'You' : n).join(', '); (byWho[k] = byWho[k] || []).push(d); });
    const others = offer(t || null);
    return `<div class="topbar">${t ? `<a class="back" href="#/trip/${t.id}/documents">${esc(t.data.name)}</a>` : '<a class="back" href="#/settings">Settings</a>'}</div>
      <h1 class="large" style="margin-top:8px">My documents</h1>
      ${t ? `<p class="hint" style="margin-top:0">Only those of the people on <b>${esc(t.data.name)}</b>. <a href="#/mydocs">Show all</a></p>` : ''}
      <p class="hint">Passports, IDs, visas, licences and insurance, kept once. Yours are brought in by themselves from any trip you typed or photographed them on. Each shows up on every trip its person travels on, checked against that trip’s dates. Only the person who added a document and the person it belongs to can see it: not the other people on a trip, and not Claude.</p>
      ${Object.entries(byWho).map(([who, l]) => `<div class="sub" style="margin:12px 4px 6px">${esc(who)}</div><div class="group">${l.map((d) => card(d)).join('')}</div>`).join('')
        || '<div class="group"><div class="row muted small" style="cursor:default">Nothing saved yet.</div></div>'}
      <div class="toolbar"><button class="btn primary" data-act="mydoc-add">＋ Add a document</button>${unread(list).length ? `<button class="btn" data-act="mydoc-read-all"${t ? ` data-trip="${t.id}"` : ''}>🔍 Read ${unread(list).length} passport${unread(list).length === 1 ? '' : 's'} from the photo</button>` : ''}${others.length ? `<button class="btn" data-act="mydoc-import"${t ? ` data-trip="${t.id}"` : ''}>Bring in ${esc(whoList(others))}’s (${others.length}) from my trips</button>` : ''}</div>
      <p class="hint">Everyone on your trips can keep their own documents here. You can also add a relative’s (type their name as on the trip): if they have their own login on one of your trips, they see it too, but only you can change it.</p>`;
  }

  // The two lines of <<< code at the bottom of a passport (ICAO 9303, TD3), checked with its own check digits.
  // Read on this device (Ocr: Tesseract.js); the picture never leaves it. Null unless every check digit agrees.
  function mrz(text) {
    const val = (str) => [...str].reduce((sum, ch, i) => sum + (ch === '<' ? 0 : /\d/.test(ch) ? +ch : ch.charCodeAt(0) - 55) * [7, 3, 1][i % 3], 0) % 10;
    const digits = (str) => str.replace(/O|Q|D/g, '0').replace(/[IL|]/g, '1').replace(/Z/g, '2').replace(/S/g, '5').replace(/G/g, '6').replace(/B/g, '8');
    const date = (yymmdd, future) => { const y = +yymmdd.slice(0, 2), yyyy = future ? 2000 + y : (y > new Date().getFullYear() % 100 ? 1900 + y : 2000 + y); return `${yyyy}-${yymmdd.slice(2, 4)}-${yymmdd.slice(4, 6)}`; };
    const lines = String(text || '').toUpperCase().replace(/[«‹]/g, '<').split('\n').map((l) => l.replace(/\s+/g, '')).filter((l) => l.length >= 28);
    for (const raw of lines) for (let i = 0; i + 28 <= raw.length; i++) {
      const L = raw.slice(i, i + 28);
      const letters = (str) => str.replace(/0/g, 'O').replace(/1/g, 'I').replace(/2/g, 'Z').replace(/5/g, 'S').replace(/8/g, 'B');
      if (!/^[A-Z<]{3}$/.test(letters(L.slice(10, 13)))) continue;
      const dob = digits(L.slice(13, 19)), c2 = digits(L[19]), exp = digits(L.slice(21, 27)), c3 = digits(L[27]);
      if (!/^\d{6}$/.test(dob) || !/^\d{6}$/.test(exp) || val(dob) !== +c2 || val(exp) !== +c3) continue;
      const n9 = L.slice(0, 9), pad = n9.replace(/[KL]+$/, (m) => '<'.repeat(m.length));   // a filler < read as K or L
      for (const num of [n9, n9.replace(/O/g, '0'), n9.replace(/0/g, 'O'), pad, pad.replace(/O/g, '0')]) {
        if (val(num) === +digits(L[9])) return { number: num.replace(/</g, ''), expiry: date(exp, true) };
      }
    }
    return null;
  }
  async function blobOf(id) {
    let b = await DB.get('blobs', id);
    if (!b?.blob?.size) { try { b = await Sync.download(id); } catch { b = null; } }
    return b?.blob?.size ? b.blob : null;
  }
  // Number and expiry from a passport photo, read on this device: { number, expiry } or null
  // The check digit cannot tell apart characters whose values differ by a multiple of 10 (L/1, S/8, G/6, Z/5, U/0…),
  // so a misread number can still pass it. The number is also printed in the page's text: when a word there matches
  // character for character up to those look-alikes, that spelling is used and the number counts as confirmed.
  // { number, expiry, sure } or null.
  const same10 = (ch) => ch === '<' ? '<' : String((/\d/.test(ch) ? +ch : ch.charCodeAt(0) - 55) % 10);
  async function readPassport(blob) {
    let r = null;
    for (const t of await Ocr.mrzTexts(blob)) { r = mrz(t); if (r) break; }
    const page = await Ocr.read(blob, true).catch(() => '');
    if (!r) r = mrz(page);
    if (!r) return null;
    const key = [...r.number].map(same10).join('');
    const words = String(page).toUpperCase().match(/[A-Z0-9]{6,9}/g) || [];
    const hit = words.find((w) => w === r.number) || words.find((w) => w.length === r.number.length && /[A-Z]/.test(w) && /\d/.test(w) && [...w].map(same10).join('') === key);
    return { ...r, number: hit || r.number, sure: !!hit };
  }
  // My passports that have a photo but no number or expiry typed: read them and save what was read
  const unread = (list) => list.filter((d) => isMineDoc(d) && d.data.dtype === 'passport' && (!d.data.number || !d.data.expiry)
    && /^image\//.test(store.docs.get(d.data.fileId)?.data.type || ''));
  async function fillFromPhoto(d) {
    const blob = await blobOf(d.data.fileId); if (!blob) return null;
    const r = await readPassport(blob); if (!r) return null;
    const cur = store.docs.get(d.id), data = { ...cur.data };
    if (!data.number) data.number = r.number;
    if (!data.expiry) data.expiry = r.expiry;
    if (!r.sure && !/check the number/i.test(data.notes || '')) data.notes = [data.notes, 'Number read from the photo: check it against the passport.'].filter(Boolean).join('\n');
    await saveDoc({ ...cur, data });
    return r;
  }
  async function readAll(list) {
    const todo = unread(list); let ok = 0;
    toast(`Reading ${todo.length} passport photo${todo.length === 1 ? '' : 's'} on this device…`, 60000);
    for (const d of todo) { try { if (await fillFromPhoto(d)) ok++; } catch (e) { console.warn('passport read', e); } }
    toast(ok ? `Filled in ${ok} of ${todo.length} from the photo${todo.length === 1 ? '' : 's'}. Compare each number with the passport: L and 1, S and 8 can be misread.` : 'Could not read the code lines on the photo. Open the passport and type the number and expiry, or link a sharper, straight photo.', 6000);
    render();
  }
  // Fill in the number and expiry from the linked photo (only empty fields; the person checks and saves)
  async function readPhoto(form, msg) {
    const f = store.docs.get(form.elements.fileId.value);
    if (!f || !/^image\//.test(f.data.type || '')) { msg.textContent = 'Link a photo of the passport’s photo page first.'; return; }
    msg.textContent = 'Reading the passport on this device…';
    try {
      const blob = await blobOf(f.id); if (!blob) { msg.textContent = 'The photo is not on this device yet. Open it once, then try again.'; return; }
      const r = await readPassport(blob);
      if (!r) { msg.textContent = 'Could not read the two code lines at the bottom of the photo page. Type the number and expiry, or try a sharper, straight photo.'; return; }
      const set = [];
      if (!form.elements.number.value.trim()) { form.elements.number.value = r.number; set.push('number'); }
      if (!form.elements.expiry.value) { form.elements.expiry.value = r.expiry; set.push('expiry'); }
      msg.textContent = (set.length ? `✓ Filled in the ${set.join(' and ')} from the photo. Check them, then Save.` : `Read ${r.number}, expiring ${day(r.expiry)}: already filled in.`) + (r.sure ? '' : ` Compare the number with the passport: L and 1, S and 8, G and 6, Z and 5 can be misread.`);
    } catch (e) { msg.textContent = e.message || 'Could not read the photo.'; }
  }
  // My files on any trip, to link a scan or photo of the document
  const myFiles = () => [...store.docs.values()].filter((f) => f.kind === 'file' && !f.deleted && isMineDoc(f))
    .sort((a, b) => (b.data.added || 0) - (a.data.added || 0));
  function readOnly(d) {
    sheet({ title: title(d.data), body: `<div class="group">${card(d)}</div><p class="hint">${esc(userName(d.user_id).replace(/^./, (c) => c.toUpperCase()))} keeps this document for you. Ask them to change it, or add your own copy with ＋ Add a document.</p>` });
  }
  function editor(d, pre = {}) {
    if (d && !isMineDoc(d)) return readOnly(d);
    const x = d ? d.data : { dtype: 'passport', name: '', person: myName(), number: '', from: '', expiry: '', phone: '', abroad: '', notes: '', fileId: '', ...pre };
    const names = [...new Set([myName(), ...(getPrefs().travellers || []).map((p) => p.name)])].filter(Boolean);
    const files = myFiles();
    const trip = (f) => getTrip(f.data.tripId)?.data.name || '';
    sheet({
      title: d ? title(x) : 'Add a document',
      body: `<div class="group">
          ${fld('Type', sel('dtype', KINDS.map(([k, i, l]) => [k, `${i} ${l}`]), x.dtype))}
          ${fld('Name', inp('name', x.name, 'placeholder="Optional, e.g. Egyptian passport, or the insurer"'))}
          ${fld('Whose', inp('person', x.person || myName(), 'list="mydoc-people" placeholder="Name as on your trips"') + `<datalist id="mydoc-people">${names.map((n) => `<option value="${esc(n)}">`).join('')}</datalist>`)}
          ${fld('Number', inp('number', x.number, 'placeholder="Document, policy or member number" autocapitalize="characters"'))}
          ${fld('Valid from', inp('from', x.from, 'type="date"'))}
          ${fld('Expires / cover ends', inp('expiry', x.expiry, 'type="date"'))}
          <div data-ins>${fld('Phone', inp('phone', x.phone, 'type="tel" placeholder="Insurer’s 24/7 or international number"'))}
          ${fld('Care abroad', sel('abroad', [['', 'Not sure'], ['yes', 'Covered'], ['no', 'Not covered']], x.abroad || ''))}</div>
          ${fld('Copy', sel('fileId', [['', files.length ? 'None' : 'No files yet: add one on a trip first'], ...files.map((f) => [f.id, `${f.data.title || f.data.name}${trip(f) ? ' · ' + trip(f) : ''}`])], x.fileId || ''))}
          <div class="row" data-copy-tools style="gap:8px;flex-wrap:wrap"><button type="button" class="btn" data-view-copy>👁 View the copy</button><button type="button" class="btn" data-read-copy>🔍 Read number and expiry from the photo</button></div>
          <div class="row small" data-read-msg role="status" style="cursor:default;display:none"></div>
          ${fld('Notes', `<textarea name="notes" rows="2">${esc(x.notes || '')}</textarea>`)}
        </div>
        <p class="hint">Private to you. For insurance, “Valid from” and “Expires” are the cover dates. Several people on one policy: separate the names with commas.</p>`,
      onOpen(form, close) {
        const msg = $('[data-read-msg]', form), say = (t) => { msg.style.display = t ? '' : 'none'; msg.textContent = t; };
        const sync = () => {
          $('[data-ins]', form).style.display = INSURANCE.includes(form.elements.dtype.value) ? '' : 'none';
          const f = store.docs.get(form.elements.fileId.value), pic = f && /^image\//.test(f.data.type || '');
          $('[data-copy-tools]', form).style.display = f ? '' : 'none';
          $('[data-read-copy]', form).style.display = pic && form.elements.dtype.value === 'passport' ? '' : 'none';
        };
        form.elements.dtype.addEventListener('change', sync); form.elements.fileId.addEventListener('change', sync); sync();
        $('[data-view-copy]', form).addEventListener('click', () => { const id = form.elements.fileId.value; if (id) Docs.openFile(id); });
        const read = () => readPhoto(form, { set textContent(t) { say(t); } });
        $('[data-read-copy]', form).addEventListener('click', read);
        // a passport with only a photo: read it straight away
        const f = store.docs.get(form.elements.fileId.value);
        if (form.elements.dtype.value === 'passport' && f && /^image\//.test(f.data.type || '') && !form.elements.number.value && !form.elements.expiry.value) read();
      },
      async onSave(v) {
        const data = { type: 'mydoc', dtype: v.dtype, name: v.name.trim(), person: v.person.trim() || myName(), number: v.number.trim(), from: v.from || '', expiry: v.expiry || '',
          phone: INSURANCE.includes(v.dtype) ? v.phone.trim() : '', abroad: v.dtype === 'health' ? v.abroad : '', notes: v.notes.trim(), fileId: v.fileId || '' };
        if (v.from && v.expiry && v.from > v.expiry) { toast('“Valid from” is after the end date'); return false; }
        const doc = d ? { ...store.docs.get(d.id), data: { ...d.data, ...data } } : { id: uid(), kind: 'template', deleted: false, data };
        doc.visibility = 'private'; doc.for_user = forUser(doc);
        await saveDoc(doc);
        // a linked scan of someone else's document: file it under their name so they can open it too
        const f = data.fileId && store.docs.get(data.fileId);
        if (doc.for_user && f && !f.deleted && isMineDoc(f) && isPrivate(f) && !f.data.traveller) await saveDoc({ ...f, data: { ...f.data, traveller: people(data)[0] } });
        render();
      },
      onDelete: d ? async () => { await saveDoc({ ...store.docs.get(d.id), deleted: true }); render(); toast('Removed from My documents'); } : null,
      deleteLabel: 'Remove',
    });
  }

  // Documents and insurance I already typed into my trips, not yet in My documents
  // (a document I removed from My documents is not offered again)
  function importable() {
    const kept = [...store.docs.values()].filter((d) => d.kind === 'template' && d.data?.type === 'mydoc' && isMineDoc(d));
    const have = new Set(kept.map((d) => `${d.data.dtype}|${low(personOf(d.data))}|${low(d.data.number) || d.data.expiry}`));
    const kinds = new Set(kept.map((d) => `${d.data.dtype}|${low(personOf(d.data))}`));
    const linked = new Set(kept.map((d) => d.data.fileId).filter(Boolean));
    const out = [];
    for (const it of store.docs.values()) {
      if (it.kind !== 'item' || it.deleted || !isMineDoc(it) || !getTrip(it.data?.tripId)) continue;
      const x = it.data, t = getTrip(x.tripId);
      let c = null;
      if (x.section === 'doccheck' && (x.expiry || x.number)) {
        const k = /passport|جواز/i.test(x.text) ? 'passport' : /\bvisa\b|residence|permit/i.test(x.text) ? 'visa' : /licen[cs]e|driving/i.test(x.text) ? 'licence' : /\bid\b|identity|national/i.test(x.text) ? 'id' : 'other';
        if (k === 'visa' || k === 'other') continue;   // a visa or entry paper belongs to one trip: it stays there
        c = { dtype: k, name: k === 'other' ? x.text : '', person: whoName(t.id, x.traveller || myName()), number: x.number || '', from: '', expiry: x.expiry || '', fileId: x.fileId || '', notes: '' };
      } else if (x.section === 'health' && (x.htype === 'health' || x.htype === 'travel') && (x.to || x.from || x.member || x.policy || x.insurer)) {
        // a travel policy bought for one trip only is not worth carrying over
        if (x.htype === 'travel' && !(x.from && x.to && daysBetween(x.from, x.to) >= 300)) continue;
        c = { dtype: x.htype, name: x.insurer || '', person: x.htype === 'health' ? whoName(t.id, x.traveller || myName()) : (x.people || myName()), number: x.member || x.policy || '',
          from: x.from || '', expiry: x.to || '', phone: x.phone || '', abroad: x.abroad || '', fileId: x.fileId || '', notes: x.notes || '' };
      }
      if (!c) continue;
      const key = `${c.dtype}|${low(c.person)}|${low(c.number) || c.expiry}`;
      if (have.has(key)) continue;
      have.add(key); kinds.add(`${c.dtype}|${low(c.person)}`); if (c.fileId) linked.add(c.fileId); out.push(c);
    }
    // a photo or PDF of a passport, ID or visa saved under a trip's Documents, with nothing typed for it
    for (const f of store.docs.values()) {
      if (f.kind !== 'file' || f.deleted || !isMineDoc(f) || !['passport', 'id'].includes(f.data?.docType) || linked.has(f.id) || !getTrip(f.data.tripId)) continue;
      const c = { dtype: f.data.docType, name: '', person: whoName(f.data.tripId, f.data.traveller || myName()), number: '', from: '', expiry: f.data.expires || '', fileId: f.id, notes: '' };
      const k = `${c.dtype}|${low(c.person)}`;
      if (kinds.has(k) && !c.expiry) continue;   // already have this person's passport; an undated copy adds nothing
      const key = `${k}|${c.expiry}`;
      if (have.has(key)) continue;
      have.add(key); kinds.add(k); linked.add(f.id); out.push(c);
    }
    return out;
  }
  const whoList = (l) => [...new Set(l.map((c) => c.person))].join(', ');
  async function add(list, quiet) {
    for (const c of list) { const doc = { id: uid(), kind: 'template', deleted: false, visibility: 'private', data: { type: 'mydoc', phone: '', abroad: '', ...c } }; doc.for_user = forUser(doc); await saveDoc(doc, quiet); }
  }
  // others' documents I typed into a trip: offered with their names (on a trip, only that trip's travellers)
  const offer = (t) => importable().filter((c) => !isMe(c.person) && (!t || people(c).some((n) => onTrip(t, n))));
  async function importAll(tripId) {
    const list = offer(getTrip(tripId));
    await add(list);
    render(); toast(`${list.length} added to My documents. Check them, then remove copies from trips if you like.`, 5000);
  }

  Object.assign(ACTIONS, {
    'mydoc-add': () => editor(null),
    'mydoc-edit': (el) => { const d = store.docs.get(el.dataset.item); if (d && !d.deleted) editor(d); },
    'mydoc-import': (el) => importAll(el.dataset.trip),
    'mydoc-read-all': (el) => { const t = el.dataset.trip && getTrip(el.dataset.trip); readAll(t ? forTrip(t) : all()); },
  });
  // Keep my documents pointed at the right person (they may join a trip after the document was added)
  // Visas and other one-trip papers copied in from a trip (v66 "Bring in", v68): the trip keeps the original
  async function tidy() {
    const flag = 'travel.mydocs.tidy1.' + Sync.state.userId;
    if (localStorage.getItem(flag)) return;
    const files = new Set(), keys = new Set();
    for (const it of store.docs.values()) {
      if (it.deleted || !isMineDoc(it)) continue;
      if (it.kind === 'file') files.add(it.id);
      if (it.kind === 'item' && it.data?.section === 'doccheck') keys.add(`${low(it.data.number)}|${it.data.expiry || ''}|${it.data.fileId || ''}`);
    }
    for (const d of all()) {
      const x = d.data;
      if (!isMineDoc(d) || !['visa', 'other'].includes(x.dtype) || !(x.number || x.expiry || x.fileId)) continue;
      if (keys.has(`${low(x.number)}|${x.expiry || ''}|${x.fileId || ''}`) || (x.fileId && files.has(x.fileId) && !x.number)) await saveDoc({ ...d, deleted: true }, true);
    }
    localStorage.setItem(flag, '1');
  }
  // Two devices may each bring in the same passport before they sync: keep the fullest copy, drop the rest
  async function dedupe() {
    const filled = (d) => Object.values(d.data).filter((v) => v !== '' && v != null).length;
    // same number (or expiry), or the same linked photo; a document with none of these is never merged
    const keys = [(x) => low(x.number) || x.expiry, (x) => x.fileId];
    for (const key of keys) {
      const groups = new Map();
      for (const d of all()) {
        if (!isMineDoc(d) || !key(d.data)) continue;
        const k = `${d.data.dtype}|${low(personOf(d.data))}|${key(d.data)}`;
        (groups.get(k) || groups.set(k, []).get(k)).push(d);
      }
      for (const list of groups.values()) {
        if (list.length < 2) continue;
        list.sort((a, b) => filled(b) - filled(a) || (b.updated_at || 0) - (a.updated_at || 0) || String(a.id).localeCompare(String(b.id)));
        for (const d of list.slice(1)) await saveDoc({ ...d, deleted: true }, true);
      }
    }
  }
  async function relink() {
    if (!Sync.state.userId) return;
    await tidy();
    await dedupe();
    const mine = importable().filter((c) => isMe(c.person));
    if (mine.length) await add(mine, true);
    for (const d of all()) {
      if (!isMineDoc(d)) continue;
      const want = forUser(d);
      if ((d.for_user || null) !== want || d.visibility !== 'private') await saveDoc({ ...d, visibility: 'private', for_user: want }, true);
    }
  }
  return { all, forTrip, forTraveller, dtypeOf, mrz, blobOf, readPassport, fillFromPhoto, unread, readAll, check, tripHTML, homeWarning, view, importable, relink, KINDS };
})();
