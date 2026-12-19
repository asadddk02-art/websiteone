'use strict';
const mongoose = require('mongoose');

require('node:dns').setServers(['8.8.8.8', '1.1.1.1']);

const { Schema, model } = mongoose;

const User = model('User', new Schema({
  name: { type: String, required: true },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  passwordHash: { type: String, required: true },
  role: { type: String, required: true, enum: ['admin', 'organizer', 'judge', 'participant'] },
  university: String,
  division: { type: String, enum: ['A', 'B', 'C'] },
}));

const Event = model('Event', new Schema({
  code: { type: String, required: true, unique: true, immutable: true },
  title: { type: String, required: true },
  description: { type: String, required: true },
  format: { type: String, required: true, enum: ['Workshop', 'Competition'] },
  capacity: { type: Number, required: true, min: 1, max: 30 },
  fee: { type: Number, required: true, min: 0, max: 5500 },
  opensAt: { type: String, required: true },
  closesAt: { type: String, required: true },
  published: { type: Boolean, default: false },
  ownerId: { type: String, required: true, immutable: true },
}));

const Festival = model('Festival', new Schema({
  _id: String,
  title: String,
  firstDate: String,
  clock: String,
  datesLocked: Boolean,
}));

const Session = model('Session', new Schema({
  tokenHash: { type: String, required: true, unique: true },
  userId: { type: String, required: true },
  expiresAt: { type: Date, required: true, expires: 0 },
}));

// Registration data (teams, invitations, entries, notices) is stored as schema-less documents with our own `id`.
const COLLECTIONS = ['teams', 'invitations', 'entries', 'notices'];
const models = Object.fromEntries(COLLECTIONS.map((name) => [name,
  model(`Reg_${name}`, new Schema({ id: { type: String, required: true, unique: true } }, { strict: false, collection: `reg_${name}` })),
]));
const clean = (doc) => { if (!doc) return null; const { _id, __v, ...rest } = doc; return rest; };
const collection = (name) => {
  const M = models[name];
  return {
    all: async () => (await M.find().lean()).map(clean),
    where: async (filter) => (await M.find(filter).lean()).map(clean),
    insert: async (doc) => { await M.create(doc); },
    update: async (id, changes) => { await M.updateOne({ id }, { $set: changes }); },
  };
};

const plain = (doc) => {
  if (!doc) return null;
  const { _id, __v, ...rest } = doc;
  return { id: String(_id), ...rest };
};
const eventOf = (doc) => {
  if (!doc) return null;
  const { id, ...rest } = plain(doc);
  return rest;
};

const Lock = model('Lock', new Schema({ _id: String, owner: String, expiresAt: Date }));

async function withLock(fn) {
  const owner = new mongoose.Types.ObjectId().toString();
  for (let attempt = 0; ; attempt += 1) {
    try {
      await Lock.deleteOne({ _id: 'rules', expiresAt: { $lt: new Date() } });
      await Lock.create({ _id: 'rules', owner, expiresAt: new Date(Date.now() + 30000) });
      break;
    } catch (error) {
      if (error.code !== 11000) throw error;
      if (attempt >= 50) throw new Error('The server is busy. Please try again.');
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  try {
    return await fn();
  } finally {
    await Lock.deleteOne({ _id: 'rules', owner });
  }
}

const store = {
  withLock,
  findUserByEmail: async (email) => plain(await User.findOne({ email }).lean()),
  findUserById: async (id) => (mongoose.isValidObjectId(id) ? plain(await User.findById(id).lean()) : null),
  listUsers: async () => (await User.find().lean()).map(plain),
  createUser: async (data) => plain((await User.create(data)).toObject()),
  updateUser: async (id, changes) => plain(
    await User.findByIdAndUpdate(id, changes, { new: true, runValidators: true }).lean(),
  ),

  listEvents: async () => (await Event.find().lean()).map(eventOf),
  findEvent: async (code) => eventOf(await Event.findOne({ code }).lean()),
  createEvent: async (data) => eventOf((await Event.create(data)).toObject()),
  updateEvent: async (code, changes) => eventOf(
    await Event.findOneAndUpdate({ code }, changes, { new: true, runValidators: true }).lean(),
  ),

  async getFestival() {
    const doc = await Festival.findById('festival').lean();
    if (!doc) return null;
    const { _id, __v, ...rest } = doc;
    return rest;
  },
  async saveFestival({ title, firstDate, clock, datesLocked }) {
    await Festival.updateOne({ _id: 'festival' }, { title, firstDate, clock, datesLocked }, { upsert: true });
    return { title, firstDate, clock, datesLocked };
  },

  col: collection,

  createSession: async (data) => { await Session.create(data); },
  findSession: async (tokenHash) => Session.findOne({ tokenHash }).lean(),
  deleteSession: async (tokenHash) => { await Session.deleteOne({ tokenHash }); },
};

async function connect(uri) {
  if (!uri) throw new Error('MONGODB_URI is not set.');
  await mongoose.connect(uri);
  await Promise.all([User.init(), Event.init(), Session.init(), ...Object.values(models).map((M) => M.init())]); // build unique indexes
  return { store, close: () => mongoose.disconnect() };
}

module.exports = { connect };
