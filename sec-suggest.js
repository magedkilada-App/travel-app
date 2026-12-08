/* Suggestions: anyone on the trip proposes something to do; once EVERY member who can edit the trip agrees,
   it goes onto the itinerary by itself. Each suggestion is its own shared row (kind 'item', section 'suggest').
   Votes are kept per person ({ userId: { v: 'yes' | 'no', name, at, why } }), so votes cast on different
   devices at the same time merge instead of overwriting each other. The itinerary entry has a fixed id
   ('sg-' + suggestion id): two devices that both add it at once still leave one entry. */
'use strict';
const Suggest = (() => {
  const list = (tripId) => tripItems(tripId, 'suggest');
  const me = () => Sync.state.userId || 'local';
  const isOpen = (s) => !s.data.status || s.data.status === 'open';
  // Who has to agree: the people GOING — members whose login is one of the trip's travellers. Members who only
  // follow the trip (on it, but not a traveller) do not vote. Viewers cannot save a vote, so they are left out too.
  // A trip with no traveller linked to a login yet falls back to every owner and editor.
  function voters(tripId) {
    const ms = Sync.membersOf(tripId).filter((m) => m.role !== 'viewer');
    if (!ms.length) return [{ id: me(), name: 'You' }];
    const going = ms.filter((m) => travellerForUser(tripId, m.user_id));
    return (going.length ? going : ms).map((m) => ({ id: m.user_id, name: m.user_id === Sync.state.userId ? 'You' : travellerForUser(tripId, m.user_id)?.name || memberName(m) }));
  }
  const goingOnly = (tripId) => Sync.membersOf(tripId).some((m) => m.role !== 'viewer' && travellerForUser(tripId, m.user_id));
  function tally(tripId, s) {
    const v = s.data.votes || {}, vs = voters(tripId);
    const yes = vs.filter((p) => v[p.id]?.v === 'yes'), no = vs.filter((p) => v[p.id]?.v === 'no'), wait = vs.filter((p) => !v[p.id]);
    return { vs, yes, no, wait, all: vs.length > 0 && yes.length === vs.length };
  }
  const needsMe = (tripId) => canEditTrip(tripId) ? list(tripId).filter((s) => isOpen(s) && voters(tripId).some((p) => p.id === me()) && !(s.data.votes || {})[me()]) : [];
  const nameOfUser = (tripId, id) => { if (id === me()) return 'You'; const m = Sync.membersOf(tripId).find((x) => x.user_id === id); return m ? memberName(m) : 'Someone'; };

  // ------------------------------------------------------------ onto the itinerary
  async function addToPlan(tripId, s) {
    const id = 'sg-' + s.id, x = s.data;
    await updateTrip(tripId, (d) => { if (!d.itinerary.some((y) => y.id === id)) d.itinerary.push({ id, text: x.text, date: x.date || '', time: x.time || '', place: x.place || '' }); });
    await updateItem(s.id, (d) => { d.status = 'added'; d.planId = id; d.addedAt = Date.now(); });
    if (x.place) Places.autoLocate(tripId, 'itinerary', id).catch(() => {});
  }
  // Votes arrive from other devices: whoever sees the last "yes" first adds it (the fixed id keeps it single)
  let busy = false;
  async function reconcile() {
    if (busy) return 0; busy = true; let n = 0;
    try {
      for (const t of trips()) {
        if (!canEditTrip(t.id)) continue;
        for (const s of list(t.id)) if (isOpen(s) && tally(t.id, s).all) { await addToPlan(t.id, s).catch((e) => console.warn('suggest', e)); n++; }
      }
    } finally { busy = false; }
    return n;
  }

  async function vote(id, v) {
    const s = store.docs.get(id); if (!s || s.deleted || !isOpen(s)) return;
    const cur = (s.data.votes || {})[me()]?.v;
    let why = '';
    if (v === 'no' && cur !== 'no') { why = prompt('Disagree? Say why, if you like (everyone on the trip sees it):', ''); if (why === null) return; }
    await updateItem(id, (d) => {
      d.votes = d.votes || {};
      if (cur === v) delete d.votes[me()];   // tapping your vote again takes it back
      else d.votes[me()] = { v, name: myName(), at: Date.now(), why: (why || '').trim() };
    });
    const t = tally(s.data.tripId, store.docs.get(id));
    if (t.all) { await addToPlan(s.data.tripId, store.docs.get(id)); toast('Everyone agreed — added to the itinerary ✓', 3500); }
    render();
  }

  // ------------------------------------------------------------ form
  function form(tripId, s) {
    const t = getTrip(tripId), x = s ? s.data : { text: '', date: '', time: '', place: '', note: '' };
    sheet({
      title: s ? 'Suggestion' : 'Suggest something',
      saveLabel: s ? 'Save' : 'Suggest',
      body: `<div class="group">${fld('What', inp('text', x.text, 'placeholder="e.g. Sunset boat trip" autofocus'))}
        ${fld('Day', sel('date', [['', 'Any day'], ...tripDays(t.data).map((iso, i) => [iso, `Day ${i + 1} · ${fmtDay(iso)}`])], x.date || ''))}
        ${fld('Time', inp('time', x.time, 'type="time"'))}${fld('Where', inp('place', x.place, 'placeholder="Address or Maps link (optional)"'))}
        ${fld('Why / details', `<textarea name="note" rows="3" placeholder="Price, link, why it’s worth it…">${esc(x.note || '')}</textarea>`, 'stack')}</div>
        <p class="hint">${s ? 'Changing what, when or where asks everyone to agree again.' : 'Everyone going on the trip is asked to agree. Once all agree, it is added to the itinerary by itself.'}</p>`,
      async onSave(v) {
        const text = v.text.trim(); if (!text) { toast('Say what you suggest'); return false; }
        const data = { text, date: v.date, time: v.time, place: v.place.trim(), note: v.note.trim() };
        if (!s) {
          const doc = await newItem(tripId, 'suggest', { ...data, by: me(), byName: myName(), status: 'open', votes: { [me()]: { v: 'yes', name: myName(), at: Date.now(), why: '' } } }, 'trip');
          if (tally(tripId, doc).all) { await addToPlan(tripId, doc); toast('Added to the itinerary (no one else to ask)'); }
          else toast('Suggested — waiting for everyone to agree');
        } else {
          const changed = ['text', 'date', 'time', 'place'].some((k) => (x[k] || '') !== data[k]);
          await updateItem(s.id, (d) => { Object.assign(d, data); if (changed) d.votes = { [me()]: { v: 'yes', name: myName(), at: Date.now(), why: '' } }; });
        }
        render();
      },
      onDelete: s && (s.data.by === me() || myRole(tripId) === 'owner') ? async () => { await saveDoc({ ...store.docs.get(s.id), deleted: true }); render(); toast('Suggestion withdrawn'); } : null,
      deleteLabel: 'Withdraw suggestion',
    });
  }

  // ------------------------------------------------------------ page
  const when = (x) => [x.date && `Day ${dayNo(x)} · ${fmtDay(x.date)}`, x.time].filter(Boolean).join(' ');
  let tripRef = null;
  const dayNo = (x) => tripRef ? tripDays(tripRef.data).indexOf(x.date) + 1 || '' : '';
  function card(t, s) {
    const x = s.data, c = tally(t.id, s), v = x.votes || {}, mine = v[me()]?.v, edit = canEditTrip(t.id), voter = c.vs.some((p) => p.id === me());
    const people = (ps, mark) => ps.map((p) => `${mark} ${esc(p.name)}${v[p.id]?.why ? ` <span class="muted">(“${esc(v[p.id].why)}”)</span>` : ''}`).join(' · ');
    return `<div class="group"><div class="row" style="cursor:default;flex-wrap:wrap"><span class="lead">💡</span><div class="grow">
        <div class="title"><b>${esc(x.text)}</b></div>
        ${when(x) || x.place ? `<div class="meta">${esc(when(x) || 'Any day')}${x.place ? ' · 📍 ' + esc(x.place) : ''}</div>` : '<div class="meta">Any day</div>'}
        ${x.note ? `<div class="meta" style="white-space:pre-line">${linkify(x.note)}</div>` : ''}
        <div class="meta">Suggested by ${esc(x.by === me() ? 'you' : Sync.membersOf(t.id).some((m) => m.user_id === x.by) ? nameOfUser(t.id, x.by) : x.byName || 'someone')}</div>
        <div class="meta" style="margin-top:4px">${[c.yes.length && people(c.yes, '✅'), c.no.length && people(c.no, '❌'), c.wait.length && `⏳ waiting for ${c.wait.map((p) => esc(p.name)).join(', ')}`].filter(Boolean).join('<br>')}</div>
        ${c.no.length ? '<div class="meta" style="color:var(--orange)">Not everyone agrees yet, so it is not on the itinerary.</div>' : ''}
        ${edit ? `<div class="chips" style="padding-top:8px;align-items:center">${voter ? `<span class="small muted" style="margin-right:4px">Your vote:</span><button class="chip ${mine === 'yes' ? 'on' : ''}" data-act="sg-vote" data-item="${s.id}" data-v="yes" aria-pressed="${mine === 'yes'}">👍 Agree</button><button class="chip ${mine === 'no' ? 'on' : ''}" data-act="sg-vote" data-item="${s.id}" data-v="no" aria-pressed="${mine === 'no'}">👎 Disagree</button>` : '<span class="small muted">Only the people going vote.</span>'}${x.by === me() || myRole(t.id) === 'owner' ? `<button class="chip" data-act="sg-edit" data-item="${s.id}">Edit</button>` : ''}</div>` : ''}
      </div></div></div>`;
  }
  VIEWS.suggest = (t) => {
    tripRef = t;
    const all = list(t.id), open = all.filter(isOpen), done = all.filter((s) => s.data.status === 'added').sort((a, b) => (b.data.addedAt || 0) - (a.data.addedAt || 0));
    const vs = voters(t.id);
    return `${canEditTrip(t.id) ? `<div class="toolbar"><button class="btn primary" data-act="sg-add" data-id="${t.id}">＋ Suggest something</button></div>` : ''}
      <h2 class="section">Waiting for votes</h2>
      ${open.length ? open.map((s) => card(t, s)).join('') : '<div class="group"><div class="row muted small" style="cursor:default">No suggestions waiting. Have an idea for the trip? Suggest it and everyone gets to agree.</div></div>'}
      ${done.length ? `<h2 class="section">Agreed and added</h2><div class="group">${done.map((s) => `<a class="row" href="#/trip/${t.id}/itinerary"><span class="lead">✅</span><div class="grow"><div class="title">${esc(s.data.text)}</div><div class="meta">${esc(when(s.data) || 'Not on a day yet')}</div></div><span class="chev"></span></a>`).join('')}</div>` : ''}
      <p class="hint">A suggestion goes onto the itinerary by itself once all ${vs.length} ${vs.length === 1 ? 'person' : 'people'} ${goingOnly(t.id) ? 'going on this trip' : 'who can edit this trip'} (${vs.map((p) => esc(p.name)).join(', ')}) agree. ${goingOnly(t.id) ? 'People who follow the trip without travelling can see and suggest, but do not vote.' : 'Link each traveller to their login (trip → Travellers) so only the people going vote.'} Tap your vote again to take it back.</p>`;
  };
  // the tile line, and a reminder on the trip page
  function tileLine(t) {
    const open = list(t.id).filter(isOpen).length, n = needsMe(t.id).length;
    return n ? `🗳 ${n} need${n === 1 ? 's' : ''} your vote` : open ? `${open} waiting` : '';
  }
  function homeRow(t) {
    const n = needsMe(t.id).length; if (!n) return '';
    return `<div class="group" style="margin-bottom:12px"><a class="row" href="#/trip/${t.id}/suggest"><span class="lead">🗳</span><div class="grow"><div class="title"><b>${n === 1 ? 'A suggestion is' : n + ' suggestions are'} waiting for your vote</b></div><div class="meta">Agree or disagree — it goes on the itinerary once everyone going agrees</div></div><span class="chev"></span></a></div>`;
  }

  Object.assign(ACTIONS, {
    'sg-add': (el) => form(el.dataset.id),
    'sg-edit': (el) => { const s = store.docs.get(el.dataset.item); if (s && !s.deleted) form(s.data.tripId, s); },
    'sg-vote': (el) => vote(el.dataset.item, el.dataset.v),
  });
  return { reconcile, tileLine, homeRow, needsMe, tally, voters };
})();
