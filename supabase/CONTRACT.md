# Database contract

What the app may read, write and call, and what it gets back. The source is
[schema.sql](schema.sql); [tests/](tests/) checks that it holds.

## How answers and errors arrive

- **† functions** return JSON: `{ok: true, …}` or `{ok: false, reason, message}`. `reason` is for code, `message` is written for a student: show it as it is. Calling them twice is safe; the second answer has `already: true`.
- **Everything else** fails with an error. Code `P0001` is one of our own sentences, safe to show. `23514` means a length or format check failed. `42501` means no permission.
- **An update or delete that the rules hide touches 0 rows and is not an error.** Ask for the rows back with `.select()` and treat an empty answer as "not allowed, or gone".
- "Everyone" below means a signed-in account that matches the email pattern and is not banned. Others read nothing.
- A request from anyone but an admin may touch 20 rows at most: *"That would change 34 rows at once. Only an admin can change more than 20 in one go."*

## Tables

Columns in *italics* are set by the database; sending them is refused or ignored.

**members**: everyone reads. Everyone can add one person at a time. `name, gender, background, domain, section, color`: anyone while no account is linked to that name, then only that person and admins (*"Only Kiran Das or an admin can edit this profile."*). Only admins delete.
- `skills text[]`, `themes text[]` (up to 20, 40 characters each), `bio` (200): the linked person and admins. Not on insert: link the name first.
- `batch` (40): admins. New people get the current batch. Empty counts as the current one.
- `email`: admins, on insert only; afterwards `set_member_email`. An imported email reserves the name for that address.
- *`user_id`, `claimed_at`, `email_imported`*
- *"Only an admin can import a list of people. Add people one at a time, or send an admin the list."* · *"Only an admin can put an email on a roster entry."* · *"Link this name to your account first, then fill in skills, themes and bio."* · *"You can only edit your own skills, themes and bio."* · *"Only an admin can move someone to another batch."*

**competitions**: everyone reads, adds and edits. Deleted by an admin, or by whoever added it while every team in it is their own (see below).
- *"Other people have teams in this competition, so only an admin can delete it."* Anyone else deleting one touches 0 rows.
- `archived`: admins. *"Only an admin can archive or bring back a competition."* The sync archives what ended over 30 days ago, but leaves a competition alone for 14 days after a person changes its dates.
- `team_size`: once other people have teams in it, only an admin can make it smaller. *"Other people have teams in this competition, so only an admin can make the team size smaller."*

**teams**: everyone reads and creates.
- `name`, `registered`, `round`, `result`, `lead_id`, `notes`, `locked`, `stage`, `looking_for text[]` (10 × 40), `open_to_requests` (default true), `open_join` (default false): whoever's team it is (see below) and admins. *"Only people in this team or an admin can change that."*
- Deleted by the same people. *"Only people in this team or an admin can delete it."*
- `stage`: `forming`, `registered`, `in_rounds`, `finals`, `won`, `runner_up`, `podium`, `out`, `withdrawn`. It keeps `registered` in step: forming = no, withdrawn = unchanged, the rest = yes. Ticking `registered` moves forming to registered. Unticking it later than that: *"This team is past registration. Change its stage instead."* `round` and `result` are independent of it.
- `notes` is readable by everyone. Private things belong in links and tasks.
- *`created_by`* is empty for some teams older than December 2026.

**team_members**: everyone reads. **Nobody writes it directly**, admins included; use the functions below. One team per person per competition. *`added_by`* is the account that put the person there, empty before December 2026.

**interests**: everyone reads, adds and removes, for anyone.

**team_links**: read and written by the team and admins only. `team_id`, `label` (80), `url` (http or https, 500).
- *"A team can keep 12 links at most. Remove one first."*

**team_tasks**: read and written by the team and admins only. `team_id`, `title` (160), `kind` (`task`, `submission`, `meeting`, `round`), `due`, `assignee_id`, `done`, *`done_by`, `done_at`*. Leaving a team unassigns that person's tasks.
- *"A team can have 100 tasks at most. Delete some finished ones first."* · *"A task can only go to someone in this team."*

**team_requests**: read by the team and the person concerned, not by admins. Written only by the functions. `team_id`, `member_id`, `direction` (`request`, `invite`), `message` (200), `status` (`pending`, `accepted`, `declined`, `cancelled`), `created_by`, `answered_by`, `answered_at`. Only the latest one per team and person is kept.

**playbook_notes**: everyone reads. People write, edit and delete their own; admins delete any. `series_key` (one competition across its seasons, `hul-lime`, 80), `competition_id`, `season_year` (default this year), `result` (60), `kind` (`tip`, `format`, `experience`, `resource`), `body` (2000), `link` (http or https), *`author_member_id`*. Notes outlive the competition and the author.
- `author_name` is filled in for students. An admin may send one, to post a senior's advice.
- *"Pick your name from the roster first, then post."*

**announcements**: everyone reads until `expires_at` (default 7 days), admins always. Admins write. `body` (400), `link`, `expires_at`.

**app_config** (one row): everyone reads. Admins update `admin_emails, email_pattern, banned, dismissed_seed_keys, min_client_version`. `current_batch` changes only through `start_new_batch`.
- *"There has to be at least one admin."* · *"That email pattern is not a valid regular expression. Example: …"* · *"That pattern would lock out all 6 linked students (for example …). It has to match the whole address, like …"* · *"That would lock you out: you are not on the admin list and … does not match the pattern."* · *"The minimum version can only go up one step at a time (it is 3 now). A number higher than the live app locks everyone out."*

**sync_requests**: everyone adds `url`. Read by admins and whoever added it; `status` is `error` when the link could not be read, with the reason in `error`.

**audit_log**: admins read, nobody writes. `at`, `actor`, `actor_email`, `actor_role`, `action`, `table_name`, `row_id`, `competition_id`, `changed[]`, `old_row`. The newest 20,000 entries, 180 days at most. Requests are not logged.

`done_by`, `created_by`, `actor` and the like are account ids. Match them to `members.user_id`.

**board_activity**: everyone reads, nobody writes. `competition_id`, `changed_at`: when that competition's teams, team places or interests last changed, set by triggers when the change is saved. Ask for rows with `changed_at` after the last time you looked (less two minutes), and reload the board of those competitions only. People and competitions have `updated_at` for the same purpose; count them to notice deletions.

**Realtime:** members, competitions, teams, team_members, interests, app_config, team_tasks, team_requests. Fetch the rest when a page opens. Subscribe only to what is on screen, with a filter (`competition_id=in.(…)`, at most 100 values): every change is one message per subscriber, and the free plan allows 100 a second for the whole project. teams, team_members, interests and team_tasks log whole rows, so deletions can be filtered too; their `old` still holds only the key.

**Storage:** bucket `calendar`, file `deadlines.ics`. Public to read, written only with the service key.

## Getting into a team

Teams compete, so nobody gets in, and sees its tasks and links, unless it agrees.

**Whose team is it?** The people on it. Whoever made it (`created_by`) also counts, but only while they put everyone in it there themselves and nobody else has written tasks or links. Once somebody else joins, is accepted or is placed by an admin, a maker who is not on the team is like anybody else. `has_say(p_team_id)` answers this for the signed-in person.

| Who | Join | Add someone | Take someone out |
|---|---|---|---|
| A student | Straight in if the team is **empty**, has **`open_join`** on, or is **theirs**. Otherwise `ask-first` → `request_to_join` | To their own team | From their own team, and always themselves |
| Admin | Same | Anyone, anywhere | Anyone |

- **Whoever added the competition has no special say over its teams.** Any student can add one.
- Nobody can pull a person out of somebody else's team into their own. The person can move themselves, ask, or be invited.
- **Locked means locked**, for admins too, in both directions. Unlock first. Size is checked everywhere.
- An empty team that still holds tasks or links is not open: they belong to the people who left.
- If nobody on a team has linked their name, no one can answer a request. An admin can add the person.

## Functions

| Function | Who | Extra fields when ok | Reasons when refused |
|---|---|---|---|
| `claim_profile(p_member_id)` † | Everyone | | `signed-out` `blocked` `missing` `taken` `email-mismatch` |
| `release_profile(p_member_id)` | Own name, or admin | | error |
| `set_member_email(p_member_id, p_email)` | Admins; `''` clears it | | error |
| `merge_members(p_loser, p_keeper)` | Admins | | error |
| `join_team(p_team_id)` † | Self | `team_id`, `moved_from` | `ask-first` `full` `locked` `current-team-locked` `missing` + *not ready* |
| `leave_team(p_team_id)` † | Self | `moved_from` | `locked` + *not ready* |
| `move_member_to_team(p_comp, p_member, p_target)` † | See the table above. Empty `p_target` takes them out | `team_id`, `moved_from` | `not-yours` `ask-first` `full` `locked` `current-team-locked` `missing` `no-such-person` `blocked` |
| `request_to_join(p_team_id, p_message)` † | Self | `id` | `can-join` `already-invited` (with `id`) `not-open` `locked` `full` `too-many` `too-long` `missing` + *not ready* |
| `invite_to_team(p_team_id, p_member_id, p_message)` † | People on the team | `id` | `not-on-team` `no-such-person` `already-asked` (with `id`) `locked` `full` `too-many` `too-long` `missing` + *not ready* |
| `answer_team_request(p_id uuid, p_accept)` † | A request: people on the team. An invite: the invited person | `status`, `team_id`, `moved_from` | `not-yours` `missing` `closed`, or `full` `locked` `current-team-locked` (it stays pending) + *not ready* |
| `cancel_team_request(p_id uuid)` † | A request: whoever asked. An invite: people on the team | `status` | `not-yours` `missing` `closed` + *not ready* |
| `apply_team_assignments(p_comp, p_assignments, p_new_teams, p_clear_leads)` | Admins | | error |
| `start_new_batch(p_batch)` | Admins | `batch` `previous` `already` `labelled` `archived` `undated_left` | error |

- *not ready* = `signed-out`, `blocked` or `no-profile`.
- Limits: 10 open requests per person, 20 open invites per sender.
- Getting into a team cancels that person's other open requests for the same competition. Invites stay open.
- `apply_team_assignments`: `p_assignments` is `{"teamId": ["memberId"]}`, `p_new_teams` is `[{"id", "name"}]`. `p_clear_leads` false (auto-balance) only adds people who are free. True (shuffle) reseats the listed people; anyone who joined meanwhile keeps their seat. Nobody who was in a team ends up in none.
- `start_new_batch`: finished competitions are archived, people stay. People without a batch get the name of the batch that is ending. The first call ever has no such name and leaves them, so the app labels them itself.

## Every message

| Reason | Message |
|---|---|
| `signed-out` | Sign in first. |
| `blocked` | This account can't make changes. Sign in with your institute account, or ask an admin. |
| `no-profile` | Pick your name from the roster first. |
| `taken` | Someone has already linked that name. If that is wrong, ask an admin to release it. |
| `email-mismatch` | That name is set aside for a different email address. If it is you, ask an admin to correct the email on it. |
| `missing` | That name is no longer on the roster. / That team no longer exists. / That request is no longer there. |
| `no-such-person` | That person is no longer on the roster. |
| `ask-first` | Ask Team B to let you in. / Team B is empty but still has its old tasks and links. Ask an admin, or start a new team. |
| `can-join` | You can join Team B straight away, no need to ask. |
| `not-yours` (moving) | Only people in Team B can add someone to it. / Meera Iyer is in Team A. Only Meera Iyer or that team can change that. |
| `not-yours` (requests) | Only the team can answer this request. / Only the person invited can answer this. / Only the person who asked can cancel this. You can decline it. / Only the team can cancel an invite. You can decline it. |
| `full` | Team B is full (3 of 3). / Team B is full. |
| `locked` | Team B is locked. / Team B is locked. Unlock it first. / Team B is locked. Unlock it before inviting anyone. |
| `current-team-locked` | Meera Iyer is in Team A, which is locked. It has to be unlocked first. |
| `not-open` | Team B is not taking requests. / Team B is empty, so nobody can answer. Ask an admin, or start a new team. |
| `not-on-team` | Only people in Team B can invite someone to it. |
| `already-invited` | Team B has already invited you. Accept the invite instead. |
| `already-asked` | Meera Iyer has already asked to join. Accept that request instead. |
| `too-many` | You have 10 requests open already. Cancel one first. / You have 20 invites open already. Cancel one first. |
| `too-long` | Keep the message under 200 characters. |
| `closed` | This was already accepted. (or declined, cancelled) |

Errors from the functions without †:
- `release_profile`: You can only unlink your own name.
- `set_member_email`: Only an admin can change the email on a roster entry. / That does not look like an email address. / That name is no longer on the roster. / That name is linked to an account. Release it first, then change the email.
- `merge_members`: Only an admin can merge people. / Pick two different people to merge. / The duplicate is no longer on the roster. / The person to keep is no longer on the roster.
- `apply_team_assignments`: Only an admin can auto-balance or shuffle teams. / That competition no longer exists. / That is too many new teams at once.
- `start_new_batch`: Only an admin can start a new batch. / Give the new batch a short name, for example 2027-29.
