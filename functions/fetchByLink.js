const admin = require("firebase-admin");
const { normalize, updatePatch, createDoc, buildExistingIndex, isNotFound } = require("./normalizeCompetition");

// Accepts either the numeric opportunity ID or Unstop's short-link code —
// both work interchangeably against this endpoint.
const UNSTOP_DETAIL_ENDPOINT = "https://unstop.com/api/public/competition";

class InvalidUnstopLinkError extends Error {}

// Unstop links come in two distinct shapes:
//   1. Full slug:  unstop.com/competitions/<slug>-<numericId>[/amp]
//   2. Short link: unstop.com/o/<shortCode>   (alphanumeric, not numeric)
// This returns whichever lookup key (numeric ID or short code) the detail
// endpoint needs — NOT necessarily the canonical numeric ID. The canonical
// ID for dedupe purposes comes back in the detail response itself
// (raw.id, used by normalize()), not from this function.
function extractLookupKey(rawUrl) {
  let url;
  try {
    url = new URL(rawUrl.trim());
  } catch {
    throw new InvalidUnstopLinkError("That doesn't look like a valid URL.");
  }

  if (!/(^|\.)unstop\.com$/i.test(url.hostname)) {
    throw new InvalidUnstopLinkError("Link isn't an unstop.com URL.");
  }

  const segments = url.pathname.split("/").filter(Boolean);
  if (segments[segments.length - 1] === "amp") segments.pop();

  if (segments.length === 0) {
    throw new InvalidUnstopLinkError("Couldn't find an opportunity ID in that link.");
  }

  // Short-link format: /o/<code>
  if (segments[0] === "o" && segments[1]) {
    return segments[1];
  }

  // Full slug format: last segment ends in -<digits>
  const lastSegment = segments[segments.length - 1];
  const match = lastSegment.match(/-(\d+)$/);
  if (!match) {
    throw new InvalidUnstopLinkError("Couldn't find an opportunity ID in that link.");
  }
  return match[1];
}

async function fetchUnstopDetail(lookupKey) {
  const url = `${UNSTOP_DETAIL_ENDPOINT}/${encodeURIComponent(lookupKey)}?round_lang=1&getSaasFeatures=true`;

  const res = await fetch(url, {
    headers: {
      "User-Agent": "CaseTrackerSyncBot/1.0 (+https://casetracker-ec0ef.web.app)",
      Accept: "application/json",
    },
  });

  if (res.status === 404) {
    throw new InvalidUnstopLinkError("Unstop couldn't find that opportunity.");
  }
  if (!res.ok) {
    throw new Error(`Unstop request failed: ${res.status} ${res.statusText}`);
  }

  const body = await res.json();
  const raw = body?.data?.competition ?? null;
  if (!raw) {
    throw new Error("Unexpected response shape from Unstop detail endpoint.");
  }
  return raw;
}

async function addCompetitionFromLink(rawUrl) {
  const lookupKey = extractLookupKey(rawUrl);
  const raw = await fetchUnstopDetail(lookupKey);
  const doc = normalize(raw); // doc.unstopId comes from raw.id — the canonical numeric ID

  const db = admin.firestore();
  // Collection is small (tens of docs) — a full read gives us the same
  // seed/manual dedupe the bulk sync uses, so a pasted link for an
  // already-seeded comp (e.g. Trilytics) updates that doc instead of
  // creating a twin.
  const existingSnap = await db.collection("competitions").get();
  const existing = buildExistingIndex(existingSnap).get(doc.unstopId);

  if (existing) {
    try {
      // update() (not merge-set) so a doc deleted since our snapshot fails
      // NOT_FOUND instead of being resurrected as a partial zombie doc.
      await existing.ref.update(updatePatch(doc));
      return { name: existing.data().name || doc.name, unstopId: doc.unstopId, existed: true };
    } catch (err) {
      if (!isNotFound(err)) throw err;
      // fall through — deleted while we were fetching, create it fresh
    }
  }

  await db.collection("competitions").doc(`unstop_${doc.unstopId}`).set(createDoc(doc), { merge: true });
  return { name: doc.name, unstopId: doc.unstopId, existed: false };
}

module.exports = { addCompetitionFromLink, extractLookupKey, InvalidUnstopLinkError };
