#!/usr/bin/env node
// One-shot repair of the competitions collection:
//   • Collapse duplicates of the same real competition into ONE doc — matching
//     across Unstop id (explicit or from the link), seedKey, name, and the
//     legacy `comp-*` doc ids from the app's first version (union-find).
//   • Move all teams + merge all interest onto the surviving doc.
//   • Refresh every field from the curated seed AND live Unstop data, and set
//     the real competition banner image where an Unstop link exists.
//   • Guarantee every kept doc has createdAt (so it's visible to the app).
//
// Safe to re-run. Usage: node scripts/cleanup-comps.mjs
import {
  collection, getDocs, setDoc, updateDoc, deleteDoc, serverTimestamp,
} from 'firebase/firestore';
import { getDb, terminate, fetchDetail, normalize, isoToday } from './lib/unstop.mjs';
import { seedCompetitions } from '../src/data/seedData.js';

const norm = (s) => String(s || '').trim().toLowerCase();
const linkId = (l) => String(l || '').match(/unstop\.com\/[^\s?#]*-(\d+)(?:[/?#]|$)/i)?.[1] || '';
const isBadImg = (u) => !u || /unsplash\.com/i.test(u);

// ── seed lookups (curated source of truth) ──
const seedByKey = new Map(seedCompetitions.map((s) => [s.seedKey, s]));
const seedByName = new Map(seedCompetitions.map((s) => [norm(s.name), s]));
const seedById = new Map(seedCompetitions.map((s) => [s.id, s]));
const seedByLinkId = new Map(seedCompetitions.filter((s) => linkId(s.externalLink)).map((s) => [linkId(s.externalLink), s]));

const seedFor = (docId, d) =>
  seedById.get(docId)
  || (d.seedKey && seedByKey.get(d.seedKey))
  || seedByName.get(norm(d.name))
  || seedByLinkId.get(String(d.unstopId || ''))
  || seedByLinkId.get(linkId(d.externalLink))
  || null;

// Identity tokens: docs sharing any token are the same competition.
function tokensFor(docId, d) {
  const t = new Set();
  const uid = d.unstopId ? String(d.unstopId) : linkId(d.externalLink);
  const s = seedFor(docId, d);
  if (uid) t.add('u:' + uid);
  if (d.seedKey) t.add('s:' + d.seedKey);
  if (s) { t.add('s:' + s.seedKey); const sl = linkId(s.externalLink); if (sl) t.add('u:' + sl); }
  if (norm(d.name)) t.add('n:' + norm(d.name));
  if (t.size === 0) t.add('d:' + docId); // nameless orphan → its own group
  return t;
}

// ── union-find ──
const parent = new Map();
const find = (x) => { if (!parent.has(x)) parent.set(x, x); while (parent.get(x) !== x) { parent.set(x, parent.get(parent.get(x))); x = parent.get(x); } return x; };
const union = (a, b) => { parent.set(find(a), find(b)); };

const db = getDb();
const [compsSnap, teamsSnap] = await Promise.all([getDocs(collection(db, 'competitions')), getDocs(collection(db, 'teams'))]);

const teamsByComp = new Map();
teamsSnap.docs.forEach((t) => { const c = t.data().competitionId; if (!teamsByComp.has(c)) teamsByComp.set(c, []); teamsByComp.get(c).push(t); });
const teamCount = (id) => (teamsByComp.get(id) || []).length;

const docs = compsSnap.docs.map((d) => ({ id: d.id, ref: d.ref, data: d.data(), tokens: [...tokensFor(d.id, d.data())] }));
docs.forEach((doc) => { doc.tokens.forEach((tok) => find(tok)); doc.tokens.slice(1).forEach((tok) => union(doc.tokens[0], tok)); });

// group docs by their root
const groups = new Map();
for (const doc of docs) { const root = find(doc.tokens[0]); if (!groups.has(root)) groups.set(root, []); groups.get(root).push(doc); }

const score = (doc) => {
  const d = doc.data;
  let s = 0;
  if (norm(d.name)) s += 1000;
  if (d.problemStatement || (d.timeline || []).length || d.format) s += 200;
  if (d.createdAt) s += 50;
  if (doc.id.startsWith('unstop_')) s += 30;
  if (doc.id.startsWith('seed_')) s += 15;
  s += teamCount(doc.id) * 5;
  return s;
};

const sanitize = (o) => { for (const k of Object.keys(o)) if (o[k] === undefined) delete o[k]; return o; };

let kept = 0; let deleted = 0; let teamsMoved = 0; let imagesFixed = 0; const noImage = [];

for (const group of groups.values()) {
  // canonical seed + unstop id for the whole group
  const seed = group.map((g) => seedFor(g.id, g.data)).find(Boolean) || null;
  const uid = (group.map((g) => (g.data.unstopId ? String(g.data.unstopId) : linkId(g.data.externalLink))).find(Boolean))
    || (seed && linkId(seed.externalLink)) || '';

  let fresh = null;
  if (uid) { try { fresh = normalize(await fetchDetail(uid)); } catch (e) { console.log(`  ! Unstop fetch failed for ${uid}: ${e.message || e}`); } }

  const keeper = [...group].sort((a, b) => score(b) - score(a) || ((a.data.createdAt?.seconds || 0) - (b.data.createdAt?.seconds || 0)))[0];
  const base = seed ? { ...seed } : { ...keeper.data };
  delete base.id;

  // best real image: live Unstop banner > any non-placeholder image already present > curated seed image
  const existingGood = group.map((g) => g.data.imageUrl).find((u) => !isBadImg(u)) || '';
  const seedImg = seed && !isBadImg(seed.imageUrl) ? seed.imageUrl : '';
  const imageUrl = (fresh && !isBadImg(fresh.imageUrl) ? fresh.imageUrl : '') || existingGood || seedImg || '';

  const deadline = (fresh && fresh.deadline) || base.deadline || keeper.data.deadline || '';
  const teamSize = base.teamSize || (fresh && fresh.teamSize) || 0;
  const teamSizeMin = base.teamSizeMin || (fresh && fresh.teamSizeMin) || 0;
  const interestedIds = [...new Set(group.flatMap((g) => g.data.interestedIds || []))];
  const created = group.map((g) => g.data.createdAt).filter(Boolean).sort((a, b) => (a.seconds || 0) - (b.seconds || 0))[0] || serverTimestamp();

  const merged = sanitize({
    name: base.name || keeper.data.name || (fresh && fresh.name) || 'Untitled',
    organizer: base.organizer || (fresh && fresh.organizer) || '',
    description: base.description || (fresh && fresh.description) || '',
    problemStatement: base.problemStatement || '',
    format: base.format || '',
    imageUrl,
    externalLink: (fresh && fresh.externalLink) || base.externalLink || keeper.data.externalLink || '',
    teamSizeMin,
    teamSize,
    teamSizeLabel: base.teamSizeLabel || (teamSize ? (teamSizeMin && teamSizeMin !== teamSize ? `${teamSizeMin}–${teamSize}` : String(teamSize)) : ''),
    rounds: base.rounds || (fresh && fresh.rounds) || 0,
    deadline,
    prize: (fresh && fresh.prize) || base.prize || '',
    regFee: base.regFee || (fresh && fresh.regFee) || 'Free',
    eligibility: base.eligibility || (fresh && fresh.eligibility) || '',
    tags: (base.tags && base.tags.length) ? base.tags : ((fresh && fresh.tags) || []),
    status: deadline ? (deadline < isoToday() ? 'completed' : (base.status && base.status !== 'completed' ? base.status : 'open')) : (base.status || 'upcoming'),
    isIndividual: base.isIndividual ?? (teamSize === 1),
    // Confirmed once we have live Unstop data OR at least a real deadline;
    // only comps with neither keep the seed's "unconfirmed" flag (e.g. Moves).
    unconfirmed: fresh ? false : (deadline ? false : (base.unconfirmed ?? false)),
    timeline: (base.timeline && base.timeline.length) ? base.timeline
      : (deadline ? [{ label: 'Registration / submission deadline', date: deadline, time: '', type: 'deadline' }] : []),
    interestedIds,
    createdAt: created,
    lastSyncedAt: serverTimestamp(),
    seedKey: seed ? seed.seedKey : (keeper.data.seedKey || undefined),
    unstopId: uid || undefined,
    source: uid ? 'unstop' : (keeper.data.source || 'seed'),
  });

  // move teams + delete the losers
  for (const g of group) {
    if (g.id === keeper.id) continue;
    for (const t of teamsByComp.get(g.id) || []) { await updateDoc(t.ref, { competitionId: keeper.id }); teamsMoved++; }
    await deleteDoc(g.ref); deleted++;
  }
  await setDoc(keeper.ref, merged); // clean overwrite (drops stray fields like unsplash imgs)
  kept++;
  if (imageUrl) imagesFixed++; else noImage.push(merged.name);

  console.log(`✓ ${merged.name}\n    keep ${keeper.id}  (merged ${group.length} doc${group.length > 1 ? 's' : ''}, ${teamCount(keeper.id) || 0}+moved teams)  img=${imageUrl ? imageUrl.slice(0, 64) : '(initials fallback)'}`);
}

console.log(`\nDone — ${kept} competitions kept, ${deleted} duplicates removed, ${teamsMoved} teams re-pointed, ${imagesFixed} with images.`);
if (noImage.length) console.log(`No image (not on Unstop — shows initials): ${noImage.join(', ')}`);
await terminate(db);
process.exit(0);
