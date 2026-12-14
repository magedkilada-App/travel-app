// Who has to approve a change, Claude's changes cut into patches, and both on two devices. Made-up names only.
// Run: node test/approvals.js
const fs = require('fs'), vm = require('vm'), path = require('path');
const root = path.join(__dirname, '..'), ctx = { structuredClone };
vm.createContext(ctx);
for (const f of ['merge.js', 'approvals.js']) vm.runInContext(fs.readFileSync(path.join(root, f), 'utf8').replace(/^const (\w+) =/m, 'globalThis.$1 ='), ctx);
const { Approvals: A, Merge: M } = ctx;
let n = 0; const ok = (c, m) => { n++; if (!c) { console.error('FAIL:', m); process.exitCode = 1; } else console.log('ok  -', m); };

const people = [
  { id: 'p1', name: 'Omar', user: 'u1' },
  { id: 'p2', name: 'Bea', user: 'u2', party: 'x' }, { id: 'p3', name: 'Carl', user: 'u3', party: 'x' },
  { id: 'p4', name: 'Dina', user: 'u4' },
];
const yes = (at = 1) => ({ v: 'yes', at }), no = (at = 1) => ({ v: 'no', at });
const ask = (who, votes, ownerOk, ps = people) => A.tally(A.parties(ps, who), votes, ownerOk, ['u1']);   // u1 owns the trip
const names = (l) => l.map((p) => p.name).join('|');

let t = ask(['p1'], {});
ok(names(t.vs) === 'Omar' && !t.all, 'a change for one person asks only that person');
ok(ask(['p1'], { u1: yes() }).all, '…and their yes is enough');
ok(!ask(['p1'], { u2: yes(), u4: yes() }).all, '…and other people’s yes does not count for them');

t = ask([], { u1: yes() });
ok(names(t.vs) === 'Omar|Bea + Carl|Dina' && names(t.wait) === 'Bea + Carl|Dina', 'a change for everyone asks every party, the couple once');
ok(ask([], { u1: yes(), u3: yes(), u4: yes() }).all, 'everyone agreed, with one answer from the couple');
ok(!ask([], { u1: yes(), u3: yes() }).all, 'one party missing: not agreed');
ok(ask(undefined, { u1: yes(), u3: yes(), u4: yes() }).all, 'a suggestion made before this rule affects everyone');

ok(names(ask(['p2', 'p3'], {}).vs) === 'Bea + Carl' && ask(['p2', 'p3'], { u2: yes() }).all, 'a change for one party: either of them can approve it');
ok(names(ask(['p1', 'p3'], {}).vs) === 'Omar|Bea + Carl' && !ask(['p1', 'p3'], { u3: yes() }).all && ask(['p1', 'p3'], { u3: yes(), u1: yes() }).all, 'two parties: both, and nobody else');

ok(!ask(['p2'], { u2: yes(1), u3: no(2) }).all && names(ask(['p2'], { u2: yes(1), u3: no(2) }).no) === 'Bea + Carl', 'the couple answers differently: the later no counts');
ok(ask(['p2'], { u2: yes(3), u3: no(2) }).all, '…and a later yes counts');

const part = people.map((p) => p.id === 'p4' ? { ...p, user: null } : p);
t = ask(['p4'], {}, null, part);
ok(!t.all && names(t.cannot) === 'Dina' && t.cannot[0].why === 'login' && !t.wait.length, 'an affected person without a login is named, never counted as a yes');
ok(!ask([], { u1: yes(), u2: yes() }, null, part).all, '…also when it affects everyone');
ok(ask([], { u1: yes() }, { id: 'u1' }, part).all, '…until the owner accepts for everyone');
t = ask([], { u4: no() }, { id: 'u1' });
ok(t.all && t.accepted && names(t.no) === 'Dina' && !t.yes.length, 'the owner can accept over a no, and nobody is shown as having said yes');
ok(ask(['p4'], {}, { id: 'u1' }).all, 'the owner accepts with votes missing');
ok(!ask([], { u1: yes() }, { id: 'u2' }).all && !ask(['p2'], {}, { id: 'u2' }).accepted, 'an editor who is not the owner cannot accept for everyone');
ok(!ask([], { u1: yes() }).all, 'the owner’s own vote does not approve for the others');
ok(ask(['p2'], { u3: yes() }, null, people.map((p) => p.id === 'p2' ? { ...p, user: null } : p)).all, 'one of a couple without a login: the other answers for both');
ok(ask(['p4'], { u4: yes() }, null, people.map((p) => p.id === 'p4' ? { ...p, viewer: true } : p)).cannot[0]?.why === 'viewer', 'a view-only person cannot answer');
ok(A.parties(people, ['gone']).length === 3, 'an affected person who left the trip: everyone is asked');
ok(names(A.parties([], [], [{ id: 'u1', name: 'A' }, { id: 'u2', name: 'B', viewer: true }])) === 'A', 'no travellers listed: everyone who can edit');

// couples
const ps = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
A.join(ps, 'a', 'b', 'k1'); ok(ps[0].party === 'k1' && ps[1].party === 'k1' && !ps[2].party, 'two travellers made a couple');
A.join(ps, 'c', 'a', 'k2'); ok(ps.every((p) => p.party === 'k1'), 'a third joins the family');
A.join(ps, 'c', '', 'k3'); A.join(ps, 'a', '', 'k4'); ok(ps.every((p) => !p.party), 'taken apart: nobody is left in a party of one');

(async () => {
  const { split } = await import('../tools/split-plan.mjs');
  const trip = { name: 'T', end: '2030-01-05', travellers: people.map(({ id, name }) => ({ id, name })), transport: [{ id: 'f1', title: 'Old flight' }, { id: 'f2', title: 'Bus' }], notebook: [{ id: 'n1', title: 'Flights', body: 'x' }] };
  const data = structuredClone(trip);
  data.transport[0].title = 'New flight'; data.transport.push({ title: 'Ferry' }); data.notebook = []; data.end = '2030-01-06';
  const throws = (notes, re) => { try { split(trip, structuredClone(data), notes); return false; } catch (e) { return re.test(e.message); } };
  data.transport[2].id = 'f3';
  const rows = split(trip, data, [{ text: 'Omar flies later', who: ['omar'], items: ['f1'] }, { text: 'Ferry', items: ['f3', 'end'] }, { text: 'Old note', who: 'everyone', items: ['n1'] }]);
  ok(rows.length === 3 && rows[0].who[0] === 'p1' && !rows[1].who.length && !rows[2].who.length, 'Claude’s changes: each with the people it affects');
  ok(rows[0].plan.transport.length === 1 && !rows[0].plan.notebook && JSON.stringify(rows[0]).length < 250, 'a patch holds only what it touches');
  ok(throws([{ text: 'a', items: ['f1'] }], /in no note/) && throws([{ text: 'a', items: ['f1'] }, { text: 'b', items: ['f1'] }], /in both/) && throws([{ text: 'a', who: ['Zed'], items: ['f1'] }], /not one of the travellers/) && throws([{ text: 'a', items: ['zz'] }], /did not change/), 'a change left out, named twice, unknown or for a stranger is refused');
  const legacy = split(trip, data, ['One', 'Two']);
  ok(legacy.length === 1 && legacy[0].notes.length === 2 && !legacy[0].who.length, 'plain lines still work: one change for everyone');

  const apply = (d, r) => M.merge3(r.base, structuredClone(d), r.plan, true);
  let d = apply(trip, rows[0]);
  ok(d.transport.length === 2 && d.transport[0].title === 'New flight' && d.transport[1].title === 'Bus' && d.notebook.length === 1 && d.end === '2030-01-05', 'one change applied: nothing else on the trip moves');
  d = apply(apply(d, rows[2]), rows[1]);
  ok(M.eq(d, data), 'all of them applied, in any order: the whole refined plan');
  ok(M.eq(apply(d, rows[1]), d), 'applied again: nothing is added twice');
  const one = apply(trip, rows[1]), two = apply({ ...trip, name: 'T2' }, rows[1]), both = M.merge3(trip, one, two, true);
  ok(both.transport.filter((x) => x.id === 'f3').length === 1 && both.name === 'T2', 'applied on two devices at once: one copy, and other edits are kept');

  // votes cast at the same time on two devices
  const row = { who: ['p1', 'p2'], votes: {} }, l = { ...row, votes: { u1: yes(5) } }, r = { ...row, votes: { u3: yes(6) } }, mg = M.merge3(row, l, r, true);
  ok(ask(mg.who, mg.votes).all, 'answers from two devices merge, and together they approve it');
  const added = M.merge3({ ...row, status: 'open', plan: {} }, { ...row, status: 'added' }, { ...row, status: 'open', plan: {}, votes: { u3: yes(6) } }, true);
  ok(added.status === 'added' && !added.plan, 'a late answer does not bring an applied change back');
  console.log(n, 'checks');
})();
