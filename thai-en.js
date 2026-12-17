/* Thai ↔ English for the rest of the group.
   When someone writes in Thai (a booking title, a to-do, a note), people who use the app in English see
   it in English, marked 🌐; and what someone writes in English is shown in Thai, marked 🌐, to people who
   use the app in Thai (app wording itself is translated by i18n.js, not here). The Thai stays exactly as written: edit forms show it, and whoever wrote it
   sees it unchanged. Translations are made once by Claude, through the trips-translate Supabase function
   (the API key lives in Supabase, never in the app), and saved inside the trip as data.translations, so
   every device on the trip shows the same English without asking again. People who can only view a trip
   keep their translations on their own device. Offline, or if translation fails, the Thai is shown as it
   is and the app tries again later. Off in Settings → "Translate what people write". */
const ThaiEn = (() => {
  const KEY = 'travel.thaiEn', LOCAL = 'travel.thaiEn.cache', MARK = ' 🌐';
  const THAI = /[฀-๿]/;
  const to = () => I18N.lang === 'th' ? 'th' : 'en';
  // English worth translating for a Thai reader: real words, not only codes, numbers or a name
  const ENGLISH = (s) => !THAI.test(s) && !/^(https?:\/\/|www\.)\S+$|^\S+@\S+$/i.test(s.trim()) && /[a-z]{3,}/.test(s) && (/\s/.test(s.trim()) || /^[a-z]/.test(s.trim()));
  const SKIP = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'INPUT', 'OPTION', 'SELECT', 'CODE', 'PRE']);
  const MAX_ONE = 4000, MAX_TEXTS = 40, MAX_ALL = 12000, RETRY = 10 * 60 * 1000;
  const norm = (s) => s.replace(/\s+/g, ' ').trim();
  const orig = new WeakMap();                       // text node → its Thai, to put back
  const failed = new Map();                         // text → when it last failed
  let queue = new Set(), timer = null, busy = false, blocked = false, cache = null, obs = null;

  const enabled = () => localStorage.getItem(KEY) !== 'off';
  const active = () => enabled() && (I18N.lang === 'en' || I18N.lang === 'th');
  // Text this device should translate: Thai on an English device; English people wrote on a Thai device
  // (app wording i18n.js translates is left to it)
  const wanted = (k) => to() === 'en' ? THAI.test(k) : ENGLISH(k) && I18N.tr(k) === k;
  function local() { try { return JSON.parse(localStorage.getItem(LOCAL) || '{}'); } catch { return {}; } }

  // Every translation this device knows: the ones saved in trips plus its own
  function known() {
    if (cache) return cache;
    cache = new Map(Object.entries(local()));
    for (const t of trips()) for (const [k, v] of Object.entries(t.data.translations || {})) if (v) cache.set(k, v);
    return cache;
  }

  function skip(el) { return !el || SKIP.has(el.tagName) || el.closest('[data-no-tr],[contenteditable="true"]'); }
  // Passports, IDs, insurance and My documents: their text is never sent out to be translated
  const privatePage = () => /^#\/mydocs|^#\/trip\/[^/]+\/(documents|health)(\/|$)/.test(location.hash);
  function doText(n) {
    const p = n.parentElement; if (!active() || skip(p) || privatePage()) return;
    const raw = orig.get(n) ?? n.nodeValue;
    const k = norm(raw); if (!k || k.length > MAX_ONE || !wanted(k)) return;
    const en = known().get(k);
    if (en) {
      const shown = raw.match(/^\s*/)[0] + en + MARK + raw.match(/\s*$/)[0];
      if (n.nodeValue !== shown) { orig.set(n, raw); n.nodeValue = shown; if (!p.title) p.title = k; }
    } else if (!(Date.now() - (failed.get(k) || 0) < RETRY)) { queue.add(k); later(); }
  }
  function apply(root = document.body) {
    if (!active() || !root) return;
    if (root.nodeType === 3) return doText(root);
    if (root.nodeType !== 1 || skip(root)) return;
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) doText(n);
  }
  function restore() {
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) if (orig.has(n)) {
      const p = n.parentElement; if (p && p.title === norm(orig.get(n))) p.removeAttribute('title');
      n.nodeValue = orig.get(n); orig.delete(n);
    }
  }
  function watch() {
    if (obs || !active()) return;
    obs = new MutationObserver((list) => {
      for (const m of list) {
        if (m.type === 'characterData') { if (!orig.has(m.target) || !m.target.nodeValue.endsWith(MARK)) { orig.delete(m.target); doText(m.target); } }
        else m.addedNodes.forEach((n) => apply(n));
      }
    });
    obs.observe(document.body, { childList: true, subtree: true, characterData: true });
  }
  function refresh() {
    queue.clear(); restore();                       // a new language: put back what the other direction showed
    if (active()) { apply(); watch(); }
    else { obs?.disconnect(); obs = null; }
  }

  function later(ms = 1200) { clearTimeout(timer); timer = setTimeout(flush, ms); }
  async function flush() {
    if (busy || blocked || !queue.size || !active()) return;
    const c = Sync.cfg(), token = await Sync.token?.();
    if (!c?.url || !token || !navigator.onLine) return;       // not signed in or offline: try again when that changes
    const texts = []; let total = 0;
    for (const k of queue) { if (texts.length >= MAX_TEXTS || total + k.length > MAX_ALL) break; texts.push(k); total += k.length; }
    texts.forEach((k) => queue.delete(k));
    const dir = to(); busy = true;
    try {
      const r = await fetch(`${c.url.replace(/\/$/, '')}/functions/v1/trips-translate`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', apikey: c.key, Authorization: `Bearer ${token}` },
        body: JSON.stringify({ texts, to: dir }),
      });
      if (r.status === 401 || r.status === 404) blocked = true;  // not on a trip yet, or the function is not set up: stop asking
      const out = r.ok ? (await r.json()).translations : null;
      if (!Array.isArray(out)) throw new Error('translate ' + r.status);
      if (dir !== to()) return;                     // the language changed meanwhile: these are for the other direction
      const got = {};
      texts.forEach((k, i) => { if (out[i]) got[k] = out[i]; else failed.set(k, Date.now()); });
      if (Object.keys(got).length) await save(got);
    } catch (e) {
      console.warn('Translate:', e.message);
      texts.forEach((k) => failed.set(k, Date.now()));
    } finally { busy = false; }
    if (queue.size) later(200);
  }
  // Into the open trip when this person may change it (so the whole group shares it), and always on this device
  async function save(got) {
    localStorage.setItem(LOCAL, JSON.stringify({ ...local(), ...got }));
    const id = (/^#\/trip\/([^/?]+)/.exec(location.hash) || [])[1];
    if (id && getTrip(id) && canEditTrip(id)) await updateTrip(id, (d) => { d.translations = { ...(d.translations || {}), ...got }; });
    cache = null; apply();
  }

  window.addEventListener('docs-changed', () => { cache = null; if (active()) apply(); });
  window.addEventListener('lang-changed', refresh);
  window.addEventListener('online', () => { if (queue.size) later(500); });
  document.addEventListener('DOMContentLoaded', refresh);
  setInterval(() => { if (active()) apply(); }, RETRY);       // retry what failed earlier

  return {
    get on() { return enabled(); },
    set(on) { localStorage.setItem(KEY, on ? 'on' : 'off'); blocked = false; refresh(); },
  };
})();
