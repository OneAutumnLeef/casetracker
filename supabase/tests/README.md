# Database tests

They start a throwaway Postgres inside Node, load the schema and try everything
[CONTRACT.md](../CONTRACT.md) promises. They never touch the live project.

Once, in the project folder (`--no-save` keeps it out of `package.json`):
```bash
npm install
npm install --no-save @electric-sql/pglite@0.2.17
```
Then, after any change to `schema.sql`, the migrations or the backup scripts:
```bash
node --test --test-concurrency=1 supabase/tests/
```
It takes about a minute. (One file at a time, because together they can run a
laptop out of memory.) To read every check, run one file:
`node supabase/tests/2_rules.test.mjs`.

| File | What it proves |
|---|---|
| `1_migration.test.mjs` | The December 2026 migration runs on the old database, twice, loses nothing, and ends up identical to `schema.sql` |
| `2_rules.test.mjs` | What students, rivals, admins, outsiders and the sync bot can and cannot do |
| `3_backup.test.mjs` | The real `backup.mjs` and `restore-backup.mjs`: wiped project, new project, one competition, old backups |
| `4_handover.test.mjs` | The SQL printed in HANDOVER.md works; a failed migration changes nothing |
| `speed.mjs` | Not a test: times the migration and a page load with 500 people |

`harness.mjs` dresses the database up as Supabase (roles, `auth`, storage),
`rest-server.mjs` stands in for its API, and `old-schema.sql` is the database as
it was before December 2026.

**Changing the schema?** Write a new migration, make the same change in
`schema.sql`, and add a line to `2_rules.test.mjs`. `1_migration` compares the
two and fails if they differ; point it at the newest migration as well.

**Not covered:** many people at the same instant (this Postgres has one
connection) and Supabase's realtime delivery.
