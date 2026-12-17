import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { api, setToken, hasToken, navigate, useUrl, Link, Message } from './lib';
import { Home, Events, EventDetails, SignIn, Register } from './public';
import {
  ParticipantDashboard, MyProfile, OrganizerDashboard, ManageEvents, AdminDashboard, Users,
} from './private';

const ROLE_LINKS = {
  participant: [['/dashboard', 'Participant Dashboard'], ['/profile', 'My Profile']],
  organizer: [['/organizer', 'Organizer Dashboard'], ['/organizer/events', 'Manage Events']],
  admin: [['/admin', 'Admin Dashboard'], ['/admin/users', 'Users']],
  judge: [['/profile', 'My Profile']],
};

const PROTECTED = {
  '/dashboard': [['participant'], ParticipantDashboard],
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
    if (detail) return <EventDetails key={detail[1]} code={decodeURIComponent(detail[1])} />;
    if (path === '/signin') return <SignIn onSession={onSession} />;
    if (path === '/register') return <Register onSession={onSession} />;
    if (PROTECTED[path]) {
      const [roles, Page] = PROTECTED[path];
      if (!user) return <><Message error="Please sign in to view this page." /><SignIn onSession={({ token, user: me }) => { setToken(token); setUser(me); }} /></>;
      if (!roles.includes(user.role)) return <Message error="You are not authorized to view this page." />;
      return <Page user={user} setUser={setUser} />;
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
            <Link key={to} to={to} aria-current={path === to ? 'page' : undefined}>{label}</Link>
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
