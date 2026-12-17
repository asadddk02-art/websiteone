'use strict';
const { connect } = require('./mongoStore');
const { createService } = require('./service');
const { seed } = require('./demoData');

(async () => {
  const { store, close } = await connect(process.env.MONGODB_URI);
  try {
    await seed(createService(store), store, process.env);
    console.log('Demo festival created.');
  } finally {
    await close();
  }
})().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
