'use strict';
// In-memory stand-in for server/mongoStore.js, used by the tests only.
function memoryStore() {
  const users = [];
  const events = [];
  const sessions = new Map();
  let festival = null;
  let id = 0;
  const cols = {};
  const copy = (x) => (x ? { ...x } : null);
  return {
    findUserByEmail: async (email) => copy(users.find((u) => u.email === email)),
    findUserById: async (userId) => copy(users.find((u) => u.id === userId)),
    listUsers: async () => users.map(copy),
    createUser: async (data) => { const u = { id: String(++id), ...data }; users.push(u); return copy(u); },
    updateUser: async (userId, c) => copy(Object.assign(users.find((u) => u.id === userId), c)),
    listEvents: async () => events.map(copy),
    findEvent: async (code) => copy(events.find((e) => e.code === code)),
    createEvent: async (data) => { events.push({ ...data }); return copy(data); },
    updateEvent: async (code, c) => copy(Object.assign(events.find((e) => e.code === code), c)),
    getFestival: async () => copy(festival),
    saveFestival: async (f) => { festival = { ...f }; return copy(festival); },
    col: (name) => {
      const rows = cols[name] || (cols[name] = []);
      const match = (r, f) => Object.entries(f).every(([k, v]) => r[k] === v);
      return {
        all: async () => structuredClone(rows),
        where: async (f) => structuredClone(rows.filter((r) => match(r, f))),
        insert: async (d) => { rows.push(structuredClone(d)); },
        update: async (rid, c) => { Object.assign(rows.find((r) => r.id === rid), structuredClone(c)); },
      };
    },
    createSession: async (s) => { sessions.set(s.tokenHash, { ...s }); },
    findSession: async (h) => copy(sessions.get(h)),
    deleteSession: async (h) => { sessions.delete(h); },
  };
}
module.exports = { memoryStore };
