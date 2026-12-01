// Two simulated devices syncing through an in-memory fake of the Supabase table.
// Run: node test/sync-sim.js
const fs = require('fs'), vm = require('vm'), path = require('path');
const root = path.join(__dirname, '..');
const server = { rows: new Map(), clock: 0, blobs: new Map() };
function fakeClient(uid) {
  return {
    auth: { getSession: async () => ({ data: { session: { user: { id: uid, email: 'test@example.com' } } } }), onAuthStateChange() {} },
    from() {
      let since = null, lo = 0, hi = 1e9;
      const q = {
        select() { return q; }, order() { return q; },
        range(a, b) { lo = a; hi = b; return q; },
        gte(_c, v) { since = v; return q; },
        then(res) {
          const all = [...server.rows.values()].filter((r) => !since || r.synced_at >= since).sort((a, b) => a.synced_at.localeCompare(b.synced_at));
          res({ data: all.slice(lo, hi + 1).map((r) => JSON.parse(JSON.stringify(r))), error: null });
        },
        async upsert(rows) { for (const r of rows) server.rows.set(r.id, { ...JSON.parse(JSON.stringify(r)), synced_at: new Date(Date.UTC(2030, 0, 1) + ++server.clock * 20000).toISOString() }); return { error: null }; },
      };
      return q;
    },
    storage: { from: () => ({ upload: async (p, b) => { server.blobs.set(p, b); return { error: null }; }, remove: async () => ({}), download: async (p) => ({ data: server.blobs.get(p), error: null }) }) },
  };
}
function device(name) {
  const stores = { docs: new Map(), blobs: new Map(), meta: new Map() };
  const DB = {
    all: async (s) => [...stores[s].values()].map((x) => structuredClone(x)),
    get: async (s, k) => structuredClone(stores[s].get(k)),
    put: async (s, v) => { stores[s].set(v.id ?? v.k, structuredClone(v)); },
    del: async (s, k) => { stores[s].delete(k); },
    async meta(k, v) { if (v === undefined) return stores.meta.get(k)?.v; stores.meta.set(k, { k, v }); },
  };
  const ctx = { DB, console, structuredClone, setTimeout, clearTimeout, setInterval: () => 0, Date, JSON, Math, Map, Set, Number, String, Object, Array, Promise, CustomEvent: class { constructor(t) { this.type = t; } },
    localStorage: { getItem: () => JSON.stringify({ url: 'x', key: 'y' }), setItem() {}, removeItem() {} },
    navigator: { onLine: true }, document: { addEventListener() {}, visibilityState: 'hidden' } };
  ctx.window = { addEventListener() {}, dispatchEvent() {}, supabase: { createClient: () => fakeClient('user-1') } };
  vm.createContext(ctx);
  for (const f of ['merge.js', 'sync.js']) vm.runInContext(fs.readFileSync(path.join(root, f), 'utf8').replace(/^const (\w+) =/m, 'globalThis.$1 ='), ctx);
  const save = async (doc) => { const cur = stores.docs.get(doc.id); doc.base = cur?.base; doc.updated_at = Math.max(Date.now(), (cur?.updated_at || 0) + 1); doc.dirty = true; await DB.put('docs', doc); };
  return { name, ctx, stores, save, sync: () => ctx.Sync.run(), get: (id) => structuredClone(stores.docs.get(id)) };
}
const assert = (c, m) => { if (!c) { console.error('FAIL:', m); process.exitCode = 1; } else console.log('ok  -', m); };
(async () => {
  const A = device('iPhone'), B = device('iPad');
  await A.save({ id: 't1', kind: 'trip', deleted: false, data: { name: 'Rome', notes: 'hello', bookings: [], packing: [{ id: 'p1', text: 'Passport', done: false }] } });
  await A.sync(); await B.sync();
  assert(B.get('t1')?.data.name === 'Rome', 'trip created on A appears on B');
  // concurrent edits
  let a = A.get('t1'); a.data.bookings.push({ id: 'b1', title: 'Flight', conf: 'XK7Q2P' }); a.data.notes = 'hello\nfrom iPhone'; await A.save(a);
  let b = B.get('t1'); b.data.packing[0].done = true; b.data.packing.push({ id: 'p2', text: 'Charger', done: false }); b.data.notes = 'hello\nfrom iPad'; await B.save(b);
  await A.sync(); await B.sync(); await A.sync();
  const fa = A.get('t1').data, fb = B.get('t1').data;
  assert(JSON.stringify(fa) === JSON.stringify(fb), 'both devices converge to the same trip');
  assert(fa.bookings.length === 1 && fa.packing.length === 2 && fa.packing[0].done, 'booking from A + packing changes from B both kept');
  assert(fa.notes.includes('from iPhone') && fa.notes.includes('from iPad'), 'notes edited on both devices: both texts kept');
  // deletion of an item on one device survives
  a = A.get('t1'); a.data.packing = a.data.packing.filter((p) => p.id !== 'p2'); await A.save(a);
  b = B.get('t1'); b.data.name = 'Rome 2027'; await B.save(b);
  await A.sync(); await B.sync(); await A.sync();
  assert(B.get('t1').data.packing.length === 1 && B.get('t1').data.name === 'Rome 2027' && A.get('t1').data.name === 'Rome 2027', 'item deleted on A stays deleted while B renamed the trip');
  // trip deletion
  a = A.get('t1'); a.deleted = true; await A.save(a); await A.sync(); await B.sync();
  assert(B.get('t1').deleted === true, 'trip deleted on A is deleted on B');
  assert(!A.get('t1').dirty && !B.get('t1').dirty, 'nothing left unsynced');
})();
