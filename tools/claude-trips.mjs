#!/usr/bin/env node
// Claude's own login to Trips sync, so Claude can read a trip it was invited to and leave suggestions
// that appear in the app as "🤖 Claude suggests N changes". Each change is agreed to by the people it affects.
// Claude never edits the plan directly, and sees only trips someone invited it to (row-level security).
// Files are different: `upload` puts a ticket or booking straight into the trip's Documents, for everyone on it.
//
// Nothing secret is in this file or in the repo. The project address, its public key and Claude's
// login live in the macOS Keychain (service "trips-claude").
//
//   node tools/claude-trips.mjs setup '<setup link from Settings → Set up my other devices…>'
//   node tools/claude-trips.mjs signup <email>          one time; confirm the email Supabase sends
//   node tools/claude-trips.mjs join '<invite link>'    after the trip owner invites Claude (Share)
//   node tools/claude-trips.mjs list                    trips Claude is on
//   node tools/claude-trips.mjs pull <tripId> <file>    trip plan → file (keep it OUTSIDE this repo)
//   node tools/claude-trips.mjs suggest <file>          file = pulled file with "data" edited and a "notes" array,
//                                                       one entry per change:
//                                                       { "text": "plain line", "who": ["<traveller>"], "items": ["<id>"] }
//                                                       who: only these people are asked; leave out = everyone going.
//                                                       items: ids of the bookings, plans… it adds, changes or removes
//                                                       (give new ones an id), or a trip detail such as "end". Each
//                                                       change can then be agreed to and applied on its own.
//                                                       All notes as plain lines still works: one change, for everyone
//   node tools/claude-trips.mjs upload <tripId> <file> <ticket|boarding|booking|other> '<title>' ['<traveller>']
//                                                       prints the file id; to attach it to a booking, add that
//                                                       id to the booking's "fileIds" in a suggestion
//   node tools/claude-trips.mjs remove <fileId>         take back a file Claude uploaded
//   node tools/claude-trips.mjs withdraw <tripId> '<words>'  take back Claude's own suggestions still open
//                                                       whose text contains <words> (lists them first)
//   node tools/claude-trips.mjs selftest <tripId>       upload, read back and remove a tiny file only Claude can see
import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { basename, extname } from 'node:path';
import { split } from './split-plan.mjs';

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

// ---- files: bucket object <trip id>/<file id>, described by a travel_docs row of kind 'file' (as in sec-docs.js)
const UPLOAD_TYPES = ['ticket', 'boarding', 'booking', 'other', 'cover'];   // never passport, ID, visa, insurance or health papers
const MIME = { '.pdf': 'application/pdf', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.pkpass': 'application/vnd.apple.pkpass' };
const objectPath = (tripId, id) => `/storage/v1/object/travel-files/${encodeURIComponent(tripId)}/${encodeURIComponent(id)}`;
async function storage(method, path, token, body, type) {
  const { url, key } = project();
  const headers = { apikey: key, Authorization: `Bearer ${token}`, ...(type ? { 'Content-Type': type } : {}) };
  try {
    const r = await fetch(url + path, { method, headers, body });
    const bytes = Buffer.from(await r.arrayBuffer());
    return { ok: r.ok, bytes, why: r.ok ? '' : `${r.status} ${bytes.toString('utf8').slice(0, 300)}` };
  } catch (e) { return { ok: false, bytes: Buffer.alloc(0), why: e.message }; }
}
async function removeFile(token, tripId, id) {
  const del = await storage('DELETE', objectPath(tripId, id), token);
  await call(`/rest/v1/travel_docs?id=eq.${encodeURIComponent(id)}`, { method: 'PATCH', token, body: { deleted: true, updated_at: Date.now() }, headers: { Prefer: 'return=minimal' } });
  return del;
}
// The row goes first (the storage rules look it up), then the bytes; read back and compared, undone if anything fails
async function putFile(token, userId, tripId, bytes, data, visibility) {
  const id = randomUUID(), now = Date.now();
  await call('/rest/v1/travel_docs', { method: 'POST', token, headers: { Prefer: 'return=minimal' }, body: { id, kind: 'file', trip_id: tripId, visibility, deleted: false, updated_at: now, user_id: userId, data: { tripId, size: bytes.length, added: now, ...data } } });
  const up = await storage('POST', objectPath(tripId, id), token, bytes, data.type);
  const back = up.ok ? await storage('GET', objectPath(tripId, id), token) : up;
  if (!back.ok || !back.bytes.equals(bytes)) { await removeFile(token, tripId, id); die(`Upload failed and was undone: ${back.why || 'the stored copy differs'}`); }
  return id;
}

const [cmd, a1, a2, a3, a4, a5] = process.argv.slice(2);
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
  let changes; try { changes = split(j.base, j.data, j.notes || []); } catch (e) { die(e.message); }
  const { token, userId } = await login();
  const now = Date.now();
  const rows = changes.map((c, i) => ({ id: randomUUID(), kind: 'item', trip_id: j.trip.id, visibility: 'trip', deleted: false, updated_at: now, user_id: userId,
    data: { tripId: j.trip.id, section: 'claude', added: now + i, by: 'Claude', status: 'open', patch: true, votes: {}, ...c } }));
  await call('/rest/v1/travel_docs', { method: 'POST', token, body: rows, headers: { Prefer: 'return=minimal' } });
  const name = (id) => j.base.travellers.find((p) => p.id === id).name;
  for (const c of changes) console.log(`  ${c.notes.join(' · ')}  → asks ${c.who.length ? c.who.map(name).join(', ') : 'everyone going'}`);
  console.log(`Suggested ${rows.length} change(s) on “${j.trip.name}”. They appear in the app as “🤖 Claude suggests…”.`);
} else if (cmd === 'upload') {
  if (!a1 || !a2 || !a4) die("upload <tripId> <file> <type> '<title>' ['<traveller>']");
  if (!UPLOAD_TYPES.includes(a3)) die(`Type must be one of: ${UPLOAD_TYPES.join(', ')}. Passports, IDs, visas, insurance and health papers are added in the app by their owner.`);
  const type = MIME[extname(a2).toLowerCase()];
  if (!type) die('Only PDF, JPG, PNG, WebP or Wallet pass files. Convert an iPhone HEIC photo first: sips -s format jpeg in.heic --out out.jpg');
  const bytes = readFileSync(a2);
  if (!bytes.length) die('That file is empty.');
  if (bytes.length > 50 * 1024 * 1024) die('That file is over 50 MB.');
  const { token, userId } = await login();
  const same = (await call(`/rest/v1/travel_docs?select=id,data&kind=eq.file&deleted=eq.false&trip_id=eq.${encodeURIComponent(a1)}`, { token })).find((x) => x.data.name === basename(a2) && x.data.size === bytes.length);
  if (same) die(`Already in Documents: “${same.data.title || same.data.name}” (${same.id}).`);
  const id = await putFile(token, userId, a1, bytes, { name: basename(a2), type, docType: a3, title: a4, traveller: a5 || '' }, 'trip');
  console.log(`Uploaded “${a4}” to Documents, for everyone on the trip. File id: ${id}`);
} else if (cmd === 'remove') {
  if (!a1) die('remove <fileId>');
  const { token, userId } = await login();
  const [f] = await call(`/rest/v1/travel_docs?select=id,trip_id,user_id,data&kind=eq.file&deleted=eq.false&id=eq.${encodeURIComponent(a1)}`, { token });
  if (!f) die('No such file.');
  if (f.user_id !== userId) die('Claude did not upload that file, so it stays. Delete it in the app.');
  const del = await removeFile(token, f.trip_id, f.id);
  console.log(`Removed “${f.data.title || f.data.name}”.${del.ok ? '' : ' Its stored copy could not be deleted: ' + del.why}`);
} else if (cmd === 'withdraw') {
  if (!a1 || !a2) die("withdraw <tripId> '<words>'");
  const { token, userId } = await login();
  const rows = await call(`/rest/v1/travel_docs?select=id,data&kind=eq.item&deleted=eq.false&trip_id=eq.${encodeURIComponent(a1)}&user_id=eq.${encodeURIComponent(userId)}`, { token });
  const hit = rows.filter((r) => r.data.section === 'claude' && r.data.status === 'open' && (r.data.notes || []).join(' ').toLowerCase().includes(a2.toLowerCase()));
  if (!hit.length) die('No open suggestion of Claude’s matches that.');
  for (const r of hit) {
    await call(`/rest/v1/travel_docs?id=eq.${encodeURIComponent(r.id)}`, { method: 'PATCH', token, body: { deleted: true, updated_at: Date.now() }, headers: { Prefer: 'return=minimal' } });
    console.log('  withdrawn:', r.data.notes.join(' · '));
  }
} else if (cmd === 'selftest') {
  if (!a1) die('selftest <tripId>');
  const { token, userId } = await login();
  const id = await putFile(token, userId, a1, Buffer.from('%PDF-1.4\n% Trips upload test\n%%EOF\n'), { name: 'test.pdf', type: 'application/pdf', docType: 'other', title: 'Upload test', traveller: '' }, 'private');
  const del = await removeFile(token, a1, id);
  const gone = !(await storage('GET', objectPath(a1, id), token)).ok;
  console.log(del.ok && gone ? 'Upload, read back and remove all work.' : `Uploaded, but removing failed: ${del.why || 'still there'}`);
} else {
  const src = readFileSync(new URL(import.meta.url)).toString().split('\n');
  console.log(src.slice(1, src.findIndex((l) => l.startsWith('import '))).join('\n'));
}
