// Shared Unstop → Firestore logic for the no-deploy sync path.
// Used by scripts/add-unstop.mjs (one link) and scripts/unstop-sync.mjs (bulk +
// queue), which run locally and in GitHub Actions. Uses the Firebase WEB SDK
// against the app's open Firestore rules — no service account, no Blaze.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { initializeApp } from 'firebase/app';
import {
  getFirestore, terminate, doc as fsDoc, setDoc, updateDoc, serverTimestamp,
} from 'firebase/firestore';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

// Firebase web config is public by design (Google: the web API key is not a
// secret — access is governed by Firestore rules). These are the same values
// the shipped client already exposes. Override via env / .env or GitHub
// secrets for a private setup.
const PUBLIC_CONFIG = {
  apiKey: 'AIzaSyD7s3uRzR_AswYHGFv9s3buPNhWADJ3Yg0',
  authDomain: 'casetracker-ec0ef.firebaseapp.com',
  projectId: 'casetracker-ec0ef',
  storageBucket: 'casetracker-ec0ef.firebasestorage.app',
  messagingSenderId: '852743757193',
  appId: '1:852743757193:web:5bd51f87faf1c3b355d558',
};

function dotenv() {
  try {
    const out = {};
    for (const line of readFileSync(join(root, '.env'), 'utf8').split('\n')) {
      const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.+?)\s*$/);
      if (m) out[m[1]] = m[2];
    }
    return out;
  } catch { return {}; }
}

export function getDb() {
  const file = dotenv();
  const pick = (k, d) => process.env[k] || file[k] || d;
  const app = initializeApp({
    apiKey: pick('VITE_FIREBASE_API_KEY', PUBLIC_CONFIG.apiKey),
    authDomain: pick('VITE_FIREBASE_AUTH_DOMAIN', PUBLIC_CONFIG.authDomain),
    projectId: pick('VITE_FIREBASE_PROJECT_ID', PUBLIC_CONFIG.projectId),
    storageBucket: pick('VITE_FIREBASE_STORAGE_BUCKET', PUBLIC_CONFIG.storageBucket),
    messagingSenderId: pick('VITE_FIREBASE_MESSAGING_SENDER_ID', PUBLIC_CONFIG.messagingSenderId),
    appId: pick('VITE_FIREBASE_APP_ID', PUBLIC_CONFIG.appId),
  });
  return getFirestore(app);
}
export { terminate };

// ── Unstop HTTP ──────────────────────────────────────
const UA = 'CaseTrackerSyncBot/1.0 (+https://github.com/)';
const SEARCH = 'https://unstop.com/api/public/opportunity/search-result';
const DETAIL = 'https://unstop.com/api/public/competition';
export const PAGE_SIZE = 15;
export const MAX_PAGES = 50;
export const ALLOWED_SUBTYPES = new Set(['case_competition']);

export class InvalidUnstopLinkError extends Error {}

export async function fetchSearchPage(page) {
  const url = new URL(SEARCH);
  const params = {
    opportunity: 'competitions', searchTerm: 'case', oppstatus: 'open',
    usertype: 'students', domain: '1', sortBy: '', orderBy: '', filter_condition: '',
    page: String(page), per_page: String(PAGE_SIZE),
  };
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const res = await fetch(url, { headers: { Accept: 'application/json', 'User-Agent': UA } });
  if (!res.ok) throw new Error(`Unstop search failed: ${res.status} ${res.statusText}`);
  return res.json();
}

export async function fetchDetail(key) {
  const res = await fetch(`${DETAIL}/${encodeURIComponent(key)}?round_lang=1&getSaasFeatures=true`, {
    headers: { Accept: 'application/json', 'User-Agent': UA },
  });
  if (res.status === 404) throw new InvalidUnstopLinkError('Unstop could not find that opportunity.');
  if (!res.ok) throw new Error(`Unstop detail failed: ${res.status} ${res.statusText}`);
  const body = await res.json();
  const raw = body?.data?.competition;
  if (!raw) throw new Error('Unexpected Unstop response shape.');
  return raw;
}

// Full slug (…-<id>) or /o/<code> short link, or a bare numeric id.
export function extractLookupKey(input) {
  const s = String(input || '').trim();
  if (/^\d+$/.test(s)) return s;
  let url;
  try { url = new URL(s); } catch { throw new InvalidUnstopLinkError('That is not a valid URL or numeric id.'); }
  if (!/(^|\.)unstop\.com$/i.test(url.hostname)) throw new InvalidUnstopLinkError('Link is not an unstop.com URL.');
  const segs = url.pathname.split('/').filter(Boolean);
  if (segs[segs.length - 1] === 'amp') segs.pop();
  if (segs[0] === 'o' && segs[1]) return segs[1];
  const m = segs[segs.length - 1]?.match(/-(\d+)$/);
  if (!m) throw new InvalidUnstopLinkError('Could not find an opportunity id in that link.');
  return m[1];
}

// ── Normalize (canonical mapping to the app schema) ──
const CDN = 'https://d8it4huxumps7.cloudfront.net';
const stripHtml = (h) => String(h || '')
  .replace(/<[^>]*>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&')
  .replace(/&#?\w+;/g, ' ').replace(/\s+/g, ' ').trim();
const toIsoDate = (v) => {
  if (!v) return '';
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
export const isoToday = () => toIsoDate(new Date());
const absImg = (p) => { if (!p) return ''; const s = String(p); return /^https?:\/\//i.test(s) ? s : `${CDN}/${s.replace(/^\/+/, '')}`; };

// Infer theme tags from the title (Unstop's `filters` are eligibility, not themes).
const TAG_WORDS = [
  ['market', 'Marketing'], ['brand', 'Marketing'], ['financ', 'Finance'], ['invest', 'Finance'],
  ['stock', 'Finance'], ['analytic', 'Analytics'], ['data', 'Analytics'], ['product', 'Product'],
  ['operation', 'Operations'], ['supply', 'Operations'], ['consult', 'Consulting'], ['strateg', 'Strategy'],
];
const tagsFromTitle = (title) => {
  const t = String(title || '').toLowerCase();
  const tags = [...new Set(TAG_WORDS.filter(([w]) => t.includes(w)).map(([, x]) => x))];
  return tags.length ? tags.slice(0, 4) : ['Strategy'];
};

export function normalize(raw) {
  const deadline = toIsoDate(raw.end_date || raw.regnRequirements?.end_regn_dt);
  const min = Number(raw.regnRequirements?.min_team_size) || 0;
  const max = Number(raw.regnRequirements?.max_team_size) || 0;
  const total = (raw.prizes || []).reduce((s, p) => s + (Number(p?.cash) || Number(p?.amount) || 0), 0);
  const fee = Number(raw.regnRequirements?.fees) || 0;
  return {
    unstopId: String(raw.id),
    source: 'unstop',
    registerCount: raw.registerCount ?? null,
    viewsCount: raw.viewsCount ?? null,
    name: raw.title || 'Untitled',
    organizer: raw.organisation?.name || '',
    description: stripHtml(raw.details).slice(0, 500),
    problemStatement: '',
    format: '',
    imageUrl: absImg(raw.banner_mobile?.image_url || raw.thumb || raw.organisation?.logoUrl2 || raw.organisation?.logoUrl),
    externalLink: raw.public_url ? `https://unstop.com/${String(raw.public_url).replace(/^\/+/, '')}` : '',
    teamSizeMin: min,
    teamSize: max,
    teamSizeLabel: max ? (min && min !== max ? `${min}–${max}` : String(max)) : '',
    rounds: Array.isArray(raw.rounds) ? raw.rounds.length : 0,
    deadline,
    prize: total > 0 ? `₹${total.toLocaleString('en-IN')}` : '',
    regFee: fee > 0 ? `₹${fee.toLocaleString('en-IN')}` : 'Free',
    eligibility: Array.isArray(raw.filters) ? raw.filters.map((f) => f?.name).filter(Boolean).join(', ') : '',
    tags: tagsFromTitle(raw.title),
    status: deadline && deadline < isoToday() ? 'completed' : 'open',
    isIndividual: max === 1,
    unconfirmed: false,
    timeline: deadline
      ? [{ label: 'Registration / submission deadline', date: deadline, time: '', type: 'deadline' }]
      : [],
  };
}

// ── Dedupe + write helpers ───────────────────────────
export const VOLATILE = ['deadline', 'status', 'prize', 'registerCount', 'viewsCount'];
const linkId = (link) => String(link || '').match(/unstop\.com\/[^\s?#]*-(\d+)(?:[/?#]|$)/i)?.[1] || null;
export const isNotFound = (e) => e?.code === 'not-found' || /not-found|no document to update/i.test(String(e?.message || ''));

// Index of already-tracked comps (seeded / manual / synced) for dedupe.
export function indexExisting(snapDocs) {
  const byId = new Map();
  const byName = new Map();
  for (const d of snapDocs) {
    const data = d.data();
    const uid = data.unstopId ? String(data.unstopId) : linkId(data.externalLink);
    if (uid && !byId.has(uid)) byId.set(uid, d);
    const nm = (data.name || '').trim().toLowerCase();
    if (nm && !byName.has(nm)) byName.set(nm, d);
  }
  return { byId, byName };
}
const findExisting = (index, unstopId, name) =>
  index.byId.get(String(unstopId)) || index.byName.get(String(name || '').trim().toLowerCase()) || null;

function createDocData(ndoc) {
  return { ...ndoc, interestedIds: [], createdAt: serverTimestamp(), lastSyncedAt: serverTimestamp() };
}
function updatePatchData(ndoc) {
  const patch = { unstopId: ndoc.unstopId, source: 'unstop', lastSyncedAt: serverTimestamp() };
  for (const f of VOLATILE) if (ndoc[f] !== '' && ndoc[f] != null) patch[f] = ndoc[f];
  return patch;
}

// Upsert one normalized comp. Existing docs are update()'d (NOT merge-set), so
// a doc deleted since the snapshot fails not-found and is re-created cleanly
// with createdAt — never resurrected as a partial, orderBy-invisible zombie.
// Mutates `index` so repeats within one run dedupe correctly.
export async function upsert(db, index, ndoc) {
  const existing = findExisting(index, ndoc.unstopId, ndoc.name);
  if (existing) {
    try {
      await updateDoc(existing.ref, updatePatchData(ndoc));
      return { action: 'updated', id: existing.id, name: existing.data().name || ndoc.name };
    } catch (e) {
      if (!isNotFound(e)) throw e; // deleted mid-run → fall through to create
    }
  }
  const id = `unstop_${ndoc.unstopId}`;
  const ref = fsDoc(db, 'competitions', id);
  await setDoc(ref, createDocData(ndoc), { merge: true });
  const stub = { id, ref, data: () => ndoc };
  index.byId.set(ndoc.unstopId, stub);
  index.byName.set(ndoc.name.trim().toLowerCase(), stub);
  return { action: 'added', id, name: ndoc.name };
}
