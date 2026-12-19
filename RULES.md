# Task 2 rule checklist (CSC336 / P24)

Code is in `server/registry.js` unless noted. Tests: `tests/registration.test.js` (R-numbers), `tests/http.test.js`.

| # | Rule from the brief | Where enforced | Test |
|---|---|---|---|
| R1 | Workshops are entered individually, competitions by teams; each entry takes one place | `enter` (workshop: members=[user]; competition needs `teamId`) | R1 |
| R1 | Participants see vacancies, queue size, own status; request a place or join the waiting list; review confirmations and remaining allowance | `eventRegistration`, `participantRegistrations`; UI: event page panel, dashboard | R1, R3 |
| R2 | A participant may form a named team (becomes captain) only while a published competition is open | `createTeam` | R2 |
| R2 | Captain counts toward max 5 members | `respond` (accept refused at 5) | R2 team size |
| R2 | One team per competition, different teams in different competitions | `createTeam`, `invite`, `respond` use `teamOf` | R2 |
| R2 | Teams identifiable by competition code with captain, accepted roster, outstanding invitations, registration status | `teamView`, `/teams`, `/teams/:id` | R2, R14 |
| R3 | Up to 5 confirmed entries per participant, closed events included; team confirmation counts for every member | `confirmedCount`, `blockers` | R3 |
| R3 | Full event stays open for waiting until close; a valid entry may wait even if a member is at the limit; waiting uses no allowance | `enter` (`placeAvailable` only checks the limit when a place is free) | R3 |
| R3 | When a place is available, decline if anyone on the entry is at the limit | `enter` | R3, R3 team |
| R4 | Organizers inspect only their own events: capacity, occupancy, vacancies, queue, ordered claims, rosters, status, every blocking member | `organizerRegistrations` (404 for other owners, 403 for other roles) | R4 |
| R4 | Eligible waiting entries precede new applicants; no place stays vacant while an eligible claim exists | `enter` (`eligibleWaiting`), `settle` | R4 |
| R5 | Only the captain invites (by email, registered participants) or revokes; no duplicate outstanding invitation; invitation reserves no place; only the recipient accepts or declines | `invite`, `revoke`, `respond` | R5 |
| R5 | Invitees notified of invitations and revocations; captains of acceptances and refusals | `note` calls in the same functions | R5 |
| R6 | Before close, entrant / recorded captain / event owner may withdraw an active entry; owner must give a reason | `withdraw` | R6 |
| R6 | After a withdrawal, all eligible waiting claims in open events are settled without displacing confirmations; lowest fee first, ties by code as text | `settle` | R6 (fee, text-order, never-displaced) |
| R7 | Only the captain enters a team, all 3-5 accepted members together; events accept entries only while open | `enter` | R7 |
| R7 | Simultaneous requests treated equally; duplicates never make a second active entry | `serial` queue and `withLock` in `service.js`; `clash` check | R7 |
| R7 | Invalid or unauthorized actions leave all records unchanged | validate-then-commit `Unit` | every `rejects()` asserts an identical snapshot |
| R8 | History keeps entry ID, event, original roster and captain, submission time, confirmation time, status; promotion keeps ID and submission time | `entryView`, `confirm` | R8, R6 promotion |
| R9 | Division C, then B, then A; earlier request first even within one minute (sequence number); blocked entries keep position | `waiting` sorts by division rank then `seq` | R9 (both), R4 |
| R10 | Joining or forming a team expires the participant's other pending invitations for that competition; records separate received/sent and keep competition, team, sender, recipient, time, outcome | `createTeam`, `respond`; `myInvitations` | R10, R5 |
| R11 | Confirmation or waiting locks roster/captaincy and expires the team's invitations; both are active; nobody in two active entries for one event | `lockTeam`, `isActive`, `clash` | R11, R7 |
| R11 | Withdrawal unlocks; only a confirmed entry releases a place and allowance; repeating a withdrawal does nothing; fresh entry gets new ID and no old priority | `withdraw`, new `seq` per entry | R6, R11 |
| R12 | Entrants get initial decision, promotion, withdrawal (with reason), waiting-list expiry; one dated notice per recipient per change; none for rejected or repeated actions | `notifyEntry`, `note` | R12 |
| R12 | Mark notices read; read status and unread counts persist | `markRead`, `markAllRead`, `/me` unread | R12 |
| R13 | Members leave while unlocked; captain must transfer first; membership changes only in open registration | `leave`, `transfer` | R13 |
| R13 | Festival clock governs; at each closing time invitations and waiting entries expire, waiting teams unlock, confirmations stand; every closing crossed by an advance applies | `closeEvents` (idempotent, also run on every read/write) called from `advanceClock` | R13 (x2) |
| R14 | Outcomes current on refresh; role-based access; mobile navigation; direct links | `Cache-Control: no-store`, `PROTECTED` routes and SPA fallback, wrapping nav | R14, http tests |
| R15 | Deploy over HTTPS, push same version to `main`, leave a workshop and competition open, submit URLs/commit/credentials privately, no credentials in GitHub | **Manual steps, see README "Deploy"**. Demo data leaves API201, DB220 (workshops) and CTF200 (competition) open | not testable here |
