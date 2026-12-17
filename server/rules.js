'use strict';
// Pure festival rules. All times are Pakistan time (UTC+05:00, no DST) stored as
// "YYYY-MM-DDTHH:mm" strings, so plain string comparison is chronological.

const FORMATS = ['Workshop', 'Competition'];
const STATES = ['Closed', 'Upcoming', 'Open']; // assigned default catalog order
const DIVISIONS = ['A', 'B', 'C'];
const SORTS = ['default', 'fee_asc', 'fee_desc', 'closes_asc', 'closes_desc'];
const PAGE_SIZE = 6;

class Rejected extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

const reject = (message, status) => { throw new Rejected(message, status); };

function text(value, label) {
  const v = typeof value === 'string' ? value.trim() : '';
  if (!v) reject(`${label} is required.`);
  return v;
}

function isDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

function dateTime(value, label) {
  const ok = typeof value === 'string'
    && /^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/.test(value)
    && isDate(value.slice(0, 10));
  if (!ok) reject(`${label} must be a valid date and time (to the minute).`);
  return value;
}

function addDays(date, n) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

const festivalDates = (firstDate) => [0, 1, 2].map((n) => addDays(firstDate, n));

function wholeNumber(value, label, min, max) {
  const n = typeof value === 'number' ? value
    : typeof value === 'string' && /^\d+$/.test(value.trim()) ? Number(value) : NaN;
  if (!Number.isInteger(n) || n < min || n > max) {
    reject(`${label} must be a whole number from ${min} to ${max}.`);
  }
  return n;
}

function stateOf(event, clock) {
  if (!event.published) return 'Draft';
  if (clock < event.opensAt) return 'Upcoming';
  return clock < event.closesAt ? 'Open' : 'Closed';
}

function checkWindow(event, firstDate) {
  if (!(event.opensAt < event.closesAt)) reject('Opening time must precede closing time.');
  if (!(event.closesAt < `${firstDate}T00:00`)) {
    reject(`Closing time must be strictly before 00:00 on the first festival date (${firstDate}).`);
  }
}

/** Validates the editable fields of an event and returns them normalised. */
function eventFields(input, firstDate) {
  const event = {
    title: text(input.title, 'Title'),
    description: text(input.description, 'Description'),
    format: FORMATS.includes(input.format) ? input.format : reject('Format must be Workshop or Competition.'),
    capacity: wholeNumber(input.capacity, 'Capacity', 1, 30),
    fee: wholeNumber(input.fee, 'Entry fee (PKR)', 0, 5500),
    opensAt: dateTime(input.opensAt, 'Opening time'),
    closesAt: dateTime(input.closesAt, 'Closing time'),
  };
  checkWindow(event, firstDate);
  return event;
}

function eventCode(value) {
  if (typeof value !== 'string' || !/^[A-Z0-9]+$/.test(value)) {
    reject('Code must contain only uppercase English letters and digits.');
  }
  return value;
}

/**
 * P24 constraint: among published workshops with the same fee, at most two
 * registration windows [opensAt, closesAt) may cover any instant.
 * `others` are all events; `candidate` is the record as it would be published.
 */
function checkPublicationLimit(candidate, others) {
  if (candidate.format !== 'Workshop') return;
  const peers = others.filter((e) => e.published && e.format === 'Workshop'
    && e.fee === candidate.fee && e.code !== candidate.code);
  const all = [...peers, candidate];
  // The number of open windows only rises at an opening instant.
  for (const { opensAt: instant } of all) {
    const open = all.filter((e) => e.opensAt <= instant && instant < e.closesAt);
    if (open.length > 2) {
      reject(`Publication limit: at most two published workshops with entry fee PKR ${candidate.fee} may be `
        + `open at once. ${open.map((e) => e.code).join(', ')} would all be open at ${instant.replace('T', ' ')}.`, 409);
    }
  }
}

const compareText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const byClosingThenCode = (a, b) => compareText(a.closesAt, b.closesAt) || compareText(a.code, b.code);

/** Search, filter, sort and paginate the public catalog. */
function catalog(events, clock, query = {}) {
  const search = String(query.search ?? '').trim().toLowerCase();
  const format = FORMATS.includes(query.format) ? query.format : '';
  const state = STATES.includes(query.state) ? query.state : '';
  const sort = SORTS.includes(query.sort) ? query.sort : 'default';

  const matches = events
    .filter((e) => e.published)
    .map((e) => ({ ...e, state: stateOf(e, clock) }))
    .filter((e) => e.title.toLowerCase().includes(search)
      && (!format || e.format === format)
      && (!state || e.state === state));

  if (sort === 'default') {
    matches.sort((a, b) => STATES.indexOf(a.state) - STATES.indexOf(b.state) || byClosingThenCode(a, b));
  } else {
    const [field, direction] = sort.split('_');
    const sign = direction === 'asc' ? 1 : -1;
    matches.sort((a, b) => {
      const primary = field === 'fee' ? a.fee - b.fee : compareText(a.closesAt, b.closesAt);
      return sign * primary || compareText(a.code, b.code);
    });
  }

  const pages = Math.max(1, Math.ceil(matches.length / PAGE_SIZE));
  const requested = Number.parseInt(query.page, 10);
  const page = Math.min(pages, Math.max(1, Number.isNaN(requested) ? 1 : requested));
  return { total: matches.length, page, pages, items: matches.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE) };
}

const nextDeadlines = (events, clock) => events
  .filter((e) => e.published && e.closesAt > clock)
  .sort(byClosingThenCode)
  .slice(0, 3);

function stateCounts(events, clock) {
  const counts = { Draft: 0, Upcoming: 0, Open: 0, Closed: 0 };
  for (const e of events) counts[stateOf(e, clock)] += 1;
  return counts;
}

module.exports = {
  FORMATS, STATES, DIVISIONS, PAGE_SIZE, Rejected, reject, text, isDate, dateTime, addDays,
  festivalDates, stateOf, checkWindow, eventFields, eventCode, checkPublicationLimit,
  byClosingThenCode, catalog, nextDeadlines, stateCounts,
};
