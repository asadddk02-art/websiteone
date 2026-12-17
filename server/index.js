'use strict';
const { connect } = require('./mongoStore');
const { createService } = require('./service');
const { createApp } = require('./app');
const { ensureAdmin } = require('./bootstrap');

(async () => {
  const { store } = await connect(process.env.MONGODB_URI);
  const service = createService(store, { profileId: process.env.PROFILE_ID || 'P24' });
  await ensureAdmin(service, store, process.env);
  const port = process.env.PORT || 4000;
  createApp(service).listen(port, () => console.log(`Listening on port ${port}`));
})().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
