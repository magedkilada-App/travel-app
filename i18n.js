/* English / ไทย.
   The app is written in English. When Thai is chosen, text is swapped for Thai as it appears on
   screen: whole phrases from i18n-th.js (TH), with {0} {1} … standing for parts that change, such as
   a name or a number. Anything without a translation stays in English, and so does what people type
   (titles, notes, addresses): only exact app phrases are swapped. The choice is per device.
   Switching back to English restores the original text without a reload. */
const I18N = (() => {
  const KEY = 'travel.lang';
  const ATTRS = ['placeholder', 'aria-label', 'title', 'data-tip', 'alt'];
  const SKIP = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'INPUT', 'CODE', 'PRE']);
  const norm = (s) => s.replace(/\s+/g, ' ').trim();
  let lang = localStorage.getItem(KEY) || (/^th\b/i.test(navigator.language || '') ? 'th' : 'en');
  let exact = null, pats = [];
  const origText = new WeakMap(), origAttr = new WeakMap();

  function load() {
    if (exact) return;
    exact = new Map(); pats = [];
    for (const [en, th] of Object.entries(window.TH || {})) {
      if (!th) continue;
      if (!/\{\d\}/.test(en)) { exact.set(norm(en), th); continue; }
      const order = [];
      // a placeholder straight after a letter is an English plural ending ("day{1}" → day / days): it may be empty
      const src = norm(en).split(/(\{\d\})/).map((p, i, all) => /^\{\d\}$/.test(p) ? (order.push(p), /[A-Za-z]$/.test(all[i - 1] || '') ? '(.*?)' : '(.+?)') : p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('');
      pats.push({ re: new RegExp('^' + src + '$'), order, th, weight: norm(en).replace(/\{\d\}/g, '').length });
    }
    pats.sort((a, b) => b.weight - a.weight); // most specific first
  }
  // Thai for one piece of text, or null when there is none
  function tr(s) {
    if (lang !== 'th' || s == null) return null;
    load();
    const k = norm(String(s));
    if (!k || !/[A-Za-z]/.test(k)) return null;
    let t = exact.get(k);
    if (t == null) {
      for (const p of pats) {
        const m = p.re.exec(k); if (!m) continue;
        // a part that changes is swapped too when it is app text — also each name in a list ("You, Mina" → "คุณ, Mina")
        const part = (v) => exact.get(norm(v)) ?? (/,\s/.test(v) ? v.split(/,\s+/).map((x) => exact.get(norm(x)) ?? x).join(', ') : v);
        t = p.th.replace(/\{\d\}/g, (ph) => part(m[p.order.indexOf(ph) + 1] ?? ''));
        break;
      }
    }
    if (t == null) {
      // an emoji or symbol in front ("🏨 Hotel", "＋ Add …"): translate the words after it
      const m = /^([^A-Za-z{]+?)\s*([A-Za-z].*)$/.exec(k);
      const rest = m && (exact.get(m[2]) ?? tr(m[2]));
      if (rest) t = m[1].trimEnd() + ' ' + rest.trim();
    }
    if (t == null) return null;
    return String(s).match(/^\s*/)[0] + t + String(s).match(/\s*$/)[0];
  }
  // For messages built in code (pop-ups): line by line, so a two-part message is still translated
  const msg = (s) => tr(s) ?? String(s ?? '').split('\n').map((l) => tr(l) ?? l).join('\n');

  function noTr(el) { return !el || el.closest?.('[data-no-tr],[contenteditable="true"]'); }
  function doText(n) {
    const p = n.parentElement; if (!p || SKIP.has(p.tagName) || noTr(p)) return;
    const t = tr(n.nodeValue);
    if (t != null && t !== n.nodeValue) { if (!origText.has(n)) origText.set(n, n.nodeValue); n.nodeValue = t; }
  }
  function doAttrs(el) {
    if (noTr(el)) return;
    for (const a of ATTRS) {
      const v = el.getAttribute(a); if (!v) continue;
      const t = tr(v);
      if (t != null && t !== v) { const o = origAttr.get(el) || {}; if (!(a in o)) o[a] = v; origAttr.set(el, o); el.setAttribute(a, t); }
    }
    if (el.tagName === 'OPTION' && !noTr(el)) { const t = tr(el.textContent); if (t != null) { if (!origText.has(el)) origText.set(el, el.textContent); el.textContent = t; } }
  }
  function apply(root = document.body) {
    if (lang !== 'th' || !root) return;
    if (root.nodeType === 3) return doText(root);
    if (root.nodeType !== 1) return;
    doAttrs(root);
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    for (let n = w.nextNode(); n; n = w.nextNode()) n.nodeType === 3 ? doText(n) : doAttrs(n);
  }
  function restore(root = document.body) {
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    for (let n = w.currentNode; n; n = w.nextNode()) {
      if (origText.has(n)) { n.nodeType === 3 ? (n.nodeValue = origText.get(n)) : (n.textContent = origText.get(n)); origText.delete(n); }
      const o = n.nodeType === 1 && origAttr.get(n);
      if (o) { for (const [a, v] of Object.entries(o)) n.setAttribute(a, v); origAttr.delete(n); }
    }
  }

  let obs = null;
  function watch() {
    if (obs || lang !== 'th') return;
    obs = new MutationObserver((list) => {
      for (const m of list) {
        if (m.type === 'characterData') doText(m.target);
        else if (m.type === 'attributes') doAttrs(m.target);
        else m.addedNodes.forEach((n) => apply(n));
      }
    });
    obs.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  }
  function set(l) {
    lang = l === 'th' ? 'th' : 'en';
    localStorage.setItem(KEY, lang);
    document.documentElement.lang = lang;
    if (lang === 'th') { apply(); watch(); }
    else { obs?.disconnect(); obs = null; restore(); }
    window.dispatchEvent(new CustomEvent('lang-changed', { detail: lang }));
  }
  // Pop-ups the browser draws itself
  for (const f of ['alert', 'confirm', 'prompt']) {
    const orig = window[f].bind(window);
    window[f] = (m, ...rest) => orig(lang === 'th' ? msg(m) : m, ...rest);
  }
  document.documentElement.lang = lang;
  document.addEventListener('DOMContentLoaded', () => { if (lang === 'th') { apply(); watch(); } });

  return {
    get lang() { return lang; },
    // dates and times: Thai wording with the Western year, as on tickets and bookings
    get locale() { return lang === 'th' ? 'th-TH-u-ca-gregory' : undefined; },
    set, tr: (s) => tr(s) ?? s, msg,
    // the language picker, drawn the same in Settings and on the invite screen; never translated itself
    pickerHTML: () => `<div class="lang-pick" data-no-tr role="group" aria-label="Language / ภาษา">
      <button type="button" data-lang="en" class="${lang === 'en' ? 'on' : ''}">English</button>
      <button type="button" data-lang="th" class="${lang === 'th' ? 'on' : ''}">ไทย</button></div>`,
  };
})();
document.addEventListener('click', (e) => {
  const b = e.target.closest?.('[data-lang]'); if (!b) return;
  I18N.set(b.dataset.lang);
  b.parentElement.querySelectorAll('[data-lang]').forEach((x) => x.classList.toggle('on', x === b));
});
