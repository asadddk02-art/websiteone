'use strict';
// Registration engine (Task 2): entries, waiting lists, teams, invitations, notices and closing times.
//
// Every operation loads a snapshot into a Unit, validates FIRST (rejections throw before anything is
// changed), then mutates the snapshot and finally writes the recorded changes. A rejected or repeated
// action therefore leaves every record untouched and creates no notice. Callers run these operations
// one at a time (service.js `serial`), so simultaneous requests are decided in a single order.
const crypto = require('node:crypto');
const R = require('./rules');

const LIMIT = 5; // confirmed entries per participant across the festival
const TEAM_MIN = 3;
const TEAM_MAX = 5;
const DIVISION_RANK = { C: 3, B: 2, A: 1 };

const isActive = (e) => e.status === 'confirmed' || e.status === 'waiting';
const sameSet = (a, b) => a.length === b.length && new Set(a).size === a.length && a.every((x) => b.includes(x));
const label = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const quoted = (s) => `“${s}”`;

class Unit {
  constructor(store, clock, events, users, teams, invitations, entries) {
    Object.assign(this, { store, clock, teams, invitations, entries, writes: [] });
    this.events = new Map(events.map((e) => [e.code, e]));
    this.users = new Map(users.map((u) => [u.id, u]));
  }

  // ---- lookups ----
  name(id) { return this.users.get(id)?.name ?? 'Unknown'; }
  stateOf(ev) { return R.stateOf(ev, this.clock); }

  event(code) {
    const ev = this.events.get(String(code));
    if (!ev || !ev.published) R.reject('Event not found.', 404);
    return ev;
  }

  openEvent(code) {
    const ev = this.event(code);
    if (this.stateOf(ev) !== 'Open') R.reject(`Registration for ${ev.code} is not open.`, 409);
    return ev;
  }

  team(id) {
    const t = this.teams.find((x) => x.id === String(id));
    if (!t) R.reject('Team not found.', 404);
    return t;
  }

  teamOf(userId, code) { return this.teams.find((t) => t.eventCode === code && t.memberIds.includes(userId)); }

  confirmedCount(userId) {
    return this.entries.filter((e) => e.status === 'confirmed' && e.memberIds.includes(userId)).length;
  }

  occupied(code) { return this.entries.filter((e) => e.eventCode === code && e.status === 'confirmed').length; }

  blockers(entry) { return entry.memberIds.filter((id) => this.confirmedCount(id) >= LIMIT); }

  /** Waiting entries of an event in claim order: division C, then B, then A; then earlier request first. */
  waiting(code) {
    return this.entries.filter((e) => e.eventCode === code && e.status === 'waiting')
      .sort((a, b) => DIVISION_RANK[b.division] - DIVISION_RANK[a.division] || a.seq - b.seq);
  }

  activeEntryOfTeam(teamId) { return this.entries.find((e) => e.teamId === teamId && isActive(e)); }

  // ---- recording changes ----
  add(coll, doc) { this[coll].push(doc); this.writes.push(['insert', coll, doc]); return doc; }

  set(coll, doc, changes) { Object.assign(doc, changes); this.writes.push(['update', coll, doc.id, changes]); }

  /** One dated notice per distinct recipient. */
  note(recipients, ev, action, text, extra = {}, at = this.clock) {
    for (const userId of new Set(recipients)) {
      this.writes.push(['insert', 'notices', {
        id: crypto.randomUUID(), userId, at, ts: Date.now(), eventCode: ev.code, eventTitle: ev.title,
        action, text, read: false, ...extra,
      }]);
    }
  }

  async commit() {
    for (const [kind, coll, a, b] of this.writes) {
      if (kind === 'insert') await this.store.col(coll).insert(structuredClone(a));
      else await this.store.col(coll).update(a, structuredClone(b));
    }
    this.writes = [];
  }

  // ---- shared state transitions ----
  expireInvitations(match, outcomeAt = this.clock) {
    for (const inv of this.invitations.filter((i) => i.status === 'outstanding' && match(i))) {
      this.set('invitations', inv, { status: 'expired', resolvedAt: outcomeAt });
    }
  }

  lockTeam(team) {
    this.set('teams', team, { locked: true });
    this.expireInvitations((i) => i.teamId === team.id);
  }

  entryText(entry, ev, what) {
    const who = entry.kind === 'team' ? `Team ${quoted(entry.teamName)} (entry ${entry.id})` : `Your entry ${entry.id}`;
    return `${ev.code} ${ev.title}: ${who} ${what}`;
  }

  notifyEntry(entry, ev, action, what, at = this.clock) {
    this.note(entry.memberIds, ev, action, this.entryText(entry, ev, what),
      { entryId: entry.id, teamId: entry.teamId || null, teamName: entry.teamName || null }, at);
  }

  confirm(entry, action, what) {
    this.set('entries', entry, { status: 'confirmed', confirmedAt: this.clock });
    this.notifyEntry(entry, this.events.get(entry.eventCode), action, what);
  }

  /**
   * Fills vacancies in open events from the waiting lists, never touching existing confirmations.
   * Events with vacancies are served cheapest fee first, then by event code as text. Claims that
   * are blocked by a member's allowance keep their place and are skipped.
   */
  settle() {
    for (;;) {
      const candidates = [...this.events.values()]
        .filter((ev) => ev.published && this.stateOf(ev) === 'Open' && this.occupied(ev.code) < ev.capacity)
        .sort((a, b) => a.fee - b.fee || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0));
      let promoted = false;
      for (const ev of candidates) {
        const claim = this.waiting(ev.code).find((e) => this.blockers(e).length === 0);
        if (claim) {
          this.confirm(claim, 'Promoted', 'moved from the waiting list and is now confirmed.');
          promoted = true;
          break;
        }
      }
      if (!promoted) return;
    }
  }

  /** Applies every closing time that has been reached (idempotent). Confirmations stand. */
  closeEvents() {
    const due = [...this.events.values()].filter((ev) => ev.published && this.clock >= ev.closesAt)
      .sort((a, b) => (a.closesAt < b.closesAt ? -1 : a.closesAt > b.closesAt ? 1 : a.code < b.code ? -1 : 1));
    for (const ev of due) {
      this.expireInvitations((i) => i.eventCode === ev.code, ev.closesAt);
      for (const entry of this.entries.filter((e) => e.eventCode === ev.code && e.status === 'waiting')) {
        this.set('entries', entry, { status: 'expired', expiredAt: ev.closesAt });
        const team = entry.teamId && this.teams.find((t) => t.id === entry.teamId);
        if (team && team.locked) this.set('teams', team, { locked: false });
        this.notifyEntry(entry, ev, 'Waiting list expired',
          'left the waiting list without a place because registration closed.', ev.closesAt);
      }
    }
  }
}

async function open(store) {
  const festival = await store.getFestival();
  if (!festival) R.reject('The festival has not been configured yet.', 409);
  const [events, users, teams, invitations, entries] = await Promise.all([
    store.listEvents(), store.listUsers(),
    store.col('teams').all(), store.col('invitations').all(), store.col('entries').all(),
  ]);
  const unit = new Unit(store, festival.clock, events, users, teams, invitations, entries);
  unit.closeEvents(); // closing times already reached always apply, so views and actions never see stale state
  return unit;
}

function createRegistry(store, { need }) {
  const participant = (user) => need(user, 'participant');

  // ---------------------------------------------------------------- views
  const entryView = (u, e) => {
    const ev = u.events.get(e.eventCode);
    return {
      id: e.id, eventCode: e.eventCode, eventTitle: ev ? ev.title : '', format: ev ? ev.format : '',
      kind: e.kind, teamId: e.teamId || null, teamName: e.teamName || null,
      captain: { id: e.captainId, name: u.name(e.captainId) },
      members: e.memberIds.map((id) => ({ id, name: u.name(id) })),
      division: e.division, submittedAt: e.submittedAt, confirmedAt: e.confirmedAt || null,
      status: e.status, position: e.status === 'waiting' ? u.waiting(e.eventCode).indexOf(e) + 1 : null,
      withdrawnAt: e.withdrawnAt || null, withdrawnBy: e.withdrawnBy ? u.name(e.withdrawnBy) : null,
      reason: e.reason || null, expiredAt: e.expiredAt || null,
    };
  };

  const invitationView = (u, i) => ({
    id: i.id, eventCode: i.eventCode, teamId: i.teamId, teamName: i.teamName,
    sender: { id: i.senderId, name: u.name(i.senderId) },
    recipient: { id: i.recipientId, name: u.name(i.recipientId), email: i.recipientEmail },
    sentAt: i.sentAt, outcome: i.status, resolvedAt: i.resolvedAt || null,
  });

  const teamView = (u, t) => {
    const entry = u.activeEntryOfTeam(t.id);
    const ev = u.events.get(t.eventCode);
    return {
      id: t.id, name: t.name, eventCode: t.eventCode, eventTitle: ev ? ev.title : '',
      eventState: ev ? u.stateOf(ev) : '',
      captain: { id: t.captainId, name: u.name(t.captainId) },
      members: t.memberIds.map((id) => ({ id, name: u.name(id), email: u.users.get(id)?.email || '' })),
      locked: t.locked,
      registration: entry ? label(entry.status) : 'Not entered', entryId: entry ? entry.id : null,
      position: entry && entry.status === 'waiting' ? u.waiting(t.eventCode).indexOf(entry) + 1 : null,
      invitations: u.invitations.filter((i) => i.teamId === t.id && i.status === 'outstanding')
        .map((i) => invitationView(u, i)),
    };
  };

  const allowance = (u, userId) => {
    const used = u.confirmedCount(userId);
    return { limit: LIMIT, used, remaining: Math.max(0, LIMIT - used) };
  };

  /** Public counts for an event, plus the signed-in participant's own standing. */
  async function eventRegistration(user, event) {
    const u = await open(store);
    const ev = u.events.get(event.code);
    const state = u.stateOf(ev);
    const occupied = u.occupied(ev.code);
    const registration = {
      capacity: ev.capacity, occupied, vacancies: Math.max(0, ev.capacity - occupied),
      queue: u.waiting(ev.code).length,
    };
    if (!user || user.role !== 'participant' || !ev.published) return { registration, mine: null };

    const mine = u.entries.filter((e) => e.eventCode === ev.code && e.memberIds.includes(user.id));
    const current = mine.find(isActive);
    const last = [...mine].sort((a, b) => b.seq - a.seq)[0];
    const team = ev.format === 'Competition' ? u.teamOf(user.id, ev.code) : null;
    return {
      registration,
      mine: {
        allowance: allowance(u, user.id),
        status: current ? label(current.status) : 'Not entered',
        lastOutcome: !current && last ? label(last.status) : null,
        position: current && current.status === 'waiting' ? u.waiting(ev.code).indexOf(current) + 1 : null,
        entry: current ? entryView(u, current) : null,
        team: team ? teamView(u, team) : null,
        open: state === 'Open',
      },
    };
  }

  async function participantRegistrations(user) {
    participant(user);
    const u = await open(store);
    const mine = u.entries.filter((e) => e.memberIds.includes(user.id)).sort((a, b) => b.seq - a.seq);
    return { clock: u.clock, userId: user.id, allowance: allowance(u, user.id), entries: mine.map((e) => entryView(u, e)) };
  }

  async function myTeams(user) {
    participant(user);
    const u = await open(store);
    const teams = u.teams.filter((t) => t.memberIds.includes(user.id))
      .sort((a, b) => (a.eventCode < b.eventCode ? -1 : a.eventCode > b.eventCode ? 1 : 0));
    return { clock: u.clock, teams: teams.map((t) => teamView(u, t)) };
  }

  async function teamDetails(user, id) {
    participant(user);
    const u = await open(store);
    const t = u.team(id);
    if (!t.memberIds.includes(user.id)) R.reject('Team not found.', 404);
    return { clock: u.clock, team: teamView(u, t), isCaptain: t.captainId === user.id };
  }

  async function myInvitations(user) {
    participant(user);
    const u = await open(store);
    const view = (i) => ({
      ...invitationView(u, i), canRespond: i.status === 'outstanding',
      canRevoke: i.status === 'outstanding' && u.teams.find((t) => t.id === i.teamId)?.captainId === user.id,
    });
    const by = (a, b) => b.sentAt.localeCompare(a.sentAt);
    return {
      clock: u.clock,
      received: u.invitations.filter((i) => i.recipientId === user.id).map(view).sort(by),
      sent: u.invitations.filter((i) => i.senderId === user.id).map(view).sort(by),
    };
  }

  async function organizerRegistrations(user, code) {
    need(user, 'organizer');
    const u = await open(store);
    const ev = u.events.get(String(code));
    if (!ev || ev.ownerId !== user.id) R.reject('Event not found among your events.', 404);
    const occupied = u.occupied(ev.code);
    const member = (id, entry) => ({
      id, name: u.name(id), email: u.users.get(id)?.email || '',
      confirmed: u.confirmedCount(id), blocking: entry.status === 'waiting' && u.confirmedCount(id) >= LIMIT,
    });
    const rows = u.entries.filter((e) => e.eventCode === ev.code).sort((a, b) => a.seq - b.seq).map((e) => ({
      ...entryView(u, e), members: e.memberIds.map((id) => member(id, e)),
      blockedBy: e.status === 'waiting' ? u.blockers(e).map((id) => u.name(id)) : [],
    }));
    return {
      clock: u.clock, state: u.stateOf(ev),
      event: { code: ev.code, title: ev.title, format: ev.format, fee: ev.fee, published: ev.published },
      capacity: ev.capacity, occupied, vacancies: Math.max(0, ev.capacity - occupied),
      queue: u.waiting(ev.code).length,
      claims: u.waiting(ev.code).map((e) => rows.find((r) => r.id === e.id)),
      entries: rows,
    };
  }

  async function notices(user) {
    participant(user);
    const rows = (await store.col('notices').where({ userId: user.id }))
      .sort((a, b) => b.ts - a.ts || (a.id < b.id ? 1 : -1));
    return { unread: rows.filter((n) => !n.read).length, items: rows };
  }

  async function unreadCount(user) {
    if (!user || user.role !== 'participant') return 0;
    return (await store.col('notices').where({ userId: user.id, read: false })).length;
  }

  // ---------------------------------------------------------------- actions (call inside `serial`)
  async function enter(user, code, body = {}) {
    participant(user);
    const u = await open(store);
    const ev = u.openEvent(code);

    let members; let team = null;
    if (ev.format === 'Workshop') {
      members = [user.id];
    } else {
      team = u.team(body.teamId);
      if (team.eventCode !== ev.code) R.reject('That team belongs to a different competition.', 409);
      if (team.captainId !== user.id) R.reject('Only the team captain may enter the team.', 403);
      if (team.locked) R.reject('This team already has an active entry.', 409);
      const submitted = Array.isArray(body.memberIds) ? body.memberIds.map(String) : [];
      if (!sameSet(submitted, team.memberIds)) {
        R.reject('Submit all accepted members together: the submitted roster does not match the team roster.');
      }
      if (team.memberIds.length < TEAM_MIN || team.memberIds.length > TEAM_MAX) {
        R.reject(`A team needs ${TEAM_MIN} to ${TEAM_MAX} accepted members to enter (it has ${team.memberIds.length}).`);
      }
      members = [...team.memberIds];
    }

    const clash = u.entries.find((e) => e.eventCode === ev.code && isActive(e)
      && e.memberIds.some((id) => members.includes(id)));
    if (clash) {
      const who = members.find((id) => clash.memberIds.includes(id));
      R.reject(`${u.name(who)} already has an active entry (${clash.id}) for ${ev.code}.`, 409);
    }

    const eligibleWaiting = u.waiting(ev.code).some((e) => u.blockers(e).length === 0);
    const placeAvailable = u.occupied(ev.code) < ev.capacity && !eligibleWaiting;
    if (placeAvailable) {
      const blocked = u.blockers({ memberIds: members });
      if (blocked.length) {
        R.reject(`Declined: ${blocked.map((id) => u.name(id)).join(', ')} ${blocked.length === 1 ? 'has' : 'have'} `
          + `already reached the limit of ${LIMIT} confirmed entries.`, 409);
      }
    }

    const seq = Math.max(0, ...u.entries.map((e) => e.seq)) + 1;
    const entry = u.add('entries', {
      id: `ENT-${String(seq).padStart(5, '0')}`, seq, eventCode: ev.code,
      kind: team ? 'team' : 'individual', teamId: team ? team.id : null, teamName: team ? team.name : null,
      captainId: user.id, memberIds: members, division: user.division,
      submittedAt: u.clock, confirmedAt: null, status: 'waiting',
    });
    if (team) u.lockTeam(team);
    if (placeAvailable) u.confirm(entry, 'Confirmed', 'is confirmed.');
    else u.notifyEntry(entry, ev, 'Waiting list', 'was placed on the waiting list.');
    u.settle();
    await u.commit();
    return entryView(u, entry);
  }

  async function withdraw(user, entryId, body = {}) {
    need(user, 'participant', 'organizer');
    const u = await open(store);
    const entry = u.entries.find((e) => e.id === String(entryId));
    if (!entry) R.reject('Entry not found.', 404);
    const ev = u.events.get(entry.eventCode);
    const isOwner = user.role === 'organizer' && ev.ownerId === user.id;
    const isEntrant = user.role === 'participant' && entry.captainId === user.id;
    if (!isOwner && !isEntrant) R.reject('Only the entrant, the team captain or the event owner may withdraw an entry.', 403);
    if (entry.status === 'withdrawn') return { changed: false, entry: entryView(u, entry) }; // repeat: no effect
    if (!isActive(entry)) R.reject('This entry is no longer active.', 409);
    if (u.stateOf(ev) !== 'Open') R.reject('An entry can be withdrawn only before registration closes.', 409);
    const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
    if (isOwner && !reason) R.reject('The event owner must give a reason for the withdrawal.');

    const wasConfirmed = entry.status === 'confirmed';
    u.set('entries', entry, {
      status: 'withdrawn', withdrawnAt: u.clock, withdrawnBy: user.id, reason: reason || null,
    });
    const team = entry.teamId && u.teams.find((t) => t.id === entry.teamId);
    if (team) u.set('teams', team, { locked: false });
    u.notifyEntry(entry, ev, 'Withdrawn', `was withdrawn by ${isOwner ? 'the event organizer' : u.name(user.id)}`
      + `${reason ? `. Reason: ${reason}` : '.'}${wasConfirmed ? ' The place was released.' : ''}`);
    u.settle();
    await u.commit();
    return { changed: true, entry: entryView(u, entry) };
  }

  async function createTeam(user, code, body = {}) {
    participant(user);
    const u = await open(store);
    const ev = u.openEvent(code);
    if (ev.format !== 'Competition') R.reject('Teams exist only for competitions.');
    const name = R.text(body.name, 'Team name');
    if (name.length > 60) R.reject('Team name must be at most 60 characters.');
    if (u.teamOf(user.id, ev.code)) R.reject(`You already belong to a team in ${ev.code}.`, 409);

    const team = u.add('teams', {
      id: crypto.randomUUID(), eventCode: ev.code, name, captainId: user.id, memberIds: [user.id],
      locked: false, createdAt: u.clock,
    });
    u.expireInvitations((i) => i.recipientId === user.id && i.eventCode === ev.code);
    await u.commit();
    return teamView(u, team);
  }

  async function invite(user, teamId, body = {}) {
    participant(user);
    const u = await open(store);
    const team = u.team(teamId);
    if (!team.memberIds.includes(user.id)) R.reject('Team not found.', 404);
    if (team.captainId !== user.id) R.reject('Only the captain may invite participants.', 403);
    const ev = u.openEvent(team.eventCode);
    if (team.locked) R.reject('The roster is locked while the team has an active entry.', 409);
    const email = R.text(body.email, 'Email').toLowerCase();
    const person = [...u.users.values()].find((x) => x.email === email && x.role === 'participant');
    if (!person) R.reject('No registered participant has that email address.', 404);
    if (person.id === user.id) R.reject('You are already on the team.');
    if (team.memberIds.includes(person.id)) R.reject(`${person.name} is already on the team.`, 409);
    if (u.teamOf(person.id, ev.code)) R.reject(`${person.name} already belongs to a team in ${ev.code}.`, 409);
    if (u.invitations.some((i) => i.teamId === team.id && i.recipientId === person.id && i.status === 'outstanding')) {
      R.reject(`${person.name} already has an outstanding invitation to this team.`, 409);
    }
    const inv = u.add('invitations', {
      id: crypto.randomUUID(), eventCode: ev.code, teamId: team.id, teamName: team.name,
      senderId: user.id, recipientId: person.id, recipientEmail: person.email,
      sentAt: u.clock, status: 'outstanding', resolvedAt: null,
    });
    u.note([person.id], ev, 'Invitation received',
      `${ev.code} ${ev.title}: ${u.name(user.id)} invited you to join team ${quoted(team.name)}.`,
      { teamId: team.id, teamName: team.name, invitationId: inv.id });
    await u.commit();
    return invitationView(u, inv);
  }

  const outstanding = (u, id) => {
    const inv = u.invitations.find((i) => i.id === String(id));
    if (!inv) R.reject('Invitation not found.', 404);
    return inv;
  };

  async function revoke(user, invitationId) {
    participant(user);
    const u = await open(store);
    const inv = outstanding(u, invitationId);
    const team = u.team(inv.teamId);
    if (team.captainId !== user.id) R.reject('Only the captain may revoke an invitation.', 403);
    if (inv.status !== 'outstanding') R.reject(`This invitation is already ${inv.status}.`, 409);
    const ev = u.events.get(inv.eventCode);
    u.set('invitations', inv, { status: 'revoked', resolvedAt: u.clock });
    u.note([inv.recipientId], ev, 'Invitation revoked',
      `${ev.code} ${ev.title}: ${u.name(user.id)} revoked the invitation to team ${quoted(team.name)}.`,
      { teamId: team.id, teamName: team.name, invitationId: inv.id });
    await u.commit();
    return invitationView(u, inv);
  }

  async function respond(user, invitationId, accept) {
    participant(user);
    const u = await open(store);
    const inv = outstanding(u, invitationId);
    if (inv.recipientId !== user.id) R.reject('Only the invited participant may answer this invitation.', 403);
    if (inv.status !== 'outstanding') R.reject(`This invitation is already ${inv.status}.`, 409);
    const team = u.team(inv.teamId);
    const ev = u.openEvent(inv.eventCode);
    if (team.locked) R.reject('The team roster is locked.', 409);

    if (accept) {
      if (u.teamOf(user.id, ev.code)) R.reject(`You already belong to a team in ${ev.code}.`, 409);
      if (team.memberIds.length >= TEAM_MAX) R.reject(`This team already has ${TEAM_MAX} members.`, 409);
      u.set('teams', team, { memberIds: [...team.memberIds, user.id] });
      u.set('invitations', inv, { status: 'accepted', resolvedAt: u.clock });
      u.expireInvitations((i) => i.recipientId === user.id && i.eventCode === ev.code);
    } else {
      u.set('invitations', inv, { status: 'declined', resolvedAt: u.clock });
    }
    u.note([team.captainId], ev, accept ? 'Invitation accepted' : 'Invitation declined',
      `${ev.code} ${ev.title}: ${u.name(user.id)} ${accept ? 'accepted' : 'declined'} your invitation to team ${quoted(team.name)}.`,
      { teamId: team.id, teamName: team.name, invitationId: inv.id });
    await u.commit();
    return invitationView(u, inv);
  }

  async function leave(user, teamId) {
    participant(user);
    const u = await open(store);
    const team = u.team(teamId);
    if (!team.memberIds.includes(user.id)) R.reject('Team not found.', 404);
    u.openEvent(team.eventCode);
    if (team.locked) R.reject('The roster is locked while the team has an active entry.', 409);
    if (team.captainId === user.id) R.reject('Transfer leadership to another accepted member before leaving.', 409);
    u.set('teams', team, { memberIds: team.memberIds.filter((id) => id !== user.id) });
    await u.commit();
    return { left: true };
  }

  async function transfer(user, teamId, body = {}) {
    participant(user);
    const u = await open(store);
    const team = u.team(teamId);
    if (!team.memberIds.includes(user.id)) R.reject('Team not found.', 404);
    if (team.captainId !== user.id) R.reject('Only the captain may transfer leadership.', 403);
    u.openEvent(team.eventCode);
    if (team.locked) R.reject('Captaincy is locked while the team has an active entry.', 409);
    const to = String(body.memberId ?? '');
    if (to === user.id || !team.memberIds.includes(to)) R.reject('Choose another accepted member of the team.');
    u.set('teams', team, { captainId: to, memberIds: [to, ...team.memberIds.filter((id) => id !== to)] });
    await u.commit();
    return teamView(u, team);
  }

  /** Applies every closing time reached by the clock. Safe to call repeatedly. */
  async function applyClosings() {
    const u = await open(store);
    u.closeEvents();
    await u.commit();
  }

  async function markRead(user, id) {
    participant(user);
    const [notice] = await store.col('notices').where({ id: String(id), userId: user.id });
    if (!notice) R.reject('Notice not found.', 404);
    if (!notice.read) await store.col('notices').update(notice.id, { read: true });
    return { ok: true };
  }

  async function markAllRead(user) {
    participant(user);
    for (const n of await store.col('notices').where({ userId: user.id, read: false })) {
      await store.col('notices').update(n.id, { read: true });
    }
    return { ok: true };
  }

  return {
    eventRegistration, participantRegistrations, myTeams, teamDetails, myInvitations, organizerRegistrations,
    notices, unreadCount, markRead, markAllRead,
    enter, withdraw, createTeam, invite, revoke, respond, leave, transfer, applyClosings,
  };
}

module.exports = { createRegistry, LIMIT, TEAM_MIN, TEAM_MAX };
