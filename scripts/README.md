# Unstop sync scripts (the free, no-Blaze backend)

Plain Node scripts that pull case competitions from Unstop into the shared
Firestore using the Firebase **web SDK** against the app's open rules — no
service account, no Cloud Functions, no Blaze plan. They run both locally and
in [`.github/workflows/unstop-sync.yml`](../.github/workflows/unstop-sync.yml).

| File | What it does |
|------|--------------|
| `lib/unstop.mjs` | Shared: Firebase config (public web keys, env-overridable), Unstop fetch, `normalize()` → app schema, dedupe index, and `upsert()` (uses `update()` for existing docs so a mid-run deletion can't create a `createdAt`-less zombie). |
| `add-unstop.mjs` | Add/refresh **one** comp from a pasted URL or id. Instant. |
| `unstop-sync.mjs` | The full run the Action uses: drains the `syncRequests` queue → bulk search sync → auto-close expired comps. Idempotent. |
| `cleanup-comps.mjs` | One-shot repair: collapses duplicate competition docs into one (union-find across Unstop id / seedKey / name / legacy `comp-*` ids), moves teams + merges interest onto the survivor, and pulls the real Unstop banner image for every linked comp. Idempotent — safe to re-run. |

## Use locally
```bash
npm install                       # once (installs the firebase dep)
node scripts/add-unstop.mjs https://unstop.com/competitions/...-1708973
node scripts/unstop-sync.mjs      # full sync
```

## In CI
The workflow runs `npm ci --omit=dev` then the script. Zero secrets required —
the Firebase web config baked into `lib/unstop.mjs` is public by design (Google:
web API keys aren't secret; Firestore rules enforce access). To use a different
project, either edit `PUBLIC_CONFIG` in `lib/unstop.mjs` or set `VITE_FIREBASE_*`
repo secrets (the workflow already forwards them as env).

## Notes
- Dedupe matches by Unstop id (explicit field or the `-<id>` in an `externalLink`) then by name, so a synced comp never duplicates a seeded/hand-added one.
- `searchTerm=case` only catches listings with "case" in the title/description; a `subtype: case_competition` comp without the literal word can slip through — add it with `add-unstop.mjs`.
