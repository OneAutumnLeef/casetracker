const { onSchedule } = require("firebase-functions/v2/scheduler");
const { onCall, HttpsError } = require("firebase-functions/v2/https");
const admin = require("firebase-admin");

admin.initializeApp();

const { syncCaseCompetitions } = require("./unstopSync");
const { addCompetitionFromLink, InvalidUnstopLinkError } = require("./fetchByLink");

// NOTE on auth: the original design gated refresh behind ADMIN_UIDS, but
// CaseTracker is deliberately a no-login app (open community trust, same as
// its Firestore rules) — there are no UIDs to check. Instead, the manual
// refresh is rate-limited server-side (one run per 5 minutes, tracked in
// meta/unstopSync) so it can't be spammed, and add-by-link is a single
// targeted fetch, cheap enough to leave open.

const REFRESH_COOLDOWN_MS = 5 * 60 * 1000;

exports.scheduledUnstopSync = onSchedule(
  { schedule: "every 6 hours", timeoutSeconds: 300 },
  async () => {
    const result = await syncCaseCompetitions();
    console.log("Scheduled Unstop sync:", result);
  },
);

exports.refreshCompetitions = onCall({ cors: true, timeoutSeconds: 300 }, async () => {
  const db = admin.firestore();
  const metaRef = db.collection("meta").doc("unstopSync");

  const meta = await metaRef.get();
  const last = meta.exists ? (meta.data().lastRunAt?.toMillis?.() ?? 0) : 0;
  const elapsed = Date.now() - last;
  if (elapsed < REFRESH_COOLDOWN_MS) {
    const wait = Math.ceil((REFRESH_COOLDOWN_MS - elapsed) / 60000);
    throw new HttpsError("resource-exhausted", `Synced recently — try again in ~${wait} min.`);
  }
  await metaRef.set({ lastRunAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });

  try {
    return await syncCaseCompetitions();
  } catch (err) {
    console.error("Manual Unstop sync failed:", err);
    throw new HttpsError("internal", "Unstop sync failed — check function logs.");
  }
});

exports.addCompetitionByLink = onCall({ cors: true, timeoutSeconds: 60 }, async (req) => {
  const url = req.data?.url;
  if (!url || typeof url !== "string") {
    throw new HttpsError("invalid-argument", "Pass { url: '<unstop link>' }.");
  }
  try {
    return await addCompetitionFromLink(url);
  } catch (err) {
    if (err instanceof InvalidUnstopLinkError) {
      throw new HttpsError("invalid-argument", err.message);
    }
    console.error("Add-by-link failed:", err);
    throw new HttpsError("internal", "Could not fetch that competition from Unstop.");
  }
});
