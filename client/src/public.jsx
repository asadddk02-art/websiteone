import React, { useEffect, useState } from 'react';
import { RegistrationPanel } from './registration';
import {
  api, navigate, Link, useData, useAction, useForm, useUrl,
  Message, Loading, Field, Clock, Table, when, pkr,
} from './lib';

export function Home() {
  const { data, error } = useData('/home');
  if (!data) return <><h1>Home</h1><Loading error={error} /></>;
  return (
    <>
      <h1>Home</h1>
      {data.configured ? (
        <>
          <div className="card">
            <h2>{data.title}</h2>
            <p>Festival dates: {data.dates.join(', ')}</p>
            <p>Profile ID: <strong>{data.profileId}</strong></p>
            <p>Current festival time: <strong>{when(data.clock)}</strong></p>
            <p>Total published events: <strong>{data.totalPublished}</strong></p>
          </div>
          <div className="card">
            <h2>Next registration deadlines</h2>
            {data.deadlines.length === 0 ? <p>No upcoming deadlines.</p> : (
              <ul>
                {data.deadlines.map((e) => (
                  <li key={e.code}><Link to={`/events/${e.code}`}>{e.code} — {e.title}</Link>: closes {when(e.closesAt)}</li>
                ))}
              </ul>
            )}
          </div>
        </>
      ) : <p>The festival has not been configured yet. Profile ID: {data.profileId}</p>}
      <div className="row">
        <Link className="button" to="/events">Browse Events</Link>
        <Link className="button" to="/register">Register</Link>
        <Link className="button" to="/signin">Sign In</Link>
      </div>
    </>
  );
}

export function Events() {
  const url = useUrl();
  const q = (key, fallback = '') => url.searchParams.get(key) || fallback;
  const { data, error } = useData(`/events${url.search}`);

  // Filters live in the URL, so a refresh keeps the same view.
  const update = (changes) => {
    const params = new URLSearchParams(window.location.search);
    Object.entries({ page: '', ...changes }).forEach(([k, v]) => (v ? params.set(k, v) : params.delete(k)));
    const query = params.toString();
    navigate(`/events${query ? `?${query}` : ''}`, { replace: true });
  };

  return (
    <>
      <h1>Events</h1>
      <div className="card">
        <div className="grid">
          <Field label="Search by title" value={q('search')} onChange={(e) => update({ search: e.target.value })} />
          <Field label="Format" value={q('format')} onChange={(e) => update({ format: e.target.value })}
            options={[['', 'All formats'], 'Workshop', 'Competition']} />
          <Field label="State" value={q('state')} onChange={(e) => update({ state: e.target.value })}
            options={[['', 'All states'], 'Closed', 'Upcoming', 'Open']} />
          <Field label="Sort" value={q('sort')} onChange={(e) => update({ sort: e.target.value })}
            options={[['', 'Default order'], ['fee_asc', 'Fee: low to high'], ['fee_desc', 'Fee: high to low'],
              ['closes_asc', 'Closing time: earliest first'], ['closes_desc', 'Closing time: latest first']]} />
        </div>
        <button type="button" className="secondary" onClick={() => navigate('/events')}>Clear Filters</button>
      </div>
      {!data ? <Loading error={error} /> : (
        <>
          <Clock value={data.clock} />
          <p><strong>{data.total}</strong> {data.total === 1 ? 'result' : 'results'}</p>
          {data.total === 0 ? <div className="card">No events match your filters.</div> : (
            <Table rowKey="code" rows={data.items} columns={[
              ['Code', (e) => <Link to={`/events/${e.code}`}>{e.code}</Link>],
              ['Title', (e) => <Link to={`/events/${e.code}`}>{e.title}</Link>],
              ['Format', (e) => e.format],
              ['Entry fee', (e) => pkr(e.fee)],
              ['Closing time', (e) => when(e.closesAt)],
              ['State', (e) => e.state],
            ]} />
          )}
          <div className="row">
            <button type="button" disabled={data.page <= 1} onClick={() => update({ page: String(data.page - 1) })}>Previous</button>
            <span>Page {data.page} of {data.pages}</span>
            <button type="button" disabled={data.page >= data.pages} onClick={() => update({ page: String(data.page + 1) })}>Next</button>
          </div>
        </>
      )}
    </>
  );
}

export function EventDetails({ code, user }) {
  const { data, error, reload } = useData(`/events/${encodeURIComponent(code)}`);
  if (!data) return <><h1>Event Details</h1><Loading error={error} /></>;
  const e = data.event;
  const rows = {
    Code: e.code, Title: e.title, Description: e.description, Format: e.format,
    Capacity: `${e.capacity} ${e.capacity === 1 ? 'entry' : 'entries'}`, 'Entry fee': pkr(e.fee),
    'Opening time': when(e.opensAt), 'Closing time': when(e.closesAt),
    Organizer: e.organizer, 'Registration state': e.state,
  };
  return (
    <>
      <h1>Event Details</h1>
      <Clock value={data.clock} />
      <dl className="card">
        {Object.entries(rows).map(([k, v]) => <React.Fragment key={k}><dt>{k}</dt><dd>{v}</dd></React.Fragment>)}
      </dl>
      <RegistrationPanel data={data} user={user} reload={reload} />
    </>
  );
}

function AuthForm({ title, action, fields, initial, onSession }) {
  const form = useForm(initial);
  const { run, busy, message } = useAction();
  const submit = (e) => {
    e.preventDefault();
    run(async () => onSession(await api(action, { method: 'POST', body: form.values })));
  };
  return (
    <>
      <h1>{title}</h1>
      <Message {...message} />
      <form className="card" onSubmit={submit} noValidate>
        {fields.map(({ name, ...props }) => <Field key={name} {...props} {...form.bind(name)} />)}
        <button type="submit" disabled={busy}>{title}</button>
      </form>
    </>
  );
}

export const SignIn = ({ onSession }) => (
  <AuthForm title="Sign In" action="/auth/signin" onSession={onSession} initial={{ email: '', password: '' }}
    fields={[
      { name: 'email', label: 'Email', type: 'email', autoComplete: 'username' },
      { name: 'password', label: 'Password', type: 'password', autoComplete: 'current-password' },
    ]} />
);

export const Register = ({ onSession }) => (
  <AuthForm title="Register" action="/auth/register" onSession={onSession}
    initial={{ name: '', email: '', password: '', university: '', division: '' }}
    fields={[
      { name: 'name', label: 'Name' },
      { name: 'email', label: 'Email', type: 'email' },
      { name: 'password', label: 'Password', type: 'password', autoComplete: 'new-password', placeholder: 'At least 8 characters' },
      { name: 'university', label: 'University' },
      { name: 'division', label: 'Academic division', options: [['', 'Choose…'], 'A', 'B', 'C'] },
    ]} />
);
