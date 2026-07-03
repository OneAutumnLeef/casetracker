# CaseTracker

A shared, no-login workspace for an MBA community to track **case competitions** and **build teams** together. Everyone with the link sees the same data, live.

- **Overview** — every competition as a tile (photo, prize, rounds, team size, deadline). Search + filter by status/theme.
- **Competition page** — drag people into teams, with live diversity bars (M/F · Eng/Non-eng), size-limit enforcement, imbalance warnings, **Auto-balance** and **Shuffle** to form fair random teams, team leads, locking, and **round + registration tracking**. Copy a roster for WhatsApp or export CSV.
- **Community** — your batch, each tagged by gender + engineering background. **Bulk import** by pasting a list.
- **Calendar** — every deadline in one timeline so nothing slips.
- **Member profile** — which team a person is in for *every* competition, with conflict flags.

## Tech
React + Vite · React Router · Firebase Firestore (live sync) · @dnd-kit (drag & drop). Falls back to per-device `localStorage` if Firebase is unreachable (a banner warns when this happens).

## Run locally
```bash
npm install
npm run dev
```

## Firebase setup (required for shared/live data)
1. The project is already wired to a Firebase project via `.env` (`VITE_FIREBASE_*`). To use your own, replace those values from your Firebase project settings.
2. In the [Firebase Console](https://console.firebase.google.com) → **Firestore Database** → create a database (production mode is fine).
3. Go to the **Rules** tab, paste the contents of [`firestore.rules`](firestore.rules), and **Publish**. This allows the no-login read/write the app relies on.
4. First load auto-seeds the starter competitions into the `competitions` collection.

> Without step 3, writes are denied and the app silently drops to local-only mode (you'll see the offline banner) — teams won't be shared.

## Unstop auto-sync — free, no Blaze needed
The tracker feeds itself from Unstop. Unstop's API sends no CORS headers, so the fetch must run server-side — but that server is a **GitHub Action** (free), not a paid Cloud Function.

**How it works** ([.github/workflows/unstop-sync.yml](.github/workflows/unstop-sync.yml)):
- Runs twice an hour, pulls all open case competitions (subtype-filtered) and writes them straight to the shared Firestore. New comps appear in the app automatically.
- Dedupes against seeded/manual comps and never touches your edits (teams, timelines, interest); auto-closes comps whose deadline has passed.
- The in-app **Add by link** button drops the URL into a `syncRequests` queue that the same Action drains on its next run (~30 min) — no server call from the browser.

**Setup:** the workflow is committed and self-configuring (the Firebase web config it uses is public-by-design; security is enforced by Firestore rules). Just push to GitHub and enable Actions. To add a comp *right now* instead of waiting for the schedule:
- From any machine: `node scripts/add-unstop.mjs <unstop-url-or-id>` (instant).
- From a phone: GitHub → Actions → **Unstop sync** → **Run workflow** → paste the URL.

**Cloud Functions alternative:** [`functions/`](functions/) has an equivalent Firebase Functions implementation (instant in-app buttons, no queue latency) — but it needs the **Blaze** plan. See [`functions/README.md`](functions/README.md). The GitHub Action path above needs neither Blaze nor a credit card.

## Deploy to GitHub Pages
```bash
npm run deploy
```
This builds and publishes `dist/` via `gh-pages`. The app is served under `/casetracker/` (see `base` in `vite.config.js` and `basename` in `src/main.jsx`). `public/404.html` handles deep-link refreshes so URLs like `/casetracker/competition/<id>` work.

If your repo name isn't `casetracker`, update `base` in `vite.config.js` and `basename` in `src/main.jsx` to match.

## Bulk import format
One person per line; gender/background optional after a comma (any order):
```
Priya, female, non-engineering
Arjun, m, eng
Karthik
Meena, f
```
