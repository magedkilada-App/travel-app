// Tiny IndexedDB wrapper. Stores:
//   docs  – {id, kind:'trip'|'template'|'file', data, updated_at, deleted, dirty, base}
//   blobs – {id, blob, uploaded}   (file contents, kept on the device)
//   meta  – {k, v}                 (sync cursor, cached exchange rates, …)
const DB = (() => {
  let dbp;
  function open() {
    if (dbp) return dbp;
    dbp = new Promise((res, rej) => {
      const r = indexedDB.open('travel', 1);
      r.onupgradeneeded = () => {
        const d = r.result;
        d.createObjectStore('docs', { keyPath: 'id' });
        d.createObjectStore('blobs', { keyPath: 'id' });
        d.createObjectStore('meta', { keyPath: 'k' });
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    return dbp;
  }
  async function tx(store, mode, fn) {
    const d = await open();
    return new Promise((res, rej) => {
      const t = d.transaction(store, mode);
      const s = t.objectStore(store);
      let out;
      const r = fn(s);
      if (r) r.onsuccess = () => { out = r.result; };
      t.oncomplete = () => res(out);
      t.onerror = () => rej(t.error);
      t.onabort = () => rej(t.error);
    });
  }
  return {
    all: (s) => tx(s, 'readonly', (st) => st.getAll()),
    get: (s, k) => tx(s, 'readonly', (st) => st.get(k)),
    put: (s, v) => tx(s, 'readwrite', (st) => st.put(v)),
    del: (s, k) => tx(s, 'readwrite', (st) => st.delete(k)),
    clear: (s) => tx(s, 'readwrite', (st) => st.clear()),
    // A photo picked on an iPhone is a File that can point at the original picture rather than hold its bytes;
    // stored like that it can come back EMPTY after a reload. Always store a copy of the bytes.
    async ownBytes(f) { return new Blob([await f.arrayBuffer()], { type: f.type || 'application/octet-stream' }); },
    async meta(k, v) {
      if (v === undefined) { const r = await this.get('meta', k); return r ? r.v : undefined; }
      return this.put('meta', { k, v });
    },
  };
})();
