# University Technology Festival (CSC336, P24, Tasks 1 and 2)

MongoDB, Express, React and Node. One server serves both the API (`/api`) and the React app.

## Run locally (Node 22.9+)

1. `npm install`
2. Copy `.env.example` to `.env` and fill it in. Passwords need 8+ characters.
3. `npm test`
4. `npm run seed` (once, on an empty database; set `PART_EMAIL` and `PART_PASSWORD` too if you want a demo participant)
5. `npm run build && npm start`, then open http://localhost:4000

## Deploy (HTTPS)

1. Create a free MongoDB Atlas cluster and a database user; allow your host under Network Access.
2. Put the Atlas connection string (with a database name, e.g. `/festival`) in your local `.env`
   and run `npm run seed`. This fills the live database.
3. Run `npm install` once and commit `package-lock.json`. Push to `main` in a **private** GitHub repository.
4. On Render, create a Blueprint from the repository (`render.yaml`) and enter the secret variables.
   Keep a single instance.
5. In a fresh private window, check every role over the `https://` URL.

Never commit `.env`.

## Views

| View | Path | Who |
|---|---|---|
| Home | `/` | everyone |
| Events | `/events` | everyone |
| Event Details | `/events/CODE` | everyone (drafts: owner and admin) |
| Sign In | `/signin` | visitors |
| Register | `/register` | visitors (creates participants only) |
| Participant Dashboard | `/dashboard` | participant |
| My Profile | `/profile` | participant; judge (read-only) |
| Organizer Dashboard | `/organizer` | organizer |
| Manage Events | `/organizer/events` | organizer |
| My Teams | `/teams` | participant |
| Team | `/teams/ID` | members of that team |
| Invitations | `/invitations` | participant |
| Notices | `/notices` | participant |
| Registrations | `/organizer/events/CODE/registrations` | the event's owner only |
| Admin Dashboard | `/admin` | administrator |
| Users | `/admin/users` | administrator |

## Demo data

First date 2027-03-10, clock 2027-03-01 10:00 PKT, two organizers, eight published events
(both formats; Closed, Upcoming and Open).

## Decisions where the brief is silent

- The administrator is created from `ADMIN_EMAIL` / `ADMIN_PASSWORD`.
- Judges see their identity on My Profile.
- Editing a published, not-yet-opened event must keep its opening time after the festival clock.
- The administrator reaches drafts from a list on Admin Dashboard.
- "Profile ID" is taken from `PROFILE_ID` (default P24).
- Times are stored as Pakistan-time strings to the minute.
- Rule-checking writes are serialised in the server process, so run one instance only.

## Task 2: registration

Every rule of the Task 2 brief is listed in [RULES.md](RULES.md) with the code that enforces it and the test that checks it.
Rules live in `server/registry.js`; `npm test` runs them against an in-memory store.

Extra decisions where the brief is silent:

- A team name need not be unique; teams are identified by competition code plus name.
- Joining/leaving a team and invitation expiry create no notice (the brief lists none).
- An invitation to someone already on another team in that competition is refused when sent.
- Entering a competition as an individual, or a workshop as a team, is refused.
- The administrator does not see per-event registrations (only organizers, for their own events).

## LOGIN DETAILS

PROFILE_ID: P24
PORT: 4000

ADMIN
EMAIL: admin@test.com
PASSWORD: admin12345

ORG1
EMAIL: orgone@test.com
PASSWORD: org67899

ORG2
EMAIL: orgtwo@test.com
PASSWORD: org12345