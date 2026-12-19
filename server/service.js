'use strict';
// Business operations. Every permission and rule check happens here, on the server.
const R = require('./rules');
const auth = require('./auth');
const { createRegistry } = require('./registry');

const SESSION_MS = 7 * 24 * 60 * 60 * 1000;
const ROLES = ['admin', 'organizer', 'judge', 'participant'];

function createService(store, { profileId = 'P24' } = {}) {
  // Rule-checking writes run one at a time so two concurrent requests cannot both
  // pass a check. This assumes ONE server instance (see README).
  let queue = Promise.resolve();
  const serial = (fn) => {
    const run = queue.then(() => (store.withLock ? store.withLock(fn) : fn()));
    queue = run.catch(() => {});
    return run;
  };

  const need = (user, ...roles) => {
    if (!user) R.reject('Please sign in to continue.', 401);
    if (roles.length && !roles.includes(user.role)) R.reject('You are not authorized to perform this action.', 403);
  };

  const reg = createRegistry(store, { need });

  const publicUser = (u) => ({
    id: u.id, name: u.name, email: u.email, role: u.role,
    university: u.university || '', division: u.division || '',
  });

  async function festival() {
    const f = await store.getFestival();
    if (!f) R.reject('The festival has not been configured yet.', 409);
    return f;
  }

  async function view(event, clock) {
    const owner = await store.findUserById(event.ownerId);
    const { ownerId, ...rest } = event;
    return { ...rest, state: R.stateOf(event, clock), organizer: owner ? owner.name : 'Unknown' };
  }

  async function createAccount(input, role) {
    const user = {
      name: R.text(input.name, 'Name'),
      email: R.text(input.email, 'Email').toLowerCase(),
      role,
    };
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(user.email)) R.reject('Email must be a valid email address.');
    if (typeof input.password !== 'string' || input.password.length < 8) {
      R.reject('Password must be at least 8 characters.');
    }
    if (role === 'participant') {
      user.university = R.text(input.university, 'University');
      if (!R.DIVISIONS.includes(input.division)) R.reject('Academic division must be A, B or C.');
      user.division = input.division;
    }
    if (await store.findUserByEmail(user.email)) R.reject('An account with this email already exists.', 409);
    user.passwordHash = await auth.hashPassword(input.password);
    return store.createUser(user);
  }

  async function startSession(user) {
    const token = auth.newToken();
    await store.createSession({
      tokenHash: auth.tokenHash(token), userId: user.id, expiresAt: new Date(Date.now() + SESSION_MS),
    });
    return { token, user: publicUser(user) };
  }

  async function ownedEvent(user, code) {
    need(user, 'organizer');
    const event = await store.findEvent(String(code));
    if (!event || event.ownerId !== user.id) R.reject('Event not found among your events.', 404);
    return event;
  }

  return {
    publicUser,

    // ---- accounts ----
    register: async (input) => startSession(await createAccount(input, 'participant')),

    async signIn({ email, password } = {}) {
      const user = await store.findUserByEmail(String(email ?? '').trim().toLowerCase());
      if (!user || !(await auth.verifyPassword(String(password ?? ''), user.passwordHash))) {
        R.reject('Incorrect email or password.', 401);
      }
      return startSession(user);
    },

    async userForToken(token) {
      if (!token) return null;
      const session = await store.findSession(auth.tokenHash(token));
      if (!session || session.expiresAt < new Date()) return null;
      return store.findUserById(session.userId);
    },

    async signOut(token) {
      if (token) await store.deleteSession(auth.tokenHash(token));
    },

    async updateProfile(user, input) {
      need(user, 'participant');
      const extra = Object.keys(input).filter((k) => !['name', 'university'].includes(k));
      if (extra.length) R.reject(`Only name and university can be changed (not ${extra.join(', ')}).`, 403);
      return publicUser(await store.updateUser(user.id, {
        name: R.text(input.name, 'Name'), university: R.text(input.university, 'University'),
      }));
    },

    // ---- public pages ----
    async home() {
      const f = await store.getFestival();
      if (!f) return { configured: false, profileId };
      const events = await store.listEvents();
      return {
        configured: true,
        profileId,
        title: f.title,
        dates: R.festivalDates(f.firstDate),
        clock: f.clock,
        totalPublished: events.filter((e) => e.published).length,
        deadlines: R.nextDeadlines(events, f.clock).map((e) => ({ code: e.code, title: e.title, closesAt: e.closesAt })),
      };
    },

    async catalog(query) {
      const f = await store.getFestival();
      if (!f) return { clock: null, total: 0, page: 1, pages: 1, items: [] };
      const result = R.catalog(await store.listEvents(), f.clock, query);
      return { clock: f.clock, ...result, items: result.items.map(({ ownerId, ...e }) => e) };
    },

    async eventDetails(user, code) {
      const f = await festival();
      const event = await store.findEvent(String(code));
      const allowed = event && (event.published
        || (user && (user.role === 'admin' || user.id === event.ownerId)));
      if (!allowed) R.reject('Event not found, or you are not authorized to view it.', 404);
      return { clock: f.clock, event: await view(event, f.clock), ...(await reg.eventRegistration(user, event)) };
    },

    // ---- participant ----
    async participantDashboard(user) {
      need(user, 'participant');
      const f = await festival();
      const open = (await store.listEvents())
        .filter((e) => R.stateOf(e, f.clock) === 'Open')
        .sort(R.byClosingThenCode);
      const { allowance } = await reg.participantRegistrations(user);
      return {
        clock: f.clock, user: publicUser(user), allowance, unread: await reg.unreadCount(user),
        openEvents: await Promise.all(open.map((e) => view(e, f.clock))),
      };
    },

    // ---- organizer ----
    async organizerDashboard(user) {
      need(user, 'organizer');
      const f = await festival();
      const owned = (await store.listEvents()).filter((e) => e.ownerId === user.id);
      return { clock: f.clock, counts: R.stateCounts(owned, f.clock) };
    },

    async ownedEvents(user, search) {
      need(user, 'organizer');
      const f = await festival();
      const q = String(search ?? '').trim().toLowerCase();
      const items = (await store.listEvents())
        .filter((e) => e.ownerId === user.id
          && (e.title.toLowerCase().includes(q) || e.code.toLowerCase().includes(q)))
        .sort((a, b) => (a.code < b.code ? -1 : 1));
      return { clock: f.clock, firstDate: f.firstDate, items: await Promise.all(items.map((e) => view(e, f.clock))) };
    },

    createEvent: (user, input) => serial(async () => {
      need(user, 'organizer');
      const f = await festival();
      const code = R.eventCode(input.code);
      const fields = R.eventFields(input, f.firstDate);
      if (await store.findEvent(code)) R.reject(`Code ${code} is already in use.`, 409);
      const event = await store.createEvent({ code, ...fields, ownerId: user.id, published: false });
      return view(event, f.clock);
    }),

    updateEvent: (user, code, input) => serial(async () => {
      const event = await ownedEvent(user, code);
      const f = await festival();
      if (input.code !== undefined && input.code !== event.code) R.reject('Code cannot be changed.');

      let changes;
      if (event.published && f.clock >= event.opensAt) {
        const locked = ['format', 'capacity', 'fee', 'opensAt', 'closesAt']
          .filter((k) => input[k] !== undefined && String(input[k]) !== String(event[k]));
        if (locked.length) R.reject('This event has opened: only Title and Description can be edited.', 409);
        changes = {
          title: R.text(input.title ?? event.title, 'Title'),
          description: R.text(input.description ?? event.description, 'Description'),
        };
      } else {
        changes = R.eventFields({ ...event, ...input }, f.firstDate);
        if (event.published) {
          if (!(f.clock < changes.opensAt)) {
            R.reject('A published event must keep an opening time later than the festival clock.', 409);
          }
          R.checkPublicationLimit({ ...event, ...changes }, await store.listEvents());
        }
      }
      return view(await store.updateEvent(event.code, changes), f.clock);
    }),

    publish: (user, code) => serial(async () => {
      const event = await ownedEvent(user, code);
      const f = await festival();
      if (event.published) R.reject('This event is already published.', 409);
      if (!(f.clock < event.opensAt)) {
        R.reject('Publication is permitted only before the opening time. Reschedule the draft first.', 409);
      }
      R.checkWindow(event, f.firstDate);
      R.checkPublicationLimit({ ...event, published: true }, await store.listEvents());
      // Lock first: a failure between the two writes must never leave a published event with movable dates.
      if (!f.datesLocked) await store.saveFestival({ ...f, datesLocked: true });
      return view(await store.updateEvent(event.code, { published: true }), f.clock);
    }),

    unpublish: (user, code) => serial(async () => {
      const event = await ownedEvent(user, code);
      const f = await festival();
      if (!event.published) R.reject('This event is not published.', 409);
      if (!(f.clock < event.opensAt)) R.reject('Unpublication is permitted only before the opening time.', 409);
      return view(await store.updateEvent(event.code, { published: false }), f.clock);
    }),

    // ---- administrator ----
    async adminDashboard(user) {
      need(user, 'admin');
      const f = await store.getFestival();
      const users = await store.listUsers();
      const events = await store.listEvents();
      const roles = Object.fromEntries(ROLES.map((r) => [r, users.filter((u) => u.role === r).length]));
      const drafts = f ? await Promise.all(events.filter((e) => !e.published).map((e) => view(e, f.clock))) : [];
      return { festival: f, roles, events: R.stateCounts(events, f ? f.clock : ''), drafts };
    },

    saveFestival: (user, input) => serial(async () => {
      need(user, 'admin');
      const current = await store.getFestival();
      const title = R.text(input.title, 'Festival title');
      if (!R.isDate(input.firstDate)) R.reject('First date must be a valid date.');
      if (!current) {
        const clock = R.dateTime(input.clock, 'Initial festival clock');
        return store.saveFestival({ title, firstDate: input.firstDate, clock, datesLocked: false });
      }
      if (input.clock !== undefined && input.clock !== current.clock) {
        R.reject('The festival clock can only be moved with Advance Clock.');
      }
      if (input.firstDate !== current.firstDate) {
        if (current.datesLocked) R.reject('Festival dates are permanently locked after the first publication.', 409);
        const broken = (await store.listEvents()).filter((e) => !(e.closesAt < `${input.firstDate}T00:00`));
        if (broken.length) {
          R.reject(`This first date would invalidate existing events: ${broken.map((e) => e.code).join(', ')}.`, 409);
        }
      }
      return store.saveFestival({ ...current, title, firstDate: input.firstDate });
    }),

    advanceClock: (user, input) => serial(async () => {
      need(user, 'admin');
      const f = await festival();
      const clock = R.dateTime(input.clock, 'New festival clock');
      if (!(clock > f.clock)) R.reject('The new clock must be later than the current festival clock.', 409);
      const saved = await store.saveFestival({ ...f, clock });
      await reg.applyClosings(); // every closing time crossed by this advance takes effect
      return saved;
    }),

    async listUsers(user, { search = '', role = '' } = {}) {
      need(user, 'admin');
      const q = String(search).trim().toLowerCase();
      return (await store.listUsers())
        .filter((u) => (u.name.toLowerCase().includes(q) || u.email.includes(q)) && (!role || u.role === role))
        .sort((a, b) => a.email.localeCompare(b.email))
        .map(publicUser);
    },

    async createStaff(user, input) {
      need(user, 'admin');
      if (!['organizer', 'judge'].includes(input.role)) R.reject('Role must be organizer or judge.');
      return publicUser(await createAccount(input, input.role));
    },

    // ---- registration (Task 2) ----
    unreadCount: reg.unreadCount,
    registrations: reg.participantRegistrations,
    myTeams: reg.myTeams,
    teamDetails: reg.teamDetails,
    myInvitations: reg.myInvitations,
    organizerRegistrations: reg.organizerRegistrations,
    notices: reg.notices,
    markRead: (user, id) => serial(() => reg.markRead(user, id)),
    markAllRead: (user) => serial(() => reg.markAllRead(user)),
    enter: (user, code, body) => serial(() => reg.enter(user, code, body)),
    withdraw: (user, id, body) => serial(() => reg.withdraw(user, id, body)),
    createTeam: (user, code, body) => serial(() => reg.createTeam(user, code, body)),
    invite: (user, teamId, body) => serial(() => reg.invite(user, teamId, body)),
    revoke: (user, id) => serial(() => reg.revoke(user, id)),
    acceptInvitation: (user, id) => serial(() => reg.respond(user, id, true)),
    declineInvitation: (user, id) => serial(() => reg.respond(user, id, false)),
    leaveTeam: (user, teamId) => serial(() => reg.leave(user, teamId)),
    transferCaptain: (user, teamId, body) => serial(() => reg.transfer(user, teamId, body)),

    // Used only by the seed script.
    createAccount,
  };
}

module.exports = { createService };
