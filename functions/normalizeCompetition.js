const admin = require("firebase-admin");

// ── Unstop raw → CaseTracker competition schema ──────
// The app renders these exact fields (see src/data/seedData.js for the shape):
//   name, organizer, description, problemStatement, format, imageUrl,
//   externalLink, teamSizeMin, teamSize, teamSizeLabel, rounds,
//   deadline ('YYYY-MM-DD' string — the UI does new Date(deadline)),
//   prize (display string, e.g. '₹2,50,000'), regFee, eligibility, tags[],
//   status ('upcoming'|'open'|'ongoing'|'completed'), isIndividual,
//   unconfirmed, timeline[{label,date,time,type}], interestedIds[]
// plus sync bookkeeping: unstopId, source, lastSyncedAt, registerCount, viewsCount.

const UNSTOP_CDN = "https://d8it4huxumps7.cloudfront.net";

const stripHtml = (html) =>
  String(html || "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&#?\w+;/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const toIsoDate = (value) => {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
};

const absoluteImage = (path) => {
  if (!path) return "";
  const s = String(path);
  if (/^https?:\/\//i.test(s)) return s;
  return `${UNSTOP_CDN}/${s.replace(/^\/+/, "")}`;
};

// Sum every prize tier (1st/2nd/3rd are usually listed separately) into one
// display string in the app's ₹ format. Falls back to '' when non-cash.
const formatPrizeINR = (prizes) => {
  if (!Array.isArray(prizes) || prizes.length === 0) return "";
  const total = prizes.reduce(
    (sum, p) => sum + (Number(p?.cash) || Number(p?.amount) || 0),
    0,
  );
  return total > 0 ? `₹${total.toLocaleString("en-IN")}` : "";
};

// Infer theme tags from the title — Unstop's `filters` array is eligibility
// (Undergraduate / Management / …), not themes, so it goes to `eligibility`.
const TAG_WORDS = [
  ["market", "Marketing"], ["brand", "Marketing"], ["financ", "Finance"], ["invest", "Finance"],
  ["stock", "Finance"], ["analytic", "Analytics"], ["data", "Analytics"], ["product", "Product"],
  ["operation", "Operations"], ["supply", "Operations"], ["consult", "Consulting"], ["strateg", "Strategy"],
];
const tagsFromTitle = (title) => {
  const t = String(title || "").toLowerCase();
  const tags = [...new Set(TAG_WORDS.filter(([w]) => t.includes(w)).map(([, x]) => x))];
  return tags.length ? tags.slice(0, 4) : ["Strategy"];
};

function normalize(raw) {
  const deadline = toIsoDate(raw.end_date || raw.regnRequirements?.end_regn_dt);
  const todayIso = toIsoDate(new Date());
  const min = Number(raw.regnRequirements?.min_team_size) || 0;
  const max = Number(raw.regnRequirements?.max_team_size) || 0;
  const fee = Number(raw.regnRequirements?.fees) || 0;

  return {
    // sync bookkeeping
    unstopId: String(raw.id),
    source: "unstop",
    registerCount: raw.registerCount ?? null,
    viewsCount: raw.viewsCount ?? null,

    // app schema
    name: raw.title || "Untitled",
    organizer: raw.organisation?.name || "",
    description: stripHtml(raw.details).slice(0, 500),
    problemStatement: "",
    format: "",
    imageUrl: absoluteImage(
      raw.banner_mobile?.image_url || raw.thumb || raw.organisation?.logoUrl2 || raw.organisation?.logoUrl,
    ),
    externalLink: raw.public_url
      ? `https://unstop.com/${String(raw.public_url).replace(/^\/+/, "")}`
      : "",
    teamSizeMin: min,
    teamSize: max,
    teamSizeLabel: max ? (min && min !== max ? `${min}–${max}` : String(max)) : "",
    rounds: Array.isArray(raw.rounds) ? raw.rounds.length : 0,
    deadline,
    prize: formatPrizeINR(raw.prizes),
    regFee: fee > 0 ? `₹${fee.toLocaleString("en-IN")}` : "Free",
    eligibility: Array.isArray(raw.filters) ? raw.filters.map((f) => f?.name).filter(Boolean).join(", ") : "",
    tags: tagsFromTitle(raw.title),
    status: deadline && deadline < todayIso ? "completed" : "open",
    isIndividual: max === 1,
    unconfirmed: false,
    timeline: deadline
      ? [{ label: "Registration / submission deadline", date: deadline, time: "", type: "deadline" }]
      : [],
  };
}

// Fields safe to refresh on every re-sync WITHOUT clobbering community edits
// (names, descriptions, teams, timeline and interestedIds are never touched
// on an existing doc).
const VOLATILE_FIELDS = ["deadline", "status", "prize", "registerCount", "viewsCount"];

// Patch applied to an already-tracked competition: bookkeeping + any volatile
// field that came back non-empty.
function updatePatch(doc) {
  const patch = {
    unstopId: doc.unstopId,
    source: "unstop",
    lastSyncedAt: admin.firestore.FieldValue.serverTimestamp(),
  };
  for (const f of VOLATILE_FIELDS) {
    if (doc[f] !== "" && doc[f] !== null && doc[f] !== undefined) patch[f] = doc[f];
  }
  return patch;
}

// Full document for a first-time insert.
function createDoc(doc) {
  return {
    ...doc,
    interestedIds: [],
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
    lastSyncedAt: admin.firestore.FieldValue.serverTimestamp(),
  };
}

// Index existing competitions by Unstop id so a sync never duplicates a comp
// that was seeded or added by hand. Matches on the explicit unstopId field
// first, then on the trailing -<digits> of an unstop.com externalLink.
function buildExistingIndex(snap) {
  const byId = new Map();
  snap.forEach((d) => {
    const data = d.data();
    if (data.unstopId) byId.set(String(data.unstopId), d);
  });
  snap.forEach((d) => {
    const data = d.data();
    if (data.unstopId) return;
    const m = String(data.externalLink || "").match(/unstop\.com\/[^\s?#]*-(\d+)(?:[/?#]|$)/i);
    if (m && !byId.has(m[1])) byId.set(m[1], d);
  });
  return byId;
}

// Admin SDK NOT_FOUND — grpc status 5 (numeric) or a NOT_FOUND message,
// depending on version.
const isNotFound = (err) =>
  err?.code === 5 || /NOT_FOUND|no document to update/i.test(String(err?.message || ""));

module.exports = { normalize, updatePatch, createDoc, buildExistingIndex, isNotFound, VOLATILE_FIELDS };
