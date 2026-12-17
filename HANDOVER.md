# Handing CaseTracker to the next batch

One page for next year's admin. How it works is in [SCALING.md](SCALING.md), the first-time setup in [README.md](README.md), and the exact rules of the database in [supabase/CONTRACT.md](supabase/CONTRACT.md).

## What it runs on

| Where | What it does | What to hand over |
|---|---|---|
| **Supabase** project | Database, sign-in, live updates | Organization settings → Team → invite the next admin as Owner |
| **GitHub** repo | Code, the website, the hourly Unstop sync, the 6-hourly backup | Settings → Collaborators → add them as Admin |
| **Google Cloud** project | The "Sign in with Google" client | IAM → grant them Owner |
| **Web address** | `derajyojith.dev/casetracker`, the founder's own domain | If it moves, add the new address in Supabase → Authentication → URL Configuration |

**Secrets** (never in the code, a chat or a screenshot):
- `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` and `BACKUP_KEY` are in GitHub → Settings → Secrets and variables → Actions. GitHub never shows them again.
- **Pass `BACKUP_KEY` on yourself**, password manager to password manager. Without it no backup can be opened, by anyone.
- The service key can be replaced at any time: make a new secret key in Supabase → Settings → API Keys, update the GitHub secret, then delete the old key. Do this when an admin leaves.
- To deploy from a laptop, `.env` needs `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` (the publishable key). If they are missing, the site goes out in demo mode.

## Every year, in this order

1. **Back up.** GitHub → Actions → Backup → Run workflow. Wait for the green tick.
2. **Add the next admins** on the Admin page, with the address they sign in with. Have one of them sign in and open the page while you are still around.
3. **Check the email pattern** on the Admin page still fits the new batch's addresses. The app also has the domain in `src/supabase/auth.js`.
4. **Start the new batch** on the Admin page, for example `2027-29`. Finished competitions are archived. People, teams and playbook notes stay, and the app hides older batches by default. Do this *before* importing. If the page says the present batch has no name yet, name it first; otherwise last year's people would count as this year's.
5. **Import the roster with emails.** Community page → Bulk import, one person per line: `Priya Sharma, sec B, priya26@email.iimcal.ac.in`.
   - **Every line needs the institute email.** It reserves the name for that address, and the name links itself at first sign-in.
   - **A name without an email can be claimed by anyone, along with its seat in a team**: a rival could take it and read that team's tasks and links.
   - Two people with the same name are fine.
   - Then check that nobody was missed. This lists every name anyone could still claim, and should come back empty. Add a missing email on the Community page, by editing that person.
   ```sql
   select name, section, batch from public.members where user_id is null and coalesce(email, '') = '' order by batch, name;
   ```
6. **Archive what never had a date.** Undated competitions are never archived on their own; step 4 says how many are left.
7. **Take graduating admins off** the list, replace the service key, and hand over the accounts above.

No button for step 4? In the Supabase SQL editor:
```sql
begin;
select set_config('request.jwt.claims', '{"email": "an-admin@address"}', true);
select public.start_new_batch('2027-29');
commit;
```

## Once a month, one minute

GitHub → Actions: **Unstop sync** and **Backup** should both have a green run from today. In 2026 every scheduled backup failed for two months and nobody noticed, then GitHub switched both jobs off (it does that after 60 days without a commit) and the database went to sleep. The sync now renews itself, but look anyway. If a job is off, open it and press Enable.

## When something goes wrong

**Who did this?** Supabase → Table Editor → `audit_log`: who, when, and the row as it was before. It goes back 180 days or 20,000 changes.

**Ban an account** with the `actor` id from that table (the Admin page only lists people who linked a name):
```sql
update public.app_config set banned = banned || 'the-actor-id'::uuid;
```

**Someone can't take their own name:** it is reserved for another address. An admin corrects the email on that entry. If it is linked to the wrong account, release it first.

**Everyone is locked out:** in the SQL editor,
```sql
update public.app_config set email_pattern = '.*@email[.]iimcal[.]ac[.]in', min_client_version = 3;
```

**Restore a backup.** GitHub → Actions → Backup → pick a run from before the damage → download the artifact and unzip it. Then, in the project folder (PowerShell):
```powershell
$env:SUPABASE_URL = "https://….supabase.co"
$env:SUPABASE_SERVICE_ROLE_KEY = "sb_secret_…"     # Supabase → Settings → API Keys
$env:BACKUP_KEY = "…"
node scripts/restore-backup.mjs casetracker-backup.json.enc --comp <id> --dry-run
node scripts/restore-backup.mjs casetracker-backup.json.enc --comp <id>
```
`--comp` puts one competition back exactly as it was (the id is the last part of its web address). `--roster` repairs people without removing anyone. `--all` restores everything. Try `--dry-run` first. It only says "Restore complete" after checking that every row is there.

**The whole project is gone:** make a new Supabase project, run `supabase/schema.sql`, then the restore with `--all`. Set up Google sign-in again (README, step 3), update the GitHub secrets and `.env`, and deploy. People link to their names again by signing in.

Practise one restore into a spare project each year. It takes ten minutes.
