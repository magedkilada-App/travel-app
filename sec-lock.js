/* Face ID / Touch ID lock for private documents (per device, optional, Settings → Just for me).
   After 15 minutes without use, or when the app is opened again, the Documents, Health & insurance and My documents
   pages, and private passport / ID / visa / health / insurance files, ask for Face ID (or the device passcode) first.
   Everything else — itinerary, bookings, lists, boarding passes — stays open. Nobody is signed out.
   It uses the browser's passkey support (WebAuthn) with the device's own authenticator: the check happens on the
   device and nothing is sent anywhere. It is a lock on the screen, not encryption: the data on the device is the
   same as before, protected by the device passcode. */
'use strict';
const Lock = (() => {
  const KEY = 'travel.lock', IDLE = 15 * 60e3, GUARDED = ['documents', 'health'];
  const FILE_TYPES = ['passport', 'id', 'visa', 'health', 'insurance'];
  const get = () => { try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { return null; } };
  const set = (v) => { try { v ? localStorage.setItem(KEY, JSON.stringify(v)) : localStorage.removeItem(KEY); } catch {} };
  let available = false, unlocked = false, lastActive = 0, wasLocked = true;
  const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const unb64 = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  const rand = (n) => crypto.getRandomValues(new Uint8Array(n));

  const on = () => !!get()?.id;
  const locked = () => on() && (!unlocked || Date.now() - lastActive > IDLE);
  const guards = (sec) => GUARDED.includes(sec);
  const guardsFile = (f) => isPrivate(f) && FILE_TYPES.includes(f.data?.docType);
  const protectedRoute = () => { const r = route(); return r.view === 'mydocs' || (r.view === 'trip' && guards(r.sec)); };

  async function init() {
    try { available = !!window.PublicKeyCredential && await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable(); } catch { available = false; }
    const touch = () => { if (unlocked && !locked()) lastActive = Date.now(); };
    ['pointerdown', 'keydown', 'scroll'].forEach((ev) => window.addEventListener(ev, touch, { passive: true, capture: true }));
    // gone quiet for 15 minutes: close what is open on a protected page and show the lock
    setInterval(check, 15e3);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
  }
  function check() {
    const now = locked();
    if (now && !wasLocked) {
      unlocked = false;
      const viewerOpen = $$('.viewer').length;
      if (protectedRoute() || viewerOpen) {
        $$('.viewer').forEach((v) => v.remove());
        if (protectedRoute()) { $('#sheet-root').innerHTML = ''; document.body.classList.remove('sheet-open'); render(); }
        else if (!$('#sheet-root').children.length) document.body.classList.remove('sheet-open');
      }
    }
    wasLocked = now;
  }

  // a new passkey on this device; making it needs Face ID / Touch ID / the passcode, which proves the device's owner
  async function register() {
    const cred = await navigator.credentials.create({ publicKey: {
      challenge: rand(32), rp: { name: 'Trips' },
      user: { id: rand(16), name: 'Trips private documents', displayName: 'Trips private documents' },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
      authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'discouraged' },
      timeout: 60000, attestation: 'none',
    } });
    set({ id: b64(cred.rawId) });
    unlocked = true; lastActive = Date.now(); wasLocked = false;
  }
  async function unlock() {
    if (!locked()) return true;
    try {
      await navigator.credentials.get({ publicKey: { challenge: rand(32), allowCredentials: [{ type: 'public-key', id: unb64(get().id) }], userVerification: 'required', timeout: 60000 } });
      unlocked = true; lastActive = Date.now(); wasLocked = false;
      return true;
    } catch (e) {
      toast(e.name === 'NotAllowedError' ? 'Not unlocked' : 'Face ID is not available right now', 3000);
      return false;
    }
  }
  // the passkey was removed (Passwords app) or the device changed: setting it up again also proves the owner
  async function reset() {
    try { await register(); toast('Face ID lock set up again'); render(); }
    catch { toast('Not unlocked', 3000); }
  }

  function screen() {
    return `<div class="empty" style="padding:40px 16px;text-align:center"><div style="font-size:44px">🔒</div>
      <p><b>Private documents are locked</b></p><p class="small muted">Passports, IDs and insurance. Unlock with Face ID, Touch ID or the device passcode.</p>
      <button class="btn primary" data-act="lock-open">Unlock</button>
      <p class="small" style="margin-top:18px"><button type="button" class="btn small" data-act="lock-reset">Face ID does not work? Set it up again</button></p></div>`;
  }
  function page() { return `<div class="topbar"><a class="back" href="#/settings">Settings</a></div><h1 class="large">My documents</h1>${screen()}`; }
  function settingsRow() {
    if (!available && !on()) return '';
    return `<button class="row" data-act="${on() ? 'lock-off' : 'lock-on'}"><span class="lead">🔒</span><div class="grow">Face ID for private documents<div class="meta">${on()
      ? 'On — passports, IDs and insurance ask for Face ID after 15 minutes unused. Tap to turn off.'
      : 'Off — ask for Face ID (or the passcode) before showing passports, IDs and insurance after 15 minutes unused. This device only.'}</div></div></button>`;
  }

  Object.assign(ACTIONS, {
    'lock-open': async () => { if (await unlock()) render(); },
    'lock-reset': () => reset(),
    'lock-on': async () => {
      try { await register(); toast('Private documents now ask for Face ID after 15 minutes unused', 4000); }
      catch (e) { toast(e.name === 'NotAllowedError' ? 'Not turned on' : 'Face ID could not be set up on this device', 3500); }
      render();
    },
    'lock-off': async () => {
      if (locked() && !(await unlock())) return;
      set(null); toast('Face ID lock turned off'); render();
    },
  });
  return { init, locked, unlock, guards, guardsFile, screen, page, settingsRow };
})();
