'use strict';
const { connect } = require('../server/mongoStore');
const { createService } = require('../server/service');
const { createApp } = require('../server/app');
const { ensureAdmin } = require('../server/bootstrap');

let ready;
async function start() {
  const { store } = await connect(process.env.MONGODB_URI);
  const service = createService(store, { profileId: process.env.PROFILE_ID || 'P24' });
  await ensureAdmin(service, store, process.env);
  return createApp(service);
}

module.exports = async (req, res) => {
  try {
    ready = ready || start();
    const app = await ready;
    return app(req, res);
  } catch (error) {
    ready = undefined;
    console.error(error.message);
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify({ error: 'The server could not reach the database.' }));
  }
};
