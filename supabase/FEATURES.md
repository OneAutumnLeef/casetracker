# Season features: what we are building and why

CaseTracker lists competitions and teams. A first-year student needs more than a
list: what do I do next, with whom, and what did last year's people learn?
Everything below answers one of those three. The database side already exists;
see [CONTRACT.md](CONTRACT.md).

Rules for all of it:

- **Phone first.** Most of the batch opens this from a WhatsApp link. 360 px wide, thumb-sized targets, no hover-only controls.
- **Old database.** Until `config.upgraded` is true, hide these features completely. Nothing may break.
- **Free plan.** 200 live connections, 100 live messages a second, 5 GB a month (SCALING.md). Playbook, links and announcements are fetched when a page opens, never live. The board is live only where someone is looking at it (a competition, a team, your own teams); the app keeps a copy on the device and loads only what changed when it opens. A new feature that is live for everyone, or that loads a whole table on every open, will not fit.
- **Same look.** Use the existing components, colours and class names. No redesign, no new dependency.
- **Words.** Plain, short, for someone new. No em dashes. Errors shown as written in the contract, never raw database text.
- **Honest.** Past seasons say "usually", with how many seasons that is based on. Never present a guess as a date.
- **Not building:** chat, phone numbers, push notifications, CV storage, rankings of students, anything paid.

## 1. My season (`/`, when your name is linked)

The page a student opens every day. The competition list moves to `/competitions`
and stays the landing page for anyone whose name is not linked yet. Old links keep working.

Top to bottom:

1. **Announcement**, if there is one. Can be dismissed on that device.
2. **Next up.** One list by date, grouped Today, This week, Later. It holds:
   - invites to you, and requests waiting for your team
   - registration deadlines of competitions you marked or have a team in, until the team is registered
   - your open team tasks: yours first, then unassigned ones
   - rounds from the timeline of competitions your team is still in
   Each row: what, which competition, when ("Tomorrow, 11:59 pm"), and one action that finishes it there (Accept, Mark registered, Done, Open).
   At most 8 rows, then "Show all". Overdue items stay on top for 3 days.
3. **Your teams.** Competition, team, stage, faces, next date. Opens the team space.
4. **Still need a team.** Competitions you marked without a team, with how many teams have a seat and how many others are looking.
5. **Opening soon.** From the season map: what usually opens in the next 45 days.

New student with nothing yet: three steps instead of an empty page (add your skills, mark competitions you like, find or start a team), ticked off as they happen.

The logic (what counts as next, order, grouping, wording of times) is a pure function with unit tests, in India time.

## 2. Team space (`/team/:id`)

For the people in the team and admins. Anyone else sees the public card and the way to ask to join.

- **Header:** team, competition, days left, stage (one tap to change).
- **Rounds:** the competition's timeline, with the next one marked.
- **Tasks:** title, kind, due, who. Add in one line. "Add the usual steps" fills an empty list, counting back from the deadline: register, read last year's tips, split the case, first draft, final check, submit. Nothing is added by itself.
- **Links:** deck, drive, submission form.
- **People:** skills, lead, invite, requests with Accept and Decline.
- **Looking for:** the skills you miss, open to requests, open to anyone.
- **Share on WhatsApp:** `https://wa.me/?text=` with the team, what it is looking for, the deadline and the link.

When the stage becomes won, runner_up, podium or out: "What should next year's batch know?" opens the playbook form, filled in with competition, year and result.

## 3. Find teammates

- **Your profile:** skills and themes from a short suggested list plus your own words, and one line about you.
- **On a competition:** "Looking for a team" (marked it, no team; skills shown, Invite button for people with a team) and "Teams with a seat" (what they look for, Ask to join). Best overlap first, and say why: "You both like FMCG", "They need finance".
- **People page:** filter by skill and theme.
- Adding someone directly keeps working as it does today. Invite is the main button next to it.

## 4. Playbook (`/playbook`)

What seniors learned, by competition, across years.

- List of competitions with notes or past seasons, searchable, most notes first.
- One competition: what is known from past seasons (years, usual opening, team size, how many registered, links), then the notes: tip, format, experience, resource. Author, year and result on each.
- Write a note: kind, year, result, text, link. Edit and delete your own. Admins can post a senior's advice under that person's name.
- The same block appears on a competition's page as "From past seasons".
- A listed competition finds its series through a tested matching function (company and name, whatever the year). No match is better than a wrong match.

## 5. Season map (`/season`)

When the big ones usually open, June to May. A month at a time on a phone, the whole year on a desktop. Each entry: company, competition, "usually opens around 20 August (4 seasons)", and if it is open now, a link to it. Built from `src/data/seasonMap.json`.

## 6. Announcements

Admins write one (400 characters, link, days to show) on the Admin page, and see and delete the current ones.

## 7. Reminders

- **Calendar to subscribe to:** the sync writes `deadlines.ics` to the public `calendar` bucket: registration deadlines of open flagship competitions. No names of people or teams, ever. Buttons for Google Calendar and "Copy link" on the calendar page.
- **Your own dates:** My season has "Add to calendar", a file made in the browser.
- **Weekly message:** the Admin page has "This week's message", ready to paste into WhatsApp: what closes in the next 7 days, what just opened, with links.

## 8. Jobs on offer

Unstop's prizes say whether a win brings a pre-placement interview or offer (`pre_placement_internship`, `pre_placement_opportunity`). The sync turns that into the tag `PPI/PPO`, shown on the card and available as a filter.
