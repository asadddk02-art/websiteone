import React from 'react';
import {
  api, navigate, Link, useData, useAction, useForm, Message, Loading, Field, Clock, Table, Stats, when,
} from './lib';

const names = (members) => members.map((m) => m.name).join(', ');
const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

/** Runs an API call, then refreshes the page's data. */
function useDo(reload) {
  const { run, busy, message } = useAction();
  const act = async (fn, notice) => {
    const ok = await run(fn, notice);
    reload();
    return ok;
  };
  return { act, busy, message };
}

// ------------------------------------------------------------------ event page panel
export function RegistrationPanel({ data, user, reload }) {
  const { event: e, registration: r, mine } = data;
  const { act, busy, message } = useDo(reload);
  const team = useForm({ name: '' });
  if (!r) return null;

  const closedNote = e.state === 'Upcoming' ? 'Registration has not opened yet.'
    : e.state === 'Closed' ? 'Registration is closed.' : '';
  const withdraw = (entry) => {
    if (window.confirm(`Withdraw ${entry.id}?`)) {
      act(() => api(`/entries/${entry.id}/withdraw`, { method: 'POST', body: {} }), 'Entry withdrawn.');
    }
  };

  return (
    <section aria-label="Registration">
      <h2>Registration</h2>
      <Stats items={{ Capacity: r.capacity, Occupied: r.occupied, Vacancies: r.vacancies, 'Queue size': r.queue }} />
      <Message {...message} />
      {!user && <p><Link to="/signin">Sign in</Link> as a participant to register for this event.</p>}
      {user && user.role === 'organizer' && <p><Link to={`/organizer/events/${e.code}/registrations`}>Open the registration view</Link> (your events only).</p>}
      {mine && (
        <div className="card">
          <p>Your status: <strong>{mine.status}{mine.position ? ` (waiting-list position ${mine.position} of ${r.queue})` : ''}</strong>
            {mine.lastOutcome ? ` — previous entry: ${mine.lastOutcome}` : ''}</p>
          <p>Your allowance: <strong>{mine.allowance.remaining}</strong> of {mine.allowance.limit} confirmed entries remaining
            ({mine.allowance.used} used). Waiting uses none.</p>
          {closedNote && <p className="muted">{closedNote}</p>}

          {e.format === 'Workshop' && mine.open && !mine.entry && (
            <button type="button" disabled={busy}
              onClick={() => act(() => api(`/events/${e.code}/entries`, { method: 'POST', body: {} }),
                r.vacancies > 0 ? 'Request sent.' : 'Request sent: you are on the waiting list if no place was free.')}>
              {r.vacancies > 0 ? 'Request a place' : 'Join the waiting list'}
            </button>
          )}
          {e.format === 'Workshop' && mine.open && mine.entry && (
            <button type="button" className="secondary" disabled={busy} onClick={() => withdraw(mine.entry)}>Withdraw entry</button>
          )}

          {e.format === 'Competition' && mine.team && (
            <>
              <p>Your team: <Link to={`/teams/${mine.team.id}`}>{mine.team.name}</Link> — captain {mine.team.captain.name};
                members: {names(mine.team.members)} ({mine.team.members.length} of 5); team status: <strong>{mine.team.registration}</strong>
                {mine.team.locked ? ' (roster locked)' : ''}</p>
              {mine.open && mine.team.captain.id === user.id && !mine.entry && (
                <>
                  <button type="button" disabled={busy || mine.team.members.length < 3}
                    onClick={() => act(() => api(`/events/${e.code}/entries`, {
                      method: 'POST', body: { teamId: mine.team.id, memberIds: mine.team.members.map((m) => m.id) },
                    }), 'Team entry submitted.')}>
                    {r.vacancies > 0 ? 'Enter team' : 'Enter team on the waiting list'}
                  </button>
                  {mine.team.members.length < 3 && <p className="muted">A team needs 3 to 5 accepted members before it can enter.</p>}
                </>
              )}
              {mine.open && mine.entry && mine.team.captain.id === user.id && (
                <button type="button" className="secondary" disabled={busy} onClick={() => withdraw(mine.entry)}>Withdraw team entry</button>
              )}
            </>
          )}
          {e.format === 'Competition' && !mine.team && mine.open && (
            <form onSubmit={(ev) => {
              ev.preventDefault();
              act(async () => { await api(`/events/${e.code}/teams`, { method: 'POST', body: team.values }); team.setValues({ name: '' }); },
                'Team created. You are its captain.');
            }}>
              <Field label="Team name" {...team.bind('name')} />
              <button type="submit" disabled={busy}>Form a team</button>
            </form>
          )}
        </div>
      )}
    </section>
  );
}

// ------------------------------------------------------------------ participant: entries and allowance
export function MyEntries() {
  const { data, error, reload } = useData('/me/registrations');
  const { act, busy, message } = useDo(reload);
  if (!data) return <Loading error={error} />;
  const withdraw = (entry) => window.confirm(`Withdraw ${entry.id}?`)
    && act(() => api(`/entries/${entry.id}/withdraw`, { method: 'POST', body: {} }), 'Entry withdrawn.');
  return (
    <>
      <h2>My entries</h2>
      <Message {...message} />
      <Stats items={{ 'Confirmed entries': data.allowance.used, 'Remaining allowance': data.allowance.remaining, Limit: data.allowance.limit }} />
      {data.entries.length === 0 ? <div className="card">You have no entries yet. Open an event to request a place.</div> : (
        <Table rowKey="id" rows={data.entries} columns={[
          ['Entry', (x) => x.id],
          ['Event', (x) => <Link to={`/events/${x.eventCode}`}>{x.eventCode} — {x.eventTitle}</Link>],
          ['Team', (x) => (x.teamName ? <Link to={`/teams/${x.teamId}`}>{x.teamName}</Link> : 'Individual')],
          ['Captain', (x) => x.captain.name],
          ['Original roster', (x) => names(x.members)],
          ['Submitted', (x) => when(x.submittedAt)],
          ['Confirmed', (x) => when(x.confirmedAt)],
          ['Status', (x) => `${cap(x.status)}${x.position ? ` (position ${x.position})` : ''}${x.reason ? ` — ${x.reason}` : ''}`],
          ['Actions', (x) => (['confirmed', 'waiting'].includes(x.status) && x.captain.id === data.userId
            ? <button type="button" className="secondary" disabled={busy} onClick={() => withdraw(x)}>Withdraw</button> : '')],
        ]} />
      )}
    </>
  );
}

// ------------------------------------------------------------------ teams
export function Teams() {
  const { data, error } = useData('/me/teams');
  return (
    <>
      <h1>My Teams</h1>
      {!data ? <Loading error={error} /> : (
        <>
          <Clock value={data.clock} />
          {data.teams.length === 0 ? (
            <div className="card">You are not on a team. Open a competition that is accepting registrations and form one, or accept an <Link to="/invitations">invitation</Link>.</div>
          ) : (
            <Table rowKey="id" rows={data.teams} columns={[
              ['Competition', (t) => <Link to={`/events/${t.eventCode}`}>{t.eventCode}</Link>],
              ['Team', (t) => <Link to={`/teams/${t.id}`}>{t.name}</Link>],
              ['Captain', (t) => t.captain.name],
              ['Accepted roster', (t) => names(t.members)],
              ['Outstanding invitations', (t) => (t.invitations.length ? t.invitations.map((i) => i.recipient.name).join(', ') : 'None')],
              ['Registration', (t) => `${t.registration}${t.position ? ` (position ${t.position})` : ''}`],
            ]} />
          )}
        </>
      )}
    </>
  );
}

export function TeamPage({ id, user }) {
  const { data, error, reload } = useData(`/teams/${encodeURIComponent(id)}`);
  const { act, busy, message } = useDo(reload);
  const invite = useForm({ email: '' });
  const handover = useForm({ memberId: '' });
  if (!data) return <><h1>Team</h1><Loading error={error} /></>;
  const t = data.team;
  const editable = t.eventState === 'Open' && !t.locked;
  const others = t.members.filter((m) => m.id !== t.captain.id);
  return (
    <>
      <h1>Team {t.name}</h1>
      <Clock value={data.clock} />
      <Message {...message} />
      <dl className="card">
        <dt>Competition</dt><dd><Link to={`/events/${t.eventCode}`}>{t.eventCode} — {t.eventTitle}</Link></dd>
        <dt>Captain</dt><dd>{t.captain.name}</dd>
        <dt>Accepted roster ({t.members.length} of 5)</dt><dd>{t.members.map((m) => m.name).join('\n')}</dd>
        <dt>Registration status</dt><dd>{t.registration}{t.position ? ` (waiting-list position ${t.position})` : ''}{t.locked ? ' — roster and captaincy locked' : ''}</dd>
      </dl>
      <h2>Outstanding invitations</h2>
      {t.invitations.length === 0 ? <div className="card">None.</div> : (
        <Table rowKey="id" rows={t.invitations} columns={[
          ['Invitee', (i) => `${i.recipient.name} (${i.recipient.email})`],
          ['Sent', (i) => when(i.sentAt)],
          ['Actions', (i) => (data.isCaptain
            ? <button type="button" className="secondary" disabled={busy}
              onClick={() => act(() => api(`/invitations/${i.id}/revoke`, { method: 'POST' }), 'Invitation revoked.')}>Revoke</button> : '')],
        ]} />
      )}
      {!editable && <p className="muted">The roster cannot change now ({t.locked ? 'the team has an active entry' : 'registration is not open'}).</p>}
      {editable && data.isCaptain && (
        <>
          <form className="card" onSubmit={(e) => {
            e.preventDefault();
            act(async () => { await api(`/teams/${t.id}/invitations`, { method: 'POST', body: invite.values }); invite.setValues({ email: '' }); }, 'Invitation sent.');
          }}>
            <h2>Invite a participant</h2>
            <Field label="Participant email" type="email" {...invite.bind('email')} />
            <button type="submit" disabled={busy}>Send invitation</button>
          </form>
          {others.length > 0 && (
            <form className="card" onSubmit={(e) => {
              e.preventDefault();
              act(() => api(`/teams/${t.id}/captain`, { method: 'POST', body: handover.values }), 'Leadership transferred.');
            }}>
              <h2>Transfer leadership</h2>
              <Field label="New captain" {...handover.bind('memberId')} options={[['', 'Choose a member…'], ...others.map((m) => [m.id, m.name])]} />
              <button type="submit" disabled={busy}>Transfer</button>
            </form>
          )}
        </>
      )}
      {editable && !data.isCaptain && (
        <button type="button" className="secondary" disabled={busy}
          onClick={() => window.confirm('Leave this team?') && act(async () => { await api(`/teams/${t.id}/leave`, { method: 'POST' }); navigate('/teams'); }, 'You left the team.')}>
          Leave team
        </button>
      )}
      {editable && data.isCaptain && others.length > 0 && <p className="muted">A captain must transfer leadership before leaving.</p>}
    </>
  );
}

// ------------------------------------------------------------------ invitations and notices
export function Invitations() {
  const { data, error, reload } = useData('/me/invitations');
  const { act, busy, message } = useDo(reload);
  const answer = (i, verb) => act(() => api(`/invitations/${i.id}/${verb}`, { method: 'POST' }), `Invitation ${verb}ed.`);
  if (!data) return <><h1>Invitations</h1><Loading error={error} /></>;
  const common = [
    ['Competition', (i) => <Link to={`/events/${i.eventCode}`}>{i.eventCode}</Link>],
    ['Team', (i) => i.teamName],
    ['Sent', (i) => when(i.sentAt)],
    ['Outcome', (i) => `${cap(i.outcome)}${i.resolvedAt ? ` (${when(i.resolvedAt)})` : ''}`],
  ];
  return (
    <>
      <h1>Invitations</h1>
      <Message {...message} />
      <h2>Received</h2>
      {data.received.length === 0 ? <div className="card">No invitations received.</div> : (
        <Table rowKey="id" rows={data.received} columns={[
          ...common.slice(0, 2), ['From', (i) => i.sender.name], ...common.slice(2),
          ['Actions', (i) => (i.canRespond ? (
            <div className="row">
              <button type="button" disabled={busy} onClick={() => answer(i, 'accept')}>Accept</button>
              <button type="button" className="secondary" disabled={busy} onClick={() => answer(i, 'decline')}>Decline</button>
            </div>) : '')],
        ]} />
      )}
      <h2>Sent</h2>
      {data.sent.length === 0 ? <div className="card">No invitations sent.</div> : (
        <Table rowKey="id" rows={data.sent} columns={[
          ...common.slice(0, 2), ['To', (i) => `${i.recipient.name} (${i.recipient.email})`], ...common.slice(2),
          ['Actions', (i) => (i.canRevoke ? <button type="button" className="secondary" disabled={busy}
            onClick={() => act(() => api(`/invitations/${i.id}/revoke`, { method: 'POST' }), 'Invitation revoked.')}>Revoke</button> : '')],
        ]} />
      )}
    </>
  );
}

export function Notices({ onChange }) {
  const { data, error, reload } = useData('/me/notices');
  const { act, busy, message } = useDo(() => { reload(); onChange(); });
  if (!data) return <><h1>Notices</h1><Loading error={error} /></>;
  return (
    <>
      <h1>Notices</h1>
      <Message {...message} />
      <div className="row">
        <strong>{data.unread} unread</strong>
        <button type="button" className="secondary" disabled={busy || data.unread === 0}
          onClick={() => act(() => api('/me/notices/read-all', { method: 'POST' }))}>Mark all as read</button>
      </div>
      {data.items.length === 0 ? <div className="card">No notices yet.</div> : data.items.map((n) => (
        <div className={`card${n.read ? '' : ' unread'}`} key={n.id}>
          <p><strong>{n.action}</strong> · {n.eventCode} · <span className="muted">{when(n.at)}</span>{n.read ? '' : ' · unread'}</p>
          <p>{n.text}</p>
          {!n.read && <button type="button" className="secondary" disabled={busy}
            onClick={() => act(() => api(`/me/notices/${n.id}/read`, { method: 'POST' }))}>Mark as read</button>}
        </div>
      ))}
    </>
  );
}

// ------------------------------------------------------------------ organizer view
export function EventRegistrations({ code }) {
  const { data, error, reload } = useData(`/organizer/events/${encodeURIComponent(code)}/registrations`);
  const { act, busy, message } = useDo(reload);
  const reasons = useForm({});
  if (!data) return <><h1>Registrations</h1><Loading error={error} /></>;
  const v = data;
  const roster = (x) => x.members.map((m) => `${m.name}${m.blocking ? ' ⛔ at limit' : ''}`).join(', ');
  const withdraw = (x) => act(() => api(`/entries/${x.id}/withdraw`, { method: 'POST', body: { reason: reasons.values[x.id] || '' } }),
    `${x.id} withdrawn.`);
  return (
    <>
      <h1>Registrations: {v.event.code}</h1>
      <p><Link to="/organizer/events">← Manage Events</Link> · <Link to={`/events/${v.event.code}`}>Event page</Link></p>
      <Clock value={v.clock} />
      <p>{v.event.title} · {v.event.format} · registration {v.state}</p>
      <Message {...message} />
      <Stats items={{ Capacity: v.capacity, Occupancy: v.occupied, Vacancies: v.vacancies, 'Queue size': v.queue }} />
      <h2>Waiting claims in order</h2>
      {v.claims.length === 0 ? <div className="card">No waiting claims.</div> : (
        <Table rowKey="id" rows={v.claims} columns={[
          ['#', (x) => x.position], ['Entry', (x) => x.id],
          ['Entrant', (x) => (x.teamName ? `Team ${x.teamName}` : x.captain.name)],
          ['Division', (x) => x.division], ['Submitted', (x) => when(x.submittedAt)],
          ['Members', roster],
          ['Blocking members', (x) => (x.blockedBy.length ? x.blockedBy.join(', ') : 'None — eligible')],
        ]} />
      )}
      <h2>All entries</h2>
      {v.entries.length === 0 ? <div className="card">No entries yet.</div> : (
        <Table rowKey="id" rows={v.entries} columns={[
          ['Entry', (x) => x.id],
          ['Entrant', (x) => (x.teamName ? `Team ${x.teamName} (captain ${x.captain.name})` : x.captain.name)],
          ['Roster', roster], ['Division', (x) => x.division],
          ['Submitted', (x) => when(x.submittedAt)], ['Confirmed', (x) => when(x.confirmedAt)],
          ['Status', (x) => `${cap(x.status)}${x.position ? ` (#${x.position})` : ''}${x.reason ? ` — ${x.reason}` : ''}`],
          ['Withdraw', (x) => (['confirmed', 'waiting'].includes(x.status) && v.state === 'Open' ? (
            <div>
              <Field label="Reason (required)" value={reasons.values[x.id] || ''}
                onChange={(e) => reasons.setValues((r) => ({ ...r, [x.id]: e.target.value }))} />
              <button type="button" className="secondary" disabled={busy} onClick={() => withdraw(x)}>Withdraw entry</button>
            </div>) : '')],
        ]} />
      )}
    </>
  );
}
