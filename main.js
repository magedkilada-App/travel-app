/* Boot: read setup / invite links, load data, then start sync. Runs after every module has registered. */
'use strict';
(async function boot() {
  let join = null, setup = false, recovery = null;
  // Password-reset link: #access_token=…&type=recovery — read it before the router sees the hash, then clear it
  if (/[#&]type=recovery/.test(location.hash) && /access_token=/.test(location.hash)) {
    const q = new URLSearchParams(location.hash.slice(1));
    recovery = { access_token: q.get('access_token'), refresh_token: q.get('refresh_token') };
    history.replaceState(null, '', location.pathname + '#/settings');
  } else if (/[#&]error_description=/.test(location.hash)) {
    const q = new URLSearchParams(location.hash.slice(1));
    history.replaceState(null, '', location.pathname + '#/settings');
    setTimeout(() => toast((q.get('error_description') || 'That link did not work').replace(/\+/g, ' ') + ' — ask for a new one.', 6000), 800);
  }
  const m = /#(setup|join)=([^&]+)/.exec(location.hash);
  if (m) {
    try {
      const raw = (() => { try { return unb64url(m[2]); } catch { return atob(decodeURIComponent(m[2])); } })();
      const c = JSON.parse(raw);
      const url = c.url || c.u, key = c.key || c.k;
      if (url && key) Sync.setCfg({ url, key });
      if (m[1] === 'join' && c.t) join = { t: c.t, n: c.n || '', l: c.l || '' }; else setup = true;
    } catch { toast('That link looks incomplete — ask for it again.'); }
    history.replaceState(null, '', location.pathname + (setup ? '#/settings' : '#/'));
  }
  if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
  await loadAll();
  await Lock.init();
  await Places.init();
  await Cover.init();
  render();
  registerSW();
  await Sync.init();
  await ensureStarterTemplates();   // after sign-in is known, so starter templates get per-user ids
  await repairPastedPictures().catch((e) => console.warn('repair', e));
  await MyDocs.relink().catch((e) => console.warn('mydocs', e));   // my passport and insurance from any trip
  await Suggest.reconcile().catch((e) => console.warn('suggest', e));   // suggestions everyone agreed to while this device was away
  render();
  Countdown.badge();
  updateDone();
  if (recovery) passwordSheet(recovery);
  else if (join) handleJoin(join);
  else if (setup) toast(Sync.state.userId ? 'Already signed in' : 'Sync details added — now sign in');
  else resumePendingJoin();
  Money.loadRates();
})();
// A setup or invite link pasted into a tab where Trips is already open changes only the part after #,
// which does not reload the page: reload so the link above is read.
window.addEventListener('hashchange', () => { if (/#(setup|join)=/.test(location.hash)) location.reload(); });
