'use strict';
// End-to-end through Express: routes, roles, direct links and refresh behaviour.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createService } = require('../server/service');
const { createApp } = require('../server/app');
const { seed } = require('../server/demoData');
const { memoryStore } = require('./memoryStore');

const ENV = {
  ADMIN_EMAIL: 'admin@test.pk', ADMIN_PASSWORD: 'password-a',
  ORG1_EMAIL: 'one@test.pk', ORG1_PASSWORD: 'password-1',
  ORG2_EMAIL: 'two@test.pk', ORG2_PASSWORD: 'password-2',
};

async function boot() {
  const store = memoryStore();
  const service = createService(store);
  await seed(service, store, ENV);
  const server = createApp(service).listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (path, { method = 'GET', body, token } = {}) => {
    const r = await fetch(base + path, {
      method, headers: { ...(body && { 'Content-Type': 'application/json' }), ...(token && { Authorization: `Bearer ${token}` }) },
      body: body && JSON.stringify(body),
    });
    return { status: r.status, body: await r.json().catch(() => ({})), headers: r.headers };
  };
  const login = async (email, password) => (await call('/api/auth/signin', { method: 'POST', body: { email, password } })).body.token;
  const reg = async (name, division = 'A') => (await call('/api/auth/register', {
    method: 'POST', body: { name, email: `${name.toLowerCase()}@uni.pk`, password: 'password1', university: 'U', division },
  })).body.token;
  return { base, call, login, reg, close: () => server.close() };
}

test('every view has a direct link; unknown API paths are 404 JSON', async () => {
  const h = await boot();
  const paths = ['/', '/events', '/events/API201', '/signin', '/register', '/dashboard', '/teams', '/teams/abc', '/invitations',
    '/notices', '/profile', '/organizer', '/organizer/events', '/organizer/events/API201/registrations', '/admin', '/admin/users'];
  for (const p of paths) {
    const r = await fetch(h.base + p);
    assert.equal(r.status, 200, p);
    assert.match(await r.text(), /<div id="root">/, p);
  }
  assert.equal((await h.call('/api/nothing')).status, 404);
  h.close();
});

test('registration flow over HTTP with role checks and no-store responses', async () => {
  const h = await boot();
  const ann = await h.reg('Ann'); const bob = await h.reg('Bob'); const cy = await h.reg('Cy');
  const org = await h.login('one@test.pk', 'password-1');
  const org2 = await h.login('two@test.pk', 'password-2');
  const admin = await h.login('admin@test.pk', 'password-a');

  assert.equal((await h.call('/api/events/API201/entries', { method: 'POST', body: {} })).status, 401);
  assert.equal((await h.call('/api/events/API201/entries', { method: 'POST', body: {}, token: org })).status, 403);
  const e = await h.call('/api/events/API201/entries', { method: 'POST', body: {}, token: ann });
  assert.equal(e.status, 200); assert.equal(e.body.status, 'confirmed');
  assert.equal(e.headers.get('cache-control'), 'no-store');
  assert.equal((await h.call('/api/events/API201/entries', { method: 'POST', body: {}, token: ann })).status, 409);

  const d = await h.call('/api/events/API201', { token: ann });
  assert.equal(d.body.registration.occupied, 1);
  assert.equal(d.body.mine.status, 'Confirmed');
  assert.equal((await h.call('/api/events/API201')).body.mine, null);

  assert.equal((await h.call('/api/me', { token: ann })).body.unread, 1);
  const n = (await h.call('/api/me/notices', { token: ann })).body;
  assert.equal(n.items.length, 1);
  assert.equal((await h.call(`/api/me/notices/${n.items[0].id}/read`, { method: 'POST', token: bob })).status, 404);
  await h.call(`/api/me/notices/${n.items[0].id}/read`, { method: 'POST', token: ann });
  assert.equal((await h.call('/api/me', { token: ann })).body.unread, 0);

  // team flow: CTF200 belongs to organizer two
  const team = (await h.call('/api/events/CTF200/teams', { method: 'POST', body: { name: 'Red' }, token: ann })).body;
  const inv = (await h.call(`/api/teams/${team.id}/invitations`, { method: 'POST', body: { email: 'bob@uni.pk' }, token: ann })).body;
  assert.equal((await h.call(`/api/invitations/${inv.id}/accept`, { method: 'POST', token: cy })).status, 403);
  assert.equal((await h.call(`/api/invitations/${inv.id}/accept`, { method: 'POST', token: bob })).status, 200);
  assert.equal((await h.call(`/api/teams/${team.id}`, { token: cy })).status, 404);
  assert.equal((await h.call(`/api/teams/${team.id}`, { token: bob })).body.team.members.length, 2);

  // organizers see only their own events
  assert.equal((await h.call('/api/organizer/events/CTF200/registrations', { token: org })).status, 404);
  const own = await h.call('/api/organizer/events/CTF200/registrations', { token: org2 });
  assert.equal(own.status, 200); assert.equal(own.body.capacity, 20);
  assert.equal((await h.call('/api/organizer/events/CTF200/registrations', { token: admin })).status, 403);
  assert.equal((await h.call('/api/organizer/events/CTF200/registrations', { token: ann })).status, 403);

  // owner withdraw needs a reason; clock advance closes events
  const entry = (await h.call('/api/me/registrations', { token: ann })).body.entries[0];
  assert.equal((await h.call(`/api/entries/${entry.id}/withdraw`, { method: 'POST', body: {}, token: org })).status, 400);
  assert.equal((await h.call(`/api/entries/${entry.id}/withdraw`, { method: 'POST', body: { reason: 'Moved' }, token: org })).status, 200);
  assert.equal((await h.call('/api/admin/clock', { method: 'POST', body: { clock: '2027-03-09T12:00' }, token: admin })).status, 200);
  assert.equal((await h.call('/api/events/API201/entries', { method: 'POST', body: {}, token: bob })).status, 409);
  h.close();
});
