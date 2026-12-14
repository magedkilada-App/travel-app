/* Suggestions: anyone on the trip proposes something to do, and Claude proposes changes to the plan. Each one says who
   it affects (data.who = traveller ids, empty = everyone going). Only those people are asked, a couple counts as one
   (approvals.js), and once they all agree it goes onto the trip by itself. The trip's owner can accept for everyone.
   Each suggestion is its own shared row (kind 'item'; section 'suggest', or 'claude' for Claude's).
   Votes are kept per person ({ userId: { v: 'yes' | 'no', name, at, why } }), so votes cast on different
   devices at the same time merge instead of overwriting each other. The itinerary entry has a fixed id
   ('sg-' + suggestion id) and Claude's items bring their own ids: two devices that both add it at once still leave one. */
'use strict';
const Suggest = (() => {
  const isClaude = (s) => s.data.section === 'claude', claudes = (n) => /^claude$/i.test(String(n || '').trim());
  const list = (tripId) => [...tripItems(tripId, 'suggest'), ...tripItems(tripId, 'claude').filter((x) => (x.data.plan && x.data.base) || x.data.status)];
  const me = () => Sync.state.userId || 'local';
  const isOpen = (s) => !s.data.status || s.data.status === 'open';
  // The trip's owner, not every editor. A trip that is not shared is mine.
  const owners = (tripId) => { const ms = Sync.membersOf(tripId); return ms.length ? ms.filter((m) => m.role === 'owner').map((m) => m.user_id) : [me()]; };
  const isOwner = (tripId) => owners(tripId).includes(me());
  const humans = (tripId) => Sync.membersOf(tripId).filter((m) => !claudes(memberName(m)));
  const nameOf = (tripId, m) => m.user_id === Sync.state.userId ? 'You' : travellerForUser(tripId, m.user_id)?.name || memberName(m);
  // Who is asked: the parties among the travellers it affects. People who only follow the trip are not asked.
  // No travellers listed yet: every owner and editor. A trip that is not shared: just me.
  function voters(tripId, who) {
    const ms = humans(tripId), t = getTrip(tripId);
    if (!ms.length) return Approvals.parties([], [], [{ id: me(), name: 'You' }]);
    const people = goers(t).map((p) => { const user = travellerUser(tripId, p), m = ms.find((x) => x.user_id === user); return { id: p.id, name: m ? nameOf(tripId, m) : p.name, party: p.party, user: m ? user : null, viewer: m?.role === 'viewer' }; });
    return Approvals.parties(people, who, ms.map((m) => ({ id: m.user_id, name: nameOf(tripId, m), viewer: m.role === 'viewer' })));
  }
  const tally = (tripId, s) => Approvals.tally(voters(tripId, s.data.who), s.data.votes, s.data.ownerOk, owners(tripId));
  const mineIn = (c) => c.vs.find((p) => p.users.includes(me()));
  // Waiting for me: it affects me, and neither I nor the person I go with has answered
  const needsMe = (tripId) => canEditTrip(tripId) ? list(tripId).filter((s) => isOpen(s) && mineIn(tally(tripId, s)) && !mineIn(tally(tripId, s)).answer) : [];
  const nameOfUser = (tripId, id) => { if (id === me()) return 'You'; const m = Sync.membersOf(tripId).find((x) => x.user_id === id); return m ? memberName(m) : 'Someone'; };

  // ------------------------------------------------------------ onto the itinerary
  async function addToPlan(tripId, s) {
    if (isClaude(s)) return applyClaude(tripId, s);
    const id = 'sg-' + s.id, x = s.data;
    await updateTrip(tripId, (d) => { if (!d.itinerary.some((y) => y.id === id)) d.itinerary.push({ id, text: x.text, date: x.date || '', time: x.time || '', place: x.place || '', ...(x.who?.length ? { who: x.who } : {}) }); });
    await updateItem(s.id, (d) => { d.status = 'added'; d.planId = id; d.addedAt = Date.now(); });
    if (x.place) Places.autoLocate(tripId, 'itinerary', id).catch(() => {});
  }
  // Claude's change: merged into the trip item by item (same as a restored file). The row stays as a line in the list
  // without its plan, so an answer arriving late from another device cannot bring it back and apply it twice.
  async function applyClaude(tripId, s) {
    const { parts, base, edited } = planDiff(getTrip(tripId), s.data.base, s.data.plan, s);
    if (parts) await applyPlan(getTrip(tripId), base, edited);
    await close(s.id, 'added');
  }
  const close = (id, status) => updateItem(id, (d) => { d.status = status; d.addedAt = Date.now(); delete d.base; delete d.plan; });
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

  const stillOpen = (id) => { const s = store.docs.get(id); return s && !s.deleted && isOpen(s) ? s : null; };
  // Later than any answer already there, so the latest one wins even if this device's clock is behind
  const stamp = (d) => Math.max(Date.now(), ...Object.values(d.votes || {}).map((x) => (x.at || 0) + 1));
  async function cast(id, v, why = '') {
    const s = stillOpen(id); if (!s) return false;
    await updateItem(id, (d) => {
      d.votes = d.votes || {};
      if (v) d.votes[me()] = { v, name: myName(), at: stamp(d), why: why.trim() }; else delete d.votes[me()];
    });
    const now = store.docs.get(id); if (!tally(s.data.tripId, now).all) return false;
    await addToPlan(s.data.tripId, now); return true;
  }
  const doneMsg = (s, n = 1) => isClaude(s) ? (n === 1 ? 'Agreed — the trip is updated ✓' : `Agreed — ${n} changes are on the trip ✓`) : 'Agreed — added to the itinerary ✓';
  async function vote(id, v) {
    const s = stillOpen(id); if (!s) return;
    const cur = (s.data.votes || {})[me()]?.v, shown = mineIn(tally(s.data.tripId, s))?.answer?.user === me();
    const back = cur === v && shown;   // tapping your vote again takes it back
    let why = '';
    if (v === 'no' && !back) { why = prompt('Disagree? Say why, if you like (everyone on the trip sees it):', ''); if (why === null) return; }
    if (await cast(id, back ? '' : v, why)) toast(doneMsg(s), 3500);
    render();
  }
  // The owner accepts on behalf of everyone who was asked
  async function acceptAll(ids) {
    const open = ids.map(stillOpen).filter((s) => s && isOwner(s.data.tripId)); if (!open.length) { toast('Only the trip’s owner can accept for everyone'); return; }
    const t = open[0].data.tripId, names = (f) => [...new Set(open.flatMap((s) => f(tally(t, s)).map((p) => p.name)))].join(', ');
    const no = names((c) => c.no), wait = names((c) => [...c.wait, ...c.cannot]);
    if (!confirm(['Accept for everyone?', no && `Said no: ${no}.`, wait && `Not answered: ${wait}.`].filter(Boolean).join('\n\n'))) return;
    for (const s of open) { await updateItem(s.id, (d) => { d.ownerOk = { id: me(), name: myName(), at: Date.now() }; }); await addToPlan(t, store.docs.get(s.id)); }
    toast(open.length === 1 ? 'Accepted for everyone ✓' : `Accepted for everyone: ${open.length} changes ✓`, 3500); render();
  }
  async function agreeAll(tripId) {
    const ids = needsMe(tripId).filter(isClaude); let n = 0;
    for (const s of ids) if (await cast(s.id, 'yes')) n++;
    toast(n ? doneMsg(ids[0], n) : 'Thanks — waiting for the others it affects', 3500); render();
  }
  // Claude's change can be dropped by the owner, or by the only party it affects
  const canDismiss = (tripId, s) => isClaude(s) && canEditTrip(tripId) && (isOwner(tripId) || (tally(tripId, s).vs.length === 1 && !!mineIn(tally(tripId, s))));
  async function dismiss(id) {
    const s = stillOpen(id); if (!s || !canDismiss(s.data.tripId, s) || !confirm('Dismiss this change? It goes away for everyone on the trip.')) return;
    await close(id, 'dismissed'); render(); toast('Dismissed');
  }

  // ------------------------------------------------------------ form
  function form(tripId, s) {
    const t = getTrip(tripId), x = s ? s.data : { text: '', date: '', time: '', place: '', note: '' }, state = { who: x.who || [] };
    sheet({
      title: s ? 'Suggestion' : 'Suggest something',
      saveLabel: s ? 'Save' : 'Suggest',
      body: `<div class="group">${fld('What', inp('text', x.text, 'placeholder="e.g. Sunset boat trip" autofocus'))}
        ${fld('Day', sel('date', [['', 'Any day'], ...tripDays(t.data).map((iso, i) => [iso, `Day ${i + 1} · ${fmtDay(iso)}`])], x.date || ''))}
        ${fld('Time', inp('time', x.time, 'type="time"'))}${fld('Where', inp('place', x.place, 'placeholder="Address or Maps link (optional)"'))}
        ${fld('Why / details', `<textarea name="note" rows="3" placeholder="Price, link, why it’s worth it…">${esc(x.note || '')}</textarea>`, 'stack')}</div>
        ${goers(t).length < 2 ? '' : `<h2 class="section">Who does it affect?</h2><div class="chips" data-who-box>${whoChips(t, state.who)}</div>`}
        <p class="hint">${s ? 'Changing what, when or where asks them to agree again.' : 'Only the people it affects are asked. Once they agree, it is added to the itinerary by itself.'}</p>`,
      onOpen(form) { whoBind(form, t, state); },
      async onSave(v) {
        const text = v.text.trim(); if (!text) { toast('Say what you suggest'); return false; }
        const data = { text, date: v.date, time: v.time, place: v.place.trim(), note: v.note.trim(), who: state.who };
        if (!s) {
          const doc = await newItem(tripId, 'suggest', { ...data, by: me(), byName: myName(), status: 'open', votes: { [me()]: { v: 'yes', name: myName(), at: Date.now(), why: '' } } }, 'trip');
          if (tally(tripId, doc).all) { await addToPlan(tripId, doc); toast('Added to the itinerary (no one else to ask)'); }
          else toast('Suggested — waiting for the people it affects');
        } else {
          const changed = ['text', 'date', 'time', 'place'].some((k) => (x[k] || '') !== data[k]);
          await updateItem(s.id, (d) => { Object.assign(d, data); if (changed) d.votes = { [me()]: { v: 'yes', name: myName(), at: Date.now(), why: '' } }; });
          if (tally(tripId, store.docs.get(s.id)).all) { await addToPlan(tripId, store.docs.get(s.id)); toast('Agreed — added to the itinerary ✓', 3500); }   // fewer people to ask now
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
  const affects = (t, s) => { const all = goers(t), w = all.filter((p) => (s.data.who || []).includes(p.id)); return w.length && w.length < all.length ? `<span>👤 Affects</span> <span data-no-tr>${esc(w.map((p) => p.name).join(', '))}</span>` : '<span>👥 Affects everyone</span>'; };
  function card(t, s) {
    const x = s.data, claude = isClaude(s), c = tally(t.id, s), my = mineIn(c), mine = my?.answer?.v, edit = canEditTrip(t.id), by = x.by === me(), notes = claude ? (x.notes || []) : [];
    const others = c.vs.some((p) => p !== my && p.answer?.v !== 'yes');
    const people = (ps, mark) => ps.map((p) => `${mark} <span>${esc(p.name)}</span>${p.people.length > 1 ? ` <span class="muted">(<span>${esc(p.answer.user === me() ? 'You' : p.people.find((y) => y.user === p.answer.user)?.name || p.answer.name || '')}</span>)</span>` : ''}${p.answer.why ? ` <span class="muted">(“<span data-no-tr>${esc(p.answer.why)}</span>”)</span>` : ''}`).join(' · ');
    const diff = claude && planDiff(t, x.base, x.plan, s).parts;
    const cannot = (why) => c.cannot.filter((p) => p.why === why).map((p) => esc(p.name)).join(', ');
    return `<div class="group"><div class="row" style="cursor:default;flex-wrap:wrap"><span class="lead">${claude ? '🤖' : '💡'}</span><div class="grow">
        ${claude ? notes.map((n) => `<div class="title" style="white-space:pre-line">${notes.length > 1 ? '• ' : ''}${esc(n)}</div>`).join('') : `<div class="title"><b>${esc(x.text)}</b></div>
        ${when(x) || x.place ? `<div class="meta">${esc(when(x) || 'Any day')}${x.place ? ' · 📍 ' + esc(x.place) : ''}</div>` : '<div class="meta">Any day</div>'}`}
        ${x.note ? `<div class="meta" style="white-space:pre-line">${linkify(x.note)}</div>` : ''}
        ${claude ? (diff ? '' : '<div class="meta">Nothing left to change: the trip already has this.</div>') : `<div class="meta">Suggested by ${esc(by ? 'you' : Sync.membersOf(t.id).some((m) => m.user_id === x.by) ? nameOfUser(t.id, x.by) : x.byName || 'someone')}</div>`}
        <div class="meta">${affects(t, s)}</div>
        <div class="meta" style="margin-top:4px">${[c.yes.length && people(c.yes, '✅'), c.no.length && people(c.no, '❌'), c.wait.length && `<span>⏳ waiting for ${c.wait.map((p) => esc(p.name)).join(', ')}</span>`].filter(Boolean).join('<br>')}</div>
        ${cannot('login') ? `<div class="meta" style="color:var(--orange)"><span>⚠️ Cannot be asked, no login on this trip: ${cannot('login')}</span></div>` : ''}
        ${cannot('viewer') ? `<div class="meta" style="color:var(--orange)"><span>⚠️ Cannot answer, view only: ${cannot('viewer')}</span></div>` : ''}
        ${c.no.length ? `<div class="meta" style="color:var(--orange)">Not everyone it affects agrees, so it is not on the ${claude ? 'trip' : 'itinerary'}.</div>` : ''}
        ${edit ? `<div class="chips" style="padding-top:8px;align-items:center">${my ? `<span class="small muted" style="margin-right:4px">Your vote:</span><button class="chip ${mine === 'yes' ? 'on' : ''}" data-act="sg-vote" data-item="${s.id}" data-v="yes" aria-pressed="${mine === 'yes'}">👍 Agree</button><button class="chip ${mine === 'no' ? 'on' : ''}" data-act="sg-vote" data-item="${s.id}" data-v="no" aria-pressed="${mine === 'no'}">👎 Disagree</button>` : '<span class="small muted">It does not affect you, so you are not asked.</span>'}
          ${isOwner(t.id) && others ? `<button class="chip" data-act="sg-ok" data-item="${s.id}">✓ Accept for everyone</button>` : ''}${!claude && (by || myRole(t.id) === 'owner') ? `<button class="chip" data-act="sg-edit" data-item="${s.id}">Edit</button>` : ''}${canDismiss(t.id, s) ? `<button class="chip" data-act="sg-dismiss" data-item="${s.id}">Dismiss</button>` : ''}</div>` : ''}
      </div></div></div>`;
  }
  VIEWS.suggest = (t) => {
    tripRef = t;
    const all = list(t.id), open = all.filter((s) => isOpen(s) && !isClaude(s)), ai = all.filter((s) => isOpen(s) && isClaude(s)), done = all.filter((s) => s.data.status === 'added').sort((a, b) => (b.data.addedAt || 0) - (a.data.addedAt || 0));
    const edit = canEditTrip(t.id), vs = voters(t.id), mine = needsMe(t.id).filter(isClaude).length, going = goers(t).length > 0;
    const extra = going ? humans(t.id).filter((m) => !travellerForUser(t.id, m.user_id)).map((m) => esc(nameOf(t.id, m))) : [];
    return `${edit ? `<div class="toolbar"><button class="btn primary" data-act="sg-add" data-id="${t.id}">＋ Suggest something</button></div>` : ''}
      ${ai.length ? `<h2 class="section">Claude’s suggestions</h2>${edit && ai.length > 1 && (mine > 1 || isOwner(t.id)) ? `<div class="chips" style="margin-bottom:10px">${mine > 1 ? `<button class="chip" data-act="sg-agree-all" data-id="${t.id}">👍 Agree to all ${mine} for me</button>` : ''}${isOwner(t.id) ? `<button class="chip" data-act="sg-ok-all" data-id="${t.id}" data-sec="claude">✓ Accept all ${ai.length} for everyone</button>` : ''}</div>` : ''}${ai.map((s) => card(t, s)).join('')}` : ''}
      <h2 class="section">Waiting for votes</h2>
      ${edit && open.length > 1 && isOwner(t.id) ? `<div class="chips" style="margin-bottom:10px"><button class="chip" data-act="sg-ok-all" data-id="${t.id}" data-sec="suggest">✓ Accept all ${open.length} for everyone</button></div>` : ''}
      ${open.length ? open.map((s) => card(t, s)).join('') : '<div class="group"><div class="row muted small" style="cursor:default">No suggestions waiting. Have an idea for the trip? Suggest it and the people it affects get to agree.</div></div>'}
      ${done.length ? `<h2 class="section">Agreed and added</h2><div class="group">${done.map((s) => `<a class="row" href="#/trip/${t.id}${isClaude(s) ? '' : '/itinerary'}"><span class="lead">✅</span><div class="grow"><div class="title">${esc(isClaude(s) ? (s.data.notes || []).join(' · ') : s.data.text)}</div>${isClaude(s) ? '' : `<div class="meta">${esc(when(s.data) || 'Not on a day yet')}</div>`}${s.data.ownerOk ? `<div class="meta">Accepted for everyone by ${esc(s.data.ownerOk.id === me() ? 'you' : nameOfUser(t.id, s.data.ownerOk.id) === 'Someone' ? s.data.ownerOk.name : nameOfUser(t.id, s.data.ownerOk.id))}</div>` : ''}</div><span class="chev"></span></a>`).join('')}</div>` : ''}
      <p class="hint">Only the people a change affects are asked. A couple or family set under Travellers counts as one: one answer is enough, and the latest one counts. The trip’s owner can accept for everyone. Tap your vote again to take it back.</p>
      <p class="hint"><span>Asked when a change affects everyone: ${vs.map((p) => esc(p.name)).join(', ') || '–'}</span></p>
      ${extra.length ? `<p class="hint"><span>On this trip but not listed as going, so not asked: ${extra.join(', ')}</span></p>` : ''}
      ${edit && Sync.membersOf(t.id).length ? `<div class="toolbar"><button class="btn" data-act="trip-travellers" data-id="${t.id}">👥 Travellers, couples and logins</button></div>` : ''}`;
  };
  // the tile line, and a reminder on the trip page
  function tileLine(t) {
    const open = list(t.id).filter(isOpen).length, n = needsMe(t.id).length;
    return n ? `🗳 ${n} need${n === 1 ? 's' : ''} your vote` : open ? `${open} waiting` : '';
  }
  // Shown to the people asked; the owner also sees Claude's changes that wait for others, as they can accept them
  function homeRow(t) {
    if (!canEditTrip(t.id)) return '';
    const need = needsMe(t.id), n = need.filter((s) => !isClaude(s)).length, ai = need.filter(isClaude).length, wait = isOwner(t.id) ? list(t.id).filter((s) => isOpen(s) && isClaude(s)).length : 0;
    const row = (icon, title, meta) => `<div class="group" style="margin-bottom:12px"><a class="row" href="#/trip/${t.id}/suggest"><span class="lead">${icon}</span><div class="grow"><div class="title"><b>${title}</b></div><div class="meta">${meta}</div></div><span class="chev"></span></a></div>`;
    const k = ai || wait;
    return (k ? row('🤖', `Claude suggests ${k} change${k === 1 ? '' : 's'}`, ai ? 'Tap to see them, then agree or disagree' : 'Waiting for the others it affects') : '')
      + (n ? row('🗳', `${n === 1 ? 'A suggestion is' : n + ' suggestions are'} waiting for your vote`, 'Agree or disagree — it goes on the itinerary once the people it affects agree') : '');
  }

  Object.assign(ACTIONS, {
    'sg-add': (el) => form(el.dataset.id),
    'sg-edit': (el) => { const s = store.docs.get(el.dataset.item); if (s && !s.deleted) form(s.data.tripId, s); },
    'sg-vote': (el) => vote(el.dataset.item, el.dataset.v),
    'sg-ok': (el) => acceptAll([el.dataset.item]),
    'sg-ok-all': (el) => acceptAll(list(el.dataset.id).filter((s) => isOpen(s) && s.data.section === el.dataset.sec).map((s) => s.id)),
    'sg-agree-all': (el) => agreeAll(el.dataset.id),
    'sg-dismiss': (el) => dismiss(el.dataset.item),
  });
  return { reconcile, tileLine, homeRow, needsMe, tally, voters };
})();
