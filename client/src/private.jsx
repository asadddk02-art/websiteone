import React, { useState } from 'react';
import { MyEntries } from './registration';
import {
  api, navigate, Link, useData, useAction, useForm, useUrl,
  Message, Loading, Field, Clock, Table, Stats, when, pkr,
} from './lib';

const Details = ({ user }) => (
  <dl className="card">
    <dt>Name</dt><dd>{user.name}</dd>
    <dt>Email</dt><dd>{user.email}</dd>
    <dt>Role</dt><dd>{user.role}</dd>
    {user.role === 'participant' && (
      <><dt>University</dt><dd>{user.university}</dd><dt>Academic division</dt><dd>{user.division}</dd></>
    )}
  </dl>
);

export function ParticipantDashboard() {
  const { data, error } = useData('/participant/dashboard');
  if (!data) return <><h1>Participant Dashboard</h1><Loading error={error} /></>;
  return (
    <>
      <h1>Participant Dashboard</h1>
      <Clock value={data.clock} />
      <h2>Personal details</h2>
      <Details user={data.user} />
      <p><Link to="/profile">Edit name or university</Link> · <Link to="/teams">My Teams</Link> · <Link to="/invitations">Invitations</Link> · <Link to="/notices">Notices ({data.unread} unread)</Link></p>
      <MyEntries />
      <h2>Open events</h2>
      {data.openEvents.length === 0 ? <div className="card">No events are open right now.</div> : (
        <Table rowKey="code" rows={data.openEvents} columns={[
          ['Code', (e) => <Link to={`/events/${e.code}`}>{e.code}</Link>],
          ['Title', (e) => e.title],
          ['Format', (e) => e.format],
          ['Entry fee', (e) => pkr(e.fee)],
          ['Closing time', (e) => when(e.closesAt)],
        ]} />
      )}
    </>
  );
}

export function MyProfile({ user, setUser }) {
  const form = useForm({ name: user.name, university: user.university });
  const { run, busy, message } = useAction();
  if (user.role !== 'participant') return <><h1>My Profile</h1><Details user={user} /></>;
  const submit = (e) => {
    e.preventDefault();
    run(async () => setUser(await api('/me', { method: 'PATCH', body: form.values })), 'Profile saved.');
  };
  return (
    <>
      <h1>My Profile</h1>
      <Message {...message} />
      <Details user={user} />
      <form className="card" onSubmit={submit}>
        <Field label="Name" {...form.bind('name')} />
        <Field label="University" {...form.bind('university')} />
        <button type="submit" disabled={busy}>Save</button>
      </form>
    </>
  );
}

export function OrganizerDashboard() {
  const { data, error } = useData('/organizer/dashboard');
  return (
    <>
      <h1>Organizer Dashboard</h1>
      {!data ? <Loading error={error} /> : (
        <>
          <Clock value={data.clock} />
          <h2>Your events by state</h2>
          <Stats items={data.counts} />
          <Link className="button" to="/organizer/events">Manage Events</Link>
        </>
      )}
    </>
  );
}

const BLANK = { code: '', title: '', description: '', format: 'Workshop', capacity: '', fee: '', opensAt: '', closesAt: '' };

function EventForm({ event, clock, firstDate, busy, onSubmit, onCancel }) {
  const form = useForm(event ? Object.fromEntries(Object.keys(BLANK).map((k) => [k, String(event[k])])) : BLANK);
  const opened = Boolean(event && event.published && clock >= event.opensAt);
  return (
    <form className="card" noValidate onSubmit={async (e) => {
      e.preventDefault();
      if (await onSubmit(form.values) && !event) form.setValues(BLANK);
    }}>
      <h2>{event ? `Edit ${event.code}` : 'New event'}</h2>
      {opened && <p className="muted">This event has opened, so only Title and Description can change.</p>}
      <Field label="Code" {...form.bind('code')} disabled={Boolean(event)} placeholder="Uppercase letters and digits" />
      <Field label="Title" {...form.bind('title')} />
      <Field label="Description" as="textarea" rows="3" {...form.bind('description')} />
      <div className="grid">
        <Field label="Format" options={['Workshop', 'Competition']} {...form.bind('format')} disabled={opened} />
        <Field label="Capacity" type="number" min="1" max="30" {...form.bind('capacity')} disabled={opened} />
        <Field label="Entry fee" type="number" min="0" max="5500" {...form.bind('fee')} disabled={opened} />
        <Field label="Opening time" type="datetime-local" {...form.bind('opensAt')} disabled={opened} />
        <Field label="Closing time" type="datetime-local" {...form.bind('closesAt')} disabled={opened} />
      </div>
      <p className="muted">Times are Pakistan time. Entry fee is in PKR. Closing must be before {firstDate} 00:00.</p>
      <div className="row">
        <button type="submit" disabled={busy}>{event ? 'Save' : 'Create Event'}</button>
        {event && <button type="button" className="secondary" onClick={onCancel}>Cancel</button>}
      </div>
    </form>
  );
}

export function ManageEvents() {
  const search = useUrl().searchParams.get('search') || '';
  const { data, error, reload } = useData(`/organizer/events?search=${encodeURIComponent(search)}`);
  const { run, busy, message } = useAction();
  const [editing, setEditing] = useState(null);

  const act = async (fn, notice) => {
    const ok = await run(fn, notice);
    reload();
    window.scrollTo(0, 0);
    return ok;
  };
  const save = (values) => act(async () => {
    if (editing) {
      await api(`/organizer/events/${editing.code}`, { method: 'PATCH', body: values });
      setEditing(null);
    } else {
      await api('/organizer/events', { method: 'POST', body: values });
    }
  }, editing ? `${editing.code} saved.` : `${values.code} created as a draft.`);
  const toggle = (e) => {
    const verb = e.published ? 'unpublish' : 'publish';
    act(() => api(`/organizer/events/${e.code}/${verb}`, { method: 'POST' }), `${e.code} ${verb}ed.`);
  };

  return (
    <>
      <h1>Manage Events</h1>
      <Message {...message} />
      {!data ? <Loading error={error} /> : (
        <>
          <Clock value={data.clock} />
          <Field label="Search by title or code" value={search}
            onChange={(e) => navigate(`/organizer/events${e.target.value ? `?search=${encodeURIComponent(e.target.value)}` : ''}`, { replace: true })} />
          {data.items.length === 0 ? <div className="card">No events found.</div> : (
            <Table rowKey="code" rows={data.items} columns={[
              ['Code', (e) => <Link to={`/events/${e.code}`}>{e.code}</Link>],
              ['Title', (e) => e.title],
              ['State', (e) => e.state],
              ['Window', (e) => `${when(e.opensAt)} → ${when(e.closesAt)}`],
              ['Actions', (e) => (
                <div className="row">
                  <button type="button" className="secondary" onClick={() => { setEditing(e); document.getElementById('form').scrollIntoView(); }}>Edit</button>
                  <button type="button" disabled={busy} onClick={() => toggle(e)}>{e.published ? 'Unpublish' : 'Publish'}</button>
                  {e.published && <Link className="button secondary" to={`/organizer/events/${e.code}/registrations`}>Registrations</Link>}
                </div>
              )],
            ]} />
          )}
          <div id="form">
            <EventForm key={editing ? editing.code : 'new'} event={editing} clock={data.clock} firstDate={data.firstDate}
              busy={busy} onSubmit={save} onCancel={() => setEditing(null)} />
          </div>
        </>
      )}
    </>
  );
}

function FestivalForms({ festival, reload }) {
  const form = useForm({ title: festival?.title || '', firstDate: festival?.firstDate || '', clock: '' });
  const next = useForm({ clock: '' });
  const { run, busy, message } = useAction();
  const save = (e) => {
    e.preventDefault();
    const { clock, ...rest } = form.values;
    run(async () => {
      await api('/admin/festival', { method: 'PATCH', body: festival ? rest : form.values });
      reload();
    }, 'Festival saved.');
  };
  const advance = (e) => {
    e.preventDefault();
    run(async () => {
      await api('/admin/clock', { method: 'POST', body: next.values });
      next.setValues({ clock: '' });
      reload();
    }, 'Clock advanced.');
  };
  return (
    <>
      <Message {...message} />
      <form className="card" onSubmit={save} noValidate>
        <h2>Festival settings</h2>
        <Field label="Festival title" {...form.bind('title')} />
        <Field label="First date" type="date" {...form.bind('firstDate')} disabled={festival?.datesLocked} />
        {festival?.datesLocked && <p className="muted">Dates are permanently locked because an event has been published.</p>}
        {!festival && <Field label="Initial festival clock" type="datetime-local" {...form.bind('clock')} />}
        <button type="submit" disabled={busy}>Save</button>
      </form>
      {festival && (
        <form className="card" onSubmit={advance} noValidate>
          <h2>Festival clock</h2>
          <Field label="New date and time" type="datetime-local" {...next.bind('clock')} />
          <button type="submit" disabled={busy}>Advance Clock</button>
        </form>
      )}
    </>
  );
}

export function AdminDashboard() {
  const { data, error, reload } = useData('/admin/dashboard');
  if (!data) return <><h1>Admin Dashboard</h1><Loading error={error} /></>;
  return (
    <>
      <h1>Admin Dashboard</h1>
      <Clock value={data.festival?.clock} />
      <FestivalForms festival={data.festival} reload={reload} />
      <h2>Accounts by role</h2>
      <Stats items={data.roles} />
      <h2>Events by state</h2>
      <Stats items={data.events} />
      {data.drafts.length > 0 && (
        <>
          <h2>Draft events</h2>
          <Table rowKey="code" rows={data.drafts} columns={[
            ['Code', (e) => <Link to={`/events/${e.code}`}>{e.code}</Link>],
            ['Title', (e) => e.title],
            ['Organizer', (e) => e.organizer],
          ]} />
        </>
      )}
    </>
  );
}

export function Users() {
  const url = useUrl();
  const search = url.searchParams.get('search') || '';
  const role = url.searchParams.get('role') || '';
  const { data, error, reload } = useData(`/admin/users${url.search}`);
  const form = useForm({ name: '', email: '', password: '', role: 'organizer' });
  const { run, busy, message } = useAction();

  const filter = (key, value) => {
    const params = new URLSearchParams(window.location.search);
    value ? params.set(key, value) : params.delete(key);
    const query = params.toString();
    navigate(`/admin/users${query ? `?${query}` : ''}`, { replace: true });
  };
  const create = (e) => {
    e.preventDefault();
    run(async () => {
      await api('/admin/users', { method: 'POST', body: form.values });
      form.setValues({ name: '', email: '', password: '', role: form.values.role });
      reload();
    }, 'User created.');
  };

  return (
    <>
      <h1>Users</h1>
      <Message {...message} />
      <form className="card" onSubmit={create} noValidate>
        <h2>New account</h2>
        <Field label="Name" {...form.bind('name')} />
        <Field label="Email" type="email" autoComplete="off" {...form.bind('email')} />
        <Field label="Password" type="password" autoComplete="new-password" {...form.bind('password')} />
        <Field label="Role" options={['organizer', 'judge']} {...form.bind('role')} />
        <button type="submit" disabled={busy}>Create User</button>
      </form>
      <div className="grid">
        <Field label="Search by name or email" value={search} onChange={(e) => filter('search', e.target.value)} />
        <Field label="Filter by role" value={role} onChange={(e) => filter('role', e.target.value)}
          options={[['', 'All roles'], 'admin', 'organizer', 'judge', 'participant']} />
      </div>
      {!data ? <Loading error={error} /> : data.length === 0 ? <div className="card">No users match.</div> : (
        <Table rowKey="id" rows={data} columns={[
          ['Name', (u) => u.name], ['Email', (u) => u.email], ['Role', (u) => u.role],
        ]} />
      )}
    </>
  );
}
