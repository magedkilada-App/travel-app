// Cuts a refined trip plan into one patch per change, so each change can be approved by the people it affects
// and applied without waiting for the others. A patch holds only what the change touches, before and after.
import { randomUUID } from 'node:crypto';
const isList = (v) => Array.isArray(v) && v.every((x) => x && typeof x === 'object' && !Array.isArray(x));
const same = (a, b) => {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a).filter((k) => a[k] !== undefined), kb = Object.keys(b).filter((k) => b[k] !== undefined);
  return ka.length === kb.length && ka.every((k) => same(a[k], b[k]));
};
// What differs: one entry per list item (by id) or trip detail (by field name)
export function touched(base, data) {
  const out = [];
  for (const k of new Set([...Object.keys(base), ...Object.keys(data)])) {
    if (same(base[k], data[k])) continue;
    if (isList(base[k] ?? []) && isList(data[k] ?? [])) {
      for (const x of data[k] || []) x.id ||= randomUUID();   // fixed here, so it is added once however many devices apply it
      const b = new Map((base[k] || []).map((x) => [x.id, x])), d = new Map((data[k] || []).map((x) => [x.id, x]));
      for (const id of new Set([...b.keys(), ...d.keys()])) if (!same(b.get(id), d.get(id))) out.push({ key: id, list: k, was: b.get(id), now: d.get(id) });
    } else out.push({ key: k, field: k, was: base[k], now: data[k] });
  }
  return out;
}
// "who": names or ids of the trip's travellers; empty, missing or "everyone" = everyone going
function whoIds(travellers, who, label) {
  const low = (v) => String(v || '').trim().toLowerCase(), list = [].concat(who ?? []).filter((w) => low(w) && low(w) !== 'everyone');
  return [...new Set(list.map((w) => {
    const hit = travellers.filter((p) => p.id === w || low(p.name) === low(w) || low(p.full) === low(w));
    if (hit.length !== 1) throw new Error(`“${w}” in “${label}” is not one of the travellers on this trip (${travellers.map((p) => p.name).join(', ') || 'none listed'}). Add them under Travellers first, or leave "who" out to ask everyone.`);
    return hit[0].id;
  }))];
}
// notes: [{ text, who, items }]. items = ids of list items, or names of trip details. Every difference belongs to
// exactly one change. All notes as plain strings (the old form) = one change that affects everyone.
export function split(base, data, notes) {
  const old = notes.every((n) => typeof n === 'string');
  if (!old && notes.some((n) => !n || typeof n !== 'object' || !String(n.text || '').trim())) throw new Error('Give every note as { "text", "who", "items" }, or all of them as plain lines.');
  const diff = touched(base, data);
  if (!diff.length) throw new Error('“data” is the same as “base”: nothing to suggest.');
  const changes = old ? [{ notes: notes.map((n) => n.trim()).filter(Boolean) }] : notes.map((n) => ({ ...n, notes: [n.text.trim()] }));
  if (!changes.length || !changes[0].notes.length) throw new Error('Add a "notes" array: one plain line per change, so people can see what they are agreeing to.');
  const owner = new Map();
  const rows = changes.map((c) => {
    const label = c.notes[0], keys = changes.length === 1 && !c.items ? diff.map((x) => x.key) : c.items || [];
    if (!keys.length) throw new Error(`“${label}” needs "items": the ids (or trip details) it changes.`);
    const patch = { base: {}, plan: {} };
    for (const key of new Set(keys)) {
      const hits = diff.filter((x) => x.key === key);
      if (!hits.length) throw new Error(`“${label}” names ${key}, which did not change.`);
      if (owner.has(key)) throw new Error(`${key} is in both “${owner.get(key)}” and “${label}”. Put it in one of them.`);
      owner.set(key, label);
      for (const x of hits) {
        if (x.field) { if (x.was !== undefined) patch.base[x.field] = x.was; if (x.now !== undefined) patch.plan[x.field] = x.now; continue; }
        (patch.base[x.list] ||= []); (patch.plan[x.list] ||= []);
        if (x.was) patch.base[x.list].push(x.was);
        if (x.now) patch.plan[x.list].push(x.now);
      }
    }
    return { notes: c.notes, who: whoIds(base.travellers || [], c.who, label), ...patch };
  });
  const left = diff.filter((x) => !owner.has(x.key));
  if (left.length) throw new Error('These differences are in no note:\n' + left.map((x) => `  ${x.key} (${x.list || 'trip detail'}) ${(x.now || x.was)?.title || (x.now || x.was)?.text || (x.now || x.was)?.name || ''}`).join('\n'));
  return rows;
}
