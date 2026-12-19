import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { api, setToken, hasToken, navigate, useUrl, Link, Message } from './lib';
import { Home, Events, EventDetails, SignIn, Register } from './public';
import { Teams, TeamPage, Invitations, Notices, EventRegistrations } from './registration';
import {
  ParticipantDashboard, MyProfile, OrganizerDashboard, ManageEvents, AdminDashboard, Users,
} from './private';

const ROLE_LINKS = {
  participant: [['/dashboard', 'Participant Dashboard'], ['/teams', 'My Teams'], ['/invitations', 'Invitations'],
    ['/notices', 'Notices'], ['/profile', 'My Profile']],
  organizer: [['/organizer', 'Organizer Dashboard'], ['/organizer/events', 'Manage Events']],
  admin: [['/admin', 'Admin Dashboard'], ['/admin/users', 'Users']],
  judge: [['/profile', 'My Profile']],
};

const PROTECTED = {
  '/dashboard': [['participant'], ParticipantDashboard],
  '/teams': [['participant'], Teams],
  '/invitations': [['participant'], Invitations],
  '/notices': [['participant'], Notices],
  '/profile': [['participant', 'judge'], MyProfile],
  '/organizer': [['organizer'], OrganizerDashboard],
  '/organizer/events': [['organizer'], ManageEvents],
  '/admin': [['admin'], AdminDashboard],
  '/admin/users': [['admin'], Users],
};

function App() {
  const url = useUrl();
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const [user, setUser] = useState(hasToken() ? undefined : null); // undefined = still checking
  const [error, setError] = useState('');
  const [unread, setUnread] = useState(0);

  // The unread-notice count comes from the server, so it is right after every refresh and page change.
  const refreshUnread = () => {
    if (hasToken()) api('/me').then((r) => setUnread(r.unread || 0)).catch(() => {});
  };
  useEffect(refreshUnread, [path, user && user.id]);

  useEffect(() => {
    if (!hasToken()) return;
    api('/me').then(({ user: me }) => { if (!me) setToken(''); setUser(me); })
      .catch((e) => { setError(e.message); setUser(null); });
  }, []);

  const onSession = ({ token, user: me }) => {
    setToken(token);
    setUser(me);
    navigate((ROLE_LINKS[me.role] || [['/']])[0][0]);
  };
  const signOut = async () => {
    try {
      await api('/auth/signout', { method: 'POST' });
      setToken('');
      setUser(null);
      setError('');
      navigate('/');
    } catch (e) {
      setError(`Sign out failed: ${e.message}`);
    }
  };

  const view = () => {
    if (user === undefined) return <p>Loading…</p>;
    if (path === '/') return <Home />;
    if (path === '/events') return <Events />;
    const detail = path.match(/^\/events\/([^/]+)$/);
    if (detail) return <EventDetails key={detail[1]} code={decodeURIComponent(detail[1])} user={user} />;
    const team = path.match(/^\/teams\/([^/]+)$/);
    const regs = path.match(/^\/organizer\/events\/([^/]+)\/registrations$/);
    const dynamic = team ? [['participant'], <TeamPage key={team[1]} id={decodeURIComponent(team[1])} user={user} />]
      : regs ? [['organizer'], <EventRegistrations key={regs[1]} code={decodeURIComponent(regs[1])} />] : null;
    if (dynamic) {
      if (!user) return <><Message error="Please sign in to view this page." /><SignIn onSession={({ token, user: me }) => { setToken(token); setUser(me); }} /></>;
      return dynamic[0].includes(user.role) ? dynamic[1] : <Message error="You are not authorized to view this page." />;
    }
    if (path === '/signin') return <SignIn onSession={onSession} />;
    if (path === '/register') return <Register onSession={onSession} />;
    if (PROTECTED[path]) {
      const [roles, Page] = PROTECTED[path];
      if (!user) return <><Message error="Please sign in to view this page." /><SignIn onSession={({ token, user: me }) => { setToken(token); setUser(me); }} /></>;
      if (!roles.includes(user.role)) return <Message error="You are not authorized to view this page." />;
      return <Page user={user} setUser={setUser} onChange={refreshUnread} />;
    }
    return <><h1>Page not found</h1><Link to="/">Home</Link></>;
  };

  const links = [['/', 'Home'], ['/events', 'Events'],
    ...(user ? ROLE_LINKS[user.role] : [['/signin', 'Sign In'], ['/register', 'Register']])];

  return (
    <>
      <header>
        <nav>
          {links.map(([to, label]) => (
            <Link key={to} to={to} aria-current={path === to ? 'page' : undefined}>
              {label}{to === '/notices' && unread > 0 ? ` (${unread})` : ''}
            </Link>
          ))}
          {user && <button type="button" className="end secondary" onClick={signOut}>Sign Out</button>}
        </nav>
      </header>
      <main>
        <Message error={error} />
        {view()}
      </main>
    </>
  );
}

createRoot(document.getElementById('root')).render(<App />);
