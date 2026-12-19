'use strict';
// Task 2 rules, one test per paragraph of the brief (rule numbers refer to RULES.md).
const test = require('node:test');
const assert = require('node:assert/strict');
const { createService } = require('../server/service');
const { seed } = require('../server/demoData');
const { memoryStore } = require('./memoryStore');

const ENV = {
  ADMIN_EMAIL: 'admin@test.pk', ADMIN_PASSWORD: 'password-a',
  ORG1_EMAIL: 'one@test.pk', ORG1_PASSWORD: 'password-1',
  ORG2_EMAIL: 'two@test.pk', ORG2_PASSWORD: 'password-2',
};

let fee = 100;
async function world() {
  const store = memoryStore();
  const s = createService(store);
  await seed(s, store, ENV);
  const u = (email) => store.findUserByEmail(email);
  const w = { store, s, admin: await u('admin@test.pk'), one: await u('one@test.pk'), two: await u('two@test.pk'), n: 0 };

  /** Creates and publishes an event (opens 2027-03-02 09:00, closes 03-03 09:00 unless overridden). */
  w.event = async (code, over = {}) => {
    fee += 7; // distinct fees keep clear of the publication limit
    const owner = over.owner || w.one;
    await s.createEvent(owner, {
      code, title: `Event ${code}`, description: 'd', format: 'Workshop', capacity: 10, fee,
      opensAt: '2027-03-02T09:00', closesAt: '2027-03-03T09:00', ...over.fields,
    });
    await s.publish(owner, code);
  };
  w.open = () => s.advanceClock(w.admin, { clock: '2027-03-02T10:00' });
  w.at = (clock) => s.advanceClock(w.admin, { clock });
  w.person = async (name, division = 'A') => {
    w.n += 1;
    const { user } = await s.register({
      name, email: `${name.toLowerCase().replace(/\W/g, '')}${w.n}@uni.pk`, password: 'password1', university: 'U', division,
    });
    return store.findUserByEmail(user.email);
  };
  w.entries = async () => store.col('entries').all();
  w.snapshot = async () => JSON.stringify({
    e: await store.col('entries').all(), t: await store.col('teams').all(),
    i: await store.col('invitations').all(), n: await store.col('notices').all(),
  });
  w.team = async (code, captain, count = 3, name = 'Team') => {
    const team = await s.createTeam(captain, code, { name });
    const members = [captain];
    for (let i = 1; i < count; i += 1) {
      const m = await w.person(`M${i}`);
      const inv = await s.invite(captain, team.id, { email: m.email });
      await s.acceptInvitation(m, inv.id);
      members.push(m);
    }
    return { id: team.id, members };
  };
  w.enterTeam = (captain, code, t) => s.enter(captain, code, { teamId: t.id, memberIds: t.members.map((m) => m.id) });
  return w;
}

const notices = async (w, user) => (await w.s.notices(user)).items;
const rejects = async (w, promise, pattern) => {
  const before = await w.snapshot();
  await assert.rejects(promise, pattern);
  assert.equal(await w.snapshot(), before, 'a rejected action must leave every record unchanged');
};

// ---------------------------------------------------------------- §1 entries and visibility
test('R1 workshop entry: place, vacancies, queue and own status are visible; competition needs a team', async () => {
  const w = await world();
  await w.event('S1', { fields: { capacity: 1 } });
  await w.event('C1', { fields: { format: 'Competition', capacity: 2 } });
  await w.open();
  const [a, b] = [await w.person('Ann'), await w.person('Bob')];
  let d = await w.s.eventDetails(a, 'S1');
  assert.deepEqual(d.registration, { capacity: 1, occupied: 0, vacancies: 1, queue: 0 });
  assert.equal(d.mine.status, 'Not entered');
  assert.equal((await w.s.enter(a, 'S1')).status, 'confirmed');
  assert.equal((await w.s.enter(b, 'S1')).status, 'waiting');
  d = await w.s.eventDetails(b, 'S1');
  assert.deepEqual(d.registration, { capacity: 1, occupied: 1, vacancies: 0, queue: 1 });
  assert.equal(d.mine.status, 'Waiting');
  assert.equal(d.mine.position, 1);
  assert.equal((await w.s.eventDetails(null, 'S1')).mine, null);
  await rejects(w, w.s.enter(a, 'C1'), /Team not found/);
  const regs = await w.s.registrations(a);
  assert.deepEqual(regs.allowance, { limit: 5, used: 1, remaining: 4 });
});

// ---------------------------------------------------------------- §2 teams
test('R2 teams: only while a published competition is open; captain counts; one team per competition', async () => {
  const w = await world();
  await w.event('S1');
  await w.event('C1', { fields: { format: 'Competition' } });
  await w.event('C2', { fields: { format: 'Competition' } });
  const a = await w.person('Ann');
  await rejects(w, w.s.createTeam(a, 'C1', { name: 'Early' }), /not open/);
  await w.open();
  await rejects(w, w.s.createTeam(a, 'S1', { name: 'X' }), /only for competitions/);
  await rejects(w, w.s.createTeam(a, 'C1', { name: '  ' }), /required/);
  await rejects(w, w.s.createTeam(a, 'NOPE', { name: 'X' }), /not found/);
  await rejects(w, w.s.createTeam(w.one, 'C1', { name: 'X' }), /not authorized/);
  const team = await w.s.createTeam(a, 'C1', { name: 'Alpha' });
  assert.deepEqual(team.members.map((m) => m.id), [a.id]);
  assert.equal(team.captain.id, a.id);
  await rejects(w, w.s.createTeam(a, 'C1', { name: 'Again' }), /already belong/);
  await w.s.createTeam(a, 'C2', { name: 'Alpha 2' }); // a different competition is fine
  const mine = (await w.s.myTeams(a)).teams;
  assert.deepEqual(mine.map((t) => t.eventCode), ['C1', 'C2']);
  assert.equal(mine[0].registration, 'Not entered');
  assert.equal(mine[0].invitations.length, 0);
});

test('R2 team size: captain counts toward a maximum of 5 and a 6th acceptance is rejected', async () => {
  const w = await world();
  await w.event('C1', { fields: { format: 'Competition' } });
  await w.open();
  const cap = await w.person('Cap');
  const t = await w.team('C1', cap, 5);
  assert.equal(t.members.length, 5);
  const extra = await w.person('Extra');
  // invitations reserve no place, so a 6th invitation may be sent but cannot be accepted
  const inv = await w.s.invite(cap, t.id, { email: extra.email });
  await rejects(w, w.s.acceptInvitation(extra, inv.id), /5 members/);
});

// ---------------------------------------------------------------- §3 allowance
test('R3 allowance: 5 confirmed entries incl. closed events; team entry counts for all; waiting costs nothing', async () => {
  const w = await world();
  for (let i = 1; i <= 7; i += 1) await w.event(`S${i}`, { fields: { closesAt: i === 1 ? '2027-03-02T12:00' : '2027-03-03T09:00' } });
  await w.event('F1', { fields: { capacity: 1 } });
  await w.event('C1', { fields: { format: 'Competition' } });
  await w.open();
  const p = await w.person('Pat');
  for (let i = 1; i <= 5; i += 1) assert.equal((await w.s.enter(p, `S${i}`)).status, 'confirmed');
  await w.at('2027-03-02T13:00'); // S1 closes, its confirmation still counts
  assert.equal((await w.s.registrations(p)).allowance.remaining, 0);
  await rejects(w, w.s.enter(p, 'S6'), /limit of 5/);
  // full event: a person at the limit may still wait (waiting consumes no allowance)
  const q = await w.person('Quin');
  await w.s.enter(q, 'F1');
  assert.equal((await w.s.enter(p, 'F1')).status, 'waiting');
  assert.equal((await w.s.registrations(p)).allowance.used, 5);
  // a team confirmation counts toward every member
  const cap = await w.person('Cap');
  const t = await w.team('C1', cap, 3);
  assert.equal((await w.enterTeam(cap, 'C1', t)).status, 'confirmed');
  for (const m of t.members) assert.equal((await w.s.registrations(m)).allowance.used, 1);
});

test('R3 team request is declined when any one member is at the limit', async () => {
  const w = await world();
  for (let i = 1; i <= 5; i += 1) await w.event(`S${i}`);
  await w.event('C1', { fields: { format: 'Competition' } });
  await w.open();
  const cap = await w.person('Cap');
  const t = await w.team('C1', cap, 3);
  for (let i = 1; i <= 5; i += 1) await w.s.enter(t.members[2], `S${i}`);
  await rejects(w, w.enterTeam(cap, 'C1', t), /limit of 5/);
  assert.equal((await w.s.myTeams(cap)).teams[0].registration, 'Not entered');
});

// ---------------------------------------------------------------- §4 organizers
test('R4 organizer inspection: own events only; capacity, occupancy, vacancies, queue, claims, blockers', async () => {
  const w = await world();
  for (let i = 1; i <= 5; i += 1) await w.event(`S${i}`);
  await w.event('F1', { fields: { capacity: 1 } });
  await w.open();
  const heavy = await w.person('Heavy', 'A');
  for (let i = 1; i <= 5; i += 1) await w.s.enter(heavy, `S${i}`);
  const holder = await w.person('Holder');
  const light = await w.person('Light', 'B');
  await w.s.enter(holder, 'F1');
  await w.s.enter(heavy, 'F1'); // blocked by the limit but waiting
  await w.s.enter(light, 'F1');
  const v = await w.s.organizerRegistrations(w.one, 'F1');
  assert.equal(v.capacity, 1); assert.equal(v.occupied, 1); assert.equal(v.vacancies, 0); assert.equal(v.queue, 2);
  assert.deepEqual(v.claims.map((c) => c.members[0].name), ['Light', 'Heavy']); // division B before A
  assert.deepEqual(v.claims[1].blockedBy, ['Heavy']);
  assert.equal(v.claims[1].members[0].blocking, true);
  assert.equal(v.entries.length, 3);
  assert.ok(v.entries.every((e) => e.members.length === 1 && e.status));
  await rejects(w, w.s.organizerRegistrations(w.two, 'F1'), /not found/);
  await rejects(w, w.s.organizerRegistrations(heavy, 'F1'), /not authorized/);
  await rejects(w, w.s.organizerRegistrations(w.admin, 'F1'), /not authorized/);
});

test('R4 no place stays vacant while an eligible claim exists; blocked claims keep their position', async () => {
  const w = await world();
  for (let i = 1; i <= 5; i += 1) await w.event(`S${i}`);
  await w.event('F1', { fields: { capacity: 1 } });
  await w.open();
  const heavy = await w.person('Heavy');
  for (let i = 1; i <= 5; i += 1) await w.s.enter(heavy, `S${i}`);
  const [holder, second] = [await w.person('Holder'), await w.person('Second')];
  await w.s.enter(holder, 'F1');
  await w.s.enter(heavy, 'F1'); // position 1, blocked
  await w.s.enter(second, 'F1'); // position 2, eligible
  const [h] = await w.entries().then((e) => e.filter((x) => x.eventCode === 'F1' && x.memberIds[0] === holder.id));
  await w.s.withdraw(holder, h.id);
  const f1 = (await w.entries()).filter((e) => e.eventCode === 'F1');
  assert.equal(f1.find((e) => e.memberIds[0] === second.id).status, 'confirmed'); // skipped the blocked claim
  assert.equal(f1.find((e) => e.memberIds[0] === heavy.id).status, 'waiting'); // still waiting
  // free an allowance slot: the blocked claim is now eligible, but the place is taken so it stays queued
  const s5 = (await w.entries()).find((e) => e.eventCode === 'S5' && e.memberIds[0] === heavy.id);
  await w.s.withdraw(heavy, s5.id);
  const waiting = (await w.s.organizerRegistrations(w.one, 'F1')).claims;
  assert.equal(waiting.length, 1);
  assert.deepEqual(waiting[0].blockedBy, []);
});

// ---------------------------------------------------------------- §5 invitations
test('R5 invitations: captain only, email of a registered participant, no duplicates, notices both ways', async () => {
  const w = await world();
  await w.event('C1', { fields: { format: 'Competition' } });
  await w.open();
  const [cap, bea, cy, nope] = [await w.person('Cap'), await w.person('Bea'), await w.person('Cy'), await w.person('Nope')];
  const t = await w.s.createTeam(cap, 'C1', { name: 'Alpha' });
  await rejects(w, w.s.invite(bea, t.id, { email: cy.email }), /not found/); // outsider cannot even see the team
  await rejects(w, w.s.invite(cap, t.id, { email: 'ghost@uni.pk' }), /No registered participant/);
  await rejects(w, w.s.invite(cap, t.id, { email: w.one.email }), /No registered participant/);
  await rejects(w, w.s.invite(cap, t.id, { email: cap.email }), /already on the team/);
  const inv = await w.s.invite(cap, t.id, { email: bea.email.toUpperCase() });
  await rejects(w, w.s.invite(cap, t.id, { email: bea.email }), /outstanding invitation/);
  assert.equal(inv.outcome, 'outstanding');
  assert.deepEqual((await notices(w, bea)).map((n) => n.action), ['Invitation received']);
  await w.s.acceptInvitation(bea, inv.id);
  await rejects(w, w.s.invite(bea, t.id, { email: cy.email }), /Only the captain/);
  // members of the team cannot be re-invited, nobody else is blocked
  await rejects(w, w.s.invite(cap, t.id, { email: bea.email }), /already on the team/);
  const inv2 = await w.s.invite(cap, t.id, { email: cy.email });
  await rejects(w, w.s.revoke(bea, inv2.id), /Only the captain/);
  await rejects(w, w.s.revoke(cy, inv2.id), /Only the captain/);
  await w.s.revoke(cap, inv2.id);
  assert.deepEqual((await notices(w, cy)).map((n) => n.action).sort(), ['Invitation received', 'Invitation revoked']);
  await rejects(w, w.s.revoke(cap, inv2.id), /already revoked/);
  await rejects(w, w.s.acceptInvitation(cy, inv2.id), /already revoked/);
  assert.equal((await notices(w, nope)).length, 0);
});

test('R5 only the recipient answers; captain is told of acceptance and refusal', async () => {
  const w = await world();
  await w.event('C1', { fields: { format: 'Competition' } });
  await w.open();
  const [cap, bea, cy] = [await w.person('Cap'), await w.person('Bea'), await w.person('Cy')];
  const t = await w.s.createTeam(cap, 'C1', { name: 'Alpha' });
  const i1 = await w.s.invite(cap, t.id, { email: bea.email });
  const i2 = await w.s.invite(cap, t.id, { email: cy.email });
  await rejects(w, w.s.acceptInvitation(cap, i1.id), /Only the invited/);
  await rejects(w, w.s.declineInvitation(cy, i1.id), /Only the invited/);
  await w.s.acceptInvitation(bea, i1.id);
  await w.s.declineInvitation(cy, i2.id);
  assert.deepEqual((await notices(w, cap)).map((n) => n.action).sort(), ['Invitation accepted', 'Invitation declined']);
  const sent = (await w.s.myInvitations(cap)).sent.map((i) => i.outcome).sort();
  assert.deepEqual(sent, ['accepted', 'declined']);
  const recv = (await w.s.myInvitations(bea)).received;
  assert.equal(recv.length, 1);
  assert.equal(recv[0].sender.name, 'Cap'); assert.equal(recv[0].eventCode, 'C1'); assert.equal(recv[0].teamName, 'Alpha');
  assert.ok(recv[0].sentAt && recv[0].resolvedAt);
  assert.equal((await w.s.myInvitations(bea)).sent.length, 0); // received and sent are kept apart
});

// ---------------------------------------------------------------- §6 withdrawal and settlement
test('R6 withdrawal: entrant, captain or owner; owner needs a reason; repeat has no effect; closed rejects', async () => {
  const w = await world();
  await w.event('S1');
  await w.event('C1', { fields: { format: 'Competition' } });
  await w.open();
  const [a, b] = [await w.person('Ann'), await w.person('Bob')];
  const ea = await w.s.enter(a, 'S1');
  await rejects(w, w.s.withdraw(b, ea.id), /Only the entrant/);
  await rejects(w, w.s.withdraw(w.two, ea.id), /Only the entrant/); // organizer of another event
  await rejects(w, w.s.withdraw(w.one, ea.id, { reason: '  ' }), /must give a reason/);
  await rejects(w, w.s.withdraw(w.one, 'ENT-99999', { reason: 'x' }), /not found/);
  await w.s.withdraw(w.one, ea.id, { reason: 'Room unavailable' });
  const n = await notices(w, a);
  assert.deepEqual(n.map((x) => x.action).sort(), ['Confirmed', 'Withdrawn']);
  assert.match(n.find((x) => x.action === 'Withdrawn').text, /Room unavailable/);
  const before = await w.snapshot();
  assert.equal((await w.s.withdraw(a, ea.id)).changed, false); // repeating has no further effect
  assert.equal(await w.snapshot(), before);
  // team entry: only the captain, not an ordinary member
  const cap = await w.person('Cap');
  const t = await w.team('C1', cap, 3);
  const et = await w.enterTeam(cap, 'C1', t);
  await rejects(w, w.s.withdraw(t.members[1], et.id), /Only the entrant/);
  await w.s.withdraw(cap, et.id);
  for (const m of t.members) assert.ok((await notices(w, m)).some((x) => x.action === 'Withdrawn'));
  // after closing, nothing can be withdrawn
  const c = await w.s.enter(b, 'S1');
  await w.at('2027-03-03T09:00');
  await rejects(w, w.s.withdraw(b, c.id), /before registration closes/);
});

test('R6 promotion keeps ID and submission time, sets confirmation time; only a confirmed withdrawal frees a place', async () => {
  const w = await world();
  await w.event('S1', { fields: { capacity: 1 } });
  await w.open();
  const [a, b, c] = [await w.person('Ann'), await w.person('Bob'), await w.person('Cy')];
  const ea = await w.s.enter(a, 'S1');
  await w.at('2027-03-02T10:30');
  const eb = await w.s.enter(b, 'S1');
  const ec = await w.s.enter(c, 'S1');
  assert.equal(ea.confirmedAt, '2027-03-02T10:00');
  await w.s.withdraw(b, eb.id); // waiting withdrawal frees nothing
  assert.equal((await w.entries()).find((e) => e.id === ea.id).status, 'confirmed');
  assert.equal((await w.entries()).find((e) => e.id === ec.id).status, 'waiting');
  await w.at('2027-03-02T11:00');
  await w.s.withdraw(a, ea.id);
  const promoted = (await w.s.registrations(c)).entries[0];
  assert.equal(promoted.id, ec.id);
  assert.equal(promoted.submittedAt, '2027-03-02T10:30');
  assert.equal(promoted.confirmedAt, '2027-03-02T11:00');
  assert.equal(promoted.status, 'confirmed');
  assert.deepEqual((await notices(w, c)).map((n) => n.action).sort(), ['Promoted', 'Waiting list']);
  // a fresh entry gets a new ID and goes to the back
  const again = await w.s.enter(b, 'S1');
  assert.notEqual(again.id, eb.id);
  assert.equal(again.status, 'waiting');
  assert.equal(again.position, 1);
});

/**
 * Several vacancies exist at once only when blocked claims hold them. The person is at the limit and
 * waits in every event of `specs`; the holders leave (the places stay vacant, the claim is blocked);
 * then one allowance slot is freed, so exactly one promotion is possible and the settlement order decides it.
 */
async function race(specs) {
  const w = await world();
  for (let i = 1; i <= 5; i += 1) await w.event(`S${i}`);
  for (const [code, f] of specs) await w.event(code, { fields: { capacity: 1, fee: f } });
  await w.open();
  const x = await w.person('Racer');
  for (let i = 1; i <= 5; i += 1) await w.s.enter(x, `S${i}`);
  for (const [code] of specs) {
    const holder = await w.person(`H${code}`);
    await w.s.enter(holder, code);
    assert.equal((await w.s.enter(x, code)).status, 'waiting');
    const held = (await w.entries()).find((e) => e.eventCode === code && e.memberIds[0] === holder.id);
    await w.s.withdraw(holder, held.id);
  }
  for (const [code] of specs) assert.equal((await w.s.eventDetails(x, code)).registration.vacancies, 1); // blocked, so vacant
  const s1 = (await w.entries()).find((e) => e.eventCode === 'S1' && e.memberIds[0] === x.id);
  await w.s.withdraw(x, s1.id); // one slot of allowance frees: exactly one promotion
  return (await w.entries()).filter((e) => e.memberIds[0] === x.id && e.status === 'confirmed' && !/^S/.test(e.eventCode))
    .map((e) => e.eventCode);
}

test('R6 settlement across open events: the lowest entry fee takes precedence', async () => {
  assert.deepEqual(await race([['EA', 50], ['EB', 30], ['EC', 40]]), ['EB']);
});

test('R6 settlement ties on fee follow ascending event code compared as text (E10 before E9)', async () => {
  assert.deepEqual(await race([['E9', 60], ['E10', 60]]), ['E10']);
  assert.deepEqual(await race([['EB', 60], ['EA', 60]]), ['EA']);
});

test('R6 existing confirmations are never displaced by settlement', async () => {
  const w = await world();
  await w.event('S1', { fields: { capacity: 2 } });
  await w.event('S2', { fields: { capacity: 1 } });
  await w.open();
  const [a, b, c] = [await w.person('Ann'), await w.person('Bob'), await w.person('Cy', 'C')];
  const ea = await w.s.enter(a, 'S1');
  await w.s.enter(b, 'S1');
  await w.s.enter(c, 'S1'); // waiting, division C
  const before = (await w.entries()).filter((e) => e.status === 'confirmed').map((e) => e.id).sort();
  await w.s.withdraw(a, ea.id);
  const after = (await w.entries()).filter((e) => e.status === 'confirmed').map((e) => e.id).sort();
  assert.ok(before.filter((id) => id !== ea.id).every((id) => after.includes(id)));
});

// ---------------------------------------------------------------- §7 team entry, duplicates, concurrency
test('R7 team entry: captain only, all 3-5 accepted members together, only while open', async () => {
  const w = await world();
  await w.event('C1', { fields: { format: 'Competition', capacity: 2 } });
  await w.open();
  const cap = await w.person('Cap');
  const small = await w.team('C1', cap, 2, 'Small');
  await rejects(w, w.enterTeam(cap, 'C1', small), /needs 3 to 5/);
  const cap2 = await w.person('Cap2');
  const t = await w.team('C1', cap2, 4, 'Four');
  await rejects(w, w.enterTeam(t.members[1], 'C1', t), /Only the team captain/);
  await rejects(w, w.s.enter(cap2, 'C1', { teamId: t.id, memberIds: t.members.slice(0, 3).map((m) => m.id) }), /does not match/);
  await rejects(w, w.s.enter(cap2, 'C1', { teamId: t.id }), /does not match/);
  const entry = await w.enterTeam(cap2, 'C1', t);
  assert.deepEqual(entry.members.map((m) => m.id), t.members.map((m) => m.id));
  assert.equal(entry.captain.id, cap2.id);
  assert.equal(entry.division, 'A');
  await w.at('2027-03-03T09:00');
  const cap3 = await w.person('Cap3');
  await rejects(w, w.s.createTeam(cap3, 'C1', { name: 'Late' }), /not open/);
});

test('R7 duplicates never create a second active entry; nobody in two active entries for one event', async () => {
  const w = await world();
  await w.event('S1');
  await w.event('C1', { fields: { format: 'Competition' } });
  await w.open();
  const a = await w.person('Ann');
  await w.s.enter(a, 'S1');
  await rejects(w, w.s.enter(a, 'S1'), /already has an active entry/);
  assert.equal((await w.entries()).length, 1);
  const cap = await w.person('Cap');
  const t = await w.team('C1', cap, 3);
  await w.enterTeam(cap, 'C1', t);
  await rejects(w, w.enterTeam(cap, 'C1', t), /already has an active entry/);
  assert.equal((await w.entries()).filter((e) => e.eventCode === 'C1').length, 1);
});

test('R7 simultaneous requests are decided in one order', async () => {
  const w = await world();
  await w.event('S1', { fields: { capacity: 1 } });
  await w.event('S2');
  await w.open();
  const people = await Promise.all(['P1', 'P2', 'P3', 'P4'].map((n) => w.person(n)));
  const results = await Promise.allSettled(people.map((p) => w.s.enter(p, 'S1')));
  assert.equal(results.filter((r) => r.status === 'fulfilled' && r.value.status === 'confirmed').length, 1);
  assert.equal(results.filter((r) => r.status === 'fulfilled' && r.value.status === 'waiting').length, 3);
  // same person submitting twice at once: one active entry only
  const solo = await w.person('Solo');
  const dup = await Promise.allSettled([w.s.enter(solo, 'S2'), w.s.enter(solo, 'S2')]);
  assert.deepEqual(dup.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
  assert.equal((await w.entries()).filter((e) => e.eventCode === 'S2').length, 1);
});

test('R7 unauthorised and invalid actions leave records unchanged', async () => {
  const w = await world();
  await w.event('S1');
  await w.open();
  const a = await w.person('Ann');
  await rejects(w, w.s.enter(null, 'S1'), /sign in/);
  await rejects(w, w.s.enter(w.one, 'S1'), /not authorized/);
  await rejects(w, w.s.enter(w.admin, 'S1'), /not authorized/);
  await rejects(w, w.s.enter(a, 'API201-NOPE'), /not found/);
  await rejects(w, w.s.enter(a, 'WEB101'), /not open/); // closed in the demo data
  await rejects(w, w.s.enter(a, 'ML310'), /not open/); // upcoming
  await rejects(w, w.s.markRead(a, 'nope'), /not found/);
});

// ---------------------------------------------------------------- §8 history
test('R8 every member keeps entry ID, event, original roster and captain, times and status', async () => {
  const w = await world();
  await w.event('C1', { fields: { format: 'Competition' } });
  await w.open();
  const cap = await w.person('Cap');
  const t = await w.team('C1', cap, 3, 'Alpha');
  await w.at('2027-03-02T10:20');
  const e = await w.enterTeam(cap, 'C1', t);
  await w.s.withdraw(cap, e.id);
  await w.s.leaveTeam(t.members[2], t.id); // roster changes afterwards ...
  for (const m of t.members) {
    const [h] = (await w.s.registrations(m)).entries;
    assert.equal(h.id, e.id); assert.equal(h.eventCode, 'C1'); assert.equal(h.teamName, 'Alpha');
    assert.equal(h.submittedAt, '2027-03-02T10:20'); assert.equal(h.confirmedAt, '2027-03-02T10:20');
    assert.equal(h.status, 'withdrawn');
    assert.equal(h.captain.id, cap.id);
    assert.deepEqual(h.members.map((x) => x.id), t.members.map((x) => x.id)); // ... but the original roster stays
  }
});

// ---------------------------------------------------------------- §9 ranking
test('R9 ranking: division C, then B, then A; earlier request first even within one minute', async () => {
  const w = await world();
  await w.event('S1', { fields: { capacity: 1 } });
  await w.open();
  const holder = await w.person('Holder');
  await w.s.enter(holder, 'S1');
  const order = [['A1', 'A'], ['B1', 'B'], ['A2', 'A'], ['C1', 'C'], ['B2', 'B'], ['C2', 'C']];
  for (const [name, div] of order) await w.s.enter(await w.person(name, div), 'S1'); // all at the same minute
  const claims = (await w.s.organizerRegistrations(w.one, 'S1')).claims;
  assert.deepEqual(claims.map((c) => c.members[0].name), ['C1', 'C2', 'B1', 'B2', 'A1', 'A2']);
  assert.deepEqual(claims.map((c) => c.position), [1, 2, 3, 4, 5, 6]);
});

test('R9 team ranks by the division of the captain recorded at submission', async () => {
  const w = await world();
  await w.event('C1', { fields: { format: 'Competition', capacity: 1 } });
  await w.open();
  const hold = await w.person('Hold', 'A');
  await w.enterTeam(hold, 'C1', await w.team('C1', hold, 3, 'First'));
  const a = await w.person('CapA', 'A');
  const c = await w.person('CapC', 'C');
  await w.enterTeam(a, 'C1', await w.team('C1', a, 3, 'TeamA'));
  await w.enterTeam(c, 'C1', await w.team('C1', c, 3, 'TeamC'));
  const claims = (await w.s.organizerRegistrations(w.one, 'C1')).claims;
  assert.deepEqual(claims.map((x) => x.teamName), ['TeamC', 'TeamA']);
  assert.deepEqual(claims.map((x) => x.division), ['C', 'A']);
});

// ---------------------------------------------------------------- §10 expiry of invitations
test('R10 joining or forming a team expires the participant\'s other pending invitations for that competition', async () => {
  const w = await world();
  await w.event('C1', { fields: { format: 'Competition' } });
  await w.event('C2', { fields: { format: 'Competition' } });
  await w.open();
  const [c1, c2, c3, p] = [await w.person('K1'), await w.person('K2'), await w.person('K3'), await w.person('Pip')];
  const t1 = await w.s.createTeam(c1, 'C1', { name: 'T1' });
  const t2 = await w.s.createTeam(c2, 'C1', { name: 'T2' });
  const t3 = await w.s.createTeam(c3, 'C2', { name: 'T3' }); // different competition
  const i1 = await w.s.invite(c1, t1.id, { email: p.email });
  const i2 = await w.s.invite(c2, t2.id, { email: p.email });
  const i3 = await w.s.invite(c3, t3.id, { email: p.email });
  await w.s.acceptInvitation(p, i1.id);
  const recv = Object.fromEntries((await w.s.myInvitations(p)).received.map((i) => [i.id, i.outcome]));
  assert.deepEqual(recv, { [i1.id]: 'accepted', [i2.id]: 'expired', [i3.id]: 'outstanding' });
  await rejects(w, w.s.acceptInvitation(p, i2.id), /already expired/);
  // forming a team does the same
  const q = await w.person('Quill');
  const j = await w.s.invite(c1, t1.id, { email: q.email });
  await w.s.createTeam(q, 'C1', { name: 'Mine' });
  assert.equal((await w.s.myInvitations(q)).received.find((i) => i.id === j.id).outcome, 'expired');
});

// ---------------------------------------------------------------- §11 locking
test('R11 an active entry locks roster and captaincy and expires invitations; withdrawal unlocks', async () => {
  const w = await world();
  await w.event('C1', { fields: { format: 'Competition', capacity: 1 } });
  await w.open();
  const cap = await w.person('Cap');
  const t = await w.team('C1', cap, 3);
  const guest = await w.person('Guest');
  const pending = await w.s.invite(cap, t.id, { email: guest.email });
  const e = await w.enterTeam(cap, 'C1', t);
  assert.equal(e.status, 'confirmed');
  assert.equal((await w.s.myInvitations(guest)).received[0].outcome, 'expired');
  await rejects(w, w.s.acceptInvitation(guest, pending.id), /already expired/);
  await rejects(w, w.s.invite(cap, t.id, { email: guest.email }), /locked/);
  await rejects(w, w.s.leaveTeam(t.members[1], t.id), /locked/);
  await rejects(w, w.s.transferCaptain(cap, t.id, { memberId: t.members[1].id }), /locked/);
  // waiting also locks
  const cap2 = await w.person('Cap2');
  const t2 = await w.team('C1', cap2, 3, 'Two');
  assert.equal((await w.enterTeam(cap2, 'C1', t2)).status, 'waiting');
  await rejects(w, w.s.leaveTeam(t2.members[1], t2.id), /locked/);
  assert.equal((await w.s.myTeams(cap2)).teams[0].locked, true);
  // withdrawal of the waiting entry unlocks and releases nothing
  await w.s.withdraw(cap2, (await w.s.registrations(cap2)).entries[0].id);
  assert.equal((await w.s.myTeams(cap2)).teams[0].locked, false);
  assert.equal((await w.s.registrations(cap)).entries[0].status, 'confirmed');
  await w.s.leaveTeam(t2.members[1], t2.id);
  // withdrawing the confirmed entry releases the place and the allowance
  await w.s.withdraw(cap, e.id);
  assert.equal((await w.s.registrations(cap)).allowance.used, 0);
  assert.equal((await w.s.eventDetails(cap, 'C1')).registration.vacancies, 1);
  assert.equal((await w.s.myTeams(cap)).teams[0].locked, false);
  const fresh = await w.enterTeam(cap, 'C1', t);
  assert.notEqual(fresh.id, e.id);
});

// ---------------------------------------------------------------- §12 notices
test('R12 one dated notice per recipient per change; rejected or repeated actions create none', async () => {
  const w = await world();
  await w.event('S1', { fields: { capacity: 1 } });
  await w.event('C1', { fields: { format: 'Competition' } });
  await w.open();
  const [a, b] = [await w.person('Ann'), await w.person('Bob')];
  const ea = await w.s.enter(a, 'S1');
  const eb = await w.s.enter(b, 'S1');
  await rejects(w, w.s.enter(b, 'S1'), /already/);
  await w.s.withdraw(a, ea.id);
  await w.s.withdraw(a, ea.id); // repeat
  const na = await notices(w, a);
  assert.deepEqual(na.map((n) => n.action).sort(), ['Confirmed', 'Withdrawn']);
  const nb = await notices(w, b);
  assert.deepEqual(nb.map((n) => n.action).sort(), ['Promoted', 'Waiting list']);
  for (const n of [...na, ...nb]) {
    assert.ok(n.at && n.eventCode === 'S1' && n.entryId && n.text.includes('S1'));
    assert.equal(n.read, false);
  }
  assert.ok(nb.every((n) => n.entryId === eb.id));
  // team: one notice for each member and the captain once
  const cap = await w.person('Cap');
  const t = await w.team('C1', cap, 4, 'Alpha');
  await w.enterTeam(cap, 'C1', t);
  for (const m of t.members) {
    const mine = (await notices(w, m)).filter((n) => n.action === 'Confirmed');
    assert.equal(mine.length, 1);
    assert.equal(mine[0].teamName, 'Alpha');
  }
});

test('R12 notices can be marked read and unread counts persist', async () => {
  const w = await world();
  await w.event('S1'); await w.event('S2');
  await w.open();
  const a = await w.person('Ann');
  await w.s.enter(a, 'S1'); await w.s.enter(a, 'S2');
  assert.equal(await w.s.unreadCount(a), 2);
  const [first] = (await w.s.notices(a)).items;
  await w.s.markRead(a, first.id);
  await w.s.markRead(a, first.id); // idempotent
  assert.equal(await w.s.unreadCount(a), 1);
  const again = await w.s.notices(a); // a "new session" simply reads the stored state
  assert.equal(again.unread, 1);
  assert.equal(again.items.find((n) => n.id === first.id).read, true);
  const other = await w.person('Other');
  await rejects(w, w.s.markRead(other, first.id), /not found/); // cannot touch someone else's notice
  await w.s.markAllRead(a);
  assert.equal(await w.s.unreadCount(a), 0);
});

// ---------------------------------------------------------------- §13 leaving and the clock
test('R13 members leave while unlocked; a captain must hand over first; only during open registration', async () => {
  const w = await world();
  await w.event('C1', { fields: { format: 'Competition' } });
  await w.open();
  const cap = await w.person('Cap');
  const t = await w.team('C1', cap, 3);
  const [m1, m2] = t.members.slice(1);
  await rejects(w, w.s.leaveTeam(cap, t.id), /Transfer leadership/);
  await rejects(w, w.s.transferCaptain(m1, t.id, { memberId: m2.id }), /Only the captain/);
  await rejects(w, w.s.transferCaptain(cap, t.id, { memberId: cap.id }), /another accepted member/);
  await rejects(w, w.s.transferCaptain(cap, t.id, { memberId: 'stranger' }), /another accepted member/);
  await w.s.transferCaptain(cap, t.id, { memberId: m1.id });
  assert.equal((await w.s.teamDetails(m1, t.id)).isCaptain, true);
  await w.s.leaveTeam(cap, t.id);
  await rejects(w, w.s.teamDetails(cap, t.id), /not found/);
  await rejects(w, w.s.leaveTeam(cap, t.id), /not found/);
  // she may now form or join another team in the same competition
  await w.s.createTeam(cap, 'C1', { name: 'Fresh' });
  // after closing no membership change is possible
  await w.at('2027-03-03T09:00');
  await rejects(w, w.s.leaveTeam(m2, t.id), /not open/);
  await rejects(w, w.s.transferCaptain(m1, t.id, { memberId: m2.id }), /not open/);
});

test('R13 closing: invitations and waiting entries expire, waiting teams unlock, confirmations stand; all crossed closings apply', async () => {
  const w = await world();
  await w.event('S1', { fields: { capacity: 1, closesAt: '2027-03-02T12:00' } });
  await w.event('S2', { fields: { capacity: 1, closesAt: '2027-03-02T15:00' } });
  await w.event('C1', { fields: { format: 'Competition', capacity: 1, closesAt: '2027-03-02T13:00' } });
  await w.open();
  const [a, b] = [await w.person('Ann'), await w.person('Bob')];
  await w.s.enter(a, 'S1'); const wb = await w.s.enter(b, 'S1');
  await w.s.enter(a, 'S2'); await w.s.enter(b, 'S2');
  const c1 = await w.person('Cap1'); const c2 = await w.person('Cap2');
  const t1 = await w.team('C1', c1, 3, 'One'); const t2 = await w.team('C1', c2, 3, 'Two');
  const guest = await w.person('Guest');
  await w.s.invite(c2, t2.id, { email: guest.email });
  await w.enterTeam(c1, 'C1', t1);
  await w.enterTeam(c2, 'C1', t2); // waiting
  // a single advance crosses all three closing times
  await w.at('2027-03-02T16:00');
  const status = async (id) => (await w.entries()).find((e) => e.id === id).status;
  assert.equal(await status(wb.id), 'expired');
  const all = await w.entries();
  assert.deepEqual(all.filter((e) => e.eventCode === 'S1').map((e) => e.status).sort(), ['confirmed', 'expired']);
  assert.deepEqual(all.filter((e) => e.eventCode === 'S2').map((e) => e.status).sort(), ['confirmed', 'expired']);
  assert.deepEqual(all.filter((e) => e.eventCode === 'C1').map((e) => e.status).sort(), ['confirmed', 'expired']);
  const teams = Object.fromEntries((await w.s.myTeams(c1)).teams.concat((await w.s.myTeams(c2)).teams).map((t) => [t.name, t]));
  assert.equal(teams.One.locked, true); // confirmed: stays locked
  assert.equal(teams.Two.locked, false); // waiting: unlocked
  assert.equal((await w.s.myInvitations(guest)).received[0].outcome, 'expired');
  const expiry = (await notices(w, b)).filter((n) => n.action === 'Waiting list expired');
  assert.equal(expiry.length, 2); // one per expired waiting entry
  assert.equal(expiry.find((n) => n.eventCode === 'S1').at, '2027-03-02T12:00'); // dated at the closing time
  const again = await w.snapshot();
  await w.s.advanceClock(w.admin, { clock: '2027-03-02T17:00' }); // nothing further to do
  assert.equal((await w.snapshot()).replace(/"ts":\d+/g, ''), again.replace(/"ts":\d+/g, ''));
  assert.equal(await status(wb.id), 'expired');
});

test('R13 the festival clock governs: entries need an open window', async () => {
  const w = await world();
  await w.event('S1');
  const a = await w.person('Ann');
  await rejects(w, w.s.enter(a, 'S1'), /not open/);
  await w.at('2027-03-02T09:00'); // opening instant
  await w.s.enter(a, 'S1');
  const b = await w.person('Bob');
  await w.at('2027-03-03T09:00'); // closing instant
  await rejects(w, w.s.enter(b, 'S1'), /not open/);
});

// ---------------------------------------------------------------- §14 access
test('R14 access follows roles', async () => {
  const w = await world();
  await w.event('S1'); await w.event('C1', { fields: { format: 'Competition' } });
  await w.open();
  const a = await w.person('Ann');
  const t = await w.s.createTeam(a, 'C1', { name: 'A' });
  const b = await w.person('Bob');
  await rejects(w, w.s.teamDetails(b, t.id), /not found/);
  await rejects(w, w.s.myTeams(w.one), /not authorized/);
  await rejects(w, w.s.registrations(w.admin), /not authorized/);
  await rejects(w, w.s.notices(w.two), /not authorized/);
  await rejects(w, w.s.myInvitations(null), /sign in/);
  assert.equal(await w.s.unreadCount(w.one), 0);
  const inv = await w.s.invite(a, t.id, { email: b.email });
  assert.equal((await w.s.myInvitations(b)).received.length, 1);
  assert.equal((await w.s.myInvitations(a)).received.length, 0);
  await rejects(w, w.s.acceptInvitation(a, inv.id), /Only the invited/);
});
