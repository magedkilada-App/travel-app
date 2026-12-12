// Simulated devices syncing + sharing through an in-memory fake of the
// Supabase tables. The fake applies the same membership rules as
// supabase/setup.sql (RLS + triggers). Run: node test/sync-sim.js
const fs = require('fs'), vm = require('vm'), path = require('path');
const root = path.join(__dirname, '..');
const server = { docs: new Map(), members: [], invites: new Map(), clock: 0, blobs: new Map() };
const now = () => new Date(Date.UTC(2030, 0, 1) + ++server.clock * 20000).toISOString();
const isMember = (uid, t) => server.members.some((m) => m.trip_id === t && m.user_id === uid);
const isOwner = (uid, t) => server.members.some((m) => m.trip_id === t && m.user_id === uid && m.role === 'owner');
const canSee = (uid, r) => (r.trip_id == null && (r.user_id === uid || (r.for_user === uid && r.visibility === 'private'))) || (isMember(uid, r.trip_id) && (r.visibility !== 'private' || r.user_id === uid || r.for_user === uid));

function fakeClient(uid) {
  const table = (name) => {
    let filters = [], lo = 0, hi = 1e9, since = null, op = 'select', payload = null, single = false;
    const q = {
      select() { return q; }, order() { return q; }, single() { single = true; return q; },
      range(a, b) { lo = a; hi = b; return q; },
      gte(_c, v) { since = v; return q; },
      eq(c, v) { filters.push([c, v]); return q; },
      insert(v) { op = 'insert'; payload = v; return q; },
      update(v) { op = 'update'; payload = v; return q; },
      delete() { op = 'delete'; return q; },
      async upsert(rows) {
        for (const r of [].concat(rows)) {
          const old = server.docs.get(r.id);
          if (old) {
            if (!canSee(uid, old)) return { error: { message: 'RLS' } };
            if (old.kind === 'trip' && r.deleted && !old.deleted && !isOwner(uid, old.id)) return { error: { message: 'Only the trip owner can delete a trip' } };
            if (r.visibility !== old.visibility && old.user_id !== uid) return { error: { message: 'Only the person who added this can change who sees it' } };
            if (old.visibility === 'private' && old.user_id !== uid) return { error: { message: 'RLS: private rows are written only by their creator' } };
            server.docs.set(r.id, { ...old, data: r.data, updated_at: r.updated_at, deleted: r.deleted, visibility: r.visibility, for_user: r.visibility === 'private' ? (r.for_user ?? null) : null, synced_at: now() });
          } else {
            const row = { ...r, user_id: uid, trip_id: r.kind === 'trip' ? r.id : r.trip_id, synced_at: now() };
            const ok = (row.kind === 'template' && row.trip_id == null) || isMember(uid, row.trip_id) || (row.kind === 'trip' && !server.members.some((m) => m.trip_id === row.id));
            if (!ok) return { error: { message: 'RLS insert' } };
            if (!canSee(uid, row)) return { error: { message: 'new row violates row-level security policy for table "travel_docs"' } };
            server.docs.set(r.id, JSON.parse(JSON.stringify(row)));
            if (row.kind === 'trip') server.members.push({ trip_id: row.id, user_id: uid, role: 'owner', name: 'owner', email: null, added_at: now() });
          }
        }
        return { error: null };
      },
      then(res) {
        const match = (r) => filters.every(([c, v]) => r[c] === v);
        if (name === 'travel_docs' && op === 'insert') {
          for (const r of [].concat(payload)) {
            if (server.docs.has(r.id)) return res({ error: { code: '23505', message: 'duplicate key value violates unique constraint' } });
            const row = { ...r, user_id: uid, trip_id: r.kind === 'trip' ? r.id : r.trip_id, synced_at: now() };
            const ok = (row.kind === 'template' && row.trip_id == null) || isMember(uid, row.trip_id) || (row.kind === 'trip' && !server.members.some((m) => m.trip_id === row.id));
            if (!ok) return res({ error: { message: 'RLS insert' } });
            server.docs.set(r.id, JSON.parse(JSON.stringify(row)));
            if (row.kind === 'trip') server.members.push({ trip_id: row.id, user_id: uid, role: 'owner', name: 'owner', email: null, added_at: now() });
          }
          return res({ error: null });
        }
        if (name === 'travel_docs' && op === 'update') {
          const hit = [...server.docs.values()].filter((r) => canSee(uid, r) && match(r)), bad = hit.find((r) => r.kind === 'trip' && payload.deleted && !r.deleted && !isOwner(uid, r.id));
          if (bad) return res({ data: null, error: { message: 'Only the trip owner can delete a trip' } });
          for (const r of hit) { server.writes = (server.writes || 0) + 1; server.docs.set(r.id, { ...r, ...JSON.parse(JSON.stringify(payload)), synced_at: now() }); }
          return res({ data: hit.map((r) => ({ id: r.id })), error: null });
        }
        if (name === 'travel_docs') {
          const all = [...server.docs.values()].filter((r) => canSee(uid, r) && match(r) && (!since || r.synced_at >= since)).sort((a, b) => a.synced_at.localeCompare(b.synced_at));
          return res({ data: all.slice(lo, hi + 1).map((r) => JSON.parse(JSON.stringify(r))), error: null });
        }
        if (name === 'travel_members') {
          if (op === 'delete') {
            const before = server.members.length;
            server.members = server.members.filter((m) => !(match(m) && m.role !== 'owner' && (m.user_id === uid || isOwner(uid, m.trip_id))));
            return res({ error: before === server.members.length ? { message: 'nothing removed' } : null });
          }
          if (op === 'update') { server.members.filter((m) => m.user_id === uid && match(m)).forEach((m) => Object.assign(m, payload)); return res({ error: null }); }
          return res({ data: server.members.filter((m) => isMember(uid, m.trip_id)).map((m) => ({ ...m })), error: null });
        }
        if (name === 'travel_invites') {
          if (op === 'insert') {
            if (!isOwner(uid, payload.trip_id)) return res({ data: null, error: { message: 'RLS invite' } });
            const token = 'tok' + server.clock++; server.invites.set(token, { trip_id: payload.trip_id, revoked: false });
            return res({ data: single ? { token } : [{ token }], error: null });
          }
          if (op === 'update') { for (const v of server.invites.values()) if (filters.every(([c, x]) => v[c] === x) && isOwner(uid, v.trip_id)) v.revoked = true; return res({ error: null }); }
        }
        return res({ data: [], error: null });
      },
    };
    return q;
  };
  return {
    auth: { getSession: async () => ({ data: { session: { user: { id: uid, email: uid + '@example.com' } } } }), onAuthStateChange() {}, updateUser: async () => ({}) },
    from: table,
    async rpc(fn, args) {
      const inv = server.invites.get(args.p_token);
      if (!inv || inv.revoked) return { data: null, error: { message: 'This invite link has expired or was cancelled.' } };
      if (!isMember(uid, inv.trip_id)) server.members.push({ trip_id: inv.trip_id, user_id: uid, role: 'editor', name: args.p_name, email: null, added_at: now() });
      return { data: inv.trip_id, error: null };
    },
    channel: () => ({ on() { return this; }, subscribe() { return this; } }), removeChannel() {},
    storage: { from: () => ({ upload: async (p, b) => { if (server.failUploads) { server.failUploads--; return { error: { message: 'network connection was lost' } }; } server.blobs.set(p, b); return { error: null }; }, remove: async (ps) => { if (server.failRemoves) { server.failRemoves--; return { error: { message: 'network connection was lost' } }; } ps.forEach((p) => server.blobs.delete(p)); return { error: null }; }, download: async (p) => ({ data: server.blobs.get(p), error: null }) }) },
  };
}
function device(name, uid) {
  const stores = { docs: new Map(), blobs: new Map(), meta: new Map() };
  const DB = {
    all: async (s) => [...stores[s].values()].map((x) => structuredClone(x)),
    get: async (s, k) => structuredClone(stores[s].get(k)),
    put: async (s, v) => { stores[s].set(v.id ?? v.k, structuredClone(v)); },
    del: async (s, k) => { stores[s].delete(k); },
    async meta(k, v) { if (v === undefined) return stores.meta.get(k)?.v; stores.meta.set(k, { k, v }); },
  };
  DB.ownBytes = async (f) => new Blob([await f.arrayBuffer()], { type: f.type || 'application/octet-stream' });
  const ctx = { DB, Blob, console: { ...console, warn() {} }, structuredClone, setTimeout, clearTimeout, setInterval: () => 0, Date, JSON, Math, Map, Set, Number, String, Object, Array, Promise,
    CustomEvent: class { constructor(t) { this.type = t; } },
    localStorage: { getItem: () => JSON.stringify({ url: 'x', key: 'y' }), setItem() {}, removeItem() {} },
    location: { origin: 'https://example', pathname: '/' },
    navigator: { onLine: true }, document: { addEventListener() {}, visibilityState: 'hidden' } };
  ctx.window = { addEventListener() {}, dispatchEvent() {}, supabase: { createClient: () => fakeClient(uid) } };
  vm.createContext(ctx);
  for (const f of ['merge.js', 'sync.js']) vm.runInContext(fs.readFileSync(path.join(root, f), 'utf8').replace(/^const (\w+) =/m, 'globalThis.$1 ='), ctx);
  const save = async (doc) => { const cur = stores.docs.get(doc.id); doc.base = cur?.base; doc.updated_at = Math.max(Date.now(), (cur?.updated_at || 0) + 1); doc.dirty = true; await DB.put('docs', doc); };
  return { name, ctx, S: ctx.Sync, stores, save, sync: async () => { while (ctx.Sync.state.status === 'busy') await new Promise((r) => setImmediate(r)); return ctx.Sync.run(); }, get: (id) => structuredClone(stores.docs.get(id)) };
}
const assert = (c, m) => { if (!c) { console.error('FAIL:', m); process.exitCode = 1; } else console.log('ok  -', m); };
const edit = async (dev, id, fn) => { const d = dev.get(id); fn(d.data); await dev.save(d); };

(async () => {
  const A = device('owner iPhone', 'owner'), A2 = device('owner iPad', 'owner'), G = device('guest phone', 'guest'), X = device('stranger', 'stranger');
  for (const d of [A, A2, G, X]) await d.ctx.Sync.init();

  // Own trip syncs to the owner's second device
  await A.save({ id: 't1', kind: 'trip', deleted: false, data: { name: 'Rome', notes: 'hello', transport: [], housing: [], activities: [], food: [], todo: [{ id: 'p1', text: 'Passport', done: false, group: 'Documents' }], expenses: [] } });
  await A.sync(); await A2.sync();
  assert(A2.get('t1')?.data.name === 'Rome', 'trip created on iPhone appears on iPad');
  assert(A.S.roleIn('t1') === 'owner', 'creator is the owner');

  // Concurrent edits on two devices merge
  await edit(A, 't1', (d) => { d.transport.push({ id: 'f1', type: 'flight', title: 'MS791', conf: 'XK7Q2P' }); d.notes = 'hello\nfrom iPhone'; });
  await edit(A2, 't1', (d) => { d.todo[0].done = true; d.todo.push({ id: 'p2', text: 'Charger', group: 'Electronics', done: false }); d.notes = 'hello\nfrom iPad'; });
  await A.sync(); await A2.sync(); await A.sync();
  const fa = A.get('t1').data;
  assert(JSON.stringify(fa) === JSON.stringify(A2.get('t1').data), 'both devices converge');
  assert(fa.transport.length === 1 && fa.todo.length === 2 && fa.todo[0].done, 'flight from one device + to-do changes from the other both kept');
  assert(fa.notes.includes('from iPhone') && fa.notes.includes('from iPad'), 'notes edited on both devices keep both texts');

  // Strangers see nothing
  await X.sync();
  assert(!X.get('t1'), 'someone not invited cannot see the trip');

  // Invite → guest joins → sees and edits
  const token = await A.S.createInvite('t1');
  await G.sync();
  const joined = await G.S.acceptInvite(token, 'Mona');
  assert(joined === 't1' && G.get('t1')?.data.name === 'Rome', 'guest joins with the invite link and gets the trip');
  assert(G.S.roleIn('t1') === 'editor', 'guest is an editor');
  await edit(G, 't1', (d) => { d.food.push({ id: 'r1', title: 'Da Enzo', date: '2027-06-04', time: '20:00' }); });
  await edit(A, 't1', (d) => { d.housing.push({ id: 'h1', type: 'hotel', title: 'Hotel Artemide' }); });
  await G.sync(); await A.sync(); await G.sync(); await A2.sync();
  assert(A.get('t1').data.food[0]?.title === 'Da Enzo' && G.get('t1').data.housing[0]?.title === 'Hotel Artemide' && A2.get('t1').data.food.length === 1, 'guest and owner edits reach everyone');

  // Private items: a passport row added by the owner is invisible to the guest
  await A.save({ id: 'pp1', kind: 'item', deleted: false, visibility: 'private', data: { tripId: 't1', section: 'doccheck', text: 'Passport', number: 'A1234567' } });
  await A.save({ id: 'tk1', kind: 'item', deleted: false, visibility: 'trip', data: { tripId: 't1', section: 'health', htype: 'travel', insurer: 'AXA' } });
  await A.sync(); await G.sync(); await A2.sync();
  assert(!G.get('pp1') && G.get('tk1')?.data.insurer === 'AXA', 'guest sees shared items but not the owner\'s private passport');
  assert(A2.get('pp1')?.data.number === 'A1234567', 'private item reaches the owner\'s other device');
  // Making a shared item private: new id + tombstone, so the guest's copy disappears
  const tk = A.get('tk1'); await A.save({ id: 'tk1-p', kind: 'item', deleted: false, visibility: 'private', data: tk.data }); tk.deleted = true; await A.save(tk);
  await A.sync(); await G.sync();
  assert(G.get('tk1')?.deleted === true && !G.get('tk1-p'), 'shared item made private is removed from the guest and the private copy stays hidden');
  // The guest cannot flip the visibility of someone else's row
  await A.save({ id: 'tk2', kind: 'item', deleted: false, visibility: 'trip', data: { tripId: 't1', section: 'health', htype: 'travel', insurer: 'Allianz' } });
  await A.sync(); await G.sync();
  const g2 = G.get('tk2'); g2.visibility = 'private'; await G.save(g2); await G.sync();
  assert(server.docs.get('tk2').visibility === 'trip', 'an editor cannot make someone else\'s item private');
  { const g3 = G.get('tk2'); g3.visibility = 'trip'; g3.dirty = false; await G.ctx.DB.put('docs', g3); }

  // Guest cannot delete the trip; owner can remove the guest
  const gd = G.get('t1'); gd.deleted = true; await G.save(gd); await G.sync();
  assert(!server.docs.get('t1').deleted, 'an editor cannot delete the trip for everyone');
  await A.S.removeMember('t1', 'guest'); await G.sync();
  assert(!G.get('t1') && !G.get('tk2'), 'removed guest loses the trip and its items from their device');
  await A.S.cancelInvites('t1');
  let err = null; try { await G.S.acceptInvite(token, 'Mona'); } catch (e) { err = e; }
  assert(err && /expired|cancelled/.test(err.message), 'cancelled invite links stop working');

  // A photo whose upload was cut off (app sent to the background) is uploaded on the next sync, even with nothing else to sync
  await A.save({ id: 'f9', kind: 'file', deleted: false, visibility: 'private', data: { tripId: 't1', name: 'passport.jpg', type: 'image/jpeg', size: 5, docType: 'passport' } });
  await A.ctx.DB.put('blobs', { id: 'f9', blob: new Blob(['BYTES'], { type: 'image/jpeg' }), uploaded: false });
  server.failUploads = 1; await A.sync();
  assert(server.docs.get('f9') && !server.blobs.has('t1/f9'), 'file row synced but its upload failed');
  await A.sync();
  assert(!server.blobs.has('t1/f9'), 'a failed upload waits before it is sent again (no resending every sync)');
  A.stores.blobs.get('f9').retryAt = 0;   // … the wait is over
  await A.sync();
  assert(await server.blobs.get('t1/f9')?.text() === 'BYTES' && A.stores.blobs.get('f9').uploaded, 'the failed upload is retried on the next sync with nothing else to sync');
  // A picture whose bytes were lost on the device (iPhone) is not sent empty: it is flagged and the person is told
  await A.save({ id: 'f10', kind: 'file', deleted: false, visibility: 'private', data: { tripId: 't1', name: 'IMG_5986.jpg', type: 'image/jpeg', size: 5, docType: 'passport' } });
  await A.ctx.DB.put('blobs', { id: 'f10', blob: new Blob([]), uploaded: false });
  await A.sync();
  assert(!server.blobs.has('t1/f10') && A.stores.blobs.get('f10').unreadable && /IMG_5986.*add it again/.test(A.S.state.pushProblem), 'an emptied picture is not uploaded and the person is asked to add it again');
  { const f = A.get('f10'); f.deleted = true; await A.save(f); await A.sync(); }

  // Owner deletes the trip
  const ad = A.get('t1'); ad.deleted = true; await A.save(ad); await A.sync(); await A2.sync();
  assert(A2.get('t1').deleted === true, 'trip deleted by the owner is deleted on the other device');
  assert(![A, A2].some((d) => [...d.stores.docs.values()].some((x) => x.dirty)), 'nothing left unsynced');

  // A deleted file leaves the cloud storage; a removal that fails is tried again later
  server.blobs.set('t1/f9', new Blob(['BYTES'])); 
  const f9 = A.get('f9'); f9.deleted = true; await A.save(f9);
  server.failRemoves = 1; await A.sync();
  assert(server.blobs.has('t1/f9') && server.docs.get('f9').deleted, 'deletion synced but removing the file from storage failed');
  await A.sync();
  assert(!server.blobs.has('t1/f9'), 'the removal is tried again and the file leaves cloud storage');

  // Deleted on one device while another edits its details: the edit wins, and the picture survives
  await A.save({ id: 'f8', kind: 'file', deleted: false, visibility: 'trip', data: { tripId: 't1', name: 'ticket.jpg', type: 'image/jpeg', size: 6, docType: 'ticket' } });
  await A.ctx.DB.put('blobs', { id: 'f8', blob: new Blob(['TICKET'], { type: 'image/jpeg' }), uploaded: false });
  await A.sync(); await A2.sync();
  assert(A2.stores.blobs.get('f8')?.blob?.size === 6, 'the other device has the picture');
  const del = A.get('f8'); del.deleted = true; await A.save(del); await A.sync();
  assert(!server.blobs.has('t1/f8'), 'deleted on the first device');
  await new Promise((r) => setTimeout(r, 5));
  const ed = A2.get('f8'); ed.data.title = 'Return ticket'; await A2.save(ed);   // edited later, before it heard of the deletion
  await A2.sync(); await A2.sync();
  assert(!A2.get('f8').deleted && A2.stores.blobs.get('f8')?.blob?.size === 6, 'the later edit wins and keeps its picture');
  assert(server.blobs.get('t1/f8')?.size === 6, 'and the picture is sent to the cloud again');

  // A private document filed under another member: that member can open it, nobody else can
  if (!server.members.some((m) => m.trip_id === 't1' && m.user_id === 'guest')) server.members.push({ trip_id: 't1', user_id: 'guest', role: 'editor', name: 'Zara', email: null, added_at: new Date().toISOString() });
  await G.sync();
  await A.save({ id: 'zp1', kind: 'file', deleted: false, visibility: 'private', for_user: 'guest', data: { tripId: 't1', name: 'zara-passport.jpg', type: 'image/jpeg', size: 4, docType: 'passport', traveller: 'Zara' } });
  await A.ctx.DB.put('blobs', { id: 'zp1', blob: new Blob(['ZARA'], { type: 'image/jpeg' }), uploaded: false });
  await A.sync(); await G.sync(); await X.sync();
  assert(G.get('zp1')?.data.traveller === 'Zara' && G.stores.blobs.get('zp1')?.blob?.size === 4, 'the member it is for gets the private document and its picture');
  assert(!X.get('zp1'), 'a stranger does not');
  const gz = G.get('zp1'); gz.data.title = 'changed by Zara'; await G.save(gz); await G.sync();
  assert(server.docs.get('zp1').data.title === undefined, 'the member it is for cannot change it');

  // My documents: a passport kept by one traveller for another reaches that traveller only, read-only
  await A.save({ id: 'md1', kind: 'template', deleted: false, visibility: 'private', for_user: 'guest', data: { type: 'mydoc', dtype: 'passport', person: 'Zara', number: 'TH1', expiry: '2030-01-01' } });
  await A.save({ id: 'md2', kind: 'template', deleted: false, visibility: 'private', data: { type: 'mydoc', dtype: 'passport', person: 'Me', number: 'EG1', expiry: '2030-01-01' } });
  await A.sync(); await G.sync(); await X.sync();
  assert(G.get('md1')?.data.number === 'TH1', 'the traveller a document is kept for gets it');
  assert(!G.get('md2') && !X.get('md1') && !X.get('md2'), 'nobody else gets my documents');
  const gm = G.get('md1'); gm.data.number = 'changed'; await G.save(gm); await G.sync();
  assert(server.docs.get('md1').data.number === 'TH1', 'the traveller it is kept for cannot change it');
  await G.save({ id: 'md3', kind: 'template', deleted: false, visibility: 'private', data: { type: 'mydoc', dtype: 'passport', person: 'Zara', number: 'TH2', expiry: '2031-01-01' } });
  await G.sync(); await A.sync();
  assert(server.docs.get('md3')?.data.number === 'TH2' && !A.get('md3'), 'each traveller adds their own, private to them');

  // A ticked to-do stays on everyone's list as done; removing it removes it for everyone
  const td = (d) => d.get('t2')?.data.todo;
  await A.save({ id: 't2', kind: 'trip', deleted: false, visibility: 'trip', data: { name: 'Lists', todo: [{ id: 'p', text: 'Passport', done: false, due: '' }, { id: 'q', text: 'Adapter', done: false, due: '' }] } });
  await A.sync();
  if (!server.members.some((m) => m.trip_id === 't2' && m.user_id === 'guest')) server.members.push({ trip_id: 't2', user_id: 'guest', role: 'editor', name: 'Zara', email: null, added_at: new Date().toISOString() });
  await A2.sync(); await G.sync();
  const lst = A.get('t2'); lst.data.todo[0].done = true; await A.save(lst); await A.sync(); await A2.sync(); await G.sync();
  assert([A2, G].every((d) => td(d)?.length === 2 && td(d).find((x) => x.id === 'p').done), 'a ticked to-do stays, as done, on the other device and for the other traveller');
  const rmv = G.get('t2'); rmv.data.todo = rmv.data.todo.filter((x) => x.id !== 'p'); await G.save(rmv); await G.sync(); await A.sync(); await A2.sync(); await G.sync();
  assert([A, A2, G].every((d) => td(d).length === 1 && td(d)[0].id === 'q'), 'a removed to-do is gone everywhere and does not come back');

  // Shopping works the same way, and the expense logged from a bought item outlives it
  const sh = A.get('t2'); sh.data.shopping = [{ id: 's1', text: 'Tea', done: true, expenseId: 'e1' }, { id: 's2', text: 'Socks', done: false }]; sh.data.expenses = [{ id: 'e1', text: 'Tea', amount: 5, currency: 'EUR', fromShopping: 's1' }];
  await A.save(sh); await A.sync(); await A2.sync(); await G.sync();
  assert([A2, G].every((d) => d.get('t2').data.shopping.find((x) => x.id === 's1')?.done && d.get('t2').data.shopping.length === 2), 'a bought item stays, as bought, for everyone');
  const gs = G.get('t2'); gs.data.shopping = gs.data.shopping.filter((x) => x.id !== 's1'); await G.save(gs);
  const as = A.get('t2'); as.data.shopping.find((x) => x.id === 's2').done = true; await A.save(as);   // at the same time, another tick elsewhere
  await G.sync(); await A.sync(); await A2.sync(); await G.sync();
  assert([A, A2, G].every((d) => { const x = d.get('t2').data; return x.shopping.length === 1 && x.shopping[0].id === 's2' && x.shopping[0].done && x.expenses.length === 1; }), 'a removed bought item is gone everywhere, the other tick and the logged expense are kept');

  // Another device saves between our look and our save: neither change may be lost
  const at2 = A.get('t2');
  at2.data.transport = [{ id: 'fx', title: 'LH1', who: ['p1'] }]; await A.save(at2);
  // A2 looks, then A's change lands, then A2 saves
  const a2 = A2.get('t2'); a2.data.shopping[0].text = 'Wool socks'; await A2.save(a2);
  const merge0 = A2.ctx.DB.all; let once = true;
  A2.ctx.DB.all = async (s) => { if (s === 'docs' && once) { once = false; await A.sync(); } return merge0(s); };
  await A2.sync(); A2.ctx.DB.all = merge0; await A.sync(); await A2.sync();
  assert([A, A2].every((d) => { const x = d.get('t2').data; return x.transport?.[0]?.who?.[0] === 'p1' && x.shopping[0].text === 'Wool socks'; }) && server.docs.get('t2').data.transport?.length === 1, 'a save that lands just before ours is merged, not overwritten');
  const w0 = server.writes; for (let i = 0; i < 4; i++) { await A.sync(); await A2.sync(); await G.sync(); }
  assert(server.writes === w0, 'devices that agree stop saving');

  // The cloud returns fields in its own order: that is not a change, and must not undo a deletion
  const M = A.ctx.Merge;
  assert(M.eq({ id: '1', text: 'x', done: false, due: undefined }, { done: false, id: '1', text: 'x' }) && !M.eq({ id: '1', text: 'x' }, { id: '1', text: 'y' }) && !M.eq([1, 2], [2, 1]) && !M.eq({ a: null }, {}), 'same content in another field order is equal; real differences are not');
  const base = { name: 'T', todo: [{ id: 'a', text: 'A', done: false }, { id: 'b', text: 'B', done: false }] };
  const cloud = { name: 'T', todo: [{ done: false, id: 'a', text: 'A' }, { done: true, id: 'b', text: 'B' }] };
  const mine = { name: 'T', todo: [{ id: 'b', text: 'B', done: false }] };
  const mg = M.merge3(base, mine, cloud, true);
  assert(mg.todo.length === 1 && mg.todo[0].id === 'b' && mg.todo[0].done === true, 'an item I deleted stays deleted while the other person\'s tick is kept');
})();

// The version shown in Settings matches the service worker's
{
  const fs = require('fs'), path = require('path'), root = path.join(__dirname, '..');
  const b = +/const BUILD = (\d+)/.exec(fs.readFileSync(path.join(root, 'app.js'), 'utf8'))[1];
  const v = +/const VERSION = 'trips-v(\d+)'/.exec(fs.readFileSync(path.join(root, 'sw.js'), 'utf8'))[1];
  if (b !== v) { console.log(`FAIL BUILD ${b} in app.js differs from sw.js trips-v${v}`); process.exitCode = 1; } else console.log('ok BUILD matches sw.js');
}
