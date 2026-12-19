'use strict';
const path = require('node:path');
const express = require('express');
const { Rejected } = require('./rules');

function createApp(service) {
  const app = express();
  app.use(express.json({ limit: '50kb' }));

  const api = express.Router();
  const tokenOf = (req) => (req.headers.authorization || '').replace(/^Bearer /, '');
  const route = (method, url, handler) => api[method](url, async (req, res, next) => {
    try {
      const user = await service.userForToken(tokenOf(req));
      res.set('Cache-Control', 'no-store');
      res.json(await handler({ user, body: req.body || {}, query: req.query, params: req.params, req }));
    } catch (error) {
      next(error);
    }
  });

  route('post', '/auth/register', ({ body }) => service.register(body));
  route('post', '/auth/signin', ({ body }) => service.signIn(body));
  route('post', '/auth/signout', async ({ req }) => { await service.signOut(tokenOf(req)); return { ok: true }; });
  route('get', '/me', async ({ user }) => ({
    user: user ? service.publicUser(user) : null, unread: await service.unreadCount(user),
  }));
  route('patch', '/me', ({ user, body }) => service.updateProfile(user, body));

  route('get', '/home', () => service.home());
  route('get', '/events', ({ query }) => service.catalog(query));
  route('get', '/events/:code', ({ user, params }) => service.eventDetails(user, params.code));

  // registration: participants
  route('post', '/events/:code/entries', ({ user, params, body }) => service.enter(user, params.code, body));
  route('post', '/events/:code/teams', ({ user, params, body }) => service.createTeam(user, params.code, body));
  route('post', '/entries/:id/withdraw', ({ user, params, body }) => service.withdraw(user, params.id, body));
  route('get', '/me/registrations', ({ user }) => service.registrations(user));
  route('get', '/me/teams', ({ user }) => service.myTeams(user));
  route('get', '/me/invitations', ({ user }) => service.myInvitations(user));
  route('get', '/me/notices', ({ user }) => service.notices(user));
  route('post', '/me/notices/read-all', ({ user }) => service.markAllRead(user));
  route('post', '/me/notices/:id/read', ({ user, params }) => service.markRead(user, params.id));
  route('get', '/teams/:id', ({ user, params }) => service.teamDetails(user, params.id));
  route('post', '/teams/:id/invitations', ({ user, params, body }) => service.invite(user, params.id, body));
  route('post', '/teams/:id/leave', ({ user, params }) => service.leaveTeam(user, params.id));
  route('post', '/teams/:id/captain', ({ user, params, body }) => service.transferCaptain(user, params.id, body));
  route('post', '/invitations/:id/revoke', ({ user, params }) => service.revoke(user, params.id));
  route('post', '/invitations/:id/accept', ({ user, params }) => service.acceptInvitation(user, params.id));
  route('post', '/invitations/:id/decline', ({ user, params }) => service.declineInvitation(user, params.id));

  route('get', '/participant/dashboard', ({ user }) => service.participantDashboard(user));

  route('get', '/organizer/dashboard', ({ user }) => service.organizerDashboard(user));
  route('get', '/organizer/events', ({ user, query }) => service.ownedEvents(user, query.search));
  route('get', '/organizer/events/:code/registrations', ({ user, params }) => service.organizerRegistrations(user, params.code));
  route('post', '/organizer/events', ({ user, body }) => service.createEvent(user, body));
  route('patch', '/organizer/events/:code', ({ user, params, body }) => service.updateEvent(user, params.code, body));
  route('post', '/organizer/events/:code/publish', ({ user, params }) => service.publish(user, params.code));
  route('post', '/organizer/events/:code/unpublish', ({ user, params }) => service.unpublish(user, params.code));

  route('get', '/admin/dashboard', ({ user }) => service.adminDashboard(user));
  route('patch', '/admin/festival', ({ user, body }) => service.saveFestival(user, body));
  route('post', '/admin/clock', ({ user, body }) => service.advanceClock(user, body));
  route('get', '/admin/users', ({ user, query }) => service.listUsers(user, query));
  route('post', '/admin/users', ({ user, body }) => service.createStaff(user, body));

  api.use((req, res) => res.status(404).json({ error: 'Not found.' }));
  app.use('/api', api);

  const dist = path.join(__dirname, '..', 'client', 'dist');
  app.use(express.static(dist));
  // Every other GET returns the SPA so each view can be opened directly and refreshed.
  app.use((req, res, next) => (req.method === 'GET' ? res.sendFile(path.join(dist, 'index.html')) : next()));

  // eslint-disable-next-line no-unused-vars
  app.use((error, req, res, next) => {
    if (error instanceof Rejected) return res.status(error.status).json({ error: error.message });
    if (error.code === 11000) return res.status(409).json({ error: 'That email or code is already in use.' });
    if (error.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid request body.' });
    console.error(error);
    return res.status(500).json({ error: 'Something went wrong. Nothing was changed; please try again.' });
  });
  return app;
}

module.exports = { createApp };
