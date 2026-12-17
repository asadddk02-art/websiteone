'use strict';
// Creates the single administrator from environment variables if none exists.
async function ensureAdmin(service, store, env) {
  if ((await store.listUsers()).some((u) => u.role === 'admin')) return;
  if (!env.ADMIN_EMAIL || !env.ADMIN_PASSWORD) {
    console.warn('No administrator exists. Set ADMIN_EMAIL and ADMIN_PASSWORD and restart.');
    return;
  }
  await service.createAccount(
    { name: env.ADMIN_NAME || 'Administrator', email: env.ADMIN_EMAIL, password: env.ADMIN_PASSWORD }, 'admin',
  );
}
module.exports = { ensureAdmin };
