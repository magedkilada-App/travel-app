// Optional cloud sync through the user's own Supabase project.
// Nothing about the project is committed: URL + anon key live in this
// device's localStorage, entered once in Settings (or via a setup link).
const Sync = (() => {
  const CFG_KEY = 'travel.cfg';
  const TABLE = 'travel_docs';
  const BUCKET = 'travel-files';
  let client = null, running = false, again = false, timer = null;
  const listeners = new Set();
  const state = { status: 'off', message: '', last: null, email: null };

  function cfg() { try { return JSON.parse(localStorage.getItem(CFG_KEY) || 'null'); } catch { return null; } }
  function setCfg(c) {
    if (c) localStorage.setItem(CFG_KEY, JSON.stringify(c)); else localStorage.removeItem(CFG_KEY);
    client = null; init();
  }
  function emit() { listeners.forEach((f) => { try { f(state); } catch {} }); }
  function set(status, message = '') { state.status = status; state.message = message; emit(); }

  function getClient() {
    if (client) return client;
    const c = cfg();
    if (!c || !c.url || !c.key || !window.supabase) return null;
    client = window.supabase.createClient(c.url, c.key, {
      auth: { persistSession: true, autoRefreshToken: true, storageKey: 'travel.auth', detectSessionInUrl: false },
    });
    client.auth.onAuthStateChange((_e, session) => {
      state.email = session?.user?.email || null;
      emit();
    });
    return client;
  }

  async function user() {
    const c = getClient(); if (!c) return null;
    const { data } = await c.auth.getSession();
    return data.session?.user || null;
  }

  async function init() {
    state.last = await DB.meta('lastSyncAt') || null;
    const c = getClient();
    if (!c) { state.email = null; set('off'); return; }
    const u = await user();
    state.email = u?.email || null;
    set(u ? 'idle' : 'signedout');
    if (u) run();
  }

  async function signIn(email, password) {
    const c = getClient(); if (!c) throw new Error('Enter the project URL and key first.');
    const { error } = await c.auth.signInWithPassword({ email, password });
    if (error) throw error;
    // A fresh sign-in pulls everything again.
    await DB.meta('lastPull', null);
    state.email = email; set('idle'); run();
  }
  async function signUp(email, password) {
    const c = getClient(); if (!c) throw new Error('Enter the project URL and key first.');
    const { data, error } = await c.auth.signUp({ email, password });
    if (error) throw error;
    if (data.session) { state.email = email; set('idle'); run(); return 'in'; }
    return 'confirm';
  }
  async function signOut() {
    const c = getClient(); if (c) await c.auth.signOut();
    state.email = null; set('signedout');
  }

  function schedule(ms = 1500) {
    clearTimeout(timer);
    timer = setTimeout(run, ms);
  }

  async function run() {
    if (running) { again = true; return; }
    const c = getClient(); if (!c) return;
    if (!navigator.onLine) { set('offline', 'Offline — changes are saved on this device and will sync later.'); return; }
    const u = await user(); if (!u) { set('signedout'); return; }
    running = true; set('busy');
    let changed = false;
    try {
      changed = await pull(c, u) || changed;
      changed = await push(c, u) || changed;
      await fetchMissingBlobs(c, u);
      state.last = new Date().toISOString();
      await DB.meta('lastSyncAt', state.last);
      set('ok');
    } catch (e) {
      console.warn('sync', e);
      set('err', e.message || String(e));
    } finally {
      running = false;
      if (changed) window.dispatchEvent(new CustomEvent('docs-changed'));
      if (again) { again = false; schedule(300); }
    }
  }

  async function pull(c) {
    const since = await DB.meta('lastPull');
    let changed = false, cursor = since, from = 0;
    const PAGE = 500;
    for (;;) {
      let q = c.from(TABLE).select('id,kind,data,updated_at,deleted,synced_at').order('synced_at', { ascending: true }).range(from, from + PAGE - 1);
      // 10 s overlap so a row committed a moment late is never skipped; re-reading is harmless.
      if (since) q = q.gte('synced_at', new Date(Date.parse(since) - 10000).toISOString());
      const { data, error } = await q;
      if (error) throw error;
      for (const r of data) {
        r.updated_at = Number(r.updated_at);
        const l = await DB.get('docs', r.id);
        let next;
        if (!l) next = { ...r, dirty: false, base: r.data };
        else if (!l.dirty) {
          if (Merge.eq(l.data, r.data) && l.deleted === r.deleted) { next = null; }
          else next = { ...r, dirty: false, base: r.data };
        } else if (l.deleted || r.deleted) {
          next = l.updated_at >= r.updated_at ? { ...l, base: r.data } : { ...r, dirty: false, base: r.data };
        } else {
          const data = Merge.merge3(l.base || {}, l.data, r.data, l.updated_at >= r.updated_at);
          next = { ...l, data, base: r.data, updated_at: Math.max(l.updated_at, r.updated_at) + 1, dirty: true };
        }
        if (next) { delete next.synced_at; await DB.put('docs', next); changed = true; }
        if (r.deleted && r.kind === 'file') await DB.del('blobs', r.id);
        cursor = r.synced_at;
      }
      if (data.length < PAGE) break;
      from += PAGE;
    }
    if (cursor && cursor !== since) await DB.meta('lastPull', cursor);
    return changed;
  }

  async function push(c, u) {
    const docs = (await DB.all('docs')).filter((d) => d.dirty);
    if (!docs.length) return false;
    // Upload file contents before their record, so other devices can fetch them.
    for (const d of docs.filter((x) => x.kind === 'file')) {
      const path = `${u.id}/${d.id}`;
      if (d.deleted) { await c.storage.from(BUCKET).remove([path]); continue; }
      const b = await DB.get('blobs', d.id);
      if (b && !b.uploaded) {
        const { error } = await c.storage.from(BUCKET).upload(path, b.blob, { upsert: true, contentType: d.data.type || 'application/octet-stream' });
        if (error) throw error;
        await DB.put('blobs', { ...b, uploaded: true });
      }
    }
    const rows = docs.map((d) => ({ id: d.id, kind: d.kind, data: d.data, updated_at: d.updated_at, deleted: !!d.deleted, user_id: u.id }));
    for (let i = 0; i < rows.length; i += 200) {
      const { error } = await c.from(TABLE).upsert(rows.slice(i, i + 200), { onConflict: 'id' });
      if (error) throw error;
    }
    for (const d of docs) {
      const cur = await DB.get('docs', d.id);
      if (cur && cur.updated_at === d.updated_at) await DB.put('docs', { ...cur, dirty: false, base: cur.data });
    }
    return false;
  }

  async function fetchMissingBlobs(c, u) {
    const files = (await DB.all('docs')).filter((d) => d.kind === 'file' && !d.deleted);
    for (const f of files) {
      if (await DB.get('blobs', f.id)) continue;
      if ((f.data.size || 0) > 30 * 1024 * 1024) continue; // very large: fetched when opened
      await download(f.id, c, u).catch(() => {});
    }
  }

  async function download(id, c = getClient(), u) {
    if (!c) return null;
    u = u || await user(); if (!u) return null;
    const { data, error } = await c.storage.from(BUCKET).download(`${u.id}/${id}`);
    if (error) throw error;
    const rec = { id, blob: data, uploaded: true };
    await DB.put('blobs', rec);
    window.dispatchEvent(new CustomEvent('blob-ready', { detail: id }));
    return rec;
  }

  window.addEventListener('online', () => schedule(500));
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') schedule(300); });
  setInterval(() => { if (document.visibilityState === 'visible') run(); }, 60000);

  return { cfg, setCfg, init, signIn, signUp, signOut, schedule, run, download, state, on: (f) => listeners.add(f), off: (f) => listeners.delete(f) };
})();
