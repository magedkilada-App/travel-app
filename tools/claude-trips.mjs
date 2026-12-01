#!/usr/bin/env node
// Claude's own login to Trips sync, so Claude can read a trip it was invited to and leave suggestions
// that appear in the app as "🤖 Claude suggests N changes" (one tap to apply or dismiss).
// Claude never edits a trip directly, and sees only trips someone invited it to (row-level security).
//
// Nothing secret is in this file or in the repo. The project address, its public key and Claude's
// login live in the macOS Keychain (service "trips-claude").
//
//   node tools/claude-trips.mjs setup '<setup link from Settings → Set up my other devices…>'
//   node tools/claude-trips.mjs signup <email>          one time; confirm the email Supabase sends
//   node tools/claude-trips.mjs join '<invite link>'    after the trip owner invites Claude (Share)
//   node tools/claude-trips.mjs list                    trips Claude is on
//   node tools/claude-trips.mjs pull <tripId> <file>    trip plan → file (keep it OUTSIDE this repo)
//   node tools/claude-trips.mjs suggest <file>          file = pulled file with "data" edited and a
//                                                       "notes" array: one plain line per change
import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const SERVICE = 'trips-claude';
const kc = {
  get(a) { try { return execFileSync('security', ['find-generic-password', '-s', SERVICE, '-a', a, '-w'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return ''; } },
  set(a, v) { execFileSync('security', ['add-generic-password', '-U', '-s', SERVICE, '-a', a, '-w', v]); },
};
const die = (m) => { console.error(m); process.exit(1); };
const unb64url = (s) => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
function decodeLink(link) {
  const m = /#(setup|join)=([^&\s]+)/.exec(link || ''); if (!m) die('That is not a Trips setup or invite link.');
  let c; try { c = JSON.parse(unb64url(m[2])); } catch { c = JSON.parse(Buffer.from(decodeURIComponent(m[2]), 'base64').toString('utf8')); }
  return { kind: m[1], url: c.url || c.u, key: c.key || c.k, token: c.t };
}
function project() {
  const url = kc.get('url'), key = kc.get('key');
  if (!url || !key) die('Run setup first with a setup link.');
  if (/sb_secret_|service_role/.test(key)) die('Refusing a secret key: Claude uses the public key only.');
  return { url: url.replace(/\/$/, ''), key };
}
async function call(path, { method = 'GET', body, token, headers = {} } = {}) {
  const { url, key } = project();
  const r = await fetch(url + path, { method, headers: { apikey: key, Authorization: `Bearer ${token || key}`, 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text(); let j; try { j = text ? JSON.parse(text) : null; } catch { j = text; }
  if (!r.ok) die(`${method} ${path}: ${r.status} ${j?.msg || j?.message || j?.error_description || text}`);
  return j;
}
async function login() {
  const email = kc.get('email'), password = kc.get('password');
  if (!email || !password) die('No Claude login yet: run signup.');
  const j = await call('/auth/v1/token?grant_type=password', { method: 'POST', body: { email, password } });
  return { token: j.access_token, userId: j.user.id };
}

const [cmd, a1, a2] = process.argv.slice(2);
if (cmd === 'setup') {
  const c = decodeLink(a1); if (!c.url || !c.key) die('That link has no project in it.');
  kc.set('url', c.url); kc.set('key', c.key); project();
  console.log('Saved the project address:', c.url);
} else if (cmd === 'signup') {
  if (!/^[^@\s]+@[^@\s]+$/.test(a1 || '')) die('Give the email for Claude’s login.');
  const password = randomBytes(24).toString('base64url');
  await call('/auth/v1/signup', { method: 'POST', body: { email: a1, password, data: { name: 'Claude' } } });
  kc.set('email', a1); kc.set('password', password);
  console.log(`Account requested for ${a1}. Open the confirmation email Supabase sent there and tap the link. The password is only in the Keychain.`);
} else if (cmd === 'join') {
  const c = decodeLink(a1); if (c.kind !== 'join' || !c.token) die('That is not an invite link (it should come from Share inside a trip).');
  if (c.url && c.url.replace(/\/$/, '') !== project().url) die(`That invite is for another project (${c.url}). Run setup with a setup link for it first.`);
  const { token } = await login();
  const tripId = await call('/rest/v1/rpc/travel_accept_invite', { method: 'POST', token, body: { p_token: c.token, p_name: 'Claude' } });
  console.log('Joined trip', tripId);
} else if (cmd === 'list') {
  const { token, userId } = await login();
  const m = await call(`/rest/v1/travel_members?select=trip_id,role&user_id=eq.${userId}`, { token });
  if (!m.length) { console.log('Claude is not on any trip yet.'); process.exit(0); }
  const t = await call(`/rest/v1/travel_docs?select=id,data->>name,data->>start,data->>end&deleted=eq.false&id=in.(${m.map((x) => `"${x.trip_id}"`).join(',')})`, { token });
  for (const x of t) console.log(x.id, '·', x.name, '·', x.start, '→', x.end, '·', m.find((y) => y.trip_id === x.id).role);
} else if (cmd === 'pull') {
  if (!a1 || !a2) die('pull <tripId> <file>');
  if (/\/travel-app\//.test(a2) && !/\/scratchpad\//.test(a2)) die('Keep trip files outside the travel-app folder: it is published on GitHub Pages.');
  const { token } = await login();
  const [t] = await call(`/rest/v1/travel_docs?select=id,data,updated_at&kind=eq.trip&id=eq.${encodeURIComponent(a1)}`, { token });
  if (!t) die('Trip not found, or Claude is not on it.');
  writeFileSync(a2, JSON.stringify({ app: 'trips', kind: 'trip-plan', version: 1, exported: new Date().toISOString(), trip: { id: t.id, name: t.data.name, updated_at: t.updated_at }, base: t.data, data: t.data, notes: [] }, null, 1));
  console.log('Wrote', a2);
} else if (cmd === 'suggest') {
  const j = JSON.parse(readFileSync(a1, 'utf8'));
  if (!j.trip?.id || !j.base || !j.data) die('Not a pulled trip file.');
  const notes = (j.notes || []).map(String).filter(Boolean);
  if (!notes.length) die('Add a "notes" array: one plain line per change, so people can see what they are applying.');
  const { token, userId } = await login();
  const now = Date.now();
  const row = { id: randomUUID(), kind: 'item', trip_id: j.trip.id, visibility: 'trip', deleted: false, updated_at: now, user_id: userId,
    data: { tripId: j.trip.id, section: 'claude', added: now, by: 'Claude', notes, base: j.base, plan: j.data } };
  await call('/rest/v1/travel_docs', { method: 'POST', token, body: row, headers: { Prefer: 'return=minimal' } });
  console.log(`Suggested ${notes.length} change(s) on “${j.trip.name}”. It appears in the app as “🤖 Claude suggests…”.`);
} else {
  console.log(readFileSync(new URL(import.meta.url)).toString().split('\n').slice(1, 17).join('\n'));
}
