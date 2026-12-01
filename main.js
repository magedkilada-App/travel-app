/* Boot: read setup / invite links, load data, then start sync. Runs after every module has registered. */
'use strict';
(async function boot() {
  let join = null, setup = false;
  const m = /#(setup|join)=([^&]+)/.exec(location.hash);
  if (m) {
    try {
      const raw = (() => { try { return unb64url(m[2]); } catch { return atob(decodeURIComponent(m[2])); } })();
      const c = JSON.parse(raw);
      const url = c.url || c.u, key = c.key || c.k;
      if (url && key) Sync.setCfg({ url, key });
      if (m[1] === 'join' && c.t) join = { t: c.t, n: c.n || '' }; else setup = true;
    } catch { toast('That link looks incomplete — ask for it again.'); }
    history.replaceState(null, '', location.pathname + (setup ? '#/settings' : '#/'));
  }
  if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
  await loadAll();
  await Places.init();
  await Cover.init();
  render();
  registerSW();
  await Sync.init();
  await ensureStarterTemplates();   // after sign-in is known, so starter templates get per-user ids
  render();
  Countdown.badge();
  if (join) handleJoin(join);
  else if (setup) toast(Sync.state.userId ? 'Already signed in' : 'Sync details added — now sign in');
  else resumePendingJoin();
  Money.loadRates();
})();
