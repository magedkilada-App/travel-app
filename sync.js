// Cloud sync + trip sharing through the user's own Supabase project.
// Nothing about the project is committed: URL + anon key live in this
// device's localStorage, entered once in Settings or carried by a setup /
// invite link (in the # part, which browsers never send to a server).
const Sync = (() => {
  const CFG_KEY = 'travel.cfg';
  const TABLE = 'travel_docs';
  const BUCKET = 'travel-files';
  let client = null, running = false, again = false, timer = null, channel = null;
  const listeners = new Set();
  const state = { status: 'off', message: '', last: null, email: null, userId: null, anon: false, name: '' };
  let members = []; // every membership row I can see (my trips' people)
  let known = [];   // people I share or shared a trip with (travel_known_people; empty until add-people.sql is run)

  function cfg() { try { return JSON.parse(localStorage.getItem(CFG_KEY) || 'null'); } catch { return null; } }
  function setCfg(c) {
    const old = cfg();
    if (c) localStorage.setItem(CFG_KEY, JSON.stringify(c)); else localStorage.removeItem(CFG_KEY);
    if (!old || !c || old.url !== c.url || old.key !== c.key) { unsubscribe(); client = null; }
    // Another project (a move): read everything from it again, not only what changed since the last sync with the old one
    if (old && c && old.url !== c.url) { DB.meta('lastPull', null); DB.meta('memberTrips', null); DB.meta('uploadsPending', true); }
  }
  function emit() { listeners.forEach((f) => { try { f(state); } catch {} }); }
  // "Syncing…" shows only when a sync takes longer than a second: the quick background checks
  // (every 45 s, and after each live change) would otherwise make the label flicker
  let busyTimer = null;
  function set(status, message = '') {
    const was = state.status;
    state.status = status; state.message = message;
    clearTimeout(busyTimer);
    if (status === 'busy') { busyTimer = setTimeout(() => { if (state.status === 'busy') emit(); }, 1000); return; }
    if (status === was && was === 'ok' && !message) return;
    emit();
  }
  function setUser(u) {
    state.userId = u?.id || null;
    state.email = u?.email || null;
    state.anon = !!u?.is_anonymous;
    state.name = u?.user_metadata?.name || '';
  }

  function getClient() {
    if (client) return client;
    const c = cfg();
    if (!c || !c.url || !c.key || !window.supabase) return null;
    client = window.supabase.createClient(c.url, c.key, {
      auth: { persistSession: true, autoRefreshToken: true, storageKey: 'travel.auth', detectSessionInUrl: false },
    });
    client.auth.onAuthStateChange((_e, session) => { setUser(session?.user); emit(); });
    return client;
  }
  async function user() {
    const c = getClient(); if (!c) return null;
    const { data } = await c.auth.getSession();
    return data.session?.user || null;
  }

  async function init() {
    state.last = await DB.meta('lastSyncAt') || null;
    await DB.meta('uploadsPending', true);   // once per app start: finish any upload an earlier session did not
    members = await DB.meta('members') || []; known = await DB.meta('known') || [];
    const c = getClient();
    if (!c) { setUser(null); set('off'); return; }
    const u = await user();
    setUser(u);
    set(u ? 'idle' : 'signedout');
    if (u) { subscribe(); run(); }
  }
  function need() { const c = getClient(); if (!c) throw new Error('Sync is not set up on this device.'); return c; }

  async function afterSignIn() {
    // Signing in may be to another Supabase project (a move): upload this person's own files there too
    for (const d of await DB.all('docs')) {
      if (d.kind !== 'file' || d.deleted || (d.user_id && d.user_id !== state.userId)) continue;
      const b = await DB.get('blobs', d.id);
      if (b?.uploaded && b.blob?.size) await DB.put('blobs', { ...b, uploaded: false });
    }
    await DB.meta('uploadsPending', true);
    await DB.meta('lastPull', null);
    await DB.meta('memberTrips', null);
    set('idle'); subscribe(); await run();
  }
  // Owner (and anyone who wants their trips on several devices): email + password
  async function signIn(email, password) {
    const { error } = await need().auth.signInWithPassword({ email, password });
    if (error) throw error;
    await afterSignIn();
  }
  async function signUp(email, password, name) {
    const { data, error } = await need().auth.signUp({ email, password, options: { data: { name }, emailRedirectTo: location.origin + location.pathname } });
    if (error) throw error;
    if (data.session) { await afterSignIn(); return 'in'; }
    return 'confirm';
  }
  // Family & friends: name only (Supabase anonymous sign-in), via an invite link
  async function joinAsGuest(name) {
    const { error } = await need().auth.signInAnonymously({ options: { data: { name } } });
    if (error) throw error;
    await afterSignIn();
  }
  // Password reset: Supabase emails a link back to this app; the link carries a short-lived recovery session
  async function sendReset(email) {
    const { error } = await need().auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
    if (error) throw error;
  }
  async function recover(tokens, password) {
    const c = need();
    const s = await c.auth.setSession(tokens);
    if (s.error) throw new Error(/expired|invalid/i.test(s.error.message) ? 'This reset link has expired or was already used — ask for a new one.' : s.error.message);
    const r = await c.auth.updateUser({ password });
    if (r.error) throw r.error;
    await afterSignIn();
  }
  async function changePassword(password) {
    const { error } = await need().auth.updateUser({ password });
    if (error) throw error;
  }
  async function signOut() {
    unsubscribe();
    const c = getClient(); if (c) await c.auth.signOut();
    setUser(null); set('signedout');
  }
  async function setName(name) {
    const c = need();
    const { error } = await c.auth.updateUser({ data: { name } });
    if (error) throw error;
    state.name = name;
    if (state.userId) await c.from('travel_members').update({ name }).eq('user_id', state.userId);
    await run();
  }

  // ---------------------------------------------------------------- sharing
  async function acceptInvite(token, name) {
    const { data, error } = await need().rpc('travel_accept_invite', { p_token: token, p_name: name || state.name || '' });
    if (error) throw error;
    await run();
    return data; // trip id
  }
  // role: 'editor' (can change the trip) or 'viewer' (can only look)
  async function createInvite(tripId, role = 'editor') {
    if (!(await user())) throw new Error('This device isn’t signed in to sync. Sign in under Settings first, or invite from a device that is signed in.');
    await run(); // make sure the trip itself is on the server first
    if (!members.some((m) => m.trip_id === tripId && m.user_id === state.userId)) throw new Error('This trip has not reached the cloud yet — check your connection and try again.');
    const row = role === 'viewer' ? { trip_id: tripId, role } : { trip_id: tripId };
    const { data, error } = await need().from('travel_invites').insert(row).select('token').single();
    if (error) throw new Error(/column .*role|role.* column/i.test(error.message) ? 'One-time setup needed: run supabase/add-viewers.sql in your Supabase SQL editor.' : error.message);
    return data.token;
  }
  async function setRole(tripId, userId, role) {
    const { error } = await need().rpc('travel_set_role', { p_trip: tripId, p_user: userId, p_role: role });
    if (error) throw new Error(/function .*does not exist|Could not find the function/i.test(error.message) ? 'One-time setup needed: run supabase/add-viewers.sql in your Supabase SQL editor.' : error.message);
    await run();
  }
  async function cancelInvites(tripId) {
    const { error } = await need().from('travel_invites').update({ revoked: true }).eq('trip_id', tripId).eq('revoked', false);
    if (error) throw error;
  }
  async function removeMember(tripId, userId) {
    const { error } = await need().from('travel_members').delete().eq('trip_id', tripId).eq('user_id', userId);
    if (error) throw error;
    await run();
  }
  // "My people": the owner adds someone who already shares (or shared) a trip with them — checked again by the server
  async function addMember(tripId, userId, role = 'editor') {
    const { error } = await need().rpc('travel_add_member', role === 'viewer' ? { p_trip: tripId, p_user: userId, p_role: role } : { p_trip: tripId, p_user: userId });
    if (error) throw new Error(/function .*does not exist|Could not find the function/i.test(error.message) ? 'One-time setup needed: run supabase/add-people.sql in your Supabase SQL editor.' : error.message);
    await run();
  }
  const allMembers = () => members;
  const knownPeople = () => known;
  const membersOf = (tripId) => members.filter((m) => m.trip_id === tripId).sort((a, b) => (a.role === 'owner' ? -1 : 0) - (b.role === 'owner' ? -1 : 0) || a.added_at.localeCompare(b.added_at));
  const roleIn = (tripId) => members.find((m) => m.trip_id === tripId && m.user_id === state.userId)?.role || null;

  // ---------------------------------------------------------------- live updates
  function subscribe() {
    const c = getClient(); if (!c || channel) return;
    channel = c.channel('travel-live')
      .on('postgres_changes', { event: '*', schema: 'public', table: TABLE }, () => schedule(400))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'travel_members' }, () => schedule(400))
      .subscribe();
  }
  function unsubscribe() { if (channel && client) client.removeChannel(channel); channel = null; }

  function schedule(ms = 1500) { clearTimeout(timer); timer = setTimeout(() => { timer = null; run(); }, ms); }

  let mergedInPush = false;   // another device's change arrived while sending ours
  async function run() {
    if (running) { again = true; return; }
    const c = getClient(); if (!c) return;
    if (!navigator.onLine) { set('offline', 'Offline — changes are saved on this device and will sync later.'); return; }
    const u = await user(); if (!u) { set('signedout'); return; }
    running = true; set('busy');
    let changed = false;
    try {
      changed = await syncMembers(c, u) || changed;
      changed = await pull(c) || changed;
      state.reverted = 0;
      mergedInPush = false;
      const pushedTrips = await push(c);
      if (mergedInPush) changed = true;
      if (state.reverted) { changed = true; window.dispatchEvent(new CustomEvent('view-only-reverted', { detail: state.reverted })); }
      if (pushedTrips) changed = await syncMembers(c, u) || changed; // new trips now have their owner row
      await fetchMissingBlobs(c);
      state.last = new Date().toISOString();
      await DB.meta('lastSyncAt', state.last);
      set(state.pushProblem ? 'err' : 'ok', state.pushProblem || '');
    } catch (e) {
      console.warn('sync', e);
      set('err', e.message || String(e));
    } finally {
      running = false;
      if (changed) window.dispatchEvent(new CustomEvent('docs-changed'));
      if (remote.length) { const list = remote; remote = []; window.dispatchEvent(new CustomEvent('remote-changes', { detail: list })); }
      if (again) { again = false; schedule(300); }
    }
  }

  // Which trips am I in? New ones are fetched whole; ones I was removed from leave this device.
  async function syncMembers(c, u) {
    const { data, error } = await c.from('travel_members').select('trip_id,user_id,role,name,email,added_at');
    if (error) throw error;
    const before = JSON.stringify(members);
    members = data; await DB.meta('members', data);
    const mine = new Set(data.filter((m) => m.user_id === u.id).map((m) => m.trip_id));
    const prev = new Set(await DB.meta('memberTrips') || []);
    const fresh = !(await DB.meta('lastPull'));
    let changed = before !== JSON.stringify(members);
    if (!(data.length === 0 && prev.size > 2)) { // never wipe everything on a suspicious empty answer
      for (const t of prev) if (!mine.has(t)) { await dropTrip(t); changed = true; }
    }
    if (!fresh) for (const t of mine) if (!prev.has(t)) { changed = await pullTrip(c, t) || changed; }
    await DB.meta('memberTrips', [...mine]);
    const k = await c.from('travel_known_people').select('person_id,name');
    if (!k.error) { known = k.data; await DB.meta('known', known); }
    return changed;
  }
  async function dropTrip(tripId) {
    for (const d of await DB.all('docs')) {
      if (d.id === tripId || ((d.kind === 'file' || d.kind === 'item') && d.data.tripId === tripId)) { await DB.del('docs', d.id); await DB.del('blobs', d.id); }
    }
  }
  async function pullTrip(c, tripId) {
    const { data, error } = await c.from(TABLE).select('id,kind,data,updated_at,deleted,synced_at,visibility,user_id,for_user').eq('trip_id', tripId);
    if (error) throw error;
    let changed = false;
    for (const r of data) changed = await mergeRow(r) || changed;
    return changed;
  }

  // Changes other people made, collected during one sync and announced once at the end ("Zara added …")
  let remote = [];
  const putIfSame = async (l, next) => { const cur = await DB.get('docs', next.id); if ((cur?.updated_at ?? null) !== (l?.updated_at ?? null) || !!cur?.dirty !== !!l?.dirty) return false; await DB.put('docs', next); return true; };
  async function mergeRow(r, notify) {
    r.updated_at = Number(r.updated_at);
    const l = await DB.get('docs', r.id);
    if (notify) {
      const by = r.kind === 'trip' ? r.data?.lastBy : (!l ? r.user_id : null);
      if (by && by !== state.userId && !(l && Merge.eq(l.base ?? l.data, r.data) && !!l.deleted === !!r.deleted)) {
        remote.push({ kind: r.kind, id: r.id, tripId: r.kind === 'trip' ? r.id : r.data?.tripId, by, before: l ? (l.base ?? l.data) : null, after: r.data, deleted: !!r.deleted, isNew: !l });
      }
    }
    let next;
    if (!l) next = { ...r, dirty: false, base: r.data };
    else if (!l.dirty) {
      if (Merge.eq(l.data, r.data) && !!l.deleted === !!r.deleted && (l.for_user || null) === (r.for_user || null)) {
        next = null;
        if (r.kind === 'trip' && l.rev !== r.updated_at) await putIfSame(l, { ...l, rev: r.updated_at });
      }
      else next = { ...r, dirty: false, base: r.data };
    } else if (l.deleted || r.deleted) {
      next = l.updated_at >= r.updated_at ? { ...l, base: r.data } : { ...r, dirty: false, base: r.data };
    } else {
      const data = Merge.merge3(l.base || {}, l.data, r.data, l.updated_at >= r.updated_at);
      // the same as the cloud's already: nothing to send (sending it anyway makes the other devices answer, and so on)
      if (r.kind === 'trip' && Merge.eq(data, r.data)) next = { ...r, dirty: false, base: r.data };
      else next = { ...l, data, base: r.data, updated_at: Math.max(l.updated_at, r.updated_at) + 1, dirty: true };
    }
    if (next && r.kind === 'trip') next.rev = r.updated_at;   // the cloud version this device has seen: see pushTrip
    if (r.kind === 'file' && r.deleted) {
      if (next ? next.deleted : true) await DB.del('blobs', r.id);
      else { const b = await DB.get('blobs', r.id); if (b) await DB.put('blobs', { ...b, uploaded: false }); }   // our edit won over a deletion elsewhere: the cloud copy is gone, send ours again
    }
    if (!next) return false;
    delete next.synced_at;
    if (!await putIfSame(l, next)) return mergeRow(r);   // edited on this device in the meantime: merge with that instead
    return true;
  }

  async function pull(c) {
    const since = await DB.meta('lastPull');
    let changed = false, cursor = since, from = 0;
    const PAGE = 500;
    for (;;) {
      let q = c.from(TABLE).select('id,kind,data,updated_at,deleted,synced_at,visibility,user_id,for_user').order('synced_at', { ascending: true }).range(from, from + PAGE - 1);
      // 10 s overlap so a row committed a moment late is never skipped; re-reading is harmless.
      if (since) q = q.gte('synced_at', new Date(Date.parse(since) - 10000).toISOString());
      const { data, error } = await q;
      if (error) throw error;
      for (const r of data) { changed = await mergeRow(r, !!since) || changed; cursor = r.synced_at; }
      if (data.length < PAGE) break;
      from += PAGE;
    }
    if (cursor && cursor !== since) await DB.meta('lastPull', cursor);
    return changed;
  }

  const tripOf = (d) => d.kind === 'trip' ? d.id : d.kind === 'file' || d.kind === 'item' ? d.data.tripId : null;
  // Which record a refused change belongs to, in words, so the Settings line says what is stuck
  async function describe(d) {
    const t = tripOf(d) && await DB.get('docs', tripOf(d));
    const what = d.kind === 'trip' ? 'the trip' : d.kind === 'template' ? `list template “${d.data?.name || ''}”` : d.kind === 'file' ? `file “${d.data?.name || ''}”` : `${d.data?.section || 'item'} entry`;
    const where = d.kind === 'template' ? '' : ` of “${t?.data?.name || 'a trip not on this device'}”${t?.deleted ? ', deleted' : ''}`;
    return what + where + (d.deleted ? ', a deletion' : '');
  }
  async function upsertRows(c, docs) {
    if (!docs.length) return [];
    const rows = docs.map((d) => ({ id: d.id, kind: d.kind, trip_id: tripOf(d), data: d.data, updated_at: d.updated_at, deleted: !!d.deleted, visibility: d.visibility === 'private' ? 'private' : 'trip', for_user: d.visibility === 'private' ? (d.for_user || null) : null }));
    const { error } = await c.from(TABLE).upsert(rows, { onConflict: 'id' });
    if (!error) return docs;
    // One bad row must not block the rest: retry one by one.
    const ok = [];
    for (let i = 0; i < rows.length; i++) {
      let r = await c.from(TABLE).upsert(rows[i], { onConflict: 'id' });
      // A brand-new trip: Postgres checks an upsert's new row against the read rule before the
      // owner row exists, so the cloud refuses it. A plain insert creates the trip and its owner.
      if (r.error && rows[i].kind === 'trip') { const n = await c.from(TABLE).insert(rows[i]); if (!n.error) r = n; }
      if (!r.error) ok.push(docs[i]);
      else if (roleIn(rows[i].trip_id) === 'viewer' && rows[i].visibility !== 'private') await revert(docs[i]);
      else { console.warn('push rejected', rows[i].id, r.error); state.pushProblem = `Some changes could not be saved (${await describe(docs[i])}): ` + r.error.message; }
    }
    return ok;
  }
  // A trip is one row, so saving it replaces the whole plan. If someone else saved it after this device last looked,
  // that would silently undo their change: save only on top of the version we know, otherwise merge and try again.
  async function pushTrip(c, d) {
    for (let i = 0; i < 6; i++) {
      if (d.rev == null || i) {
        const { data, error } = await c.from(TABLE).select('id,kind,data,updated_at,deleted,synced_at,visibility,user_id,for_user').eq('id', d.id);
        if (error) throw error;
        if (!data.length) return upsertRows(c, [d]);          // new to the cloud
        await mergeRow(data[0]); mergedInPush = true;
        d = await DB.get('docs', d.id); if (!d?.dirty) return d ? [d] : [];
      }
      if (roleIn(d.id) === 'viewer') return upsertRows(c, [d]);
      const { data, error } = await c.from(TABLE).update({ data: d.data, updated_at: d.updated_at, deleted: !!d.deleted }).eq('id', d.id).eq('updated_at', d.rev).select('id');
      if (error) return upsertRows(c, [d]);                   // refused: the same path as before says why
      if (data.length) return [d];
    }
    again = true; return [];                                  // very busy trip: next round
  }
  // View only on this trip: the server will never take this change, so undo it on this device
  // (back to the last version from the server, or gone if it never reached the server).
  async function revert(d) {
    const cur = await DB.get('docs', d.id); if (!cur) return;
    if (cur.base) await DB.put('docs', { ...cur, data: cur.base, deleted: false, dirty: false });
    else { await DB.del('docs', d.id); await DB.del('blobs', d.id); }
    state.reverted = (state.reverted || 0) + 1;
  }
  async function push(c) {
    state.pushProblem = '';
    const docs = (await DB.all('docs')).filter((d) => d.dirty);
    // file contents still to upload (an upload that failed, or was cut off when the app went to the background)
    const retryUploads = await DB.meta('uploadsPending');
    if (!docs.length && !retryUploads && !(await DB.meta('removalsPending'))?.length) return false;
    const done = [];
    // Trips first (a new trip creates its membership), then other rows, then file
    // contents: storage access is checked against the file's row, so the row goes first.
    for (const d of docs) if (d.kind === 'trip') done.push(...await pushTrip(c, d));
    done.push(...await upsertRows(c, docs.filter((d) => d.kind === 'template')));
    done.push(...await upsertRows(c, docs.filter((d) => d.kind === 'item' || d.kind === 'file')));
    // Also retries uploads that failed on an earlier run.
    const synced = new Set(docs.filter((x) => !done.includes(x)).map((x) => x.id)); // still unsynced rows: skip
    const fileDocs = (await DB.all('docs')).filter((x) => x.kind === 'file' && !synced.has(x.id) && (x.deleted ? done.some((y) => y.id === x.id) : true));
    await DB.meta('uploadsPending', true);   // cleared only once every upload below has gone through
    let uploadFailed = false;
    // Deleted files leave the cloud storage too; a removal that fails is tried again on later syncs
    const removals = new Set(await DB.meta('removalsPending') || []);
    for (const d of fileDocs) if (d.deleted) removals.add(`${d.data.tripId}/${d.id}`);
    for (const path of removals) {
      const { error } = await c.storage.from(BUCKET).remove([path]).catch((e) => ({ error: e }));
      if (!error) removals.delete(path);
    }
    await DB.meta('removalsPending', [...removals]);
    const now = Date.now();
    for (const d of fileDocs) {
      const path = `${d.data.tripId}/${d.id}`;
      if (d.deleted) continue;
      const b = await DB.get('blobs', d.id);
      if (b?.refused) { state.pushProblem = `“${d.data.title || d.data.name}” could not be uploaded: ${b.refused}`; continue; }
      if (b?.retryAt > now) { uploadFailed = true; continue; }     // failed recently: wait before sending it again
      if (b?.unreadable) { state.pushProblem = `The picture “${d.data.title || d.data.name}” was lost on this device before it could be uploaded — please delete it and add it again.`; continue; }
      if (b && !b.uploaded) {
        // the stored picture must still have its bytes (see DB.ownBytes); one that lost them cannot be sent
        let body = null; try { body = b.blob && b.blob.size ? await DB.ownBytes(b.blob) : null; } catch {}
        if (!body || !body.size) {
          // maybe it reached the cloud before this device lost it: then fetch that copy instead
          await DB.del('blobs', d.id);
          if (await download(d.id, c).catch(() => null)) continue;
          await DB.put('blobs', { ...b, unreadable: true });
          state.pushProblem = `The picture “${d.data.title || d.data.name}” was lost on this device before it could be uploaded — please delete it and add it again.`;
          continue;
        }
        const { error } = await c.storage.from(BUCKET).upload(path, body, { upsert: true, contentType: d.data.type || 'application/octet-stream' });
        if (error) {
          state.pushProblem = 'A file could not be uploaded: ' + error.message;
          const code = Number(error.statusCode || error.status || 0);
          // too big, or not allowed: sending it again will not help
          if (code === 413 || code === 403 || /too large|exceeded the maximum|row-level security|not authorized/i.test(error.message || '')) await DB.put('blobs', { ...b, refused: error.message });
          else { const tries = (b.tries || 0) + 1; await DB.put('blobs', { ...b, tries, retryAt: now + Math.min(6 * 3600e3, 60e3 * 2 ** tries) }); uploadFailed = true; }
          continue;
        }
        // deleted while it was uploading: leave it gone
        if ((await DB.get('docs', d.id))?.deleted || !(await DB.get('blobs', d.id))) continue;
        await DB.put('blobs', { ...b, uploaded: true, tries: 0, retryAt: 0 });
      }
    }
    await DB.meta('uploadsPending', uploadFailed);
    for (const d of done) {
      const cur = await DB.get('docs', d.id);
      if (cur && cur.updated_at === d.updated_at) await DB.put('docs', { ...cur, dirty: false, base: cur.data, ...(d.kind === 'trip' ? { rev: d.updated_at } : {}) });
      else if (cur && d.kind === 'trip') await DB.put('docs', { ...cur, base: d.data, rev: d.updated_at });   // edited again while sending
    }
    return done.some((d) => d.kind === 'trip' && !d.deleted && !members.some((m) => m.trip_id === d.id));
  }

  async function fetchMissingBlobs(c) {
    const files = (await DB.all('docs')).filter((d) => d.kind === 'file' && !d.deleted);
    for (const f of files) {
      const have = await DB.get('blobs', f.id);
      if (have && (have.blob?.size || !have.uploaded)) continue;   // an emptied copy of an uploaded file is fetched again
      if ((f.data.size || 0) > 30 * 1024 * 1024) continue; // very large: fetched when opened
      await download(f.id, c).catch(() => {});
    }
  }
  async function download(id, c = getClient()) {
    if (!c) return null;
    const f = await DB.get('docs', id); if (!f) return null;
    const { data, error } = await c.storage.from(BUCKET).download(`${f.data.tripId}/${id}`);
    if (error) throw error;
    if (!data?.size) throw new Error('empty download');   // never replace a picture with nothing
    const rec = { id, blob: data, uploaded: true };
    await DB.put('blobs', rec);
    window.dispatchEvent(new CustomEvent('blob-ready', { detail: id }));
    return rec;
  }

  window.addEventListener('online', () => schedule(500));
  // Leaving the app (switching apps, locking the phone) pauses the page within a second or two on iPhone and iPad,
  // so a change made just before (e.g. Apply on Claude's suggestions) would wait for the next visit. Sync at once instead.
  const flush = () => { if (timer) { clearTimeout(timer); timer = null; run(); } };
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') schedule(300); else flush(); });
  window.addEventListener('pagehide', flush);
  setInterval(() => { if (document.visibilityState === 'visible') run(); }, 45000);

  return {
    cfg, setCfg, init, signIn, signUp, joinAsGuest, signOut, setName, sendReset, recover, changePassword,
    acceptInvite, createInvite, setRole, cancelInvites, removeMember, addMember, allMembers, knownPeople, membersOf, roleIn,
    schedule, run, download, state,
    // the signed-in person's access token, for calling the app's own Supabase functions
    token: async () => { const c = getClient(); return c ? (await c.auth.getSession()).data.session?.access_token || null : null; },
    on: (f) => listeners.add(f), off: (f) => listeners.delete(f),
  };
})();
