import React, { useCallback, useEffect, useState, useSyncExternalStore } from 'react';

// ---- API ----
let token = '';
try { token = localStorage.getItem('token') || ''; } catch { /* storage unavailable */ }
export function setToken(value) {
  token = value;
  try { value ? localStorage.setItem('token', value) : localStorage.removeItem('token'); } catch { /* ignore */ }
}
export const hasToken = () => Boolean(token);

export async function api(path, { method = 'GET', body } = {}) {
  const response = await fetch(`/api${path}`, {
    method,
    headers: {
      ...(body && { 'Content-Type': 'application/json' }),
      ...(token && { Authorization: `Bearer ${token}` }),
    },
    body: body && JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'The request failed.');
  return data;
}

// ---- routing ----
const listeners = new Set();
const subscribe = (fn) => {
  listeners.add(fn);
  window.addEventListener('popstate', fn);
  return () => { listeners.delete(fn); window.removeEventListener('popstate', fn); };
};
export function navigate(to, { replace = false } = {}) {
  window.history[replace ? 'replaceState' : 'pushState'](null, '', to);
  listeners.forEach((fn) => fn());
}
export const useUrl = () => new URL(useSyncExternalStore(subscribe, () => window.location.href));

export function Link({ to, children, ...rest }) {
  const onClick = (e) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    navigate(to);
  };
  return <a href={to} onClick={onClick} {...rest}>{children}</a>;
}

// ---- data ----
export function useData(path) {
  const [state, setState] = useState({ data: null, error: '' });
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let live = true;
    api(path)
      .then((data) => live && setState({ data, error: '' }))
      .catch((e) => live && setState({ data: null, error: e.message }));
    return () => { live = false; };
  }, [path, version]);
  return { ...state, reload: useCallback(() => setVersion((v) => v + 1), []) };
}

/** Runs a write action and reports the outcome or the reason it was rejected. */
export function useAction() {
  const [message, setMessage] = useState({ error: '', notice: '' });
  const [busy, setBusy] = useState(false);
  const run = async (fn, notice = '') => {
    setBusy(true);
    setMessage({ error: '', notice: '' });
    try {
      await fn();
      setMessage({ error: '', notice });
      return true;
    } catch (e) {
      setMessage({ error: e.message, notice: '' });
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { run, busy, message };
}

export const Message = ({ error, notice }) => (
  <>
    {error && <div className="error" role="alert">{error}</div>}
    {notice && <div className="notice" role="status">{notice}</div>}
  </>
);

export const Loading = ({ error }) => (error ? <Message error={error} /> : <p>Loading…</p>);

export const when = (value) => (value ? `${value.replace('T', ' ')} PKT` : '—');
export const pkr = (n) => `PKR ${n.toLocaleString('en-US')}`;
export const Clock = ({ value }) => <p className="muted">Festival clock: <strong>{when(value)}</strong></p>;

export function Field({ label, as = 'input', options, ...props }) {
  const Tag = options ? 'select' : as;
  return (
    <label>{label}
      <Tag {...props}>
        {options && options.map((o) => {
          const [value, text] = Array.isArray(o) ? o : [o, o];
          return <option key={value} value={value}>{text}</option>;
        })}
      </Tag>
    </label>
  );
}

export function useForm(initial) {
  const [values, setValues] = useState(initial);
  const bind = (name) => ({
    name, value: values[name], onChange: (e) => setValues((v) => ({ ...v, [name]: e.target.value })),
  });
  return { values, setValues, bind };
}

export const Stats = ({ items }) => (
  <div className="grid">
    {Object.entries(items).map(([k, v]) => <div className="card stat" key={k}>{k}<strong>{v}</strong></div>)}
  </div>
);

export function Table({ columns, rows, rowKey }) {
  return (
    <table>
      <thead><tr>{columns.map(([h]) => <th key={h}>{h}</th>)}</tr></thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row[rowKey]}>{columns.map(([h, cell]) => <td key={h} data-label={h}>{cell(row)}</td>)}</tr>
        ))}
      </tbody>
    </table>
  );
}
