/* Who has to approve a change, and whether they have. Only the rules: no screen, no storage (test/approvals.js).
   A change says which travellers it affects (who = traveller ids; empty = everyone going). Only they are asked.
   Travellers with the same `party` (a couple, a family) are ONE party: any of them answers for all of them, and
   their latest answer counts. Someone who cannot answer (no login on the trip, or view only) is never taken as a
   yes: the change waits until they are linked, or the trip's owner accepts it for everyone. */
'use strict';
const Approvals = (() => {
  // people: [{ id, name, party, user, viewer }] = the travellers, with their login (user) if they have one
  // members: [{ id, name, viewer }] = everyone on the trip; asked one by one only when no travellers are listed
  function parties(people, who, members = []) {
    if (!people.length) return members.filter((m) => !m.viewer).map((m) => ({ key: m.id, name: m.name, people: [m], users: [m.id], why: '' }));
    const hit = people.filter((p) => (who || []).includes(p.id)), asked = hit.length ? hit : people, out = new Map();   // affected people no longer on the trip: ask everyone
    for (const p of asked) {
      const key = p.party || p.id; if (out.has(key)) continue;
      const all = p.party ? people.filter((x) => x.party === p.party) : [p], on = all.filter((x) => x.user);
      const users = [...new Set(on.filter((x) => !x.viewer).map((x) => x.user))];
      out.set(key, { key, name: all.map((x) => x.name).join(' + '), people: all, users, why: users.length ? '' : on.length ? 'viewer' : 'login' });
    }
    return [...out.values()];
  }
  // votes: { userId: { v: 'yes' | 'no', name, at, why } }; ownerOk = { id, name, at }: accepted for everyone, which
  // counts only from one of `owners` (user ids). It is kept apart from the votes: nobody else is shown as having agreed.
  const byOwner = (ownerOk, owners) => !!ownerOk?.id && (owners || []).includes(ownerOk.id);
  function tally(ps, votes, ownerOk, owners) {
    const vs = ps.map((p) => {
      const a = p.users.filter((u) => votes?.[u]?.v).map((u) => ({ user: u, ...votes[u] })).sort((x, y) => (y.at || 0) - (x.at || 0))[0] || null;
      return { ...p, answer: a };
    });
    const yes = vs.filter((p) => p.answer?.v === 'yes'), no = vs.filter((p) => p.answer?.v === 'no');
    return { vs, yes, no, wait: vs.filter((p) => !p.answer && p.users.length), cannot: vs.filter((p) => !p.users.length), accepted: byOwner(ownerOk, owners), all: byOwner(ownerOk, owners) || (vs.length > 0 && yes.length === vs.length) };
  }
  // Put two travellers in one party, or (no partner) take one out. A party of one is no party.
  function join(people, id, partner, newKey) {
    const x = people.find((p) => p.id === id), y = people.find((p) => p.id === partner); if (!x || x === y) return;
    if (y) x.party = y.party = y.party || newKey; else delete x.party;
    for (const p of people) if (p.party && people.filter((q) => q.party === p.party).length < 2) delete p.party;
  }
  return { parties, tally, join };
})();
