// Three-way merge used when the same trip was edited on two devices before
// they synced. base = last version both devices agreed on.
// Lists of {id,…} items are merged item by item, so a booking added on the
// iPhone and a packing tick on the iPad both survive. Free-text notes edited
// on both sides keep both texts.
const Merge = (() => {
  // Same content, whatever order the fields are in: the cloud (Postgres jsonb) hands fields back in its
  // own order, so comparing text made every item look changed — and could bring back a deleted one.
  const eq = (a, b) => {
    if (a === b) return true;
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
    if (Array.isArray(a)) return a.length === b.length && a.every((x, i) => eq(x, b[i]));
    const ka = Object.keys(a).filter((k) => a[k] !== undefined), kb = Object.keys(b).filter((k) => b[k] !== undefined);
    return ka.length === kb.length && ka.every((k) => b[k] !== undefined && eq(a[k], b[k]));
  };
  const isObj = (x) => x && typeof x === 'object' && !Array.isArray(x);
  const isIdArr = (a) => Array.isArray(a) && a.every((x) => isObj(x) && typeof x.id === 'string');

  function merge3(b, l, r, preferLocal, key) {
    if (eq(l, r)) return l;
    if (eq(l, b)) return r;
    if (eq(r, b)) return l;
    if (isIdArr(l) && isIdArr(r) && (b === undefined || isIdArr(b))) {
      const bm = new Map((b || []).map((x) => [x.id, x]));
      const lm = new Map(l.map((x) => [x.id, x]));
      const rm = new Map(r.map((x) => [x.id, x]));
      const ids = [...new Set([...l.map((x) => x.id), ...r.map((x) => x.id)])];
      const out = [];
      for (const id of ids) {
        const inB = bm.has(id), inL = lm.has(id), inR = rm.has(id);
        if (inL && inR) out.push(merge3(bm.get(id), lm.get(id), rm.get(id), preferLocal));
        else if (inL) { if (!inB || !eq(lm.get(id), bm.get(id))) out.push(lm.get(id)); }
        else if (inR) { if (!inB || !eq(rm.get(id), bm.get(id))) out.push(rm.get(id)); }
      }
      return out;
    }
    if (isObj(l) && isObj(r)) {
      const bo = isObj(b) ? b : {};
      const out = {};
      for (const k of new Set([...Object.keys(l), ...Object.keys(r)])) {
        if (!(k in l)) { if (!(k in bo) || !eq(r[k], bo[k])) out[k] = r[k]; continue; }
        if (!(k in r)) { if (!(k in bo) || !eq(l[k], bo[k])) out[k] = l[k]; continue; }
        out[k] = merge3(bo[k], l[k], r[k], preferLocal, k);
      }
      return out;
    }
    if (key === 'notes' && typeof l === 'string' && typeof r === 'string') {
      const [win, lose] = preferLocal ? [l, r] : [r, l];
      if (win.includes(lose)) return win;
      if (lose.includes(win)) return lose;
      return win + '\n\n— also edited on another device —\n' + lose;
    }
    return preferLocal ? l : r;
  }
  return { merge3, eq };
})();
