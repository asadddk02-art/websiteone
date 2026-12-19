'use strict';
// Builds the demo festival THROUGH the service, so every rule applies to it.
const { ensureAdmin } = require('./bootstrap');

const FIRST_DATE = '2027-03-10';
const SETUP_CLOCK = '2027-01-01T09:00';
const DEMO_CLOCK = '2027-03-01T10:00'; // more than seven days before the festival

// code, organizer index, title, format, capacity, fee, opens, closes
const EVENTS = [
  ['WEB101', 0, 'React Foundations', 'Workshop', 30, 1000, '2027-02-01T09:00', '2027-02-20T17:00'],
  ['UIX110', 1, 'Interface Design Basics', 'Workshop', 25, 500, '2027-02-05T09:00', '2027-02-25T17:00'],
  ['CTF200', 1, 'Capture the Flag', 'Competition', 20, 2500, '2027-02-10T09:00', '2027-03-05T18:00'],
  ['API201', 0, 'REST APIs with Express', 'Workshop', 30, 1500, '2027-02-15T09:00', '2027-03-04T17:00'],
  ['DB220', 0, 'MongoDB Data Modelling', 'Workshop', 30, 1500, '2027-02-20T09:00', '2027-03-06T17:00'],
  ['CODE300', 1, 'Speed Programming', 'Competition', 30, 1000, '2027-03-02T09:00', '2027-03-07T17:00'],
  ['ML310', 1, 'Machine Learning Lab', 'Workshop', 15, 3000, '2027-03-03T09:00', '2027-03-08T17:00'],
  ['HACK400', 0, 'Campus Hackathon', 'Competition', 30, 5500, '2027-03-04T09:00', '2027-03-09T23:59'],
];

async function seed(service, store, env) {
  const missing = ['ADMIN_EMAIL', 'ADMIN_PASSWORD', 'ORG1_EMAIL', 'ORG1_PASSWORD', 'ORG2_EMAIL', 'ORG2_PASSWORD']
    .filter((k) => !env[k]);
  if (missing.length) throw new Error(`Set these variables before seeding: ${missing.join(', ')}`);
  if (await store.getFestival()) throw new Error('A festival already exists; seed only an empty database.');

  await ensureAdmin(service, store, env);
  const admin = await store.findUserByEmail(env.ADMIN_EMAIL.trim().toLowerCase());
  if (!admin || admin.role !== 'admin') throw new Error('ADMIN_EMAIL does not match the existing administrator.');

  const organizers = [];
  for (const [n, name] of [[1, 'Organizer One'], [2, 'Organizer Two']]) {
    await service.createStaff(admin, {
      name, email: env[`ORG${n}_EMAIL`], password: env[`ORG${n}_PASSWORD`], role: 'organizer',
    });
    organizers.push(await store.findUserByEmail(env[`ORG${n}_EMAIL`].trim().toLowerCase()));
  }

  await service.saveFestival(admin, { title: 'University Technology Festival', firstDate: FIRST_DATE, clock: SETUP_CLOCK });
  for (const [code, o, title, format, capacity, fee, opensAt, closesAt] of EVENTS) {
    await service.createEvent(organizers[o], {
      code, title, format, capacity, fee, opensAt, closesAt, description: `${title}: a festival ${format.toLowerCase()}.`,
    });
    await service.publish(organizers[o], code);
  }
  await service.advanceClock(admin, { clock: DEMO_CLOCK });

  // Optional dedicated participant for the submission (credentials come from the environment, never from Git).
  if (env.PART_EMAIL && env.PART_PASSWORD) {
    await service.register({
      name: 'Demo Participant', email: env.PART_EMAIL, password: env.PART_PASSWORD, university: 'NUST', division: 'B',
    });
  }
}

module.exports = { seed, FIRST_DATE, DEMO_CLOCK };
