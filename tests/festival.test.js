'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const R = require('../server/rules');
const { createService } = require('../server/service');
const { seed, DEMO_CLOCK } = require('../server/demoData');
const { memoryStore } = require('./memoryStore');

const ENV = {
  ADMIN_EMAIL: 'admin@test.pk', ADMIN_PASSWORD: 'password-a',
  ORG1_EMAIL: 'one@test.pk', ORG1_PASSWORD: 'password-1',
  ORG2_EMAIL: 'two@test.pk', ORG2_PASSWORD: 'password-2',
};

async function world() {
  const store = memoryStore();
  const s = createService(store);
  await seed(s, store, ENV);
  const user = (email) => store.findUserByEmail(email);
  return { store, s, admin: await user('admin@test.pk'), one: await user('one@test.pk'), two: await user('two@test.pk') };
}

const draft = (code, over = {}) => ({
  code, title: code, description: 'd', format: 'Workshop', capacity: 10, fee: 700,
  opensAt: '2027-03-02T09:00', closesAt: '2027-03-03T09:00', ...over,
});

test('demo data: eight published, all three states, both formats', async () => {
  const { s } = await world();
  const home = await s.home();
  assert.equal(home.totalPublished, 8);
  assert.equal(home.clock, DEMO_CLOCK);
  assert.deepEqual(home.dates, ['2027-03-10', '2027-03-11', '2027-03-12']);
  assert.deepEqual(home.deadlines.map((e) => e.code), ['API201', 'CTF200', 'DB220']);
  const all = [...(await s.catalog({})).items, ...(await s.catalog({ page: 2 })).items];
  assert.deepEqual(new Set(all.map((e) => e.state)), new Set(['Closed', 'Upcoming', 'Open']));
  assert.deepEqual(new Set(all.map((e) => e.format)), new Set(R.FORMATS));
  assert.deepEqual(all.map((e) => e.code),
    ['WEB101', 'UIX110', 'CODE300', 'ML310', 'HACK400', 'API201', 'CTF200', 'DB220']);
});

test('catalog: trimmed search, combined filters, sorts, ties, paging', async () => {
  const { s } = await world();
  assert.deepEqual((await s.catalog({ search: '  LAB ' })).items.map((e) => e.code), ['ML310']);
  assert.deepEqual((await s.catalog({ format: 'Competition', state: 'Open' })).items.map((e) => e.code), ['CTF200']);
  assert.deepEqual((await s.catalog({ sort: 'fee_asc' })).items.map((e) => e.code),
    ['UIX110', 'CODE300', 'WEB101', 'API201', 'DB220', 'CTF200']);
  assert.deepEqual((await s.catalog({ sort: 'fee_desc' })).items.map((e) => e.code),
    ['HACK400', 'ML310', 'CTF200', 'API201', 'DB220', 'CODE300']);
  const second = await s.catalog({ page: 2 });
  assert.equal(second.total, 8);
  assert.equal(second.items.length, 2);
  assert.equal((await s.catalog({ search: 'zzz' })).total, 0);
  const tie = ['B2', 'A10', 'A2'].map((code) => ({ ...draft(code), published: true }));
  assert.deepEqual(R.catalog(tie, DEMO_CLOCK, { sort: 'closes_desc' }).items.map((e) => e.code), ['A10', 'A2', 'B2']);
});

test('state boundaries', () => {
  const e = { published: true, opensAt: '2027-03-02T09:00', closesAt: '2027-03-03T09:00' };
  assert.equal(R.stateOf(e, '2027-03-02T08:59'), 'Upcoming');
  assert.equal(R.stateOf(e, '2027-03-02T09:00'), 'Open');
  assert.equal(R.stateOf(e, '2027-03-03T08:59'), 'Open');
  assert.equal(R.stateOf(e, '2027-03-03T09:00'), 'Closed');
});

test('workshop limit: third overlap rejected, touching and competitions allowed', async () => {
  const { s, one, two, store } = await world();
  for (const [owner, code] of [[one, 'W1'], [two, 'W2']]) {
    await s.createEvent(owner, draft(code));
    await s.publish(owner, code);
  }
  await s.createEvent(one, draft('W3'));
  const before = await store.listEvents();
  await assert.rejects(s.publish(one, 'W3'), /Publication limit/);
  assert.deepEqual(await store.listEvents(), before);

  await s.updateEvent(one, 'W3', { opensAt: '2027-03-03T09:00', closesAt: '2027-03-04T09:00' });
  await s.publish(one, 'W3'); // meets exactly at a closing time
  await assert.rejects(s.updateEvent(one, 'W3', { opensAt: '2027-03-03T08:59' }), /Publication limit/);
  assert.equal((await store.findEvent('W3')).opensAt, '2027-03-03T09:00');

  await s.createEvent(one, draft('C1', { format: 'Competition' }));
  await s.publish(one, 'C1');
  await s.createEvent(one, draft('W4'));
  await s.unpublish(two, 'W2'); // releases its place immediately
  await s.publish(one, 'W4');
});

test('concurrent publications cannot both take the last place', async () => {
  const { s, one } = await world();
  for (const code of ['X1', 'X2', 'X3']) await s.createEvent(one, draft(code));
  await s.publish(one, 'X1');
  const results = await Promise.allSettled([s.publish(one, 'X2'), s.publish(one, 'X3')]);
  assert.deepEqual(results.map((r) => r.status), ['fulfilled', 'rejected']);
});

test('event field validation and unique immutable code', async () => {
  const { s, one } = await world();
  const bad = [
    { code: 'ab1' }, { code: 'A-1' }, { code: 'WEB101' }, { title: '  ' }, { capacity: 0 }, { capacity: 31 },
    { capacity: 1.5 }, { fee: -1 }, { fee: 5501 }, { fee: '' }, { format: 'Talk' },
    { opensAt: '2027-03-03T09:00' }, { closesAt: '2027-03-10T00:00' }, { opensAt: '2027-02-30T09:00' },
  ];
  for (const over of bad) await assert.rejects(s.createEvent(one, draft('NEW1', over)), R.Rejected, JSON.stringify(over));
  await s.createEvent(one, draft('NEW1', { closesAt: '2027-03-09T23:59', capacity: 30, fee: 5500 }));
  await assert.rejects(s.updateEvent(one, 'NEW1', { code: 'NEW2' }), /cannot be changed/);
});

test('ownership, drafts and after-opening edits', async () => {
  const { s, admin, one, two } = await world();
  await s.createEvent(one, draft('D1'));
  await assert.rejects(s.eventDetails(null, 'D1'), /not authorized/);
  await assert.rejects(s.eventDetails(two, 'D1'), /not authorized/);
  assert.equal((await s.eventDetails(admin, 'D1')).event.state, 'Draft');
  await assert.rejects(s.publish(two, 'D1'), /not found/);
  await assert.rejects(s.publish(admin, 'D1'), /not authorized/);
  await assert.rejects(s.updateEvent(one, 'API201', { fee: 1 }), /only Title and Description/);
  await s.updateEvent(one, 'API201', { title: 'New title', fee: 1500 });
  await assert.rejects(s.unpublish(one, 'API201'), /only before/);
  await s.advanceClock(admin, { clock: '2027-03-02T09:00' });
  await assert.rejects(s.publish(one, 'D1'), /only before/);
  await s.updateEvent(one, 'D1', { opensAt: '2027-03-05T09:00', closesAt: '2027-03-06T09:00' });
  await s.publish(one, 'D1');
});

test('calendar, clock and date lock', async () => {
  const store = memoryStore();
  const s = createService(store);
  const admin = { id: 'a', role: 'admin' };
  const org = await s.createAccount({ name: 'O', email: 'o@x.pk', password: 'password1' }, 'organizer');
  const setup = { title: 'F', firstDate: '2027-03-10', clock: '2027-01-01T09:00' };
  await s.saveFestival(admin, setup);
  await assert.rejects(s.advanceClock(admin, { clock: setup.clock }), /later/);
  await assert.rejects(s.saveFestival(admin, { ...setup, clock: '2028-01-01T00:00' }), /Advance Clock/);
  await s.createEvent(org, draft('A1'));
  await assert.rejects(s.saveFestival(admin, { title: 'F', firstDate: '2027-03-02' }), /invalidate/);
  await s.saveFestival(admin, { title: 'F', firstDate: '2027-03-11' });
  await s.publish(org, 'A1');
  await s.unpublish(org, 'A1');
  await assert.rejects(s.saveFestival(admin, { title: 'F', firstDate: '2027-03-12' }), /locked/);
  await s.saveFestival(admin, { title: 'Renamed', firstDate: '2027-03-11' });
});

test('accounts, roles and sign out', async () => {
  const { s, admin, one } = await world();
  const reg = { name: 'P', email: ' P@Uni.PK ', password: 'password1', university: 'U', division: 'B', role: 'admin' };
  const { token, user } = await s.register(reg);
  assert.equal(user.role, 'participant');
  assert.equal(user.email, 'p@uni.pk');
  await assert.rejects(s.register({ ...reg, email: 'p@uni.pk' }), /already exists/);
  await assert.rejects(s.register({ ...reg, email: 'ONE@test.pk' }), /already exists/);
  await assert.rejects(s.register({ ...reg, email: 'q@uni.pk', division: 'D' }), /A, B or C/);
  const me = await s.userForToken(token);
  await assert.rejects(s.updateProfile(me, { name: 'N', university: 'U', email: 'z@z.pk' }), /Only name/);
  await assert.rejects(s.adminDashboard(me), /not authorized/);
  await assert.rejects(s.createEvent(me, draft('Z1')), /not authorized/);
  await assert.rejects(s.createStaff(one, { ...reg, role: 'judge' }), /not authorized/);
  await assert.rejects(s.createStaff(admin, { ...reg, email: 'j@x.pk', role: 'admin' }), /organizer or judge/);
  await s.createStaff(admin, { name: 'J', email: 'j@x.pk', password: 'password1', role: 'judge' });
  const judge = await s.userForToken((await s.signIn({ email: 'J@X.PK', password: 'password1' })).token);
  await assert.rejects(s.organizerDashboard(judge), /not authorized/);
  await assert.rejects(s.listUsers(judge), /not authorized/);
  assert.equal((await s.listUsers(admin, { search: 'j@x', role: 'judge' })).length, 1);
  await s.signOut(token);
  assert.equal(await s.userForToken(token), null);
});
