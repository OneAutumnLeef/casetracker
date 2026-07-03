const admin = require("firebase-admin");
const { normalize, updatePatch, createDoc, buildExistingIndex, isNotFound } = require("./normalizeCompetition");

const UNSTOP_ENDPOINT = "https://unstop.com/api/public/opportunity/search-result";

// Mirrors the exact request Unstop's own frontend sends for
// "Case Competition" under Competitions. sortBy/orderBy/filter_condition
// are sent empty by their client too, so we keep that behavior.
const BASE_PARAMS = {
  opportunity: "competitions",
  searchTerm: "case",
  oppstatus: "open",
  usertype: "students",
  domain: "1",
  sortBy: "",
  orderBy: "",
  filter_condition: "",
};

// Only these subtypes count as an actual case competition — Unstop's own
// "Case Competition" filter also surfaces innovation_challenge listings,
// which we don't want polluting the tracker.
const ALLOWED_SUBTYPES = new Set(["case_competition"]);

const PAGE_SIZE = 15;
const MAX_PAGES = 50; // safety cap so a bug can't loop forever

async function fetchUnstopPage(page) {
  const url = new URL(UNSTOP_ENDPOINT);
  url.searchParams.set("page", String(page));
  url.searchParams.set("per_page", String(PAGE_SIZE));
  for (const [k, v] of Object.entries(BASE_PARAMS)) {
    url.searchParams.set(k, v);
  }

  const res = await fetch(url.toString(), {
    headers: {
      "User-Agent": "CaseTrackerSyncBot/1.0 (+https://casetracker-ec0ef.web.app)",
      Accept: "application/json",
    },
  });

  if (!res.ok) {
    throw new Error(`Unstop request failed: ${res.status} ${res.statusText}`);
  }
  return res.json();
}

async function syncCaseCompetitions() {
  const db = admin.firestore();

  // One collection read up front: powers both dedupe (vs seeded / hand-added
  // comps) and the auto-close pass at the end.
  const existingSnap = await db.collection("competitions").get();
  const existingIndex = buildExistingIndex(existingSnap);

  const seenIds = new Set();
  let totalFetched = 0;
  let added = 0;
  let updated = 0;
  let page = 1;

  while (page <= MAX_PAGES) {
    const response = await fetchUnstopPage(page);
    const envelope = response?.data ?? {};
    const items = envelope.data ?? [];
    if (items.length === 0) break;
    totalFetched += items.length;

    const caseComps = items.filter((raw) => ALLOWED_SUBTYPES.has(raw.subtype));

    // Per-doc writes, not a batch: our snapshot is from the start of the run,
    // and a doc deleted mid-run must fail its own write (update() enforces
    // existence) without dragging down the rest. A merge-set here would
    // silently resurrect the deleted doc as a partial, createdAt-less zombie
    // that orderBy('createdAt') hides from the app forever.
    await Promise.all(caseComps.map(async (raw) => {
      const doc = normalize(raw);
      seenIds.add(doc.unstopId);
      const existing = existingIndex.get(doc.unstopId);
      if (existing) {
        try {
          // Already tracked (synced earlier, seeded, or added by hand):
          // refresh volatile fields only, never community edits.
          await existing.ref.update(updatePatch(doc));
          updated++;
        } catch (err) {
          if (!isNotFound(err)) throw err;
          // Deleted while we were paging — skip; the next run's fresh
          // snapshot won't index it, so the create path re-adds it cleanly.
        }
      } else {
        await db.collection("competitions").doc(`unstop_${doc.unstopId}`).set(createDoc(doc), { merge: true });
        added++;
      }
    }));

    const lastPage = Number(envelope.last_page) || page;
    if (page >= lastPage) break;
    page++;
  }

  // Auto-close: a synced comp that no longer appears in the "open" search and
  // whose deadline has passed is over. Deadlines are ISO 'YYYY-MM-DD' strings,
  // so lexicographic comparison is date comparison.
  const todayIso = new Date().toISOString().slice(0, 10);
  const closable = [];
  existingSnap.forEach((d) => {
    const data = d.data();
    const uid = data.unstopId ? String(data.unstopId) : null;
    if (data.source !== "unstop" || !uid || seenIds.has(uid)) return;
    if (data.status !== "completed" && data.deadline && data.deadline < todayIso) closable.push(d.ref);
  });
  // Per-doc, tolerant of mid-run deletions: a batch.update() would abort ALL
  // closes (and fail the whole run) if any one candidate was deleted.
  let closed = 0;
  await Promise.all(closable.map(async (ref) => {
    try {
      await ref.update({ status: "completed" });
      closed++;
    } catch (err) {
      if (!isNotFound(err)) throw err;
    }
  }));

  return { totalFetched, added, updated, closed };
}

module.exports = { syncCaseCompetitions };
