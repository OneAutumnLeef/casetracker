# Unstop → Firestore sync (Cloud Functions) — the paid alternative

> **You probably don't need this.** The default, wired-up backend is the free
> **GitHub Action** in [`../scripts`](../scripts) + [`../.github/workflows/unstop-sync.yml`](../.github/workflows/unstop-sync.yml), which needs no Blaze plan and no card. This `functions/` version does the same thing via Firebase Cloud Functions — nicer for instant in-app buttons (no queue latency) — but **requires the Blaze plan**. Use it only if you'd rather pay-as-you-go than use GitHub Actions. If you deploy this, re-point the client's "Add by link" from the `syncRequests` queue back to the `addCompetitionByLink` callable.

Pulls open **case competitions** from Unstop into the `competitions` collection, where the app's live listeners pick them up automatically — no app changes needed after a doc lands.

## What's here
- `normalizeCompetition.js` — maps Unstop's raw JSON to **CaseTracker's schema** (name/organizer/deadline-as-`YYYY-MM-DD`/₹-prize/teamSizeMin-max/tags/timeline/status). Also the shared dedupe index + the "volatile fields only" update patch, so re-syncs never clobber community edits (teams, timelines, interest, renames).
- `unstopSync.js` — paged search sync (`searchTerm=case`, `subtype === "case_competition"` only), keyed `unstop_<id>`. Dedupes against seeded/hand-added comps by matching the trailing `-<id>` in their Unstop links. Auto-closes synced comps whose deadline passed and that dropped out of the "open" search.
- `fetchByLink.js` — paste-a-link: accepts full slug URLs and `unstop.com/o/<code>` short links, fetches that one opportunity, upserts it (dedupes to the same doc either way).
- `index.js` — three functions:
  - `scheduledUnstopSync` — every 6 hours.
  - `refreshCompetitions` — callable from the app's **Sync Unstop** button. **No auth gate** (CaseTracker is a no-login app, so there are no UIDs to check — this deliberately differs from the original ADMIN_UIDS design); abuse is limited by a server-side 5-minute cooldown stored in `meta/unstopSync`.
  - `addCompetitionByLink` — callable from the **Add by link** modal; open, single targeted fetch.

## Deploy
1. **Blaze plan** (pay-as-you-go) on the `casetracker-ec0ef` project — required for scheduled functions + outbound network. Normal usage stays inside the included free quota.
2. ```bash
   npm install -g firebase-tools
   firebase login
   cd functions && npm install
   npm run deploy        # = firebase deploy --only functions
   ```
3. Firestore rules: the tracker's open rules (`../firestore.rules`) are fine — Admin SDK writes bypass rules anyway.

## Verify after deploy
- Press **Sync Unstop** on the Overview — expect a toast like "Unstop sync done — N new, M updated".
- Paste one full-slug link and one `/o/` short link for the same comp — both must land on the same `unstop_<id>` doc.
- Keyword caveat: `searchTerm=case` only catches listings with "case" in the title/description — a comp titled e.g. "Business Strategy Challenge" with `subtype: "case_competition"` can slip through. Eyeball the count against the site once; catch strays with **Add by link**.

## Troubleshooting

**Console shows `blocked by CORS policy: No 'Access-Control-Allow-Origin' header` on `…cloudfunctions.net/refreshCompetitions`.**
This is almost never a real CORS bug — it's the browser's way of showing the function URL returned an error page (404/403) *without* CORS headers. Two causes:

1. **Functions not deployed yet.** `cd functions && npm install && npm run deploy` (needs Blaze — step 1 above). The app buttons will keep showing "Cloud sync unreachable" until this is done.
2. **Deployed, but not publicly invokable.** v2 functions run on Cloud Run; if your project/org policy blocked the default public invoker, grant it:
   ```bash
   gcloud run services add-iam-policy-binding refreshcompetitions \
     --region=us-central1 --member=allUsers --role=roles/run.invoker
   gcloud run services add-iam-policy-binding addcompetitionbylink \
     --region=us-central1 --member=allUsers --role=roles/run.invoker
   ```
   (Or Cloud Console → Cloud Run → service → Security → "Allow unauthenticated invocations".)

Check what's actually there with `firebase functions:list` — if it's empty, it's cause 1.

## Tuning
- Cadence: change `"every 6 hours"` in `index.js`.
- Broader net: add `"innovation_challenge"` to `ALLOWED_SUBTYPES` in `unstopSync.js`.
