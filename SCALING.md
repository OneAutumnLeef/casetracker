# Scaling CaseTracker to a full batch (~500 students) — Supabase edition

This doc explains the architecture decisions and the honest free-tier math.
The README has the setup checklist; this is the "why".

## Why Postgres/Supabase fits this app

The v2 Firebase design had to fight Firestore on four fronts: read-quota
billing (50K/day, re-billed per listener reattach), no relational integrity
(client transactions + GC jobs to fake it), popup-only OAuth that broke on
iOS PWAs, and rules that couldn't protect individual fields. Postgres
dissolves all four:

| Concern | Firestore (v2) | Supabase (v3) |
|---|---|---|
| One team per person per comp | Client `runTransaction` on a teams map | `unique (competition_id, member_id)` — a database constraint. Team size and lock are checked by a trigger on every way into a team |
| Deleted member cleanup | Scheduled ghost-GC job with race hazards | FK `on delete cascade` — instant, atomic, free |
| Attribution / audit | Rules check a client-supplied `updatedBy` | Triggers stamp `auth.uid()` and write every change, deletions included, to `audit_log` with the old row |
| Claim hijack (uid/email fields) | Impossible to field-gate inside a map doc | Only `claim_profile()` can link a name, and a name imported with an email only opens to that email |
| Admin/destructive ops | Rules + `get()` lookups per write | RLS policies + `security definer` RPCs |
| Sign-in | Popup (broken in iOS standalone PWAs) | Same-window redirect OAuth (PKCE) — works everywhere |
| Read quota | 50K reads/day, resets 12:30 PM IST | No read metering — limits are connections/egress/storage |
| Offline | IndexedDB cache + write queue | None — offline is read-only (banner says so honestly) |

The one genuine regression: **no offline write queue**. Firestore quietly
queued writes on flaky wifi; Supabase writes fail while offline. The app
shows an explicit offline banner instead of pretending.

## Free-tier math

**The limits** (Supabase free plan): 5 GB egress a month, plus 5 GB of cached
egress (the calendar file); 200 realtime connections; 100 realtime messages a
second, averaged over the last minute, and 2 million a month; 500 MB of
database. Each change sent to a subscriber is one message. Over a monthly
limit, Supabase emails, allows a grace period, then restricts the project until
the next billing cycle. Over the message rate it closes channels at once.

**How it was measured.** On 18 December 2026, against a local stand-in for
Supabase (the real database schema in PGlite, a fake REST and realtime server),
never the live project. A made-up batch: 500 people, 150 open competitions (250
archived), 572 teams, 1,504 places, about 2,500 interests. The app's own
`services.js` ran in Node with supabase-js and real sockets, up to 200 students
at once; a headless browser ran the built app. Scripts and raw results are not
in the repo; the numbers below are what they printed.

### How the app loads and stays live

Before December 2026 every client was subscribed to every change, and every
open, every return to the tab and every reconnect loaded the whole board. On the
new database (after the migration) that changed:

- **The first open on a device** loads everything once: 126 KB compressed
  (1.05 MB raw), 11 requests. It was 160 KB (1.36 MB) on every open.
- **After that, only what changed.** The app keeps a copy on the device (about
  1 MB of browser storage, per account, removed on sign-out and after ten
  unused days). Opening again, coming back to the tab or reconnecting asks for
  people and competitions changed since the last look (`updated_at`), and for
  `board_activity`: one row per competition with the time its teams, places or
  interests last changed, set by triggers when a change is saved. Only those
  competitions' boards are reloaded. Deletions are caught by counting people
  and competitions, and by reloading a changed board whole. The two minutes
  before the last look are always read again, for saves still in flight then.
  - Opening again with the copy: 3.6 KB, 10 requests (browser: 3.0 KB). Before: 164 KB.
  - Back after 65 s away, with 3 changes in 2 competitions and a profile edit: 10 KB.
  - A dropped connection: 2 KB, 11 KB when a big competition changed. Before:
    160 KB for every client at the same moment.
  - In all three cases the app was compared with the database afterwards, every
    team, place, interest, name and bio, a removed person included: identical.
- **Live only for what is on screen.** A competition page is live for its
  competition, a team page for its team's competition, My season for the
  person's own teams. Lists, people and the season map are not live; moving
  between pages loads what changed, at most every three minutes. Opening a
  competition page checks whether its board moved (0.2 KB) and reloads it if
  so (0.7 KB for a typical competition, 4 to 6 KB for the busiest).
- **Messages per change**, 120 tabs open on the pages people use on a deadline
  evening: the sync updating a busy competition 7, a team change 3, an interest
  5, someone joining or leaving 7, a profile edit 0, importing 100 people 0.
  Before: 120 for every change, and 12,000 for the import, which on the real
  service closes every channel and makes every client reload.
- **A rush** (100 students, a quarter of them away, acting every 8 to 25 s for
  two minutes, mostly on 6 competitions: 692 saved changes, about 6 a second,
  several times a real deadline evening): 2,017 messages, at most 21 a second
  averaged over a minute, no disconnects. Before, 160 students in the same rush:
  145 a second within 50 s, disconnected three times, and each time every client
  reloaded everything (27 MB in 50 s).
- **Connections.** A tab hidden for 60 s, or on screen but untouched for 15
  minutes, lets go of its connection; the next touch reconnects and loads what
  changed.
- **The old database** keeps the old behaviour (everything live, full loads),
  so the app works before the migration is run.

### A month

A busy month: 22 ordinary days and 6, 8 or 10 deadline evenings (low, likely,
high). The other assumptions, also low / likely / high:

| | low | likely | high |
|---|---|---|---|
| Students active on an ordinary day | 40% | 60% | 85% |
| Opens (or returns after a minute away) per active student, ordinary day | 2 | 3 | 5 |
| Students active on a deadline evening | 50% | 70% | 90% |
| Opens per active student, deadline evening | 5 | 8 | 14 |
| Pages per open | 3 | 5 | 8 |
| Board changes per active student, ordinary day / deadline evening | 1 / 4 | 2 / 8 | 4 / 15 |
| Tabs on screen at once, deadline evening | 50 | 100 | 200 |
| Changes a second in the busiest five minutes | 0.5 | 1.5 | 3 |
| Competitions the sync changes a day | 50 | 100 | 200 |
| Full loads per student a month (new device, signed out, app update) | 2 | 3 | 6 |
| Extra download per open for what changed meanwhile, ordinary / deadline | 5 / 10 KB | 10 / 25 KB | 25 / 60 KB |
| Imports a month; shuffles a month | 1; 2 | 2; 5 | 4; 10 |

Response headers are counted at 0.5 KB a request and realtime messages at 1.5
times what the stand-in sends, to be safe. Whether Supabase counts compressed
bytes is not documented; these are compressed.

| Limit | Before, likely | After: low | likely | high |
|---|---|---|---|---|
| Egress, 5 GB a month | 10.8 GB (216%) | 0.5 GB (9%) | 2.0 GB (39%) | 10.2 GB (203%) |
| Realtime messages, 2 million a month | 2.7 million (136%) | 21,000 (1%) | 149,000 (7%) | 886,000 (44%) |
| Realtime messages, 100 a second | 150 (150%) | 1 (1%) | 8 (8%) | 33 (33%) |
| Connections, 200 | 120 (60%) | 50 (25%) | 100 (50%) | 200 (100%) |
| Database, 500 MB | | about 50 MB (10%) | about 60 MB (12%) | about 200 MB (40%) |
| Edge Function calls, 500,000 | 0 | 0 | 0 | 0 |

- **Egress** in the likely month: 1.2 GB opening the app, 0.4 GB pages, 0.3 GB
  realtime. The high case is over: 10 deadline evenings with 90% of the batch
  opening the app 14 times each. Watch Usage in the dashboard after the first
  busy week (HANDOVER.md).
- **Connections** reach 200 only if 200 people look at the app at the same
  moment. Tab 201 still works, without live updates, and catches up when it
  opens a page or reconnects.
- **Database:** the made-up batch is 12 MB. The audit log keeps the newest 20,000
  changes (20 to 40 MB normally, 160 MB if every entry were the largest allowed).
  Supabase's own tables add some 30 MB. Next year's batch doubles the people.
- **The calendar file** is 13 KB (32 flagship deadlines) and counts against the
  separate cached egress: 0.2 GB a month likely, 3.7 GB if 400 people's calendars
  fetched it every hour.
- **Sign-ins** are monthly active users: about 500 of 50,000.

**The way up** is Supabase Pro (about $25 a month): 250 GB egress, 5 million
realtime messages a month, far higher connection and per-second limits, no
pausing and daily backups. It is needed only if the high case happens: watch egress and peak
connections in the dashboard during the first busy month.

- **Pausing:** projects pause after about a week without activity. The hourly
  sync prevents that, **as long as it runs**. GitHub switches scheduled jobs off
  after 60 days without a commit in a public repo, which is what happened on
  3 September 2026. The sync now renews itself; HANDOVER.md has the monthly check.
- **Query cost:** access rules are evaluated once per query. Before December
  2026 they ran once per row, and the queries behind one page load took about
  20 times as long (1,600 ms against 80 ms on the same test machine).

**Not tested:** the real Supabase realtime server (filtered deletions follow
its documentation; real messages carry more bytes than the stand-in's), 500
clients at once (this computer had memory for 200 simulated students at most,
so counts were scaled), the database's locks under truly parallel saves (the
test database runs one connection at a time), and how phones' browsers treat
1 MB of stored data (if they clear it, the next open is a full load).

## Concurrency

- Every way into a team goes through one function, `place_member`. It locks the
  person, then the team, so two people racing
  for one seat queue up and the second is told it is full. Space and lock are
  checked *before* the old place is given up, so a refused move changes nothing.
  (Until December 2026 the old place went first, and a refused move left the
  person in no team.)
- `apply_team_assignments`: auto-balance only adds people; shuffle reseats the
  people it was given and leaves anyone who joined meanwhile where they are. If
  a seat has gone, they get another team. Locked teams are skipped.
- `merge_members` (duplicate people) is one transaction, exposed in the
  Admin page.
- Every save that changes a board also stamps that competition's row in
  `board_activity`, as it commits. Two saves in one competition wait for each
  other there for a moment; saves in different competitions never do. Two admin
  actions that each change several competitions at once (merging people) could
  deadlock there; Postgres then cancels one, and it can simply be run again.
- The locking was reviewed, not load-tested: the test database runs one
  connection at a time.

## Security model

Community trust **inside** the institute: any signed-in account that matches the
email pattern can add and edit competitions, and add people and teams. A team
is edited by the people in it, and a linked profile by its owner. That is the
product. It is the whole institute domain, not only the batch. What the database
guarantees regardless of the client:

1. **Every change is attributed, deletions too.** `audit_log` holds who, when and
   the old row. Only triggers write it, only admins read it, and nobody can edit
   it. Routine sync updates are left out.
2. **One request cannot touch more than 20 rows** unless it comes from an admin.
   A determined vandal can still send many small requests; the log and a ban
   are the answer to that.
3. **Archiving, importing lists, merging, settings and batches are admin-only.**
   So are auto-balance and shuffle, and deleting a competition that has other
   people's teams in it. A team is deleted, locked or given a stage only by the
   people on it or an admin.
4. **Names can't be taken.** A name imported with an email only opens to that
   email, and unlinking never erases it. Names imported *without* an email are
   first come, first served, so import emails.
5. **Teams are private and ask-first.** Nobody gets into a team unless it agrees,
   so its links, tasks and requests stay with it (admins see links and tasks).
   Open doors: an empty team, and one that switched `open_join` on. Adding the
   competition gives no say over its teams, and making a team gives one only
   until somebody else gets in; otherwise anyone could set up empty teams, wait
   for rivals to fill them and walk in. Two limits: a name imported without an
   email can be claimed by anyone, along with its seat in a team; and a team's
   `notes` field is readable by everyone, as it always was.
6. **Bans** block reads and writes. DELETE events carry only row ids and skip
   the access rules, so an open tab of a banned account still sees ids of deleted
   rows until it closes.
7. **Settings that could lock people out are checked when saved:** a broken email
   pattern, one that fits no linked student, one that shuts out the admin saving
   it, an empty admin list, or a minimum version more than one step up.

There is deliberately **no in-app admin bootstrap**: the migration script
creates `app_config` with the deployer's email. Between running `schema.sql` and
that script, a new project is open to any Google account, so do them together
and set the email pattern before importing anyone. Backups are AES-256-GCM
encrypted because the repo is public; the workflow refuses to run without
`BACKUP_KEY`.

## Cutover from the Firebase version

Old Firestore clients and the new Supabase client are **completely separate
stacks**, which makes this cutover far gentler than the v1→v2 Firestore one:

1. Supabase project + schema + Google provider + secrets (README steps 1–5).
2. `node scripts/migrate-to-supabase.mjs --admin-email you@…` — reads the
   legacy Firestore (v1 or v2 model), merges duplicate comps, drops ghost
   references, imports everything. **Firestore is not modified.**
3. `npm run deploy` — the new bundle only talks to Supabase.
4. Announce "reload the app". Stale tabs keep talking to Firestore under its
   old open rules — annoying (their edits land in the dead database) but
   bounded: GitHub Pages serves the new bundle within ~10 minutes to any
   fresh navigation, and the service-worker cache was bumped. To hard-stop
   stragglers, publish deny-all Firestore rules a day later; to fold in any
   edits from the gap, re-run the migration with `--force` before real
   Supabase usage starts (it refuses by default once `migrated_at` is set).
5. After a quiet week: remove the `firebase` dependency and delete the
   Firestore database.

## Day-1 onboarding (claim week)

- Bulk-import the roster **with emails** — those people are auto-claimed on
  first sign-in; no rush at all.
- Claims are atomic: duplicate names show section + background in the claim
  list. A taken name, or one reserved for another email, is refused with a reason.
- Duplicates happen anyway → Admin page → Merge duplicates (one transaction).
- Check `email_pattern` covers the addresses the batch uses.
- Next year: [HANDOVER.md](HANDOVER.md).
